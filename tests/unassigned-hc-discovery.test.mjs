import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveActiveTarget } from '../mods/chat-layout/lib/channels.js';
import { collectDoriManagedAddresses } from '../mods/chat-layout/lib/dori-visibility.js';
import { groupSessionsByMachine } from '../mods/chat-layout/lib/sidebar-groups.js';
import { buildHerdrAgentsModel, buildHerdrSpacesModel } from '../mods/chat-layout/lib/sidebar-herdr-model.js';

test('herdr-discovery27: surfaces unassigned local and remote HC sessions (shell vs agent) without Doriterm while preserving isolation and dedup', () => {
  const spaceList = [
    { id: 'sp-existing', name: 'existing-proj', machine: null, active: true, tabs: [{ id: 'tb1', index: 1, active: true }] },
  ];
  const allPanes = [
    { pane: 'p1', space: 'sp-existing', tab: 'tb1', terminal: 't1', cwd: '/work/existing-proj', program: { name: 'AGY', agent: true } },
  ];
  const allAgents = [
    { address: 't1', space: 'sp-existing', space_name: 'existing-proj', tab: 'tb1', pane: 'p1', status: 'working', program: { name: 'AGY', agent: true } },
  ];
  const liveTerminals = [
    // Already placed in an existing Herdr pane -> MUST NOT duplicate
    { address: 't1', state: 'live', parent: null, agent: 'antigravity', cwd: '/work/existing-proj', where: 'existing-proj / 1', labels: {} },
    // Unassigned local plain shell/command (labels={}, where=null, not in panes/spaces/agents)
    { address: 't75', state: 'live', parent: null, name: 'unassigned-shell-probe', agent: 'zsh', cwd: '/home/dev/sandbox', where: null, labels: {} },
    // Unassigned local standalone agent (not in panes/spaces/agents because Doriterm is closed)
    { address: 't76', state: 'live', parent: null, name: 'standalone-codex', agent: 'codex', status: 'working', cwd: '/home/dev/api', where: null, labels: {} },
    // Unassigned remote standalone agent + remote plain shell
    { address: 'remote-a/t88', state: 'live', parent: null, name: 'remote-claude', agent: 'claude', status: 'idle', cwd: '/srv/app', where: null, labels: {} },
    { address: 'remote-a/t89', state: 'live', parent: null, name: 'remote-build-sh', agent: 'bash', cwd: '/srv/app', where: null, labels: {} },
    // MUST BE EXCLUDED:
    { address: 't77', state: 'finished', parent: null, name: 'finished-job', agent: 'codex', cwd: '/home/dev', where: null, labels: {} },
    { address: 't78', state: 'live', parent: 't1', name: 'child-sub-lane', agent: 'codex', cwd: '/work/existing-proj', where: null, labels: {} },
    { address: 't79', state: 'live', parent: null, name: 'dori-internal-job', agent: 'omo', cwd: '/home/dev', where: null, labels: { 'dori.managed': 'true' } },
    { address: 't80', state: 'live', parent: null, name: 'chat-mod-host', agent: 'node', cwd: '/home/dev', where: null, labels: { 'herdr-chat.role': 'host' } },
  ];

  const hiddenAddrs = collectDoriManagedAddresses({ liveTerminals });
  assert.equal(hiddenAddrs.has('t79'), true);

  const spacesModel = buildHerdrSpacesModel({
    machineList: [{ name: 'remote-a', layout: 'ready' }],
    spaceList,
    allPanes,
    liveTerminals,
    allAgents,
    hiddenAddrs,
  });

  const localGroup = spacesModel.groups.find((g) => g.name === null);
  const remoteGroup = spacesModel.groups.find((g) => g.name === 'remote-a');
  assert.ok(localGroup);
  assert.ok(remoteGroup);

  // Local group has existing space + 2 unassigned live root HC sessions (t75 shell + t76 agent), ZERO duplicates/finished/children/hidden
  const localIds = localGroup.spaces.map((s) => s.unassignedAddress || s.id);
  assert.deepEqual(localIds, ['sp-existing', 't75', 't76']);
  assert.equal(localGroup.spaces.find((s) => s.unassignedAddress === 't75')?.isUnassigned, true);
  assert.equal(localGroup.spaces.find((s) => s.unassignedAddress === 't75')?.isUnassignedAgent, false);
  assert.equal(localGroup.spaces.find((s) => s.unassignedAddress === 't76')?.isUnassignedAgent, true);

  // Remote group surfaces both remote unassigned HC sessions without Doriterm
  const remoteIds = remoteGroup.spaces.map((s) => s.unassignedAddress || s.id);
  assert.deepEqual(remoteIds, ['remote-a/t88', 'remote-a/t89']);

  // Search finds unassigned sessions by name, address, or cwd
  const searchShell = buildHerdrSpacesModel({
    machineList: [{ name: 'remote-a', layout: 'ready' }],
    spaceList, allPanes, liveTerminals, allAgents, hiddenAddrs,
    query: 'unassigned-shell-probe',
  });
  assert.deepEqual(searchShell.groups[0].spaces.map((s) => s.unassignedAddress), ['t75']);

  // Agents tab includes unassigned real agents (t76, remote-a/t88) alongside t1, but NEVER plain shells (t75, remote-a/t89), children, finished, or hidden
  const agentsModel = buildHerdrAgentsModel({
    chatAgents: allAgents,
    liveTerminals,
    paneMap: new Map(allPanes.map((p) => [p.pane, p])),
    spacesModel,
    hiddenAddrs,
  });
  const agentAddrs = agentsModel.groups.flatMap((g) => g.items.map((it) => it.address));
  assert.deepEqual(agentAddrs, ['t1', 't76', 'remote-a/t88']);

  // groupSessionsByMachine (topbar quick strip / compact rail) also surfaces unassigned agents cleanly
  const mGroups = groupSessionsByMachine({
    machineList: [{ name: 'remote-a', layout: 'ready' }],
    spaceList, allPanes, allAgents, liveTerminals, hiddenAddrs,
  });
  const localOrphans = mGroups.find((g) => g.name === null)?.orphanAgents.map((o) => o.info.address) || [];
  const remoteOrphans = mGroups.find((g) => g.name === 'remote-a')?.orphanAgents.map((o) => o.info.address) || [];
  assert.deepEqual(localOrphans, ['t76']);
  assert.deepEqual(remoteOrphans, ['remote-a/t88']);

  // Reconnect / pane adoption deduplicates immediately when Doriterm or terminal.keep places t76 in a pane
  const adoptedPanes = [...allPanes, { pane: 'p2', space: 'sp-existing', tab: 'tb1', terminal: 't76', cwd: '/home/dev/api' }];
  const afterAdopt = buildHerdrSpacesModel({
    machineList: [{ name: 'remote-a', layout: 'ready' }],
    spaceList, allPanes: adoptedPanes, liveTerminals, allAgents, hiddenAddrs,
  });
  assert.deepEqual(afterAdopt.groups.find((g) => g.name === null).spaces.map((s) => s.unassignedAddress || s.id), ['sp-existing', 't75']);

  // Archived unassigned session stays hidden
  const archivedSet = new Set(['local::unassigned::t75']);
  const afterArchive = buildHerdrSpacesModel({
    machineList: [{ name: 'remote-a', layout: 'ready' }],
    spaceList, allPanes, liveTerminals, allAgents, hiddenAddrs, archivedSet,
  });
  assert.deepEqual(afterArchive.groups.find((g) => g.name === null).spaces.map((s) => s.unassignedAddress || s.id), ['sp-existing', 't76']);

  // Selecting an unassigned root terminal resolves with exact address/fgPid/createdMs and no pane mutation
  const liveWithPid = liveTerminals.map((tm) => (tm.address === 't75' ? { ...tm, created_ms: 1798200001234, foreground: { pid: 42424, cwd: '/home/dev/sandbox' } } : tm));
  const resolved = resolveActiveTarget(spaceList[0], [], allAgents, new Map(), 't75', null, null, null, liveWithPid);
  assert.equal(resolved?.address, 't75');
  assert.equal(resolved?.fgPid, 42424);
  assert.equal(resolved?.createdMs, 1798200001234);
  assert.equal(resolved?.paneId, null);
  assert.equal(resolved?.spaceId, '');
  assert.equal(resolved?.tabId, null);
  assert.equal(resolved?.isUnassigned, true);

  // Park lifecycle: removing t76's pane brings it back as unassigned ONCE; closing (state=finished) removes it cleanly
  const afterPark = buildHerdrSpacesModel({
    machineList: [{ name: 'remote-a', layout: 'ready' }],
    spaceList, allPanes, liveTerminals, allAgents, hiddenAddrs,
  });
  assert.deepEqual(afterPark.groups.find((g) => g.name === null).spaces.map((s) => s.unassignedAddress || s.id), ['sp-existing', 't75', 't76']);
  const afterClose = buildHerdrSpacesModel({
    machineList: [{ name: 'remote-a', layout: 'ready' }],
    spaceList,
    allPanes,
    liveTerminals: liveTerminals.map((tm) => (tm.address === 't76' ? { ...tm, state: 'finished' } : tm)),
    allAgents,
    hiddenAddrs,
  });
  assert.deepEqual(afterClose.groups.find((g) => g.name === null).spaces.map((s) => s.unassignedAddress || s.id), ['sp-existing', 't75']);
});
