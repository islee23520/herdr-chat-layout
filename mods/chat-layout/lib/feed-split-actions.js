import { TARGET_KEY } from './channels.js';
import { emitFeedPulse } from './feed-sync.js';
import {
  PRIMARY_FEED_ID, SPLIT_ACTIVE_PANE_KEY, SPLIT_TARGETS_KEY, clearSplitDrag, closeFeedSplitNode,
  getPaneTarget, hasFeedSplits, listFeedBlockIds, nextSplitBlockId, prunePaneTargets,
  removePaneTarget, setPaneTarget, splitFeedLayoutTree,
} from './split-layout.js';
import {
  pickAlternateSessionAddress, resolveFeedPaneAddress, resolveOwnFeedContext, resolvePaneSessionTarget,
} from './split-resolve.js';

export { pickAlternateSessionAddress, resolveFeedPaneAddress, resolveOwnFeedContext, resolvePaneSessionTarget };

export const resolveFeedSplitMeta = (tree, paneId, { shared }) => {
  const id = paneId || PRIMARY_FEED_ID;
  const ids = listFeedBlockIds(tree);
  const splitCount = Math.max(1, ids.length);
  const activePane = shared(SPLIT_ACTIVE_PANE_KEY) || PRIMARY_FEED_ID;
  return { paneId: id, splitCount, isActivePane: splitCount <= 1 || activePane === id, ids };
};

export const applySplitDrop = (view, paneId, zone, drag, cx, { layout, run, shared, setShared, currentAddress = '' }) => {
  clearSplitDrag({ setShared });
  if (!drag?.address) { cx?.notify?.(); return false; }
  const id = paneId || PRIMARY_FEED_ID;
  const tree = layout();
  if (zone === 'center') {
    if (hasFeedSplits(tree) || id !== PRIMARY_FEED_ID) setPaneTarget(id, drag.address, { shared, setShared });
    if (id === PRIMARY_FEED_ID) {
      setShared(TARGET_KEY, drag.address);
      if (!hasFeedSplits(tree) && drag.spaceId) run('space.select', { id: drag.spaceId });
    }
    setShared(SPLIT_ACTIVE_PANE_KEY, id);
    emitFeedPulse(drag.address, { focus: true });
    cx?.notify?.();
    return true;
  }
  const newId = nextSplitBlockId(tree);
  const nextTree = splitFeedLayoutTree(tree, id, zone, newId);
  if (!nextTree) { cx?.notify?.(); return false; }
  const keepAddr = String(currentAddress || getPaneTarget(id, { shared }) || shared(TARGET_KEY) || '');
  if (keepAddr && !getPaneTarget(id, { shared })) setPaneTarget(id, keepAddr, { shared, setShared });
  setPaneTarget(newId, drag.address, { shared, setShared });
  setShared(SPLIT_ACTIVE_PANE_KEY, newId);
  setShared(TARGET_KEY, drag.address);
  run('layout.set', { layout: nextTree });
  emitFeedPulse(drag.address, { focus: true });
  cx?.notify?.();
  return true;
};

export const splitCurrentFeed = (paneId, direction, currentAddress, cx, {
  layout, run, shared, setShared, allSpaces = [], allPanes = [], allAgents = [], liveTerminals = [],
}) => {
  const id = paneId || PRIMARY_FEED_ID;
  const tree = layout();
  const newId = nextSplitBlockId(tree);
  const nextTree = splitFeedLayoutTree(tree, id, direction, newId);
  if (!nextTree) return false;
  const addr = String(currentAddress || resolveFeedPaneAddress(id, { shared, isSplit: hasFeedSplits(tree) }) || '');
  if (addr) setPaneTarget(id, addr, { shared, setShared });
  const existing = shared(SPLIT_TARGETS_KEY);
  const used = [...Object.values(existing && typeof existing === 'object' ? existing : {}), addr];
  const altAddr = pickAlternateSessionAddress(used, { allSpaces, allPanes, allAgents, liveTerminals }) || addr;
  if (altAddr) setPaneTarget(newId, altAddr, { shared, setShared });
  setShared(SPLIT_ACTIVE_PANE_KEY, newId);
  if (altAddr) setShared(TARGET_KEY, altAddr);
  run('layout.set', { layout: nextTree });
  if (altAddr) emitFeedPulse(altAddr, { focus: true });
  cx?.notify?.();
  return true;
};

export const buildFeedSplitProps = (view, paneId, activeTarget, deps) => {
  const { layout, shared, setShared } = deps;
  const splitMeta = resolveFeedSplitMeta(layout(), paneId, { shared });
  return {
    splitMeta,
    onSplitRight: (cx) => splitCurrentFeed(paneId, 'right', activeTarget?.address || '', cx, deps),
    onSplitDown: (cx) => splitCurrentFeed(paneId, 'bottom', activeTarget?.address || '', cx, deps),
    onClosePane: (cx) => closeCurrentFeedSplit(paneId, cx, deps),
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
  cx?.notify?.();
  return true;
};
