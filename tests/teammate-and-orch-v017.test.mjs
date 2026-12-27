import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { STUDIO_BG_SWATCHES, TEAMMATE_CAST, fmix32, fnv1a32, hashTeammateSeed, resolveTeammateForSession, resolveTeammateStudioBg, teammateForKey } from '../mods/chat-layout/lib/teammate-avatars.js';
import { SIDEBAR_AUTO_HIDE_PX, shouldAutoHideSidebar } from '../mods/chat-layout/lib/sidebar-scrub.js';
import { buildPersonaEditorSavePatch, resolveSessionPersona, upsertPersonaOverride } from '../mods/chat-layout/lib/personas.js';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
import { appendDoriSummonTurn, buildDoriSummonBridgeText, getDoriSummonTurns, parseDoriSummonCommand } from '../mods/chat-layout/lib/dori-summon.js';
import { normalizeConcurrencyCap, normalizeOrchestrationGraph } from '../mods/chat-layout/lib/orchestration-graph.js';

test('TEAMMATE_CAST has 8 distinct avatars with colored studio backgrounds and deterministic FNV-1a parity', () => {
  assert.equal(TEAMMATE_CAST.length, 8);
  assert.equal(STUDIO_BG_SWATCHES.length, 8);
  assert.equal(fnv1a32('t1a'), 3145770005);
  assert.equal(fmix32(fnv1a32('t5s')) % 8, 5);
  assert.equal(teammateForKey('t1a').id, resolveTeammateForSession({ address: 'remote-box/t1a' }).id);
  const shortIds = ['t5s', 't150', 't1hk', 't2m3', 't1gg'];
  assert.equal(new Set(shortIds.map((k) => teammateForKey(k).id)).size, 5);
  assert.equal(hashTeammateSeed('t5s'), fmix32(fnv1a32('t5s')));

  const sbView = {};
  assert.equal(shouldAutoHideSidebar(120, sbView, 1000), false);
  assert.equal(shouldAutoHideSidebar(240, sbView, 1100), false);
  assert.equal(shouldAutoHideSidebar(SIDEBAR_AUTO_HIDE_PX - 1, sbView, 1200), true);
  assert.equal(shouldAutoHideSidebar(110, sbView, 1300), false);
  for (const tm of TEAMMATE_CAST) {
    assert.ok(fs.existsSync(path.join(REPO_ROOT, tm.avatarPath)), `missing ${tm.avatarPath}`);
    assert.match(tm.bg, /^#[0-9a-f]{6}$/i);
    assert.notEqual(tm.bg.toLowerCase(), '#ffffff');
    assert.notEqual(tm.bg.toLowerCase(), '#f3f6fa');
  }
  assert.equal(resolveTeammateStudioBg(TEAMMATE_CAST[0], 3, false), TEAMMATE_CAST[0].bg);
  assert.equal(resolveTeammateStudioBg(TEAMMATE_CAST[0], 3, true), STUDIO_BG_SWATCHES[3]);

  const patch = buildPersonaEditorSavePatch({ name: 'Custom', colorIdx: 2, colorTouched: true, teammateId: 'yuna' });
  const store = upsertPersonaOverride(null, 'local/t9', patch);
  const resolved = resolveSessionPersona({ address: 'local/t9', name: 'agy' }, store);
  assert.equal(resolved.teammateId, 'yuna');
  assert.equal(resolved.isCustomColor, true);
  assert.equal(resolveTeammateForSession(resolved).id, 'yuna');
});

test('parseDoriSummonCommand and summon turn helpers support inline Direct Bot summon in any session', () => {
  assert.deepEqual(parseDoriSummonCommand('@고나우 배포 체크해줘'), { handle: '고나우', prompt: '배포 체크해줘' });
  assert.deepEqual(parseDoriSummonCommand('@dori status'), { handle: 'dori', prompt: 'status' });
  assert.deepEqual(parseDoriSummonCommand('@MyDirect ping', { name: 'MyDirect' }), { handle: 'MyDirect', prompt: 'ping' });
  assert.equal(parseDoriSummonCommand('@src/main.js review'), null);

  const bridged = buildDoriSummonBridgeText({
    target: { spaceName: 'demo-app', machine: 'box-a' },
    prompt: '확인해줘',
    turns: [{ role: 'user', text: '빌드 시작' }, { role: 'agent', text: '테스트 통과' }],
  });
  assert.match(bridged, /\[세션 합류 · demo-app · box-a\]/);
  assert.match(bridged, /최근 맥락: User: 빌드 시작 \| Agent: 테스트 통과/);
  assert.match(bridged, /요청: 확인해줘/);

  const view = {};
  appendDoriSummonTurn(view, 'local/t1a', { role: 'user', text: '@dori hi' });
  assert.equal(getDoriSummonTurns(view, 'local/t1a').length, 1);
});

test('config_probe.py builds AGY+OmO orchestration graph with positive-only cap badges & snapshot priority', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'hcl-orch-'));
  try {
    fs.mkdirSync(path.join(tmpHome, '.gemini', 'antigravity-cli'), { recursive: true });
    fs.mkdirSync(path.join(tmpHome, '.omo'), { recursive: true });
    fs.writeFileSync(path.join(tmpHome, '.gemini', 'antigravity-cli', 'settings.json'), JSON.stringify({ model: 'Gemini Neon (High)' }));
    fs.writeFileSync(path.join(tmpHome, '.omo', 'agy-omo.jsonc'), JSON.stringify({
      session_mode: 'direct',
      direct_model: 'Gemini Neon (High)',
      routing_strategy: 'omo-hybrid',
      reasoning_floor: 'neon',
      cross_harness: { disabled_harnesses: ['claude'] },
      task: { model_concurrency: { 'Gemini Carbon (High)': 2, 'gpt-6.3-astra': 0 } },
    }));
    const raw = execFileSync('python3', ['-B', path.join(REPO_ROOT, 'mods/chat-layout/providers/config_probe.py'), 'read', 'agy'], {
      env: { ...process.env, HOME: tmpHome },
      encoding: 'utf8',
    });
    const parsed = JSON.parse(raw);
    const graph = normalizeOrchestrationGraph(parsed.orchestrationGraph, {
      subagents: [{ role: 'visual-engineering', status: 'working' }],
    });
    assert.ok(graph);
    assert.equal(graph.policy.sessionMode, 'direct');
    assert.deepEqual(graph.policy.disabledHarnesses, ['claude']);
    const carbon = graph.branches.find((b) => b.id === 'carbon-frontier');
    const codex = graph.branches.find((b) => b.id === 'codex-cross');
    assert.equal(carbon.tiers[0].cap, 2);
    assert.equal(carbon.tiers[0].roles.find((r) => r.name === 'visual-engineering').active, true);
    // gpt-6.3-astra has cap 0 -> must normalize to null (unlimited, no cap badge!)
    assert.equal(codex.tiers[0].cap, null);
    assert.equal(normalizeConcurrencyCap(0), null);
    assert.equal(normalizeConcurrencyCap(3), 3);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});
