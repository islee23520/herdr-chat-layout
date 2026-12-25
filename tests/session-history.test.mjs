import test from 'node:test';
import assert from 'node:assert/strict';
import { updateHistory, resumeArgs, waitForTerminal } from '../mods/chat-layout/lib/session-history.js';

const id = '12345678-1234-1234-1234-123456789abc';
const binary = 'F:\\tools\\claude.exe';
const tm = { address: 'ta', created_ms: 1, state: 'live', cwd: '/a', argv: [binary, '--resume', id, 'secret'] };
const [row] = updateHistory([], [tm], 2);

test('history persists metadata without commands, prompts or remote sessions', () => {
  assert.equal(row.id, id);
  assert.equal(row.provider, 'claude');
  assert.ok(!JSON.stringify(row).includes('secret'));
  assert.deepEqual(updateHistory([row], [tm], 50), [row]);
  assert.deepEqual(updateHistory([], [{ ...tm, address: 'remote/ta' }, { ...tm, argv: ['sh'] }]), []);
});

test('distinguish a missing terminal from a known exit, even after address reuse', () => {
  const missing = updateHistory([row], [], 3);
  assert.equal(missing[0].state, 'missing');
  const done = updateHistory(missing, [{ ...tm, state: 'finished', reason: 'exit', exit_code: 0, finished_ms: 4 }], 5);
  assert.equal(done[0].reason, 'exit (0)');
  assert.equal(done[0].changed, 4);
  const next = updateHistory(done, [{ ...tm, created_ms: 6, argv: ['codex'] }], 7);
  assert.equal(next.length, 2);
  assert.equal(next[0].id, '');
  assert.deepEqual(next[1], done[0]);
});

test('never parse prompts or forked sessions as resume commands', () => {
  for (const argv of [['claude', 'text', '--resume', id], ['claude', '--resume', id, '--fork-session'], ['codex', 'resume', '--last']])
    assert.equal(updateHistory([], [{ ...tm, argv }])[0].id, '');
});

test('resume uses native executables and preserves folder as one argument', () => {
  const old = { ...row, state: 'missing' };
  const folder = 'F:\\new work & tools';
  assert.deepEqual(resumeArgs(old, folder, [], binary).slice(-5), [folder, '--', binary, '--resume', id]);
  const codex = resumeArgs({ ...old, provider: 'codex' }, '/tmp', [], '/bin/codex');
  assert.deepEqual(codex.slice(-6), ['/bin/codex', 'resume', '--all', id, '-C', '/tmp']);
  assert.equal(updateHistory([], [{ ...tm, argv: codex.slice(-6) }])[0].id, id);
  assert.throws(() => resumeArgs(old, folder, [row], binary));
  assert.throws(() => resumeArgs(row, folder, [], binary));
  assert.throws(() => resumeArgs(old, folder, [], 'claude'));
  assert.throws(() => resumeArgs({ ...old, id: '--help' }, folder, [], binary));
  assert.throws(() => resumeArgs(old, '', [], binary));
});

test('limit stored history to the last 100 entries', () => {
  const list = Array.from({ length: 120 }, (_, i) => ({ ...tm, address: 't' + i, created_ms: i+1 }));
  assert.equal(updateHistory([], list).length, 100);
});

test('wait for Herdr to observe the new HC terminal before attaching it', async () => {
  let ticks = 0;
  const delay = async () => { ticks++; };
  await waitForTerminal('tb', () => ticks < 3 ? [tm] : [{ ...tm, address: 'tb' }], delay);
  assert.equal(ticks, 3);
  await assert.rejects(waitForTerminal('ta', () => [{ ...tm, state: 'finished' }], delay));
  await assert.rejects(waitForTerminal('tb', () => [tm], delay));
});
