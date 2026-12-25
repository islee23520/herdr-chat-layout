import { TARGET_KEY } from './channels.js';
import { buildWinClipboardCommand, buildWinClipboardScript } from './clipboard-win.js';
import { updateActiveAttachments } from './draft-sync.js';
import { slashed } from './format.js';

export { buildWinClipboardScript };
export const MAX_CLIPBOARD_ATTACHMENTS = 10;

export const detectPlatform = (homePath = '') => {
  const s = String(homePath || '');
  if (/^(?:[A-Za-z]:[\\/]|\\\\)/.test(s)) return 'win32';
  if (s.startsWith('/Users/')) return 'darwin';
  return 'linux';
};

const IMAGE_PATH_RE = /\.(png|jpe?g|gif|webp|bmp)$/i;

// A single local image path (e.g. Explorer "Copy as path"), or null so the text is pasted as text.
export const extractImageFilePathFromText = (text) => {
  let s = String(text ?? '').trim();
  if (/[\r\n]/.test(s)) return null;
  const quoted = /^(["'])(.*)\1$/.exec(s);
  if (quoted) s = quoted[2].trim();
  if (/^file:\/\//i.test(s)) {
    try { s = decodeURIComponent(s.slice(7)); } catch { return null; }
    s = s.replace(/^localhost(?=\/)/i, '').replace(/^\/(?=[A-Za-z]:)/, '');
    if (!/^([A-Za-z]:|\/)/.test(s)) s = `//${s}`;
  }
  if (!IMAGE_PATH_RE.test(s) || !/^([A-Za-z]:[\\/]|\\\\|~?\/)/.test(s)) return null;
  if (/["<>|]/.test(s)) return null;
  // Slash commands ("/review shot.png") and several paths on one line are ordinary text.
  if (/^\/[^/\s]+\s/.test(s) || /\s([A-Za-z]:[\\/]|\\\\)/.test(s)) return null;
  if (/\.(png|jpe?g|gif|webp|bmp)\s+~?\//i.test(s)) return null;
  return s;
};

export const isValidImageBytes = (buf) => {
  if (!buf || buf.length < 8) return false;
  const b0 = buf[0];
  const b1 = buf[1];
  const b2 = buf[2];
  const b3 = buf[3];
  if (b0 === 0x89 && b1 === 0x50 && b2 === 0x4e && b3 === 0x47) return true;
  if (b0 === 0xff && b1 === 0xd8 && b2 === 0xff) return true;
  if (b0 === 0x47 && b1 === 0x49 && b2 === 0x46 && b3 === 0x38) return true;
  if (buf.length >= 12
    && b0 === 0x52 && b1 === 0x49 && b2 === 0x46 && b3 === 0x46
    && buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50) {
    return true;
  }
  return false;
};

const LINUX_SCRIPT = [
  'out="$1"',
  'if command -v wl-paste >/dev/null 2>&1; then',
  '  for t in image/png image/jpeg image/webp image/gif; do',
  '    if wl-paste --no-newline --type "$t" >"$out" 2>/dev/null && [ -s "$out" ]; then exit 0; fi',
  '  done',
  'fi',
  'if command -v xclip >/dev/null 2>&1; then',
  '  for t in image/png image/jpeg image/webp; do',
  '    if xclip -selection clipboard -t "$t" -o >"$out" 2>/dev/null && [ -s "$out" ]; then exit 0; fi',
  '  done',
  'fi',
  'rm -f "$out"',
  'if ! command -v wl-paste >/dev/null 2>&1 && ! command -v xclip >/dev/null 2>&1; then exit 2; fi',
  'exit 1',
].join('\n');

const DARWIN_SCRIPT = [
  'out="$1"',
  'if command -v pngpaste >/dev/null 2>&1 && pngpaste "$out" >/dev/null 2>&1 && [ -s "$out" ]; then exit 0; fi',
  'osascript -e \'on run argv\' -e \'set outPath to item 1 of argv\' -e \'set d to the clipboard as «class PNGf»\' -e \'set fh to open for access (POSIX file outPath) with write permission\' -e \'set eof fh to 0\' -e \'write d to fh\' -e \'close access fh\' -e \'end run\' "$out" >/dev/null 2>&1 && [ -s "$out" ] && exit 0',
  'rm -f "$out"',
  'exit 1',
].join('\n');

export const buildClipboardCommand = (platform, outPath) => {
  if (platform === 'win32') return buildWinClipboardCommand(outPath);
  if (platform === 'darwin') return { bin: 'sh', args: ['-c', DARWIN_SCRIPT, '_', outPath] };
  return { bin: 'sh', args: ['-c', LINUX_SCRIPT, '_', outPath] };
};

export const saveClipboardImage = async (outPath, deps = {}) => {
  const fsMod = deps.fs;
  const execFn = deps.exec;
  if (!fsMod || !execFn) return { ok: false, reason: '클립보드 도구를 사용할 수 없습니다.' };
  const platform = deps.platform || detectPlatform(deps.home || '');
  const slashPath = slashed(outPath);
  const lastSep = slashPath.lastIndexOf('/');
  if (lastSep > 0) {
    await fsMod.mkdir(slashPath.slice(0, lastSep), { recursive: true }).catch(() => {});
  }
  const cmd = buildClipboardCommand(platform, outPath);
  const res = await execFn(cmd.bin, cmd.args).catch((err) => ({ code: -1, stderr: String(err?.message || err) }));
  if (!res || res.code !== 0) {
    await fsMod.unlink(outPath).catch(() => {});
    if (res?.code === 2) return { ok: false, reason: 'wl-paste 또는 xclip이 설치되어 있지 않습니다.' };
    if (res?.code === 1) return { ok: false, reason: '클립보드에 이미지가 없습니다.' };
    const detail = String(res?.stderr || '').trim().split(/\r?\n/)[0].slice(0, 160);
    return { ok: false, reason: `클립보드 이미지를 가져오지 못했습니다.${detail ? ` ${detail}` : ''}` };
  }
  try {
    const buf = await fsMod.readFile(outPath);
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (!isValidImageBytes(bytes)) {
      await fsMod.unlink(outPath).catch(() => {});
      return { ok: false, reason: '지원하는 이미지 형식이 아닙니다.' };
    }
    return { ok: true, path: outPath, size: bytes.length };
  } catch (err) {
    await fsMod.unlink(outPath).catch(() => {});
    return { ok: false, reason: String(err?.message || err || '이미지 읽기 실패') };
  }
};

export const pasteClipboardImage = (view, cx, deps = {}) => {
  if (deps.checking?.()) return;
  const max = deps.maxAttachments || MAX_CLIPBOARD_ATTACHMENTS;
  if (view.attachments.length >= max) {
    deps.notify?.({ title: '첨부 제한', body: `최대 ${max}개까지 첨부할 수 있습니다.`, level: 'warning' });
    return;
  }
  const home = slashed(deps.home || deps.appHome?.() || '').replace(/\/+$/, '');
  if (!home) return;
  const att = {
    id: view.nextAttId++,
    path: '',
    name: 'Pasted image',
    isImage: true,
    cacheKey: null,
    pending: true,
  };
  view.attachments.push(att);
  cx.notify();
  const originAddr = deps.targetAddress || deps.getTargetAddress?.() || deps.shared?.(TARGET_KEY) || '';
  const outPath = `${home}/data/chat-layout/pasted/paste-${Date.now()}-${att.id}.png`;
  cx.spawn(async (cx) => {
    const res = await saveClipboardImage(outPath, {
      fs: deps.fs,
      exec: deps.exec,
      platform: deps.platform,
      home,
    });
    // A session switch swaps view.attachments; the same att object then lives in the stored list.
    const live = view.attachments.includes(att);
    const stored = [...(view.attachmentsByAddr || [])].find(([, list]) => list.includes(att));
    if (!live && !stored) {
      if (res.ok) await deps.fs?.unlink?.(outPath).catch(() => {});
      return;
    }
    if (!res.ok) {
      view.attachments = view.attachments.filter((x) => x !== att);
      if (stored) {
        const rest = stored[1].filter((x) => x !== att);
        if (rest.length) view.attachmentsByAddr.set(stored[0], rest);
        else view.attachmentsByAddr.delete(stored[0]);
      }
      deps.notify?.({ title: '이미지 붙여넣기', body: res.reason || '클립보드에 이미지가 없습니다.', level: 'info' });
      cx.notify();
      return;
    }
    att.path = res.path;
    att.pending = false;
    att.cacheKey = `local||${res.path}`;
    att.sizeBytes = res.size;
    deps.onAttached?.(att, res.path);
    // Only the live list may be written under originAddr; a stored list already holds att.
    if (live && originAddr) (deps.updateActiveAttachments || updateActiveAttachments)(view, originAddr);
    view.imgCache?.ensure?.(cx, {
      key: att.cacheKey,
      src: res.path,
      label: att.name,
      kind: 'local',
      machine: null,
      explicit: true,
    });
    cx.notify();
  });
};

export const handlePasteAction = (view, cx, deps = {}) => {
  const text = cx.read_from_clipboard?.();
  if (text) {
    const imgPath = deps.appendAttachments ? extractImageFilePathFromText(text) : null;
    if (imgPath) {
      deps.appendAttachments(view, [imgPath], cx);
      return;
    }
    view.ta?.replace?.(text);
    deps.onTextPasted?.(view, cx, text);
    return;
  }
  pasteClipboardImage(view, cx, deps);
};
