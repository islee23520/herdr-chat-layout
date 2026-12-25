import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildArtifactApprovalPlan, submitArtifactReview } from '../mods/chat-layout/lib/answer-dispatch.js';
import { collectRoomArtifacts, formatArtifactReviewMessage, mergeTurnArtifacts, resolveReviewSessionAddr } from '../mods/chat-layout/lib/artifact-review.js';
import { isGuiConfigCommand, resolveTargetMachine } from '../mods/chat-layout/lib/channels.js';
import { mergeDoriMessages } from '../mods/chat-layout/lib/dori-state.js';
import { resolveDoriFeedTurns, resolveLiveActivityMemo, toggleBoundedMap } from '../mods/chat-layout/lib/feed-window.js';
import { bareAddr, decodeBase64, stripAnsi } from '../mods/chat-layout/lib/format.js';
import { parseRenderedBlocks } from '../mods/chat-layout/lib/markdown-blocks.js';
import { ImageCacheManager, isImgArt } from '../mods/chat-layout/lib/media.js';
import { detectPendingPrompt } from '../mods/chat-layout/lib/prompt-detect.js';
import { encodeRemotePyBootstrap, parseProbeJson, providerDir } from '../mods/chat-layout/lib/py-transport.js';

const AGY_PROBE = path.resolve(import.meta.dirname, '../mods/chat-layout/providers/agy_probe.py');

test('shared format, channels, media, and py-transport helpers behave consistently', () => {
  assert.equal(stripAnsi('\x1b[32mOK\x1b[0m plain'), 'OK plain');
  assert.equal(new TextDecoder().decode(decodeBase64('SGVsbG8g7ZWY7J20IQ==')), 'Hello 하이!');
  assert.equal(resolveTargetMachine({ address: 'host-a/t7' }), 'host-a');
  assert.equal(resolveTargetMachine({ address: 't1', machine: 'host-b' }), 'host-b');
  assert.equal(resolveTargetMachine({ address: 't1' }), null);
  assert.equal(providerDir(() => '/tmp/herdr/'), '/tmp/herdr/mods/chat-layout/providers');
  assert.deepEqual(parseProbeJson('{"ok":true}\n'), { ok: true });
  assert.equal(parseProbeJson('null'), null);
  assert.equal(parseProbeJson('not-json'), null);
  assert.equal(isImgArt({ path: '/tmp/shot.png' }), true);
  assert.equal(isImgArt({ path: '/tmp/plan.md' }), false);
});

test('parseRenderedBlocks and ImageCacheManager enforce bounded LRU caches', () => {
  const hot = 'hot-lru-message-key';
  const firstRef = parseRenderedBlocks(hot);
  for (let i = 0; i < 110; i += 1) parseRenderedBlocks(`filler-msg-${i}`);
  assert.equal(parseRenderedBlocks(hot), firstRef);
  for (let i = 110; i < 160; i += 1) parseRenderedBlocks(`filler-msg-${i}`);
  assert.equal(parseRenderedBlocks(hot), firstRef);

  const mgr = new ImageCacheManager({ checking: () => false, appHome: () => '/tmp/app', exec: null, fs: null });
  for (let i = 0; i < 190; i += 1) mgr.setCache(`k-${i}`, { status: 'ready', rel: `r-${i}` });
  assert.equal(mgr.cache.size, 160);
  assert.equal(mgr.get('k-0'), undefined);
  assert.equal(mgr.get('k-189')?.rel, 'r-189');
});

test('buildArtifactApprovalPlan, submitArtifactReview, and detectPendingPrompt support native /artifact approval', async () => {
  assert.deepEqual(
    buildArtifactApprovalPlan({ artifact: { name: 'decision-report.md' }, hasScreenMenu: false }, 'approve'),
    { mode: 'text', text: '[Approved] decision-report.md' },
  );
  assert.deepEqual(
    buildArtifactApprovalPlan({ artifact: { name: 'decision-report.md' }, hasScreenMenu: true }, 'approve'),
    { mode: 'keys-seq', steps: [['enter']] },
  );
  assert.deepEqual(
    buildArtifactApprovalPlan({ artifact: { name: 'decision-report.md' } }, 'reject'),
    { mode: 'text', text: '[Rejected] decision-report.md' },
  );

  const blockedPrompt = detectPendingPrompt({
    status: 'blocked',
    nativePrompt: { kind: 'artifact-approval', artifact: { path: '/tmp/plan.md', name: 'plan.md' } },
    rawScreen: 'Review plan.md\n❯ 1. Proceed (Recommended)\n  2. Revise\nPress Enter to confirm',
  });
  assert.equal(blockedPrompt.kind, 'artifact-approval');
  assert.equal(blockedPrompt.hasScreenMenu, true);
  assert.equal(blockedPrompt.options.length, 2);

  const readyPrompt = detectPendingPrompt({
    status: 'idle',
    nativePrompt: { kind: 'artifact-approval', artifact: { path: '/tmp/plan.md', name: 'plan.md' } },
    rawScreen: '> ',
  });
  assert.equal(readyPrompt.kind, 'artifact-approval');
  assert.equal(readyPrompt.hasScreenMenu, false);

  const sent = [];
  let sharedInsert = null;
  const view = { answerDrafts: new Map([['host-a/t1', {}]]) };
  const tasks = [];
  const cx = { notify: () => {}, spawn: (fn) => { tasks.push(fn(cx)); } };
  submitArtifactReview('host-a/t1', 'plan.md', 'approve', view, cx, {
    hc: async (args) => { sent.push(args); return { code: 0, stdout: 'ok', stderr: '' }; },
    notify: () => {},
    setShared: (_k, v) => { sharedInsert = v; },
    insertKey: 'ins',
  });
  await Promise.all(tasks);
  assert.deepEqual(sent[0], ['send', '--force', 'host-a/t1', '[Approved] plan.md']);
  assert.equal(view.answerDrafts.has('host-a/t1'), false);

  submitArtifactReview('host-a/t1', 'plan.md', 'feedback', view, cx, {
    hc: async () => ({ code: 0 }),
    notify: () => {},
    setShared: (_k, v) => { sharedInsert = v; },
    insertKey: 'ins',
  });
  assert.equal(sharedInsert?.text, '[Feedback] plan.md\n');

  // Review with inline comment + TUI screen menu awareness
  const menuCalls = [];
  const menuTasks = [];
  const menuCx = { notify: () => {}, sleep: async () => {}, spawn: (fn) => { menuTasks.push(fn(menuCx)); } };
  submitArtifactReview('host-a/t1', 'plan.md', 'approve', view, menuCx, {
    hc: async (args) => {
      menuCalls.push(args);
      if (args[0] === 'read') return { code: 0, stdout: 'Proceed with plan?\n❯ 1. Yes\n  2. Revise\nPress Enter' };
      return { code: 0, stdout: 'ok' };
    },
    notify: () => {},
    checkScreenMenu: true,
  });
  await Promise.all(menuTasks);
  assert.deepEqual(menuCalls[1], ['keys', 'host-a/t1', 'enter']);

  const revCalls = [];
  const revTasks = [];
  const revCx = { notify: () => {}, sleep: async () => {}, spawn: (fn) => { revTasks.push(fn(revCx)); } };
  let revOk = false;
  submitArtifactReview('host-a/t1', 'plan.md', 'review', view, revCx, {
    hc: async (args) => { revCalls.push(args); return { code: 0, stdout: '> ' }; },
    notify: () => {},
    comment: 'Please split step 2 into two phases',
    artPath: '/tmp/plan.md',
    checkScreenMenu: true,
    onDone: (ok) => { revOk = ok; },
  });
  await Promise.all(revTasks);
  assert.equal(revOk, true);
  assert.deepEqual(revCalls[1], ['send', '--force', 'host-a/t1', '[Artifact Review: plan.md] (/tmp/plan.md)\nPlease split step 2 into two phases']);

  assert.equal(resolveReviewSessionAddr({ session: 'room://sp-1' }, { address: 'room://sp-1' }, 'host-a/t1'), 'host-a/t1');
  assert.equal(resolveReviewSessionAddr({ session: 'host-a/t2' }, { address: 'room://sp-1' }, 'room://sp-1'), 'host-a/t2');
  assert.equal(resolveReviewSessionAddr({ session: 'room://sp-1' }, { address: 'dori://local' }, 'room://sp-1'), '');
  assert.equal(formatArtifactReviewMessage('plan.md', 'review', { comment: 'Fix typo', artPath: '/a/plan.md' }), '[Artifact Review: plan.md] (/a/plan.md)\nFix typo');

  const mergedArts = mergeTurnArtifacts(
    [{ path: '/a/plan.md', name: 'plan.md', requestFeedback: true }],
    [{ path: '/a/plan.md', name: 'plan.md' }, { path: '/a/notes.md', name: 'notes.md' }],
    'host-a/t1',
    'host-a',
  );
  assert.equal(mergedArts.length, 2);
  assert.equal(mergedArts[0].requestFeedback, true);
  assert.equal(mergedArts[0].session, 'host-a/t1');

  const roomArts = collectRoomArtifacts({
    roomSessions: [{ address: 'host-a/t1', name: 'AGY' }, { address: 'host-a/t2', name: 'Codex' }],
    nativeDataMap: new Map([
      ['host-a/t1', { artifacts: [{ path: '/a/plan.md', name: 'plan.md', mtime: 200 }] }],
      ['host-a/t2', { artifacts: [{ path: '/a/spec.md', name: 'spec.md', mtime: 300 }] }],
    ]),
    personaMap: new Map([['host-a/t1', { displayName: 'Nova' }], ['host-a/t2', { displayName: 'Sora' }]]),
  });
  assert.deepEqual(roomArts.map((a) => `${a.ownerName}:${a.name}:${a.session}`), ['Sora:spec.md:host-a/t2', 'Nova:plan.md:host-a/t1']);
});

test('agy_probe surfaces RequestFeedback artifact-approval and clears on [Approved] user reply', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'herdr-art-approve-'));
  try {
    const home = path.join(tmp, 'home');
    const repo = path.join(tmp, 'repo');
    const surface = path.join(tmp, 'surface');
    const convId = 'conv-art-approve-1';
    const agyDir = path.join(home, '.gemini', 'antigravity-cli');
    const logs = path.join(agyDir, 'brain', convId, '.system_generated', 'logs');
    fs.mkdirSync(logs, { recursive: true });
    fs.mkdirSync(repo, { recursive: true });
    fs.mkdirSync(surface, { recursive: true });
    fs.writeFileSync(path.join(agyDir, 'statusline-last.json'), JSON.stringify({
      ts: Date.now() / 1000, conversation_id: convId, cwd: repo, model: { display_name: 'Gemini Carbon (High)' },
    }));
    const tp = path.join(logs, 'transcript.jsonl');
    const artPath = path.join(home, 'decision-report.md');
    const baseLines = [
      JSON.stringify({ step_index: 1, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'Write decision report' }),
      JSON.stringify({ step_index: 2, type: 'PLANNER_RESPONSE', content: '', tool_calls: [{ name: 'write_file', args: { Path: artPath, ArtifactMetadata: { Summary: 'Options A/B', RequestFeedback: true } } }] }),
    ];
    fs.writeFileSync(tp, `${baseLines.join('\n')}\n`);
    const env = { ...process.env, HOME: home, USERPROFILE: home, OMO_SURFACE_BASE: surface, PYTHONDONTWRITEBYTECODE: '1' };
    const before = JSON.parse(execFileSync('python3', ['-B', AGY_PROBE, repo, 't1'], { env, encoding: 'utf8' }));
    assert.equal(before.pendingPrompt?.kind, 'artifact-approval');
    assert.equal(before.pendingPrompt?.artifact?.name, 'decision-report.md');

    fs.appendFileSync(tp, `${JSON.stringify({ step_index: 3, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: '<USER_REQUEST>\n[Approved] decision-report.md\n</USER_REQUEST>' })}\n`);
    const after = JSON.parse(execFileSync('python3', ['-B', AGY_PROBE, repo, 't1'], { env, encoding: 'utf8' }));
    assert.equal(after.pendingPrompt, null);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('mergeDoriMessages preserves direct turns even when external Slack traffic is high', () => {
  const inbound = Array.from({ length: 20 }, (_, i) => JSON.stringify({
    id: `m-${i}`, at: `2026-12-24T01:${String(i).padStart(2, '0')}:00Z`, text: `Direct Q ${i}`,
  }));
  const outbox = Array.from({ length: 20 }, (_, i) => JSON.stringify({
    replyTo: `m-${i}`, at: `2026-12-24T01:${String(i).padStart(2, '0')}:05Z`, text: `Direct A ${i}`,
  }));
  const external = Array.from({ length: 35 }, (_, i) => ({
    role: 'user', source: 'slack', channel: 'C1', thread: `1700.${i}`, sender: 'U1',
    text: `Slack msg ${i}`, at: `2026-12-24T05:${String(i).padStart(2, '0')}:00Z`,
  }));
  const merged = mergeDoriMessages(inbound, outbox, 'Dori', external);
  const direct = merged.turns.filter((tn) => tn.source === 'direct');
  assert.equal(direct.length, 40);
  assert.equal(merged.turns.filter((tn) => tn.source === 'slack').length, 35);
});


test('render memoization helpers, bounded toggles, bareAddr, isGuiConfigCommand, and true-LRU bootCache work cleanly', () => {
  assert.equal(bareAddr('host-a/t42'), 't42');
  assert.equal(bareAddr('t7'), 't7');
  assert.equal(isGuiConfigCommand('/model'), true);
  assert.equal(isGuiConfigCommand('/settings'), true);
  assert.equal(isGuiConfigCommand('/plan'), false);

  const m = new Map();
  for (let i = 0; i < 210; i += 1) toggleBoundedMap(m, `k-${i}`, true, 200);
  assert.equal(m.size, 200);
  assert.equal(m.has('k-0'), false);
  assert.equal(m.has('k-209'), true);

  const view = { doriSourceFilter: 'direct', doriThreadKey: '' };
  const turns = [{ role: 'user', text: 'hi' }, { role: 'agent', text: 'hello' }];
  let doriCalls = 0;
  const filterFn = (list) => { doriCalls += 1; return list.slice(); };
  const first = resolveDoriFeedTurns(view, turns, filterFn);
  const second = resolveDoriFeedTurns(view, turns, filterFn);
  assert.equal(first, second);
  assert.equal(doriCalls, 1);
  view.doriSourceFilter = 'all';
  resolveDoriFeedTurns(view, turns, filterFn);
  assert.equal(doriCalls, 2);

  let actCalls = 0;
  const extractFn = (raw, last) => { actCalls += 1; return { raw, last }; };
  const a1 = resolveLiveActivityMemo(view, turns, 'screen-1', extractFn);
  const a2 = resolveLiveActivityMemo(view, turns, 'screen-1', extractFn);
  assert.equal(a1, a2);
  assert.equal(actCalls, 1);
  assert.equal(a1.last, 'hello');

  const hotScript = 'print("hot-lru-probe")';
  const b1 = encodeRemotePyBootstrap(hotScript);
  for (let i = 0; i < 60; i += 1) {
    encodeRemotePyBootstrap(`print("probe-${i}")`);
    if (i === 30) assert.equal(encodeRemotePyBootstrap(hotScript), b1);
  }
  assert.equal(encodeRemotePyBootstrap(hotScript), b1);
});
