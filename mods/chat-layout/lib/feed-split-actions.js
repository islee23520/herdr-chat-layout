import { TARGET_KEY } from './channels.js';
import { emitFeedPulse } from './feed-sync.js';
import {
  PRIMARY_FEED_ID, SPLIT_ACTIVE_PANE_KEY, SPLIT_TARGETS_KEY, clearSplitDrag, closeFeedSplitNode,
  getPaneTarget, hasFeedSplits, isSplitPaneTerminal, listFeedBlockIds, nextSplitBlockId,
  prunePaneTargets, removePaneTarget, setPaneSlotMode, setPaneTarget, splitFeedLayoutTree,
  swapFeedSplitNodes,
} from './split-layout.js';
import {
  pickAlternateSessionAddress, resolveFeedPaneAddress, resolveOwnFeedContext, resolvePaneSessionTarget,
} from './split-resolve.js';
import { ACTIVE_WORKSPACE_KEY, saveWorkspaceLayout } from './workspace-layout.js';

export { pickAlternateSessionAddress, resolveFeedPaneAddress, resolveOwnFeedContext, resolvePaneSessionTarget };

const persistActiveWs = (nextTree, { shared, setShared }, targetAddr = '') => {
  const wsKey = String(shared?.(ACTIVE_WORKSPACE_KEY) || '');
  if (wsKey) saveWorkspaceLayout(wsKey, { layout: () => nextTree, shared, setShared, targetAddr });
};

export const resolveFeedSplitMeta = (tree, paneId, { shared }) => {
  const id = paneId || PRIMARY_FEED_ID;
  const ids = listFeedBlockIds(tree);
  const splitCount = Math.max(1, ids.length);
  const activePane = shared(SPLIT_ACTIVE_PANE_KEY) || PRIMARY_FEED_ID;
  return {
    paneId: id, splitCount, isActivePane: splitCount <= 1 || activePane === id,
    ids, isTerminalSlot: isSplitPaneTerminal(tree, id),
  };
};

export const applySplitDrop = (view, paneId, zone, drag, cx, { layout, run, shared, setShared, currentAddress = '' }) => {
  clearSplitDrag({ setShared });
  if (!drag?.address) { cx?.notify?.(); return false; }
  const id = paneId || PRIMARY_FEED_ID;
  const tree = layout();
  if (zone === 'center') {
    let nextTree = null;
    if (isSplitPaneTerminal(tree, id)) {
      nextTree = drag.address.startsWith('room://') || drag.address.startsWith('dori://')
        ? setPaneSlotMode(tree, id, 'chat')
        : setPaneSlotMode(tree, id, 'terminal', drag.address);
    }
    if (hasFeedSplits(tree) || id !== PRIMARY_FEED_ID) setPaneTarget(id, drag.address, { shared, setShared });
    if (id === PRIMARY_FEED_ID) {
      setShared(TARGET_KEY, drag.address);
      if (!hasFeedSplits(tree) && drag.spaceId) run('space.select', { id: drag.spaceId });
    }
    setShared(SPLIT_ACTIVE_PANE_KEY, id);
    if (nextTree) run('layout.set', { layout: nextTree });
    persistActiveWs(nextTree || tree, { shared, setShared }, drag.address);
    emitFeedPulse(drag.address, { focus: true });
    cx?.notify?.();
    return true;
  }
  const newId = nextSplitBlockId(tree);
  const slotMode = drag.mode === 'terminal' && !drag.address.startsWith('room://') && !drag.address.startsWith('dori://') ? 'terminal' : 'chat';
  const nextTree = splitFeedLayoutTree(tree, id, zone, newId, { mode: slotMode, terminalAddr: drag.address });
  if (!nextTree) { cx?.notify?.(); return false; }
  const keepAddr = String(currentAddress || getPaneTarget(id, { shared }) || shared(TARGET_KEY) || '');
  if (keepAddr && !getPaneTarget(id, { shared })) setPaneTarget(id, keepAddr, { shared, setShared });
  setPaneTarget(newId, drag.address, { shared, setShared });
  setShared(SPLIT_ACTIVE_PANE_KEY, newId);
  setShared(TARGET_KEY, drag.address);
  run('layout.set', { layout: nextTree });
  persistActiveWs(nextTree, { shared, setShared }, drag.address);
  emitFeedPulse(drag.address, { focus: slotMode === 'chat' });
  cx?.notify?.();
  return true;
};

export const splitCurrentFeed = (paneId, direction, currentAddress, cx, {
  layout, run, shared, setShared, allSpaces = [], allPanes = [], allAgents = [], liveTerminals = [],
  targetAddress = '', slotMode = 'chat',
}) => {
  const id = paneId || PRIMARY_FEED_ID;
  const tree = layout();
  const newId = nextSplitBlockId(tree);
  const addr = String(currentAddress || resolveFeedPaneAddress(id, { shared, isSplit: hasFeedSplits(tree) }) || '');
  const existing = shared(SPLIT_TARGETS_KEY);
  const used = [...Object.values(existing && typeof existing === 'object' ? existing : {}), addr];
  const altAddr = targetAddress || pickAlternateSessionAddress(used, { allSpaces, allPanes, allAgents, liveTerminals }) || addr;
  const mode = slotMode === 'terminal' && altAddr && !altAddr.startsWith('room://') && !altAddr.startsWith('dori://') ? 'terminal' : 'chat';
  const nextTree = splitFeedLayoutTree(tree, id, direction, newId, { mode, terminalAddr: altAddr });
  if (!nextTree) return false;
  if (addr) setPaneTarget(id, addr, { shared, setShared });
  if (altAddr) setPaneTarget(newId, altAddr, { shared, setShared });
  setShared(SPLIT_ACTIVE_PANE_KEY, newId);
  if (altAddr) setShared(TARGET_KEY, altAddr);
  run('layout.set', { layout: nextTree });
  persistActiveWs(nextTree, { shared, setShared }, altAddr);
  if (altAddr && mode === 'chat') emitFeedPulse(altAddr, { focus: true });
  cx?.notify?.();
  return true;
};

export const togglePaneSlotMode = (paneId, mode, terminalAddr, cx, { layout, run, shared, setShared }) => {
  const id = paneId || PRIMARY_FEED_ID;
  const tree = layout();
  if (!hasFeedSplits(tree)) return false;
  const addr = String(terminalAddr || getPaneTarget(id, { shared }) || shared(TARGET_KEY) || '');
  if (mode === 'terminal' && (!addr || addr.startsWith('room://') || addr.startsWith('dori://'))) return false;
  const nextTree = setPaneSlotMode(tree, id, mode, addr);
  if (!nextTree) return false;
  if (addr) setPaneTarget(id, addr, { shared, setShared });
  setShared(SPLIT_ACTIVE_PANE_KEY, id);
  if (addr) setShared(TARGET_KEY, addr);
  run('layout.set', { layout: nextTree });
  persistActiveWs(nextTree, { shared, setShared }, addr);
  if (mode === 'chat' && addr) emitFeedPulse(addr, { focus: true });
  cx?.notify?.();
  return true;
};

export const swapPaneWithNeighbor = (paneId, cx, { layout, run, shared, setShared }) => {
  const id = paneId || PRIMARY_FEED_ID;
  const tree = layout();
  const ids = listFeedBlockIds(tree);
  if (ids.length < 2) return false;
  const idx = ids.indexOf(id);
  if (idx === -1) return false;
  const otherId = ids[(idx + 1) % ids.length];
  const nextTree = swapFeedSplitNodes(tree, id, otherId);
  if (!nextTree) return false;
  run('layout.set', { layout: nextTree });
  persistActiveWs(nextTree, { shared, setShared });
  cx?.notify?.();
  return true;
};

export const buildFeedSplitProps = (view, paneId, activeTarget, deps) => {
  const { layout, shared, setShared } = deps;
  const splitMeta = resolveFeedSplitMeta(layout(), paneId, { shared });
  return {
    splitMeta,
    onSplitRight: (cx, opts = {}) => splitCurrentFeed(paneId, 'right', activeTarget?.address || '', cx, { ...deps, ...opts }),
    onSplitDown: (cx, opts = {}) => splitCurrentFeed(paneId, 'bottom', activeTarget?.address || '', cx, { ...deps, ...opts }),
    onClosePane: (cx) => closeCurrentFeedSplit(paneId, cx, deps),
    onSwapPane: (cx) => swapPaneWithNeighbor(paneId, cx, deps),
    onTogglePaneMode: (mode, cx, addrOverride = '') => togglePaneSlotMode(paneId, mode, addrOverride || activeTarget?.address || '', cx, deps),
    onDrop: (zone, drag, cx) => applySplitDrop(view, paneId, zone, drag, cx, { ...deps, currentAddress: activeTarget?.address || '' }),
    onCancel: (cx) => { clearSplitDrag({ setShared }); cx.notify(); },
  };
};

export const closeCurrentFeedSplit = (paneId, cx, { layout, run, shared, setShared }) => {
  const id = paneId || PRIMARY_FEED_ID;
  const tree = layout();
  const before = listFeedBlockIds(tree);
  const nextTree = closeFeedSplitNode(tree, id);
  if (!nextTree) return false;
  const remaining = listFeedBlockIds(nextTree);
  if (before.length === 2 && id === PRIMARY_FEED_ID) {
    const survivorId = before.find((x) => x !== id);
    const survivorAddr = survivorId ? getPaneTarget(survivorId, { shared }) : null;
    if (survivorAddr) setPaneTarget(PRIMARY_FEED_ID, survivorAddr, { shared, setShared });
    else removePaneTarget(PRIMARY_FEED_ID, { shared, setShared });
  } else {
    removePaneTarget(id, { shared, setShared });
  }
  prunePaneTargets(remaining, { shared, setShared });
  const nextActive = remaining[0] || PRIMARY_FEED_ID;
  setShared(SPLIT_ACTIVE_PANE_KEY, nextActive);
  const nextAddr = getPaneTarget(nextActive, { shared });
  if (nextAddr) setShared(TARGET_KEY, nextAddr);
  run('layout.set', { layout: nextTree });
  persistActiveWs(nextTree, { shared, setShared }, nextAddr || '');
  cx?.notify?.();
  return true;
};
