import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildPythonCandidates,
  encodeRemotePyBootstrap,
  execPythonProbe,
  isWindowsTarget,
} from '../mods/chat-layout/lib/py-transport.js';
import {
  filterStatuslineQuotas,
  normalizeStatuslinePrefs,
} from '../mods/chat-layout/lib/statusline-prefs.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROV = path.join(ROOT, 'mods', 'chat-layout', 'providers');

test('py-transport compresses 35KB+ AGY probe under Windows 32KB CreateProcessW limit with zero double quotes', () => {
  const fullAgy = [
    fs.readFileSync(path.join(PROV, 'agy_transcript.py'), 'utf8'),
    fs.readFileSync(path.join(PROV, 'agy_swarm.py'), 'utf8'),
    fs.readFileSync(path.join(PROV, 'agy_probe.py'), 'utf8'),
  ].join('\n');
  assert.ok(Buffer.byteLength(fullAgy) > 32767, 'expected raw concatenated AGY probe > 32KB');

  const boot = encodeRemotePyBootstrap(fullAgy);
  assert.ok(boot.length < 32000, `compressed bootstrap must be < 32000 chars, got ${boot.length}`);
  assert.equal(boot.includes('"'), false, 'bootstrap must avoid double quotes for Windows argv safety');
  assert.equal(boot.includes('\\'), false, 'bootstrap must avoid backslashes for Windows argv safety');

  const roundtripSrc = 'import json, sys\nprint(json.dumps({"ok": True, "arg": sys.argv[1], "quote": "\\""}))\n';
  const tinyBoot = encodeRemotePyBootstrap(roundtripSrc);
  const out = execFileSync('python3', ['-B', '-X', 'utf8', '-c', tinyBoot, 'win-test'], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(out.trim()), { ok: true, arg: 'win-test', quote: '"' });

  assert.equal(isWindowsTarget('windows', '/home/dev/.config/herdr-app'), true);
  assert.equal(isWindowsTarget(null, 'C:\\Users\\dev\\.config\\herdr-app'), true);
  assert.equal(isWindowsTarget('darwin-host', '/Users/dev/.config/herdr-app'), false);
  assert.deepEqual(buildPythonCandidates('windows', '').map(([c]) => c), ['python', 'py', 'python3']);
  assert.deepEqual(buildPythonCandidates(null, '/home/dev/.config/herdr-app').map(([c]) => c), ['python3', 'python']);
});

test('execPythonProbe runs scriptPath directly locally and uses compressed bootstrap remotely', async () => {
  const calls = [];
  const fakeExec = async (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    return { code: 0, stdout: '{"ok":true}', stderr: '' };
  };
  await execPythonProbe({
    exec: fakeExec,
    scriptPath: 'C:/Users/dev/.config/herdr-app/mods/chat-layout/providers/agy_probe.py',
    source: 'print("unused")',
    args: ['a', 'b'],
    machine: null,
    appHomePath: 'C:\\Users\\dev\\.config\\herdr-app',
  });
  assert.equal(calls[0].cmd, 'python');
  assert.equal(calls[0].args.includes('-c'), false);
  assert.equal(calls[0].args[3], 'C:/Users/dev/.config/herdr-app/mods/chat-layout/providers/agy_probe.py');

  await execPythonProbe({
    exec: fakeExec,
    scriptPath: '/unused/local.py',
    source: 'print("remote")',
    args: ['x'],
    machine: 'windows',
    appHomePath: '/home/dev/.config/herdr-app',
  });
  assert.equal(calls[1].cmd, 'python');
  assert.equal(calls[1].args[3], '-c');
  assert.equal(calls[1].opts.on, 'windows');
});

test('statusline-prefs filters quotas and toggles matching terminal statusline-prefs.json', () => {
  const quotas = [
    { label: 'G5h', pct: 80, reset: '1h5m' },
    { label: 'G7d', pct: 34, reset: '2d14h' },
    { label: '3P5h', pct: 95, reset: '4h' },
    { label: '3P7d', pct: 97, reset: '6d23h' },
    { label: 'codex 7d', pct: 79, reset: '3d22h' },
    { label: 'claude 7d', pct: 50, reset: '5d' },
  ];
  const weekly = filterStatuslineQuotas(quotas, {
    quota_window: 'weekly',
    show_gemini: true,
    show_3p: true,
    show_codex: true,
    show_claude: false,
    show_reset: true,
    show_ctx: false,
  });
  assert.deepEqual(weekly.map((q) => q.label), ['G7d', '3P7d', 'codex 7d']);
  assert.equal(weekly[0].reset, '2d14h');

  const noReset = filterStatuslineQuotas(quotas, { quota_window: '5h', show_reset: false });
  assert.deepEqual(noReset.map((q) => [q.label, q.reset]), [['G5h', ''], ['3P5h', ''], ['codex 7d', ''], ['claude 7d', '']]);

  const norm = normalizeStatuslinePrefs({ show_ctx: false, show_mem: false });
  assert.equal(norm.show_ctx, false);
  assert.equal(norm.show_mem, false);
  assert.equal(norm.quota_window, 'weekly');
});

test('Python probe timeout is shared by fallbacks, with no retry after expiry', async (t) => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const budgets = [];
  const exec = async (_cmd, _args, opts) => {
    budgets.push(opts.timeout);
    now += 60;
    throw Error('slow launcher');
  };
  const result = await execPythonProbe({ exec, scriptPath: 'probe.py', appHomePath: 'C:/app', timeout: 100 });
  assert.equal(result, null);
  assert.deepEqual(budgets, [100, 40]);
});
