import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_GONOWD_URL,
  connectGonowdEventsWs,
  createGonowdClient,
  fetchGonowdChat,
  fetchGonowdDori,
  fetchGonowdTheme,
  isGonowdEnabled,
  probeGonowdCapability,
  resolveGonowdUrl,
  toEventsWsUrl,
} from '../mods/chat-layout/lib/gonowd-client.js';
import {
  WCAG_AA_TEXT_RATIO,
  applyGonowdThemeTokens,
  clampContrast,
  contrastRatio,
  getGonowdThemeTokens,
  resetGonowdThemeTokens,
  resolveActiveTheme,
  semanticTokens,
} from '../mods/chat-layout/lib/theme-tokens.js';

const REPO_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const jsonResp = (data, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  url: DEFAULT_GONOWD_URL,
  json: async () => data,
  text: async () => JSON.stringify(data),
});

const createFakeSocket = (frames, { failAfter = null } = {}) => {
  let idx = 0;
  let closed = false;
  return {
    isClosed: () => closed,
    read: async () => {
      if (closed) return null;
      if (idx < frames.length) {
        const next = frames[idx];
        idx += 1;
        return next;
      }
      if (failAfter) throw new Error(failAfter);
      return null;
    },
    write: async () => {},
    close: async () => { closed = true; },
  };
};

test('GONOWD_ENABLED=0 bypasses all network calls and falls back cleanly with zero errors', async () => {
  resetGonowdThemeTokens();
  let fetchCalls = 0;
  let wsCalls = 0;
  const env = { GONOWD_ENABLED: '0' };
  const fetchFn = async () => { fetchCalls += 1; throw new Error('must not be called'); };
  const wsConnectFn = async () => { wsCalls += 1; throw new Error('must not be called'); };

  assert.equal(isGonowdEnabled(env), false);
  assert.equal(isGonowdEnabled({}), true);
  assert.equal(isGonowdEnabled({ GONOWD_ENABLED: '1' }), true);

  const probe = await probeGonowdCapability({ env, fetchFn });
  assert.equal(probe.available, false);
  assert.equal(probe.disabled, true);
  assert.equal(probe.fallback, true);

  const chat = await fetchGonowdChat('t1', { env, fetchFn });
  assert.equal(chat.ok, false);
  assert.equal(chat.fallback, true);

  const dori = await fetchGonowdDori({ env, fetchFn });
  assert.equal(dori.ok, false);
  assert.equal(dori.fallback, true);

  const th = await fetchGonowdTheme({ env, fetchFn });
  assert.equal(th.ok, false);
  assert.equal(th.fallback, true);

  const ws = await connectGonowdEventsWs({ env, wsConnectFn });
  assert.equal(ws.connected, false);
  assert.equal(ws.fallback, true);

  const client = createGonowdClient({ env, fetchFn, wsConnectFn });
  const st = await client.probe(true);
  assert.equal(st.disabled, true);
  assert.equal(client.isFallback(), true);
  assert.equal(client.isAvailable(), false);
  assert.equal(fetchCalls, 0);
  assert.equal(wsCalls, 0);
});

test('resolveGonowdUrl and mod.json restrict network access strictly to loopback', () => {
  assert.equal(DEFAULT_GONOWD_URL, 'http://127.0.0.1:8787');
  assert.equal(resolveGonowdUrl(undefined, {}), 'http://127.0.0.1:8787');
  assert.equal(resolveGonowdUrl('http://127.0.0.1:8787/'), 'http://127.0.0.1:8787');
  assert.equal(resolveGonowdUrl('http://localhost:9999'), 'http://localhost:9999');
  assert.equal(resolveGonowdUrl('http://[::1]:8787'), 'http://[::1]:8787');
  assert.equal(resolveGonowdUrl('http://192.168.1.10:8787'), null);
  assert.equal(resolveGonowdUrl('https://example.com'), null);
  assert.equal(toEventsWsUrl('http://127.0.0.1:8787', 'core:42'), 'ws://127.0.0.1:8787/api/events/ws?lastEventId=core%3A42');

  const manifest = JSON.parse(fs.readFileSync(path.join(REPO_DIR, 'mods/chat-layout/mod.json'), 'utf8'));
  const hosts = manifest?.capabilities?.network?.hosts || [];
  assert.ok(hosts.includes('127.0.0.1'));
  assert.ok(hosts.includes('localhost'));
  assert.ok(hosts.every((h) => h === '127.0.0.1' || h === 'localhost' || h === '::1'));
});

test('healthy gonowd probe routes fetch and WebSocket theme.changed updates into theme-tokens.js', async () => {
  resetGonowdThemeTokens();
  const seenUrls = [];
  const fetchFn = async (url) => {
    seenUrls.push(url);
    if (url.endsWith('/api/health')) {
      return jsonResp({
        ok: true,
        version: '0.2.36',
        coreId: 'core-local-1',
        capabilities: ['rpc_v2', 'events_ws_loopback'],
        doriDetected: true,
        hcConnected: true,
      });
    }
    if (url.includes('/api/chat?address=sess-1')) {
      return jsonResp({
        terminal: { address: 'sess-1', status: 'idle' },
        turns: [{ role: 'assistant', text: 'hello from gonowd' }],
        rawScreen: 'assistant output',
        usingNative: true,
      });
    }
    if (url.endsWith('/api/dori')) {
      return jsonResp({ ok: true, detected: true, dori: { label: 'Direct Bot' }, hcState: { sessions: [] } });
    }
    if (url.endsWith('/api/theme')) {
      return jsonResp({
        schemaVersion: 1,
        name: 'omarchy-ocean',
        generation: 4,
        mode: 'dark',
        bg: '#05182e',
        chrome: '#081f3a',
        raised: '#0d2948',
        fg: '#2a6b78',
        muted: '#2a6b78',
        dim: '#245260',
        border: '#1e3a5f',
        accent: '#38bdf8',
        accentFg: '#38bdf8',
        secondary: '#6366f1',
        secondaryFg: '#ffffff',
        error: '#f87171',
        errorFg: '#111827',
        green: '#4ade80',
        yellow: '#facc15',
        ansi: Array(16).fill('#94a3b8'),
        fontBaseSize: 13,
        radius: 6,
      });
    }
    return jsonResp({ error: 'not found' }, 404);
  };

  let wsUrlSeen = '';
  const themeEvents = [];
  const wsConnectFn = async (url) => {
    wsUrlSeen = url;
    return createFakeSocket([
      JSON.stringify({
        type: 'theme.changed',
        id: 'core-local-1:5',
        ts: 1700000000000,
        hostCoreId: 'core-local-1',
        tokens: {
          schemaVersion: 1,
          name: 'omarchy-paper',
          generation: 5,
          mode: 'light',
          bg: '#faf8f5',
          chrome: '#f2efe9',
          raised: '#ffffff',
          fg: '#6b7280',
          muted: '#9ca3af',
          dim: '#a1a1aa',
          border: '#d6d3cd',
          accent: '#0969da',
          accentFg: '#ffffff',
          secondary: '#8250df',
          secondaryFg: '#ffffff',
          error: '#cf222e',
          errorFg: '#ffffff',
          green: '#1a7f37',
          yellow: '#9a6700',
          ansi: Array(16).fill('#1f2328'),
          fontBaseSize: 14,
          radius: 8,
        },
      }),
      // Older generation must be ignored by monotonic deduplication
      JSON.stringify({
        type: 'theme.changed',
        id: 'core-local-1:3',
        ts: 1700000000001,
        hostCoreId: 'core-local-1',
        tokens: { schemaVersion: 1, name: 'stale', generation: 3, mode: 'dark', bg: '#000000' },
      }),
    ]);
  };

  const client = createGonowdClient({ baseUrl: 'http://127.0.0.1:8787', env: {}, fetchFn, wsConnectFn });
  const st = await client.probe(true);
  assert.equal(st.available, true);
  assert.equal(client.isAvailable(), true);
  assert.equal(client.isFallback(), false);

  const chat = await client.fetchChat('sess-1');
  assert.equal(chat.ok, true);
  assert.equal(chat.data.turns[0].text, 'hello from gonowd');

  const dori = await client.fetchDori();
  assert.equal(dori.ok, true);
  assert.equal(dori.data.detected, true);

  const initialTheme = await client.fetchTheme(true);
  assert.equal(initialTheme.ok, true);
  assert.equal(getGonowdThemeTokens().generation, 4);
  assert.ok(contrastRatio(getGonowdThemeTokens().foreground, '#05182e') >= WCAG_AA_TEXT_RATIO);

  const ws = await client.connectEvents({
    onThemeChanged: (ev, applied) => themeEvents.push({ ev, applied }),
  });
  await ws.done;
  assert.equal(wsUrlSeen, 'ws://127.0.0.1:8787/api/events/ws');
  assert.equal(themeEvents.length, 2);
  assert.equal(themeEvents[0].applied.applied, true);
  assert.equal(themeEvents[1].applied.applied, false);
  assert.equal(themeEvents[1].applied.reason, 'stale');

  const live = getGonowdThemeTokens();
  assert.equal(live.name, 'omarchy-paper');
  assert.equal(live.generation, 5);
  assert.equal(live.fontBaseSize, 14);
  assert.equal(live.radius, 8);
  const resolved = resolveActiveTheme({ background: '#1a1b26', foreground: '#c0caf5' });
  assert.equal(resolved.background, '#faf8f5');
  assert.ok(contrastRatio(resolved.foreground, resolved.background) >= WCAG_AA_TEXT_RATIO);
  assert.ok(contrastRatio(resolved.muted, resolved.background) >= WCAG_AA_TEXT_RATIO);
  assert.ok(seenUrls.some((u) => u.endsWith('/api/health')));
  resetGonowdThemeTokens();
});

test('mid-session WS disconnect falls back automatically with zero uncaught exceptions and respects backoff', async () => {
  resetGonowdThemeTokens();
  let now = 10000;
  let healthCalls = 0;
  const fetchFn = async (url) => {
    if (url.endsWith('/api/health')) {
      healthCalls += 1;
      return jsonResp({ ok: true, version: '0.2.36', capabilities: ['events_ws_loopback'] });
    }
    throw new Error('ECONNREFUSED');
  };
  const wsConnectFn = async () => createFakeSocket(
    [JSON.stringify({ type: 'state', id: 'c1:1', count: 2 })],
    { failAfter: 'ECONNRESET' },
  );

  const disconnects = [];
  const client = createGonowdClient({
    baseUrl: 'http://127.0.0.1:8787',
    env: {},
    fetchFn,
    wsConnectFn,
    nowFn: () => now,
  });

  await client.probe(true);
  assert.equal(client.isAvailable(), true);
  const ws = await client.connectEvents({
    onDisconnect: (info) => disconnects.push(info),
  });
  await ws.done;

  assert.equal(disconnects.length, 1);
  assert.equal(disconnects[0].fallback, true);
  assert.equal(disconnects[0].reason, 'ECONNRESET');
  assert.equal(client.isFallback(), true);
  assert.equal(client.isAvailable(), false);

  // During backoff window, non-forced probe does not hammer localhost
  const beforeCalls = healthCalls;
  await client.probe(false);
  assert.equal(healthCalls, beforeCalls);

  // Subsequent chat fetch returns clean fallback without throwing
  const chat = await client.fetchChat('t1');
  assert.equal(chat.ok, false);
  assert.equal(chat.fallback, true);

  // After backoff expires, probe retries and recovers cleanly
  now += 6000;
  await client.probe(false);
  assert.equal(healthCalls, beforeCalls + 1);
  assert.equal(client.isAvailable(), true);
});

test('WCAG 2.1 contrast clamping boosts low-contrast pairs (#05182e/#2a6b78) and Omarchy palettes to >= 4.5:1', () => {
  resetGonowdThemeTokens();
  assert.ok(contrastRatio('#2a6b78', '#05182e') < WCAG_AA_TEXT_RATIO);
  const clamped = clampContrast('#2a6b78', '#05182e', WCAG_AA_TEXT_RATIO, 'dark');
  assert.ok(clamped);
  assert.ok(contrastRatio(clamped, '#05182e') >= WCAG_AA_TEXT_RATIO, `clamped ${clamped} ratio < 4.5`);

  // Compact payload with colors/font/rounding/themeGeneration
  const darkRes = applyGonowdThemeTokens({
    themeGeneration: 10,
    colors: {
      bg: '#05182e',
      chrome: '#071d36',
      raised: '#0a2442',
      fg: '#2a6b78',
      muted: '#23505c',
      dim: '#1d414d',
      accent: '#1d4ed8',
      error: '#7f1d1d',
      green: '#14532d',
      yellow: '#713f12',
    },
    font: { baseSize: 13 },
    rounding: 4,
  });
  assert.equal(darkRes.applied, true);
  const dt = darkRes.tokens;
  for (const surf of [dt.background, dt.chrome, dt.raised]) {
    assert.ok(contrastRatio(dt.foreground, surf) >= WCAG_AA_TEXT_RATIO);
    assert.ok(contrastRatio(dt.muted, surf) >= WCAG_AA_TEXT_RATIO);
    assert.ok(contrastRatio(dt.dim, surf) >= WCAG_AA_TEXT_RATIO);
  }
  assert.ok(contrastRatio(dt.accentFg, dt.accent) >= WCAG_AA_TEXT_RATIO);
  assert.ok(contrastRatio(dt.errorFg, dt.error) >= WCAG_AA_TEXT_RATIO);
  assert.ok(contrastRatio(dt.done, dt.background) >= WCAG_AA_TEXT_RATIO);
  assert.ok(contrastRatio(dt.working, dt.background) >= WCAG_AA_TEXT_RATIO);
  assert.ok(contrastRatio(dt.blocked, dt.background) >= WCAG_AA_TEXT_RATIO);

  const semDark = semanticTokens(dt);
  for (const hex of [semDark.working, semDark.blocked, semDark.done, semDark.info, semDark.idle, semDark.subtleText, ...semDark.laneColors]) {
    assert.ok(contrastRatio(hex, dt.background) >= WCAG_AA_TEXT_RATIO, `dark token ${hex} < 4.5`);
  }

  // Light Omarchy palette with washed-out low-contrast foregrounds
  const lightTheme = { background: '#f8fafc', foreground: '#94a3b8', muted: '#cbd5e1', dim: '#e2e8f0', accent: '#93c5fd', working: '#fde047', blocked: '#fca5a5', done: '#86efac' };
  const semLight = semanticTokens(lightTheme);
  assert.equal(semLight.dark, false);
  for (const hex of [semLight.working, semLight.blocked, semLight.done, semLight.info, semLight.idle, semLight.subtleText, ...semLight.laneColors]) {
    assert.ok(contrastRatio(hex, lightTheme.background) >= WCAG_AA_TEXT_RATIO, `light token ${hex} < 4.5`);
  }
  resetGonowdThemeTokens();
});

test('rollback.py --dry-run honors HERDR_APP_HOME, validates backup manifest, and mutates zero files', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'hcl-rollback-dry-'));
  try {
    const backupDir = path.join(tmpHome, '.backups', 'herdr-chat-layout-20260101-000000');
    fs.mkdirSync(path.join(backupDir, 'layouts'), { recursive: true });
    fs.mkdirSync(path.join(tmpHome, 'layouts'), { recursive: true });

    fs.writeFileSync(path.join(backupDir, 'layouts', 'chat.json'), '{"version":"backup"}\n');
    fs.writeFileSync(path.join(tmpHome, 'layouts', 'chat.json'), '{"version":"live-untouched"}\n');
    fs.writeFileSync(path.join(tmpHome, 'keys.json'), '{"live":true}\n');
    fs.writeFileSync(
      path.join(backupDir, 'manifest.json'),
      JSON.stringify({
        'layouts/chat.json': { exists: true, kind: 'file' },
        'keys.json': { exists: false, kind: 'file' },
      }, null, 2),
    );
    fs.writeFileSync(path.join(tmpHome, '.backups', 'herdr-chat-layout-latest'), `${backupDir}\n`);

    const runRollback = (extraArgs) => new Promise((resolve) => {
      execFile(
        'python3',
        ['-B', path.join(REPO_DIR, 'rollback.py'), ...extraArgs],
        { env: { ...process.env, HERDR_APP_HOME: tmpHome, PYTHONDONTWRITEBYTECODE: '1' } },
        (err, stdout, stderr) => resolve({ code: err ? (err.code ?? 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || '') }),
      );
    });

    const dryText = await runRollback(['--dry-run']);
    assert.equal(dryText.code, 0, dryText.stderr);
    assert.match(dryText.stdout, /\[dry-run\]/);
    assert.match(dryText.stdout, /RESTORE\s+file\s+layouts\/chat\.json/);
    assert.match(dryText.stdout, /REMOVE\s+file\s+keys\.json/);

    const dryJson = await runRollback(['--dry-run', '--json']);
    assert.equal(dryJson.code, 0, dryJson.stderr);
    const parsed = JSON.parse(dryJson.stdout);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.dry_run, true);
    assert.equal(parsed.actions.length, 2);

    // Live files MUST remain completely unmodified!
    assert.equal(fs.readFileSync(path.join(tmpHome, 'layouts', 'chat.json'), 'utf8'), '{"version":"live-untouched"}\n');
    assert.equal(fs.readFileSync(path.join(tmpHome, 'keys.json'), 'utf8'), '{"live":true}\n');
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});
