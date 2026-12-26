import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SHORTCUTS_KEY, applyChatShortcutsToDoc, applyComposerKeyBindings, buildComposerBindings, composerContextName,
  composerKeysFilePath, defaultShortcutMap, extractChatShortcuts, formatKeystroke, keepComposerKeyBindings,
  keysFilePath, normalizeKeystroke, parseChordList, readKeysState, saveChatShortcutsCAS,
} from '../mods/chat-layout/lib/shortcuts.js';

test('normalizeKeystroke, parseChordList, and formatKeystroke handle aliases and invalid inputs', () => {
  assert.equal(normalizeKeystroke('Shift-Control-\\'), 'ctrl-shift-\\');
  assert.equal(normalizeKeystroke('ctrl'), '');
  assert.equal(normalizeKeystroke('shift'), '');
  assert.equal(normalizeKeystroke('Alt-Shift-Up'), 'alt-shift-up');
  assert.equal(formatKeystroke('ctrl-shift-\\'), 'Ctrl+Shift+\\');
  assert.equal(formatKeystroke('alt-shift-up'), 'Alt+Shift+↑');
  const parsed = parseChordList('ctrl-shift-k, bad chord, ctrl-shift-k, alt-[');
  assert.deepEqual(parsed.chords, ['ctrl-shift-k', 'alt-[']);
  assert.deepEqual(parsed.invalid, ['bad chord']);
});

test('applyChatShortcutsToDoc separates composer-only actions, preserves unmanaged keys, and reports collisions', () => {
  const doc = {
    global: { 'ctrl-p': 'app.palette' },
    terminal: { 'ctrl-v': 'terminal.paste_image' },
    'layout:chat': {
      'ctrl-shift-k': 'custom.action',
      'ctrl-shift-\\': 'chat-layout.toggle-thread',
    },
  };
  const next = defaultShortcutMap();
  next['chat-layout.toggle-thread'] = ['ctrl-shift-k']; // collides with unmanaged custom.action
  next['chat-layout.agent-prev'] = ['ctrl-alt-t'];
  next['chat-layout.agent-next'] = ['ctrl-alt-t']; // collides with managed agent-prev
  next['chat-layout.send'] = ['ctrl-enter'];
  const { doc: updated, composerDoc, conflicts } = applyChatShortcutsToDoc(doc, next);
  assert.deepEqual(updated.global, doc.global);
  assert.deepEqual(updated.terminal, doc.terminal);
  assert.equal(updated['layout:chat']['ctrl-shift-k'], 'custom.action'); // NOT overwritten!
  assert.equal(updated['layout:chat']['ctrl-shift-\\'], undefined);
  assert.equal(updated['layout:chat']['ctrl-alt-t'], 'chat-layout.agent-prev');
  // Composer-only actions must NOT pollute global layout:chat
  assert.equal(Object.values(updated['layout:chat']).includes('chat-layout.send'), false);
  assert.equal(Object.values(updated['layout:chat']).includes('chat-layout.cycle-mode'), false);
  assert.deepEqual(composerDoc['chat-layout.send'], ['ctrl-enter']);
  assert.equal(conflicts.length, 2);
  const extracted = extractChatShortcuts(updated, composerDoc);
  assert.deepEqual(extracted['chat-layout.send'], ['ctrl-enter']);
  assert.deepEqual(extracted['chat-layout.cycle-mode'], ['shift-tab']);
});

test('existing keys.json without composer-keys.json uses null CAS expected on create, keeps 5 defaults, and persists unbind', async () => {
  const files = new Map([
    [keysFilePath('/tmp/demo-herdr'), JSON.stringify({
      global: { 'ctrl-p': 'app.palette' },
      'layout:chat': { 'ctrl-shift-\\': 'chat-layout.toggle-thread' },
    })],
  ]);
  const deps = {
    home: '/tmp/demo-herdr',
    checking: () => false,
    readTextFile: async (p) => (files.has(p) ? files.get(p) : null),
    writeTextFile: async (p, content, expected) => {
      const cur = files.has(p) ? files.get(p) : null;
      assert.equal(expected, cur);
      files.set(p, content);
    },
    setShared: () => {},
  };
  const initial = await readKeysState(deps);
  assert.equal(initial.compRaw, null);
  assert.deepEqual(initial.map['chat-layout.send'], ['enter']);
  assert.deepEqual(initial.map['chat-layout.cycle-mode'], ['shift-tab']);
  assert.deepEqual(initial.map['chat-layout.resume'], ['ctrl-shift-r']);
  assert.deepEqual(initial.map['chat-layout.latest'], ['ctrl-shift-down']);
  assert.deepEqual(initial.map['chat-layout.new-chat'], ['ctrl-alt-n']);

  // Explicit unbind of chat-layout.send survives create (expected===null) -> save -> read round-trip
  const unbound = { ...initial.map, 'chat-layout.send': [] };
  const saveRes = await saveChatShortcutsCAS(unbound, deps);
  assert.equal(saveRes.ok, true);
  assert.deepEqual(saveRes.map['chat-layout.send'], []);
  const reloaded = await readKeysState(deps);
  assert.deepEqual(reloaded.map['chat-layout.send'], []);
  assert.equal(JSON.parse(files.get(composerKeysFilePath('/tmp/demo-herdr')))['chat-layout.send'], null);
});

test('buildComposerBindings uses globally monotonic contexts across views so split panes never collide', () => {
  const map = defaultShortcutMap();
  const viewA = {}, viewB = {};
  const applied = [], timers = [];
  const cx = { bind_keys: (arr) => applied.push(...arr), timer: { after: (_ms, fn) => timers.push(fn) }, notify: () => {} };
  applyComposerKeyBindings(viewA, cx, map, 1, { isMac: false });
  const gen1 = viewA.keysBindGen;
  assert.equal(composerContextName(viewA, false), `ChatLayoutComposer_${gen1}`);
  assert.ok(applied.some((b) => b.keystroke === 'enter' && b.action === 'chat_layout_send' && b.context === `ChatLayoutComposer_${gen1} > Input`));

  applied.length = 0;
  applyComposerKeyBindings(viewA, cx, { ...map, 'chat-layout.send': ['ctrl-enter'] }, 2, { isMac: false });
  const gen2 = viewA.keysBindGen;
  assert.ok(gen2 > gen1);
  assert.equal(applied.some((b) => b.keystroke === 'enter' && b.action === 'chat_layout_send'), false);

  // New split view B gets a strictly newer generation (> gen2), never reusing gen1
  applyComposerKeyBindings(viewB, cx, { ...map, 'chat-layout.send': ['ctrl-enter'] }, 2, { isMac: false });
  assert.ok(viewB.keysBindGen > gen2);

  applied.length = 0;
  timers[0]();
  assert.equal(applied.length, 0);
});

test('keepComposerKeyBindings re-reads disk on keys.json or composer-keys.json change', async () => {
  const files = new Map([
    [keysFilePath('/tmp/demo-herdr'), JSON.stringify({ 'layout:chat': {} })],
    [composerKeysFilePath('/tmp/demo-herdr'), JSON.stringify({ 'chat-layout.send': ['ctrl-enter'] })],
  ]);
  let boundCtrlEnter = 0;
  let boundPlainEnter = 0;
  let step = 0;
  const view = {};
  let spawned = null;
  keepComposerKeyBindings(view, {
    spawn: (fn) => { spawned = fn; },
  }, {
    home: '/tmp/demo-herdr',
    checking: () => false,
    readTextFile: async (p) => files.get(p) ?? '',
    watchFolder: async () => {
      step += 1;
      if (step === 1) return ['/tmp/demo-herdr/data/chat-layout/composer-keys.json'];
      throw new Error('done');
    },
    shared: () => null,
    setShared: () => {},
    isMac: true,
  });
  await spawned({
    bind_keys: (arr) => {
      if (arr[0]?.keystroke === 'ctrl-enter' && arr[0]?.action === 'chat_layout_send') boundCtrlEnter += 1;
      if (arr[0]?.keystroke === 'enter' && arr[0]?.action === 'chat_layout_send') boundPlainEnter += 1;
    },
  });
  assert.equal(boundCtrlEnter >= 1, true);
  assert.equal(boundPlainEnter, 0);
});
