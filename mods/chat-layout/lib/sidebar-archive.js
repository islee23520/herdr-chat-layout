import { SIDEBAR_STATE_KEY } from './channels.js';

const MAX_ARCHIVED = 200;
const KINDS = ['space', 'workspace', 'item'];
export const DEFAULT_SIDEBAR_STATE = Object.freeze({ viewMode: 'projects', archived: Object.freeze([]), spaceOrder: Object.freeze([]) });

const text = (v) => (v ? String(v) : '');
const normalizeEntry = (raw) => {
  if (!raw || !KINDS.includes(raw.kind) || !raw.key) return null;
  return {
    key: String(raw.key), kind: raw.kind, id: text(raw.id), label: text(raw.label || raw.id),
    projectKey: text(raw.projectKey), branch: text(raw.branch), folder: text(raw.folder),
    archivedAt: Number(raw.archivedAt) || 0,
  };
};

export const normalizeSidebarState = (raw) => {
  const byKey = new Map();
  for (const item of Array.isArray(raw?.archived) ? raw.archived : []) {
    const entry = normalizeEntry(item);
    if (entry && !byKey.has(entry.key)) byKey.set(entry.key, entry);
  }
  const spaceOrder = [];
  const seenSp = new Set();
  for (const id of Array.isArray(raw?.spaceOrder) ? raw.spaceOrder : []) {
    const s = String(id || '').trim();
    if (s && !seenSp.has(s)) { seenSp.add(s); spaceOrder.push(s); }
  }
  return {
    viewMode: raw?.viewMode === 'machines' ? 'machines' : 'projects',
    archived: [...byKey.values()].slice(-MAX_ARCHIVED),
    spaceOrder: spaceOrder.slice(0, MAX_ARCHIVED),
  };
};

const scoped = (kind, id, machine) => (id ? `${kind}:${machine ? `${machine}/` : ''}${id}` : '');
export const archiveKeyForSpace = (space) => scoped('space', space?.id, space?.machine);
export const archiveKeyForWorkspace = (ws) => scoped('workspace', ws?.key, ws?.space?.machine);
export const archiveKeyForItem = (item) => scoped('item', item?.address, null);

export const isArchived = (state, key) => Boolean(key && state?.archived?.some((e) => e.key === key));

export const unarchiveKey = (state, key) => {
  const cur = normalizeSidebarState(state);
  return { ...cur, archived: cur.archived.filter((e) => e.key !== key) };
};

const addEntries = (state, entries) => {
  const cur = normalizeSidebarState(state);
  const added = entries.map((e) => ({ ...e, archivedAt: e.archivedAt || Date.now() }));
  return normalizeSidebarState({ ...cur, archived: [...cur.archived, ...added] });
};

export const toggleArchiveEntry = (state, entry) =>
  (isArchived(state, entry?.key) ? unarchiveKey(state, entry.key) : addEntries(state, [entry]));

export const archiveCompletedEntries = (state, entries) =>
  addEntries(state, (entries || []).filter((e) => e?.status === 'idle' || e?.status === 'done'));

export const setSidebarViewMode = (state, mode) => normalizeSidebarState({ ...state, viewMode: mode });
export const setSidebarSpaceOrder = (state, spaceOrder) => normalizeSidebarState({ ...state, spaceOrder });

const trimSlash = (s) => s.replace(/[\\/]+$/, '');
const stateDir = (appHome) => `${trimSlash(appHome())}/data/chat-layout`;
const stateFile = (appHome) => `${stateDir(appHome)}/sidebar-state.json`;

const parseState = (raw) => {
  try { return normalizeSidebarState(raw ? JSON.parse(raw) : null); } catch { return normalizeSidebarState(null); }
};

export const hydrateSidebarState = async ({ appHome, readTextFile, setShared, shared, checking }) => {
  if (checking?.()) return normalizeSidebarState(null);
  const before = shared?.(SIDEBAR_STATE_KEY);
  let raw = null;
  try { raw = await readTextFile(stateFile(appHome)); } catch { return normalizeSidebarState(before); }
  const now = shared?.(SIDEBAR_STATE_KEY);
  // An action taken while the file was loading is newer than the file.
  if (now !== before) return normalizeSidebarState(now);
  const next = parseState(raw);
  if (raw) setShared(SIDEBAR_STATE_KEY, next);
  return next;
};

// writeTextFile is compare-and-swap: it needs the current file text (null to create).
// Each attempt writes the newest shared state so a slow older save cannot win.
export const persistSidebarState = async (nextState, { appHome, readTextFile, writeTextFile, fs, setShared, shared, checking }) => {
  const first = normalizeSidebarState(nextState);
  setShared(SIDEBAR_STATE_KEY, first);
  if (checking?.()) return first;
  await fs?.mkdir(stateDir(appHome), { recursive: true });
  let lastErr = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const raw = await readTextFile(stateFile(appHome));
    const latest = normalizeSidebarState(shared?.(SIDEBAR_STATE_KEY) ?? first);
    try {
      await writeTextFile(stateFile(appHome), `${JSON.stringify(latest, null, 2)}\n`, raw ?? null);
      return latest;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
};

const updateAndSave = async (change, deps) => {
  if (!deps.shared(SIDEBAR_STATE_KEY)) {
    const saved = await hydrateSidebarState(deps);
    if (!deps.shared(SIDEBAR_STATE_KEY)) deps.setShared(SIDEBAR_STATE_KEY, saved);
  }
  return persistSidebarState(change(deps.shared(SIDEBAR_STATE_KEY)), deps);
};
export const toggleArchiveAndSave = (entry, deps) => updateAndSave((s) => toggleArchiveEntry(s, entry), deps);
export const unarchiveAndSave = (key, deps) => updateAndSave((s) => unarchiveKey(s, key), deps);
export const setViewModeAndSave = (mode, deps) => updateAndSave((s) => setSidebarViewMode(s, mode), deps);
export const setSpaceOrderAndSave = (order, deps) => updateAndSave((s) => setSidebarSpaceOrder(s, order), deps);
export const archiveCompletedAndSave = (entries, deps) => updateAndSave((s) => archiveCompletedEntries(s, entries), deps);

const CONTAINERS = ['src', 'dev', 'code', 'projects', 'repos', 'work', 'workspace', 'git', 'github', '_scratch', 'root', '~'];
const isContainer = (segs, i) => i < 0 || !segs[i] || /^[a-z]:$/i.test(segs[i])
  || CONTAINERS.includes(segs[i].toLowerCase()) || ['users', 'home'].includes(String(segs[i - 1] || '').toLowerCase());

const findWorktree = (segs) => {
  const upTo = (n) => segs.slice(0, n).join('/');
  for (let i = segs.length - 1; i >= 0; i--) {
    const seg = segs[i], next = segs[i + 1];
    const sibling = /^(.+?)[-_]wt[-_](.+)$/i.exec(seg);
    if (seg === 'ai-lanes-wt' && next) {
      const lane = next.replace(/-\d{8}-\d{6}(-[0-9a-f]+)?$/i, '');
      return { label: lane.split('-')[0], branch: lane, root: '' };
    }
    if (sibling && seg !== 'ai-lanes-wt') return { label: sibling[1], branch: sibling[2], root: `${upTo(i)}/${sibling[1]}` };
    if ((seg === 'worktrees' || seg === '.worktrees') && next) {
      const parent = segs[i - 1] || '';
      if (parent === '.claude' && segs[i - 2]) return { label: segs[i - 2], branch: next, root: upTo(i - 1) };
      if (parent === '.git') continue;
      if (seg === '.worktrees' && !isContainer(segs, i - 1)) return { label: parent, branch: next, root: upTo(i) };
      return { label: next, branch: segs[i + 2] || '', root: '' };
    }
  }
  return null;
};

export const deriveProjectGroup = (rawPath, fallbackName, machine) => {
  let s = trimSlash(String(rawPath || '').trim().replace(/\\/g, '/'));
  if (/^[a-z]:/i.test(s)) s = s[0].toLowerCase() + s.slice(1);
  const fold = (v) => (/^[a-z]:/.test(v) ? v.toLowerCase() : v);
  const prefix = machine || 'local';
  const segs = s.split('/');
  const wt = findWorktree(segs);
  if (wt) {
    const key = wt.root ? `${prefix}::${fold(wt.root)}` : `${prefix}::wt:${wt.label.toLowerCase()}`;
    return { key, label: wt.label, root: wt.root, branch: wt.branch, isWorktree: true };
  }
  const label = segs[segs.length - 1] || String(fallbackName || 'workspace');
  return { key: s ? `${prefix}::${fold(s)}` : `${prefix}::name:${label}`, label, root: s, branch: '', isWorktree: false };
};

const toItem = ({ kind, key, id, label, cwd, machine, spaceKey, spaceName, sessions, primary, status, space }) => {
  const project = deriveProjectGroup(cwd, spaceName || label, machine);
  const branch = project.branch || primary?.branch || '';
  const workingCount = sessions.filter((x) => x.status === 'working').length;
  const blockedCount = Math.max(sessions.filter((x) => x.status === 'blocked').length, status === 'blocked' ? 1 : 0);
  return {
    kind, key, id, label, folder: cwd || '', machine: machine || null, spaceKey, spaceName, space, sessions,
    primaryItem: primary || null, status, workingCount, blockedCount, project, branch, isWorktree: project.isWorktree,
    canQuickArchive: (status === 'idle' || status === 'done') && !workingCount && !blockedCount,
    archiveEntry: { key, kind, id, label, projectKey: project.key, branch, folder: cwd || '' },
  };
};

const flattenItems = (machineGroups) => {
  const out = [];
  for (const mg of machineGroups || []) {
    for (const { space, workspaces = [], tabItems = [], subItems = [], summary } of mg.spaces || []) {
      const split = workspaces.length >= 2;
      for (const ws of split ? workspaces : [workspaces[0] || { tabItems, subItems, summary }]) {
        const sessions = [...(ws.tabItems || []), ...(ws.subItems || [])];
        const primary = ws.summary?.primaryItem || sessions[0];
        out.push(toItem({
          kind: split ? 'workspace' : 'space',
          key: split ? archiveKeyForWorkspace(ws) : archiveKeyForSpace(space),
          id: split ? ws.key : space.id,
          label: split ? ws.label : space.name,
          cwd: ws.cwd || primary?.cwd || space.folder || '',
          machine: space.machine, spaceKey: archiveKeyForSpace(space), spaceName: space.name,
          status: ws.summary?.aggStatus || space.status || 'idle', sessions, primary, space,
        }));
      }
    }
    for (const { info, children = [] } of mg.orphanAgents || []) {
      out.push(toItem({
        kind: 'item', key: archiveKeyForItem(info), id: info.address, label: info.name, cwd: info.cwd || '',
        machine: mg.name, spaceName: info.spaceName, status: info.status || 'idle',
        sessions: [info, ...children], primary: info,
      }));
    }
  }
  return out;
};

const matches = (q, it) => [
  it.project.label, it.label, it.spaceName, it.branch, it.folder.replace(/\\/g, '/'), it.machine,
  ...it.sessions.flatMap((s) => [s.name, s.address, s.branch]),
].some((v) => v && String(v).toLowerCase().includes(q));

const buildProject = (key, items) => {
  const main = items.find((i) => !i.isWorktree);
  const head = (main || items[0]).project;
  const sum = (f) => items.reduce((n, i) => n + f(i), 0);
  const workingCount = sum((i) => i.workingCount), blockedCount = sum((i) => i.blockedCount);
  const aggStatus = blockedCount ? 'blocked' : (workingCount ? 'working' : (items.some((i) => i.status === 'done') ? 'done' : 'idle'));
  const primary = items.find((i) => i.space?.active) || main || items[0];
  return {
    key, label: head.label, machine: items[0].machine, machineLabel: items[0].machine || 'This machine',
    folder: head.root || items[0].folder, items, sessionCount: sum((i) => i.sessions.filter((s) => s.isAgent).length),
    workingCount, blockedCount, aggStatus, primarySpaceId: primary.space?.id || '',
  };
};

export const groupSessionsByProject = ({ machineGroups = [], archivedSet = new Set(), query = '' } = {}) => {
  const q = String(query || '').trim().toLowerCase();
  const items = flattenItems(machineGroups);
  // Worktrees whose repo root is unknown join the only same-named repo on that machine.
  const rootsByName = new Map();
  for (const { project, machine } of items) {
    if (project.isWorktree && !project.root) continue;
    const id = `${machine || ''}::${project.label.toLowerCase()}`;
    rootsByName.set(id, (rootsByName.get(id) || new Set()).add(project.key));
  }
  const byKey = new Map(), archivedItems = [];
  const normFold = (p) => {
    let s = trimSlash(String(p || '').trim().replace(/\\/g, '/'));
    if (/^[A-Za-z]:\//.test(s)) s = `${s[0].toLowerCase()}${s.slice(1)}`;
    return s;
  };
  for (const item of items) {
    const folderKey = item.folder ? `workspace:${item.machine ? `${item.machine}/` : ''}${normFold(item.folder)}` : '';
    const archived = archivedSet.has(item.key) || archivedSet.has(item.spaceKey) || Boolean(folderKey && archivedSet.has(folderKey));
    // Blocked work stays visible even when archived: someone is waiting on an answer.
    if (archived && !item.blockedCount) { archivedItems.push(item); continue; }
    if (q && !matches(q, item)) continue;
    const roots = item.isWorktree && !item.project.root
      ? rootsByName.get(`${item.machine || ''}::${item.project.label.toLowerCase()}`) : null;
    const key = roots?.size === 1 ? [...roots][0] : item.project.key;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(item);
  }
  const rank = (p) => (p.blockedCount ? 0 : (p.workingCount ? 1 : 2));
  const projects = [...byKey].map(([key, list]) => buildProject(key, list))
    .sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label) || a.key.localeCompare(b.key));
  return { projects, archivedItems };
};
