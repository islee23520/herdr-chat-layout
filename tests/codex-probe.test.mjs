import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const PROV_DIR = path.resolve(import.meta.dirname, '../mods/chat-layout/providers');
const PROBE = path.join(PROV_DIR, 'codex_probe.py');
const HELPER = path.join(PROV_DIR, 'codex_transcript.py');

const COMMON = path.join(PROV_DIR, 'probe_common.py');
const stripInlined = (s) => s
  .replace(/^sys\.path\.insert\(.*$/gm, '')
  .replace(/^from (?:probe_common|codex_transcript) import (?:\([\s\S]*?\)|[^\n]+)$/gm, '');
const loadInlined = () => `${fs.readFileSync(COMMON, 'utf8')}\n${stripInlined(fs.readFileSync(HELPER, 'utf8'))}\n${stripInlined(fs.readFileSync(PROBE, 'utf8'))}`;

test('codex_probe parses rollout messages, tool calls, images, ctx %, and rate limits', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-probe-test-'));
  try {
    const cwd = path.join(tmp, 'repo');
    const sessDir = path.join(tmp, 'codex', 'sessions', '2026', '12', '23');
    fs.mkdirSync(cwd, { recursive: true });
    fs.mkdirSync(sessDir, { recursive: true });
    const rows = [
      { type: 'session_meta', payload: { session_id: 'sess-1', cwd, model: 'gpt-6.2-sol' } },
      { type: 'turn_context', payload: { model: 'gpt-6.3-astra', effort: 'high', approval_policy: 'on-request', collaboration_mode: { mode: 'plan' } } },
      { type: 'event_msg', payload: { type: 'token_count', info: { model_context_window: 200000, last_token_usage: { total_tokens: 50000 } }, rate_limits: { primary: { window_minutes: 10080, used_percent: 19, resets_at: Date.now() / 1000 + 86400 } } } },
      { type: 'response_item', timestamp: '2026-12-23T06:00:00Z', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '# AGENTS.md instructions\n<INSTRUCTIONS>ignore</INSTRUCTIONS>' }] } },
      { type: 'response_item', timestamp: '2026-12-23T06:00:00Z', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Inspect shot' }, { type: 'input_image', image_url: 'file:///tmp/in.png' }] } },
      { type: 'response_item', timestamp: '2026-12-23T06:00:05Z', payload: { type: 'function_call', name: 'shell', arguments: '{"command":"ls -la"}' } },
      { type: 'response_item', timestamp: '2026-12-23T06:00:06Z', payload: { type: 'function_call', name: 'update_plan', arguments: '{"plan":[{"step":"Check logs","status":"completed"},{"step":"Patch bug","status":"in_progress"}]}' } },
      { type: 'response_item', timestamp: '2026-12-23T06:00:07Z', payload: { type: 'function_call', name: 'spawn_agent', arguments: '{"name":"reviewer","message":"Audit diff"}' } },
      { type: 'response_item', timestamp: '2026-12-23T06:00:10Z', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'All clear' }] } },
      { type: 'response_item', timestamp: '2026-12-23T06:00:11Z', payload: { type: 'function_call', call_id: 'q1', name: 'request_user_input', arguments: JSON.stringify({ questions: [{ question: 'Apply patch?', options: [{ label: 'Yes', description: 'Apply now' }, { label: 'No' }] }] }) } },
    ];
    const fp = path.join(sessDir, 'rollout-001.jsonl');
    fs.writeFileSync(fp, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');

    const out = JSON.parse(execFileSync('python3', ['-B', '-c', loadInlined(), cwd], {
      env: { ...process.env, HOME: tmp, CODEX_HOME: path.join(tmp, 'codex') },
      encoding: 'utf8',
    }));

    assert.equal(out.provider, 'codex');
    assert.equal(out.convId, 'sess-1');
    assert.equal(out.model, 'gpt-6.3-astra');
    assert.equal(out.cycleMode, 'plan · high');
    assert.equal(out.approvalPolicy, 'on-request');
    assert.equal(out.ctxPct, 25);
    assert.equal(out.quotas[0].label, 'codex 7d');
    assert.equal(out.quotas[0].pct, 81);
    assert.equal(out.turns.length, 2);
    assert.equal(out.turns[0].text, 'Inspect shot');
    assert.equal(out.turns[0].media[0].uri, 'file:///tmp/in.png');
    assert.equal(out.turns[1].work[0].name, 'shell');
    assert.match(out.turns[1].text, /All clear/);
    assert.match(out.turns[1].text, /Apply patch\?/);
    assert.equal(out.todoDone, 1);
    assert.equal(out.todoTotal, 2);
    assert.equal(out.recentSubagents[0].name, 'reviewer');
    assert.equal(out.pendingPrompt.kind, 'questions');
    assert.equal(out.pendingPrompt.questions[0].options[0], 'Yes — Apply now');

    fs.appendFileSync(fp, JSON.stringify({ type: 'response_item', payload: { type: 'function_call_output', call_id: 'q1', output: 'Yes' } }) + '\n');
    const cleared = JSON.parse(execFileSync('python3', ['-B', PROBE, cwd], {
      env: { ...process.env, HOME: tmp, CODEX_HOME: path.join(tmp, 'codex') },
      encoding: 'utf8',
    }));
    assert.equal(cleared.pendingPrompt, null);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
