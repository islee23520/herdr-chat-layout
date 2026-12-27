export const WCAG_AA_TEXT_RATIO = 4.5;

const BLACK_RGB = [0, 0, 0];
const WHITE_RGB = [255, 255, 255];
const DARK_LANES = ['#8ab4f8', '#9ece6a', '#c4a7ff', '#e8b86d', '#7dcfff', '#ff8fa3', '#73daca', '#ffa66b'];
const LIGHT_LANES = ['#1d4ed8', '#146c32', '#7e22ce', '#9a4207', '#0369a1', '#be123c', '#0f766e', '#b93815'];

const parseHexRgb = (hex) => {
  if (!hex || typeof hex !== 'string') return null;
  const trimmed = hex.trim();
  if (!trimmed.startsWith('#')) return null;
  const h = trimmed.slice(1);
  if (h.length === 3) {
    const r = parseInt(h[0] + h[0], 16);
    const g = parseInt(h[1] + h[1], 16);
    const b = parseInt(h[2] + h[2], 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b];
  }
  if (h.length >= 6) {
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b];
  }
  return null;
};

const toHex = ([r, g, b]) =>
  `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;

const normalizeHex = (hex) => {
  const rgb = parseHexRgb(hex);
  return rgb ? toHex(rgb) : null;
};

const rgbLuminance = ([r, g, b]) => {
  const lin = (v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};

const rgbContrast = (a, b) => {
  const l1 = rgbLuminance(a);
  const l2 = rgbLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
};

const mixRgb = (start, target, weight) => {
  const inv = 255 - weight;
  return [
    Math.floor((start[0] * inv + target[0] * weight + 127) / 255),
    Math.floor((start[1] * inv + target[1] * weight + 127) / 255),
    Math.floor((start[2] * inv + target[2] * weight + 127) / 255),
  ];
};

const binarySearchMix = (start, target, predicate) => {
  let lo = 0;
  let hi = 255;
  let best = target;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cand = mixRgb(start, target, mid);
    if (predicate(cand)) {
      best = cand;
      if (mid === 0) break;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return best;
};

export const relativeLuminance = (hex) => {
  const rgb = parseHexRgb(hex);
  return rgb ? rgbLuminance(rgb) : 0.1;
};

export const contrastRatio = (fgHex, bgHex) => {
  const a = parseHexRgb(fgHex);
  const b = parseHexRgb(bgHex);
  if (!a || !b) return 1;
  return rgbContrast(a, b);
};

export const isDarkColor = (hex) => relativeLuminance(hex) < 0.35;

export const contrastFg = (bgHex) => {
  const bg = parseHexRgb(bgHex);
  if (!bg) return '#ffffff';
  const darkInk = [17, 24, 39];
  return rgbContrast(darkInk, bg) > rgbContrast(WHITE_RGB, bg) ? '#111827' : '#ffffff';
};

export const clampContrast = (candidateHex, bgOrSurfaces, minRatio = WCAG_AA_TEXT_RATIO, mode = null) => {
  const fg = parseHexRgb(candidateHex);
  if (!fg) return null;
  const rawList = Array.isArray(bgOrSurfaces) ? bgOrSurfaces : [bgOrSurfaces];
  const surfaces = rawList.map(parseHexRgb).filter(Boolean);
  if (surfaces.length === 0) return toHex(fg);
  const meets = (rgb) => surfaces.every((bg) => rgbContrast(rgb, bg) >= minRatio);
  if (meets(fg)) return toHex(fg);
  const dark = mode === 'dark' ? true : (mode === 'light' ? false : rgbLuminance(surfaces[0]) < 0.35);
  const primary = dark ? WHITE_RGB : BLACK_RGB;
  const fallback = dark ? BLACK_RGB : WHITE_RGB;
  if (meets(primary)) return toHex(binarySearchMix(fg, primary, meets));
  if (meets(fallback)) return toHex(binarySearchMix(fg, fallback, meets));
  const minW = Math.min(...surfaces.map((bg) => rgbContrast(WHITE_RGB, bg)));
  const minB = Math.min(...surfaces.map((bg) => rgbContrast(BLACK_RGB, bg)));
  return toHex(minW >= minB ? WHITE_RGB : BLACK_RGB);
};

const pickContrast = (candidate, bg, dark, fallback) => {
  const mode = dark ? 'dark' : 'light';
  const seed = normalizeHex(candidate) || normalizeHex(fallback) || (dark ? '#ffffff' : '#111827');
  return clampContrast(seed, bg, WCAG_AA_TEXT_RATIO, mode) || fallback;
};

const SEM_CACHE = new Map();
let activeGonowdTheme = null;

const normalizeTokenInput = (payload) => {
  if (!payload || typeof payload !== 'object') return null;
  const src = payload.tokens && typeof payload.tokens === 'object' ? payload.tokens : payload;
  const colors = src.colors && typeof src.colors === 'object' ? src.colors : src;
  const bg = normalizeHex(colors.bg || colors.background);
  if (!bg) return null;
  const mode = src.mode === 'light' || src.mode === 'dark' ? src.mode : (isDarkColor(bg) ? 'dark' : 'light');
  const dark = mode === 'dark';
  const chrome = normalizeHex(colors.chrome) || bg;
  const raised = normalizeHex(colors.raised || colors.surface) || chrome;
  const surfaces = [bg, chrome, raised];
  const clampAll = (v, fb) => clampContrast(normalizeHex(v) || fb, surfaces, WCAG_AA_TEXT_RATIO, mode) || fb;
  const fg = clampAll(colors.fg || colors.foreground, dark ? '#f8fafc' : '#111827');
  const muted = clampAll(colors.muted, dark ? '#94a3b8' : '#4b5563');
  const dim = clampAll(colors.dim || colors.idle, dark ? '#94a3b8' : '#475569');
  const accent = normalizeHex(colors.accent) || (dark ? '#7aa2f7' : '#1d4ed8');
  const secondary = normalizeHex(colors.secondary) || accent;
  const error = normalizeHex(colors.error || colors.blocked) || (dark ? '#f7768e' : '#be123c');
  const green = clampContrast(normalizeHex(colors.green || colors.done) || (dark ? '#9ece6a' : '#15803d'), bg, WCAG_AA_TEXT_RATIO, mode);
  const yellow = clampContrast(normalizeHex(colors.yellow || colors.working) || (dark ? '#e0af68' : '#b45309'), bg, WCAG_AA_TEXT_RATIO, mode);
  const border = normalizeHex(colors.border) || (dark ? '#334155' : '#d7d9df');
  const onSurface = (cand, surf) => {
    const c = normalizeHex(cand);
    if (c && contrastRatio(c, surf) >= WCAG_AA_TEXT_RATIO) return c;
    return contrastFg(surf);
  };
  const ansiRaw = Array.isArray(colors.ansi) ? colors.ansi : [];
  const ansi = {};
  for (let i = 0; i < 16; i += 1) {
    const hex = normalizeHex(ansiRaw[i]);
    if (hex) ansi[`ansi${i}`] = hex;
  }
  const genNum = Number(src.generation ?? payload.themeGeneration ?? payload.generation ?? 0);
  const fontVal = Number(src.fontBaseSize ?? src.font?.baseSize ?? src.font?.size ?? src.font ?? 12);
  const radVal = Number(src.radius ?? src.rounding ?? payload.rounding ?? 0);
  return {
    schemaVersion: Number(src.schemaVersion || 1),
    name: String(src.name || payload.name || 'omarchy'),
    generation: Number.isFinite(genNum) && genNum >= 0 ? Math.floor(genNum) : 0,
    mode,
    source: String(src.source || 'omarchy'),
    background: bg,
    foreground: fg,
    chrome,
    surface: raised,
    raised,
    muted,
    dim,
    border,
    accent,
    accentFg: onSurface(colors.accentFg, accent),
    secondary,
    secondaryFg: onSurface(colors.secondaryFg, secondary),
    error,
    errorFg: onSurface(colors.errorFg, error),
    blocked: clampContrast(error, bg, WCAG_AA_TEXT_RATIO, mode) || error,
    done: green,
    working: yellow,
    green,
    yellow,
    fontBaseSize: Number.isFinite(fontVal) && fontVal >= 8 && fontVal <= 32 ? fontVal : 12,
    radius: Number.isFinite(radVal) && radVal >= 0 && radVal <= 32 ? radVal : 0,
    ...ansi,
  };
};

export const applyGonowdThemeTokens = (payload, opts = {}) => {
  const next = normalizeTokenInput(payload);
  if (!next) return { applied: false, reason: 'invalid', tokens: activeGonowdTheme };
  if (!opts.force && activeGonowdTheme && next.generation > 0 && next.generation < activeGonowdTheme.generation) {
    return { applied: false, reason: 'stale', tokens: activeGonowdTheme };
  }
  activeGonowdTheme = next;
  SEM_CACHE.clear();
  return { applied: true, tokens: activeGonowdTheme };
};

export const getGonowdThemeTokens = () => activeGonowdTheme;

export const resetGonowdThemeTokens = () => {
  activeGonowdTheme = null;
  SEM_CACHE.clear();
};

export const resolveActiveTheme = (baseTheme = {}, sharedTheme = null) => {
  const live = sharedTheme && typeof sharedTheme === 'object' && sharedTheme.background ? sharedTheme : activeGonowdTheme;
  if (live) return { ...baseTheme, ...live };
  if (baseTheme?.background?.toLowerCase() === '#ffffff') {
    return { ...baseTheme, foreground: '#1d1d1f', chrome: '#f5f5f7', muted: '#5f636c', dim: '#737783', accent: '#0066cc', selected: '#e4effc', hover: '#ebedf1', border: '#e5e6e9', input: '#d7d9df' };
  }
  return baseTheme;
};

export const semanticTokens = (t = {}) => {
  const bg = normalizeHex(t?.background || t?.bg) || '#1a1b26';
  const key = `${bg}|${t?.accent || ''}|${t?.working || ''}|${t?.blocked || ''}|${t?.done || ''}|${t?.idle || ''}|${t?.muted || ''}|${t?.dim || ''}|${t?.ansi1 || ''}|${t?.ansi2 || ''}|${t?.ansi3 || ''}|${t?.ansi4 || ''}`;
  const cached = SEM_CACHE.get(key);
  if (cached) return cached;
  const dark = isDarkColor(bg);
  const mode = dark ? 'dark' : 'light';
  const working = pickContrast(t?.working || t?.yellow || t?.ansi3, bg, dark, dark ? '#e0af68' : '#b45309');
  const blocked = pickContrast(t?.blocked || t?.error || t?.ansi1, bg, dark, dark ? '#f7768e' : '#be123c');
  const done = pickContrast(t?.done || t?.green || t?.ansi2, bg, dark, dark ? '#9ece6a' : '#15803d');
  const info = pickContrast(t?.accent || t?.ansi4, bg, dark, dark ? '#7aa2f7' : '#1d4ed8');
  const idle = pickContrast(t?.idle || t?.dim, bg, dark, dark ? '#94a3b8' : '#475569');
  const subtleText = pickContrast(t?.muted || t?.dim, bg, dark, dark ? '#94a3b8' : '#4b5563');
  const dangerBg = dark ? '#dc2626' : '#be123c';
  const laneColors = (dark ? DARK_LANES : LIGHT_LANES).map((c) => clampContrast(c, bg, WCAG_AA_TEXT_RATIO, mode) || c);
  const val = { dark, working, blocked, done, info, idle, subtleText, dangerBg, laneColors, contrastFg };
  if (SEM_CACHE.size >= 16) SEM_CACHE.clear();
  SEM_CACHE.set(key, val);
  return val;
};

export const middleEllipsis = (text, maxChars = 18) => {
  const s = String(text || '');
  const cap = Math.max(8, Number(maxChars) || 18);
  if (s.length <= cap) return s;
  const tailLen = Math.max(4, Math.min(7, Math.floor((cap - 1) * 0.4)));
  const headLen = Math.max(3, cap - tailLen - 1);
  return `${s.slice(0, headLen)}…${s.slice(s.length - tailLen)}`;
};

export const fmtElapsedSec = (sec) => {
  const n = Math.round(Number(sec) || 0);
  if (n <= 0) return '';
  if (n < 60) return `${n}s`;
  const m = Math.floor(n / 60);
  const s = n % 60;
  if (m < 60) return s ? `${m}m ${s}s` : `${m}m`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm ? `${h}h ${rm}m` : `${h}h`;
};
