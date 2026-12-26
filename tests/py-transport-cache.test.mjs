import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execPythonProbe } from '../mods/chat-layout/lib/py-transport.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('execPythonProbe stages large remote Windows scripts in bounded chunks to stay under 32KB CreateProcessW limit', async () => {
  const bigSource = `import sys\nDATA = "${'x'.repeat(38000)}"\nprint("ok:" + str(len(DATA)))\n`;
  const calls = [];
  const staged = new Set();
  const mockExec = async (cmd, args, opts) => {
    const line = [cmd, ...args].join(' ');
    assert.ok(line.length < 18000, `command line exceeded safe Windows threshold: ${line.length}`);
    calls.push({ cmd, args, opts });
    const code = args[args.indexOf('-c') + 1] || '';
    if (code.includes('runpy.run_path')) {
      const m = /'([0-9a-f_]+)\.py'/.exec(code);
      const tag = m ? m[1] : '';
      if (!staged.has(tag)) return { code: 79, stdout: '', stderr: '' };
      return { code: 0, stdout: '{"ok":true}\n', stderr: '' };
    }
    if (code.includes('os.replace(')) {
      const m = /'([0-9a-f_]+)\.py'/.exec(code);
      if (m) staged.add(m[1]);
    }
    return { code: 0, stdout: '', stderr: '' };
  };

  const r1 = await execPythonProbe({ exec: mockExec, source: bigSource, args: ['arg1'], machine: 'winbox', timeout: 8000 });
  assert.equal(r1?.code, 0);
  assert.equal(r1?.stdout.trim(), '{"ok":true}');
  const callsAfterFirst = calls.length;
  assert.ok(callsAfterFirst >= 5, `expected miss + chunks + re-run, got ${callsAfterFirst}`);

  const r2 = await execPythonProbe({ exec: mockExec, source: bigSource, args: ['arg2'], machine: 'winbox', timeout: 8000 });
  assert.equal(r2?.code, 0);
  assert.equal(calls.length, callsAfterFirst + 1, 'second call should hit cached remote script in 1 command');
});

test('deploy_fleet.py packs a clean versioned bundle excluding bytecode and generated stubs', () => {
  const out = execFileSync(
    'python3',
    ['-B', '-c', `import io, json, sys, tarfile; sys.path.insert(0, ${JSON.stringify(ROOT)}); import deploy_fleet, pathlib; raw = deploy_fleet.pack_release_bundle(pathlib.Path(${JSON.stringify(ROOT)})); tf = tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz"); names = tf.getnames(); mod = json.loads(tf.extractfile("mods/chat-layout/mod.json").read()); print(json.dumps({"count": len(names), "version": mod.get("version"), "hasPyc": any(n.endswith(".pyc") or "__pycache__" in n for n in names), "hasLayout": "layouts/chat.json" in names, "hasDepth": "mods/chat-layout/ui/feed-artifact-depth.js" in names}))`],
    { encoding: 'utf8' },
  );
  const info = JSON.parse(out.trim());
  const expectedVersion = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
  assert.ok(info.count > 80);
  assert.equal(info.version, expectedVersion);
  assert.equal(info.hasPyc, false);
  assert.equal(info.hasLayout, true);
  assert.equal(info.hasDepth, true);
});
