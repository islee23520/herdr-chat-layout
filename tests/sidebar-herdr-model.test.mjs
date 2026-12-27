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

test('buildHerdrAgentsModel supports Priority and Grouped sorts plus nested live sub-agents', () => {
  const chatAgents = [
    { address: 't1', space: 'sp1', space_name: 'app-a', pane: 'p1', status: 'working', title: 'Sidebar work', program: { agent: true, name: 'AGY' } },
    { address: 'remote-a/t9', space: 'sp2', space_name: 'app-b', pane: 'p3', status: 'blocked', title: 'Approve PR', program: { agent: true, name: 'AGY' } },
    { address: 't2', space: 'sp1', space_name: 'app-a', pane: 'p2', status: 'done', title: 'Tests pass', program: { agent: true, name: 'Codex' } },
  ];
  const liveTerminals = [
    { address: 't1', state: 'live', status: 'working' },
    { address: 't1-sub', parent: 't1', state: 'live', status: 'working', name: 'codex-reviewer' },
  ];
  const prio = buildHerdrAgentsModel({ chatAgents, liveTerminals, sortMode: 'priority' });
  assert.equal(prio.totalAgents, 3);
  assert.equal(prio.needsCount, 1);
  assert.equal(prio.groups[0].label, 'Needs you');
  assert.equal(prio.groups[0].items[0].address, 'remote-a/t9');
  assert.equal(prio.groups[1].label, 'Working');
  assert.equal(prio.groups[1].items[0].subs.length, 1);
  assert.equal(prio.groups[1].items[0].subs[0].name, 'codex-reviewer');

  const grouped = buildHerdrAgentsModel({ chatAgents, liveTerminals, sortMode: 'grouped' });
  assert.equal(grouped.groups.length, 2);
  assert.equal(grouped.groups[0].label, 'app-a');
  assert.equal(grouped.groups[0].items.length, 2);
});

test('buildHerdrAgentsModel respects pins by id/key and optimistic pinOverrides for unpin', () => {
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

  const unpinned = buildHerdrAgentsModel({
    chatAgents,
    pins: [],
    pinOverrides: { 'mac/t1': { pinned: false, at: now - 500 } },
    now,
  });
  assert.equal(unpinned.groups[0].label, 'Working');
});
