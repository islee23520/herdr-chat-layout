import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildHerdrSpacesModel } from '../mods/chat-layout/lib/sidebar-herdr-model.js';
import { formatSpaceRoleMeta, formatSpaceRoleTooltip } from '../mods/chat-layout/lib/space-role.js';

const makeBaseScenario = ({ includeParent = true } = {}) => {
  const liveTerminals = [
    ...(includeParent
      ? [{ address: 't101', state: 'live', name: 'main-agent', agent: 'antigravity', status: 'working', parent: null }]
      : []),
    { address: 'box-b/t201', state: 'live', name: 'remote-build', agent: 'zsh', status: null, parent: 'box-a-alias/t101', created_ms: 1700000000000 },
    { address: 'box-b/t202', state: 'live', name: 'remote-deploy-a', agent: 'zsh', status: null, parent: 'box-a-alias/t101', created_ms: 1700000000100 },
    { address: 'box-b/t203', state: 'live', name: 'remote-deploy-b', agent: 'zsh', status: null, parent: 'box-a-alias/t101', created_ms: 1700000000200 },
  ];
  const spaceList = [
    { id: 'sp-local', name: 'demo-app', machine: null, active: true },
    { id: 'box-b/sp-remote', name: 'demo-app', machine: 'box-b', active: false },
  ];
  const allPanes = [
    ...(includeParent ? [{ pane: 'p1', space: 'sp-local', terminal: 't101', cwd: '/work/demo-app' }] : []),
    { pane: 'box-b/p1', space: 'box-b/sp-remote', terminal: 'box-b/t201', cwd: '/work/demo-app' },
    { pane: 'box-b/p2', space: 'box-b/sp-remote', terminal: 'box-b/t202', cwd: '/work/demo-app' },
    { pane: 'box-b/p3', space: 'box-b/sp-remote', terminal: 'box-b/t203', cwd: '/work/demo-app' },
  ];
  const allAgents = includeParent
    ? [{ address: 't101', space: 'sp-local', pane: 'p1', status: 'working', program: { name: 'antigravity', agent: true } }]
    : [];
  return {
    machineList: [{ name: 'box-b', state: 'connected' }],
    spaceList,
    allPanes,
    liveTerminals,
    allAgents,
  };
};

describe('HCL-SESSION-ROLE space role classification and regression', () => {
  it('keeps both machines visible and distinguishes working agent workspace from remote child shells', () => {
    const model = buildHerdrSpacesModel(makeBaseScenario({ includeParent: true }));
    const localGrp = model.groups.find((g) => g.name === null);
    const remoteGrp = model.groups.find((g) => g.name === 'box-b');
    assert.ok(localGrp && remoteGrp);
    assert.equal(localGrp.spaces.length, 1);
    assert.equal(remoteGrp.spaces.length, 1);

    const localSp = localGrp.spaces[0];
    const remoteSp = remoteGrp.spaces[0];
    assert.equal(localSp.role.roleKind, 'agent');
    assert.equal(localSp.status, 'working');
    assert.deepEqual(formatSpaceRoleMeta(localSp.role), { label: '에이전트 1 · 작업 중', tone: 'working', parentHint: '' });
    assert.deepEqual(formatSpaceRoleMeta(localSp.role, { compact: true }), { label: '에이전트 1', tone: 'working', parentHint: '' });

    assert.equal(remoteSp.role.roleKind, 'child-shell');
    assert.equal(remoteSp.role.shellCount, 3);
    assert.equal(remoteSp.role.childShellCount, 3);
    assert.equal(remoteSp.status, null);
    assert.deepEqual(formatSpaceRoleMeta(remoteSp.role), { label: '보조 셸 3', tone: 'subshell', parentHint: '← This computer' });
    assert.deepEqual(formatSpaceRoleMeta(remoteSp.role, { compact: true }), { label: '보조 3', tone: 'subshell', parentHint: '← This computer' });
    assert.match(formatSpaceRoleTooltip(remoteSp), /부모: This computer · demo-app/);
  });

  it('never infers working/done/blocked or child role for independent long-running shells with status=null', () => {
    const model = buildHerdrSpacesModel({
      machineList: [{ name: 'box-c', state: 'connected' }],
      spaceList: [{ id: 'box-c/sp-ops', name: 'ops-shell', machine: 'box-c' }],
      allPanes: [
        { pane: 'box-c/p1', space: 'box-c/sp-ops', terminal: 'box-c/t301', cwd: '/srv/ops' },
        { pane: 'box-c/p2', space: 'box-c/sp-ops', terminal: 'box-c/t302', cwd: '/srv/ops' },
      ],
      liveTerminals: [
        { address: 'box-c/t301', state: 'live', name: 'zsh', agent: 'zsh', status: null, parent: null, created_ms: 1600000000000 },
        { address: 'box-c/t302', state: 'live', name: 'less', agent: 'zsh', status: null, parent: null, created_ms: 1600000000000 },
      ],
      allAgents: [],
    });
    const sp = model.groups.find((g) => g.name === 'box-c').spaces[0];
    assert.equal(sp.role.roleKind, 'shell');
    assert.equal(sp.status, null);
    assert.deepEqual(formatSpaceRoleMeta(sp.role), { label: '셸 2', tone: 'shell', parentHint: '' });
    assert.doesNotMatch(formatSpaceRoleTooltip(sp), /보조/);
  });

  it('handles mixed spaces, same-name independent workspaces, parent loss, and reconnect cleanly', () => {
    const lost = buildHerdrSpacesModel(makeBaseScenario({ includeParent: false }));
    const lostRemote = lost.groups.find((g) => g.name === 'box-b').spaces[0];
    assert.equal(lostRemote.role.roleKind, 'shell');
    assert.equal(lostRemote.status, null);
    assert.deepEqual(formatSpaceRoleMeta(lostRemote.role), { label: '셸 3', tone: 'shell', parentHint: '' });

    const reconnected = buildHerdrSpacesModel(makeBaseScenario({ includeParent: true }));
    const reconRemote = reconnected.groups.find((g) => g.name === 'box-b').spaces[0];
    assert.equal(reconRemote.role.roleKind, 'child-shell');
    assert.equal(formatSpaceRoleMeta(reconRemote.role).parentHint, '← This computer');

    const mixedAndSameName = buildHerdrSpacesModel({
      machineList: [{ name: 'box-b', state: 'connected' }],
      spaceList: [
        { id: 'sp-a', name: 'demo-app', machine: null },
        { id: 'box-b/sp-b', name: 'demo-app', machine: 'box-b' },
      ],
      allPanes: [
        { pane: 'p1', space: 'sp-a', terminal: 't1', cwd: '/work/demo-app' },
        { pane: 'p2', space: 'sp-a', terminal: 't2', cwd: '/work/demo-app' },
        { pane: 'box-b/p1', space: 'box-b/sp-b', terminal: 'box-b/t3', cwd: '/work/demo-app' },
      ],
      liveTerminals: [
        { address: 't1', state: 'live', agent: 'antigravity', status: 'working', parent: null },
        { address: 't2', state: 'live', agent: 'zsh', status: null, parent: null },
        { address: 'box-b/t3', state: 'live', agent: 'codex', status: 'blocked', parent: null },
      ],
      allAgents: [
        { address: 't1', space: 'sp-a', pane: 'p1', status: 'working', program: { name: 'antigravity', agent: true } },
        { address: 'box-b/t3', space: 'box-b/sp-b', pane: 'box-b/p1', status: 'blocked', program: { name: 'codex', agent: true } },
      ],
    });
    const spA = mixedAndSameName.groups.find((g) => g.name === null).spaces[0];
    const spB = mixedAndSameName.groups.find((g) => g.name === 'box-b').spaces[0];
    assert.equal(spA.role.roleKind, 'mixed');
    assert.equal(spA.role.shellCount, 1);
    assert.equal(spA.status, 'working');
    assert.match(formatSpaceRoleTooltip(spA), /에이전트 1 · 작업 중 1 · 셸 1/);
    assert.equal(spB.role.roleKind, 'agent');
    assert.equal(spB.status, 'blocked');
    assert.equal(formatSpaceRoleMeta(spB.role).label, '에이전트 1 · 대기');
  });

  it('preserves unassigned HC discovery, Dori isolation, and role-aware sidebar search', () => {
    const base = makeBaseScenario({ includeParent: true });
    base.liveTerminals.push(
      { address: 't999', state: 'live', name: 'standalone-hc', agent: 'codex', status: 'idle', parent: null, labels: {} },
      { address: 'box-b/t888', state: 'live', name: 'dori-managed', agent: 'omo', status: 'working', parent: null, labels: {} },
    );
    const hiddenAddrs = new Set(['box-b/t888']);
    const model = buildHerdrSpacesModel({ ...base, hiddenAddrs });
    const allIds = model.groups.flatMap((g) => g.spaces.map((s) => s.id));
    assert.equal(allIds.some((id) => id.includes('t999')), true);
    assert.equal(allIds.some((id) => id.includes('t888')), false);

    const searched = buildHerdrSpacesModel({ ...base, hiddenAddrs, query: '보조 셸' });
    const hits = searched.groups.flatMap((g) => g.spaces);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].id, 'box-b/sp-remote');
  });
});
