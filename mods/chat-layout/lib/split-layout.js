// Pure layout-tree and shared-state helpers for workspace-scoped hybrid feed/terminal splits.

export const SPLIT_DRAG_KEY = 'chat-layout.split-drag';
export const SPLIT_TARGETS_KEY = 'chat-layout.split-targets';
export const SPLIT_ACTIVE_PANE_KEY = 'chat-layout.split-active-pane';
export const MAX_SPLIT_PANES = 6;
export const PRIMARY_FEED_ID = 'feed';

const WRAP_PREFIX = 'split-';
const TERM_SLOT_PREFIX = 'term-slot-';
const DRAG_TTL_MS = 30000;
const DIRECTIONS = ['left', 'right', 'top', 'bottom'];

const clone = (tree) => JSON.parse(JSON.stringify(tree));
const isWrapper = (node) => Boolean(node?.id?.startsWith(WRAP_PREFIX) && node.children);
const hasId = (node, id) => node?.id === id || Boolean(node?.children?.some((c) => hasId(c, id)));

export const isFeedBlockNode = (node) => node?.type === 'block'
  && node?.content?.mod === 'chat-layout'
  && (!node?.content?.props?.role || node?.content?.props?.role === 'feed');

export const isTermSlotNode = (node) => node?.type === 'column'
  && typeof node?.id === 'string' && node.id.startsWith(TERM_SLOT_PREFIX)
  && Array.isArray(node.children);

export const isPaneSlotNode = (node) => isFeedBlockNode(node) || isTermSlotNode(node);

export const slotPaneId = (node) => {
  if (isFeedBlockNode(node)) return node.id;
  if (isTermSlotNode(node)) return node.id.slice(TERM_SLOT_PREFIX.length);
  return '';
};

const findSlotWithParent = (node, paneId, parent = null) => {
  if (!node) return null;
  if (isPaneSlotNode(node) && slotPaneId(node) === paneId) return { node, parent };
  for (const child of node.children || []) {
    const hit = findSlotWithParent(child, paneId, node);
    if (hit) return hit;
  }
  return null;
};

export const makeFeedBlockNode = (paneId, size = { weight: 1 }) => ({
  id: paneId,
  type: 'block',
  size: size || { weight: 1 },
  min: paneId === PRIMARY_FEED_ID ? 420 : 260,
  content: paneId === PRIMARY_FEED_ID
    ? { mod: 'chat-layout', props: { role: 'feed' } }
    : { mod: 'chat-layout', props: { role: 'feed', paneId } },
});

export const makeTermSlotNode = (paneId, terminalAddr, size = { weight: 1 }) => ({
  id: `${TERM_SLOT_PREFIX}${paneId}`,
  type: 'column',
  size: size || { weight: 1 },
  min: 260,
  children: [
    { id: `term-hdr-${paneId}`, type: 'block', size: { px: 32 }, content: { mod: 'chat-layout', props: { role: 'slot-header', paneId, terminal: terminalAddr } } },
    { id: `term-body-${paneId}`, type: 'block', content: { terminal: terminalAddr } },
  ],
});

export const listFeedBlockIds = (tree) => {
  if (!tree) return [];
  if (isPaneSlotNode(tree)) return [slotPaneId(tree)];
  return (tree.children || []).flatMap(listFeedBlockIds);
};

export const hasFeedSplits = (tree) => listFeedBlockIds(tree).length > 1;

export const isSplitPaneTerminal = (tree, paneId) => {
  const hit = findSlotWithParent(tree, paneId);
  return Boolean(hit && isTermSlotNode(hit.node));
};

export const findFeedAreaRootId = (tree) => {
  if (!tree) return PRIMARY_FEED_ID;
  if (isPaneSlotNode(tree)) return tree.id;
  if (isWrapper(tree) && listFeedBlockIds(tree).length > 0) return tree.id;
  for (const child of tree.children || []) {
    const hit = findFeedAreaRootId(child);
    if (hit && hit !== PRIMARY_FEED_ID) return hit;
    if (hit === PRIMARY_FEED_ID && (hasId(child, PRIMARY_FEED_ID) || hasId(child, `${TERM_SLOT_PREFIX}${PRIMARY_FEED_ID}`))) return hit;
  }
  return PRIMARY_FEED_ID;
};

export const extractFeedAreaNode = (tree) => {
  const rootId = findFeedAreaRootId(tree);
  const walk = (n) => (!n ? null : (n.id === rootId ? clone(n) : (n.children || []).map(walk).find(Boolean) || null));
  return walk(tree);
};

export const replaceFeedAreaNode = (tree, nextFeedArea) => {
  if (!tree || !nextFeedArea) return null;
  const rootId = findFeedAreaRootId(tree);
  let replaced = false;
  const walk = (n) => {
    if (n.id === rootId && !replaced) { replaced = true; return clone(nextFeedArea); }
    return n.children ? { ...n, children: n.children.map(walk) } : n;
  };
  const next = walk(clone(tree));
  return replaced ? next : null;
};

export const nextSplitBlockId = (tree) => {
  let n = 1;
  while (hasId(tree, `feed-s${n}`) || hasId(tree, `${WRAP_PREFIX}feed-s${n}`) || hasId(tree, `${TERM_SLOT_PREFIX}feed-s${n}`)) n += 1;
  return `feed-s${n}`;
};

const nextWrapperId = (tree, baseId) => {
  let id = `${WRAP_PREFIX}${baseId}`;
  let n = 2;
  while (hasId(tree, id)) { id = `${WRAP_PREFIX}${baseId}-${n}`; n += 1; }
  return id;
};

export const splitFeedLayoutTree = (tree, targetBlockId, direction, newBlockId, opts = {}) => {
  if (!DIRECTIONS.includes(direction) || !newBlockId) return null;
  if (hasId(tree, newBlockId) || hasId(tree, TERM_SLOT_PREFIX + newBlockId)) return null;
  if (listFeedBlockIds(tree).length >= MAX_SPLIT_PANES) return null;
  const root = clone(tree);
  const hit = findSlotWithParent(root, targetBlockId);
  if (!hit) return null;
  const { node: target, parent } = hit;
  const type = direction === 'left' || direction === 'right' ? 'row' : 'column';
  const isBefore = direction === 'left' || direction === 'top';
  const block = opts.mode === 'terminal' && opts.terminalAddr
    ? makeTermSlotNode(newBlockId, opts.terminalAddr, { weight: 1 })
    : makeFeedBlockNode(newBlockId, { weight: 1 });
  if (isWrapper(parent) && parent.type === type) {
    parent.children.splice(parent.children.indexOf(target) + (isBefore ? 0 : 1), 0, block);
    return root;
  }
  const kept = { ...target, size: { weight: 1 } };
  const wrapper = {
    id: nextWrapperId(root, newBlockId), type, resizable: true,
    size: target.size || { weight: 1 }, min: 260,
    children: isBefore ? [block, kept] : [kept, block],
  };
  if (!parent) return wrapper;
  parent.children[parent.children.indexOf(target)] = wrapper;
  return root;
};

export const setPaneSlotMode = (tree, paneId, mode, terminalAddr = '') => {
  const root = clone(tree);
  const hit = findSlotWithParent(root, paneId);
  if (!hit || !hit.parent) return null;
  if (mode === 'terminal' && !terminalAddr) return null;
  const replacement = mode === 'terminal'
    ? makeTermSlotNode(paneId, terminalAddr, hit.node.size || { weight: 1 })
    : makeFeedBlockNode(paneId, hit.node.size || { weight: 1 });
  hit.parent.children[hit.parent.children.indexOf(hit.node)] = replacement;
  return root;
};

export const swapFeedSplitNodes = (tree, paneIdA, paneIdB) => {
  if (!paneIdA || !paneIdB || paneIdA === paneIdB) return null;
  const root = clone(tree);
  const hitA = findSlotWithParent(root, paneIdA);
  const hitB = findSlotWithParent(root, paneIdB);
  if (!hitA?.parent || !hitB?.parent) return null;
  const idxA = hitA.parent.children.indexOf(hitA.node);
  const idxB = hitB.parent.children.indexOf(hitB.node);
  const sizeA = hitA.node.size || { weight: 1 };
  const sizeB = hitB.node.size || { weight: 1 };
  const nodeA = { ...hitA.node, size: sizeB };
  const nodeB = { ...hitB.node, size: sizeA };
  hitA.parent.children[idxA] = nodeB;
  hitB.parent.children[idxB] = nodeA;
  return root;
};

const prune = (node, removeId) => {
  if (isPaneSlotNode(node)) return slotPaneId(node) === removeId ? null : node;
  if (!node.children) return node;
  const children = node.children.map((c) => prune(c, removeId)).filter(Boolean);
  if (isWrapper(node) && children.length < 2) {
    return children.length ? { ...children[0], size: node.size || children[0].size } : null;
  }
  return { ...node, children };
};

const promoteToPrimary = (node) => {
  if (!node) return;
  if (isTermSlotNode(node)) {
    const hdr = node.children.find((c) => c?.content?.props?.role === 'slot-header');
    const addr = hdr?.content?.props?.terminal || '';
    Object.assign(node, makeFeedBlockNode(PRIMARY_FEED_ID, node.size || { weight: 1 }));
    delete node.children;
    if (addr) node._promotedTerminal = addr;
    return;
  }
  if (isFeedBlockNode(node)) {
    node.id = PRIMARY_FEED_ID;
    node.min = 420;
    delete node.content.props?.paneId;
    return;
  }
  node.children?.forEach(promoteToPrimary);
};

export const closeFeedSplitNode = (tree, removeBlockId) => {
  const ids = listFeedBlockIds(tree);
  if (ids.length <= 1 || !ids.includes(removeBlockId)) return null;
  const next = prune(clone(tree), removeBlockId);
  if (ids.length === 2) {
    promoteToPrimary(next);
    const hit = findSlotWithParent(next, PRIMARY_FEED_ID);
    if (hit?.node?._promotedTerminal) delete hit.node._promotedTerminal;
  }
  return next;
};

export const resetFeedSplits = (tree) => {
  let placed = false;
  const walk = (node) => {
    const isFeedArea = isPaneSlotNode(node) || (isWrapper(node) && listFeedBlockIds(node).length > 0);
    if (!isFeedArea) return node.children ? { ...node, children: node.children.map(walk).filter(Boolean) } : node;
    if (placed) return null;
    placed = true;
    return makeFeedBlockNode(PRIMARY_FEED_ID, { weight: 1 });
  };
  return walk(clone(tree));
};

export const moveFeedSplitNode = (tree, sourcePaneId, targetPaneId, direction) => {
  if (!sourcePaneId || !targetPaneId || sourcePaneId === targetPaneId) return null;
  if (direction === 'center') return swapFeedSplitNodes(tree, sourcePaneId, targetPaneId);
  if (!DIRECTIONS.includes(direction)) return null;
  const hit = findSlotWithParent(tree, sourcePaneId);
  if (!hit) return null;
  const isTerm = isTermSlotNode(hit.node);
  const hdr = isTerm ? hit.node.children.find((c) => c?.content?.props?.role === 'slot-header') : null;
  const terminalAddr = hdr?.content?.props?.terminal || '';
  const pruned = prune(clone(tree), sourcePaneId);
  if (!pruned) return null;
  return splitFeedLayoutTree(pruned, targetPaneId, direction, sourcePaneId, {
    mode: isTerm && terminalAddr ? 'terminal' : 'chat',
    terminalAddr,
  });
};

export const startSplitDrag = ({ kind, address, spaceId, label, mode, sourcePaneId } = {}, { setShared }) => {
  const payload = { kind, address, spaceId, label, startedAt: Date.now() };
  if (mode) payload.mode = mode;
  if (sourcePaneId) payload.sourcePaneId = sourcePaneId;
  setShared(SPLIT_DRAG_KEY, payload);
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
