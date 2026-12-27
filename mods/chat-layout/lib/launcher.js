import { DEFAULT_AGENT_KEY } from './channels.js';
import {
  SPACE_FOLDERS_KEY, hydrateSpaceFolders, isUsableFolderPath,
  rememberSpaceFolder, resolveWorkspaceFolder,
} from './launcher-folders.js';

export { SPACE_FOLDERS_KEY, hydrateSpaceFolders, isUsableFolderPath, rememberSpaceFolder, resolveWorkspaceFolder };

export const LOCAL_MACHINE_ID = '__local__';

export const normalizeMachine = (name) => {
  if (name == null) return null;
  const s = String(name).trim();
  return s ? s : null;
};

export const machineKey = (name) => normalizeMachine(name) || LOCAL_MACHINE_ID;

export const buildMachineOptions = (machineList) => {
  const list = Array.isArray(machineList) ? machineList : [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const norm = normalizeMachine(item?.name);
    const id = norm || LOCAL_MACHINE_ID;
    if (seen.has(id)) continue;
    seen.add(id);
    const status = String(item?.layout || 'ready');
    out.push({ id, name: norm, label: norm || 'This machine (local)', status, ready: status === 'ready' });
  }
  if (!seen.has(LOCAL_MACHINE_ID)) {
    out.push({ id: LOCAL_MACHINE_ID, name: null, label: 'This machine (local)', status: 'ready', ready: true });
  }
  return out.sort((a, b) => {
    if (a.name === null && b.name !== null) return -1;
    if (b.name === null && a.name !== null) return 1;
    if (a.ready !== b.ready) return a.ready ? -1 : 1;
    return a.label.localeCompare(b.label);
  });
};

export const spacesForMachine = (allSpaces, machine) => {
  const target = normalizeMachine(machine);
  return (Array.isArray(allSpaces) ? allSpaces : []).filter(
    (s) => normalizeMachine(s?.machine) === target
  );
};

export const buildLaunchCommand = ({ machine, spaceId, folder, argv }) => {
  const cleanFolder = String(folder || '').trim();
  const cleanSpace = String(spaceId || '').trim();
  const cleanArgv = Array.isArray(argv) ? argv.filter((x) => typeof x === 'string' && x.length > 0) : [];
  const extra = {};
  if (cleanFolder) extra.folder = cleanFolder;
  if (cleanArgv.length > 0) extra.argv = cleanArgv;
  if (cleanSpace) return { command: 'tab.new', args: { space: cleanSpace, ...extra } };
  return { command: 'space.new', args: { machine: normalizeMachine(machine) || '', ...extra } };
};

export const resolveDefaultAgentArgv = (defaultAgent, installedList) => {
  if (!defaultAgent) return null;
  const list = Array.isArray(installedList) ? installedList : [];
  const dKey = String(defaultAgent.key || '').toLowerCase();
  const dName = String(defaultAgent.name || '').toLowerCase();
  const match = list.find((a) =>
    (dKey && String(a?.key || '').toLowerCase() === dKey)
    || (dName && String(a?.name || '').toLowerCase() === dName)
  );
  if (match && Array.isArray(match.run) && match.run.length > 0) return match.run;
  return Array.isArray(defaultAgent.run) && defaultAgent.run.length > 0 ? defaultAgent.run : null;
};

const defaultAgentFile = (appHome) => `${appHome().replace(/[\\/]+$/, '')}/data/chat-layout/default-agent.json`;

export const hydrateDefaultAgent = async ({ appHome, readTextFile, setShared, checking }) => {
  if (checking()) return null;
  try {
    const raw = await readTextFile(defaultAgentFile(appHome));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.run) && parsed.run.length > 0) {
      setShared(DEFAULT_AGENT_KEY, parsed);
      return parsed;
    }
  } catch (err) {
    if (!(err instanceof SyntaxError)) return null;
  }
  return null;
};

export const saveDefaultAgent = async (agent, { appHome, fs, setShared }) => {
  const payload = agent && Array.isArray(agent.run) && agent.run.length > 0
    ? { key: String(agent.key || ''), name: String(agent.name || agent.key || 'Agent'), run: agent.run }
    : null;
  setShared(DEFAULT_AGENT_KEY, payload);
  const dir = `${appHome().replace(/[\\/]+$/, '')}/data/chat-layout`;
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(`${dir}/default-agent.json`, JSON.stringify(payload || {}, null, 2), 'utf8');
  return payload;
};

export const loadLauncherAgents = (view, cx, machine, deps, force = false) => {
  const { knownAgents, checking } = deps;
  const norm = normalizeMachine(machine);
  const key = machineKey(norm);
  if (!force && view.launcherAgentsByMachine.has(key)) return;
  if (checking()) return;
  view.launcherLoading = true;
  view.launcherError = null;
  cx.notify();
  cx.spawn(async (cx) => {
    try {
      const list = await knownAgents(norm ? { on: norm } : undefined);
      view.launcherAgentsByMachine.set(key, Array.isArray(list) ? list : []);
    } catch (err) {
      view.launcherError = String(err?.message || err || '에이전트 목록 조회 실패');
      view.launcherAgentsByMachine.set(key, []);
    } finally {
      view.launcherLoading = false;
      cx.notify();
    }
  });
};

export const initLauncherState = (view, cx, p, deps) => {
  const { InputState, checking } = deps;
  view.launcherMachine = normalizeMachine(p?.machine);
  view.launcherSpaceId = String(p?.spaceId || '');
  const savedFolders = deps.shared?.(SPACE_FOLDERS_KEY) || null;
  const resolvedFolder = resolveWorkspaceFolder({
    target: {
      cwd: p?.folder || '',
      machine: view.launcherMachine,
      spaceId: view.launcherSpaceId,
      spaceName: p?.spaceName || '',
    },
    machine: view.launcherMachine,
    spaceId: view.launcherSpaceId,
    spaceName: p?.spaceName || '',
    panes: deps.panes?.() || [],
    terminals: deps.terminals?.() || [],
    spaces: deps.spaces?.() || [],
    savedFolders,
    activeAddress: p?.activeAddress || '',
    allowMachineFallback: !view.launcherSpaceId,
  });
  view.launcherFolder = resolvedFolder;
  view.launcherTab = p?.mode === 'resume' ? 'resume' : 'new';
  view.launcherResumeProvider = 'all';
  view.launcherResumeAllFolders = !view.launcherFolder;
  view.launcherLoading = false;
  view.launcherError = null;
  view.launcherAgentsByMachine = new Map();
  view.launcherFolderInput = InputState.new({ placeholder: '작업 폴더 (비워두면 기본 홈)' });
  if (view.launcherFolder) view.launcherFolderInput.set_value?.(view.launcherFolder);
  view.launcherFolderInput.on('change', (_e, cx) => {
    const val = view.launcherFolderInput.value();
    view.launcherFolder = val;
    if (isUsableFolderPath(val)) view.launcherResumeAllFolders = false;
    cx.notify();
  });
  if (!checking()) {
    hydrateDefaultAgent(deps);
    hydrateSpaceFolders(deps);
    loadLauncherAgents(view, cx, view.launcherMachine, deps, false);
  }
};
