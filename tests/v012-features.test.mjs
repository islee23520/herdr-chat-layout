import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { resolveAdjacentArtifact } from '../mods/chat-layout/lib/artifact-state.js';
import { applySlashInsert, detectSlashQuery, filterSlashCommands, formatSlashInsert } from '../mods/chat-layout/lib/slash.js';
import { extractMagicKeywords, rainbowCharPairs, rainbowPalette, tokenizeRainbowLines } from '../mods/chat-layout/lib/keyword-highlight.js';
import { canonicalizePersonaStore, fromCanonicalAddress, mergePersonaStores, toCanonicalAddress } from '../mods/chat-layout/lib/persona-sync.js';
import { QUICKJS_SAFE_B64_MAX, REMOTE_TO_FILE_PY, fetchRemoteImageToDisk } from '../mods/chat-layout/lib/remote-media.js';
import { SHORTCUT_DEFS } from '../mods/chat-layout/lib/shortcut-defs.js';

test('$skill trigger detects mid-sentence and standalone skill queries while ignoring currency and env vars', () => {
  const d1 = detectSlashQuery('$front', false, null, 6);
  assert.equal(d1.open, true);
  assert.equal(d1.trigger, '$');
  assert.equal(d1.query, 'front');
  assert.equal(d1.isStandalone, true);

  const d2 = detectSlashQuery('이 화면 $vis', false, null, 10);
  assert.equal(d2.open, true);
  assert.equal(d2.trigger, '$');
  assert.equal(d2.query, 'vis');
  assert.equal(d2.isStandalone, false);

  assert.equal(detectSlashQuery('price is $100', false, null, 13).open, false);
  assert.equal(detectSlashQuery('echo $HOME', false, null, 10).open, false);
  assert.equal(detectSlashQuery('$', false, null, 1).open, true);

  const ins = applySlashInsert('이 화면 $vis', d2, 'visual-qa');
  assert.equal(ins.text, '이 화면 $visual-qa ');
  assert.equal(formatSlashInsert('/frontend', '$'), '$frontend ');
  assert.equal(formatSlashInsert('$plan', '/'), '/plan ');

  const cmds = [
    { name: 'plan', description: 'plan mode', source: 'builtin' },
    { name: 'frontend', description: 'ui skill', source: 'skill' },
  ];
  const rankedDollar = filterSlashCommands(cmds, '', '$');
  assert.equal(rankedDollar[0].name, 'frontend');
  const rankedSlash = filterSlashCommands(cmds, '', '/');
  assert.equal(rankedSlash[0].name, 'plan');
});

test('rainbow keyword highlighter extracts OmO magic keywords, skills, and slash commands without false positives', () => {
  const hits = extractMagicKeywords('ulw $frontend /swarm 팀모드 이거 $HOME $100 /foo/ulw');
  assert.deepEqual(hits.map((h) => h.token), ['ulw', '$frontend', '/swarm', '팀모드']);
  assert.equal(hits[0].label, 'ULTRAWORK');
  assert.equal(hits[1].kind, 'skill');
  assert.equal(hits[3].label, 'TEAM MODE');

  const lines = tokenizeRainbowLines('ulw $git 정리해줘');
  assert.ok(Array.isArray(lines) && lines.length === 1);
  assert.equal(lines[0][0].type, 'magic');
  assert.equal(lines[0][0].text, 'ulw');
  assert.equal(lines[0][2].type, 'magic');
  assert.equal(lines[0][2].text, '$git');

  assert.equal(tokenizeRainbowLines('plain message without keywords'), null);
  assert.equal(tokenizeRainbowLines('ulw\n```js\nconst x = 1;\n```'), null);

  const darkPal = rainbowPalette({ background: '#1a1b26' });
  const lightPal = rainbowPalette({ background: '#ffffff' });
  assert.notEqual(darkPal[0], lightPal[0]);
  const pairs = rainbowCharPairs('ulw', darkPal, 0);
  assert.deepEqual(pairs.map((p) => p.ch), ['u', 'l', 'w']);
  assert.equal(new Set(pairs.map((p) => p.color)).size, 3);
});

test('cross-machine persona sync canonicalizes local/remote addresses and merges by updatedAt with tombstones', () => {
  const idA = { selfMeshName: 'host-a', localToMesh: { 'peer-b': 'host-b' }, meshToLocal: { 'host-b': 'peer-b' } };
  const idB = { selfMeshName: 'host-b', localToMesh: { 'peer-a': 'host-a' }, meshToLocal: { 'host-a': 'peer-a' } };

  assert.equal(toCanonicalAddress('t1', idA), 'host-a/t1');
  assert.equal(toCanonicalAddress('peer-b/t9', idA), 'host-b/t9');
  assert.equal(fromCanonicalAddress('host-a/t1', idB), 'peer-a/t1');
  assert.equal(fromCanonicalAddress('host-b/t9', idB), 't9');

  const storeA = canonicalizePersonaStore({
    version: 1,
    byAddress: {
      t1: { displayName: 'Designer', handle: 'designer', role: 'UI', updatedAt: 1000 },
      'peer-b/t9': { displayName: 'OldName', handle: 'old', updatedAt: 500 },
    },
  }, idA);
  assert.equal(storeA.byCanonical['host-a/t1'].displayName, 'Designer');

  const storeB = canonicalizePersonaStore({
    version: 1,
    byAddress: {
      t9: { displayName: 'NewBackend', handle: 'backend', updatedAt: 2000 },
    },
  }, idB);

  const mergedOnA = mergePersonaStores(storeA, storeB.byCanonical, idA);
  assert.equal(mergedOnA.changed, true);
  assert.equal(mergedOnA.store.byAddress.t1.displayName, 'Designer');
  assert.equal(mergedOnA.store.byAddress['peer-b/t9'].displayName, 'NewBackend');

  const mergedOnB = mergePersonaStores(storeB, storeA.byCanonical, idB);
  assert.equal(mergedOnB.store.byAddress['peer-a/t1'].displayName, 'Designer');
  assert.equal(mergedOnB.store.byAddress.t9.displayName, 'NewBackend');

  const deletedOnA = mergePersonaStores(mergedOnB.store, {
    'host-a/t1': { deleted: true, updatedAt: 3000 },
  }, idB);
  assert.equal(deletedOnA.changed, true);
  assert.equal(deletedOnA.store.byAddress['peer-a/t1'], undefined);
  assert.equal(deletedOnA.store.byCanonical['host-a/t1'].deleted, true);
});

test('remote media streaming helper uses chunked hc exec and enforces QuickJS safe base64 cap', async () => {
  assert.ok(REMOTE_TO_FILE_PY.includes('os.replace(tmp,dst)'));
  assert.ok(QUICKJS_SAFE_B64_MAX <= 1000000);
  let calledArgs = null;
  const res = await fetchRemoteImageToDisk({
    exec: async (_cmd, args) => { calledArgs = args; return { code: 0, stdout: '' }; },
    machine: 'win-box',
    remotePath: 'C:\\tmp\\render.png',
    absDst: '/tmp/out.png',
  });
  assert.equal(res.ok, true);
  assert.equal(calledArgs.at(-3), 'win-box');
  assert.equal(calledArgs.at(-2), 'C:\\tmp\\render.png');
  assert.equal(calledArgs.at(-1), '/tmp/out.png');
});

test('layout toast slot and Omarchy XKB toggle-thread variants are configured', () => {
  const layout = JSON.parse(fs.readFileSync(new URL('../layouts/chat.json', import.meta.url), 'utf8'));
  assert.equal(layout.toast, 'chat-layout');
  const keys = JSON.parse(fs.readFileSync(new URL('../keys.chat.json', import.meta.url), 'utf8'))['layout:chat'];
  const toggleDef = SHORTCUT_DEFS.find((d) => d.id === 'chat-layout.toggle-thread');
  for (const chord of ['ctrl-shift-\\', 'ctrl-shift-|', 'ctrl-|', 'ctrl-shift-bar', 'ctrl-bar', 'ctrl-shift-backslash']) {
    assert.equal(keys[chord], 'chat-layout.toggle-thread');
    assert.ok(toggleDef.defaults.includes(chord));
  }
});

test('agy collect_artifacts discovers .tempmediaStorage, nested scratch/subfolders, and turn media/mentions without duplicates', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hcl-art-scan-'));
  try {
    const tempMedia = path.join(dir, '.tempmediaStorage');
    const nestedScratch = path.join(dir, 'scratch', 'batch1_views');
    const reportDir = path.join(dir, 'reports');
    const extDir = path.join(dir, 'ext');
    for (const d of [tempMedia, nestedScratch, reportDir, extDir]) fs.mkdirSync(d, { recursive: true });
    const img1 = path.join(tempMedia, 'media_01.png');
    const img2 = path.join(nestedScratch, 'render_front.png');
    const doc1 = path.join(reportDir, 'audit.md');
    const extDoc = path.join(extDir, 'evidence.md');
    for (const f of [img1, img2, doc1, extDoc]) fs.writeFileSync(f, 'x');
    const provDir = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../mods/chat-layout/providers');
    const py = [
      'import json, sys',
      `sys.path.insert(0, ${JSON.stringify(provDir)})`,
      'from agy_swarm import collect_artifacts',
      `turns = [{"role": "agent", "media": [{"uri": ${JSON.stringify(img1)}}], "text": "See " + ${JSON.stringify(extDoc)}}]`,
      `print(json.dumps(collect_artifacts(${JSON.stringify(dir)}, [], turns)))`,
    ].join('\n');
    const out = JSON.parse(execFileSync('python3', ['-B', '-c', py], { encoding: 'utf8' }));
    const names = out.map((x) => x.name);
    assert.ok(names.includes('media_01.png'));
    assert.ok(names.includes('render_front.png'));
    assert.ok(names.includes('audit.md'));
    assert.ok(names.includes('evidence.md'));
    assert.equal(names.filter((n) => n === 'media_01.png').length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('resolveAdjacentArtifact steps newest-first and wraps cleanly across docs and images', () => {
  const items = [
    { name: 'old.md', path: '/a/old.md', mtime: 100 },
    { name: 'mid.png', path: '/a/mid.png', mtime: 200 },
    { name: 'new.md', path: '/a/new.md', mtime: 300 },
  ];
  assert.equal(resolveAdjacentArtifact(items, '/a/new.md', 1).next.name, 'mid.png');
  assert.equal(resolveAdjacentArtifact(items, '/a/old.md', 1).next.name, 'new.md');
  assert.equal(resolveAdjacentArtifact(items, '/a/new.md', -1).next.name, 'old.md');
});
