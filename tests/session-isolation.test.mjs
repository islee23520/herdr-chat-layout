import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const PROV_DIR = path.resolve(import.meta.dirname, '../mods/chat-layout/providers');
const AGY_PROBE = path.join(PROV_DIR, 'agy_probe.py');
const CODEX_PROBE = path.join(PROV_DIR, 'codex_probe.py');
const OMO_PROBE = path.join(PROV_DIR, 'omo_probe.py');

test('brand-new AGY session refuses hijacking another live PID, older-born active session, or blank screen, while honoring explicit resume_id', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-iso-test-'));
  try {
    const home = path.join(tmp, 'home');
    const cwd = path.join(tmp, 'shared-repo');
    const surface = path.join(tmp, 'surface');
    const agyDir = path.join(home, '.gemini', 'antigravity-cli');
    const oldConv = '11111111-2222-4333-8444-555555555555';
    const logs = path.join(agyDir, 'brain', oldConv, '.system_generated', 'logs');
    const sdir = path.join(surface, 'active-other');
    fs.mkdirSync(cwd, { recursive: true });
    fs.mkdirSync(logs, { recursive: true });
    fs.mkdirSync(sdir, { recursive: true });

    const twoHoursAgoIso = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
    fs.writeFileSync(path.join(logs, 'transcript.jsonl'), `${JSON.stringify({
      step_index: 0,
      source: 'USER_EXPLICIT',
      type: 'USER_INPUT',
      created_at: twoHoursAgoIso,
      content: 'Foreign active conversation from 2 hours ago',
    })}\n`);
    fs.writeFileSync(path.join(sdir, 'resume_state.json'), JSON.stringify({ lastParentPid: process.pid }));
    fs.writeFileSync(path.join(sdir, 'active_keyword.json'), JSON.stringify({ convId: oldConv, cwd, ts: Date.now() / 1000 }));
    fs.writeFileSync(path.join(agyDir, 'statusline-last.json'), JSON.stringify({
      conversation_id: oldConv,
      cwd,
      ts: Date.now() / 1000,
    }));

    const env = { ...process.env, HOME: home, USERPROFILE: home, OMO_SURFACE_BASE: surface };

    // 1. Different PID in same cwd right now must NOT hijack live process.pid's conversation
    const hijackedByPid = execFileSync('python3', ['-B', AGY_PROBE, cwd, 't99', String(process.pid + 50000), String(Date.now()), 'shared-repo'], { env, encoding: 'utf8' }).trim();
    assert.equal(hijackedByPid, 'null');

    // 2. Even with fg_pid=0, a brand-new session (created now) must NOT hijack a conversation born 2 hours ago despite fresh mtime
    const hijackedByBirth = execFileSync('python3', ['-B', AGY_PROBE, cwd, 't99', '0', String(Date.now()), 'shared-repo'], { env, encoding: 'utf8' }).trim();
    assert.equal(hijackedByBirth, 'null');

    // 3. Blank welcome screen with created_s=0 and no fg_pid must NOT hijack statusline-last.json
    const hijackedOnBlank = execFileSync('python3', ['-B', AGY_PROBE, cwd, 't99', '0', '0', 'shared-repo', '__BLANK__'], { env, encoding: 'utf8' }).trim();
    assert.equal(hijackedOnBlank, 'null');

    // 4. Explicit --resume <uuid> MUST resolve deterministically even on blank screen and old birth time
    const resumed = JSON.parse(execFileSync('python3', ['-B', AGY_PROBE, cwd, 't99', '0', String(Date.now()), 'shared-repo', '__BLANK__', oldConv], { env, encoding: 'utf8' }));
    assert.equal(resumed.convId, oldConv);
    assert.equal(resumed.convSource, 'resume_arg');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('brand-new Codex and OmO sessions refuse hijacking older-born rollouts or unrelated $HOME projects', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-omo-iso-'));
  try {
    const home = path.join(tmp, 'home');
    const cwd = path.join(tmp, 'repo');
    const sessDir = path.join(tmp, 'codex', 'sessions', '2026', '12', '26');
    const omoDir = path.join(tmp, 'omo', 'sessions', 'proj');
    fs.mkdirSync(home, { recursive: true });
    fs.mkdirSync(cwd, { recursive: true });
    fs.mkdirSync(sessDir, { recursive: true });
    fs.mkdirSync(omoDir, { recursive: true });

    const twoHoursAgoIso = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
    const codexId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    fs.writeFileSync(path.join(sessDir, `rollout-${codexId}.jsonl`), `${JSON.stringify({
      type: 'session_meta',
      timestamp: twoHoursAgoIso,
      payload: { session_id: codexId, cwd, timestamp: twoHoursAgoIso },
    })}\n${JSON.stringify({
      type: 'response_item',
      timestamp: new Date().toISOString(),
      payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Old Codex turn' }] },
    })}\n`);

    const omoId = 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff';
    fs.writeFileSync(path.join(omoDir, `${omoId}.jsonl`), `${JSON.stringify({
      type: 'session',
      id: omoId,
      cwd,
      timestamp: twoHoursAgoIso,
    })}\n${JSON.stringify({
      type: 'message',
      timestamp: new Date().toISOString(),
      message: { role: 'user', content: [{ type: 'text', text: 'Old OmO turn' }] },
    })}\n`);

    const env = { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: path.join(tmp, 'codex'), OMO_CODING_AGENT_DIR: path.join(tmp, 'omo') };

    // Codex brand-new session in same cwd must NOT steal 2h-old active rollout
    assert.equal(execFileSync('python3', ['-B', CODEX_PROBE, cwd, 't1', '0', String(Date.now())], { env, encoding: 'utf8' }).trim(), 'null');
    // Codex in $HOME with no space_hint must NOT grab unrelated project rollout
    assert.equal(execFileSync('python3', ['-B', CODEX_PROBE, home, 't2', '0', '0'], { env, encoding: 'utf8' }).trim(), 'null');
    // Codex explicit resume_id works even on blank screen
    const codexResumed = JSON.parse(execFileSync('python3', ['-B', CODEX_PROBE, cwd, 't3', '0', String(Date.now()), '', '__BLANK__', codexId], { env, encoding: 'utf8' }));
    assert.equal(codexResumed.convId, codexId);

    // OmO brand-new session in same cwd must NOT steal 2h-old active session
    assert.equal(execFileSync('python3', ['-B', OMO_PROBE, cwd, 't4', '0', String(Date.now())], { env, encoding: 'utf8' }).trim(), 'null');
    // OmO explicit resume_id works
    const omoResumed = JSON.parse(execFileSync('python3', ['-B', OMO_PROBE, cwd, 't5', '0', String(Date.now()), '', '__BLANK__', omoId], { env, encoding: 'utf8' }));
    assert.equal(omoResumed.convId, omoId);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
