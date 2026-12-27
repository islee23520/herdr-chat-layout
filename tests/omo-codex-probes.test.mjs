import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parseCodexScreenFooter, parseOmoScreenFooter } from '../mods/chat-layout/providers/provider-screens.js';

const PROV_DIR = path.resolve('mods/chat-layout/providers');
const runPy = (script, args, env = {}) =>
  execFileSync('python3', ['-B', script, ...args], {
    encoding: 'utf8',
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', ...env },
  }).trim();

const bundleProbe = (provider) => {
  const mod = `${provider}_transcript`;
  const common = fs.readFileSync(path.join(PROV_DIR, 'probe_common.py'), 'utf8');
  const helper = fs.readFileSync(path.join(PROV_DIR, `${mod}.py`), 'utf8');
  const main = fs.readFileSync(path.join(PROV_DIR, `${provider}_probe.py`), 'utf8');
  const strip = (s) => s
    .replace(/^sys\.path\.insert\(.*$/gm, '')
    .replace(new RegExp(`^from (?:probe_common|${mod}) import (?:\\([\\s\\S]*?\\)|[^\\n]+)$`, 'gm'), '');
  return `${common}\n${strip(helper)}\n${strip(main)}`;
};

test('omo_probe finds resumed session (born older than terminal createdMs) and preserves header metadata on >2.6MB logs', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hcl-omo-test-'));
  const repo = path.join(tmp, 'sample-repo');
  const sessDir = path.join(tmp, '.omo', 'agent', 'sessions', '--sample-repo--');
  fs.mkdirSync(repo, { recursive: true });
  fs.mkdirSync(sessDir, { recursive: true });

  const nowMs = Date.now();
  const bornIso = new Date(nowMs - 20 * 60 * 1000).toISOString();
  const createdMs = nowMs - 2 * 60 * 1000;
  const sessFile = path.join(sessDir, '2026-12-27T05-33-04-971Z_01a2b5fc-fa4b-7c41-8ad8-71f040c647a0.jsonl');

  const lines = [
    JSON.stringify({ type: 'session', id: '01a2b5fc-fa4b-7c41-8ad8-71f040c647a0', timestamp: bornIso, cwd: repo, title: 'Sample OmO Task' }),
    JSON.stringify({ type: 'model_change', modelId: 'gpt-6.3-astra' }),
    JSON.stringify({ type: 'thinking_level_change', thinkingLevel: 'high' }),
    JSON.stringify({ type: 'message', timestamp: bornIso, message: { role: 'user', content: [{ type: 'text', text: '초기 요청 메시지' }] } }),
  ];
  const padChunk = 'x'.repeat(8192);
  for (let i = 0; i < 360; i += 1) {
    lines.push(JSON.stringify({ type: 'custom', customType: 'padding', data: { chunk: padChunk } }));
  }
  lines.push(
    JSON.stringify({ type: 'message', timestamp: new Date(nowMs - 30000).toISOString(), message: { role: 'user', content: [{ type: 'text', text: '[Answer to question call_abc|fc_def]: A안으로 진행해줘' }] } }),
    JSON.stringify({
      type: 'message',
      timestamp: new Date(nowMs - 10000).toISOString(),
      message: {
        role: 'assistant',
        model: 'gpt-6.3-astra',
        thinkingLevel: 'high',
        usage: { totalTokens: 327000 },
        content: [{ type: 'text', text: '오모 응답 본문이 정상적으로 파싱되었습니다.' }],
      },
    }),
    JSON.stringify({ type: 'custom', customType: 'session-lifecycle', data: { state: 'running', runActive: true, sessionId: '01a2b5fc-fa4b-7c41-8ad8-71f040c647a0', waitingOn: { human: [] } } }),
  );
  fs.writeFileSync(sessFile, `${lines.join('\n')}\n`, 'utf8');
  assert.ok(fs.statSync(sessFile).size > 2_700_000, 'fixture should exceed 2.6MB tail window');

  const out = runPy(
    path.join(PROV_DIR, 'omo_probe.py'),
    [repo, 't1', '', String(createdMs), 'sample-repo', '오모 응답 본문이 정상적으로 파싱되었습니다', '', ''],
    { HOME: tmp, OMO_CODING_AGENT_DIR: path.join(tmp, '.omo', 'agent') },
  );
  const parsed = JSON.parse(out);
  assert.equal(parsed.provider, 'omo');
  assert.equal(parsed.convId, '01a2b5fc-fa4b-7c41-8ad8-71f040c647a0');
  assert.equal(parsed.convTitle, 'Sample OmO Task');
  assert.equal(parsed.model, 'gpt-6.3-astra');
  assert.equal(parsed.cycleMode, 'high');
  assert.equal(parsed.agentState, 'WORKING');
  assert.equal(parsed.ctxPct, 54.5);
  assert.equal(parsed.turns.length, 2);
  assert.equal(parsed.turns[0].text, '[답변] A안으로 진행해줘');
  assert.match(parsed.turns[1].text, /오모 응답 본문이 정상적으로 파싱되었습니다/);

  // Also test remote inline bundle execution (same mechanism used over hc exec)
  const bundled = bundleProbe('omo');
  const bundledOut = execFileSync('python3', ['-B', '-c', bundled, repo, 't1', '', String(createdMs), 'sample-repo', '오모 응답 본문이 정상적으로 파싱되었습니다', '', ''], {
    encoding: 'utf8',
    env: { ...process.env, HOME: tmp, OMO_CODING_AGENT_DIR: path.join(tmp, '.omo', 'agent') },
  }).trim();
  const bundledParsed = JSON.parse(bundledOut);
  assert.equal(bundledParsed.convId, '01a2b5fc-fa4b-7c41-8ad8-71f040c647a0');
  assert.equal(bundledParsed.turns.length, 2);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('omo_probe supports custom --session-dir and non-UUID --session-id', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hcl-omo-dir-'));
  const customDir = path.join(tmp, 'custom-sessions');
  const repo = path.join(tmp, 'workspace');
  fs.mkdirSync(customDir, { recursive: true });
  fs.mkdirSync(repo, { recursive: true });
  const fp = path.join(customDir, '2026-12-24T08-05-29-584Z_lead-worker.jsonl');
  fs.writeFileSync(fp, [
    JSON.stringify({ type: 'session', id: 'lead-worker', timestamp: '2026-12-24T08:05:29.584Z', cwd: repo }),
    JSON.stringify({ type: 'message', message: { role: 'user', content: [{ type: 'text', text: 'custom dir ping' }] } }),
    JSON.stringify({ type: 'message', message: { role: 'assistant', model: 'gpt-6.2-sol', content: [{ type: 'text', text: 'custom dir pong' }] } }),
  ].join('\n') + '\n', 'utf8');

  const out = runPy(
    path.join(PROV_DIR, 'omo_probe.py'),
    [repo, 't2', '', String(Date.now()), 'workspace', '__BLANK__', 'lead-worker', '', customDir],
    { HOME: tmp, OMO_CODING_AGENT_DIR: path.join(tmp, '.omo', 'agent') },
  );
  const parsed = JSON.parse(out);
  assert.equal(parsed.convId, 'lead-worker');
  assert.equal(parsed.turns.length, 2);
  assert.equal(parsed.turns[1].text, 'custom dir pong');
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('codex_probe finds resumed rollout, disambiguates multi-session via screen_hint, and blocks stale blank bleed', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hcl-codex-test-'));
  const repo = path.join(tmp, 'demo-project');
  const sessDir = path.join(tmp, '.codex', 'sessions', '2026', '12', '27');
  fs.mkdirSync(repo, { recursive: true });
  fs.mkdirSync(sessDir, { recursive: true });

  const nowMs = Date.now();
  const createdMs = nowMs - 60_000;
  const oldBornIso = new Date(nowMs - 3 * 3600 * 1000).toISOString();

  const fpA = path.join(sessDir, 'rollout-2026-12-27T01-00-00-11111111-2222-3333-4444-555555555555.jsonl');
  const fpB = path.join(sessDir, 'rollout-2026-12-27T02-00-00-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jsonl');

  const freshBornIso = new Date(nowMs - 15_000).toISOString();
  const makeRollout = (id, model, userMsg, agentMsg, stateEvt, born = oldBornIso) => [
    JSON.stringify({ type: 'session_meta', timestamp: born, payload: { id, timestamp: born, cwd: repo } }),
    JSON.stringify({ type: 'turn_context', payload: { model, effort: 'xhigh', approval_policy: 'never', cwd: repo } }),
    JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info: { model_context_window: 272000, last_token_usage: { total_tokens: 68000 } } } }),
    JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: userMsg }] } }),
    JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: agentMsg }] } }),
    JSON.stringify({ type: 'event_msg', payload: { type: stateEvt } }),
  ].join('\n') + '\n';

  fs.writeFileSync(fpA, makeRollout('11111111-2222-3333-4444-555555555555', 'gpt-6.3-astra', '첫 번째 코덱스 질문', '첫 번째 코덱스 답변 alpha-unique-token', 'task_complete', oldBornIso), 'utf8');
  fs.writeFileSync(fpB, makeRollout('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', 'gpt-6.2-sol', '두 번째 코덱스 질문', '두 번째 코덱스 답변 beta-unique-token', 'task_started', freshBornIso), 'utf8');

  // 1) Freshly born rollout in this terminal matches even with __BLANK__ chrome-only screen
  const outActive = JSON.parse(runPy(
    path.join(PROV_DIR, 'codex_probe.py'),
    [repo, 't3', '', String(createdMs), 'demo-project', '__BLANK__', '', ''],
    { HOME: tmp, CODEX_HOME: path.join(tmp, '.codex') },
  ));
  assert.equal(outActive.provider, 'codex');
  assert.equal(outActive.convId, 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
  assert.equal(outActive.model, 'gpt-6.2-sol');
  assert.equal(outActive.agentState, 'WORKING');
  assert.equal(outActive.ctxPct, 25);
  assert.equal(outActive.turns.length, 2);

  // 2) Resumed older-born rollout disambiguates via screen_hint even when a newer rollout exists in same cwd
  const outHint = JSON.parse(runPy(
    path.join(PROV_DIR, 'codex_probe.py'),
    [repo, 't3', '', String(createdMs), 'demo-project', 'alpha-unique-token', '', ''],
    { HOME: tmp, CODEX_HOME: path.join(tmp, '.codex') },
  ));
  assert.equal(outHint.convId, '11111111-2222-3333-4444-555555555555');
  assert.equal(outHint.agentState, 'READY');
  assert.match(outHint.turns[1].text, /alpha-unique-token/);

  // 3) Stale rollouts (mtime older than terminal createdMs) do NOT bleed into a fresh blank terminal
  const oldSec = (nowMs - 600_000) / 1000;
  fs.utimesSync(fpA, oldSec, oldSec);
  fs.utimesSync(fpB, oldSec, oldSec);
  const outBlank = runPy(
    path.join(PROV_DIR, 'codex_probe.py'),
    [repo, 't4', '', String(createdMs), 'demo-project', '__BLANK__', '', ''],
    { HOME: tmp, CODEX_HOME: path.join(tmp, '.codex') },
  );
  assert.equal(outBlank, 'null');

  // 4) Stale resumed-idle rollout DOES match when screen_hint shows its conversation lines
  const outResumedIdle = JSON.parse(runPy(
    path.join(PROV_DIR, 'codex_probe.py'),
    [repo, 't4', '', String(createdMs), 'demo-project', 'alpha-unique-token', '', ''],
    { HOME: tmp, CODEX_HOME: path.join(tmp, '.codex') },
  ));
  assert.equal(outResumedIdle.convId, '11111111-2222-3333-4444-555555555555');

  // 5) Remote inline bundle execution
  const bundled = bundleProbe('codex');
  const bundledOut = JSON.parse(execFileSync('python3', ['-B', '-c', bundled, repo, 't4', '', String(createdMs), 'demo-project', 'beta-unique-token', '', ''], {
    encoding: 'utf8',
    env: { ...process.env, HOME: tmp, CODEX_HOME: path.join(tmp, '.codex') },
  }).trim());
  assert.equal(bundledOut.convId, 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('parseOmoScreenFooter parses OmO v5.1.195 ctx/model:effort/working footer and Codex footer', () => {
  const omoRaw = [
    '── • Working (3s • esc to interrupt) ─────────────────────',
    '~/workspace/sample • main • 327K/600K (54.5%) (auto)   (chatgpt-subscription) gpt-6.3-astra:high',
  ].join('\n');
  const omoFoot = parseOmoScreenFooter(omoRaw);
  assert.equal(omoFoot.ctxPct, 54.5);
  assert.equal(omoFoot.modeLine, 'gpt-6.3-astra');
  assert.equal(omoFoot.cycleMode, 'high');
  assert.equal(omoFoot.agentState, 'WORKING');

  const cdxRaw = [
    '• Working (5s • esc to interrupt)',
    'gpt-6.3-astra:xhigh · 74% context left · ~/workspace/sample',
  ].join('\n');
  const cdxFoot = parseCodexScreenFooter(cdxRaw);
  assert.equal(cdxFoot.ctxPct, 26);
  assert.equal(cdxFoot.modeLine, 'gpt-6.3-astra');
  assert.equal(cdxFoot.cycleMode, 'xhigh');
  assert.equal(cdxFoot.agentState, 'WORKING');

  const cdxUsed = parseCodexScreenFooter('gpt-6.2-sol low · Standard · Context 18.5% used');
  assert.equal(cdxUsed.ctxPct, 18.5);
  assert.equal(cdxUsed.modeLine, 'gpt-6.2-sol');
  assert.equal(cdxUsed.cycleMode, 'low');
});
