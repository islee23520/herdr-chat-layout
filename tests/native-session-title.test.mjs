import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { inferSessionDuty } from '../mods/chat-layout/lib/session-duty.js';
import { deriveSessionTitle } from '../mods/chat-layout/lib/session-title.js';

const ROOT = path.resolve(import.meta.dirname, '..');

test('native convTitle takes priority over raw user prompt and filters Resume conversation UUID noise', () => {
  const duty = inferSessionDuty({
    session: { address: 'host/t1', name: 'agy', title: 'agy' },
    nativeState: {
      convTitle: '결제 API 리팩터링',
      turns: [{ role: 'user', text: '아주 긴 사용자 첫 메시지 본문이 여기 들어가도 네이티브 세션 제목을 덮어쓰면 안 됩니다' }],
    },
  });
  assert.equal(duty.sessionTitle, '결제 API 리팩터링');

  // Resume conversation UUID noise from AGY DB is ignored cleanly
  const resumed = deriveSessionTitle({
    target: { address: 'host/t1', name: 'agy' },
    nativeState: {
      convTitle: 'Resume conversation 0b304d50-d3db-4b06',
      turns: [{ role: 'user', text: '결제 모듈 버그 분석해줘' }],
    },
  });
  assert.equal(resumed, '결제 모듈 버그 분석해줘');

  // User manual custom title (persona.bio) takes top priority over native convTitle
  const custom = deriveSessionTitle({
    target: { address: 'host/t1', name: 'agy' },
    persona: { bio: '내 커스텀 제목' },
    nativeState: { convTitle: '결제 API 리팩터링' },
  });
  assert.equal(custom, '내 커스텀 제목');
});

test('codex_probe.py extracts convTitle from session_index.jsonl and history_probe.py surfaces titles for Codex and Claude', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hcl-titles-'));
  try {
    const ws = path.join(tmp, 'demo-repo');
    fs.mkdirSync(ws, { recursive: true });
    const codexHome = path.join(tmp, '.codex');
    const sessDir = path.join(codexHome, 'sessions', '2026', '12', '26');
    fs.mkdirSync(sessDir, { recursive: true });
    const sid = '01a2b003-8713-7fd1-a106-bc3a7f9471fd';
    fs.writeFileSync(
      path.join(sessDir, `rollout-2026-12-26T01-00-00-${sid}.jsonl`),
      JSON.stringify({ type: 'session_meta', timestamp: '2026-12-26T01:00:00Z', payload: { id: sid, cwd: ws, originator: 'codex-tui' } }) + '\n',
    );
    fs.writeFileSync(
      path.join(codexHome, 'session_index.jsonl'),
      JSON.stringify({ id: sid, thread_name: 'Audit composer key changes', updated_at: '2026-12-26T01:05:00Z' }) + '\n',
    );

    const probeOut = execFileSync('python3', ['-B', path.join(ROOT, 'mods/chat-layout/providers/codex_probe.py'), ws], {
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', CODEX_HOME: codexHome },
      encoding: 'utf8',
    });
    const parsed = JSON.parse(probeOut);
    assert.equal(parsed.convTitle, 'Audit composer key changes');

    const claudeDir = path.join(tmp, '.claude');
    const claudeProj = path.join(claudeDir, 'projects', 'demo-repo');
    fs.mkdirSync(claudeProj, { recursive: true });
    const csid = '11111111-2222-3333-4444-555555555555';
    fs.writeFileSync(
      path.join(claudeProj, `${csid}.jsonl`),
      [
        JSON.stringify({ type: 'user', sessionId: csid, cwd: ws, timestamp: '2026-12-26T01:10:00Z', message: { content: 'hello' } }),
        JSON.stringify({ type: 'custom-title', sessionId: csid, customTitle: 'Claude API Design' }),
      ].join('\n') + '\n',
    );

    const histOut = execFileSync('python3', ['-B', path.join(ROOT, 'mods/chat-layout/providers/history_probe.py'), 'recent', ws], {
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', CODEX_HOME: codexHome, CLAUDE_CONFIG_DIR: claudeDir, AGY_DATA_DIR: path.join(tmp, 'no-agy') },
      encoding: 'utf8',
    });
    const items = JSON.parse(histOut);
    assert.equal(items.find((x) => x.id === sid)?.title, 'Audit composer key changes');
    assert.equal(items.find((x) => x.id === csid)?.title, 'Claude API Design');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
