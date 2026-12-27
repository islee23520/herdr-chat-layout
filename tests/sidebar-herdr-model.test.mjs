import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildHerdrAgentsModel,
  buildHerdrSpacesModel,
  formatElapsedShort,
  formatGitTail,
  spaceMarkColor,
  spaceMarkGlyph,
} from '../mods/chat-layout/lib/sidebar-herdr-model.js';
import {
  buildScrubTargets,
  collectVisibleSidebarAgentOrder,
  endFocusScrub,
  resolveScrubEntryAtY,
  startFocusScrub,
  stepFocusByWheel,
  stepFocusScrub,
} from '../mods/chat-layout/lib/sidebar-scrub.js';

test('spaceMarkGlyph, spaceMarkColor, and formatGitTail follow Herdr canonical space rules', () => {
  assert.equal(spaceMarkGlyph('# herdr-chat-layout'), 'H');
  assert.equal(spaceMarkColor('sp1', 'demo', { sp1: 'ansi6' }), '#22a99a');
  assert.equal(formatGitTail('demo', 'main'), '');
  assert.equal(formatGitTail('demo', 'master'), '');
  assert.equal(formatGitTail('demo', 'demo'), '');
  assert.equal(formatGitTail('demo', 'feat/sidebar'), 'feat/sidebar');
  assert.equal(formatElapsedShort(1000, 1000 + 30000), '<1m');
  assert.equal(formatElapsedShort(1000, 1000 + 5 * 60000), '5m');
});

test('buildHerdrSpacesModel groups real spaces by machine without duplicating multi-agent spaces', () => {
  const model = buildHerdrSpacesModel({
    machineList: [{ name: 'remote-a', layout: 'ready' }],
    spaceList: [
      { id: 'sp1', name: 'app-a', machine: null, active: true },
      { id: 'sp2', name: 'app-b', machine: 'remote-a', active: false },
    ],
    allPanes: [
      { pane: 'p1', space: 'sp1', terminal: 't1', cwd: '/work/app-a', branch: 'v0118' },
      { pane: 'p2', space: 'sp1', terminal: 't2', cwd: '/work/app-a', branch: 'v0118' },
      { pane: 'p3', space: 'sp2', terminal: 'remote-a/t9', cwd: '/srv/app-b', branch: 'main' },
    ],
    allAgents: [
      { address: 't1', space: 'sp1', pane: 'p1', status: 'working', program: { agent: true, name: 'AGY' } },
      { address: 't2', space: 'sp1', pane: 'p2', status: 'done', program: { agent: true, name: 'Codex' } },
      { address: 'remote-a/t9', space: 'sp2', pane: 'p3', status: 'blocked', program: { agent: true, name: 'AGY' } },
    ],
  });
  assert.equal(model.totalSpaces, 2);
  assert.equal(model.multiMachine, true);
  assert.equal(model.groups[0].label, 'This computer');
  assert.equal(model.groups[0].spaces[0].agentCount, 2);
  assert.equal(model.groups[0].spaces[0].gitTail, 'v0118');
  assert.equal(model.groups[1].label, 'remote-a');
  assert.equal(model.groups[1].spaces[0].gitTail, '');
});

test('buildHerdrAgentsModel uses stable Pinned + space-ordered Agents without volatile Priority/Grouped jumps and exports exact visible nav order', () => {
  const spacesModel = buildHerdrSpacesModel({
    machineList: [{ name: 'remote-a', layout: 'ready' }],
    spaceList: [
      { id: 'sp2', name: 'app-b', machine: 'remote-a', active: false },
      { id: 'sp1', name: 'app-a', machine: null, active: true },
    ],
    allPanes: [
      { pane: 'p1', space: 'sp1', terminal: 't1', cwd: '/work/app-a' },
      { pane: 'p2', space: 'sp1', terminal: 't2', cwd: '/work/app-a' },
      { pane: 'p3', space: 'sp2', terminal: 'remote-a/t9', cwd: '/srv/app-b' },
    ],
    allAgents: [
      { address: 't1', space: 'sp1', pane: 'p1', status: 'working', program: { agent: true, name: 'AGY' } },
      { address: 't2', space: 'sp1', pane: 'p2', status: 'done', program: { agent: true, name: 'Codex' } },
      { address: 'remote-a/t9', space: 'sp2', pane: 'p3', status: 'blocked', program: { agent: true, name: 'AGY' } },
    ],
  });
  const chatAgents = [
    { address: 'remote-a/t9', space: 'sp2', space_name: 'app-b', pane: 'p3', status: 'blocked', title: 'Approve PR', program: { agent: true, name: 'AGY' } },
    { address: 't1', space: 'sp1', space_name: 'app-a', pane: 'p1', status: 'working', title: 'Sidebar work', program: { agent: true, name: 'AGY' } },
    { address: 't2', space: 'sp1', space_name: 'app-a', pane: 'p2', status: 'done', title: 'Tests pass', program: { agent: true, name: 'Codex' } },
  ];
  const liveTerminals = [
    { address: 't1', state: 'live', status: 'working' },
    { address: 't1-sub', parent: 't1', state: 'live', status: 'working', name: 'codex-reviewer' },
  ];
  const model = buildHerdrAgentsModel({ chatAgents, liveTerminals, spacesModel });
  assert.equal(model.totalAgents, 3);
  assert.equal(model.needsCount, 1);
  assert.equal(model.groups.length, 1);
  assert.equal(model.groups[0].label, 'Agents');
  // Local space sp1 (t1, t2) comes before remote-a space sp2 (remote-a/t9), matching the left sidebar visually
  assert.deepEqual(model.groups[0].items.map((x) => x.address), ['t1', 't2', 'remote-a/t9']);
  assert.equal(model.groups[0].items[0].subs[0].name, 'codex-reviewer');

  assert.deepEqual(
    collectVisibleSidebarAgentOrder({ activeTab: 'spaces', spacesModel, agentsModel: model }),
    ['t1', 't2', 'remote-a/t9'],
  );
  assert.deepEqual(
    collectVisibleSidebarAgentOrder({ activeTab: 'agents', spacesModel, agentsModel: model }),
    ['t1', 't2', 'remote-a/t9'],
  );
});

test('buildHerdrAgentsModel respects pins by id/key and optimistic pinOverrides for unpin and places pinned first in visible nav order', () => {
  const now = 10000;
  const chatAgents = [
    { address: 'mac/t1', space: 'sp1', space_name: 'app-a', pane: 'p1', status: 'working', pinned: true, program: { agent: true, name: 'AGY' } },
    { address: 't2', space: 'sp1', space_name: 'app-a', pane: 'p2', status: 'done', pinned: false, program: { agent: true, name: 'Codex' } },
  ];
  const withJsonPin = buildHerdrAgentsModel({
    chatAgents,
    pins: [{ key: 'item:t2', kind: 'item', id: 't2' }],
    now,
  });
  assert.equal(withJsonPin.groups[0].label, 'Pinned');
  assert.deepEqual(withJsonPin.groups[0].items.map((x) => x.address), ['mac/t1', 't2']);
  assert.deepEqual(collectVisibleSidebarAgentOrder({ activeTab: 'agents', agentsModel: withJsonPin }), ['mac/t1', 't2']);

  const unpinned = buildHerdrAgentsModel({
    chatAgents,
    pins: [],
    pinOverrides: { 'mac/t1': { pinned: false, at: now - 500 } },
    now,
  });
  assert.equal(unpinned.groups[0].label, 'Agents');
});

test('sidebar focus scrub builds ordered targets and deduplicates drag glide transitions cleanly', () => {
  const entries = buildScrubTargets({
    visibleOrder: ['t1', 'remote-a/t9'],
    doriTarget: { address: 'dori://local', name: 'Direct', status: 'idle', isDori: true },
    chatAgents: [
      { address: 't1', space: 'sp1', space_name: 'app-a', pane: 'p1', status: 'working', program: { name: 'AGY' } },
      { address: 'remote-a/t9', space: 'sp2', space_name: 'app-b', pane: 'p3', status: 'blocked', program: { name: 'OmO' } },
    ],
    paneMap: new Map([['p1', { cwd: '/work/app-a' }], ['p3', { cwd: '/srv/app-b' }]]),
  });
  assert.deepEqual(entries.map((e) => e.address), ['dori://local', 't1', 'remote-a/t9']);

  const view = {};
  assert.equal(stepFocusScrub(view, 't1'), false);
  assert.equal(startFocusScrub(view, 'dori://local'), true);
  assert.equal(stepFocusScrub(view, 'dori://local'), false);
  assert.equal(stepFocusScrub(view, 't1'), true);
  assert.equal(stepFocusScrub(view, 't1'), false);
  assert.equal(stepFocusScrub(view, 'remote-a/t9'), true);
  assert.equal(endFocusScrub(view), true);
  assert.equal(stepFocusScrub(view, 't1'), false);

  assert.equal(resolveScrubEntryAtY(entries, 0, 90)?.address, 'dori://local');
  assert.equal(resolveScrubEntryAtY(entries, 45, 90)?.address, 't1');
  assert.equal(resolveScrubEntryAtY(entries, 89, 90)?.address, 'remote-a/t9');

  const wheelView = {};
  // Small delta below threshold accumulates, crosses on second tick -> moves strictly 1 step
  assert.equal(stepFocusByWheel(wheelView, 0, -16, entries, 'dori://local', 1000), null);
  assert.equal(stepFocusByWheel(wheelView, 0, -16, entries, 'dori://local', 1020)?.address, 't1');
  // Continuous trackpad momentum tail (even past 400ms!) stays latched to 1 step per gesture
  assert.equal(stepFocusByWheel(wheelView, 0, -40, entries, 't1', 1080), null);
  assert.equal(stepFocusByWheel(wheelView, 0, -40, entries, 't1', 1200), null);
  assert.equal(stepFocusByWheel(wheelView, 0, -40, entries, 't1', 1350), null);
  assert.equal(stepFocusByWheel(wheelView, 0, -40, entries, 't1', 1500), null);
  // After gesture pause (>260ms gap), next flick steps cleanly by 1
  assert.equal(stepFocusByWheel(wheelView, -32, 0, entries, 't1', 1800)?.address, 'remote-a/t9');
  // Clamp at end, then explicit reverse direction steps back 1
  assert.equal(stepFocusByWheel(wheelView, 0, -32, entries, 'remote-a/t9', 2200), null);
  assert.equal(stepFocusByWheel(wheelView, 0, 32, entries, 'remote-a/t9', 2400)?.address, 't1');
});

test('buildHerdrAgentsModel folds children referenced by hostname alias or hex machine ID and omits hidden Dori children', () => {
  const chatAgents = [
    { address: 't150', space: 'sp1', space_name: 'app-a', pane: 'p1', status: 'working', program: { agent: true, name: 'AGY' } },
    { address: 'remote-a/t9n', space: 'sp1', space_name: 'app-a', pane: 'p2', status: 'working', program: { agent: true, name: 'AGY' } },
  ];
  const liveTerminals = [
    { address: 't150', state: 'live', status: 'working' },
    { address: 'remote-a/t9n', parent: 'workstation-alias/t150', state: 'live', status: 'working', name: 'deploy-child' },
    { address: 't1gg', parent: '2bd8912b3765d52159296713641ab30c/t9p', state: 'live', status: 'done', name: 'dori-child' },
  ];
  const model = buildHerdrAgentsModel({
    chatAgents,
    liveTerminals,
    hiddenAddrs: new Set(['t1gg']),
    machineList: [{ id: '2bd8912b3765d52159296713641ab30c', name: 'remote-a' }],
  });
  assert.equal(model.totalAgents, 1);
  assert.equal(model.groups[0].items[0].address, 't150');
  assert.deepEqual(model.groups[0].items[0].subs.map((s) => s.address), ['remote-a/t9n']);
});

test('child sub-lanes whose parent is external or missing never pop out as top-level agents or inflate space counts', () => {
  const spaceList = [{ id: 'sp1', name: 'proj-a', machine: null, active: true }];
  const allPanes = [
    { pane: 'p1', space: 'sp1', terminal: 't150', cwd: '/work/proj-a' },
    { pane: 'p2', space: 'sp1', terminal: 't1gg', cwd: '/work/proj-a' },
  ];
  const allAgents = [
    { address: 't150', space: 'sp1', space_name: 'proj-a', pane: 'p1', status: 'working', program: { agent: true, name: 'AGY' } },
    { address: 't1gg', space: 'sp1', space_name: 'proj-a', pane: 'p2', status: 'done', title: 'maintainer', program: { agent: true, name: 'AGY' } },
    { address: 't9x', space: null, space_name: '', pane: null, status: 'done', title: 'orphan-sub', program: { agent: true, name: 'Codex' } },
  ];
  const liveTerminals = [
    { address: 't150', state: 'live', status: 'working', parent: null },
    { address: 't1gg', state: 'live', status: 'done', name: 'maintainer', parent: '2bd8912b3765d52159296713641ab30c/t9p' },
    { address: 't9x', state: 'live', status: 'done', name: 'orphan-sub', parent: 'dead-parent/t0' },
  ];
  const spacesModel = buildHerdrSpacesModel({ spaceList, allPanes, liveTerminals, allAgents });
  assert.equal(spacesModel.groups[0].spaces[0].agentCount, 1);

  const agentsModel = buildHerdrAgentsModel({ chatAgents: allAgents, liveTerminals, spacesModel });
  assert.equal(agentsModel.totalAgents, 1);
  assert.deepEqual(agentsModel.groups[0].items.map((x) => x.address), ['t150']);
  assert.deepEqual(agentsModel.groups[0].items[0].subs.map((s) => s.address), ['t1gg']);
});
