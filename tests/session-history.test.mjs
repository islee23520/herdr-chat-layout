import test from 'node:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { updateHistory, resumeArgs, waitForTerminal, codexReconnectId, lookupCodexId, uniqueLaunchId, historyJobs } from '../mods/chat-layout/lib/session-history.js';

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

test('match a fresh Codex session by exact HC reconnect ID and folder metadata', async () => {
  const row = { provider: 'codex', address: 'ta', created: 99, state: 'finished', cwd: '/project' };
  const terminal = { state: 'finished', created_ms: 99, exit_code: 0 };
  const screen = { complete: true, text: 'Disconnected. No turn is running.\r\nTo reconnect, run:\r\n  codex resume ' + id + '\r\nToken usage: total=1,302 input=1,300 output=2' };
  const hc = async ([op]) => ({ code: 0, stdout: JSON.stringify(op === 'get' ? terminal : screen) });
  const find = async (_, cwd) => cwd === '/project' ? [{id:'different'}, {id}] : [];
  assert.equal(await lookupCodexId(row, hc, find), id);
  assert.equal(await lookupCodexId({ ...row, cwd: '/other' }, hc, find), '');
  assert.equal(await lookupCodexId({ ...row, created: 20 }, hc, find), '');
  assert.equal(await lookupCodexId({ ...row, state: 'live' }, hc, find), '');
  assert.equal(codexReconnectId('User: codex resume ' + id), '');
  assert.equal(codexReconnectId(screen.text.replace(id, '--last')), '');
  screen.complete = false;
  assert.equal(await lookupCodexId(row, hc, find), '');
});

test('recognize the normal exit summary with or without the session title', () => {
  const text = 'Token usage: total=1,234 input=1,200 output=34\nTo continue this session, run:\n  codex resume ' + id;
  assert.equal(codexReconnectId(text), id);
  assert.equal(codexReconnectId(text + '\nOr run codex resume --all and select Reply OK.'), id);
  assert.equal(codexReconnectId(text + '\ncodex resume ' + id), '');
});

test('preserve known IDs across app disconnect, reconnection and forced termination', () => {
  for (const provider of ['claude', 'codex']) {
    const active = { ...tm, argv: [provider] };
    const [first] = updateHistory([], [active], 5);
    const bound = { ...first, id: uniqueLaunchId(first, [{id}], [first]) };
    const missing = updateHistory([bound], [], 10);
    assert.equal(missing[0].state, 'missing');
    assert.equal(missing[0].id, id);
    const back = updateHistory(missing, [active], 12);
    assert.equal(back[0].id, id);
    assert.throws(() => resumeArgs(back[0], '/a', back, '/bin/' + provider));
    const [killed] = updateHistory(back, [{ ...active, state: 'finished', reason: 'killed', exit_code: 1 }], 15);
    assert.equal(killed.id, id);
    assert.equal(killed.reason, 'killed (1)');
    assert.ok(resumeArgs(killed, '/a', [killed], '/bin/' + provider).includes(id));
  }
});

test('avoid automatic binding for ambiguous launches and conflicting IDs', () => {
  const item = { ...row, id: '', cwd: 'F:/Project' };
  const other = { ...item, key: 'other', cwd: 'f:/project' };
  assert.equal(uniqueLaunchId(item, [], [item]), '');
  assert.equal(uniqueLaunchId(item, [{id}, { id: 'other' }], [item]), '');
  assert.equal(uniqueLaunchId(item, [{id}], [item, other]), '');
  assert.equal(uniqueLaunchId(item, [{id}], [item, { ...other, cwd: '/elsewhere', id }]), '');
  assert.equal(uniqueLaunchId(item, [{id: '--last'}], [item]), '');
  assert.equal(uniqueLaunchId(item, [{id}], [item]), id);
});

const probe = fileURLToPath(new URL('../mods/chat-layout/providers/history_probe.py', import.meta.url));

test('the startup probe excludes stale sessions, noninteractive runs and other folders', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'hc-start-'));
  const cwd = join(tmp, 'folder');
  const created = Date.now();
  const when = new Date(created);
  const dir = join(tmp, 'sessions', when.toISOString().slice(0, 10).replaceAll('-', '/'));
  const add = (n, ms, options = {}) => {
    const sid = id.slice(0, -1) + n;
    const payload = { id: sid, cwd, timestamp: new Date(created + ms).toISOString(), originator: 'codex-tui', ...options };
    writeFileSync(join(dir, 'rollout-' + sid + '.jsonl'), JSON.stringify({ type: 'session_meta', payload }) + '\n');
    return sid;
  };
  const lookup = () => JSON.parse(execFileSync('python3', ['-B', probe, 'started', 'codex', cwd, String(created)], {
    env: { ...process.env, CODEX_HOME: tmp }, encoding: 'utf8',
  }));
  try {
    mkdirSync(dir, { recursive: true });
    add(1, -90000);
    add(2, 30000);
    add(3, 300, { cwd: tmp });
    add(4, 400, { originator: 'exec' });
    add(5, 500, { thread_source: 'subagent' });
    assert.deepEqual(lookup(), []);
    const chosen = add(6, 2000);
    assert.deepEqual(lookup().map(item => item.id), [chosen]);
    add(7, 5000);
    assert.equal(lookup().length, 2);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('history work stays bounded and does not overlap repeated ticks for the same row', async () => {
  const pending = [];
  const cx = { spawn: fn => pending.push(fn) };
  const schedule = historyJobs();
  const noop = async () => {};
  assert.ok(schedule(cx, 'a', noop));
  assert.equal(schedule(cx, 'a', noop), false);
  assert.ok(schedule(cx, 'b', async () => { throw Error('offline'); }));
  assert.equal(schedule(cx, 'c', noop), false);
  assert.equal(pending.length, 2);
  await pending.shift()();
  assert.ok(schedule(cx, 'a', noop));
  await assert.rejects(pending.shift()(), /offline/);
  assert.ok(schedule(cx, 'c', noop));
  await Promise.all(pending.map(fn => fn()));
});
