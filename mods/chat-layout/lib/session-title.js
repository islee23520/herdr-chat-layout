import { bareAddr } from './format.js';
import { inferSessionRole, makeMonogram } from './personas.js';

export const SESSION_TITLES_KEY = 'chat-layout.session-titles';
const MAX_TITLES = 120;
const AUTO_TAB_RE = /^tab\s*#\d+$/i;
const SUB_TAB_RE = /^sub\s+of\b/i;
const PATH_ONLY_RE = /^(?:[A-Za-z]:[\\/]|\\\\|~\/|\/)\S+$/;
const EXE_PATH_RE = /^(?:[A-Za-z]:[\\/]|\\\\|\/).+\.(?:exe|cmd|bat|ps1|com|sh|app)$/i;
const SHELL_EXE_RE = /(?:^|[\\/])(?:pwsh|powershell|cmd|bash|zsh|fish|sh|wsl|wt|conhost|node|python3?)(?:\.exe)?$/i;
const GENERIC_TITLE_RE = /^(?:agent|session|terminal|shell|powershell|pwsh|cmd|bash|zsh|fish|agy|claude|codex|omo)$/i;
const UUID_TITLE_RE = /(?:resume\s+conversation|conversation)\s+[0-9a-f-]{8,}/i;

const isNoiseTitle = (s) => !s || PATH_ONLY_RE.test(s) || EXE_PATH_RE.test(s) || SHELL_EXE_RE.test(s) || GENERIC_TITLE_RE.test(s) || UUID_TITLE_RE.test(s);

const cleanLine = (raw, maxLen = 58) => {
  const line = String(raw || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[`*_#]+/g, ' ')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find((s) => s && !PATH_ONLY_RE.test(s) && !EXE_PATH_RE.test(s) && !SHELL_EXE_RE.test(s) && !s.startsWith('[hc]')) || '';
  const collapsed = line.replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';
  return collapsed.length > maxLen ? `${collapsed.slice(0, maxLen - 1).trimEnd()}…` : collapsed;
};

export const formatSessionDisplayLabel = (session, persona = null) => {
  if (!session) return 'Session';
  if (persona?.displayName) return persona.displayName;
  const runtime = persona?.runtime || inferSessionRole(session);
  const rawTab = String(session.tabLabel || '').trim();
  const hasTab = Boolean(rawTab && !AUTO_TAB_RE.test(rawTab) && !SUB_TAB_RE.test(rawTab)
    && rawTab.toLowerCase() !== runtime.toLowerCase());
  const rawName = String(session.name || '').trim();
  const hasName = Boolean(rawName && !GENERIC_TITLE_RE.test(rawName)
    && rawName.toLowerCase() !== runtime.toLowerCase()
    && rawName.toLowerCase() !== rawTab.toLowerCase());
  const detail = hasTab ? rawTab : (hasName ? rawName : '');
  if (detail && detail.toLowerCase() !== runtime.toLowerCase()) return `${runtime} · ${detail}`;
  return runtime || rawName || bareAddr(session.address) || 'Session';
};

export const formatSessionMonogram = (session, persona = null) => {
  if (persona?.monogram) return persona.monogram;
  const runtime = persona?.runtime || inferSessionRole(session);
  const map = { AGY: 'AG', Claude: 'CL', Codex: 'CX', OmO: 'OM', Shell: 'SH', Worker: 'WK' };
  return map[runtime] || makeMonogram(runtime || session?.name || 'S');
};

const firstUserSnippet = (turns) => {
  if (!Array.isArray(turns)) return '';
  for (const turn of turns) {
    if (turn?.role !== 'user') continue;
    const snip = cleanLine(turn.text, 56);
    if (snip) return snip;
  }
  return '';
};

export const deriveSessionTitle = ({ target = null, nativeState = null, transcript = null, persona = null, channel = null } = {}) => {
  if (!target) return channel?.name ? `# ${channel.name}` : '';
  if (target.isDori) return target.name || 'Dori';
  if (target.isRoom) return `# ${channel?.name || target.spaceName || target.name || 'Room'}`;
  const customTitle = cleanLine(persona?.bio, 56);
  if (!isNoiseTitle(customTitle)) return customTitle;
  const convTitle = cleanLine(nativeState?.convTitle, 56);
  if (!isNoiseTitle(convTitle)) return convTitle;
  const rawTitle = cleanLine(target.title, 56);
  if (!isNoiseTitle(rawTitle)) return rawTitle;
  const fromNative = firstUserSnippet(nativeState?.turns);
  if (fromNative) return fromNative;
  const fromTranscript = firstUserSnippet(transcript?.turns);
  if (fromTranscript) return fromTranscript;
  const duty = cleanLine(persona?.duty, 56);
  if (!isNoiseTitle(duty)) return duty;
  const base = formatSessionDisplayLabel(target, persona);
  const branch = String(target.branch || '').trim();
  return branch && !base.includes(branch) ? `${base} (${branch})` : base;
};

export const getSessionTitle = (address, { shared } = {}) => {
  if (!address || typeof shared !== 'function') return '';
  const map = shared(SESSION_TITLES_KEY);
  return map && typeof map === 'object' ? String(map[address] || '') : '';
};

export const publishSessionTitle = (address, title, { shared, setShared } = {}) => {
  const addr = String(address || '').trim();
  const clean = String(title || '').trim();
  if (!addr || !clean || typeof setShared !== 'function') return;
  const prev = shared?.(SESSION_TITLES_KEY);
  const cur = prev && typeof prev === 'object' && !Array.isArray(prev) ? prev : {};
  if (cur[addr] === clean) return;
  const entries = Object.entries({ ...cur, [addr]: clean });
  const next = Object.fromEntries(entries.slice(-MAX_TITLES));
  setShared(SESSION_TITLES_KEY, next);
};
