import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  SPACE_FOLDERS_KEY,
  hydrateSpaceFolders,
  isGenericHomePath,
  isUsableFolderPath,
  rememberSpaceFolder,
  resolveActiveSpaceContext,
  resolveWorkspaceFolder,
} from '../mods/chat-layout/lib/launcher-folders.js';
import { TARGET_KEY } from '../mods/chat-layout/lib/channels.js';

test('isUsableFolderPath accepts real absolute/tilde/windows paths and rejects display basenames', () => {
  assert.equal(isUsableFolderPath('/tmp/project-a'), true);
  assert.equal(isUsableFolderPath('~/workspace/demo'), true);
  assert.equal(isUsableFolderPath('E:\\git\\demo'), true);
  assert.equal(isUsableFolderPath('demo-project'), false);
  assert.equal(isUsableFolderPath(''), false);
});

test('resolveWorkspaceFolder prefers non-home pane cwd over home cwd and ignores short display folder', () => {
  const panes = [
    { space: 'sp1', terminal: 't1', cwd: '/home/dev', focused: false },
    { space: 'sp1', terminal: 't2', cwd: '/home/dev/workspace/app-one', focused: true },
  ];
  const resolved = resolveWorkspaceFolder({
    target: { id: 'sp1', name: 'app-one', folder: 'app-one', machine: null },
    panes,
    terminals: [],
    spaces: [{ id: 'sp1', name: 'app-one', machine: null }],
  });
  assert.equal(resolved, '/home/dev/workspace/app-one');
  assert.equal(isGenericHomePath('/home/dev'), true);
  assert.equal(isGenericHomePath('/home/dev/workspace/app-one'), false);
});

test('rememberSpaceFolder persists and restores per-space, per-name, and per-machine folders', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'hcl-folders-'));
  const mem = new Map();
  const shared = (k) => mem.get(k);
  const setShared = (k, v) => mem.set(k, v);
  const appHome = () => tmp;

  await rememberSpaceFolder(
    { machine: 'remote-a', spaceId: 'sp9', spaceName: 'proj-x', folder: '/srv/work/proj-x' },
    { appHome, fs, shared, setShared, checking: () => false },
  );

  const mem2 = new Map();
  const hydrated = await hydrateSpaceFolders({
    appHome,
    readTextFile: (p) => fs.readFile(p, 'utf8'),
    setShared: (k, v) => mem2.set(k, v),
    checking: () => false,
  });

  assert.equal(
    resolveWorkspaceFolder({ machine: 'remote-a', spaceId: 'sp9', savedFolders: hydrated }),
    '/srv/work/proj-x',
  );
  assert.equal(
    resolveWorkspaceFolder({ machine: 'remote-a', spaceId: 'sp-new', spaceName: 'proj-x', savedFolders: hydrated }),
    '/srv/work/proj-x',
  );
  assert.equal(
    resolveWorkspaceFolder({ machine: 'remote-a', allowMachineFallback: true, savedFolders: hydrated }),
    '/srv/work/proj-x',
  );
  assert.equal(mem2.get(SPACE_FOLDERS_KEY).bySpace['remote-a::id::sp9'], '/srv/work/proj-x');
  await fs.rm(tmp, { recursive: true, force: true });
});

test('resolveActiveSpaceContext extracts active workspace and room cwd from shared target', () => {
  const allSpaces = [
    { id: 'sp1', name: 'first', machine: null, active: false },
    { id: 'sp2', name: 'second', machine: 'box-b', active: true },
  ];
  const allPanes = [
    { space: 'sp2', terminal: 'box-b/t7', cwd: '/work/second', focused: true },
  ];
  const ctxRoom = resolveActiveSpaceContext({
    allSpaces,
    allPanes,
    allTerminals: [],
    shared: (k) => (k === TARGET_KEY ? 'room://sp2|/work/second-sub' : null),
  });
  assert.deepEqual(ctxRoom, {
    machine: 'box-b',
    spaceId: 'sp2',
    spaceName: 'second',
    cwd: '/work/second-sub',
    address: 'room://sp2|/work/second-sub',
  });

  const ctxPane = resolveActiveSpaceContext({
    allSpaces,
    allPanes,
    allTerminals: [],
    shared: (k) => (k === TARGET_KEY ? 'box-b/t7' : null),
  });
  assert.equal(ctxPane.spaceId, 'sp2');
  assert.equal(ctxPane.cwd, '/work/second');
});

test('history_probe.py normalizes paths across trailing slashes, backslashes, and windows drive case', () => {
  const probe = path.resolve('mods/chat-layout/providers/history_probe.py');
  const out = execFileSync('python3', ['-B', '-c', `
import importlib.util, json
spec = importlib.util.spec_from_file_location("hp", ${JSON.stringify(probe)})
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
print(json.dumps({
  "slash": mod.same("/tmp/work/demo/", "/tmp/work/demo"),
  "win": mod.same("E:\\\\git\\\\demo\\\\", "e:/git/demo"),
  "diff": mod.same("/tmp/work/a", "/tmp/work/b"),
}))
`], { encoding: 'utf8' });
  const res = JSON.parse(out);
  assert.deepEqual(res, { slash: true, win: true, diff: false });
});
