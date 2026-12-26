import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  WEB_MESSENGER_STATE_KEY,
  buildFallbackBrowserCommand,
  formatMessengerQuote,
  isWebMessengerTab,
  launchWebMessengerDock,
  pullWebMessengerQuote,
} from '../mods/chat-layout/lib/web-messenger.js';
import { applyPendingDoriAction } from '../mods/chat-layout/lib/dori-threads.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCK_PY = path.join(REPO_ROOT, 'mods/chat-layout/providers/messenger_dock.py');

test('isWebMessengerTab and formatMessengerQuote normalize Slack/Discord/Telegram quotes', () => {
  assert.equal(isWebMessengerTab('discord'), true);
  assert.equal(isWebMessengerTab('telegram'), true);
  assert.equal(isWebMessengerTab('overview'), false);

  const q = formatMessengerQuote('discord', 'PR #148 확인 부탁해요\n두 번째 줄', '#release-ops');
  assert.match(q, /^\[Discord · #release-ops\]\n> PR #148 확인 부탁해요\n> 두 번째 줄\n\n$/);
  assert.equal(formatMessengerQuote('telegram', '   '), '');
});

test('buildFallbackBrowserCommand returns persistent app-mode commands per OS', () => {
  const lin = buildFallbackBrowserCommand('discord', { platform: 'linux', appHomeDir: '/tmp/h' });
  assert.equal(lin.cmd, 'sh');
  assert.match(lin.args[1], /--app="https:\/\/discord\.com\/app"/);

  const mac = buildFallbackBrowserCommand('telegram', { platform: 'macos', appHomeDir: '/tmp/h' });
  assert.equal(mac.cmd, 'sh');
  assert.match(mac.args[1], /web\.telegram\.org/);

  const win = buildFallbackBrowserCommand('slack', { platform: 'windows', appHomeDir: 'C:/h' });
  assert.equal(win.cmd, 'powershell');
  assert.match(win.args[2], /app\.slack\.com/);
});

test('launchWebMessengerDock prefers qt-dock and falls back to browser-app when PySide6 missing', async () => {
  const store = new Map();
  const calls = [];
  const res1 = await launchWebMessengerDock('discord', {
    appHome: '/tmp/herdr-test',
    platform: 'linux',
    shared: (k) => store.get(k),
    setShared: (k, v) => store.set(k, v),
    exec: async (cmd, args) => {
      calls.push([cmd, args]);
      return { code: 0, stdout: JSON.stringify({ ok: true, mode: 'qt-dock', activeService: 'discord' }) };
    },
  });
  assert.equal(res1.ok, true);
  assert.equal(res1.mode, 'qt-dock');
  assert.equal(store.get(WEB_MESSENGER_STATE_KEY)?.activeService, 'discord');

  const res2 = await launchWebMessengerDock('telegram', {
    appHome: '/tmp/herdr-test',
    platform: 'linux',
    shared: (k) => store.get(k),
    setShared: (k, v) => store.set(k, v),
    exec: async (cmd) => {
      if (cmd === 'python3') return { code: 2, stdout: JSON.stringify({ ok: false, error: 'pyside6_missing' }) };
      return { code: 0, stdout: '' };
    },
  });
  assert.equal(res2.ok, true);
  assert.equal(res2.mode, 'browser-app');
});

test('pullWebMessengerQuote & applyPendingDoriAction prefill Direct composer with quote', async () => {
  const store = new Map();
  const pulled = await pullWebMessengerQuote('discord', {
    appHome: '/tmp/herdr-test',
    platform: 'linux',
    shared: (k) => store.get(k),
    setShared: (k, v) => store.set(k, v),
    exec: async () => ({
      code: 0,
      stdout: JSON.stringify({ ok: true, quote: { service: 'discord', title: '#ops', text: '배포 확인 완료' } }),
    }),
  });
  assert.equal(pulled.ok, true);
  assert.match(pulled.formatted, /\[Discord · #ops\]/);

  let setVal = '';
  let focused = false;
  const view = { draft: '', ta: { set_value: (v) => { setVal = v; } }, focusComposer: () => { focused = true; } };
  const applied = applyPendingDoriAction(view, null, { isDori: true }, { seq: 1, kind: 'quote-text', text: pulled.formatted });
  assert.equal(applied, true);
  assert.equal(setVal, pulled.formatted);
  assert.equal(focused, true);
});

test('messenger_dock.py compiles cleanly and reports non-running JSON status in temp home', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hcl-dock-'));
  try {
    const out = execFileSync('python3', ['-B', DOCK_PY, '--app-home', tmp, '--status'], { encoding: 'utf8' });
    const parsed = JSON.parse(out);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.running, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
