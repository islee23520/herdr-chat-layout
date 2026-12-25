import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import {
  buildClipboardCommand, buildWinClipboardScript, detectPlatform, extractImageFilePathFromText, handlePasteAction,
  isValidImageBytes, pasteClipboardImage, saveClipboardImage,
} from '../mods/chat-layout/lib/clipboard.js';
import { switchViewDraftState } from '../mods/chat-layout/lib/draft-sync.js';

const execFileAsync = promisify(execFile);

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const JPEG_SIG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const GIF_SIG = Buffer.from('GIF89a\x01\x00', 'binary');
const WEBP_SIG = Buffer.from('RIFF\x10\x00\x00\x00WEBP', 'binary');

const decodePsEncodedCommand = (encoded) => Buffer.from(encoded, 'base64').toString('utf16le');

const extractWinOutPath = (script) => {
  const m = /FromBase64String\('([A-Za-z0-9+/=]+)'\)/.exec(script);
  return m ? Buffer.from(m[1], 'base64').toString('utf8') : null;
};

test('detectPlatform identifies win32, darwin, and linux', () => {
  assert.equal(detectPlatform('C:\\Users\\demo\\herdr'), 'win32');
  assert.equal(detectPlatform('\\\\server\\share\\herdr'), 'win32');
  assert.equal(detectPlatform('/Users/demo/.config/herdr'), 'darwin');
  assert.equal(detectPlatform('/home/demo/.config/herdr'), 'linux');
});

test('isValidImageBytes validates image magic headers only', () => {
  assert.equal(isValidImageBytes(PNG_SIG), true);
  assert.equal(isValidImageBytes(JPEG_SIG), true);
  assert.equal(isValidImageBytes(GIF_SIG), true);
  assert.equal(isValidImageBytes(WEBP_SIG), true);
  assert.equal(isValidImageBytes(Buffer.from('plain text here')), false);
  assert.equal(isValidImageBytes(Buffer.alloc(0)), false);
});

test('buildClipboardCommand passes output path safely on every platform', () => {
  const linux = buildClipboardCommand('linux', '/tmp/a b.png');
  assert.equal(linux.bin, 'sh');
  assert.equal(linux.args.at(-1), '/tmp/a b.png');

  const darwin = buildClipboardCommand('darwin', '/tmp/a.png');
  assert.equal(darwin.bin, 'sh');
  assert.match(darwin.args[1], /pngpaste/);

  const trickyWinPath = "C:/Users/My Name/O'Brien (한글) $1/paste-1.png";
  const win = buildClipboardCommand('win32', trickyWinPath);
  assert.equal(win.bin, 'powershell');
  assert.deepEqual(win.args.slice(0, 4), ['-NoProfile', '-NonInteractive', '-Sta', '-EncodedCommand']);
  assert.equal(win.args.length, 5);
  assert.match(win.args[4], /^[A-Za-z0-9+/=]+$/);

  const decoded = decodePsEncodedCommand(win.args[4]);
  assert.equal(decoded, buildWinClipboardScript(trickyWinPath));
  assert.equal(extractWinOutPath(decoded), trickyWinPath);
  assert.doesNotMatch(decoded, /^param\(/m);
  assert.match(decoded, /ContainsData\('PNG'\)/);
  assert.match(decoded, /Clipboard\]::GetImage\(\)/);
  assert.match(decoded, /PresentationCore/);
  assert.match(decoded, /ContainsFileDropList\(\)/);
});

test('win32 clipboard script parses cleanly in PowerShell', { skip: process.platform !== 'win32' }, async () => {
  const trickyWinPath = "C:/Users/My Name/O'Brien (한글) $1/paste-1.png";
  const cmd = buildClipboardCommand('win32', trickyWinPath);
  const decoded = decodePsEncodedCommand(cmd.args[4]);
  const verifyPs = [
    "$ErrorActionPreference = 'Stop'",
    `$src = [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${cmd.args[4]}'))`,
    '$tokens = $null; $errors = $null',
    '[void][System.Management.Automation.Language.Parser]::ParseInput($src, [ref]$tokens, [ref]$errors)',
    'if ($errors.Count -gt 0) { $errors | ForEach-Object { [Console]::Error.WriteLine($_.Message) }; exit 2 }',
    "if ($src -notmatch \"FromBase64String\\('([A-Za-z0-9+/=]+)'\\)\") { exit 3 }",
    '$resolved = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Matches[1]))',
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
    'Write-Output $resolved',
  ].join('\n');
  const encodedVerify = Buffer.from(verifyPs, 'utf16le').toString('base64');
  const { stdout } = await execFileAsync('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodedVerify], {
    encoding: 'utf8',
  });
  assert.equal(stdout.trim(), trickyWinPath);
  assert.equal(extractWinOutPath(decoded), trickyWinPath);
});

test('saveClipboardImage accepts valid PNG and cleans up invalid output', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hcl-clip-test-'));
  try {
    const okPath = path.join(dir, 'nested', 'ok.png');
    const okRes = await saveClipboardImage(okPath, {
      fs,
      platform: 'linux',
      exec: async (_bin, args) => {
        await fs.writeFile(args.at(-1), PNG_SIG);
        return { code: 0 };
      },
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.path, okPath);

    const winOkPath = path.join(dir, 'nested-win', 'ok.png');
    const winOkRes = await saveClipboardImage(winOkPath, {
      fs,
      platform: 'win32',
      exec: async (bin, args) => {
        assert.equal(bin, 'powershell');
        const dest = extractWinOutPath(decodePsEncodedCommand(args[4]));
        assert.equal(dest, winOkPath);
        await fs.writeFile(dest, PNG_SIG);
        return { code: 0 };
      },
    });
    assert.equal(winOkRes.ok, true);
    assert.equal(winOkRes.path, winOkPath);

    const badPath = path.join(dir, 'bad.png');
    const badRes = await saveClipboardImage(badPath, {
      fs,
      platform: 'linux',
      exec: async (_bin, args) => {
        await fs.writeFile(args.at(-1), Buffer.from('not an image'));
        return { code: 0 };
      },
    });
    assert.equal(badRes.ok, false);
    await assert.rejects(() => fs.stat(badPath));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('extractImageFilePathFromText accepts single local image paths only', () => {
  const ok = [
    ['C:\\Users\\a b\\shot.png', 'C:\\Users\\a b\\shot.png'],
    ['"C:\\Users\\a b\\shot.PNG"\r\n', 'C:\\Users\\a b\\shot.PNG'],
    ["'C:/x/y.jpeg'", 'C:/x/y.jpeg'],
    ['\\\\server\\share\\a.webp', '\\\\server\\share\\a.webp'],
    ['/home/u/My Shots/a.gif', '/home/u/My Shots/a.gif'],
    ['~/a.bmp', '~/a.bmp'],
    ['file:///C:/Users/a%20b/shot.jpg', 'C:/Users/a b/shot.jpg'],
    ['file:///tmp/a.png', '/tmp/a.png'],
    ['file://server/share/a.png', '//server/share/a.png'],
  ];
  for (const [input, expected] of ok) assert.equal(extractImageFilePathFromText(input), expected, input);
  const bad = [
    '', null, 'https://example.com/a.png', 'http://example.com/a.png', 'C:/a.png\nC:/b.png',
    'please look at a.png', 'a.png', 'C:/a.txt', '/review shot.png', '/review /tmp/shot.png',
    '"C:/a.png" "C:/b.png"', 'C:/a.png C:/b.png', '/tmp/a.png /tmp/b.png', '"C:/a.png', 'file:///tmp/%zz.png',
  ];
  for (const input of bad) assert.equal(extractImageFilePathFromText(input), null, String(input));
});

test('saveClipboardImage reports size and distinguishes failure codes', async () => {
  const run = async (res) => saveClipboardImage('/nope/x.png', {
    platform: 'linux',
    fs: { mkdir: async () => {}, unlink: async () => {}, readFile: async () => PNG_SIG },
    exec: async () => res,
  });
  assert.equal((await run({ code: 0 })).size, PNG_SIG.length);
  assert.match((await run({ code: 2 })).reason, /wl-paste/);
  assert.equal((await run({ code: 1 })).reason, '클립보드에 이미지가 없습니다.');
  assert.match((await run({ code: 127, stderr: '\nsh: boom\nmore' })).reason, /sh: boom$/);
  assert.match((await run({ code: -1, stderr: 'spawn failed' })).reason, /spawn failed/);
});

test('handlePasteAction routes image paths, plain text, and empty clipboard', () => {
  const calls = [];
  const view = { attachments: [], nextAttId: 1, ta: { replace: (t) => calls.push(['replace', t]) } };
  const cxFor = (text) => ({ read_from_clipboard: () => text, notify: () => {}, spawn: () => calls.push(['spawn']) });
  const deps = { home: '/h', appendAttachments: (_v, paths) => calls.push(['attach', paths]) };
  handlePasteAction(view, cxFor('"C:\\shots\\a.png"'), deps);
  handlePasteAction(view, cxFor('hello a.png'), deps);
  handlePasteAction(view, cxFor(''), deps);
  assert.deepEqual(calls, [['attach', ['C:\\shots\\a.png']], ['replace', 'hello a.png'], ['spawn']]);
  assert.equal(view.attachments[0].pending, true);
});

const pasteHarness = (code = 0) => {
  const unlinked = [];
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const view = { attachments: [], nextAttId: 1, attachmentsByAddr: new Map(), draft: '' };
  let done;
  const cx = { notify: () => {}, spawn: (fn) => { done = fn(cx); } };
  const deps = {
    home: '/h',
    platform: 'linux',
    getTargetAddress: () => 'term-a',
    exec: async () => { await gate; return { code }; },
    fs: { mkdir: async () => {}, unlink: async (p) => { unlinked.push(p); }, readFile: async () => PNG_SIG },
  };
  return { view, cx, deps, unlinked, finish: async () => { release(); await done; } };
};

test('pasteClipboardImage persists the saved attachment with sizeBytes', async () => {
  const h = pasteHarness();
  const attached = [];
  pasteClipboardImage(h.view, h.cx, { ...h.deps, onAttached: (att, p) => attached.push([att, p]) });
  await h.finish();
  const [att] = h.view.attachmentsByAddr.get('term-a');
  assert.equal(att.pending, false);
  assert.equal(att.sizeBytes, PNG_SIG.length);
  assert.deepEqual(attached, [[att, att.path]]);
});

test('pasteClipboardImage removes the pending chip on failure', async () => {
  const h = pasteHarness(1);
  pasteClipboardImage(h.view, h.cx, h.deps);
  await h.finish();
  assert.deepEqual(h.view.attachments, []);
  assert.equal(h.view.attachmentsByAddr.has('term-a'), false);
});

test('pasteClipboardImage keeps the image with its session when the user switches mid-save', async () => {
  for (const code of [0, 1]) {
    const h = pasteHarness(code);
    pasteClipboardImage(h.view, h.cx, h.deps);
    switchViewDraftState(h.view, 'term-a', 'term-b', {});
    await h.finish();
    assert.deepEqual(h.view.attachments, []);
    assert.equal(h.view.attachmentsByAddr.has('term-b'), false);
    if (code === 0) {
      assert.equal(h.view.attachmentsByAddr.get('term-a')[0].pending, false);
      assert.deepEqual(h.unlinked, []);
    } else {
      assert.equal(h.view.attachmentsByAddr.has('term-a'), false);
    }
  }
});

test('pasteClipboardImage deletes the file when the chip was removed mid-save', async () => {
  const h = pasteHarness();
  pasteClipboardImage(h.view, h.cx, h.deps);
  h.view.attachments = [];
  await h.finish();
  assert.equal(h.unlinked.length, 1);
  assert.equal(h.view.attachmentsByAddr.size, 0);
});
