import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_FIRST_SEEN,
  ROOM_MAX_CONCURRENT,
  ROOM_TTL_IDLE_MS,
  ROOM_TTL_WORKING_MS,
  insertPersonaMention,
  movePersonaMentionSel,
  openPersonaEditor,
  recordTurnFirstSeen,
  refreshRoomSessions,
  selectProjectRoom,
  sendRoomMessage,
} from '../mods/chat-layout/lib/room-actions.js';

const makePersonas = () => new Map([
  ['m/t1', { address: 'm/t1', shortAddr: 't1', displayName: 'Nova', handle: 'nova', role: 'AGY', bio: 'Architect', includeContext: true, rawName: 'agy-1' }],
  ['m/t2', { address: 'm/t2', shortAddr: 't2', displayName: 'Sora', handle: 'sora', role: 'Codex', bio: '', includeContext: false, rawName: 'codex-1' }],
  ['m/t3', { address: 'm/t3', shortAddr: 't3', displayName: 'Kairo', handle: 'kairo', role: 'Shell', bio: '', includeContext: false, rawName: 'zsh-1' }],
]);

const makeSessions = () => [
  { address: 'm/t1', name: 'agy-1', status: 'working', isAgent: true, isLive: true, spaceName: 'demo', cwd: '/work/demo' },
  { address: 'm/t2', name: 'codex-1', status: 'idle', isAgent: true, isLive: true, spaceName: 'demo', cwd: '/work/demo' },
  { address: 'm/t3', name: 'zsh-1', status: 'idle', isAgent: false, isLive: true, spaceName: 'demo', cwd: '/work/demo' },
];

const makeView = (initialText = '') => {
  const view = {
    draft: initialText,
    attachments: [],
    nextMsgId: 1,
    lastAddr: 'room://sp-1',
    ta: {
      focused: false,
      range: null,
      value: () => view.draft,
      set_value: (v) => { view.draft = v; },
      set_selected_range: (r) => { view.ta.range = r; },
      focus: () => { view.ta.focused = true; },
    },
    focusedCalls: 0,
    scrolledCalls: 0,
    focusComposer: () => { view.focusedCalls += 1; },
    scrollToBottom: () => { view.scrolledCalls += 1; },
  };
  return view;
};

describe('recordTurnFirstSeen', () => {
  it('assigns monotonic timestamps, preserves existing keys across refreshes, and caps at 600', () => {
    const map = new Map();
    recordTurnFirstSeen(map, 'm/t1', [
      { text: 'first   turn' },
      { text: 'has timestamp', at: '2026-12-25T00:00:00.000Z' },
      { text: '   ' },
      { text: 'second turn' },
    ], 1000);
    assert.equal(map.size, 2);
    assert.equal(map.get('m/t1|first turn'), 1000);
    assert.equal(map.get('m/t1|second turn'), 1001);

    recordTurnFirstSeen(map, 'm/t1', [
      { text: 'first turn' },
      { text: 'third turn' },
    ], 5000);
    assert.equal(map.get('m/t1|first turn'), 1000);
    assert.equal(map.get('m/t1|third turn'), 5000);

    const overflow = Array.from({ length: MAX_FIRST_SEEN + 10 }, (_, i) => ({ text: `item-${i}` }));
    recordTurnFirstSeen(map, 'm/t2', overflow, 9000);
    assert.equal(map.size, MAX_FIRST_SEEN);
    assert.equal(map.has('m/t1|first turn'), false);
    assert.equal(map.has(`m/t2|item-${MAX_FIRST_SEEN + 9}`), true);
  });
});

describe('sendRoomMessage', () => {
  const roomTarget = { address: 'room://sp-1', spaceId: 'sp-1', isRoom: true };

  it('routes single @Nova with includeContext framing', async () => {
    const view = makeView('@Nova review the diff');
    const calls = [];
    const tasks = [];
    const timers = [];
    const cx = {
      notify: () => {},
      spawn: (fn) => { tasks.push(fn(cx)); },
      timer: { after: (ms, fn) => timers.push({ ms, fn }) },
    };
    const ok = sendRoomMessage(view, roomTarget, makeSessions(), makePersonas(), cx, {
      uploadAndSend: async (t, txt, files) => { calls.push({ addr: t.address, txt, files }); return { ok: true }; },
      nowHHMM: () => '12:34',
    });
    assert.equal(ok, true);
    assert.equal(view.draft, '');
    await Promise.all(tasks);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].addr, 'm/t1');
    assert.equal(calls[0].txt, '[To: Nova (AGY) — Architect]\nreview the diff');
    const entry = view.roomSentBySpace.get('sp-1')[0];
    assert.equal(entry.deliveryStatus, 'sent');
    assert.deepEqual(entry.recipients, ['m/t1']);
    assert.equal(timers.some((t) => t.ms === 500), true);
  });

  it('routes multi @Nova @Sora and @all broadcast with per-persona framing', async () => {
    const view = makeView('@Nova @Sora sync up');
    const calls = [];
    const tasks = [];
    const cx = { notify: () => {}, spawn: (fn) => { tasks.push(fn(cx)); } };
    sendRoomMessage(view, roomTarget, makeSessions(), makePersonas(), cx, {
      uploadAndSend: async (t, txt) => { calls.push({ addr: t.address, txt }); return { ok: true }; },
    });
    await Promise.all(tasks);
    assert.deepEqual(calls.map((c) => c.addr), ['m/t1', 'm/t2']);
    assert.equal(calls[0].txt, '[To: Nova (AGY) — Architect]\nsync up');
    assert.equal(calls[1].txt, 'sync up');

    const bcastView = makeView('@all status check');
    const bCalls = [];
    const bTasks = [];
    const bCx = { notify: () => {}, spawn: (fn) => { bTasks.push(fn(bCx)); } };
    sendRoomMessage(bcastView, roomTarget, makeSessions(), makePersonas(), bCx, {
      uploadAndSend: async (t, txt) => { bCalls.push({ addr: t.address, txt }); return { ok: true }; },
    });
    await Promise.all(bTasks);
    assert.deepEqual(bCalls.map((c) => c.addr), ['m/t1', 'm/t2']);
  });

  it('keeps draft intact when recipient mode is none', () => {
    const view = makeView('ambiguous message');
    const notices = [];
    let notified = 0;
    const cx = { notify: () => { notified += 1; }, spawn: () => { throw new Error('should not spawn'); } };
    const ok = sendRoomMessage(view, roomTarget, makeSessions(), makePersonas(), cx, {
      notify: (n) => notices.push(n),
    });
    assert.equal(ok, false);
    assert.equal(view.draft, 'ambiguous message');
    assert.equal(view.roomNeedRecipientHint, true);
    assert.equal(notices.length, 1);
    assert.equal(notified, 1);
  });

  it('restores draft on total failure and marks partial failure when one recipient fails', async () => {
    const viewFail = makeView('@Nova @Sora deploy');
    viewFail.attachments = [{ id: 1, path: '/tmp/a.png' }];
    const sharedWrites = [];
    const notices = [];
    const tasks = [];
    const cx = { notify: () => {}, spawn: (fn) => { tasks.push(fn(cx)); } };
    sendRoomMessage(viewFail, roomTarget, makeSessions(), makePersonas(), cx, {
      uploadAndSend: async (_t, _txt, _f, temp) => { temp.error = 'boom'; return { ok: false }; },
      notify: (n) => notices.push(n),
      setShared: (k, v) => sharedWrites.push({ k, v }),
    });
    await Promise.all(tasks);
    const failEntry = viewFail.roomSentBySpace.get('sp-1')[0];
    assert.equal(failEntry.deliveryStatus, 'error');
    assert.equal(viewFail.draft, '@Nova @Sora deploy');
    assert.equal(viewFail.attachments.length, 1);
    assert.equal(viewFail.draftsByAddr.get('room://sp-1'), '@Nova @Sora deploy');
    assert.equal(notices.some((n) => n.level === 'error'), true);
    assert.equal(sharedWrites.length > 0, true);

    const viewPart = makeView('@Nova @Sora deploy');
    viewPart.roomReplyTarget = { address: 'm/t1' };
    const pTasks = [];
    const pNotices = [];
    const pCx = { notify: () => {}, spawn: (fn) => { pTasks.push(fn(pCx)); } };
    sendRoomMessage(viewPart, roomTarget, makeSessions(), makePersonas(), pCx, {
      uploadAndSend: async (t, _txt, _f, temp) => {
        if (t.address === 'm/t2') { temp.error = 'offline'; return { ok: false }; }
        return { ok: true };
      },
      notify: (n) => pNotices.push(n),
    });
    await Promise.all(pTasks);
    const partEntry = viewPart.roomSentBySpace.get('sp-1')[0];
    assert.equal(partEntry.deliveryStatus, 'partial');
    assert.match(partEntry.error, /Sora: offline/);
    assert.equal(viewPart.roomReplyTarget, null);
    assert.equal(pNotices.some((n) => n.level === 'warning'), true);
  });
});

describe('refreshRoomSessions', () => {
  it('enforces concurrency <= 3, prioritizes blocked/working, respects TTL and force, and never mutates scalar readingAddr', async () => {
    const view = { readingAddr: 'keep-me', probingAddr: 'keep-probe' };
    const sessions = [
      { address: 'm/i1', status: 'idle', program: { key: 'zsh' } },
      { address: 'm/w1', status: 'working', program: { key: 'agy' } },
      { address: 'm/b1', status: 'blocked', program: { key: 'codex' } },
      { address: 'm/i2', status: 'idle', program: { key: 'agy' } },
      { address: 'm/w2', status: 'working', program: { key: 'codex' } },
    ];
    let maxReading = 0;
    let maxProbing = 0;
    const readOrder = [];
    const probed = [];
    const tasks = [];
    let notifyCount = 0;
    const cx = {
      notify: () => { notifyCount += 1; },
      spawn: (fn) => {
        maxReading = Math.max(maxReading, view._roomReading.size);
        tasks.push(fn(cx));
      },
    };
    const deps = {
      hc: async (args) => {
        readOrder.push(args[3]);
        maxReading = Math.max(maxReading, view._roomReading.size);
        return { code: 0, stdout: 'Hello from agent' };
      },
      detectProvider: (s) => s.program?.key || 'generic',
      probeProvider: async (s) => {
        maxProbing = Math.max(maxProbing, view._roomProbing.size);
        probed.push(s.address);
        return { provider: s.program.key, turns: [{ role: 'agent', text: 'Native turn' }] };
      },
      nowHHMM: () => '10:00',
    };

    refreshRoomSessions(view, cx, sessions, deps, false);
    assert.equal(tasks.length, ROOM_MAX_CONCURRENT);
    assert.equal(maxReading <= ROOM_MAX_CONCURRENT, true);
    assert.deepEqual(readOrder, ['m/b1', 'm/w1', 'm/w2']);
    await Promise.all(tasks);
    assert.equal(maxProbing <= ROOM_MAX_CONCURRENT, true);
    assert.equal(view.readingAddr, 'keep-me');
    assert.equal(view.probingAddr, 'keep-probe');
    assert.equal(view._roomReading.size, 0);
    assert.equal(view._roomProbing.size, 0);
    assert.equal(view.nativeData.get('m/b1')?.provider, 'codex');
    assert.equal(view._roomFirstSeen.has('m/b1|Hello from agent'), true);
    assert.equal(view._roomFirstSeen.has('m/b1|Native turn'), true);
    assert.equal(notifyCount, 3);

    // TTL skip: m/b1, m/w1, m/w2 were just read, so next non-force call only picks m/i1 and m/i2
    readOrder.length = 0;
    const tasks2 = [];
    const cx2 = { notify: () => {}, spawn: (fn) => { tasks2.push(fn(cx2)); } };
    refreshRoomSessions(view, cx2, sessions, deps, false);
    await Promise.all(tasks2);
    assert.deepEqual(readOrder, ['m/i1', 'm/i2']);

    // TTL skip: immediate third call reads 0 sessions
    const tasks3 = [];
    refreshRoomSessions(view, { notify: () => {}, spawn: (fn) => tasks3.push(fn()) }, sessions, deps, false);
    assert.equal(tasks3.length, 0);

    // Simulate working TTL elapsed on m/w1 while idle TTL has not elapsed on m/i1
    assert.equal(ROOM_TTL_WORKING_MS, 4000);
    assert.equal(ROOM_TTL_IDLE_MS, 12000);
    view._roomLastReadAt.set('m/w1', Date.now() - ROOM_TTL_WORKING_MS - 10);
    readOrder.length = 0;
    const tasks4 = [];
    const cx4 = { notify: () => {}, spawn: (fn) => { tasks4.push(fn(cx4)); } };
    refreshRoomSessions(view, cx4, sessions, deps, false);
    await Promise.all(tasks4);
    assert.deepEqual(readOrder, ['m/w1']);

    // Force override reads top 3 regardless of TTL
    readOrder.length = 0;
    const tasks5 = [];
    const cx5 = { notify: () => {}, spawn: (fn) => { tasks5.push(fn(cx5)); } };
    refreshRoomSessions(view, cx5, sessions, deps, true);
    await Promise.all(tasks5);
    assert.equal(readOrder.length, ROOM_MAX_CONCURRENT);
  });
});

describe('openPersonaEditor, selectProjectRoom & mention helpers', () => {
  it('opens persona-editor dialog overlay with expected payload shape', () => {
    let payload = null;
    openPersonaEditor(
      { address: 'm/t1', name: 'agy-1', status: 'working', spaceName: 'demo', machine: 'm', cwd: '/w', folder: 'w' },
      { address: 'm/t1', shortAddr: 't1', rawName: 'agy-1', role: 'AGY' },
      { openOverlay: (p) => { payload = p; } },
    );
    assert.deepEqual(payload, {
      mod: 'chat-layout',
      kind: 'dialog',
      width: 480,
      height: 560,
      props: {
        role: 'persona-editor',
        address: 'm/t1',
        shortAddr: 't1',
        rawName: 'agy-1',
        roleHint: 'AGY',
        runtime: '',
        provider: '',
        sessionTitle: '',
        program: null,
        status: 'working',
        spaceName: 'demo',
        machine: 'm',
        cwd: '/w',
        folder: 'w',
      },
    });
  });

  it('selects project room and resets filter state', () => {
    const view = { roomFilterPersonaAddr: 'm/t1' };
    const calls = [];
    let pulsed = null;
    let notified = 0;
    selectProjectRoom(view, { id: 'sp-9', active: false }, { notify: () => { notified += 1; } }, {
      setShared: (k, v) => calls.push(['shared', k, v]),
      run: (cmd, arg) => calls.push(['run', cmd, arg]),
      TARGET_KEY: 'target.key',
      emitFeedPulse: (addr, opts) => { pulsed = { addr, opts }; },
    });
    assert.deepEqual(calls, [
      ['shared', 'target.key', 'room://sp-9'],
      ['run', 'space.select', { id: 'sp-9' }],
      ['run', 'layout.hide', { id: 'thread' }],
      ['run', 'layout.show', { id: 'feed' }],
    ]);
    assert.deepEqual(pulsed, { addr: 'room://sp-9', opts: { focus: true } });
    assert.equal(view.roomFilterPersonaAddr, '');
    assert.equal(notified, 1);
  });

  it('moves persona mention selection and splices mention at cursor', () => {
    const view = makeView('hello @no world');
    view.personaMentionManualOpen = true;
    view.roomNeedRecipientHint = true;
    const items = Array.from({ length: 10 }, (_, i) => ({ handle: `p${i}` }));
    let notified = 0;
    const cx = { notify: () => { notified += 1; } };
    movePersonaMentionSel(view, items, -1, cx);
    assert.equal(view.personaMentionSel, 9);
    assert.equal(view.personaMentionTop, 2);

    insertPersonaMention(view, { open: true, startIndex: 6, endIndex: 9 }, { handle: 'nova' }, cx);
    assert.equal(view.draft, 'hello @nova world');
    assert.deepEqual(view.ta.range, { start: 12, end: 12 });
    assert.equal(view.personaMentionManualOpen, false);
    assert.equal(view.personaMentionSel, 0);
    assert.equal(view.roomNeedRecipientHint, false);
    assert.equal(view.ta.focused, true);
    assert.equal(notified, 2);
  });
});
