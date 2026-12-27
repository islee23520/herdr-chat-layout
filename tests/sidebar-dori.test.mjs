import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTopQuickEntries, isPinned, makeItemPin, makeSpacePin, normalizePins, pinKeyForItem, pinKeyForSpace,
  resolvePinnedRows, togglePinList,
} from '../mods/chat-layout/lib/pins.js';
import {
  groupSessionsByMachine, isCollapsed, normWorkspacePath, partitionSubItems, splitSpaceWorkspaces, summarizeSpaceStatus, toggleCollapsed,
} from '../mods/chat-layout/lib/sidebar-groups.js';
import {
  formatDoriSourceLabel, isDoriAddress, makeDoriTarget, mergeDoriMessages, parseHcMachineList, pickNextAgentTarget,
} from '../mods/chat-layout/lib/dori-state.js';
import { applyPendingDoriAction, buildDoriSlackPanelState, extractDoriMediaArtifacts } from '../mods/chat-layout/lib/dori-threads.js';
import { sanitizeUploadName } from '../mods/chat-layout/lib/dori-media.js';
import { fetchDoriThread, sendDoriMessage } from '../mods/chat-layout/lib/dori-client.js';

test('groupSessionsByMachine separates local and remote sessions and keeps empty ready machines', () => {
  const groups = groupSessionsByMachine({
    machineList: [
      { name: 'remote-b', layout: 'ready' },
      { name: 'remote-a', layout: 'ready' },
      { name: 'remote-empty', layout: 'ready' },
    ],
    spaceList: [
      { id: 'sp-local', name: 'main', machine: null, tabs: [{ id: 'tb-1', name: 'dev', index: 1 }] },
      { id: 'sp-a', name: 'app', machine: 'remote-a', tabs: [{ id: 'tb-a', name: 'web', index: 1 }] },
    ],
    allPanes: [
      { pane: 'p1', tab: 'tb-1', terminal: 't1', program: { name: 'AGY', agent: true }, status: 'working' },
      { pane: 'pa', tab: 'tb-a', terminal: 'remote-a/t7', program: { name: 'Codex', agent: true }, status: 'blocked' },
    ],
    allAgents: [
      { address: 't1', pane: 'p1', tab: 'tb-1', space: 'sp-local', program: { name: 'AGY', agent: true }, status: 'working' },
      { address: 'remote-a/t7', pane: 'pa', tab: 'tb-a', space: 'sp-a', program: { name: 'Codex', agent: true }, status: 'blocked' },
      { address: 'remote-b/t9', pane: 'pb', tab: 'tb-b', space: 'sp-orphan', program: { name: 'OmO', agent: true }, status: 'idle' },
    ],
    liveTerminals: [
      { address: 't1', state: 'live' },
      { address: 'remote-a/t7', state: 'live' },
      { address: 'remote-b/t9', state: 'live' },
    ],
  });

  assert.deepEqual(groups.map((g) => g.label), ['This machine', 'remote-a', 'remote-b', 'remote-empty']);
  assert.equal(groups[0].sessionCount, 1);
  assert.equal(groups[1].sessionCount, 1);
  assert.equal(groups[1].blockedCount, 1);
  assert.equal(groups[2].orphanAgents.length, 1);
  assert.equal(groups[3].sessionCount, 0);
});

test('parseHcMachineList parses connected machines from both table output and non-TTY JSON output', () => {
  const out = [
    'host-1   connected   exec /bin/connect',
    'host-2   offline     exec /bin/connect',
    'host-3   connected   exec /bin/connect',
    'host-1   connected   exec /bin/connect',
  ].join('\n');
  assert.deepEqual(parseHcMachineList(out), ['host-1', 'host-3']);
  const jsonOut = JSON.stringify({
    machines: [
      { name: 'mesh-bot-host', state: 'connected' },
      { name: 'mesh-down', state: 'offline' },
      { name: 'mesh-worker', state: 'ready' },
    ],
  });
  assert.deepEqual(parseHcMachineList(jsonOut), ['mesh-bot-host', 'mesh-worker']);
});

test('mergeDoriMessages pairs replies and tracks waiting state', () => {
  const inbound = [
    JSON.stringify({ id: 'r1', at: '2026-12-23T01:00:00Z', text: 'Status?' }),
    JSON.stringify({ id: 'r2', at: '2026-12-23T01:02:00Z', text: 'Deploy next' }),
  ];
  const outbox = [
    JSON.stringify({ at: '2026-12-23T01:00:30Z', replyTo: 'r1', text: 'All healthy.' }),
  ];
  const m1 = mergeDoriMessages(inbound, outbox);
  assert.equal(m1.waiting, true);
  assert.equal(m1.pendingCount, 1);
  assert.deepEqual(m1.turns.map((t) => [t.role, t.text]), [
    ['user', 'Status?'],
    ['agent', 'All healthy.'],
    ['user', 'Deploy next'],
  ]);

  const m2 = mergeDoriMessages(inbound, [...outbox, JSON.stringify({ at: '2026-12-23T01:02:20Z', replyTo: 'r2', text: 'Done.' })]);
  assert.equal(m2.waiting, false);
  assert.equal(m2.pendingCount, 0);
  assert.equal(isDoriAddress(makeDoriTarget({ machine: 'host-1' }).address), true);
  assert.equal(makeDoriTarget({ machine: 'host-1' }).isDori, true);
});

test('isCollapsed, toggleCollapsed, and partitionSubItems handle nesting and defaults', () => {
  const map = new Map();
  assert.equal(isCollapsed(map, 'm:local'), false);
  assert.equal(isCollapsed(map, 'm:remote', true), true);
  assert.equal(toggleCollapsed(map, 'm:local'), true);
  assert.equal(isCollapsed(map, 'm:local'), true);
  assert.equal(toggleCollapsed(map, 'm:local'), false);
  assert.equal(toggleCollapsed(map, 'm:remote', true), false);

  const tabItems = [{ address: 't1' }, { address: 't2' }];
  const subItems = [
    { address: 's1', parentAddress: 't1' },
    { address: 's2', parentAddress: 's1' },
    { address: 's3', parentAddress: 't9' },
  ];
  const { byParent, ungrouped } = partitionSubItems(tabItems, subItems);
  assert.deepEqual((byParent.get('t1') || []).map((x) => x.address), ['s1', 's2']);
  assert.equal(byParent.has('t2'), false);
  assert.deepEqual(ungrouped.map((x) => x.address), ['s3']);
});

test('pins toggle, deduplicate, and exclude always-top direct channel entries', () => {
  const sp = { id: 'sp-1', name: 'main', machine: null };
  const t1 = { address: 't1', name: 'AGY', machine: null, spaceName: 'main', status: 'idle' };
  const sub1 = { address: 's1', name: 'helper', parentAddress: 't1', machine: null, status: 'working' };
  const dori = makeDoriTarget({ machine: 'host-1' });

  let res = togglePinList([], makeSpacePin(sp));
  assert.equal(res.pinned, true);
  res = togglePinList(res.next, makeItemPin(t1));
  res = togglePinList(res.next, makeItemPin(sub1));
  res = togglePinList(res.next, makeItemPin(dori));
  res = togglePinList(res.next, { key: 'item:gone', kind: 'item', id: 'gone', label: 'gone' });
  assert.equal(isPinned(res.next, pinKeyForSpace(sp)), true);
  assert.equal(isPinned(res.next, pinKeyForItem(dori)), false);
  assert.equal(normalizePins([...res.next, makeItemPin(t1)]).length, 4);

  const rows = resolvePinnedRows(res.next, {
    machineGroups: [{ spaces: [{ space: sp, tabItems: [t1], subItems: [sub1] }], orphanAgents: [] }],
    doriTarget: dori,
  });
  assert.deepEqual(rows.map((r) => r.pin.key), [
    pinKeyForSpace(sp), pinKeyForItem(t1), pinKeyForItem(sub1),
  ]);

  const unpinned = togglePinList(res.next, makeItemPin(t1));
  assert.equal(unpinned.pinned, false);
  assert.equal(isPinned(unpinned.next, pinKeyForItem(t1)), false);
});

test('summarizeSpaceStatus aggregates blocked > working > done > idle and picks primaryItem', () => {
  const sp = { id: 'sp-1', name: 'work', tabs: [{ id: 'tb-2', active: true }] };
  const t1 = { address: 't1', tabId: 'tb-1', isAgent: true, status: 'working' };
  const t2 = { address: 't2', tabId: 'tb-2', isAgent: true, status: 'idle' };
  const s1 = { address: 's1', tabId: 'tb-1', isAgent: true, status: 'blocked' };

  const blocked = summarizeSpaceStatus(sp, [t1, t2], [s1]);
  assert.equal(blocked.aggStatus, 'blocked');
  assert.equal(blocked.blockedCount, 1);
  assert.equal(blocked.workingCount, 1);
  assert.equal(blocked.primaryItem?.address, 's1');

  const working = summarizeSpaceStatus(sp, [t1, t2], []);
  assert.equal(working.aggStatus, 'working');
  assert.equal(working.primaryItem?.address, 't2');

  const idle = summarizeSpaceStatus(sp, [{ address: 't9', tabId: 'tb-2', isAgent: false, status: 'idle' }], []);
  assert.equal(idle.aggStatus, 'idle');
  assert.equal(idle.agentCount, 0);
});

test('sanitizeUploadName cleans special chars while preserving extension', () => {
  assert.equal(sanitizeUploadName('/tmp/스크린샷 (1).png'), '1.png');
  assert.equal(sanitizeUploadName('C:\\dir\\my report final.pdf'), 'my_report_final.pdf');
  assert.equal(sanitizeUploadName('/tmp/..hidden'), 'hidden');
});

test('sendDoriMessage uploads remote files before appending and restores on failure', async () => {
  const calls = [];
  const info = { detected: true, machine: 'host-a', label: 'DemoBot', inbox: '~/.dori/inbox/in.jsonl', outbox: '~/.dori/state/out.jsonl' };
  const okRes = await sendDoriMessage(info, 'Please check', [{ path: '/tmp/shot.png' }], {
    exec: async (_bin, args) => {
      calls.push(args);
      if (args.includes('host-a') && args.includes('/tmp/shot.png')) {
        return { code: 0, stdout: '/home/bot/.dori/inbox/uploads/1-shot.png' };
      }
      return { code: 0, stdout: 'OK' };
    },
  });
  assert.equal(okRes.ok, true);
  assert.equal(calls.length, 2);
  assert.match(calls[1].at(-1), /1-shot\.png/);

  const failRes = await sendDoriMessage(info, 'Try again', [{ path: '/tmp/missing.png' }], {
    exec: async () => ({ code: 1, stderr: 'file not found' }),
  });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.restore, true);
});

test('fetchDoriThread extracts inline images and applies dynamic bot label', async () => {
  const info = { detected: true, machine: 'host-a', label: 'HelperBot', avatarRel: 'data/chat-layout/dori-avatar.png' };
  const target = makeDoriTarget(info);
  assert.equal(target.name, 'HelperBot');
  assert.equal(target.avatarRel, 'mods/chat-layout/avatars/gild-default-avatar.png');
  assert.equal(target.spaceName, 'HelperBot');

  const res = await fetchDoriThread(info, {
    exec: async () => ({
      code: 0,
      stdout: JSON.stringify({
        inbound: [JSON.stringify({ id: 'm1', text: 'Look at /home/bot/a.png', at: '2026-01-01T00:00:00Z' })],
        outbox: [JSON.stringify({ replyTo: 'm1', text: 'Got it! ![out](/home/bot/b.jpg)', at: '2026-01-01T00:00:05Z' })],
      }),
    }),
  });
  assert.equal(res.turns.length, 2);
  assert.equal(res.turns[0].images[0].kind, 'remote');
  assert.equal(res.turns[0].images[0].machine, 'host-a');
  assert.equal(res.turns[1].model, 'HelperBot');
  assert.equal(res.turns[1].images[0].src, '/home/bot/b.jpg');
});

test('pickNextAgentTarget cycles forward and backward including Dori direct channel', () => {
  const dori = { address: 'dori://host-a', isDori: true };
  const a1 = { address: 't1', isAgent: true };
  const a2 = { address: 'host-b/t2', isAgent: true };
  assert.equal(pickNextAgentTarget([a1, a2], dori, 'dori://host-a', 1)?.address, 't1');
  assert.equal(pickNextAgentTarget([a1, a2], dori, 'host-b/t2', 1)?.address, 'dori://host-a');
  assert.equal(pickNextAgentTarget([a1, a2], dori, 't1', -1)?.address, 'dori://host-a');
  assert.equal(pickNextAgentTarget([a1, a2], dori, 'dori://host-a', -1)?.address, 'host-b/t2');
  assert.equal(pickNextAgentTarget([], dori, '', 1)?.address, 'dori://host-a');
  assert.equal(pickNextAgentTarget([a1, a2], null, 't2', 1)?.address, 't1');
});

test('splitSpaceWorkspaces keeps distinct workspaces separate on the same machine', () => {
  assert.equal(normWorkspacePath('C:\\Users\\Dev\\'), 'c:/Users/Dev');
  const sp = { id: 'sp-1', name: 'shared', machine: 'host-a', folder: '/home/dev' };
  const single = splitSpaceWorkspaces(sp, [
    { address: 't1', tabId: 'tb1', cwd: '/home/dev/app', isAgent: true, status: 'idle' },
  ], []);
  assert.equal(single.length, 1);
  assert.equal(single[0].isSingle, true);
  assert.equal(single[0].label, 'shared');

  const multi = splitSpaceWorkspaces(sp, [
    { address: 't1', tabId: 'tb1', cwd: '/home/dev/alpha', isAgent: true, status: 'working' },
    { address: 't2', tabId: 'tb2', cwd: '/srv/beta/app', isAgent: true, status: 'blocked' },
  ], [
    { address: 's1', parentAddress: 't1', isAgent: true, status: 'idle' },
  ]);
  assert.equal(multi.length, 2);
  assert.equal(multi[0].isSingle, false);
  assert.equal(multi[0].label, 'alpha');
  assert.equal(multi[0].summary.aggStatus, 'working');
  assert.equal(multi[0].subItems.length, 1);
  assert.equal(multi[1].label, 'app');
  assert.equal(multi[1].summary.aggStatus, 'blocked');
  assert.equal(multi[1].summary.primaryItem?.address, 't2');

  const collide = splitSpaceWorkspaces(sp, [
    { address: 't1', tabId: 'tb1', cwd: '/a/service', isAgent: true, status: 'idle' },
    { address: 't2', tabId: 'tb2', cwd: '/b/service', isAgent: true, status: 'idle' },
  ], []);
  assert.deepEqual(collide.map((w) => w.label), ['a/service', 'b/service']);

  const mixedWithShell = splitSpaceWorkspaces(sp, [
    { address: 't1', tabId: 'tb1', cwd: '/home/dev/alpha', isAgent: true, status: 'working' },
    { address: 't2', tabId: 'tb2', cwd: '/tmp/other-shell', isAgent: false, status: 'idle' },
  ], []);
  assert.equal(mixedWithShell.length, 1);
  assert.equal(mixedWithShell[0].isSingle, true);

  const grouped = groupSessionsByMachine({
    machineList: [{ name: 'host-a', layout: 'ready' }],
    spaceList: [
      { id: 'sp-agent', name: 'agent-ws', machine: 'host-a', tabs: [{ id: 'tb-a', name: 'AGY', active: true }] },
      { id: 'sp-shell', name: 'cli-only', machine: 'host-a', tabs: [{ id: 'tb-s', name: 'mo', active: false }] },
    ],
    allPanes: [
      { pane: 'pa', tab: 'tb-a', terminal: 'host-a/t1', cwd: '/work/a', program: { key: 'agy', name: 'AGY', agent: true }, status: 'idle' },
      { pane: 'ps', tab: 'tb-s', terminal: 'host-a/t2', cwd: '/work/s', program: { key: 'mole', name: 'mo', agent: false }, status: 'idle' },
    ],
    allAgents: [
      { address: 'host-a/t1', pane: 'pa', tab: 'tb-a', space: 'sp-agent', program: { key: 'agy', name: 'AGY', agent: true }, status: 'idle' },
      { address: 'host-a/t2', pane: 'ps', tab: 'tb-s', space: 'sp-shell', program: { key: 'mole', name: 'mo', agent: false }, status: 'idle' },
    ],
    liveTerminals: [
      { address: 'host-a/t1', state: 'live' },
      { address: 'host-a/t2', state: 'live' },
    ],
  });
  const hostA = grouped.find((g) => g.name === 'host-a');
  assert.deepEqual(hostA.spaces.map((s) => s.space.id), ['sp-agent']);
  assert.deepEqual(hostA.shellSpaces.map((s) => s.space.id), ['sp-shell']);
  assert.equal(hostA.sessionCount, 1);
  assert.equal(resolvePinnedRows([makeSpacePin({ id: 'sp-shell', name: 'cli-only', machine: 'host-a' })], { machineGroups: grouped }).length, 1);
});

test('buildTopQuickEntries orders direct bot first then pinned spaces, items, and unpinned workspaces', () => {
  const bot = { address: 'dori://host-a', name: 'HelperBot', avatarRel: 'data/a.png', status: 'idle', isDori: true };
  const sp = { id: 'sp-1', name: 'alpha', active: true, status: 'working' };
  const sp2 = { id: 'sp-2', name: 'gamma', active: false, status: 'idle' };
  const it = { address: 'host-b/t9', name: 'AGY', folder: 'beta', spaceName: 'shared', status: 'blocked' };
  const machineGroups = [{
    spaces: [
      { space: sp, summary: { aggStatus: 'working', primaryItem: { address: 't1' } } },
      { space: sp2, summary: { aggStatus: 'idle', primaryItem: { address: 't2' } } },
    ],
  }];
  const pinnedRows = [{ kind: 'space', live: sp }, { kind: 'item', live: it }];
  const entries = buildTopQuickEntries({ doriTarget: bot, pinnedRows, machineGroups, activeTarget: it, doriSelected: false });
  assert.deepEqual(entries.map((e) => [e.kind, e.label, e.active]), [
    ['dori', 'HelperBot', false],
    ['space', '#alpha', true],
    ['item', 'beta', true],
    ['space', '#gamma', false],
  ]);
  const unpinnedOnly = buildTopQuickEntries({ doriTarget: bot, pinnedRows: [], machineGroups, activeTarget: { address: 't1' }, doriSelected: false });
  assert.deepEqual(unpinnedOnly.map((e) => [e.kind, e.label, e.monogram]), [
    ['dori', 'HelperBot', 'HE'],
    ['space', '#alpha', 'AL'],
    ['space', '#gamma', 'GA'],
  ]);
  assert.equal(buildTopQuickEntries({ doriTarget: null, pinnedRows: [] }).length, 0);
});

test('groupSessionsByMachine folds cross-space sub-lanes into parent space without splitting or duplicating', () => {
  const prog = { key: 'antigravity', name: 'Agent', agent: true };
  const grouped = groupSessionsByMachine({
    machineList: [{ name: 'host-a', layout: 'ready' }],
    spaceList: [
      { id: 'sp-main', name: 'main-repo', machine: 'host-a', tabs: [{ id: 'tb-main', name: 'lead', active: true }, { id: 'tb-same', name: 'wt-inline', active: false }] },
      { id: 'sp-wt', name: 'wt-feature', machine: 'host-a', tabs: [{ id: 'tb-wt', name: 'worker', active: true }] },
    ],
    allPanes: [
      { pane: 'p-main', tab: 'tb-main', terminal: 'host-a/t1', cwd: '/repo', program: prog, status: 'working' },
      { pane: 'p-same', tab: 'tb-same', terminal: 'host-a/t3', cwd: '/repo-wt/inline', program: prog, status: 'idle' },
      { pane: 'p-wt', tab: 'tb-wt', terminal: 'host-a/t2', cwd: '/repo-wt/feature', program: prog, status: 'working' },
    ],
    allAgents: [
      { address: 'host-a/t2', pane: 'p-wt', tab: 'tb-wt', space: 'sp-wt', program: prog, status: 'working' },
      { address: 'host-a/t1', pane: 'p-main', tab: 'tb-main', space: 'sp-main', program: prog, status: 'working' },
      { address: 'host-a/t3', pane: 'p-same', tab: 'tb-same', space: 'sp-main', program: prog, status: 'idle' },
      { address: 'host-a/t9', pane: 'p-o2', tab: 'tb-o2', space: 'sp-orphan', program: prog, status: 'idle' },
      { address: 'host-a/t8', pane: 'p-o1', tab: 'tb-o1', space: 'sp-orphan', program: prog, status: 'working' },
    ],
    liveTerminals: [
      { address: 'host-a/t1', state: 'live', cwd: '/repo' },
      { address: 'host-a/t2', state: 'live', parent: 'host-a/t1', cwd: '/repo-wt/feature', status: 'working', program: prog },
      { address: 'host-a/t3', state: 'live', parent: 'host-a/t1', cwd: '/repo-wt/inline', status: 'idle', program: prog },
      { address: 'host-a/t8', state: 'live', cwd: '/other' },
      { address: 'host-a/t9', state: 'live', parent: 'host-a/t8', cwd: '/other-wt', status: 'idle', program: prog },
    ],
  });
  const hostA = grouped.find((g) => g.name === 'host-a');
  assert.deepEqual(hostA.spaces.map((s) => s.space.id), ['sp-main']);
  assert.deepEqual(hostA.spaces[0].workspaces.map((w) => w.isSingle), [true]);
  assert.deepEqual(hostA.spaces[0].subItems.map((s) => s.address).sort(), ['host-a/t2', 'host-a/t3']);
  assert.deepEqual(hostA.orphanAgents.map((o) => o.info.address), ['host-a/t8']);
  assert.deepEqual(hostA.orphanAgents[0].children.map((c) => c.address), ['host-a/t9']);
});

test('buildDoriSlackPanelState and applyPendingDoriAction power Dori right-sidebar Slack viewer', () => {
  const turns = [
    { role: 'user', text: 'Direct hello', source: 'direct', at: '2026-01-01T01:00:00Z', images: [{ src: '/tmp/direct.png', label: 'direct.png' }] },
    { role: 'user', text: 'Deploy status check?', source: 'slack', channel: '#ops', thread: '1700.10', sender: 'alice', external: true, at: '2026-01-01T01:01:00Z', images: [{ src: '/tmp/ops.png', label: 'ops.png' }] },
    { role: 'agent', text: 'All services healthy.', source: 'slack', channel: '#ops', thread: '1700.10', model: 'HelperBot', external: true, at: '2026-01-01T01:02:00Z' },
    { role: 'user', text: 'Design review ready', source: 'discord', channel: '#design', thread: '9900', sender: 'bob', external: true, at: '2026-01-01T01:03:00Z' },
  ];
  assert.equal(extractDoriMediaArtifacts(turns).length, 2);

  const allExt = buildDoriSlackPanelState({ turns, labelFn: formatDoriSourceLabel });
  assert.equal(allExt.allThreadCount, 2);
  assert.equal(allExt.directCount, 1);
  assert.equal(allExt.messages.length, 3);
  assert.equal(allExt.sources.length, 2);

  const slackOnly = buildDoriSlackPanelState({
    turns,
    sourceFilter: 'slack',
    selectedThreadKey: 'slack|#ops|1700.10',
    labelFn: formatDoriSourceLabel,
  });
  assert.equal(slackOnly.activeThread?.channel, '#ops');
  assert.equal(slackOnly.messages.length, 2);

  const searched = buildDoriSlackPanelState({ turns, query: 'healthy', labelFn: formatDoriSourceLabel });
  assert.equal(searched.threads.length, 1);
  assert.equal(searched.threads[0].key, 'slack|#ops|1700.10');

  let focused = false;
  const view = { doriSourceFilter: 'direct', doriThreadKey: '', doriReplyTarget: null, focusComposer: () => { focused = true; } };
  const target = { address: 'dori://host-a', isDori: true };
  assert.equal(applyPendingDoriAction(view, null, target, {
    seq: 101,
    kind: 'reply',
    replyTarget: { source: 'slack', channel: '#ops', thread: '1700.10', mode: 'external' },
  }), true);
  assert.equal(view.doriSourceFilter, 'direct');
  assert.equal(view.doriReplyTarget?.mode, 'external');
  assert.equal(focused, true);
  assert.equal(applyPendingDoriAction(view, null, target, { seq: 101, kind: 'open-direct' }), false);

  assert.equal(applyPendingDoriAction(view, null, target, {
    seq: 102,
    kind: 'open-thread',
    source: 'slack',
    threadKey: 'slack|#ops|1700.10',
  }), true);
  assert.equal(view.doriSourceFilter, 'slack');
  assert.equal(view.doriThreadKey, 'slack|#ops|1700.10');
  assert.equal(view.doriReplyTarget, null);
});
