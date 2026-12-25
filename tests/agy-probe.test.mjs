import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const PROBE = path.resolve(import.meta.dirname, '../mods/chat-layout/providers/agy_probe.py');

test('agy_probe reduces rewind, media[], update_steps, invoke_subagent, truncated content, and artifacts', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-probe-test-'));
  try {
    const home = path.join(tmp, 'home');
    const cwd = path.join(tmp, 'work');
    const surface = path.join(tmp, 'surface');
    const convId = 'conv-1234';
    const agyDir = path.join(home, '.gemini', 'antigravity-cli');
    const brain = path.join(agyDir, 'brain', convId);
    const logs = path.join(brain, '.system_generated', 'logs');
    fs.mkdirSync(logs, { recursive: true });
    fs.mkdirSync(path.join(brain, 'scratch'), { recursive: true });
    fs.mkdirSync(path.join(agyDir, 'cache'), { recursive: true });
    fs.mkdirSync(cwd, { recursive: true });
    fs.mkdirSync(surface, { recursive: true });

    fs.writeFileSync(path.join(agyDir, 'statusline-last.json'), JSON.stringify({
      ts: Date.now() / 1000,
      conversation_id: convId,
      cwd,
      agent_state: 'working',
      cycle_mode: 'accept-edits',
      model: { display_name: 'Orchestrator (Carbon)' },
      context_window: { used_percentage: 42.3 },
      quota: { 'gemini-weekly': { remaining_fraction: 0.72, reset_time: '2099-01-01T00:00:00Z', reset_in_seconds: 3600 } },
    }));
    fs.writeFileSync(path.join(brain, 'plan.md'), '# Plan\n');
    fs.writeFileSync(path.join(brain, 'scratch', 'shot.png'), 'pngdata');

    const transcript = [
      { step_index: 1, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: '2026-12-23T06:00:00Z', content: '<USER_REQUEST>\nFirst prompt\n</USER_REQUEST>\n<ADDITIONAL_METADATA>x</ADDITIONAL_METADATA>', media: [{ mime_type: 'image/png', uri: 'file:///tmp/u.png' }] },
      { step_index: 2, type: 'PLANNER_RESPONSE', model: 'gemini-4-neon', tool_calls: [{ name: 'read_file', args: { Path: '"/work/a.js"' } }] },
      { step_index: 2, type: 'PLANNER_RESPONSE', model: 'gemini-4-neon', tool_calls: [{ name: 'edit_file', args: { Path: '"/work/a.js"' } }, { name: 'update_steps', args: { steps: JSON.stringify([{ title: 'Step A', status: 'done' }, { title: 'Step B', status: 'in_progress' }]) } }, { name: 'invoke_subagent', args: { TypeName: '"explore"', Role: '"Code Explorer"', Model: '"flash"' } }] },
      { step_index: 3, type: 'GENERIC', media: [{ mime_type: 'image/webp', uri: 'file:///tmp/out.webp' }] },
      { step_index: 4, type: 'PLANNER_RESPONSE', model: 'gemini-4-neon', content: 'short...', truncated_fields: ['content'], created_at: '2026-12-23T06:01:00Z' },
    ];
    fs.writeFileSync(path.join(logs, 'transcript.jsonl'), transcript.map((x) => JSON.stringify(x)).join('\n') + '\n');
    fs.writeFileSync(path.join(logs, 'transcript_full.jsonl'), JSON.stringify({ step_index: 4, content: 'Full resolved answer markdown' }) + '\n');

    const out = JSON.parse(execFileSync('python3', [PROBE, cwd, 't9'], {
      env: { ...process.env, HOME: home, USERPROFILE: home, OMO_SURFACE_BASE: surface },
      encoding: 'utf8',
    }));

    assert.equal(out.provider, 'agy');
    assert.equal(out.model, 'Orchestrator (Carbon)');
    assert.equal(out.ctxPct, 42.3);
    assert.equal(out.turns.length, 2);
    assert.equal(out.turns[0].text, 'First prompt');
    assert.equal(out.turns[0].media.length, 1);
    assert.equal(out.turns[1].text, 'Full resolved answer markdown');
    assert.equal(out.turns[1].work.filter((w) => w.name === 'read_file').length, 0);
    assert.equal(out.turns[1].work.filter((w) => w.name === 'edit_file').length, 1);
    assert.equal(out.turns[1].media.length, 1);
    assert.equal(out.todoDone, 1);
    assert.equal(out.todoTotal, 2);
    assert.equal(out.recentSubagents[0].name, 'Code Explorer');
    assert.ok(out.artifacts.some((a) => a.name === 'plan.md' && a.kind === 'markdown'));
    assert.ok(out.artifacts.some((a) => a.name === 'shot.png' && a.kind === 'image'));
    assert.equal(out.quotas[0].label, 'G7d');
    assert.equal(out.quotas[0].pct, 72);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('agy_probe isolates sessions by foreground PID and refuses stale/foreign cwd hijack', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-pid-test-'));
  try {
    const home = path.join(tmp, 'home');
    const cwd = path.join(tmp, 'shared-repo');
    const otherCwd = path.join(tmp, 'new-repo');
    const surface = path.join(tmp, 'surface');
    const agyDir = path.join(home, '.gemini', 'antigravity-cli');
    fs.mkdirSync(cwd, { recursive: true });
    fs.mkdirSync(otherCwd, { recursive: true });
    const mkSess = (slug, convId, pid, text) => {
      const sdir = path.join(surface, slug);
      const logs = path.join(agyDir, 'brain', convId, '.system_generated', 'logs');
      fs.mkdirSync(sdir, { recursive: true });
      fs.mkdirSync(logs, { recursive: true });
      fs.writeFileSync(path.join(sdir, 'resume_state.json'), JSON.stringify({ lastParentPid: pid }));
      fs.writeFileSync(path.join(sdir, 'active_keyword.json'), JSON.stringify({ convId, cwd, ts: Date.now() / 1000 }));
      fs.writeFileSync(path.join(logs, 'transcript.jsonl'), JSON.stringify({ step_index: 1, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: text }) + '\n');
    };
    mkSess('sessA', 'conv-a', 1111, 'Message A');
    mkSess('sessB', 'conv-b', 2222, 'Message B');
    fs.writeFileSync(path.join(agyDir, 'statusline-last.json'), JSON.stringify({ conversation_id: 'conv-a', cwd, ts: Date.now() / 1000 }));

    const env = { ...process.env, HOME: home, USERPROFILE: home, OMO_SURFACE_BASE: surface };
    const outA = JSON.parse(execFileSync('python3', [PROBE, cwd, 't1', '1111', '0'], { env, encoding: 'utf8' }));
    const outB = JSON.parse(execFileSync('python3', [PROBE, cwd, 't2', '2222', '0'], { env, encoding: 'utf8' }));
    assert.equal(outA.convId, 'conv-a');
    assert.equal(outB.convId, 'conv-b');
    assert.equal(outB.turns[0].text, 'Message B');

    const foreign = execFileSync('python3', [PROBE, otherCwd, 't3', '9999', String(Date.now())], { env, encoding: 'utf8' }).trim();
    assert.equal(foreign, 'null');

    const futureMs = String(Date.now() + 600000);
    const stale = execFileSync('python3', [PROBE, cwd, 't4', '8888', futureMs], { env, encoding: 'utf8' }).trim();
    assert.equal(stale, 'null');

    // Regression: subagents sharing the same lastParentPid must NEVER hijack the live root conversation
    mkSess('000-subagent', 'conv-sub-old', 3333, 'Old Subagent Reply');
    mkSess('zzz-root-main', 'conv-main-live', 3333, 'Live Main Session Reply');
    fs.mkdirSync(path.join(agyDir, 'presence'), { recursive: true });
    fs.writeFileSync(path.join(agyDir, 'presence', 'conv-main-live.lock'), '3333');
    const outMain = JSON.parse(execFileSync('python3', [PROBE, cwd, 't5', '3333', '0'], { env, encoding: 'utf8' }));
    assert.equal(outMain.convId, 'conv-main-live');
    assert.equal(outMain.turns[0].text, 'Live Main Session Reply');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('agy_probe splits separate PLANNER_RESPONSE text replies into distinct turns and caps work bursts', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-split-test-'));
  try {
    const home = path.join(tmp, 'home');
    const cwd = path.join(tmp, 'repo');
    const surface = path.join(tmp, 'surface');
    const convId = 'conv-split';
    const agyDir = path.join(home, '.gemini', 'antigravity-cli');
    const logs = path.join(agyDir, 'brain', convId, '.system_generated', 'logs');
    fs.mkdirSync(logs, { recursive: true });
    fs.mkdirSync(cwd, { recursive: true });
    fs.mkdirSync(surface, { recursive: true });
    fs.writeFileSync(path.join(agyDir, 'statusline-last.json'), JSON.stringify({ conversation_id: convId, cwd, ts: Date.now() / 1000 }));
    const recs = [
      { step_index: 1, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'Go' },
      { step_index: 2, type: 'PLANNER_RESPONSE', content: 'First reply', tool_calls: Array.from({ length: 40 }, (_, i) => ({ name: 'read_file', args: { Path: `"/r/${i}.js"` } })) },
      { step_index: 3, type: 'PLANNER_RESPONSE', content: 'Second reply' },
    ];
    fs.writeFileSync(path.join(logs, 'transcript.jsonl'), recs.map((r) => JSON.stringify(r)).join('\n') + '\n');
    const out = JSON.parse(execFileSync('python3', [PROBE, cwd, 't1'], { env: { ...process.env, HOME: home, USERPROFILE: home, OMO_SURFACE_BASE: surface }, encoding: 'utf8' }));
    assert.equal(out.turns.length, 3);
    assert.equal(out.turns[1].text, 'First reply');
    assert.equal(out.turns[1].work.length, 32);
    assert.equal(out.turns[2].text, 'Second reply');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('agy_probe resolves workspace via space_hint when terminal cwd is $HOME without hijacking non-home cwds', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-home-space-'));
  try {
    const home = path.join(tmp, 'home');
    const realProj = path.join(tmp, 'projects', 'demo-app');
    const otherProj = path.join(tmp, 'projects', 'other-app');
    const surface = path.join(tmp, 'surface');
    const convId = 'conv-space-1';
    const agyDir = path.join(home, '.gemini', 'antigravity-cli');
    const logs = path.join(agyDir, 'brain', convId, '.system_generated', 'logs');
    fs.mkdirSync(logs, { recursive: true });
    fs.mkdirSync(realProj, { recursive: true });
    fs.mkdirSync(otherProj, { recursive: true });
    fs.mkdirSync(surface, { recursive: true });
    fs.writeFileSync(path.join(agyDir, 'statusline-last.json'), JSON.stringify({
      ts: Date.now() / 1000,
      conversation_id: convId,
      cwd: realProj,
      model: { display_name: 'Model Z' },
    }));
    fs.writeFileSync(path.join(logs, 'transcript.jsonl'), `${JSON.stringify({ step_index: 1, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'Hello' })}\n`);
    const env = { ...process.env, HOME: home, USERPROFILE: home, OMO_SURFACE_BASE: surface };

    const hit = JSON.parse(execFileSync('python3', ['-B', PROBE, home, 't1', '', '', 'demo-app'], { env, encoding: 'utf8' }));
    assert.equal(hit.convId, convId);
    assert.equal(hit.convSource, 'statusline_space');
    assert.equal(hit.resolvedCwd, realProj);

    const miss = execFileSync('python3', ['-B', PROBE, otherProj, 't2', '', '', 'demo-app'], { env, encoding: 'utf8' }).trim();
    assert.equal(miss, 'null');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('agy_probe falls back to settings.json, agy-usage cache, activeTodoPreview, and inferred git repo when statusLine is disabled', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-nostatusline-'));
  try {
    const home = path.join(tmp, 'home');
    const repo = path.join(tmp, 'workspace', 'sample-repo');
    const surface = path.join(tmp, 'surface');
    const convId = 'conv-nosl-1';
    const agyDir = path.join(home, '.gemini', 'antigravity-cli');
    const logs = path.join(agyDir, 'brain', convId, '.system_generated', 'logs');
    const sdir = path.join(surface, crypto.createHash('sha256').update(convId).digest('hex').slice(0, 24));
    fs.mkdirSync(logs, { recursive: true });
    fs.mkdirSync(path.join(agyDir, 'cache'), { recursive: true });
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    fs.mkdirSync(sdir, { recursive: true });
    fs.writeFileSync(path.join(repo, 'README.md'), '# Sample\n');
    fs.writeFileSync(path.join(agyDir, 'settings.json'), JSON.stringify({
      model: 'Gemini Carbon (High)',
      agentMode: 'accept-edits',
      statusLine: { enabled: false },
    }));
    fs.writeFileSync(path.join(agyDir, 'cache', 'agy-usage.json'), JSON.stringify({
      ts: Date.now() / 1000,
      quota: { 'gemini-5h': { remaining_fraction: 0.91, reset_time: '2099-01-01T00:00:00Z', reset_in_seconds: 1800 } },
    }));
    fs.writeFileSync(path.join(sdir, 'resume_state.json'), JSON.stringify({ lastParentPid: 4242 }));
    fs.writeFileSync(path.join(sdir, 'active_keyword.json'), JSON.stringify({ convId, cwd: home, keywords: ['ulw'], ts: Date.now() / 1000 }));
    fs.writeFileSync(path.join(sdir, 'ultrawork_armed.json'), JSON.stringify({ armed: true }));
    const recs = [
      { step_index: 1, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'Inspect repo' },
      {
        step_index: 2,
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          { name: 'read_file', args: { Path: JSON.stringify(path.join(repo, 'README.md')) } },
          { name: 'update_steps', args: { steps: JSON.stringify([{ title: 'Verify bottom statusbar', status: 'in_progress' }]) } },
        ],
        content: 'Checked file.',
      },
    ];
    fs.writeFileSync(path.join(logs, 'transcript.jsonl'), recs.map((r) => JSON.stringify(r)).join('\n') + '\n');
    const env = { ...process.env, HOME: home, USERPROFILE: home, OMO_SURFACE_BASE: surface };
    const out = JSON.parse(execFileSync('python3', ['-B', PROBE, home, 't9', '4242', '0'], { env, encoding: 'utf8' }));
    assert.equal(out.model, 'Gemini Carbon (High)');
    assert.equal(out.cycleMode, 'accept-edits');
    assert.equal(out.quotas[0].label, 'G5h');
    assert.equal(out.quotas[0].pct, 91);
    assert.equal(out.ulwArmed, true);
    assert.deepEqual(out.keywords, ['ULW']);
    assert.equal(out.activeTodoPreview, 'Verify bottom statusbar');
    assert.equal(out.resolvedCwd, repo);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
