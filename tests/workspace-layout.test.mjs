import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { TARGET_KEY, VIEW_MODE_KEY } from '../mods/chat-layout/lib/channels.js';
import { buildResumeArgv } from '../mods/chat-layout/lib/session-history.js';
import {
  PRIMARY_FEED_ID, SPLIT_ACTIVE_PANE_KEY, SPLIT_TARGETS_KEY, closeFeedSplitNode,
  isSplitPaneTerminal, listFeedBlockIds, nextSplitBlockId, setPaneSlotMode,
  splitFeedLayoutTree, swapFeedSplitNodes,
} from '../mods/chat-layout/lib/split-layout.js';
import {
  ACTIVE_WORKSPACE_KEY, saveWorkspaceLayout, selectWorkspaceTab,
  switchWorkspaceLayout, workspaceLayoutKey,
} from '../mods/chat-layout/lib/workspace-layout.js';

const baseTree = () => JSON.parse(fs.readFileSync(new URL('../layouts/chat.json', import.meta.url), 'utf8'));

const fakeEnv = (initialTree = baseTree()) => {
  const map = new Map();
  let curTree = initialTree;
  const cmds = [];
  return {
    map,
    cmds,
    getTree: () => curTree,
    layout: () => curTree,
    shared: (k) => map.get(k),
    setShared: (k, v) => map.set(k, v),
    run: (cmd, args) => {
      cmds.push([cmd, args]);
      if (cmd === 'layout.set' && args?.layout) curTree = args.layout;
    },
    cx: { notify() {} },
  };
};

test('hybrid terminal slots convert, swap, and collapse cleanly inside split chat layout', () => {
  let tree = splitFeedLayoutTree(baseTree(), PRIMARY_FEED_ID, 'right', nextSplitBlockId(baseTree()));
  assert.deepEqual(listFeedBlockIds(tree), ['feed', 'feed-s1']);
  assert.equal(isSplitPaneTerminal(tree, 'feed-s1'), false);

  tree = setPaneSlotMode(tree, 'feed-s1', 'terminal', 't7');
  assert.equal(isSplitPaneTerminal(tree, 'feed-s1'), true);
  assert.deepEqual(listFeedBlockIds(tree), ['feed', 'feed-s1']);

  const swapped = swapFeedSplitNodes(tree, 'feed', 'feed-s1');
  assert.deepEqual(listFeedBlockIds(swapped), ['feed-s1', 'feed']);
  assert.equal(isSplitPaneTerminal(swapped, 'feed-s1'), true);

  const backToChat = setPaneSlotMode(swapped, 'feed-s1', 'chat');
  assert.equal(isSplitPaneTerminal(backToChat, 'feed-s1'), false);

  const closed = closeFeedSplitNode(tree, 'feed');
  assert.deepEqual(listFeedBlockIds(closed), ['feed']);
  assert.equal(isSplitPaneTerminal(closed, 'feed'), false);
});

test('workspace switching defaults to chat room and saves/restores per-workspace split layouts', () => {
  const env = fakeEnv();
  env.setShared(VIEW_MODE_KEY, 'terminal');

  switchWorkspaceLayout({
    spaceId: 'sp-a', defaultRoomAddr: 'room://sp-a', ...env,
  });
  assert.equal(env.shared(VIEW_MODE_KEY), 'chat');
  assert.equal(env.shared(TARGET_KEY), 'room://sp-a');
  assert.deepEqual(listFeedBlockIds(env.getTree()), ['feed']);

  // Create a hybrid split in workspace A (chat room + terminal slot) and save it
  let splitA = splitFeedLayoutTree(env.getTree(), 'feed', 'right', 'feed-s1', { mode: 'terminal', terminalAddr: 't2' });
  env.run('layout.set', { layout: splitA });
  env.setShared(SPLIT_TARGETS_KEY, { feed: 'room://sp-a', 'feed-s1': 't2' });
  env.setShared(SPLIT_ACTIVE_PANE_KEY, 'feed-s1');
  saveWorkspaceLayout(workspaceLayoutKey('sp-a'), env);

  // Switch to workspace B -> must reset to default single Chat Layout (room://sp-b)
  switchWorkspaceLayout({
    spaceId: 'sp-b', defaultRoomAddr: 'room://sp-b', ...env,
  });
  assert.equal(env.shared(ACTIVE_WORKSPACE_KEY), 'ws:sp-b');
  assert.equal(env.shared(VIEW_MODE_KEY), 'chat');
  assert.equal(env.shared(TARGET_KEY), 'room://sp-b');
  assert.deepEqual(listFeedBlockIds(env.getTree()), ['feed']);

  // Switch back to workspace A -> restores workspace A's hybrid split layout
  switchWorkspaceLayout({
    spaceId: 'sp-a', defaultRoomAddr: 'room://sp-a', ...env,
  });
  assert.deepEqual(listFeedBlockIds(env.getTree()), ['feed', 'feed-s1']);
  assert.equal(isSplitPaneTerminal(env.getTree(), 'feed-s1'), true);
  assert.deepEqual(env.shared(SPLIT_TARGETS_KEY), { feed: 'room://sp-a', 'feed-s1': 't2' });
});

test('selectWorkspaceTab selects real tabs in the active pane and updates terminal slots in place', () => {
  const env = fakeEnv();
  selectWorkspaceTab({
    paneId: 'feed',
    item: { address: 't9', spaceId: 'sp-a', tabId: 'tab-9', paneId: 'p-9' },
    roomAddr: 'room://sp-a',
    spaceId: 'sp-a',
    ...env,
  });
  assert.equal(env.shared(TARGET_KEY), 't9');
  assert.ok(env.cmds.some(([c, a]) => c === 'tab.select' && a?.id === 'tab-9'));
  assert.equal(env.shared(VIEW_MODE_KEY), 'chat');

  selectWorkspaceTab({
    paneId: 'feed',
    item: null,
    roomAddr: 'room://sp-a',
    spaceId: 'sp-a',
    ...env,
  });
  assert.equal(env.shared(TARGET_KEY), 'room://sp-a');
});

test('buildResumeArgv supports AGY, Codex, and Claude UUID sessions and rejects invalid IDs', () => {
  const id = '12345678-1234-1234-1234-1234567890ab';
  assert.deepEqual(buildResumeArgv('agy', id, '/work'), ['agy', '--resume', id]);
  assert.deepEqual(buildResumeArgv('claude', id, '/work'), ['claude', '--resume', id]);
  assert.deepEqual(buildResumeArgv('codex', id, '/work'), ['codex', 'resume', '--all', id, '-C', '/work']);
  assert.equal(buildResumeArgv('agy', 'not-a-uuid', '/work'), null);
});
