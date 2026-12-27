import * as fs from 'fs/promises';
import { appHome, checking, openOverlay, panes, run, setShared, shared, spaces, terminals } from 'herdr';
import { DEFAULT_AGENT_KEY } from './channels.js';
import { buildLaunchCommand } from './launcher.js';
import {
  SPACE_FOLDERS_KEY, isUsableFolderPath, rememberSpaceFolder,
  resolveActiveSpaceContext, resolveWorkspaceFolder,
} from './launcher-folders.js';

export const resolveOverlayLaunchContext = (target, opts = {}) => {
  const allSpaces = spaces();
  const allPanes = panes();
  const allTerminals = terminals();
  const effTarget = target || resolveActiveSpaceContext({ allSpaces, allPanes, allTerminals, shared });
  const spaceId = String(effTarget?.spaceId ?? (!effTarget?.address ? effTarget?.id : '') ?? '').trim();
  const spaceObj = spaceId ? allSpaces.find((s) => s.id === spaceId) : null;
  const machine = effTarget?.machine ?? spaceObj?.machine ?? null;
  const spaceName = String(effTarget?.spaceName ?? spaceObj?.name ?? (!effTarget?.address ? effTarget?.name : '') ?? '').trim();
  const rawAddr = String(opts.activeAddress || effTarget?.address || '').trim();
  const activeAddress = rawAddr.startsWith('room://') ? '' : rawAddr;
  const folder = resolveWorkspaceFolder({
    target: effTarget,
    machine,
    spaceId,
    spaceName,
    panes: allPanes,
    terminals: allTerminals,
    spaces: allSpaces,
    savedFolders: shared(SPACE_FOLDERS_KEY),
    activeAddress,
    allowMachineFallback: !spaceId,
  });
  return { machine, spaceId, spaceName, folder, activeAddress };
};

export const openLauncherOverlay = (target, opts = {}) => {
  const ctx = resolveOverlayLaunchContext(target, opts);
  openOverlay({
    mod: 'chat-layout',
    props: {
      role: 'launcher',
      machine: ctx.machine,
      spaceId: ctx.spaceId,
      spaceName: ctx.spaceName,
      folder: ctx.folder,
      mode: opts.mode || 'new',
      activeAddress: ctx.activeAddress,
      activeProvider: opts.activeProvider || '',
    },
    kind: 'dialog',
    width: 600,
    height: 580,
  });
};

export const resolveEffectiveLauncherFolder = ({ folder = '', machine = null, spaceObj = null, allowMachineFallback = false } = {}) => (
  isUsableFolderPath(folder)
    ? String(folder).trim()
    : resolveWorkspaceFolder({
      machine,
      spaceId: spaceObj?.id || '',
      spaceName: spaceObj?.name || '',
      panes: panes(),
      terminals: terminals(),
      spaces: spaces(),
      savedFolders: shared(SPACE_FOLDERS_KEY),
      allowMachineFallback,
    })
);

export const persistLauncherFolder = ({ machine = null, spaceObj = null, folder = '' } = {}) => {
  if (!isUsableFolderPath(folder)) return;
  rememberSpaceFolder(
    { machine, spaceId: spaceObj?.id || '', spaceName: spaceObj?.name || '', folder },
    { appHome, fs, shared, setShared, checking },
  );
};

export const quickLaunchDefault = (target) => {
  const def = shared(DEFAULT_AGENT_KEY);
  if (!def?.run?.length) { openLauncherOverlay(target); return; }
  const ctx = resolveOverlayLaunchContext(target);
  if (ctx.folder) {
    rememberSpaceFolder(
      { machine: ctx.machine, spaceId: ctx.spaceId, spaceName: ctx.spaceName, folder: ctx.folder },
      { appHome, fs, shared, setShared, checking },
    );
  }
  const cmd = buildLaunchCommand({ machine: ctx.machine, spaceId: ctx.spaceId, folder: ctx.folder, argv: def.run });
  run(cmd.command, cmd.args);
};
