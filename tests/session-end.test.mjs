import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../windows-preview/Measure-SessionEnd.ps1', import.meta.url));

test('SessionEnd forwards raw input, streams and status without logging payload', {
  skip: process.platform !== 'win32',
}, () => {
  const dir = mkdtempSync(join(tmpdir(), 'hook test '));
  try {
    const hook = join(dir, 'sample hook.cjs');
    writeFileSync(hook, `process.stdout.write(require('node:fs').readFileSync(0));
      process.stderr.write(process.argv[2]); process.exitCode = 7;`);
    const session_id = '12345678-1111-2222-3333-444444444444';
    const input = JSON.stringify({session_id, private: '비공개'});
    for (const dest of [dir, hook]) {
      const result = spawnSync('pwsh', ['-NoProfile', '-File', script, '-Node', process.execPath,
        '-Hook', hook, '-LogDirectory', dest], { input, encoding: 'utf8', timeout: 15000 });
      assert.equal(result.status, 7, result.stderr);
      assert.equal(result.stdout, input);
      assert.match(result.stderr, /SessionEnd/);
    }
    const log = readFileSync(join(dir, readdirSync(dir).find(f => f.endsWith('.jsonl'))), 'utf8');
    assert.doesNotMatch(log, /private|비공개/);
    const [start, finish] = log.trim().split(/\r?\n/).map(line => JSON.parse(line));
    assert.equal(start.phase, 'start');
    assert.equal(finish.phase, 'finish');
    assert.equal(finish.session_id, session_id);
    assert.equal(finish.exit_code, 7);
    assert.ok(finish.elapsed_ms >= start.elapsed_ms);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
