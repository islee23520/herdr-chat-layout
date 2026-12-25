import { slashed } from './format.js';

export const MAX_CLIPBOARD_ATTACHMENTS = 10;

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const encodeBase64 = (bytes) => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64_CHARS[a >> 2]
      + B64_CHARS[((a & 3) << 4) | (b >> 4)]
      + (i + 1 < bytes.length ? B64_CHARS[((b & 15) << 2) | (c >> 6)] : '=')
      + (i + 2 < bytes.length ? B64_CHARS[c & 63] : '=');
  }
  return out;
};

const utf8Bytes = (str) => {
  const out = [];
  for (let i = 0; i < str.length; i += 1) {
    const cp = str.codePointAt(i);
    if (cp > 0xffff) i += 1;
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 63));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
  }
  return out;
};

const utf16LeBytes = (str) => {
  const out = new Uint8Array(str.length * 2);
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    out[i * 2] = code & 0xff;
    out[i * 2 + 1] = code >> 8;
  }
  return out;
};

export const detectPlatform = (homePath = '') => {
  const s = String(homePath || '');
  if (/^(?:[A-Za-z]:[\\/]|\\\\)/.test(s)) return 'win32';
  if (s.startsWith('/Users/')) return 'darwin';
  return 'linux';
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

export const buildWinClipboardScript = (outPath) => {
  const outB64 = encodeBase64(utf8Bytes(String(outPath ?? '')));
  return [
    "$ProgressPreference = 'SilentlyContinue'",
    "$ErrorActionPreference = 'Stop'",
    `$out = [System.IO.Path]::GetFullPath([System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${outB64}')))`,
    '$dir = [System.IO.Path]::GetDirectoryName($out)',
    'if ($dir -and -not (Test-Path -LiteralPath $dir)) { [System.IO.Directory]::CreateDirectory($dir) | Out-Null }',
    'Add-Type -AssemblyName System.Windows.Forms',
    'Add-Type -AssemblyName System.Drawing',
    'function Try-SaveClipboardImage([string]$dest) {',
    "  if ([System.Windows.Forms.Clipboard]::ContainsData('PNG')) {",
    "    $data = [System.Windows.Forms.Clipboard]::GetData('PNG')",
    '    $bytes = $null',
    '    if ($data -is [System.IO.Stream]) {',
    '      try {',
    '        $ms = New-Object System.IO.MemoryStream',
    '        try {',
    '          if ($data.CanSeek) { $data.Position = 0 }',
    '          $data.CopyTo($ms)',
    '          $bytes = $ms.ToArray()',
    '        } finally { $ms.Dispose() }',
    '      } finally { $data.Dispose() }',
    '    } elseif ($data -is [byte[]]) {',
    '      $bytes = $data',
    '    }',
    '    if ($null -ne $bytes -and $bytes.Length -ge 8 -and $bytes[0] -eq 0x89 -and $bytes[1] -eq 0x50 -and $bytes[2] -eq 0x4E -and $bytes[3] -eq 0x47) {',
    '      [System.IO.File]::WriteAllBytes($dest, $bytes)',
    '      return $true',
    '    }',
    '  }',
    '  $img = [System.Windows.Forms.Clipboard]::GetImage()',
    '  if ($null -ne $img) {',
    '    try {',
    '      $img.Save($dest, [System.Drawing.Imaging.ImageFormat]::Png)',
    '      return $true',
    '    } finally { $img.Dispose() }',
    '  }',
    '  try {',
    '    Add-Type -AssemblyName PresentationCore -ErrorAction Stop',
    '    $bmp = [System.Windows.Clipboard]::GetImage()',
    '    if ($null -ne $bmp) {',
    '      $enc = New-Object System.Windows.Media.Imaging.PngBitmapEncoder',
    '      $enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($bmp))',
    '      $fs = [System.IO.File]::Open($dest, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)',
    '      try { $enc.Save($fs) } finally { $fs.Dispose() }',
    '      return $true',
    '    }',
    '  } catch {}',
    '  if ([System.Windows.Forms.Clipboard]::ContainsFileDropList()) {',
    '    foreach ($f in [System.Windows.Forms.Clipboard]::GetFileDropList()) {',
    "      if ($f -and (Test-Path -LiteralPath $f -PathType Leaf) -and ($f -match '\\.(png|jpe?g|gif|webp|bmp)$')) {",
    "        if ($f -match '\\.png$') {",
    '          [System.IO.File]::Copy($f, $dest, $true)',
    '          return $true',
    '        }',
    '        try {',
    '          $fileImg = [System.Drawing.Image]::FromFile($f)',
    '          try {',
    '            $fileImg.Save($dest, [System.Drawing.Imaging.ImageFormat]::Png)',
    '            return $true',
    '          } finally { $fileImg.Dispose() }',
    '        } catch {',
    "          if ($f -notmatch '\\.bmp$') {",
    '            [System.IO.File]::Copy($f, $dest, $true)',
    '            return $true',
    '          }',
    '        }',
    '      }',
    '    }',
    '  }',
    '  return $false',
    '}',
    'for ($attempt = 0; $attempt -lt 4; $attempt++) {',
    '  try {',
    '    if (Try-SaveClipboardImage $out) { exit 0 }',
    '    break',
    '  } catch {',
    '    if ($attempt -lt 3) { Start-Sleep -Milliseconds 40 }',
    '  }',
    '}',
    'exit 1',
  ].join('\n');
};

export const buildClipboardCommand = (platform, outPath) => {
  if (platform === 'win32') {
    const encoded = encodeBase64(utf16LeBytes(buildWinClipboardScript(outPath)));
    return {
      bin: 'powershell',
      args: ['-NoProfile', '-NonInteractive', '-Sta', '-EncodedCommand', encoded],
    };
  }
  if (platform === 'darwin') {
    return { bin: 'sh', args: ['-c', DARWIN_SCRIPT, '_', outPath] };
  }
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
    const reason = res?.code === 2
      ? 'wl-paste 또는 xclip이 설치되어 있지 않습니다.'
      : '클립보드에 이미지가 없습니다.';
    return { ok: false, reason };
  }
  try {
    const buf = await fsMod.readFile(outPath);
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (!isValidImageBytes(bytes)) {
      await fsMod.unlink(outPath).catch(() => {});
      return { ok: false, reason: '지원하는 이미지 형식이 아닙니다.' };
    }
    return { ok: true, path: outPath };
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
  const outPath = `${home}/data/chat-layout/pasted/paste-${Date.now()}-${att.id}.png`;
  cx.spawn(async (cx) => {
    const res = await saveClipboardImage(outPath, {
      fs: deps.fs,
      exec: deps.exec,
      platform: deps.platform,
      home,
    });
    const stillThere = view.attachments.some((x) => x.id === att.id);
    if (!stillThere) {
      if (res.ok) await deps.fs?.unlink?.(outPath).catch(() => {});
      return;
    }
    if (!res.ok) {
      view.attachments = view.attachments.filter((x) => x.id !== att.id);
      deps.notify?.({ title: '이미지 붙여넣기', body: res.reason || '클립보드에 이미지가 없습니다.', level: 'info' });
      cx.notify();
      return;
    }
    att.path = res.path;
    att.pending = false;
    att.cacheKey = `local||${res.path}`;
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
    view.ta?.replace?.(text);
    return;
  }
  pasteClipboardImage(view, cx, deps);
};
