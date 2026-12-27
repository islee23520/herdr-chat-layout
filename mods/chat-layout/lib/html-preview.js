import * as fs from 'fs/promises';
import { fnvHash, slashed } from './format.js';
import { normalizeFilePath } from './media.js';
import { buildPythonCandidates } from './py-transport.js';

export const HTML_EXT_RE = /\.html?(?:[?#][^\s"'<>()]*)?$/i;
export const HTML_VIEWPORTS = {
  desktop: { key: 'desktop', width: 1280, height: 900, label: '1280' },
  mobile: { key: 'mobile', width: 390, height: 844, label: '390' },
};

const MAX_HTML_CACHE = 64;
const RENDER_TIMEOUT_MS = 18000;

export const HTML_RENDER_PY = [
  'import os,pathlib,shutil,struct,subprocess,sys',
  'src=os.path.abspath(os.path.expanduser(sys.argv[1]))',
  'out_abs=os.path.abspath(sys.argv[2])',
  'w_arg,h_arg=sys.argv[3],sys.argv[4]',
  'if not os.path.isfile(src):',
  ' sys.stderr.write("HTML_NOT_FOUND:"+src); sys.exit(3)',
  'def find_browser():',
  ' names=("google-chrome-stable","google-chrome","chromium","chromium-browser","msedge","microsoft-edge","microsoft-edge-stable","chrome","chrome.exe","msedge.exe","brave-browser","brave")',
  ' for n in names:',
  '  p=shutil.which(n)',
  '  if p: return p',
  ' cands=["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome","/Applications/Chromium.app/Contents/MacOS/Chromium","/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge","/Applications/Brave Browser.app/Contents/MacOS/Brave Browser","/usr/bin/google-chrome-stable","/usr/bin/google-chrome","/usr/bin/chromium","/usr/bin/chromium-browser"]',
  ' for k in ("PROGRAMFILES","PROGRAMFILES(X86)","LOCALAPPDATA"):',
  '  b=os.environ.get(k,"")',
  '  if b:',
  '   for rel in ("Google/Chrome/Application/chrome.exe","Microsoft/Edge/Application/msedge.exe","Chromium/Application/chrome.exe","BraveSoftware/Brave-Browser/Application/brave.exe"):',
  '    cands.append(os.path.join(b,rel))',
  ' for c in cands:',
  '  if os.path.isfile(c): return c',
  ' return None',
  'br=find_browser()',
  'if not br:',
  ' sys.stderr.write("NO_BROWSER: Chrome/Chromium/Edge not found"); sys.exit(2)',
  'os.makedirs(os.path.dirname(out_abs),exist_ok=True)',
  'if os.path.exists(out_abs):',
  ' try: os.remove(out_abs)',
  ' except OSError: pass',
  'url=pathlib.Path(src).as_uri()',
  'flags=["--disable-gpu","--no-sandbox","--hide-scrollbars","--virtual-time-budget=2500","--force-device-scale-factor=2",f"--window-size={w_arg},{h_arg}",f"--screenshot={out_abs}"]',
  'err=""',
  'for mode in ("--headless=new","--headless"):',
  ' try:',
  '  r=subprocess.run([br,mode,*flags,url],capture_output=True,text=True,timeout=14)',
  ' except subprocess.TimeoutExpired:',
  '  err="RENDER_TIMEOUT"; continue',
  ' if os.path.isfile(out_abs) and os.path.getsize(out_abs)>0:',
  '  with open(out_abs,"rb") as fp: hdr=fp.read(24)',
  '  if hdr.startswith(b"\\x89PNG\\r\\n\\x1a\\n") and len(hdr)>=24:',
  '   pw,ph=struct.unpack(">II",hdr[16:24]); sys.stdout.write(f"{pw} {ph}"); sys.exit(0)',
  ' err=(r.stderr or r.stdout or "").strip()[:240]',
  'sys.stderr.write(err or "RENDER_FAILED"); sys.exit(1)',
].join('\n');

export const isHtmlArt = (artOrPath) => {
  if (!artOrPath) return false;
  if (typeof artOrPath === 'string') return HTML_EXT_RE.test(artOrPath.trim());
  if (artOrPath.kind === 'html') return true;
  return HTML_EXT_RE.test(String(artOrPath.path || artOrPath.name || '').trim());
};

export const cleanHtmlPath = (rawPath, homeDir = '') => {
  let p = normalizeFilePath(String(rawPath || '').replace(/[?#].*$/, ''));
  if (!p) return '';
  if (p.startsWith('~/') && homeDir) {
    p = `${slashed(homeDir).replace(/\/+$/, '')}/${p.slice(2)}`;
  }
  return p;
};

export const resolveHtmlViewport = (viewport = 'desktop') =>
  (viewport === 'mobile' ? HTML_VIEWPORTS.mobile : HTML_VIEWPORTS.desktop);

export const htmlPreviewKey = (artOrPath, viewport = 'desktop', machine = null) => {
  const path = typeof artOrPath === 'string'
    ? cleanHtmlPath(artOrPath)
    : cleanHtmlPath(artOrPath?.path || '');
  const mach = machine ?? (typeof artOrPath === 'object' ? artOrPath?.machine : null) ?? '';
  const vp = resolveHtmlViewport(viewport).key;
  return `${mach || ''}|${path}|${vp}`;
};

const resolveAppHome = (appHome) =>
  String(typeof appHome === 'function' ? appHome() : (appHome || '')).replace(/[\\/]+$/, '');

export const htmlCachePaths = (appHome, key, width = 1280, rev = 0) => {
  const base = resolveAppHome(appHome);
  const hash = fnvHash(String(key || ''));
  const suffix = rev > 0 ? `-r${rev}` : '';
  const relPng = `data/chat-layout/html-cache/${hash}-${width}${suffix}.png`;
  const cacheDir = base ? `${base}/data/chat-layout/html-cache` : 'data/chat-layout/html-cache';
  const outPng = base ? `${base}/${relPng}` : relPng;
  const outHtml = `${cacheDir}/${hash}.html`;
  return { base, hash, cacheDir, relPng, outPng, outHtml };
};

export const toFileUrl = (absPath) => {
  const s = slashed(String(absPath || '').trim());
  if (!s) return '';
  if (/^file:\/\//i.test(s)) return s;
  const prefixed = /^[A-Za-z]:\//.test(s) ? `/${s}` : s;
  return `file://${encodeURI(prefixed).replace(/#/g, '%23').replace(/\?/g, '%3F')}`;
};

export const buildHtmlRenderCmd = ({ htmlPath, outPng, width = 1280, height = 900, appHomePath = '' }) => {
  const w = Math.max(240, Math.round(Number(width) || 1280));
  const h = Math.max(240, Math.round(Number(height) || 900));
  const candidates = buildPythonCandidates(null, appHomePath);
  const args = ['-B', '-X', 'utf8', '-c', HTML_RENDER_PY, String(htmlPath || ''), String(outPng || ''), String(w), String(h)];
  const [cmd, pre] = candidates[0];
  return { cmd, args: [...pre, ...args], rawArgs: args, candidates, width: w, height: h };
};

const formatRenderError = (stderr = '', code = 1) => {
  const raw = String(stderr || '').trim();
  if (code === 2 || raw.includes('NO_BROWSER')) {
    return 'Chrome/Chromium/Edge를 찾지 못해 HTML을 렌더링할 수 없습니다. 소스 모드로 확인하세요.';
  }
  if (code === 3 || raw.includes('HTML_NOT_FOUND')) {
    return 'HTML 파일을 찾을 수 없습니다.';
  }
  if (raw.includes('RENDER_TIMEOUT')) {
    return 'HTML 페이지 렌더링 시간이 초과되었습니다.';
  }
  return raw ? `HTML 렌더링 실패: ${raw.slice(0, 140)}` : 'HTML 페이지를 렌더링하지 못했습니다.';
};

const setCacheEntry = (cache, key, val) => {
  if (cache.has(key)) cache.delete(key);
  else if (cache.size >= MAX_HTML_CACHE) cache.delete(cache.keys().next().value);
  cache.set(key, val);
  return val;
};

export const formatArtifactBodyText = (name, content, htmlMode = false) => {
  if (!content) return '';
  if (htmlMode || HTML_EXT_RE.test(String(name || ''))) return `\`\`\`html\n${content}\n\`\`\``;
  if (/\.json$/i.test(String(name || ''))) return `\`\`\`json\n${content}\n\`\`\``;
  return content;
};

export const ensureHtmlPreview = (
  view,
  art,
  { appHome, exec, cx, viewport = 'desktop', htmlContent = '', force = false, checking = null, homeDir = '', fs: fsMod = fs } = {},
) => {
  if (!view || !art?.path || !isHtmlArt(art)) return null;
  const cache = view.htmlPreviewCache || (view.htmlPreviewCache = new Map());
  const vp = resolveHtmlViewport(viewport);
  const machine = art.machine || null;
  const srcPath = cleanHtmlPath(art.path, homeDir);
  if (!srcPath) return null;
  const key = htmlPreviewKey(srcPath, vp.key, machine);
  const prev = cache.get(key);
  if (!force && prev) return prev;
  if (machine && !htmlContent) {
    return { status: 'loading', rel: null, error: null, w: vp.width, h: vp.height, waitingContent: true, rev: prev?.rev || 0 };
  }
  const base = resolveAppHome(appHome);
  if (!base || !exec || !cx || checking?.()) return prev || null;
  const rev = force ? ((prev?.rev || 0) + 1) : (prev?.rev || 0);
  const { cacheDir, relPng, outPng, outHtml } = htmlCachePaths(base, key, vp.width, rev);
  const loadingEntry = setCacheEntry(cache, key, {
    status: 'loading', rel: prev?.rel || null, error: null, w: vp.width, h: vp.height, rev,
  });

  const runRender = async (nextCx) => {
    try {
      let targetHtml = srcPath;
      if (machine) {
        await fsMod.mkdir(cacheDir, { recursive: true });
        await fsMod.writeFile(outHtml, String(htmlContent), 'utf8');
        targetHtml = outHtml;
      }
      const cmdSpec = buildHtmlRenderCmd({ htmlPath: targetHtml, outPng, width: vp.width, height: vp.height, appHomePath: base });
      let lastRes = null;
      for (const [py, pre] of cmdSpec.candidates) {
        const res = await exec(py, [...pre, ...cmdSpec.rawArgs], { timeout: RENDER_TIMEOUT_MS }).catch(() => null);
        if (!res) continue;
        lastRes = res;
        if (res.code === 0) {
          setCacheEntry(cache, key, {
            status: 'ready', rel: relPng, error: null, w: vp.width, h: vp.height, rev,
          });
          nextCx?.notify?.();
          return;
        }
        if (res.code === 2 || res.code === 3) break;
      }
      setCacheEntry(cache, key, {
        status: 'error', rel: null, error: formatRenderError(lastRes?.stderr, lastRes?.code), w: vp.width, h: vp.height, rev,
      });
    } catch (err) {
      setCacheEntry(cache, key, {
        status: 'error', rel: null, error: formatRenderError(err?.message || String(err), 1), w: vp.width, h: vp.height, rev,
      });
    } finally {
      nextCx?.notify?.();
    }
  };

  if (cx.spawn) cx.spawn(runRender);
  else runRender(cx);
  return loadingEntry;
};

export const openHtmlInBrowser = (
  rawPath,
  cx,
  { appHome, machine = null, htmlContent = '', homeDir = '', fs: fsMod = fs } = {},
) => {
  const cleaned = cleanHtmlPath(rawPath, homeDir);
  if (!cleaned) return false;
  if (!machine) {
    const url = toFileUrl(cleaned);
    if (url) cx?.open_url?.(url);
    return Boolean(url);
  }
  const base = resolveAppHome(appHome);
  if (!base || !htmlContent) return false;
  const { cacheDir, outHtml } = htmlCachePaths(base, htmlPreviewKey(cleaned, 'desktop', machine), 1280, 0);
  const stageAndOpen = async () => {
    await fsMod.mkdir(cacheDir, { recursive: true });
    await fsMod.writeFile(outHtml, String(htmlContent), 'utf8');
    const url = toFileUrl(outHtml);
    if (url) cx?.open_url?.(url);
    return url;
  };
  if (cx?.spawn) {
    cx.spawn(async () => { await stageAndOpen().catch(() => {}); });
    return true;
  }
  return stageAndOpen();
};
