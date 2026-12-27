import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { classifySpaceVisibility, collectDoriManagedAddresses, hasExplicitDoriManagedMetadata } from '../mods/chat-layout/lib/dori-visibility.js';
import { buildSpaceMentionCandidates, filterMentionCandidates, resolveSpaceMentionTag } from '../mods/chat-layout/lib/mentions.js';
import { collectProjectSessions } from '../mods/chat-layout/lib/project-room.js';
import { groupSessionsByMachine } from '../mods/chat-layout/lib/sidebar-groups.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DORI_HC_PY = path.join(ROOT, 'mods', 'chat-layout', 'providers', 'dori_hc.py');

describe('HCL-HIDE-DORI visibility rules', () => {
  it('hides only explicitly managed roles/ownership metadata and their descendants, never plain DORI_FEED_KEY.hc or arbitrary dori.* keys', () => {
    const t0 = 1798100000000;
    const doriInfo = {
      detected: true,
      machine: 'hub-node',
      managedRoles: [
        { role: 'lead', rawId: 't10', ref: 'hc:t10' },
        { role: 'duty', rawId: 't11', ref: 'hc:t11' },
      ],
      rolesMtimeMs: t0,
    };
    const hcData = {
      roles: [
        { role: 'lead', rawId: 't10', ref: 'hc:t10' },
        { role: 'duty', rawId: 't11', ref: 'hc:t11' },
      ],
      rolesMtimeMs: t0,
      lanes: [
        // Normal user session linked/queried in DORI_FEED_KEY.hc -> MUST STAY VISIBLE
        { key: 'user-linked', rawId: 't20', status: 'open' },
        // Explicitly managed internal lane -> HIDDEN
        { key: 'internal-worker', rawId: 't12', status: 'open', managed: true, openedAt: new Date(t0 - 10000).toISOString() },
        // Closed managed lane whose address could be reused -> NOT HIDDEN
        { key: 'old-closed', rawId: 't21', status: 'closed', managed: true },
      ],
    };
    const liveTerminals = [
      { address: 'hub-node/t10', state: 'live', name: 'lead-agent', agent: 'omo', created_ms: t0 - 5000 },
      { address: 'hub-node/t11', state: 'live', name: 'duty-agent', agent: 'omo', created_ms: t0 - 4000 },
      { address: 'hub-node/t10-child', state: 'live', name: 'review-child', parent: 'hub-node/t10', created_ms: t0 - 2000 },
      { address: 'hub-node/t12', state: 'live', name: 'worker-internal', created_ms: t0 - 1000 },
      { address: 'hub-node/t13', state: 'live', name: 'labeled-internal', labels: { 'dori.managed': 'true' } },
      // User sessions that MUST NOT be hidden:
      { address: 'hub-node/t20', state: 'live', name: 'user-linked-proj', agent: 'agy', created_ms: t0 - 3000 },
      { address: 'hub-node/t20-child', state: 'live', name: 'user-linked-sub', parent: 'hub-node/t20', created_ms: t0 - 1000 },
      { address: 'hub-node/t21', state: 'live', name: 'reused-closed-lane', agent: 'agy', created_ms: t0 + 120000 },
      { address: 'hub-node/t22', state: 'live', name: 'arbitrary-label', labels: { 'dori.connected': 'true', 'dori.note': 'linked' } },
      { address: 'hub-node/t23', state: 'live', name: 'same-name-user', agent: 'agy', where: 'demo-app / 1' },
    ];

    assert.equal(hasExplicitDoriManagedMetadata(liveTerminals[4]), true);
    assert.equal(hasExplicitDoriManagedMetadata(liveTerminals[8]), false);

    const hidden = collectDoriManagedAddresses({ doriInfo, hcData, liveTerminals });
    assert.equal(hidden.has('hub-node/t10'), true);
    assert.equal(hidden.has('hub-node/t11'), true);
    assert.equal(hidden.has('hub-node/t10-child'), true);
    assert.equal(hidden.has('hub-node/t12'), true);
    assert.equal(hidden.has('hub-node/t13'), true);

    assert.equal(hidden.has('hub-node/t20'), false, 'user session in DORI_FEED_KEY.hc must stay visible');
    assert.equal(hidden.has('hub-node/t20-child'), false, 'child of user session must stay visible');
    assert.equal(hidden.has('hub-node/t21'), false, 'closed lane address must stay visible');
    assert.equal(hidden.has('hub-node/t22'), false, 'arbitrary dori.* label alone must NOT hide');
    assert.equal(hidden.has('hub-node/t23'), false, 'normal user session must stay visible');
  });

  it('keeps address-reused normal user sessions visible when created after roles.json or with different createdMs', () => {
    const t0 = 1798100000000;
    const doriInfo = {
      detected: true,
      machine: 'hub-node',
      managedRoles: [
        { role: 'lead', rawId: 't10', ref: 'hc:t10', createdMs: t0 - 50000 },
        { role: 'duty', rawId: 't11', ref: 'hc:t11' },
      ],
      rolesMtimeMs: t0,
    };
    const liveTerminals = [
      // t10 reused with different createdMs
      { address: 'hub-node/t10', state: 'live', name: 'user-new-session', agent: 'agy', created_ms: t0 + 1000 },
      // t11 reused strictly after rolesMtimeMs + grace
      { address: 'hub-node/t11', state: 'live', name: 'user-later-session', agent: 'codex', created_ms: t0 + 180000 },
    ];
    const hidden = collectDoriManagedAddresses({ doriInfo, liveTerminals });
    assert.equal(hidden.has('hub-node/t10'), false);
    assert.equal(hidden.has('hub-node/t11'), false);
  });

  it('applies identical visibility across sidebar, orphanAgents, # mentions/search/tag resolution, and rooms while preserving mixed & user-empty spaces', () => {
    const t0 = 1798100000000;
    const doriInfo = {
      detected: true,
      machine: 'hub-node',
      managedRoles: [
        { role: 'lead', rawId: 't1', ref: 'hc:t1' },
        { role: 'duty', rawId: 't2', ref: 'hc:t2' },
        { role: 'loop', rawId: 't3', ref: 'hc:t3' },
        { role: 'orphan-lead', rawId: 't9', ref: 'hc:t9' },
      ],
      rolesMtimeMs: t0,
    };
    const managedOnlySpace = {
      id: 'hub-node/sp-managed', name: 'workspace', folder: '/srv/ws', machine: 'hub-node',
      tabs: [{ id: 'tb-1', index: 1, active: true }, { id: 'tb-2', index: 2, active: false }],
    };
    const mixedSpace = {
      id: 'hub-node/sp-mixed', name: 'shared-app', folder: '/srv/shared-app', machine: 'hub-node',
      tabs: [{ id: 'tb-m1', index: 1, active: true }, { id: 'tb-m2', index: 2, active: false }],
    };
    const userEmptySpace = {
      id: 'hub-node/sp-empty', name: 'scratch-pad', folder: '/srv/scratch', machine: 'hub-node',
      tabs: [],
    };
    const spaceList = [managedOnlySpace, mixedSpace, userEmptySpace];
    const allPanes = [
      { pane: 'p-1', tab: 'tb-1', terminal: 'hub-node/t1', cwd: '/srv/ws', status: 'idle' },
      { pane: 'p-2', tab: 'tb-2', terminal: 'hub-node/t2', cwd: '/srv/ws', status: 'idle' },
      { pane: 'p-m1', tab: 'tb-m1', terminal: 'hub-node/t3', cwd: '/srv/shared-app', status: 'blocked' },
      { pane: 'p-m2', tab: 'tb-m2', terminal: 'hub-node/t-user', cwd: '/srv/shared-app', status: 'working' },
    ];
    const allAgents = [
      { address: 'hub-node/t1', pane: 'p-1', space: managedOnlySpace.id, tab: 'tb-1', tab_index: 1, status: 'idle', program: { name: 'omo', agent: true } },
      { address: 'hub-node/t2', pane: 'p-2', space: managedOnlySpace.id, tab: 'tb-2', tab_index: 2, status: 'idle', program: { name: 'omo', agent: true } },
      { address: 'hub-node/t3', pane: 'p-m1', space: mixedSpace.id, tab: 'tb-m1', tab_index: 1, status: 'blocked', program: { name: 'omo', agent: true } },
      { address: 'hub-node/t-user', pane: 'p-m2', space: mixedSpace.id, tab: 'tb-m2', tab_index: 2, status: 'working', program: { name: 'agy', agent: true } },
      // Orphan Dori-managed lead (tabs hidden in layout) vs normal orphan user agent
      { address: 'hub-node/t9', pane: null, space: null, tab: null, status: 'idle', program: { name: 'omo', agent: true } },
      { address: 'hub-node/t-user-orphan', pane: null, space: null, tab: null, status: 'done', program: { name: 'codex', agent: true } },
    ];
    const liveTerminals = [
      { address: 'hub-node/t1', state: 'live', cwd: '/srv/ws', created_ms: t0 - 2000 },
      { address: 'hub-node/t2', state: 'live', cwd: '/srv/ws', created_ms: t0 - 2000 },
      { address: 'hub-node/t3', state: 'live', cwd: '/srv/shared-app', created_ms: t0 - 2000 },
      { address: 'hub-node/t-user', state: 'live', cwd: '/srv/shared-app', created_ms: t0 - 1000 },
      { address: 'hub-node/t9', state: 'live', cwd: '/srv/ws', created_ms: t0 - 2000 },
      { address: 'hub-node/t9-child', state: 'live', parent: 'hub-node/t9', cwd: '/srv/ws', created_ms: t0 - 1500 },
      { address: 'hub-node/t-user-orphan', state: 'live', cwd: '/srv/other', created_ms: t0 - 1000 },
    ];

    const groups = groupSessionsByMachine({
      machineList: [{ name: 'hub-node', ready: true, status: 'ready' }],
      spaceList, allPanes, allAgents, liveTerminals, doriInfo,
    });
    const hub = groups.find((g) => g.name === 'hub-node');
    assert.ok(hub);
    // Managed-only space excluded; mixed space kept with ONLY user item; empty user space preserved in shellSpaces
    assert.deepEqual(hub.spaces.map((x) => x.space.id), [mixedSpace.id]);
    assert.deepEqual(hub.spaces[0].tabItems.map((x) => x.address), ['hub-node/t-user']);
    assert.equal(hub.spaces[0].summary.blockedCount, 0, 'managed blocked item must not contaminate mixed space summary');
    assert.equal(hub.spaces[0].summary.aggStatus, 'working');
    assert.deepEqual(hub.shellSpaces.map((x) => x.space.id), [userEmptySpace.id]);
    // Orphan Dori-managed agent hidden; normal orphan user agent preserved
    assert.deepEqual(hub.orphanAgents.map((o) => o.info.address), ['hub-node/t-user-orphan']);

    // # Mentions autocomplete, search, and direct tag resolution match sidebar visibility identically
    const mentionCands = buildSpaceMentionCandidates({ spaceList, allPanes, allAgents, liveTerminals, doriInfo });
    assert.deepEqual(mentionCands.map((c) => c.tag), ['#hub-node/scratch-pad', '#hub-node/shared-app']);
    assert.equal(mentionCands.find((c) => c.name === 'shared-app')?.primaryAddr, 'hub-node/t-user');
    assert.equal(mentionCands.find((c) => c.name === 'shared-app')?.status, 'working');
    assert.equal(filterMentionCandidates(mentionCands, 'workspace').length, 0);
    assert.equal(resolveSpaceMentionTag('#hub-node/workspace', { spaceList, allPanes, allAgents, liveTerminals, doriInfo }), null);
    assert.equal(resolveSpaceMentionTag('#hub-node/shared-app', { spaceList, allPanes, allAgents, liveTerminals, doriInfo })?.primaryAddr, 'hub-node/t-user');
    assert.equal(resolveSpaceMentionTag('#hub-node/scratch-pad', { spaceList, allPanes, allAgents, liveTerminals, doriInfo })?.name, 'scratch-pad');

    // Project room sessions also exclude hidden Dori-managed members
    const roomSess = collectProjectSessions({ space: mixedSpace, allSpaces: spaceList, allPanes, allAgents, liveTerminals, doriInfo });
    assert.deepEqual(roomSess.map((s) => s.address), ['hub-node/t-user']);

    assert.equal(classifySpaceVisibility({ tabItems: [], subItems: [], hiddenAddrs: new Set(['x']) }).hidden, false);
  });

  it('propagates hidden Dori ownership across hex machine-ID parent references without colliding across distinct known machines', () => {
    const t0 = 1798100000000;
    const doriInfo = {
      detected: true,
      machine: 'hub-node',
      managedRoles: [{ role: 'lead', rawId: 't9p', ref: 'hc:t9p' }],
      rolesMtimeMs: t0,
    };
    const liveTerminals = [
      { address: 'hub-node/t9p', state: 'live', name: 'lead', agent: 'omo', created_ms: t0 - 2000 },
      { address: 't1gg', state: 'live', name: 'maintainer', parent: '2bd8912b3765d52159296713641ab30c/t9p', agent: 'antigravity', created_ms: t0 - 1000 },
      { address: 'worker-b/t9p', state: 'live', name: 'unrelated-worker', agent: 'agy', created_ms: t0 - 1000 },
      { address: 'worker-b/t99', state: 'live', name: 'worker-child', parent: 'worker-b/t9p', agent: 'agy', created_ms: t0 - 500 },
    ];
    const hidden = collectDoriManagedAddresses({
      doriInfo,
      liveTerminals,
      machineList: [
        { id: '2bd8912b3765d52159296713641ab30c', name: 'hub-node' },
        { id: '99999999999999999999999999999999', name: 'worker-b' },
      ],
    });
    assert.equal(hidden.has('hub-node/t9p'), true);
    assert.equal(hidden.has('t1gg'), true);
    assert.equal(hidden.has('worker-b/t9p'), false);
    assert.equal(hidden.has('worker-b/t99'), false);
  });

  it('dori_hc.py exposes rolesMtimeMs and explicit lane ownership fields cleanly', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'herdr-dorihc-'));
    try {
      const lanesDir = path.join(tmp, 'state', 'lanes');
      fs.mkdirSync(lanesDir, { recursive: true });
      fs.writeFileSync(path.join(tmp, 'roles.json'), JSON.stringify({ lead: 'hc:t9p', duty: { ref: 'hc:t10h', createdMs: 1798100000000 } }));
      fs.writeFileSync(path.join(lanesDir, 'internal-job.json'), JSON.stringify({ key: 'internal-job', status: 'open', managed: true, ownership: 'dori-managed', sessionRef: { runtime: 'hc', id: 't50' } }));
      const out = JSON.parse(execFileSync('python3', ['-B', '-c', `import json,sys; sys.path.insert(0, sys.argv[1]); import dori_hc; print(json.dumps(dori_hc.load_dori_hc_state(sys.argv[2])))`, path.dirname(DORI_HC_PY), tmp], { encoding: 'utf8' }));
      assert.ok(out.rolesMtimeMs > 0);
      assert.equal(out.roles.length, 2);
      assert.equal(out.roles.find((r) => r.role === 'duty')?.createdMs, 1798100000000);
      assert.equal(out.lanes[0].managed, true);
      assert.equal(out.lanes[0].ownership, 'dori-managed');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
