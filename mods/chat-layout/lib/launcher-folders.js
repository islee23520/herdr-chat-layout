import { TARGET_KEY } from './channels.js';

export const SPACE_FOLDERS_KEY = 'chat-layout.space-folders';

const normalizeMachine = (name) => {
  if (name == null) return null;
  const s = String(name).trim();
  return s ? s : null;
};

const mKey = (name) => normalizeMachine(name) || '__local__';

export const isUsableFolderPath = (raw) => {
  const s = String(raw || '').trim();
  if (!s || /[\r\n\0]/.test(s)) return false;
  return /^(?:\/|~(?:[\\/]|$)|[A-Za-z]:[\\/])/.test(s);
};

export const isGenericHomePath = (raw) => {
  const s = String(raw || '').trim().replace(/[\\/]+$/, '');
  if (!s) return true;
  if (s === '~') return true;
  if (/^\/(?:home|Users)\/[^/]+$/.test(s)) return true;
  if (/^[A-Za-z]:[\\/]Users[\\/][^\\/]+$/i.test(s)) return true;
  if (s === '/root') return true;
  return false;
};

export const spaceFolderKey = (machine, spaceId) => {
  const id = String(spaceId || '').trim();
  return id ? `${mKey(machine)}::id::${id}` : '';
};

export const spaceNameFolderKey = (machine, spaceName) => {
  const nm = String(spaceName || '').trim().toLowerCase();
  return nm ? `${mKey(machine)}::name::${nm}` : '';
};

export const machineLastFolderKey = (machine) => `${mKey(machine)}::last`;

const emptyStore = () => ({ bySpace: {}, byName: {}, byMachine: {} });

export const normalizeFolderStore = (raw) => {
  if (!raw || typeof raw !== 'object') return emptyStore();
  return {
    bySpace: raw.bySpace && typeof raw.bySpace === 'object' ? { ...raw.bySpace } : {},
    byName: raw.byName && typeof raw.byName === 'object' ? { ...raw.byName } : {},
    byMachine: raw.byMachine && typeof raw.byMachine === 'object' ? { ...raw.byMachine } : {},
  };
};

const spaceFoldersFile = (appHome) => `${appHome().replace(/[\\/]+$/, '')}/data/chat-layout/workspace-folders.json`;

export const hydrateSpaceFolders = async ({ appHome, readTextFile, setShared, checking }) => {
  if (checking?.()) return emptyStore();
  try {
    const raw = await readTextFile(spaceFoldersFile(appHome));
    if (!raw) return emptyStore();
    const store = normalizeFolderStore(JSON.parse(raw));
    setShared?.(SPACE_FOLDERS_KEY, store);
    return store;
  } catch {
    return emptyStore();
  }
};

export const rememberSpaceFolder = async (
  { machine = null, spaceId = '', spaceName = '', folder = '' },
  { appHome, fs, shared, setShared, checking } = {},
) => {
  const clean = String(folder || '').trim();
  if (!isUsableFolderPath(clean)) return null;
  const store = normalizeFolderStore(shared?.(SPACE_FOLDERS_KEY));
  const sk = spaceFolderKey(machine, spaceId);
  const nk = spaceNameFolderKey(machine, spaceName);
  const mk = machineLastFolderKey(machine);
  if (sk) store.bySpace[sk] = clean;
  if (nk) store.byName[nk] = clean;
  if (mk) store.byMachine[mk] = clean;
  setShared?.(SPACE_FOLDERS_KEY, store);
  if (!checking?.() && fs && appHome) {
    try {
      const dir = `${appHome().replace(/[\\/]+$/, '')}/data/chat-layout`;
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(`${dir}/workspace-folders.json`, JSON.stringify(store, null, 2), 'utf8');
    } catch {}
  }
  return store;
};

const collectSpacePanePaths = (spaceId, paneList, termList) => {
  if (!spaceId) return [];
  const byAddr = new Map();
  for (const tm of Array.isArray(termList) ? termList : []) {
    if (tm?.address) byAddr.set(tm.address, tm);
  }
  const list = [];
  for (const p of Array.isArray(paneList) ? paneList : []) {
    if (p?.space !== spaceId) continue;
    const tm = p.terminal ? byAddr.get(p.terminal) : null;
    const cand = [p.cwd, tm?.foreground?.cwd, tm?.cwd].find((x) => isUsableFolderPath(x));
    if (cand) list.push({ path: String(cand).trim(), focused: Boolean(p.focused), address: p.terminal || '' });
  }
  return list;
};

export const resolveActiveSpaceContext = ({ allSpaces, allPanes, allTerminals, shared }) => {
  const spaceList = Array.isArray(allSpaces) ? allSpaces : [];
  const paneList = Array.isArray(allPanes) ? allPanes : [];
  const termList = Array.isArray(allTerminals) ? allTerminals : [];
  const targetAddr = String(shared?.(TARGET_KEY) || '').trim();
  let space = null;
  let activePane = null;
  if (targetAddr) {
    if (targetAddr.startsWith('room://')) {
      const rest = targetAddr.slice(7);
      const sep = rest.indexOf('|');
      const spId = sep >= 0 ? rest.slice(0, sep) : rest;
      const roomCwd = sep >= 0 ? rest.slice(sep + 1) : '';
      space = spaceList.find((s) => s.id === spId) || null;
      if (space) {
        return {
          machine: normalizeMachine(space.machine),
          spaceId: space.id,
          spaceName: space.name || '',
          cwd: isUsableFolderPath(roomCwd) ? roomCwd : '',
          address: targetAddr,
        };
      }
    }
    activePane = paneList.find((p) => p?.terminal === targetAddr) || null;
    if (activePane) space = spaceList.find((s) => s.id === activePane.space) || null;
  }
  if (!space) space = spaceList.find((s) => s?.active) || spaceList[0] || null;
  if (!space) return { machine: null, spaceId: '', spaceName: '', cwd: '', address: targetAddr };
  const tm = activePane?.terminal ? termList.find((t) => t?.address === activePane.terminal) : null;
  const activeCwd = [activePane?.cwd, tm?.foreground?.cwd, tm?.cwd].find((x) => isUsableFolderPath(x)) || '';
  return {
    machine: normalizeMachine(space.machine),
    spaceId: space.id,
    spaceName: space.name || '',
    cwd: String(activeCwd).trim(),
    address: activePane?.terminal || targetAddr,
  };
};

export const resolveWorkspaceFolder = ({
  target = null,
  machine = null,
  spaceId = '',
  spaceName = '',
  panes = [],
  terminals = [],
  spaces = [],
  savedFolders = null,
  activeAddress = '',
  allowMachineFallback = false,
} = {}) => {
  const store = normalizeFolderStore(savedFolders);
  const resolvedSpaceId = String(spaceId || target?.spaceId || (target?.id && !target?.address ? target.id : '') || '').trim();
  const spaceObj = resolvedSpaceId && Array.isArray(spaces) ? spaces.find((s) => s?.id === resolvedSpaceId) : null;
  const resolvedMachine = normalizeMachine(machine !== undefined && machine !== null ? machine : (target?.machine ?? spaceObj?.machine ?? null));
  const resolvedSpaceName = String(spaceName || target?.spaceName || spaceObj?.name || (!target?.address ? target?.name : '') || '').trim();

  const explicitTargetPath = [target?.cwd, target?.folder].find((x) => isUsableFolderPath(x)) || '';
  const savedBySpace = resolvedSpaceId ? (store.bySpace[spaceFolderKey(resolvedMachine, resolvedSpaceId)] || '') : '';
  const savedByName = resolvedSpaceName ? (store.byName[spaceNameFolderKey(resolvedMachine, resolvedSpaceName)] || '') : '';
  const panePaths = collectSpacePanePaths(resolvedSpaceId, panes, terminals);
  const activePanePath = activeAddress ? (panePaths.find((p) => p.address === activeAddress)?.path || '') : '';
  const focusedPanePath = panePaths.find((p) => p.focused)?.path || '';

  const nonHomeCandidates = [
    explicitTargetPath,
    activePanePath,
    focusedPanePath,
    ...panePaths.map((p) => p.path),
    savedBySpace,
    savedByName,
  ].filter((p) => isUsableFolderPath(p) && !isGenericHomePath(p));
  if (nonHomeCandidates.length > 0) return String(nonHomeCandidates[0]).trim();

  const anySpaceCandidates = [
    explicitTargetPath,
    activePanePath,
    focusedPanePath,
    savedBySpace,
    savedByName,
    ...panePaths.map((p) => p.path),
  ].filter((p) => isUsableFolderPath(p));
  if (anySpaceCandidates.length > 0) return String(anySpaceCandidates[0]).trim();

  if (allowMachineFallback) {
    const lastMachine = store.byMachine[machineLastFolderKey(resolvedMachine)] || '';
    if (isUsableFolderPath(lastMachine)) return String(lastMachine).trim();
  }
  return '';
};
