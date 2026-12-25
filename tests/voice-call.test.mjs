import assert from 'node:assert/strict';
import test from 'node:test';
import {
  VOICE_CALL_KEY,
  buildVoiceBridgeDirective,
  buildVoiceHandoffPlan,
  callModeLabel,
  formatCallDuration,
  normalizeVoiceCallState,
  parseAgyVoiceState,
  parseVoiceCommand,
  pickLocalAgyBridge,
  resolveVoiceCallStrategy,
} from '../mods/chat-layout/lib/voice-call.js';
import {
  endVoiceCall,
  handleVoiceSlashCommand,
  startOrToggleCallMode,
  syncVoiceCallOnTargetSwitch,
  triggerSmartVoiceDictate,
} from '../mods/chat-layout/lib/voice-call-actions.js';
import { parseAgyScreenFooter } from '../mods/chat-layout/providers/agy-screen.js';

const LOCAL_AGY_1 = { address: 't1', name: 'Antigravity', spaceName: 'proj-a', state: 'live', agent: 'antigravity' };
const LOCAL_AGY_2 = { address: 't2', name: 'Antigravity', spaceName: 'proj-b', state: 'live', agent: 'antigravity' };
const REMOTE_AGY = { address: 'host-a/t9', machine: 'host-a', name: 'Antigravity', spaceName: 'remote-app', state: 'live', agent: 'antigravity' };
const DORI_TARGET = { address: 'dori://host-b', machine: 'host-b', name: 'Direct Bot', isDori: true, isAgent: true };
const CODEX_TARGET = { address: 't5', name: 'Codex', spaceName: 'proj-c', state: 'live', agent: 'codex' };

const makeFakeCx = () => {
  const pending = [];
  const cx = {
    notify() {},
    async sleep() {},
    spawn(fn) { pending.push(Promise.resolve().then(() => fn(cx))); },
    async flush() { while (pending.length) await pending.shift(); },
  };
  return cx;
};

test('parseVoiceCommand distinguishes live call, hangup, and dictation slash commands', () => {
  assert.deepEqual(parseVoiceCommand('/call'), { action: 'toggle-call' });
  assert.deepEqual(parseVoiceCommand('/voice live'), { action: 'toggle-call' });
  assert.deepEqual(parseVoiceCommand('/call stop'), { action: 'end-call' });
  assert.deepEqual(parseVoiceCommand('/hangup'), { action: 'end-call' });
  assert.deepEqual(parseVoiceCommand('/voice stop'), { action: 'end-call' });
  assert.deepEqual(parseVoiceCommand('/voice'), { action: 'dictate' });
  assert.deepEqual(parseVoiceCommand('/voice dictate'), { action: 'dictate' });
  assert.deepEqual(parseVoiceCommand('/record'), { action: 'dictate' });
  assert.equal(parseVoiceCommand('/plan build something'), null);
  assert.equal(parseVoiceCommand('hello /call'), null);
});

test('parseAgyVoiceState and parseAgyScreenFooter detect live voice and dictation cues on AGY screen', () => {
  assert.equal(parseAgyVoiceState('\x1b[32mVoice Live · F6 to stop\x1b[0m'), 'live');
  assert.equal(parseAgyVoiceState('Dictating into prompt (F5 to stop)'), 'dictating');
  assert.equal(parseAgyVoiceState('READY │ accept-edits · Gemini Neon'), null);
  const footer = parseAgyScreenFooter('ctx 42%\nGemini Live · listening\n● READY');
  assert.equal(footer.voiceState, 'live');
  assert.equal(footer.ctxPct, 42);
});

test('resolveVoiceCallStrategy routes local AGY to native F6, remote AGY to bridge or mic-serve, and Dori/non-AGY to local AGY bridge', () => {
  const live = [LOCAL_AGY_1, REMOTE_AGY, CODEX_TARGET];
  assert.equal(pickLocalAgyBridge(live), 't1');

  const loc = resolveVoiceCallStrategy(LOCAL_AGY_1, 'agy', { liveTerminals: live });
  assert.deepEqual(loc, { kind: 'agy-live', voiceOwnerAddress: 't1', needsBridge: false, needsMicServe: false, spawnBridge: false });

  const remBridge = resolveVoiceCallStrategy(REMOTE_AGY, 'agy', { liveTerminals: live, remoteMicServe: false });
  assert.equal(remBridge.kind, 'bridge-live');
  assert.equal(remBridge.voiceOwnerAddress, 't1');

  const remMic = resolveVoiceCallStrategy(REMOTE_AGY, 'agy', { liveTerminals: live, remoteMicServe: true });
  assert.deepEqual(remMic, { kind: 'remote-live', voiceOwnerAddress: 'host-a/t9', needsBridge: false, needsMicServe: true, spawnBridge: false });

  const doriStrat = resolveVoiceCallStrategy(DORI_TARGET, 'generic', { liveTerminals: live });
  assert.equal(doriStrat.kind, 'bridge-live');
  assert.equal(doriStrat.voiceOwnerAddress, 't1');
  assert.equal(doriStrat.spawnBridge, false);

  const noLocalAgy = resolveVoiceCallStrategy(DORI_TARGET, 'generic', { liveTerminals: [REMOTE_AGY, CODEX_TARGET] });
  assert.equal(noLocalAgy.kind, 'bridge-live');
  assert.equal(noLocalAgy.spawnBridge, true);
});

test('buildVoiceHandoffPlan enforces single-active-mic exclusion across AGY sessions and keeps bridge call continuous across non-AGY switches', () => {
  const live = [LOCAL_AGY_1, LOCAL_AGY_2, REMOTE_AGY, CODEX_TARGET];
  const p1 = buildVoiceHandoffPlan(null, LOCAL_AGY_1, 'agy', { liveTerminals: live, now: 1000 });
  assert.equal(p1.op, 'start');
  assert.equal(p1.stopOwnerAddress, '');
  assert.equal(p1.startOwnerAddress, 't1');

  // Switching to another local AGY must stop previous owner before starting new owner
  const p2 = buildVoiceHandoffPlan(p1.nextState, LOCAL_AGY_2, 'agy', { action: 'switch', liveTerminals: live, now: 2000 });
  assert.equal(p2.op, 'handoff');
  assert.equal(p2.stopOwnerAddress, 't1');
  assert.equal(p2.startOwnerAddress, 't2');

  // Calling Dori via bridge starts on local AGY t1; hopping to remote host-a/t9 keeps same bridge alive without dropping F6
  const pDori = buildVoiceHandoffPlan(null, DORI_TARGET, 'generic', {
    liveTerminals: live,
    doriInfo: { machine: 'host-b', inbox: '~/.dori/state/in.jsonl', outbox: '~/.dori/state/out.jsonl' },
    now: 3000,
  });
  assert.equal(pDori.op, 'start');
  assert.equal(pDori.startOwnerAddress, 't1');
  assert.match(pDori.bridgeDirective, /Direct Bot/);

  const pHop = buildVoiceHandoffPlan(pDori.nextState, REMOTE_AGY, 'agy', { action: 'switch', liveTerminals: live, now: 5000 });
  assert.equal(pHop.op, 'retarget-bridge');
  assert.equal(pHop.stopOwnerAddress, '');
  assert.equal(pHop.startOwnerAddress, '');
  assert.equal(pHop.nextState.startedAt, 3000);
  assert.match(pHop.bridgeDirective, /Voice Call Target Switched/);
  assert.match(pHop.bridgeDirective, /host-a\/t9/);

  // Toggling same active target hangs up cleanly
  const pHangup = buildVoiceHandoffPlan(pHop.nextState, REMOTE_AGY, 'agy', { action: 'toggle-call', liveTerminals: live });
  assert.equal(pHangup.op, 'hangup');
  assert.equal(pHangup.stopOwnerAddress, 't1');
  assert.equal(pHangup.nextState.active, false);

  // Toggling an AGY session that already has terminal-initiated native live voice stops it without falsely flipping active=true
  const pNativeStop = buildVoiceHandoffPlan(null, LOCAL_AGY_1, 'agy', { action: 'toggle-call', liveTerminals: live, screenVoice: 'live' });
  assert.equal(pNativeStop.op, 'hangup');
  assert.equal(pNativeStop.stopOwnerAddress, 't1');
  assert.equal(pNativeStop.nextState.active, false);
});

test('voice-call-actions drives native F6/F5 keys, single-mic auto-follow handoff, Dori bridge relay, and clean hangup', async () => {
  const store = new Map();
  const hcCalls = [];
  const notifications = [];
  const deps = {
    checking: () => false,
    shared: (k) => store.get(k),
    setShared: (k, v) => store.set(k, v),
    terminals: () => [LOCAL_AGY_1, LOCAL_AGY_2, CODEX_TARGET],
    notify: (n) => notifications.push(n),
    hc: async (args) => { hcCalls.push(args); return { code: 0, stdout: 'OK', stderr: '' }; },
  };
  const view = { transcripts: new Map(), refreshTranscript() {} };
  const cx = makeFakeCx();

  // 1. /call on local AGY t1 sends F6
  assert.equal(handleVoiceSlashCommand('/call', view, LOCAL_AGY_1, 'agy', cx, deps), true);
  await cx.flush();
  assert.deepEqual(hcCalls.at(-1), ['keys', 't1', 'f6']);
  assert.equal(normalizeVoiceCallState(store.get(VOICE_CALL_KEY)).active, true);
  assert.equal(normalizeVoiceCallState(store.get(VOICE_CALL_KEY)).voiceOwnerAddress, 't1');

  // 2. Auto-follow switch to local AGY t2 stops t1 then starts t2
  hcCalls.length = 0;
  assert.equal(syncVoiceCallOnTargetSwitch(view, LOCAL_AGY_2, 'agy', cx, deps), true);
  await cx.flush();
  assert.deepEqual(hcCalls, [['keys', 't1', 'f6'], ['keys', 't2', 'f6']]);
  assert.equal(normalizeVoiceCallState(store.get(VOICE_CALL_KEY)).voiceOwnerAddress, 't2');

  // 3. Auto-follow switch to Dori Direct routes through bridge with directive
  hcCalls.length = 0;
  assert.equal(syncVoiceCallOnTargetSwitch(view, DORI_TARGET, 'generic', cx, deps), true);
  await cx.flush();
  assert.equal(hcCalls[0][0], 'keys');
  assert.equal(hcCalls.some((c) => c[0] === 'send' && /Direct Bot/.test(c.at(-1))), true);

  // 4. Native F5 dictation on local AGY
  hcCalls.length = 0;
  triggerSmartVoiceDictate(view, LOCAL_AGY_1, 'agy', cx, deps);
  await cx.flush();
  assert.deepEqual(hcCalls, [['keys', 't1', 'f5']]);

  // 5. Hangup releases mic on current voice owner
  hcCalls.length = 0;
  endVoiceCall(view, cx, deps);
  await cx.flush();
  assert.equal(hcCalls[0][0], 'keys');
  assert.equal(hcCalls[0][2], 'f6');
  assert.equal(normalizeVoiceCallState(store.get(VOICE_CALL_KEY)).active, false);

  assert.equal(formatCallDuration(1000, 66000), '01:05');
  assert.equal(callModeLabel('bridge-live'), '제미나이 브리지');
  assert.match(buildVoiceBridgeDirective(CODEX_TARGET), /hc address: t5/);
  assert.ok(notifications.length >= 2);
});
