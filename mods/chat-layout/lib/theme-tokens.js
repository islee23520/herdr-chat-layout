const parseHexRgb = (hex) => {
  if (!hex || typeof hex !== 'string' || !hex.startsWith('#')) return null;
  const h = hex.slice(1);
  if (h.length === 3) {
    return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
  }
  if (h.length >= 6) {
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b];
  }
  return null;
};

export const relativeLuminance = (hex) => {
  const rgb = parseHexRgb(hex);
  if (!rgb) return 0.1;
  const lin = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
};

export const isDarkColor = (hex) => relativeLuminance(hex) < 0.35;

export const contrastFg = (bgHex) => (relativeLuminance(bgHex) > 0.38 ? '#111827' : '#ffffff');

const DARK_LANES = ['#8ab4f8', '#9ece6a', '#c4a7ff', '#e8b86d', '#7dcfff', '#ff8fa3', '#73daca', '#ffa66b'];
const LIGHT_LANES = ['#1d4ed8', '#146c32', '#7e22ce', '#9a4207', '#0369a1', '#be123c', '#0f766e', '#b93815'];

const pickContrast = (candidate, dark, fallback) => {
  if (!candidate || typeof candidate !== 'string' || !candidate.startsWith('#')) return fallback;
  const lum = relativeLuminance(candidate);
  if (dark) return lum >= 0.16 ? candidate : fallback;
  return lum <= 0.34 ? candidate : fallback;
};

const SEM_CACHE = new Map();

export const semanticTokens = (t = {}) => {
  const key = `${t?.background || ''}|${t?.accent || ''}|${t?.working || ''}|${t?.blocked || ''}|${t?.done || ''}|${t?.idle || ''}|${t?.muted || ''}|${t?.dim || ''}|${t?.ansi1 || ''}|${t?.ansi2 || ''}|${t?.ansi3 || ''}|${t?.ansi4 || ''}`;
  const cached = SEM_CACHE.get(key);
  if (cached) return cached;
  const dark = isDarkColor(t?.background || '#1a1b26');
  const working = pickContrast(t?.working || t?.ansi3, dark, dark ? '#e0af68' : '#b45309');
  const blocked = pickContrast(t?.blocked || t?.ansi1, dark, dark ? '#f7768e' : '#be123c');
  const done = pickContrast(t?.done || t?.ansi2, dark, dark ? '#9ece6a' : '#15803d');
  const info = pickContrast(t?.accent || t?.ansi4, dark, dark ? '#7aa2f7' : '#1d4ed8');
  const idle = pickContrast(t?.idle || t?.dim, dark, dark ? '#64748b' : '#475569');
  const subtleText = pickContrast(t?.muted || t?.dim, dark, dark ? '#94a3b8' : '#4b5563');
  const dangerBg = dark ? '#dc2626' : '#be123c';
  const laneColors = dark ? [...DARK_LANES] : [...LIGHT_LANES];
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
