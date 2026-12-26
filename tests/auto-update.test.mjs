import assert from 'node:assert/strict';
import test from 'node:test';
import {
  UPDATE_STATE_KEY,
  applyDesktopUpdate,
  checkDesktopUpdate,
  isNewerSemver,
  parseLatestTagFromLsRemote,
} from '../mods/chat-layout/lib/auto-update.js';

test('semver comparison and git ls-remote tag parsing detect newer releases cleanly', () => {
  assert.equal(isNewerSemver('0.1.11', '0.1.10'), true);
  assert.equal(isNewerSemver('v0.2.0', '0.1.99'), true);
  assert.equal(isNewerSemver('0.1.10', '0.1.10'), false);
  assert.equal(isNewerSemver('0.1.9', '0.1.10'), false);
  const out = [
    'aaa\trefs/tags/v0.1.8',
    'bbb\trefs/tags/v0.1.11',
    'ccc\trefs/tags/v0.1.11^{}',
    'ddd\trefs/tags/v0.1.9',
  ].join('\n');
  assert.equal(parseLatestTagFromLsRemote(out), '0.1.11');
});

test('checkDesktopUpdate detects newer version from relay health and auto-applies cleanly', async () => {
  const store = new Map();
  const runs = [];
  const execCalls = [];
  const deps = {
    appHome: () => '/tmp/fake-herdr',
    readTextFile: async (p) => {
      if (p.endsWith('mod.json')) return JSON.stringify({ version: '0.1.10' });
      if (p.endsWith('chat-layout-update.json')) return JSON.stringify({ relayUrl: 'https://relay.example', autoApply: true });
      throw new Error('ENOENT');
    },
    exec: async (bin, args) => {
      execCalls.push([bin, args]);
      if (bin === 'curl') return { code: 0, stdout: JSON.stringify({ ok: true, desktopVersion: '0.1.11' }) };
      return { code: 0, stdout: 'ok' };
    },
    shared: (k) => store.get(k),
    setShared: (k, v) => store.set(k, v),
    run: (cmd, args) => runs.push([cmd, args]),
    notify: () => {},
  };

  const res = await checkDesktopUpdate(deps);
  assert.equal(res.available, true);
  assert.equal(res.latestVersion, '0.1.11');
  assert.equal(store.get(UPDATE_STATE_KEY)?.updated, true);
  assert.equal(store.get(UPDATE_STATE_KEY)?.currentVersion, '0.1.11');
  assert.deepEqual(runs[0], ['layout.switch', { name: 'chat' }]);
  assert.ok(execCalls.some(([b]) => b === 'bash'));

  // Manual apply via repoDir uses git pull + python3 install.py
  const repoCalls = [];
  const r2 = await applyDesktopUpdate({
    ...deps,
    exec: async (b, a) => { repoCalls.push([b, a]); return { code: 0, stdout: '{}' }; },
    state: { currentVersion: '0.1.10', latestVersion: '0.1.12', repoDir: '/tmp/hcl-repo', available: true },
  });
  assert.equal(r2.ok, true);
  assert.equal(repoCalls[0][0], 'git');
  assert.equal(repoCalls[1][0], 'python3');
});
