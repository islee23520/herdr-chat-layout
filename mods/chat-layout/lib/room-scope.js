import { normWorkspacePath } from './sidebar-groups.js';

export const ROOM_PREFIX = 'room://';
export const ROOM_WS_SEP = '::ws=';

const WIN_DRIVE_RE = /^[a-z]:\//i;
const BROAD_PATH_RE = new RegExp([
  '^/$',
  '^~$',
  '^[a-z]:/$',
  '^/root$',
  '^/(?:home|users)/[^/]+$',
  '^[a-z]:/users/[^/]+$',
  '^/(?:tmp|var|etc|opt|srv)$',
  '^[a-z]:/(?:temp|tmp)$',
  '^(?:~|/(?:home|users)/[^/]+|[a-z]:/users/[^/]+)/(?:workspace|workspaces|projects|project|repos|repo|git|code|dev|src|work|desktop|documents)$',
  '^[a-z]:/(?:git|work|workspace|workspaces|projects|repos|dev|src)$',
].join('|'), 'i');

export const isRoomAddress = (addr) => typeof addr === 'string' && addr.startsWith(ROOM_PREFIX);

export const parseRoomAddress = (addr) => {
  if (!isRoomAddress(addr)) return { spaceId: '', workspaceCwd: '' };
  const rest = addr.slice(ROOM_PREFIX.length);
  const idx = rest.indexOf(ROOM_WS_SEP);
  if (idx === -1) return { spaceId: rest, workspaceCwd: '' };
  return { spaceId: rest.slice(0, idx), workspaceCwd: normWorkspacePath(rest.slice(idx + ROOM_WS_SEP.length)) };
};

export const roomSpaceIdFromAddress = (addr) => parseRoomAddress(addr).spaceId;
export const roomWorkspaceCwdFromAddress = (addr) => parseRoomAddress(addr).workspaceCwd;

export const makeRoomAddress = (spaceId, workspaceCwd = '') => {
  const sid = String(spaceId || '');
  const ws = normWorkspacePath(workspaceCwd);
  return ws ? `${ROOM_PREFIX}${sid}${ROOM_WS_SEP}${ws}` : `${ROOM_PREFIX}${sid}`;
};

export const roomSentKey = (roomTarget) =>
  (roomTarget?.workspaceCwd ? roomTarget.address : (roomTarget?.spaceId || roomTarget?.address || ''));

const cmpPath = (p) => (WIN_DRIVE_RE.test(p) ? p.toLowerCase() : p);

export const isBroadWorkspacePath = (raw) => {
  const p = normWorkspacePath(raw);
  return !p || BROAD_PATH_RE.test(p);
};

export const isSubpathOrSame = (child, parent) => {
  const c = cmpPath(normWorkspacePath(child));
  const p = cmpPath(normWorkspacePath(parent));
  if (!c || !p || p === '/' || p === '~') return false;
  return c === p || c.startsWith(p.endsWith('/') ? p : `${p}/`);
};

export const collectForeignAddresses = ({ space, allPanes = [], allAgents = [], liveTerminals = [] } = {}) => {
  const ownTabIds = new Set((space?.tabs || []).map((t) => t?.id).filter(Boolean));
  const ownPaneAddrs = new Set();
  const foreign = new Set();
  for (const p of Array.isArray(allPanes) ? allPanes : []) {
    if (!p?.terminal) continue;
    if (p.tab && ownTabIds.has(p.tab)) ownPaneAddrs.add(p.terminal);
    else if (p.tab) foreign.add(p.terminal);
  }
  for (const a of Array.isArray(allAgents) ? allAgents : []) {
    if (a?.address && a.space && a.space !== space?.id && !ownPaneAddrs.has(a.address)) foreign.add(a.address);
  }
  const termByAddr = new Map();
  for (const tm of Array.isArray(liveTerminals) ? liveTerminals : []) {
    if (tm?.address) termByAddr.set(tm.address, tm);
  }
  const hasForeignAncestor = (addr) => {
    const visited = new Set([addr]);
    let cur = termByAddr.get(addr)?.parent || null;
    while (cur && !visited.has(cur)) {
      visited.add(cur);
      if (ownPaneAddrs.has(cur)) return false;
      if (foreign.has(cur)) return true;
      cur = termByAddr.get(cur)?.parent || null;
    }
    return false;
  };
  for (const tm of termByAddr.values()) {
    if (!ownPaneAddrs.has(tm.address) && hasForeignAncestor(tm.address)) foreign.add(tm.address);
  }
  return foreign;
};

export const filterSpaceItemsByWorkspace = (tabItems = [], subItems = [], space = null, workspaceCwd = '') => {
  const targetWs = normWorkspacePath(workspaceCwd);
  if (!targetWs) return { tabItems, subItems };
  const broad = isBroadWorkspacePath(targetWs);
  const targetCmp = cmpPath(targetWs);
  const matchesWs = (raw) => {
    const n = normWorkspacePath(raw);
    if (!n) return false;
    return cmpPath(n) === targetCmp || (!broad && isSubpathOrSame(n, targetWs));
  };
  const keptTabs = (Array.isArray(tabItems) ? tabItems : []).filter((it) => matchesWs(it?.cwd || space?.folder));
  const keptTabAddrs = new Set(keptTabs.map((it) => it?.address).filter(Boolean));
  const subByAddr = new Map();
  for (const s of Array.isArray(subItems) ? subItems : []) {
    if (s?.address) subByAddr.set(s.address, s);
  }
  const keptSubs = (Array.isArray(subItems) ? subItems : []).filter((s) => {
    let cur = s?.parentAddress || null;
    const seen = new Set();
    while (cur && !keptTabAddrs.has(cur) && subByAddr.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = subByAddr.get(cur)?.parentAddress || null;
    }
    if (cur && keptTabAddrs.has(cur)) return true;
    return !s?.parentAddress && matchesWs(s?.cwd);
  });
  return { tabItems: keptTabs, subItems: keptSubs };
};

export const resolveEffectiveSpaceRoots = ({ space, tabItems = [], workspaceCwd = '' } = {}) => {
  const ws = normWorkspacePath(workspaceCwd);
  if (ws) return { roots: isBroadWorkspacePath(ws) ? [] : [ws], exactRoot: ws };
  const tabRoots = [...new Set((Array.isArray(tabItems) ? tabItems : []).map((it) => normWorkspacePath(it?.cwd)).filter((c) => c && !isBroadWorkspacePath(c)))];
  if (tabRoots.length > 0) return { roots: tabRoots, exactRoot: '' };
  const spRoot = normWorkspacePath(space?.folder);
  return { roots: spRoot && !isBroadWorkspacePath(spRoot) ? [spRoot] : [], exactRoot: '' };
};

const claimedByMoreSpecificSpace = (tmCwd, space, allSpaces, spaceMach, matchedRoot) => {
  if (!tmCwd || !Array.isArray(allSpaces) || allSpaces.length < 2) return false;
  const baseLen = cmpPath(matchedRoot).length;
  for (const other of allSpaces) {
    if (!other || other.id === space?.id || (other.machine ?? null) !== spaceMach) continue;
    const oCwd = normWorkspacePath(other.folder);
    if (!oCwd || isBroadWorkspacePath(oCwd)) continue;
    if (isSubpathOrSame(tmCwd, oCwd) && cmpPath(oCwd).length > baseLen) return true;
  }
  return false;
};

export const pickRoomTerminalTarget = (sessions = []) => {
  const list = Array.isArray(sessions) ? sessions : [];
  return list.find((s) => s?.paneId && s.status === 'blocked')
    || list.find((s) => s?.paneId && s.status === 'working')
    || list.find((s) => s?.paneId)
    || null;
};

export const shouldIncludeHeadlessTerminal = ({
  tm, space, roots = [], exactRoot = '', workspaceCwd = '', allSpaces = [], spaceMach = null,
} = {}) => {
  const tmCwd = normWorkspacePath(tm?.foreground?.cwd || tm?.cwd);
  const whereRaw = typeof tm?.where === 'string' ? tm.where.trim() : '';
  const whereSpace = whereRaw.includes(' / ') ? whereRaw.split(' / ')[0].trim() : '';
  if (whereSpace && space?.name && whereSpace !== space.name) return false;
  const whereMatch = Boolean(whereSpace && space?.name && whereSpace === space.name);
  let matchedRoot = '';
  for (const r of roots) {
    if (isSubpathOrSame(tmCwd, r) && r.length > matchedRoot.length) matchedRoot = r;
  }
  const exactMatch = Boolean(exactRoot && tmCwd && cmpPath(tmCwd) === cmpPath(exactRoot));
  const bestRoot = matchedRoot || (exactMatch ? exactRoot : '');
  const cwdMatch = Boolean(bestRoot && !claimedByMoreSpecificSpace(tmCwd, space, allSpaces, spaceMach, bestRoot));
  return workspaceCwd ? cwdMatch : (cwdMatch || whereMatch);
};
