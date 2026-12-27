import { TARGET_KEY, VIEW_MODE_KEY } from './channels.js';
import { emitFeedPulse } from './feed-sync.js';
import {
  PRIMARY_FEED_ID, SPLIT_ACTIVE_PANE_KEY, SPLIT_TARGETS_KEY, clearSplitDrag, closeFeedSplitNode,
  findFeedAreaRootId, getPaneTarget, hasFeedSplits, isSplitPaneTerminal, listFeedBlockIds,
  moveFeedSplitNode, nextSplitBlockId, prunePaneTargets, removePaneTarget, setPaneSlotMode,
  setPaneTarget, splitFeedLayoutTree, swapFeedSplitNodes,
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

const isRealTerminalAddr = (addr) => Boolean(addr && !addr.startsWith('room://') && !addr.startsWith('dori://'));

const prepareTreeForSplit = (tree, id, keepAddr, fromTerminal) => {
  if (!fromTerminal || hasFeedSplits(tree) || !isRealTerminalAddr(keepAddr)) return tree;
  return setPaneSlotMode(tree, id, 'terminal', keepAddr) || tree;
};

const revealSplitTree = (nextTree, { run, setShared }) => {
  run('layout.hide', { id: 'thread' });
  setShared(VIEW_MODE_KEY, 'chat');
  run('layout.set', { layout: nextTree });
  run('layout.show', { id: findFeedAreaRootId(nextTree) || PRIMARY_FEED_ID });
};

export const applySplitDrop = (view, paneId, zone, drag, cx, { layout, run, shared, setShared, currentAddress = '' }) => {
  clearSplitDrag({ setShared });
  if (!drag?.address && !drag?.sourcePaneId) { cx?.notify?.(); return false; }
  const id = paneId || PRIMARY_FEED_ID;
  const rawTree = layout();
  if (drag.sourcePaneId) {
    if (drag.sourcePaneId === id) { cx?.notify?.(); return false; }
    const nextTree = moveFeedSplitNode(rawTree, drag.sourcePaneId, id, zone);
    if (!nextTree) { cx?.notify?.(); return false; }
    setShared(SPLIT_ACTIVE_PANE_KEY, drag.sourcePaneId);
    const movedAddr = getPaneTarget(drag.sourcePaneId, { shared }) || drag.address || '';
    if (movedAddr) setShared(TARGET_KEY, movedAddr);
    revealSplitTree(nextTree, { run, setShared });
    persistActiveWs(nextTree, { shared, setShared }, movedAddr);
    cx?.notify?.();
    return true;
  }
  const fromTerm = !hasFeedSplits(rawTree) && shared(VIEW_MODE_KEY) === 'terminal';
  if (zone === 'center') {
    let nextTree = null;
    if (isSplitPaneTerminal(rawTree, id)) {
      nextTree = isRealTerminalAddr(drag.address)
        ? setPaneSlotMode(rawTree, id, 'terminal', drag.address)
        : setPaneSlotMode(rawTree, id, 'chat');
    }
    if (hasFeedSplits(rawTree) || id !== PRIMARY_FEED_ID) setPaneTarget(id, drag.address, { shared, setShared });
    if (id === PRIMARY_FEED_ID) {
      setShared(TARGET_KEY, drag.address);
      if (!hasFeedSplits(rawTree) && drag.spaceId) run('space.select', { id: drag.spaceId });
    }
    setShared(SPLIT_ACTIVE_PANE_KEY, id);
    if (nextTree) run('layout.set', { layout: nextTree });
    persistActiveWs(nextTree || rawTree, { shared, setShared }, drag.address);
    emitFeedPulse(drag.address, { focus: true });
    cx?.notify?.();
    return true;
  }
  const keepAddr = String(currentAddress || getPaneTarget(id, { shared }) || shared(TARGET_KEY) || '');
  const baseTree = prepareTreeForSplit(rawTree, id, keepAddr, fromTerm);
  const newId = nextSplitBlockId(baseTree);
  const wantTerm = (drag.mode === 'terminal' || fromTerm || isSplitPaneTerminal(rawTree, id)) && isRealTerminalAddr(drag.address);
  const slotMode = wantTerm ? 'terminal' : 'chat';
  const nextTree = splitFeedLayoutTree(baseTree, id, zone, newId, { mode: slotMode, terminalAddr: drag.address });
  if (!nextTree) { cx?.notify?.(); return false; }
  if (keepAddr && !getPaneTarget(id, { shared })) setPaneTarget(id, keepAddr, { shared, setShared });
  setPaneTarget(newId, drag.address, { shared, setShared });
  setShared(SPLIT_ACTIVE_PANE_KEY, newId);
  setShared(TARGET_KEY, drag.address);
  revealSplitTree(nextTree, { run, setShared });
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
  const rawTree = layout();
  const fromTerm = !hasFeedSplits(rawTree) && (shared(VIEW_MODE_KEY) === 'terminal' || slotMode === 'terminal');
  const addr = String(currentAddress || resolveFeedPaneAddress(id, { shared, isSplit: hasFeedSplits(rawTree) }) || '');
  const baseTree = prepareTreeForSplit(rawTree, id, addr, fromTerm);
  const newId = nextSplitBlockId(baseTree);
  const existing = shared(SPLIT_TARGETS_KEY);
  const used = [...Object.values(existing && typeof existing === 'object' ? existing : {}), addr];
  const altAddr = targetAddress || pickAlternateSessionAddress(used, { allSpaces, allPanes, allAgents, liveTerminals }) || addr;
  const mode = (slotMode === 'terminal' || fromTerm) && isRealTerminalAddr(altAddr) ? 'terminal' : 'chat';
  const nextTree = splitFeedLayoutTree(baseTree, id, direction, newId, { mode, terminalAddr: altAddr });
  if (!nextTree) return false;
  if (addr) setPaneTarget(id, addr, { shared, setShared });
  if (altAddr) setPaneTarget(newId, altAddr, { shared, setShared });
  setShared(SPLIT_ACTIVE_PANE_KEY, newId);
  if (altAddr) setShared(TARGET_KEY, altAddr);
  revealSplitTree(nextTree, { run, setShared });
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
