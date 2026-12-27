import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  buildHtmlRenderCmd,
  ensureHtmlPreview,
  formatArtifactBodyText,
  htmlPreviewKey,
  isHtmlArt,
  openHtmlInBrowser,
  toFileUrl,
} from '../mods/chat-layout/lib/html-preview.js';
import { previewLinks } from '../mods/chat-layout/lib/preview.js';

const runExec = (bin, args, opts = {}) => new Promise((resolve) => {
  execFile(bin, args, { timeout: opts.timeout || 18000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
    resolve({
      code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
      stdout: String(stdout || ''),
      stderr: String(stderr || ''),
    });
  });
});

test('isHtmlArt detects local POSIX, Windows, query/hash, kind=html, and rejects non-HTML', () => {
  assert.equal(isHtmlArt('/tmp/demo/index.html'), true);
  assert.equal(isHtmlArt('/tmp/demo/page.HTM?v=2#hero'), true);
  assert.equal(isHtmlArt('C:\\Users\\demo\\report.html'), true);
  assert.equal(isHtmlArt({ path: '/tmp/view', kind: 'html' }), true);
  assert.equal(isHtmlArt({ path: '/tmp/page.htm' }), true);
  assert.equal(isHtmlArt({ name: 'dashboard.html' }), true);
  assert.equal(isHtmlArt('/tmp/readme.md'), false);
  assert.equal(isHtmlArt({ path: '/tmp/shot.png', kind: 'image' }), false);
  assert.equal(isHtmlArt(null), false);
  assert.equal(isHtmlArt(''), false);
});

test('previewLinks detects POSIX and Windows HTML links while rejecting UNC and remote paths', () => {
  const posix = previewLinks('[demo](/tmp/report/index.html) "file:///tmp/my%20page/view.htm" /var/tmp/card.html');
  assert.deepEqual(posix, [
    { path: '/tmp/report/index.html', type: 'HTML' },
    { path: '/tmp/my page/view.htm', type: 'HTML' },
    { path: '/var/tmp/card.html', type: 'HTML' },
  ]);
  assert.deepEqual(previewLinks('[rel](dist/index.html)', null, '/tmp/proj'), [
    { path: '/tmp/proj/dist/index.html', type: 'HTML' },
  ]);
  assert.deepEqual(previewLinks('/tmp/report/index.html', 'remote-box'), []);
  assert.deepEqual(previewLinks('//host/share/index.html'), []);
});

test('ensureHtmlPreview manages cache keys and loading -> ready -> error state transitions', async () => {
  const view = {};
  const art = { path: '/tmp/demo/page.html', name: 'page.html', kind: 'html' };
  const appHome = '/tmp/app-home';
  const calls = [];
  const pending = [];
  let notified = 0;
  const cx = {
    spawn: (fn) => { pending.push(fn(cx)); },
    notify: () => { notified += 1; },
  };

  assert.notEqual(htmlPreviewKey(art, 'desktop'), htmlPreviewKey(art, 'mobile'));
  assert.notEqual(htmlPreviewKey(art, 'desktop', 'box-a'), htmlPreviewKey(art, 'desktop', null));

  const mockExec = async (bin, args) => {
    calls.push({ bin, args });
    return { code: 0, stdout: '2560 1800', stderr: '' };
  };

  const first = ensureHtmlPreview(view, art, { appHome, exec: mockExec, cx, viewport: 'desktop' });
  assert.equal(first.status, 'loading');
  assert.equal(first.rel, null);
  await Promise.all(pending.splice(0));

  const ready = ensureHtmlPreview(view, art, { appHome, exec: mockExec, cx, viewport: 'desktop' });
  assert.equal(ready.status, 'ready');
  assert.match(ready.rel, /^data\/chat-layout\/html-cache\/[0-9a-f]{16}-1280\.png$/);
  assert.equal(calls.length, 1);
  assert.ok(notified >= 1);

  const forced = ensureHtmlPreview(view, art, { appHome, exec: mockExec, cx, viewport: 'desktop', force: true });
  assert.equal(forced.status, 'loading');
  await Promise.all(pending.splice(0));
  const refreshed = ensureHtmlPreview(view, art, { appHome, exec: mockExec, cx, viewport: 'desktop' });
  assert.equal(refreshed.status, 'ready');
  assert.match(refreshed.rel, /-1280-r1\.png$/);
  assert.equal(calls.length, 2);

  const failExec = async () => ({ code: 2, stdout: '', stderr: 'NO_BROWSER: Chrome/Chromium/Edge not found' });
  const mobLoading = ensureHtmlPreview(view, art, { appHome, exec: failExec, cx, viewport: 'mobile' });
  assert.equal(mobLoading.status, 'loading');
  await Promise.all(pending.splice(0));
  const mobErr = ensureHtmlPreview(view, art, { appHome, exec: failExec, cx, viewport: 'mobile' });
  assert.equal(mobErr.status, 'error');
  assert.match(mobErr.error, /Chrome\/Chromium\/Edge/);
});

test('ensureHtmlPreview stages remote HTML content and waits while content is empty', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hcl-remote-html-'));
  try {
    const view = {};
    const remoteArt = { path: '/srv/app/out.html', name: 'out.html', machine: 'box-remote', kind: 'html' };
    const waiting = ensureHtmlPreview(view, remoteArt, { appHome: tmp, exec: async () => ({ code: 0 }), cx: { notify() {} }, htmlContent: '' });
    assert.equal(waiting.status, 'loading');
    assert.equal(waiting.waitingContent, true);
    assert.equal(view.htmlPreviewCache.size, 0);

    const seenArgs = [];
    const pending = [];
    const cx = { spawn: (fn) => { pending.push(fn(cx)); }, notify() {} };
    ensureHtmlPreview(view, remoteArt, {
      appHome: tmp,
      exec: async (_bin, args) => { seenArgs.push(args); return { code: 0, stdout: '2560 1800', stderr: '' }; },
      cx,
      htmlContent: '<html><body>Remote Page</body></html>',
    });
    await Promise.all(pending);
    const stagedPath = seenArgs[0][seenArgs[0].length - 4];
    assert.ok(stagedPath.startsWith(path.join(tmp, 'data', 'chat-layout', 'html-cache')));
    assert.equal(fs.readFileSync(stagedPath, 'utf8'), '<html><body>Remote Page</body></html>');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('openHtmlInBrowser and formatArtifactBodyText handle local, Windows, remote, and fenced source', async () => {
  const opened = [];
  const cx = { open_url: (u) => opened.push(u) };
  assert.equal(toFileUrl('/tmp/my dir/index.html'), 'file:///tmp/my%20dir/index.html');
  assert.equal(toFileUrl('C:\\Users\\demo\\page.html'), 'file:///C:/Users/demo/page.html');
  assert.equal(openHtmlInBrowser('/tmp/my dir/index.html', cx), true);
  assert.equal(opened[0], 'file:///tmp/my%20dir/index.html');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hcl-open-html-'));
  try {
    const url = await openHtmlInBrowser('/remote/page.html', cx, {
      appHome: tmp,
      machine: 'box-remote',
      htmlContent: '<h1>Hi</h1>',
    });
    assert.ok(String(url).startsWith('file://'));
    assert.equal(opened.length, 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  assert.equal(formatArtifactBodyText('demo.html', '<h1>Hi</h1>', true), '```html\n<h1>Hi</h1>\n```');
  assert.equal(formatArtifactBodyText('data.json', '{"a":1}', false), '```json\n{"a":1}\n```');
  assert.equal(formatArtifactBodyText('note.md', '# Title', false), '# Title');
});

test('real end-to-end headless render produces a valid non-empty PNG from HTML + relative CSS', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hcl-e2e-html-'));
  try {
    const pageDir = path.join(tmp, 'site');
    const appHome = path.join(tmp, 'app-home');
    fs.mkdirSync(pageDir, { recursive: true });
    fs.mkdirSync(appHome, { recursive: true });
    fs.writeFileSync(
      path.join(pageDir, 'tokens.css'),
      'body { margin: 0; background: #1a1b26; color: #c0caf5; font-family: sans-serif; padding: 32px; }\n.card { border: 2px solid #7aa2f7; padding: 24px; border-radius: 12px; }\n',
      'utf8',
    );
    const htmlPath = path.join(pageDir, 'index.html');
    fs.writeFileSync(
      htmlPath,
      '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="./tokens.css"></head><body><div class="card"><h1>Desktop HTML Render Test</h1><p>Relative CSS loaded.</p></div></body></html>',
      'utf8',
    );

    const outPng = path.join(appHome, 'direct-check.png');
    const cmdSpec = buildHtmlRenderCmd({ htmlPath, outPng, width: 1280, height: 900, appHomePath: appHome });
    const directRes = await runExec(cmdSpec.cmd, cmdSpec.args);
    if (directRes.code === 2) {
      t.skip('No Chrome/Chromium/Edge installed in test environment');
      return;
    }
    assert.equal(directRes.code, 0, `direct render failed: ${directRes.stderr}`);
    const directBuf = fs.readFileSync(outPng);
    assert.ok(directBuf.length > 500, 'direct PNG should be non-empty');
    assert.deepEqual(directBuf.subarray(0, 8), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

    const view = {};
    const pending = [];
    const cx = { spawn: (fn) => { pending.push(fn(cx)); }, notify() {} };
    ensureHtmlPreview(view, { path: htmlPath, name: 'index.html', kind: 'html' }, {
      appHome,
      exec: runExec,
      cx,
      viewport: 'desktop',
    });
    await Promise.all(pending);
    const entry = ensureHtmlPreview(view, { path: htmlPath, name: 'index.html', kind: 'html' }, {
      appHome,
      exec: runExec,
      cx,
      viewport: 'desktop',
    });
    assert.equal(entry.status, 'ready', `ensureHtmlPreview failed: ${entry.error}`);
    assert.ok(entry.rel.startsWith('data/chat-layout/html-cache/'));
    const absPng = path.join(appHome, entry.rel);
    const buf = fs.readFileSync(absPng);
    assert.ok(buf.length > 500, 'cached PNG should be non-empty');
    assert.deepEqual(buf.subarray(0, 8), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
