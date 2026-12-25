import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { SIDEBAR_STATE_KEY } from '../mods/chat-layout/lib/channels.js';
import {
  DEFAULT_SIDEBAR_STATE, archiveCompletedAndSave, archiveCompletedEntries, archiveKeyForItem, archiveKeyForSpace,
  archiveKeyForWorkspace, deriveProjectGroup, hydrateSidebarState, isArchived, normalizeSidebarState,
  persistSidebarState, setSidebarViewMode, setViewModeAndSave, toggleArchiveAndSave, toggleArchiveEntry, unarchiveKey,
} from '../mods/chat-layout/lib/sidebar-archive.js';
import { groupSessionsByMachine, groupSessionsByProject } from '../mods/chat-layout/lib/sidebar-groups.js';

const MOD_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chat-layout');

test('deriveProjectGroup maps worktree layouts to their parent project', () => {
  const cases = [
    ['/home/u/dev/worktrees/app/feat-a', 'app', 'feat-a'],
    ['/home/u/.worktrees/app/feat-b', 'app', 'feat-b'],
    ['/home/u/dev/app/.worktrees/feat-c', 'app', 'feat-c'],
    ['/home/u/dev/app/.claude/worktrees/feat-d/src', 'app', 'feat-d'],
    ['C:\\work\\app-wt-login\\', 'app', 'login'],
    ['/srv/app_wt_pay/lib', 'app', 'pay'],
    ['F:\\_scratch\\ai-lanes-wt\\hcl-sidebar-20261225-182744-4d6ca3\\mods\\chat-layout', 'hcl', 'hcl-sidebar'],
  ];
  for (const [raw, label, branch] of cases) {
    const g = deriveProjectGroup(raw, 'x', null);
    assert.deepEqual([g.label, g.branch, g.isWorktree], [label, branch, true], raw);
  }
});

test('deriveProjectGroup keys normal repos by machine and root', () => {
  const win = deriveProjectGroup('C:\\Work\\App\\', 'x', null);
  assert.deepEqual([win.label, win.isWorktree, win.root], ['App', false, 'c:/Work/App']);
  assert.equal(deriveProjectGroup('c:/work/app', 'x', null).key, win.key);
  assert.notEqual(deriveProjectGroup('/dev/app', 'x', null).key, deriveProjectGroup('/dev/app', 'x', 'node-b').key);
  assert.equal(deriveProjectGroup('/dev/app/.worktrees/a', 'x', null).key, deriveProjectGroup('/dev/app', 'x', null).key);
  assert.equal(deriveProjectGroup('', 'fallback', null).label, 'fallback');
});

test('normalizeSidebarState, toggle and view mode', () => {
  assert.deepEqual(normalizeSidebarState(null), DEFAULT_SIDEBAR_STATE);
  const dirty = normalizeSidebarState({
    viewMode: 'bogus',
    archived: [{ key: 'item:a', kind: 'item', id: 'a' }, { key: 'item:a', kind: 'item', id: 'a' }, { kind: 'nope' }, null],
  });
  assert.equal(dirty.viewMode, 'projects');
  assert.equal(dirty.archived.length, 1);
  const entry = { key: 'space:s1', kind: 'space', id: 's1', label: 'one' };
  const on = toggleArchiveEntry(DEFAULT_SIDEBAR_STATE, entry);
  assert.equal(isArchived(on, 'space:s1'), true);
  assert.equal(isArchived(toggleArchiveEntry(on, entry), 'space:s1'), false);
  assert.equal(isArchived(unarchiveKey(on, 'space:s1'), 'space:s1'), false);
  assert.equal(DEFAULT_SIDEBAR_STATE.archived.length, 0);
  assert.equal(setSidebarViewMode(on, 'machines').viewMode, 'machines');
  assert.equal(setSidebarViewMode(on, 'machines').archived.length, 1);
});

test('archive keys separate kinds and machines', () => {
  assert.equal(archiveKeyForSpace({ id: 's1' }), 'space:s1');
  assert.equal(archiveKeyForSpace({ id: 's1', machine: 'node-b' }), 'space:node-b/s1');
  assert.equal(archiveKeyForWorkspace({ key: 's1::/a', space: { id: 's1' } }), 'workspace:s1::/a');
  assert.equal(archiveKeyForItem({ address: 'node-b/t1' }), 'item:node-b/t1');
  assert.equal(archiveKeyForItem({}), '');
});

test('archiveCompletedEntries archives only idle/done entries', () => {
  const e = (id, status) => ({ key: `item:${id}`, kind: 'item', id, status });
  const next = archiveCompletedEntries(DEFAULT_SIDEBAR_STATE, [e('a', 'idle'), e('b', 'done'), e('c', 'working'), e('d', 'blocked')]);
  assert.deepEqual(next.archived.map((x) => x.id), ['a', 'b']);
  assert.equal('status' in next.archived[0], false);
  assert.equal(archiveCompletedEntries(next, [e('a', 'idle')]).archived.length, 2);
});

const fakeDeps = (initial = null) => {
  const disk = { raw: initial };
  const store = {};
  return {
    disk,
    store,
    appHome: () => '/h/',
    checking: () => false,
    readTextFile: async () => disk.raw,
    writeTextFile: async (_p, text, expected) => {
      if (expected !== disk.raw) throw new Error('stale');
      disk.raw = text;
    },
    shared: (k) => store[k],
    setShared: (k, v) => { store[k] = v; },
  };
};

test('persist honours the compare-and-swap contract of writeTextFile', async () => {
  const deps = fakeDeps();
  await persistSidebarState({ viewMode: 'machines' }, deps);
  assert.equal(JSON.parse(deps.disk.raw).viewMode, 'machines');
  await persistSidebarState({ viewMode: 'projects' }, deps);
  assert.equal(JSON.parse(deps.disk.raw).viewMode, 'projects');
});

test('actions on a cold start merge with the saved file instead of overwriting it', async () => {
  const deps = fakeDeps(JSON.stringify({ viewMode: 'machines', archived: [{ key: 'item:old', kind: 'item', id: 'old' }] }));
  await toggleArchiveAndSave({ key: 'item:new', kind: 'item', id: 'new' }, deps);
  assert.deepEqual(JSON.parse(deps.disk.raw).archived.map((x) => x.id), ['old', 'new']);
  await setViewModeAndSave('projects', deps);
  await archiveCompletedAndSave([{ key: 'item:z', kind: 'item', id: 'z', status: 'done' }], deps);
  assert.equal(deps.store[SIDEBAR_STATE_KEY].archived.length, 3);
  assert.equal(deps.store[SIDEBAR_STATE_KEY].viewMode, 'projects');
});

test('rapid clicks keep every change on disk', async () => {
  const deps = fakeDeps();
  await hydrateSidebarState(deps);
  deps.setShared(SIDEBAR_STATE_KEY, DEFAULT_SIDEBAR_STATE);
  await Promise.all(['a', 'b', 'c'].map((id) => toggleArchiveAndSave({ key: `item:${id}`, kind: 'item', id }, deps)));
  assert.equal(JSON.parse(deps.disk.raw).archived.length, 3);
});

test('hydrate publishes the saved state and tolerates corrupt or missing files', async () => {
  const deps = fakeDeps(JSON.stringify({ viewMode: 'machines' }));
  assert.equal((await hydrateSidebarState(deps)).viewMode, 'machines');
  assert.equal(deps.store[SIDEBAR_STATE_KEY].viewMode, 'machines');
  assert.equal((await hydrateSidebarState(fakeDeps('{oops'))).viewMode, 'projects');
  assert.equal((await hydrateSidebarState(fakeDeps())).viewMode, 'projects');
});

const agent = { name: 'agy', agent: true };
const pane = (id, tab, cwd, status) => ({ pane: `p-${id}`, tab, terminal: id, cwd, program: agent, status });
const live = (id, tab, space, status) => ({ address: id, pane: `p-${id}`, tab, space, program: agent, status });
const fixture = (statuses = {}) => {
  const rows = [
    ['t1', 'tb1', 'sp1', '/dev/app', 'idle'],
    ['t2', 'tb2', 'sp2', '/dev/worktrees/app/feat-x', 'working'],
    ['t3', 'tb3', 'sp3', '/dev/zoo', 'done'],
  ].map(([id, tab, sp, cwd, st]) => [id, tab, sp, cwd, statuses[id] || st]);
  return groupSessionsByMachine({
    machineList: [],
    spaceList: rows.map(([, tab, sp]) => ({ id: sp, name: `name-${sp}`, machine: null, tabs: [{ id: tab, index: 1 }] })),
    allPanes: rows.map(([id, tab, , cwd, st]) => pane(id, tab, cwd, st)),
    allAgents: rows.map(([id, tab, sp, , st]) => live(id, tab, sp, st)),
    liveTerminals: rows.map(([id]) => ({ address: id, state: 'live' })),
  });
};

test('groupSessionsByProject groups worktrees, aggregates status and sorts busy first', () => {
  const { projects, archivedItems } = groupSessionsByProject({ machineGroups: fixture() });
  assert.deepEqual(projects.map((p) => p.label), ['app', 'zoo']);
  const [app, zoo] = projects;
  assert.deepEqual([app.items.length, app.sessionCount, app.workingCount, app.blockedCount, app.aggStatus], [2, 2, 1, 0, 'working']);
  assert.equal(app.folder, '/dev/app');
  assert.equal(zoo.aggStatus, 'done');
  const wt = app.items.find((i) => i.isWorktree);
  assert.deepEqual([wt.branch, wt.folder, wt.canQuickArchive], ['feat-x', '/dev/worktrees/app/feat-x', false]);
  assert.equal(app.items.find((i) => !i.isWorktree).canQuickArchive, true);
  assert.equal(archivedItems.length, 0);
});

test('groupSessionsByProject filters archived items but never hides blocked ones', () => {
  const archivedSet = new Set(['space:sp1', 'space:sp3']);
  const first = groupSessionsByProject({ machineGroups: fixture(), archivedSet });
  assert.deepEqual(first.projects.map((p) => p.label), ['app']);
  assert.deepEqual(first.archivedItems.map((i) => i.id), ['sp1', 'sp3']);
  const blocked = groupSessionsByProject({ machineGroups: fixture({ t3: 'blocked' }), archivedSet });
  assert.deepEqual(blocked.projects.map((p) => p.label), ['zoo', 'app']);
  assert.deepEqual(blocked.archivedItems.map((i) => i.id), ['sp1']);
});

test('groupSessionsByProject searches project, space, branch, folder and agent address', () => {
  const run = (query) => groupSessionsByProject({ machineGroups: fixture(), query })
    .projects.flatMap((p) => p.items.map((i) => i.id));
  assert.deepEqual(run('APP').sort(), ['sp1', 'sp2']);
  assert.deepEqual(run('name-sp3'), ['sp3']);
  assert.deepEqual(run('feat-x'), ['sp2']);
  assert.deepEqual(run('dev/zoo'), ['sp3']);
  assert.deepEqual(run('t2'), ['sp2']);
  assert.deepEqual(run('nothing'), []);
});

test('sidebar UI files use bundled icons and expose search controls', () => {
  const read = (f) => fs.readFileSync(path.join(MOD_DIR, 'ui', f), 'utf8');
  for (const f of ['sidebar.js', 'sidebar-projects.js', 'sidebar-machines.js']) {
    const src = read(f);
    for (const [, name] of src.matchAll(/uiIcon\([^)]*?'([a-z-]+)'/g)) {
      assert.equal(fs.existsSync(path.join(MOD_DIR, 'icons', `${name}.svg`)), true, `${f}: missing icon ${name}`);
    }
    for (const [, name] of src.matchAll(/(?:iconBtn\([^,]+,\s*|archived \? )'([a-z-]+)'/g)) {
      assert.equal(fs.existsSync(path.join(MOD_DIR, 'icons', `${name}.svg`)), true, `${f}: missing icon ${name}`);
    }
    assert.equal(/[⚡✕▸▾●✓]/.test(src), false, `${f}: raw glyph`);
  }
  assert.match(read('sidebar.js'), /export const initSidebarControls/);
  assert.match(read('sidebar-projects.js'), /프로젝트 · 워크트리 · 세션 검색…/);
});
