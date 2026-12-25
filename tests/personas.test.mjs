import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  PERSONAS_KEY,
  PERSONA_COLOR_COUNT,
  PERSONA_ICONS,
  PERSONA_NAMES,
  buildPersonaEditorSavePatch,
  formatPersonaOutboundText,
  hashString,
  hydratePersonas,
  inferSessionRole,
  makeMonogram,
  normalizePersonaOverride,
  normalizePersonaStore,
  rerollPersona,
  resetPersona,
  resolveProjectPersonas,
  resolveSessionPersona,
  savePersonas,
  slugifyHandle,
  upsertPersonaOverride,
} from '../mods/chat-layout/lib/personas.js';

test('hashString, slugifyHandle, and makeMonogram handle English, Korean, and edge inputs', () => {
  assert.equal(hashString('node-a/pane-1'), hashString('node-a/pane-1'));
  assert.notEqual(hashString('node-a/pane-1'), hashString('node-a/pane-2'));
  assert.ok(Number.isInteger(hashString('anything')) && hashString('anything') >= 0);

  assert.equal(slugifyHandle('@Nova Prime!'), 'nova-prime');
  assert.equal(slugifyHandle('김철수 팀장'), '김철수-팀장');
  assert.equal(slugifyHandle('@@@   '), 'agent');
  assert.equal(slugifyHandle('___', 'fallback_name'), '___');
  assert.equal(slugifyHandle('a'.repeat(40)), 'a'.repeat(24));

  assert.equal(makeMonogram('Nova'), 'NO');
  assert.equal(makeMonogram('Nova Prime'), 'NP');
  assert.equal(makeMonogram('김철수'), '김철');
  assert.equal(makeMonogram('하늘 구름'), '하구');
  assert.equal(makeMonogram(''), '?');
});

test('inferSessionRole detects neutral runtime roles and fallbacks', () => {
  assert.equal(inferSessionRole({ program: { key: 'agy', name: 'antigravity' } }), 'AGY');
  assert.equal(inferSessionRole({ tmTemplate: 'codex-sol' }), 'Codex');
  assert.equal(inferSessionRole({ app: 'omo' }), 'OmO');
  assert.equal(inferSessionRole({ program: { name: 'claude-code' } }), 'Claude');
  assert.equal(inferSessionRole({ doriHcKind: 'worker' }), 'Worker');
  assert.equal(inferSessionRole({ isShell: true, program: { name: 'zsh' } }), 'Shell');
  assert.equal(inferSessionRole({ program: { name: 'Python' } }), 'Python');
  assert.equal(inferSessionRole(null), 'Session');
});

test('resolveSessionPersona uses role-based short name (never workspace name) and avoids collisions across >25 sessions', () => {
  const s = { address: 'host-a/pane-1', name: 'agent-1', spaceName: 'marines-vs-bugs', program: { key: 'codex', name: 'codex' } };
  const p1 = resolveSessionPersona(s);
  const p2 = resolveSessionPersona(s);
  assert.deepEqual(p1, p2);
  assert.equal(p1.shortAddr, 'pane-1');
  assert.equal(p1.runtime, 'Codex');
  assert.equal(p1.avatarIcon, 'monogram');
  assert.equal(p1.isCustom, false);
  assert.equal(p1.displayName, 'Codex');
  assert.equal(p1.monogram, 'CX');
  assert.ok(p1.colorIdx >= 0 && p1.colorIdx < PERSONA_COLOR_COUNT);

  const uiAgent = resolveSessionPersona({ address: 'host-a/pane-ui', name: 'antigravity', spaceName: 'herdr-chat-layout', title: 'Redesign sidebar layout UI', program: { key: 'agy', name: 'antigravity' } });
  assert.equal(uiAgent.displayName, 'UI Design');
  assert.equal(uiAgent.monogram, 'UD');

  const sameProj = resolveProjectPersonas([
    { address: 'host-a/pane-a', name: 'antigravity', spaceName: 'herdr-chat-layout', title: 'Polish chat layout theme', program: { key: 'agy', name: 'antigravity' } },
    { address: 'host-a/pane-b', name: 'codex', spaceName: 'herdr-chat-layout', title: 'Build mobile flutter APK', program: { key: 'codex', name: 'codex' } },
  ]);
  assert.equal(sameProj.get('host-a/pane-a').displayName, 'UI Design');
  assert.equal(sameProj.get('host-a/pane-b').displayName, 'Mobile UI');

  const sessions = Array.from({ length: 30 }, (_, i) => ({
    address: `host-a/pane-${String(i).padStart(2, '0')}`,
    name: `worker-${i}`,
    program: { key: 'codex', name: 'codex' },
  }));
  const mapA = resolveProjectPersonas(sessions);
  const mapB = resolveProjectPersonas([...sessions].reverse());
  assert.equal(mapA.size, 30);
  const namesA = [...mapA.values()].map((p) => p.displayName);
  const handlesA = [...mapA.values()].map((p) => p.handle);
  assert.equal(new Set(namesA).size, 30);
  assert.equal(new Set(handlesA).size, 30);
  assert.deepEqual([...mapA.keys()], [...mapB.keys()]);
  assert.deepEqual(namesA, [...mapB.values()].map((p) => p.displayName));
});

test('upsertPersonaOverride, rerollPersona, and resetPersona manage persona lifecycle', () => {
  const session = { address: 'host-a/pane-9', name: 'runner', program: { key: 'agy', name: 'antigravity' } };
  const base = resolveSessionPersona(session);

  let store = upsertPersonaOverride(null, session.address, {
    displayName: '하늘별',
    handle: 'sky_star',
    role: 'Architect',
    bio: 'Leads UI system design',
    colorIdx: 3,
    avatarIcon: PERSONA_ICONS[1],
    includeContext: true,
  });
  const custom = resolveSessionPersona(session, store);
  assert.equal(custom.isCustom, true);
  assert.equal(custom.displayName, '하늘별');
  assert.equal(custom.handle, 'sky_star');
  assert.equal(custom.monogram, '하늘');
  assert.equal(custom.role, 'Architect');
  assert.equal(custom.bio, 'Leads UI system design');
  assert.equal(custom.colorIdx, 3);
  assert.equal(custom.avatarIcon, 'sparkles');
  assert.equal(custom.includeContext, true);

  store = rerollPersona(store, session, new Set([base.displayName.toLowerCase()]));
  const rerolled = resolveSessionPersona(session, store);
  assert.notEqual(rerolled.displayName, custom.displayName);
  assert.notEqual(rerolled.displayName, base.displayName);
  assert.equal(rerolled.handle, slugifyHandle(rerolled.displayName));
  assert.equal(rerolled.role, 'Architect');
  assert.equal(rerolled.bio, 'Leads UI system design');
  assert.equal(rerolled.includeContext, true);
  assert.equal(rerolled.colorIdx, 4);

  store = resetPersona(store, session.address);
  const reset = resolveSessionPersona(session, store);
  assert.equal(reset.isCustom, false);
  assert.deepEqual(reset, base);
});

test('normalizePersonaStore enforces 200-entry cap and handles malformed input', () => {
  assert.deepEqual(normalizePersonaStore(null), { version: 1, byAddress: {} });
  assert.deepEqual(normalizePersonaStore({ byAddress: { '': {}, ok: null, bad: 'str' } }), { version: 1, byAddress: {} });
  const ov = normalizePersonaOverride({ colorIdx: 99, avatarIcon: 'invalid', seedOffset: -3, updatedAt: 'bad' });
  assert.equal(ov.colorIdx, null);
  assert.equal(ov.avatarIcon, '');
  assert.equal(ov.seedOffset, 0);
  assert.equal(ov.updatedAt, 0);

  const many = {};
  for (let i = 0; i < 215; i += 1) {
    many[`host-a/p-${i}`] = { displayName: `Bot-${i}`, updatedAt: 1000 + i };
  }
  const normalized = normalizePersonaStore({ version: 1, byAddress: many });
  const keys = Object.keys(normalized.byAddress);
  assert.equal(keys.length, 200);
  assert.equal('host-a/p-0' in normalized.byAddress, false);
  assert.equal('host-a/p-14' in normalized.byAddress, false);
  assert.equal('host-a/p-15' in normalized.byAddress, true);
  assert.equal('host-a/p-214' in normalized.byAddress, true);
});

test('formatPersonaOutboundText prepends context header only when enabled and non-empty', () => {
  const persona = { displayName: 'Nova', role: 'Reviewer', bio: 'Checks edge cases', includeContext: true };
  assert.equal(
    formatPersonaOutboundText('Please inspect diff', persona),
    '[To: Nova (Reviewer) — Checks edge cases]\nPlease inspect diff',
  );
  assert.equal(formatPersonaOutboundText('', persona), '');
  assert.equal(formatPersonaOutboundText('Hello', { ...persona, includeContext: false }), 'Hello');
});

test('hydratePersonas and savePersonas round-trip persisted persona store', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hcl-personas-'));
  try {
    const shared = new Map();
    const setShared = (k, v) => shared.set(k, v);
    const appHome = () => tmp;
    const readTextFile = async (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '');
    const store = upsertPersonaOverride(null, 'host-a/pane-1', { displayName: 'Sora', role: 'Planner' });

    const saved = await savePersonas(store, { appHome, fs: fs.promises, setShared });
    assert.equal(saved.byAddress['host-a/pane-1'].displayName, 'Sora');
    assert.equal(shared.get(PERSONAS_KEY).byAddress['host-a/pane-1'].displayName, 'Sora');

    shared.clear();
    const hydrated = await hydratePersonas({ appHome, readTextFile, setShared, checking: () => false });
    assert.equal(hydrated.byAddress['host-a/pane-1'].displayName, 'Sora');
    assert.equal(hydrated.byAddress['host-a/pane-1'].role, 'Planner');
    assert.equal(shared.get(PERSONAS_KEY).byAddress['host-a/pane-1'].displayName, 'Sora');

    const duringCheck = await hydratePersonas({ appHome, readTextFile, setShared, checking: () => true });
    assert.deepEqual(duringCheck, { version: 1, byAddress: {} });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('buildPersonaEditorSavePatch preserves dynamic auto-duty when role is untouched and persists explicit edits', () => {
  const session = { address: 'host-a/t1', name: 'Antigravity', program: { key: 'agy', name: 'antigravity' } };
  const dutyMapV1 = { 'host-a/t1': { role: '초기 미션 담당…', duty: '초기 미션 담당 업무 설명' } };
  const dutyMapV2 = { 'host-a/t1': { role: '새 작업 담당…', duty: '새 작업 담당 업무 설명' } };

  const untouchedPatch = buildPersonaEditorSavePatch({
    existingOverride: null,
    name: 'Zara',
    handle: 'zara',
    role: '',
    colorIdx: 5,
    avatarIcon: 'sparkles',
    includeContext: true,
    roleTouched: false,
  });
  assert.equal(untouchedPatch.role, '');
  let store = upsertPersonaOverride(null, session.address, untouchedPatch);
  assert.equal(resolveSessionPersona(session, store, null, null, dutyMapV1).role, '초기 미션 담당…');
  assert.equal(resolveSessionPersona(session, store, null, null, dutyMapV2).role, '새 작업 담당…');

  const customPatch = buildPersonaEditorSavePatch({
    existingOverride: store.byAddress[session.address],
    name: 'Zara',
    handle: 'zara',
    role: 'UI 아키텍트',
    colorIdx: 5,
    roleTouched: true,
  });
  store = upsertPersonaOverride(store, session.address, customPatch);
  assert.equal(resolveSessionPersona(session, store, null, null, dutyMapV2).role, 'UI 아키텍트');

  const keepCustomPatch = buildPersonaEditorSavePatch({
    existingOverride: store.byAddress[session.address],
    name: 'Zara',
    handle: 'zara',
    role: 'UI 아키텍트',
    colorIdx: 2,
    roleTouched: false,
  });
  assert.equal(keepCustomPatch.role, 'UI 아키텍트');

  const clearCustomPatch = buildPersonaEditorSavePatch({
    existingOverride: store.byAddress[session.address],
    name: 'Zara',
    handle: 'zara',
    role: '',
    colorIdx: 2,
    roleTouched: true,
  });
  store = upsertPersonaOverride(store, session.address, clearCustomPatch);
  const restored = resolveSessionPersona(session, store, null, null, dutyMapV2);
  assert.equal(restored.role, '새 작업 담당…');
  assert.equal(restored.provider, 'agy');
  assert.equal(restored.program?.key, 'agy');
});
