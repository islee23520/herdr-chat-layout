import { baseName, decodeBase64, fnvHash, homeRel, imageExt, slashed } from './format.js';
import { execPythonProbe } from './py-transport.js';
import { QUICKJS_SAFE_B64_MAX, fetchRemoteImageToDisk } from './remote-media.js';

export const IMG_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|svg)(?:\?[^\s"'<>()]*)?$/i;
export const isImgArt = (art) => art?.kind === 'image' || IMG_EXT_RE.test(String(art?.path || art?.name || ''));
const WIN_DRIVE_RE = /^[A-Za-z]:[\\/]/;
const MD_IMG_RE = /!\[([^\]]*)\]\(<?([^)\r\n]+?)>?\)/g;
const MD_ART_LINK_RE = /(?<!!)\[([^\]]+)\]\((file:\/\/[^\s)]+?\.(?:md|txt|json|html?)(?:#[^)]*)?|(?:\/|[A-Za-z]:[\\/])[^\s)]+?\.(?:md|txt|json|html?)(?:#[^)]*)?)\)/gi;
const FILE_URI_IMG_RE = /file:\/\/[^\s"'<>()]+\.(?:png|jpe?g|gif|webp|bmp|svg)/gi;
const URL_IMG_RE = /https?:\/\/[^\s"'<>()]+\.(?:png|jpe?g|gif|webp|bmp|svg)(?:\?[^\s"'<>()]*)?/gi;
const PATH_IMG_RE = /(?:^|[\s"'(\[<])((?:~\/|\/|[A-Za-z]:[\\/])[^\s"'<>()]+?\.(?:png|jpe?g|gif|webp|bmp|svg))(?=$|[\s"'),.:;\]>])/gim;
const MAX_IMAGES_PER_TURN = 6;
const REMOTE_B64_PY = 'import base64,os,sys; p=os.path.expanduser(sys.argv[1]); ok=os.path.isfile(p) and os.path.getsize(p)<=8388608; sys.stdout.write(base64.b64encode(open(p,"rb").read()).decode() if ok else "")';
const LOCAL_COPY_PY = 'import os,shutil,sys; s=os.path.expanduser(sys.argv[1]); d=sys.argv[2]; ok=os.path.isfile(s) and os.path.getsize(s)<=12582912; os.makedirs(os.path.dirname(d),exist_ok=True) if ok else None; shutil.copy2(s,d) if ok else None; sys.exit(0 if ok else 1)';

export const normalizeFilePath = (raw) => {
  let s = String(raw || '').trim();
  if (/^file:\/\//i.test(s)) {
    s = s.slice(7);
    try {
      s = decodeURIComponent(s);
    } catch (err) {
      if (!(err instanceof URIError)) throw err;
    }
  }
  if (/^\/[A-Za-z]:[\\/]/.test(s)) s = s.slice(1);
  return s;
};

export const extractImages = (text, cwd, machine, homeDir = '') => {
  if (!text) return [];
  const seen = new Set();
  const out = [];
  const pushRef = (rawSrc, labelHint, explicit) => {
    if (out.length >= MAX_IMAGES_PER_TURN || !rawSrc) return;
    let src = String(rawSrc).trim().replace(/[),.;]+$/, '');
    if (!src) return;
    let kind = 'local';
    if (/^https?:\/\//i.test(src)) {
      kind = 'url';
    } else if (/^file:\/\//i.test(src)) {
      src = normalizeFilePath(src);
      kind = machine ? 'remote' : 'local';
    } else if (src.startsWith('/') || src.startsWith('~/') || WIN_DRIVE_RE.test(src)) {
      kind = machine ? 'remote' : 'local';
      if (kind === 'local' && src.startsWith('~/') && homeDir) {
        src = `${slashed(homeDir).replace(/\/+$/, '')}/${src.slice(2)}`;
      }
    } else if (explicit && cwd) {
      src = `${slashed(cwd).replace(/\/+$/, '')}/${src.replace(/^\.\//, '')}`;
      kind = machine ? 'remote' : 'local';
    } else {
      return;
    }
    if (!IMG_EXT_RE.test(src)) return;
    const key = `${kind}|${kind === 'remote' ? (machine || '') : ''}|${src}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      key,
      src,
      label: (labelHint && labelHint.trim()) || baseName(src),
      kind,
      machine: kind === 'remote' ? machine : null,
      explicit: Boolean(explicit),
    });
  };

  MD_IMG_RE.lastIndex = 0;
  let m;
  while ((m = MD_IMG_RE.exec(text)) !== null) pushRef(m[2], m[1], true);
  FILE_URI_IMG_RE.lastIndex = 0;
  while ((m = FILE_URI_IMG_RE.exec(text)) !== null) pushRef(m[0], '', false);
  URL_IMG_RE.lastIndex = 0;
  while ((m = URL_IMG_RE.exec(text)) !== null) pushRef(m[0], '', false);
  PATH_IMG_RE.lastIndex = 0;
  while ((m = PATH_IMG_RE.exec(text)) !== null) pushRef(m[1], '', false);
  return out;
};

export const mergeTurnMedia = (textRefs, mediaList, machine) => {
  const seen = new Set(textRefs.map((r) => r.key));
  const out = [...textRefs];
  for (const item of mediaList || []) {
    if (out.length >= MAX_IMAGES_PER_TURN) break;
    const raw = String(item?.path || item?.uri || '').trim();
    if (!raw) continue;
    const src = normalizeFilePath(raw);
    const kind = /^https?:\/\//i.test(src) ? 'url' : (machine ? 'remote' : 'local');
    const key = `${kind}|${kind === 'remote' ? (machine || '') : ''}|${src}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      src,
      label: item?.label || baseName(src),
      kind,
      machine: kind === 'remote' ? machine : null,
      explicit: true,
    });
  }
  return out;
};

const ART_LINK_CACHE_MAX = 120;
const artLinkCache = new Map();

export const extractArtifactLinks = (text, machine) => {
  if (!text || !text.includes('](')) return [];
  const cacheKey = `${machine || ''}\0${text}`;
  const hit = artLinkCache.get(cacheKey);
  if (hit) {
    artLinkCache.delete(cacheKey);
    artLinkCache.set(cacheKey, hit);
    return hit;
  }
  const seen = new Set();
  const out = [];
  MD_ART_LINK_RE.lastIndex = 0;
  let m;
  while ((m = MD_ART_LINK_RE.exec(text)) !== null && out.length < 6) {
    const rawPath = normalizeFilePath(String(m[2] || '').replace(/#.*$/, ''));
    if (!rawPath || seen.has(rawPath)) continue;
    seen.add(rawPath);
    out.push({ name: String(m[1] || baseName(rawPath)).trim() || baseName(rawPath), path: rawPath, machine: machine || null });
  }
  if (artLinkCache.size >= ART_LINK_CACHE_MAX) artLinkCache.delete(artLinkCache.keys().next().value);
  artLinkCache.set(cacheKey, out);
  return out;
};

const MAX_IMG_CACHE = 160;

export class ImageCacheManager {
  constructor(deps) {
    this.deps = deps;
    this.cache = new Map();
    this.queue = [];
    this.inFlight = 0;
  }

  get(key) {
    const val = this.cache.get(key);
    if (val !== undefined) {
      this.cache.delete(key);
      this.cache.set(key, val);
    }
    return val;
  }

  setCache(key, val) {
    if (this.cache.has(key)) this.cache.delete(key);
    else if (this.cache.size >= MAX_IMG_CACHE) this.cache.delete(this.cache.keys().next().value);
    this.cache.set(key, val);
  }

  ensure(cx, ref) {
    if (this.deps.checking() || !ref?.key || this.cache.has(ref.key)) return;
    const appDir = this.deps.appHome().replace(/[\\/]+$/, '');
    if (ref.kind === 'local') {
      const directRel = homeRel(ref.src, appDir);
      if (directRel) {
        this.setCache(ref.key, { status: 'ready', rel: directRel, label: ref.label, src: ref.src, explicit: ref.explicit });
        return;
      }
    }
    this.setCache(ref.key, { status: 'loading', rel: null, label: ref.label, src: ref.src, explicit: ref.explicit });
    this.queue.push(ref);
    this.drain(cx);
  }

  async fetchOne(ref, cacheDir, absDst) {
    const { exec, fs, appHome } = this.deps;
    if (fs?.stat) {
      const cached = await fs.stat(absDst).catch(() => null);
      if (cached?.isFile?.() && cached.size > 0) return true;
    }
    const appHomePath = typeof appHome === 'function' ? appHome() : '';
    if (ref.kind === 'local') {
      await fs?.mkdir?.(cacheDir, { recursive: true }).catch(() => {});
      if (exec) {
        const pyRes = await execPythonProbe({ exec, source: LOCAL_COPY_PY, args: [ref.src, absDst], machine: null, timeout: 10000, appHomePath });
        if (pyRes?.code === 0) return true;
        const shRes = await exec('sh', ['-c', 's="$1"; d="$2"; case "$s" in "~/"*) s="$HOME/${s#~/}";; esac; [ -f "$s" ] && cp "$s" "$d"', '_', ref.src, absDst], { timeout: 10000 }).catch(() => null);
        if (shRes?.code === 0) return true;
      }
      if (fs?.stat && fs?.copyFile) {
        try {
          const st = await fs.stat(ref.src);
          if (!st?.isFile?.() || st.size > 12582912) return false;
          await fs.copyFile(ref.src, absDst);
          return true;
        } catch {
          return false;
        }
      }
      return false;
    }
    if (ref.kind === 'url') {
      const res = await exec('curl', ['-fsSL', '--max-time', '10', '--max-filesize', '10485760', '-o', absDst, '--', ref.src], { timeout: 15000 }).catch(() => null);
      return res?.code === 0;
    }
    await fs?.mkdir?.(cacheDir, { recursive: true }).catch(() => {});
    const streamed = await fetchRemoteImageToDisk({ exec, machine: ref.machine, remotePath: ref.src, absDst, appHomePath, timeout: 25000 });
    if (streamed.ok) return true;
    const pyRes = await execPythonProbe({ exec, source: REMOTE_B64_PY, args: [ref.src], machine: ref.machine, timeout: 15000, appHomePath });
    const shRes = pyRes?.code === 0 && pyRes.stdout
      ? pyRes
      : await exec('sh', ['-c', 'p="$1"; case "$p" in "~/"*) p="$HOME/${p#~/}";; esac; [ -f "$p" ] && [ "$(wc -c < "$p")" -le 655360 ] && base64 "$p"', '_', ref.src], { on: ref.machine, timeout: 15000 }).catch(() => null);
    if (shRes?.code === 0 && shRes.stdout && shRes.stdout.length <= QUICKJS_SAFE_B64_MAX) {
      const bytes = decodeBase64(shRes.stdout);
      if (bytes.length > 0) {
        await fs.mkdir(cacheDir, { recursive: true });
        await fs.writeFile(absDst, bytes);
        return true;
      }
    }
    return false;
  }

  drain(cx) {
    if (this.deps.checking()) return;
    while (this.inFlight < 3 && this.queue.length > 0) {
      const ref = this.queue.shift();
      this.inFlight += 1;
      const appDir = this.deps.appHome().replace(/[\\/]+$/, '');
      const cacheDir = `${appDir}/data/chat-layout/img-cache`;
      const rel = `data/chat-layout/img-cache/${fnvHash(ref.key)}.${imageExt(ref.src)}`;
      const absDst = `${appDir}/${rel}`;
      cx.spawn(async (cx) => {
        let ok = false;
        try {
          ok = await this.fetchOne(ref, cacheDir, absDst);
        } catch {
          ok = false;
        } finally {
          this.setCache(ref.key, { status: ok ? 'ready' : 'error', rel: ok ? rel : null, label: ref.label, src: ref.src, explicit: ref.explicit });
          this.inFlight = Math.max(0, this.inFlight - 1);
          cx.notify();
          this.drain(cx);
        }
      });
    }
  }
}
