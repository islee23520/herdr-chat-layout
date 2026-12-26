const SLASH_TOKEN_RE = /([/$])([^\s/$]*)$/;
const SLASH_ALLOW_BEFORE_RE = /[\s(\[{]|[^\x00-\x7F]/;
const DOLLAR_IGNORE_RE = /^(?:\d|[A-Z_]{2,}$)/;
const TTL_MS = 60000;

export const BUILTIN_SLASH_MAP = {
  agy: [
    ['model', 'Switch model or open GUI config'], ['plan', 'Switch to planning mode'], ['goal', 'Run a long-running goal loop'],
    ['boost', 'Deep reasoning mode'], ['swarm', 'Parallel swarm board'], ['teamwork', 'Multi-milestone team'],
    ['compact', 'Compact context window'], ['clear', 'Start a fresh context'], ['diff', 'Review git diff'],
    ['mcp', 'Inspect or reload MCP servers'], ['status', 'Show session status'], ['tasks', 'List background tasks'],
    ['artifact', 'Review generated artifacts'], ['help', 'Show CLI commands'],
  ].map(([name, description]) => ({ name, description, source: 'builtin' })),
  codex: [
    ['model', 'Switch model or reasoning effort'], ['approvals', 'Set command approval policy'], ['permissions', 'Configure sandbox permissions'],
    ['effort', 'Set reasoning effort level'], ['fast', 'Toggle fast service tier'], ['plan', 'Switch to planning mode'],
    ['compact', 'Compact history'], ['new', 'Start a fresh session'], ['diff', 'Show git diff'],
    ['review', 'Review changes'], ['status', 'Show session status'], ['mcp', 'List MCP servers'], ['help', 'Show commands'],
  ].map(([name, description]) => ({ name, description, source: 'builtin' })),
  omo: [
    ['model', 'Switch model preset'], ['models', 'List or switch models'], ['thinking', 'Adjust reasoning level'],
    ['plan', 'Open planning mode'], ['ulw', 'Ultrawork execution'], ['compact', 'Compact context'],
    ['clear', 'Start a clean context'], ['new', 'Start a new session'], ['status', 'Show session status'],
    ['skills', 'List skills'], ['tasks', 'Show active tasks'], ['help', 'Show commands'],
  ].map(([name, description]) => ({ name, description, source: 'builtin' })),
  claude: [
    ['model', 'Select model'], ['plan', 'Enter plan mode'], ['compact', 'Compact context'],
    ['clear', 'Clear conversation'], ['status', 'Show session status'], ['mcp', 'Manage MCP servers'],
    ['diff', 'Show git diff'], ['review', 'Review changes'], ['help', 'Show commands'],
  ].map(([name, description]) => ({ name, description, source: 'builtin' })),
};

export const resolveCursorOffset = (ta, draft) => {
  const s = String(draft || '');
  try {
    const r = ta?.selected_range?.();
    if (r && Number.isInteger(r.end) && r.end >= 0 && r.end <= s.length) return r.end;
  } catch {}
  return s.length;
};

export const detectSlashQuery = (draft, manualOpen = false, dismissedAt = null, cursor = null) => {
  const raw = String(draft || '');
  if (!manualOpen && dismissedAt !== null && dismissedAt === raw) {
    return { open: false, query: '', startIndex: -1, endIndex: -1, isStandalone: false };
  }
  const end = Number.isInteger(cursor) && cursor >= 0 && cursor <= raw.length ? cursor : raw.length;
  const prefix = raw.slice(0, end);
  const m = SLASH_TOKEN_RE.exec(prefix);
  if (m) {
    const trigger = m[1] === '$' ? '$' : '/';
    const query = m[2] || '';
    const startIndex = end - query.length - 1;
    const before = startIndex > 0 ? prefix[startIndex - 1] : '';
    const skipDollar = trigger === '$' && Boolean(query) && DOLLAR_IGNORE_RE.test(query);
    if (!skipDollar && (!before || SLASH_ALLOW_BEFORE_RE.test(before))) {
      const isStandalone = startIndex === 0 && raw.slice(end).trim().length === 0;
      return trigger === '$'
        ? { open: true, query, startIndex, endIndex: end, isStandalone, trigger: '$' }
        : { open: true, query, startIndex, endIndex: end, isStandalone };
    }
  }
  if (manualOpen) {
    return { open: true, query: '', startIndex: end, endIndex: end, isStandalone: raw.trim().length === 0 };
  }
  return { open: false, query: '', startIndex: -1, endIndex: -1, isStandalone: false };
};

export const applySlashInsert = (draft, det, name) => {
  const s = String(draft || '');
  const trigger = det?.trigger === '$' ? '$' : '/';
  const clean = formatSlashInsert(name, trigger).trimEnd();
  if (det && det.startIndex >= 0 && det.endIndex >= det.startIndex && (s[det.startIndex] === '/' || s[det.startIndex] === '$')) {
    const before = s.slice(0, det.startIndex);
    const after = s.slice(det.endIndex);
    const trail = after.startsWith(' ') ? '' : ' ';
    return { text: `${before}${clean}${trail}${after}`, cursor: before.length + clean.length + 1 };
  }
  const at = det && det.startIndex >= 0 && det.startIndex <= s.length ? det.startIndex : s.length;
  const before = s.slice(0, at);
  const after = s.slice(at);
  const sep = before && !/[\s(\[{,:]$/.test(before) ? ' ' : '';
  const trail = after.startsWith(' ') ? '' : ' ';
  return { text: `${before}${sep}${clean}${trail}${after}`, cursor: before.length + sep.length + clean.length + 1 };
};

export const rankSlashCommand = (cmd, query, trigger = '/') => {
  const q = String(query || '').trim().toLowerCase();
  const name = String(cmd?.name || '').toLowerCase();
  const desc = String(cmd?.description || '').toLowerCase();
  if (!name) return 0;
  if (!q) {
    if (trigger === '$') return (cmd?.source === 'skill' || cmd?.source === 'project') ? 55 : 40;
    return cmd?.source === 'builtin' ? 50 : 40;
  }
  if (name === q) return 100;
  if (name.startsWith(q)) return 90;
  const parts = name.split(/[-_:]/);
  if (parts.some((p) => p.startsWith(q))) return 75;
  if (name.includes(q)) return 60;
  if (desc.includes(q)) return 30;
  return 0;
};

export const filterSlashCommands = (commands, query, trigger = '/') => {
  const list = Array.isArray(commands) ? commands : [];
  const preferSkill = trigger === '$';
  const tieRank = (cmd) => (preferSkill
    ? ((cmd?.source === 'skill' || cmd?.source === 'project') ? -1 : 0)
    : (cmd?.source === 'builtin' ? -1 : 0));
  return list
    .map((cmd, idx) => ({ cmd, score: rankSlashCommand(cmd, query, trigger), idx }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || tieRank(a.cmd) - tieRank(b.cmd) || a.idx - b.idx)
    .map((row) => row.cmd);
};

export const slashCacheKey = (target, provider, nativeCwd = '') => {
  const machine = target?.machine || (target?.address?.includes('/') ? target.address.split('/')[0] : 'local');
  return `${machine}|${provider || 'generic'}|${nativeCwd || target?.cwd || ''}`;
};

export const formatSlashInsert = (name, trigger = '/') => {
  const pfx = trigger === '$' ? '$' : '/';
  const clean = String(name || '').replace(/^[/\$]+/, '').trim();
  return clean ? `${pfx}${clean} ` : pfx;
};

export class SlashCatalog {
  constructor() {
    this.cache = new Map();
    this.inFlight = new Set();
  }

  hasEntry(key) {
    return this.cache.has(key);
  }

  getFresh(key) {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if ((Date.now() - entry.at) >= TTL_MS) return null;
    return entry.commands;
  }

  getAny(key, provider = '') {
    const cached = this.cache.get(key)?.commands;
    if (Array.isArray(cached) && cached.length > 0) return cached;
    return BUILTIN_SLASH_MAP[provider] || [];
  }

  isLoading(key) {
    return this.inFlight.has(key);
  }

  async load(key, loader, force = false) {
    if (!force) {
      const fresh = this.getFresh(key);
      if (fresh) return fresh;
    }
    if (this.inFlight.has(key)) return this.getAny(key);
    this.inFlight.add(key);
    try {
      const cmds = await loader();
      const list = Array.isArray(cmds) ? cmds : [];
      if (list.length > 0) this.cache.set(key, { at: Date.now(), commands: list });
      return list;
    } finally {
      this.inFlight.delete(key);
    }
  }
}
