// Pure layout-tree and shared-state helpers for drag-to-split feed panes.

export const SPLIT_DRAG_KEY = 'chat-layout.split-drag';
export const SPLIT_TARGETS_KEY = 'chat-layout.split-targets';
export const SPLIT_ACTIVE_PANE_KEY = 'chat-layout.split-active-pane';
export const MAX_SPLIT_PANES = 6;
export const PRIMARY_FEED_ID = 'feed';

const WRAP_PREFIX = 'split-';
const DRAG_TTL_MS = 30000;
const DIRECTIONS = ['left', 'right', 'top', 'bottom'];

// Layout trees are plain JSON, and QuickJS may not provide structuredClone.
const clone = (tree) => JSON.parse(JSON.stringify(tree));
const isWrapper = (node) => Boolean(node?.id?.startsWith(WRAP_PREFIX) && node.children);

const hasId = (node, id) => node?.id === id || Boolean(node?.children?.some((c) => hasId(c, id)));

const findWithParent = (node, id, parent = null) => {
  if (!node) return null;
  if (node.id === id) return { node, parent };
  for (const child of node.children || []) {
    const hit = findWithParent(child, id, node);
    if (hit) return hit;
  }
  return null;
};

export const isFeedBlockNode = (node) => node?.type === 'block'
  && node?.content?.mod === 'chat-layout'
  && (!node?.content?.props?.role || node?.content?.props?.role === 'feed');

export const listFeedBlockIds = (tree) => {
  if (!tree) return [];
  if (isFeedBlockNode(tree)) return [tree.id];
  return (tree.children || []).flatMap(listFeedBlockIds);
};

export const hasFeedSplits = (tree) => listFeedBlockIds(tree).length > 1;

export const findFeedAreaRootId = (tree) => {
  if (!tree) return PRIMARY_FEED_ID;
  if (isFeedBlockNode(tree)) return tree.id;
  if (isWrapper(tree) && listFeedBlockIds(tree).length > 0) return tree.id;
  for (const child of tree.children || []) {
    const hit = findFeedAreaRootId(child);
    if (hit && hit !== PRIMARY_FEED_ID) return hit;
    if (hit === PRIMARY_FEED_ID && hasId(child, PRIMARY_FEED_ID)) return hit;
  }
  return PRIMARY_FEED_ID;
};

export const nextSplitBlockId = (tree) => {
  // A wrapper can outlive the block it was named after, so both ids must be free.
  let n = 1;
  while (hasId(tree, `feed-s${n}`) || hasId(tree, `${WRAP_PREFIX}feed-s${n}`)) n += 1;
  return `feed-s${n}`;
};

export const splitFeedLayoutTree = (tree, targetBlockId, direction, newBlockId) => {
  if (!DIRECTIONS.includes(direction) || !newBlockId) return null;
  if (hasId(tree, newBlockId) || hasId(tree, WRAP_PREFIX + newBlockId)) return null;
  if (listFeedBlockIds(tree).length >= MAX_SPLIT_PANES) return null;
  const root = clone(tree);
  const hit = findWithParent(root, targetBlockId);
  if (!hit || !isFeedBlockNode(hit.node)) return null;
  const { node: target, parent } = hit;
  const type = direction === 'left' || direction === 'right' ? 'row' : 'column';
  const isBefore = direction === 'left' || direction === 'top';
  const block = {
    id: newBlockId,
    type: 'block',
    size: { weight: 1 },
    min: 260,
    content: { mod: 'chat-layout', props: { role: 'feed', paneId: newBlockId } },
  };
  if (isWrapper(parent) && parent.type === type) {
    parent.children.splice(parent.children.indexOf(target) + (isBefore ? 0 : 1), 0, block);
    return root;
  }
  const kept = { ...target, size: { weight: 1 } };
  const wrapper = {
    id: WRAP_PREFIX + newBlockId,
    type,
    resizable: true,
    size: target.size || { weight: 1 },
    min: 260,
    children: isBefore ? [block, kept] : [kept, block],
  };
  if (!parent) return wrapper;
  parent.children[parent.children.indexOf(target)] = wrapper;
  return root;
};

// Bottom-up so that a chain of single-child wrappers collapses in one pass.
const prune = (node, removeId) => {
  if (!node.children) return node.id === removeId ? null : node;
  const children = node.children.map((c) => prune(c, removeId)).filter(Boolean);
  if (isWrapper(node) && children.length < 2) {
    return children.length ? { ...children[0], size: node.size || children[0].size } : null;
  }
  return { ...node, children };
};

const promoteToPrimary = (node) => {
  if (!isFeedBlockNode(node)) return node.children?.forEach(promoteToPrimary);
  node.id = PRIMARY_FEED_ID;
  node.min = 340;
  delete node.content.props?.paneId;
};

export const closeFeedSplitNode = (tree, removeBlockId) => {
  const ids = listFeedBlockIds(tree);
  if (ids.length <= 1 || !ids.includes(removeBlockId)) return null;
  const next = prune(clone(tree), removeBlockId);
  if (ids.length === 2) promoteToPrimary(next);
  return next;
};

export const resetFeedSplits = (tree) => {
  let placed = false;
  const walk = (node) => {
    const isFeedArea = isFeedBlockNode(node) || (isWrapper(node) && listFeedBlockIds(node).length > 0);
    if (!isFeedArea) {
      return node.children ? { ...node, children: node.children.map(walk).filter(Boolean) } : node;
    }
    if (placed) return null;
    placed = true;
    return {
      id: PRIMARY_FEED_ID,
      type: 'block',
      size: { weight: 1 },
      min: 340,
      content: { mod: 'chat-layout', props: { role: 'feed' } },
    };
  };
  return walk(clone(tree));
};

export const startSplitDrag = ({ kind, address, spaceId, label } = {}, { setShared }) => {
  setShared(SPLIT_DRAG_KEY, { kind, address, spaceId, label, startedAt: Date.now() });
};

export const clearSplitDrag = ({ setShared }) => setShared(SPLIT_DRAG_KEY, null);

export const getSplitDrag = ({ shared }, now = Date.now()) => {
  const drag = shared(SPLIT_DRAG_KEY);
  return drag && now - drag.startedAt <= DRAG_TTL_MS ? drag : null;
};

const targetsOf = (shared) => shared(SPLIT_TARGETS_KEY) || {};

export const getPaneTarget = (paneId, { shared }) => targetsOf(shared)[paneId] || null;

export const prunePaneTargets = (validIds, { shared, setShared }) => {
  const entries = Object.entries(targetsOf(shared));
  const kept = entries.filter(([id]) => validIds.includes(id));
  if (kept.length !== entries.length) setShared(SPLIT_TARGETS_KEY, Object.fromEntries(kept));
};

export const removePaneTarget = (paneId, deps) => {
  prunePaneTargets(Object.keys(targetsOf(deps.shared)).filter((id) => id !== paneId), deps);
};

export const setPaneTarget = (paneId, address, deps) => {
  if (!address) return removePaneTarget(paneId, deps);
  const current = targetsOf(deps.shared);
  if (current[paneId] !== address) deps.setShared(SPLIT_TARGETS_KEY, { ...current, [paneId]: address });
};
