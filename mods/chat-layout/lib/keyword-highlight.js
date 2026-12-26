export const RAINBOW_DARK = ['#ff6b81', '#ff9f43', '#ffd43b', '#69db7c', '#38d9a9', '#4dabf7', '#b197fc'];
export const RAINBOW_LIGHT = ['#d6336c', '#d9480f', '#b07b00', '#2b8a3e', '#0b7285', '#1971c2', '#6741d9'];

const hexLum = (hex) => {
  const s = String(hex || '').trim().replace(/^#/, '');
  if (s.length !== 6 && s.length !== 8) return 0;
  const r = parseInt(s.slice(0, 2), 16), g = parseInt(s.slice(2, 4), 16), b = parseInt(s.slice(4, 6), 16);
  return Number.isNaN(r + g + b) ? 0 : 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const MAGIC_KEYWORDS = new Map([
  ['ulw', 'ULTRAWORK'],
  ['ultrawork', 'ULTRAWORK'],
  ['ulw-loop', 'GOAL LOOP'],
  ['ulw-plan', 'ULW PLAN'],
  ['ulw-execute', 'ULW EXEC'],
  ['ulw-research', 'RESEARCH'],
  ['ulw-cheat', 'ULW CHEAT'],
  ['ulwcheat', 'ULW CHEAT'],
  ['마법프롬트', 'ULW CHEAT'],
  ['hyperplan', 'HYPERPLAN'],
  ['teammode', 'TEAM MODE'],
  ['팀모드', 'TEAM MODE'],
  ['mass-ulw', 'MASS ULW'],
  ['ultrabrain', 'ULTRABRAIN'],
  ['agy-dag', 'AGY DAG'],
]);

const SPECIAL_SLASH = new Map([
  ['ulw', 'ULTRAWORK'],
  ['ultrawork', 'ULTRAWORK'],
  ['ulw-loop', 'GOAL LOOP'],
  ['ulw-plan', 'ULW PLAN'],
  ['ulw-execute', 'ULW EXEC'],
  ['ulw-research', 'RESEARCH'],
  ['ulw-cheat', 'ULW CHEAT'],
  ['hyperplan', 'HYPERPLAN'],
  ['teammode', 'TEAM MODE'],
  ['teamwork', 'TEAMWORK'],
  ['swarm', 'SWARM'],
  ['boost', 'BOOST'],
  ['goal', 'GOAL'],
  ['plan', 'PLAN'],
  ['grill-me', 'GRILL ME'],
  ['run-workflow', 'WORKFLOW'],
  ['review-work', 'REVIEW'],
  ['visual-qa', 'VISUAL QA'],
  ['frontend', 'SKILL'],
  ['debugging', 'SKILL'],
  ['refactor', 'SKILL'],
  ['programming', 'SKILL'],
  ['git', 'SKILL'],
  ['github', 'SKILL'],
  ['browser', 'BROWSER'],
  ['palace', 'PALACE'],
  ['memory', 'MEMORY'],
  ['dream', 'DREAM'],
  ['reflect', 'REFLECT'],
  ['orch', 'ORCH'],
  ['orchestrator', 'ORCH'],
  ['init-deep', 'INIT DEEP'],
  ['doriterm', 'SKILL'],
  ['fap', 'FAP'],
]);

const MAX_INLINE_CHARS = 1200;
const MAX_INLINE_LINES = 16;
const MAX_MAGIC_BADGES = 8;

const TOKEN_RE = /(?:^|(?<=[\s(\[{,;:!?]))(?:\$([a-z][a-z0-9_-]{1,39})|\/([a-z][a-z0-9_-]{1,39})|(ulw-loop|ulw-plan|ulw-execute|ulw-research|ulw-cheat|ulwcheat|ultrawork|mass-ulw|ultrabrain|hyperplan|teammode|agy-dag|ulw|팀모드|마법프롬트))(?=$|[\s)\]},.;:!?])/gi;

export const isLightTheme = (t) => hexLum(t?.background) > 140;

export const rainbowPalette = (t) => (isLightTheme(t) ? RAINBOW_LIGHT : RAINBOW_DARK);

const classifyMatch = (m) => {
  if (m[1]) {
    if (/^[A-Z_]{2,}$/.test(m[1])) return null;
    const lower = m[1].toLowerCase();
    return { token: `$${m[1]}`, kind: 'skill', label: MAGIC_KEYWORDS.get(lower) || SPECIAL_SLASH.get(lower) || 'SKILL' };
  }
  if (m[2]) {
    const lower = m[2].toLowerCase();
    const label = SPECIAL_SLASH.get(lower);
    if (!label) return null;
    return { token: `/${m[2]}`, kind: 'slash', label };
  }
  if (m[3]) {
    const lower = m[3].toLowerCase();
    const label = MAGIC_KEYWORDS.get(lower);
    if (!label) return null;
    return { token: m[3], kind: 'keyword', label };
  }
  return null;
};

export const extractMagicKeywords = (text) => {
  const raw = String(text || '');
  if (!raw || raw.length > 8000) return [];
  const seen = new Set();
  const out = [];
  TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = TOKEN_RE.exec(raw)) !== null && out.length < MAX_MAGIC_BADGES) {
    const info = classifyMatch(m);
    if (!info) continue;
    const key = info.token.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(info);
  }
  return out;
};

export const tokenizeRainbowLines = (text) => {
  const raw = String(text || '');
  if (!raw || raw.length > MAX_INLINE_CHARS) return null;
  if (raw.includes('```') || /^\s*\|.*\|\s*$/m.test(raw)) return null;
  const lines = raw.split('\n');
  if (lines.length > MAX_INLINE_LINES) return null;
  let found = 0;
  const out = lines.map((line) => {
    const segs = [];
    TOKEN_RE.lastIndex = 0;
    let last = 0;
    let m;
    while ((m = TOKEN_RE.exec(line)) !== null) {
      const info = classifyMatch(m);
      if (!info) continue;
      if (m.index > last) segs.push({ type: 'plain', text: line.slice(last, m.index) });
      segs.push({ type: 'magic', text: info.token, kind: info.kind, label: info.label });
      last = m.index + m[0].length;
      found += 1;
    }
    if (last < line.length) segs.push({ type: 'plain', text: line.slice(last) });
    return segs;
  });
  return found > 0 ? out : null;
};

export const rainbowCharPairs = (token, palette, seedOffset = 0) => {
  const pal = Array.isArray(palette) && palette.length ? palette : RAINBOW_DARK;
  const chars = Array.from(String(token || ''));
  return chars.map((ch, i) => ({ ch, color: pal[(i + seedOffset) % pal.length] }));
};
