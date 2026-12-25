// Per-workspace chat-layout persistence, default-to-chat switching, and top tab selection.
import { REFRESH_PULSE_KEY, TARGET_KEY, VIEW_MODE_KEY } from './channels.js';
import { makeRoomAddress } from './project-room.js';
import {
  PRIMARY_FEED_ID, SPLIT_ACTIVE_PANE_KEY, SPLIT_TARGETS_KEY, extractFeedAreaNode,
  findFeedAreaRootId, hasFeedSplits, isSplitPaneTerminal, listFeedBlockIds,
  replaceFeedAreaNode, resetFeedSplits, setPaneSlotMode, setPaneTarget,
} from './split-layout.js';

export const WORKSPACE_LAYOUTS_KEY = 'chat-layout.workspace-layouts';
export const ACTIVE_WORKSPACE_KEY = 'chat-layout.active-workspace';
const pulseTarget = (setShared, addr, focus = true) => {
  if (addr && typeof setShared === 'function') setShared(REFRESH_PULSE_KEY, { seq: Date.now() + Math.random(), addr, focus: Boolean(focus) });
};

export const workspaceLayoutKey = (spaceId, workspaceCwd = '') => {
  const sid = String(spaceId || '').trim();
  if (!sid) return '';
  const cwd = String(workspaceCwd || '').trim();
  return cwd ? `ws:${sid}:${cwd}` : `ws:${sid}`;
};

const MAX_SAVED_WORKSPACES = 24;
const readSavedMap = (shared) => {
  const raw = shared?.(WORKSPACE_LAYOUTS_KEY);
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
};

export const saveWorkspaceLayout = (wsKey, { layout, shared, setShared, targetAddr = '' } = {}) => {
  if (!wsKey || typeof layout !== 'function' || typeof setShared !== 'function') return false;
  const tree = layout();
  const feedNode = extractFeedAreaNode(tree);
  if (!feedNode) return false;
  const targets = shared?.(SPLIT_TARGETS_KEY) || {};
  const activePane = shared?.(SPLIT_ACTIVE_PANE_KEY) || PRIMARY_FEED_ID;
  const curTarget = String(targetAddr || shared?.(TARGET_KEY) || '');
  const prev = readSavedMap(shared);
  const next = { ...prev, [wsKey]: { feedNode, targets: { ...targets }, activePane, targetAddr: curTarget, savedAt: Date.now() } };
  const keys = Object.keys(next);
  if (keys.length > MAX_SAVED_WORKSPACES) {
    keys.sort((a, b) => (next[a]?.savedAt || 0) - (next[b]?.savedAt || 0));
    for (const old of keys.slice(0, keys.length - MAX_SAVED_WORKSPACES)) delete next[old];
  }
  setShared(WORKSPACE_LAYOUTS_KEY, next);
  return true;
};

export const switchWorkspaceLayout = ({
  spaceId, workspaceCwd = '', defaultRoomAddr = '', fallbackAddr = '',
  layout, run, shared, setShared, cx, view = null, spaceActive = false,
} = {}) => {
  const nextKey = workspaceLayoutKey(spaceId, workspaceCwd);
  if (!nextKey) return false;
  const prevKey = String(shared?.(ACTIVE_WORKSPACE_KEY) || '');
  if (prevKey && prevKey !== nextKey) saveWorkspaceLayout(prevKey, { layout, shared, setShared });

  const saved = readSavedMap(shared)[nextKey] || null;
  const tree = typeof layout === 'function' ? layout() : null;
  const roomAddr = defaultRoomAddr || makeRoomAddress(spaceId, workspaceCwd);
  let nextTree = null;
  let nextTargets = {};
  let nextActivePane = PRIMARY_FEED_ID;
  let nextTarget = roomAddr || fallbackAddr || '';

  if (saved?.feedNode && listFeedBlockIds(saved.feedNode).length > 1 && tree) {
    nextTree = replaceFeedAreaNode(tree, saved.feedNode);
    nextTargets = saved.targets && typeof saved.targets === 'object' ? { ...saved.targets } : {};
    nextActivePane = saved.activePane || PRIMARY_FEED_ID;
    nextTarget = saved.targets?.[nextActivePane] || saved.targetAddr || nextTarget;
  } else {
    if (tree && (hasFeedSplits(tree) || isSplitPaneTerminal(tree, PRIMARY_FEED_ID))) {
      nextTree = resetFeedSplits(tree);
    }
    nextTargets = {};
    nextActivePane = PRIMARY_FEED_ID;
    nextTarget = roomAddr || fallbackAddr || '';
  }

  setShared?.(ACTIVE_WORKSPACE_KEY, nextKey);
  setShared?.(SPLIT_TARGETS_KEY, nextTargets);
  setShared?.(SPLIT_ACTIVE_PANE_KEY, nextActivePane);
  setShared?.(VIEW_MODE_KEY, 'chat');
  if (nextTarget) setShared?.(TARGET_KEY, nextTarget);
  if (spaceId && !spaceActive) run?.('space.select', { id: spaceId });
  if (nextTree) run?.('layout.set', { layout: nextTree });
  run?.('layout.hide', { id: 'thread' });
  const feedRoot = findFeedAreaRootId(nextTree || tree);
  run?.('layout.show', { id: feedRoot || PRIMARY_FEED_ID });
  if (view) view.roomFilterPersonaAddr = '';
  if (nextTarget) pulseTarget(setShared, nextTarget, true);
  cx?.notify?.();
  return true;
};

export const selectWorkspaceTab = ({
  paneId = PRIMARY_FEED_ID, item = null, roomAddr = '', spaceId = '', workspaceCwd = '',
  layout, run, shared, setShared, cx, view = null,
} = {}) => {
  const id = paneId || PRIMARY_FEED_ID;
  const tree = typeof layout === 'function' ? layout() : null;
  const isSplit = hasFeedSplits(tree);
  const wsKey = workspaceLayoutKey(spaceId, workspaceCwd) || String(shared?.(ACTIVE_WORKSPACE_KEY) || '');

  if (!item) {
    if (!roomAddr) return false;
    let nextTree = null;
    if (tree && isSplitPaneTerminal(tree, id)) nextTree = setPaneSlotMode(tree, id, 'chat');
    if (isSplit || id !== PRIMARY_FEED_ID) setPaneTarget(id, roomAddr, { shared, setShared });
    setShared?.(SPLIT_ACTIVE_PANE_KEY, id);
    setShared?.(TARGET_KEY, roomAddr);
    setShared?.(VIEW_MODE_KEY, 'chat');
    if (nextTree) run?.('layout.set', { layout: nextTree });
    run?.('layout.hide', { id: 'thread' });
    run?.('layout.show', { id: findFeedAreaRootId(nextTree || tree) || PRIMARY_FEED_ID });
    if (view) view.roomFilterPersonaAddr = '';
    if (wsKey) saveWorkspaceLayout(wsKey, { layout: () => nextTree || tree, shared, setShared, targetAddr: roomAddr });
    pulseTarget(setShared, roomAddr, true);
    cx?.notify?.();
    return true;
  }

  const addr = String(item.address || '').trim();
  if (!addr) return false;
  let nextTree = null;
  if (tree && isSplitPaneTerminal(tree, id)) nextTree = setPaneSlotMode(tree, id, 'terminal', addr);
  if (isSplit || id !== PRIMARY_FEED_ID) setPaneTarget(id, addr, { shared, setShared });
  setShared?.(SPLIT_ACTIVE_PANE_KEY, id);
  setShared?.(TARGET_KEY, addr);
  if (item.spaceId && !isSplit) run?.('space.select', { id: item.spaceId });
  if (item.tabId) run?.('tab.select', { id: item.tabId });
  if (item.paneId && !isSplitPaneTerminal(nextTree || tree, id)) run?.('pane.focus', { pane: item.paneId });
  if (nextTree) run?.('layout.set', { layout: nextTree });
  if (!isSplit) {
    setShared?.(VIEW_MODE_KEY, 'chat');
    run?.('layout.hide', { id: 'thread' });
    run?.('layout.show', { id: findFeedAreaRootId(nextTree || tree) || PRIMARY_FEED_ID });
  }
  if (wsKey) saveWorkspaceLayout(wsKey, { layout: () => nextTree || tree, shared, setShared, targetAddr: addr });
  pulseTarget(setShared, addr, !isSplitPaneTerminal(nextTree || tree, id));
  cx?.notify?.();
  return true;
};
