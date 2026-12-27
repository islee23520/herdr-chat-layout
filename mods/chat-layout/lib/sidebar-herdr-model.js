import { normalizeMachine } from './launcher.js';
import { isRealAgent } from './channels.js';

export const SPACE_MARK_COLORS = ['#22a99a', '#e3814f', '#5b8def', '#8b7cf6', '#3fae6a', '#d9649a'];
export const SPACE_COLOR_MAP = {
  ansi6: '#22a99a', ansi3: '#e3814f', ansi4: '#5b8def',
  ansi5: '#8b7cf6', ansi2: '#3fae6a', ansi1: '#d9649a',
};
export const AGENT_RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
export const PRIORITY_SECTIONS = [
  { rank: 4, id: 'sec-4', label: 'Needs you', status: 'blocked' },
  { rank: 2, id: 'sec-2', label: 'Working', status: 'working' },
  { rank: 3, id: 'sec-3', label: 'Done', status: 'done' },
  { rank: 1, id: 'sec-1', label: 'Idle', status: 'idle' },
];

const hashIdx = (str, len) => {
  let h = 2166136261;
  for (const ch of String(str || '')) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
  return Math.abs(h) % len;
};

export const cleanSpaceLabel = (raw) => String(raw || '').trim().replace(/^#+\s*/, '');

export const spaceMarkGlyph = (name) => {
  const clean = cleanSpaceLabel(name);
  if (!clean) return '?';
  const chars = [...clean];
  return chars[0].toUpperCase();
};

export const spaceMarkColor = (spaceId, spaceName, sharedColors = null) => {
  const stored = sharedColors && spaceId ? sharedColors[spaceId] : null;
  if (typeof stored === 'string' && stored) {
    if (stored.startsWith('#')) return stored;
    if (SPACE_COLOR_MAP[stored]) return SPACE_COLOR_MAP[stored];
  }
  return SPACE_MARK_COLORS[hashIdx(spaceId || spaceName, SPACE_MARK_COLORS.length)];
};

export const formatGitTail = (spaceName, branch) => {
  const b = String(branch || '').trim();
  if (!b || b === 'main' || b === 'master' || b === 'HEAD') return '';
  if (b.toLowerCase() === cleanSpaceLabel(spaceName).toLowerCase()) return '';
  return b;
};

export const formatElapsedShort = (sinceMs, now = Date.now()) => {
  if (!sinceMs || sinceMs <= 0 || sinceMs > now) return '';
  const m = Math.floor((now - sinceMs) / 60000);
  if (m < 1) return '<1m';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
};

const cleanAgentTitle = (raw) =>
  String(raw || '').replace(/^(?:\[ [!.] \] |[^\p{L}\p{N}\p{Ps}\p{Pi}]+)/u, '').trim();

export const resolveAgentDetail = (agent, paneMap, termByAddr) => {
  const p = agent.pane ? paneMap.get(agent.pane) : null;
  const tm = agent.address ? termByAddr.get(agent.address) : null;
  const progName = String(agent.program?.name || agent.app || tm?.agent || '').trim();
  const progLow = progName.toLowerCase();
  const rawTitle = cleanAgentTitle(agent.title || p?.title || tm?.title || '');
  const isPath = /^[~/]|^[A-Za-z]:\\/.test(rawTitle);
  const tabName = String(agent.tab_name || '').trim();
  const isNumericTab = /^\d+$/.test(tabName);
  if (rawTitle && !isPath && rawTitle.toLowerCase() !== progLow && rawTitle !== agent.address) return rawTitle;
  if (tabName && !isNumericTab && tabName.toLowerCase() !== progLow) return tabName;
  if (agent.pane_name && String(agent.pane_name).toLowerCase() !== progLow) return String(agent.pane_name).trim();
  return progName || tabName || agent.address || 'Agent';
};

export const buildHerdrSpacesModel = ({
  machineList = [],
  spaceList = [],
  allPanes = [],
  liveTerminals = [],
  allAgents = [],
  hiddenAddrs = new Set(),
  spaceOrder = [],
  archivedSet = new Set(),
  query = '',
}) => {
  const q = String(query || '').trim().toLowerCase();
  const termByAddr = new Map();
  for (const tm of liveTerminals) if (tm?.address) termByAddr.set(tm.address, tm);
  const panesBySpace = new Map();
  for (const p of allPanes) {
    if (!p?.space) continue;
    if (!panesBySpace.has(p.space)) panesBySpace.set(p.space, []);
    panesBySpace.get(p.space).push(p);
  }
  const agentsBySpace = new Map();
  for (const a of allAgents) {
    if (!a?.space || !isRealAgent(a, termByAddr.get(a.address)) || hiddenAddrs.has(a.address)) continue;
    if (!agentsBySpace.has(a.space)) agentsBySpace.set(a.space, []);
    agentsBySpace.get(a.space).push(a);
  }

  const orderIdx = new Map((Array.isArray(spaceOrder) ? spaceOrder : []).map((id, i) => [id, i]));
  const sortedSpaces = [...spaceList].sort((a, b) => {
    const ai = orderIdx.has(a.id) ? orderIdx.get(a.id) : 99999;
    const bi = orderIdx.has(b.id) ? orderIdx.get(b.id) : 99999;
    return ai - bi;
  });

  const machineMap = new Map();
  const ensureMachine = (rawName, info = null) => {
    const norm = normalizeMachine(rawName);
    const id = norm || '__local__';
    if (!machineMap.has(id)) {
      const ready = !norm || info?.layout === 'ready' || info?.state === 'connected';
      machineMap.set(id, { id, name: norm, label: norm || 'This computer', ready, spaces: [] });
    }
    return machineMap.get(id);
  };
  ensureMachine(null, { layout: 'ready' });
  for (const m of machineList) ensureMachine(m?.name, m);

  let totalSpaces = 0;
  for (const s of sortedSpaces) {
    const mach = normalizeMachine(s?.machine);
    const spPanes = panesBySpace.get(s.id) || [];
    const spAgents = agentsBySpace.get(s.id) || [];
    const cwd = spPanes.find((p) => p?.cwd)?.cwd
      || spPanes.map((p) => termByAddr.get(p.terminal)?.foreground?.cwd || termByAddr.get(p.terminal)?.cwd).find(Boolean)
      || '';
    const branch = spPanes.find((p) => p?.branch)?.branch || '';
    const name = cleanSpaceLabel(s.name || 'space');
    const gitTail = formatGitTail(name, branch);
    const archKey = `${mach || 'local'}::space::${s.id}`;
    if (archivedSet.has(archKey)) continue;
    if (q && !`${name} ${gitTail} ${cwd} ${mach || 'local'}`.toLowerCase().includes(q)) continue;
    const grp = ensureMachine(mach);
    const primaryAgent = spAgents.find((a) => a.status === 'blocked')
      || spAgents.find((a) => a.focused)
      || spAgents[0]
      || null;
    const isWorktree = Boolean(cwd && /(?:^|[\\/])[^\\/]+-(?:wt|worktree|v\d+|feat|fix)(?:$|[\\/])/i.test(cwd));
    grp.spaces.push({
      space: s,
      id: s.id,
      machine: mach,
      name,
      cwd,
      branch,
      gitTail,
      isWorktree,
      active: Boolean(s.active),
      status: s.status || primaryAgent?.status || null,
      agentCount: spAgents.length,
      primaryAgent,
      panes: spPanes,
      archiveKey: archKey,
    });
    totalSpaces += 1;
  }

  const groups = [...machineMap.values()]
    .filter((g) => g.spaces.length > 0 || !q)
    .sort((a, b) => {
      if (a.name === null && b.name !== null) return -1;
      if (b.name === null && a.name !== null) return 1;
      return a.label.localeCompare(b.label);
    });
  return { groups, totalSpaces, multiMachine: groups.length > 1 };
};

export const buildHerdrAgentsModel = ({
  chatAgents = [],
  liveTerminals = [],
  paneMap = new Map(),
  pins = [],
  pinOverrides = null,
  sortMode = 'priority',
  query = '',
  changedMap = {},
  now = Date.now(),
}) => {
  const q = String(query || '').trim().toLowerCase();
  const termByAddr = new Map();
  for (const tm of liveTerminals) if (tm?.address) termByAddr.set(tm.address, tm);
  const pinSet = new Set();
  for (const p of Array.isArray(pins) ? pins : []) {
    if (p?.id) pinSet.add(String(p.id));
    if (p?.address) pinSet.add(String(p.address));
    if (p?.key) pinSet.add(String(p.key));
  }
  const listed = new Map(chatAgents.map((a) => [a.address, a.status || 'idle']));

  const buildTree = (parentAddr, depth = 0) => {
    if (depth > 3) return [];
    const kids = liveTerminals.filter((k) => k?.parent === parentAddr && k?.state === 'live');
    return kids.flatMap((k, i) => {
      const last = i === kids.length - 1;
      const rawSt = listed.has(k.address) ? listed.get(k.address) : (k.status === 'error' ? 'blocked' : (k.status === 'done' ? 'idle' : (k.status || 'idle')));
      return [
        { terminal: k, address: k.address, name: k.name || k.template || k.program?.name || k.address, status: rawSt, isLast: last, depth, hasPane: listed.has(k.address) },
        ...buildTree(k.address, depth + 1),
      ];
    });
  };

  const nestedAddrs = new Set();
  const subsByParent = new Map();
  for (const a of chatAgents) {
    const subs = buildTree(a.address);
    subsByParent.set(a.address, subs);
    for (const s of subs) nestedAddrs.add(s.address);
  }

  const rows = [];
  for (const a of chatAgents) {
    const ov = pinOverrides && pinOverrides[a.address];
    const hasFreshOv = Boolean(ov && now - (ov.at || 0) < 4000);
    const pinned = hasFreshOv
      ? Boolean(ov.pinned)
      : Boolean(a.pinned || pinSet.has(a.address) || pinSet.has(`item:${a.address}`));
    if (!pinned && nestedAddrs.has(a.address)) continue;
    const spaceName = cleanSpaceLabel(a.space_name || '');
    const detail = resolveAgentDetail(a, paneMap, termByAddr);
    const machine = a.address?.includes('/') ? a.address.split('/')[0] : null;
    if (q && !`${spaceName} ${detail} ${a.address} ${machine || ''}`.toLowerCase().includes(q)) continue;
    const subs = subsByParent.get(a.address) || [];
    const ownRank = AGENT_RANK[a.status] || 1;
    const subRank = subs.reduce((m, s) => Math.max(m, AGENT_RANK[s.status === 'done' ? 'idle' : s.status] || 0), 0);
    rows.push({
      agent: a,
      address: a.address,
      paneId: a.pane,
      spaceId: a.space,
      spaceName: spaceName || detail,
      detail,
      machine,
      status: a.status || 'idle',
      pinned,
      rank: Math.max(ownRank, subRank),
      sinceMs: changedMap[a.address]?.at || 0,
      subs,
    });
  }

  const byPriority = sortMode !== 'grouped';
  const pinnedRows = rows.filter((r) => r.pinned);
  const rest = rows.filter((r) => !r.pinned);
  if (byPriority) rest.sort((x, y) => y.rank - x.rank || y.sinceMs - x.sinceMs || (y.agent.seq || 0) - (x.agent.seq || 0));

  const groups = [];
  if (pinnedRows.length) groups.push({ id: 'pinned', label: 'Pinned', status: null, items: pinnedRows });
  if (byPriority) {
    for (const sec of PRIORITY_SECTIONS) {
      const items = rest.filter((r) => r.rank === sec.rank);
      if (items.length) groups.push({ id: sec.id, label: sec.label, status: sec.status, items });
    }
  } else {
    const bySpace = new Map();
    for (const r of rest) {
      const gid = `sp-${r.spaceId || r.spaceName}`;
      if (!bySpace.has(gid)) bySpace.set(gid, { id: gid, label: r.spaceName || 'Workspace', status: null, items: [] });
      bySpace.get(gid).items.push(r);
    }
    groups.push(...bySpace.values());
  }

  const needsCount = rows.filter((r) => r.status === 'blocked').length;
  return { groups, totalAgents: rows.length, needsCount, byPriority };
};
