import { normalizeMachine } from './launcher.js';
import { isRealAgent } from './channels.js';
import { buildParentIndex, resolveParentAddress } from './dori-visibility.js';

export const SPACE_MARK_COLORS = ['#22a99a', '#e3814f', '#5b8def', '#8b7cf6', '#3fae6a', '#d9649a'];
export const SPACE_COLOR_MAP = {
  ansi6: '#22a99a', ansi3: '#e3814f', ansi4: '#5b8def',
  ansi5: '#8b7cf6', ansi2: '#3fae6a', ansi1: '#d9649a',
};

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
      agents: spAgents,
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
  spacesModel = null,
  hiddenAddrs = new Set(),
  machineList = [],
  query = '',
  changedMap = {},
  now = Date.now(),
}) => {
  const q = String(query || '').trim().toLowerCase();
  const termByAddr = new Map();
  for (const tm of liveTerminals) if (tm?.address) termByAddr.set(tm.address, tm);
  const parentIdx = buildParentIndex(liveTerminals, machineList);
  const pinSet = new Set();
  for (const p of Array.isArray(pins) ? pins : []) {
    if (p?.id) pinSet.add(String(p.id));
    if (p?.address) pinSet.add(String(p.address));
    if (p?.key) pinSet.add(String(p.key));
  }
  const listed = new Map(chatAgents.map((a) => [a.address, a.status || 'idle']));
  const spaceRank = new Map();
  if (spacesModel?.groups) {
    let idx = 0;
    for (const g of spacesModel.groups) {
      for (const sp of (g.spaces || [])) {
        if (sp?.id && !spaceRank.has(sp.id)) { spaceRank.set(sp.id, idx); idx += 1; }
      }
    }
  }

  const childrenByParent = new Map();
  for (const k of liveTerminals) {
    if (!k?.address || k.state !== 'live' || !k.parent || hiddenAddrs.has(k.address)) continue;
    const pAddr = resolveParentAddress(k.parent, k.address, parentIdx) || String(k.parent).trim();
    if (!pAddr || pAddr === k.address) continue;
    if (!childrenByParent.has(pAddr)) childrenByParent.set(pAddr, []);
    childrenByParent.get(pAddr).push(k);
  }

  const buildTree = (parentAddr, depth = 0, seen = new Set([parentAddr])) => {
    if (depth > 3) return [];
    const kids = (childrenByParent.get(parentAddr) || []).filter((k) => !seen.has(k.address));
    return kids.flatMap((k, i) => {
      seen.add(k.address);
      const last = i === kids.length - 1;
      const rawSt = listed.has(k.address) ? listed.get(k.address) : (k.status === 'error' ? 'blocked' : (k.status === 'done' ? 'idle' : (k.status || 'idle')));
      return [
        { terminal: k, address: k.address, name: k.name || k.template || k.program?.name || k.address, status: rawSt, isLast: last, depth, hasPane: listed.has(k.address) },
        ...buildTree(k.address, depth + 1, seen),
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
  for (let i = 0; i < chatAgents.length; i += 1) {
    const a = chatAgents[i];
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
      spRank: spaceRank.has(a.space) ? spaceRank.get(a.space) : 99999,
      origIdx: i,
      sinceMs: changedMap[a.address]?.at || 0,
      subs,
    });
  }

  const sortStable = (arr) => arr.sort((x, y) => (x.spRank - y.spRank) || (x.origIdx - y.origIdx));
  const pinnedRows = sortStable(rows.filter((r) => r.pinned));
  const rest = sortStable(rows.filter((r) => !r.pinned));

  const groups = [];
  if (pinnedRows.length) groups.push({ id: 'pinned', label: 'Pinned', status: null, items: pinnedRows });
  if (rest.length) groups.push({ id: 'all', label: 'Agents', status: null, items: rest });

  const needsCount = rows.filter((r) => r.status === 'blocked').length;
  return { groups, totalAgents: rows.length, needsCount };
};
