import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  MAX_SPLIT_PANES, PRIMARY_FEED_ID, SPLIT_ACTIVE_PANE_KEY, SPLIT_DRAG_KEY, SPLIT_TARGETS_KEY,
  clearSplitDrag, closeFeedSplitNode, getPaneTarget, getSplitDrag, hasFeedSplits, isFeedBlockNode,
  isSplitPaneTerminal, listFeedBlockIds, moveFeedSplitNode, nextSplitBlockId, prunePaneTargets,
  removePaneTarget, resetFeedSplits, setPaneTarget, splitFeedLayoutTree, startSplitDrag,
} from '../mods/chat-layout/lib/split-layout.js';
import {
  buildSplitPaneBadges, pickAlternateSessionAddress, resolveFeedPaneAddress, resolvePaneSessionTarget,
} from '../mods/chat-layout/lib/split-resolve.js';
import { TARGET_KEY } from '../mods/chat-layout/lib/channels.js';

const baseTree = () => JSON.parse(fs.readFileSync(new URL('../layouts/chat.json', import.meta.url), 'utf8'));
const find = (node, id) => (node.id === id ? node : (node.children || []).map((c) => find(c, id)).find(Boolean) || null);
const allIds = (node) => [node.id, ...(node.children || []).flatMap(allIds)];
const split = (tree, target, dir) => splitFeedLayoutTree(tree, target, dir, nextSplitBlockId(tree));
const bodyIds = (tree) => find(tree, 'body').children.map((c) => c.id);

const fakeStore = () => {
  const map = new Map();
  const writes = [];
  return {
    map,
    writes,
    shared: (k) => map.get(k),
    setShared: (k, v) => { writes.push(k); map.set(k, v); },
  };
};

const assertSiblingsUntouched = (tree) => {
  const base = baseTree();
  for (const id of ['top', 'sidebar', 'thread', 'artifact-pane']) assert.deepEqual(find(tree, id), find(base, id), id);
};

test('constants and feed block detection', () => {
  assert.equal(SPLIT_DRAG_KEY, 'chat-layout.split-drag');
  assert.equal(SPLIT_TARGETS_KEY, 'chat-layout.split-targets');
  assert.equal(SPLIT_ACTIVE_PANE_KEY, 'chat-layout.split-active-pane');
  assert.equal(MAX_SPLIT_PANES, 6);
  assert.equal(PRIMARY_FEED_ID, 'feed');
  const tree = baseTree();
  assert.equal(isFeedBlockNode(find(tree, 'feed')), true);
  assert.equal(isFeedBlockNode({ type: 'block', content: { mod: 'chat-layout' } }), true);
  assert.equal(isFeedBlockNode(find(tree, 'sidebar')), false);
  assert.equal(isFeedBlockNode(find(tree, 'terminals')), false);
  assert.equal(isFeedBlockNode(null), false);
  assert.deepEqual(listFeedBlockIds(tree), ['feed']);
  assert.equal(hasFeedSplits(tree), false);
  assert.equal(nextSplitBlockId(tree), 'feed-s1');
});

for (const [dir, type, order] of [
  ['right', 'row', ['feed', 'feed-s1']],
  ['left', 'row', ['feed-s1', 'feed']],
  ['bottom', 'column', ['feed', 'feed-s1']],
  ['top', 'column', ['feed-s1', 'feed']],
]) {
  test(`single feed split ${dir} wraps feed inside a split container without mutating input`, () => {
    const input = baseTree();
    const next = split(input, 'feed', dir);
    assert.deepEqual(input, baseTree());
    assert.deepEqual(bodyIds(next), ['sidebar', 'split-feed-s1', 'thread', 'artifact-pane']);
    const wrap = find(next, 'split-feed-s1');
    assert.deepEqual(
      { type: wrap.type, resizable: wrap.resizable, size: wrap.size, min: wrap.min },
      { type, resizable: true, size: { weight: 1 }, min: 260 },
    );
    assert.deepEqual(wrap.children.map((c) => c.id), order);
    assert.deepEqual(find(next, 'feed-s1'), {
      id: 'feed-s1', type: 'block', size: { weight: 1 }, min: 260,
      content: { mod: 'chat-layout', props: { role: 'feed', paneId: 'feed-s1' } },
    });
    assert.deepEqual(find(next, 'feed').size, { weight: 1 });
    assert.equal(hasFeedSplits(next), true);
    assertSiblingsUntouched(next);
  });
}

test('invalid direction, unknown or non-feed target, and duplicate new id are refused', () => {
  const tree = baseTree();
  assert.equal(splitFeedLayoutTree(tree, 'feed', 'center', 'feed-s1'), null);
  assert.equal(splitFeedLayoutTree(tree, 'nope', 'left', 'feed-s1'), null);
  assert.equal(splitFeedLayoutTree(tree, 'sidebar', 'left', 'feed-s1'), null);
  assert.equal(splitFeedLayoutTree(tree, 'feed', 'left', 'thread'), null);
  assert.equal(splitFeedLayoutTree(tree, 'feed', 'left', ''), null);
});

test('same-axis split inserts a sibling before or after without extra nesting', () => {
  const two = split(baseTree(), 'feed', 'right');
  const three = split(two, 'feed', 'right');
  assert.deepEqual(find(three, 'split-feed-s1').children.map((c) => c.id), ['feed', 'feed-s2', 'feed-s1']);
  const four = split(three, 'feed-s1', 'left');
  assert.deepEqual(find(four, 'split-feed-s1').children.map((c) => c.id), ['feed', 'feed-s2', 'feed-s3', 'feed-s1']);
  assert.equal(find(four, 'split-feed-s2'), null);
  assertSiblingsUntouched(four);
});

test('mixed-axis nested splits reach 4 panes and stop at MAX_SPLIT_PANES', () => {
  let tree = split(baseTree(), 'feed', 'right');
  tree = split(tree, 'feed-s1', 'bottom');
  tree = split(tree, 'feed', 'top');
  assert.deepEqual(listFeedBlockIds(tree), ['feed-s3', 'feed', 'feed-s1', 'feed-s2']);
  assert.equal(find(tree, 'split-feed-s2').type, 'column');
  assert.equal(find(tree, 'split-feed-s3').type, 'column');
  tree = split(split(tree, 'feed', 'left'), 'feed', 'left');
  assert.equal(listFeedBlockIds(tree).length, MAX_SPLIT_PANES);
  assert.equal(split(tree, 'feed', 'right'), null);
  assert.equal(new Set(allIds(tree)).size, allIds(tree).length);
  assertSiblingsUntouched(tree);
});

test('ids stay unique when a closed block leaves its wrapper behind', () => {
  let tree = split(baseTree(), 'feed', 'right');
  tree = split(tree, 'feed', 'right');
  tree = closeFeedSplitNode(tree, 'feed-s1');
  assert.ok(find(tree, 'split-feed-s1'));
  assert.equal(nextSplitBlockId(tree), 'feed-s3');
  tree = split(tree, 'feed', 'bottom');
  assert.equal(new Set(allIds(tree)).size, allIds(tree).length);
});

test('closing a middle pane collapses its wrapper and keeps the wrapper size', () => {
  let tree = split(baseTree(), 'feed', 'right');
  tree = split(tree, 'feed-s1', 'bottom');
  find(tree, 'split-feed-s2').size = { weight: 3 };
  const input = JSON.parse(JSON.stringify(tree));
  const next = closeFeedSplitNode(tree, 'feed-s2');
  assert.deepEqual(tree, input);
  assert.equal(find(next, 'split-feed-s2'), null);
  assert.deepEqual(find(next, 'split-feed-s1').children.map((c) => c.id), ['feed', 'feed-s1']);
  assert.deepEqual(find(next, 'feed-s1').size, { weight: 3 });
});

test('closing down to one pane restores the single primary feed block', () => {
  const two = split(baseTree(), 'feed', 'right');
  for (const removed of ['feed-s1', 'feed']) {
    const next = closeFeedSplitNode(two, removed);
    assert.deepEqual(bodyIds(next), ['sidebar', 'feed', 'thread', 'artifact-pane']);
    assert.deepEqual(find(next, 'feed'), find(baseTree(), 'feed'));
    assertSiblingsUntouched(next);
  }
});

test('close refuses the last pane, unknown ids and non-feed blocks', () => {
  assert.equal(closeFeedSplitNode(baseTree(), 'feed'), null);
  const two = split(baseTree(), 'feed', 'right');
  assert.equal(closeFeedSplitNode(two, 'nope'), null);
  assert.equal(closeFeedSplitNode(two, 'sidebar'), null);
  assert.equal(closeFeedSplitNode(two, 'split-feed-s1'), null);
});

test('resetFeedSplits restores a clean single feed block', () => {
  let tree = split(baseTree(), 'feed', 'left');
  tree = split(tree, 'feed', 'bottom');
  tree = closeFeedSplitNode(tree, 'feed');
  tree = split(tree, 'feed-s1', 'right');
  const input = JSON.parse(JSON.stringify(tree));
  const next = resetFeedSplits(tree);
  assert.deepEqual(tree, input);
  assert.deepEqual(next, baseTree());
});

test('split drag state is stored, expires after 30s, and clears', () => {
  const s = fakeStore();
  assert.equal(getSplitDrag(s), null);
  startSplitDrag({ kind: 'tab', address: 't1', spaceId: 'sp', label: 'one', extra: 'dropped' }, s);
  const stored = s.map.get(SPLIT_DRAG_KEY);
  assert.deepEqual(Object.keys(stored), ['kind', 'address', 'spaceId', 'label', 'startedAt']);
  assert.equal(getSplitDrag(s, stored.startedAt + 30000), stored);
  assert.equal(getSplitDrag(s, stored.startedAt + 30001), null);
  clearSplitDrag(s);
  assert.equal(s.map.get(SPLIT_DRAG_KEY), null);
  assert.equal(getSplitDrag(s), null);
});

test('pane targets are set, removed and pruned without mutating or redundant writes', () => {
  const s = fakeStore();
  assert.equal(getPaneTarget('feed', s), null);
  setPaneTarget('feed', 't1', s);
  const first = s.map.get(SPLIT_TARGETS_KEY);
  setPaneTarget('feed-s1', 't2', s);
  assert.deepEqual(first, { feed: 't1' });
  assert.equal(getPaneTarget('feed-s1', s), 't2');

  const before = s.writes.length;
  setPaneTarget('feed', 't1', s);
  removePaneTarget('nope', s);
  prunePaneTargets(['feed', 'feed-s1'], s);
  assert.equal(s.writes.length, before);

  prunePaneTargets(['feed-s1'], s);
  assert.deepEqual(s.map.get(SPLIT_TARGETS_KEY), { 'feed-s1': 't2' });
  removePaneTarget('feed-s1', s);
  assert.deepEqual(s.map.get(SPLIT_TARGETS_KEY), {});
});

test('split panes resolve independent sessions across spaces and pick distinct alternate sessions', () => {
  const s = fakeStore();
  s.setShared(TARGET_KEY, 't2');
  setPaneTarget('feed', 't1', s);
  setPaneTarget('feed-s1', 't2', s);
  assert.equal(resolveFeedPaneAddress('feed', { shared: s.shared, isSplit: true }), 't1');
  assert.equal(resolveFeedPaneAddress('feed-s1', { shared: s.shared, isSplit: true }), 't2');
  assert.equal(resolveFeedPaneAddress('feed', { shared: s.shared, isSplit: false }), 't2');

  const allSpaces = [
    { id: 'sp1', name: 'proj-a', active: true, tabs: [{ id: 'tab1', index: 1, name: 'agy', active: true }] },
    { id: 'sp2', name: 'proj-b', active: false, tabs: [{ id: 'tab2', index: 1, name: 'claude', active: true }] },
  ];
  const allPanes = [
    { pane: 'p1', tab: 'tab1', terminal: 't1', cwd: '/proj-a', program: { name: 'agy', agent: true } },
    { pane: 'p2', tab: 'tab2', terminal: 't2', cwd: '/proj-b', program: { name: 'claude', agent: true } },
  ];
  const allAgents = [
    { address: 't1', space: 'sp1', tab: 'tab1', pane: 'p1', space_name: 'proj-a', tab_name: 'agy', program: { name: 'agy', agent: true } },
    { address: 't2', space: 'sp2', tab: 'tab2', pane: 'p2', space_name: 'proj-b', tab_name: 'claude', program: { name: 'claude', agent: true } },
  ];
  const liveTerminals = [{ address: 't1', state: 'live', cwd: '/proj-a' }, { address: 't2', state: 'live', cwd: '/proj-b' }];

  const hit1 = resolvePaneSessionTarget('t1', { allSpaces, allPanes, allAgents, liveTerminals });
  const hit2 = resolvePaneSessionTarget('t2', { allSpaces, allPanes, allAgents, liveTerminals });
  assert.equal(hit1.target.address, 't1');
  assert.equal(hit1.channel.id, 'sp1');
  assert.equal(hit2.target.address, 't2');
  assert.equal(hit2.channel.id, 'sp2');
  assert.equal(pickAlternateSessionAddress(['t1'], { allSpaces, allPanes, allAgents, liveTerminals }), 't2');
  assert.equal(pickAlternateSessionAddress(['t1', 't2'], { allSpaces, allPanes, allAgents, liveTerminals }), '');
});

test('moveFeedSplitNode repositions and swaps hybrid chat/terminal panes while preserving slot mode', () => {
  let tree = splitFeedLayoutTree(baseTree(), 'feed', 'right', 'feed-s1', { mode: 'terminal', terminalAddr: 'remote-a/t2' });
  tree = splitFeedLayoutTree(tree, 'feed-s1', 'bottom', 'feed-s2', { mode: 'chat' });
  assert.equal(isSplitPaneTerminal(tree, 'feed-s1'), true);
  assert.equal(isSplitPaneTerminal(tree, 'feed-s2'), false);

  const moved = moveFeedSplitNode(tree, 'feed-s1', 'feed', 'top');
  assert.ok(moved);
  assert.equal(isSplitPaneTerminal(moved, 'feed-s1'), true);
  assert.deepEqual(listFeedBlockIds(moved), ['feed-s1', 'feed', 'feed-s2']);

  const swapped = moveFeedSplitNode(moved, 'feed-s1', 'feed-s2', 'center');
  assert.ok(swapped);
  assert.equal(isSplitPaneTerminal(swapped, 'feed-s1'), true);
  assert.deepEqual(listFeedBlockIds(swapped), ['feed-s2', 'feed', 'feed-s1']);

  const s = fakeStore();
  s.setShared(SPLIT_ACTIVE_PANE_KEY, 'feed-s1');
  setPaneTarget('feed-s2', 'room://sp-a', s);
  setPaneTarget('feed', 't1', s);
  setPaneTarget('feed-s1', 'remote-a/t2', s);
  const singleBadges = buildSplitPaneBadges(baseTree(), { shared: s.shared });
  assert.equal(singleBadges.splitCount, 1);
  assert.equal(singleBadges.panes.length, 0);

  const badges = buildSplitPaneBadges(swapped, {
    shared: s.shared,
    allAgents: [
      { address: 't1', space: 'sp-b' },
      { address: 'remote-a/t2', space: 'sp-c' },
    ],
  });
  assert.equal(badges.splitCount, 3);
  assert.deepEqual(badges.panes.map((p) => [p.index, p.paneId, p.spaceId, p.active, p.mode]), [
    [1, 'feed-s2', 'sp-a', false, 'chat'],
    [2, 'feed', 'sp-b', false, 'chat'],
    [3, 'feed-s1', 'sp-c', true, 'terminal'],
  ]);
  assert.equal(badges.bySpaceId.get('sp-a')[0].index, 1);
  assert.equal(badges.byAddress.get('remote-a/t2')[0].active, true);
});
