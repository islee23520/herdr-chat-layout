import { TARGET_KEY } from './channels.js';
import { clearSessionDraft, publishDraftMap, saveSessionAttachments, saveSessionDraft, updateActiveDraft } from './draft-sync.js';
import { nowHHMM } from './format.js';
import { formatPersonaOutboundText } from './personas.js';
import { consumeComposerQuote, setComposerQuote } from './quote-reply.js';
import { makeRoomAddress, resolveRoomRecipients, roomSentKey, splicePersonaMention } from './project-room.js';
import { publishSessionDuty } from './session-duty.js';
import { parseScreenTranscript } from './transcript.js';

export const ROOM_MAX_CONCURRENT = 3;
export const ROOM_TTL_WORKING_MS = 4000;
export const ROOM_TTL_IDLE_MS = 12000;
export const MAX_FIRST_SEEN = 600;
const MENTION_MAX_ROWS = 8;

const hasValidAt = (at) => (typeof at === 'number' && Number.isFinite(at) && at > 0)
  || (typeof at === 'string' && at.trim() !== '' && (/^\d+(?:\.\d+)?$/.test(at.trim()) ? Number(at) > 0 : Number.isFinite(Date.parse(at))));

export const recordTurnFirstSeen = (firstSeenMap, addr, turns = [], nowMs = Date.now()) => {
  if (!(firstSeenMap instanceof Map) || !addr || !Array.isArray(turns)) return firstSeenMap;
  let offset = 0;
  for (const turn of turns) {
    if (!turn || hasValidAt(turn.at)) continue;
    const norm = String(turn.text || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!norm) continue;
    const key = `${addr}|${norm}`;
    if (!firstSeenMap.has(key)) { firstSeenMap.set(key, nowMs + offset); offset += 1; }
  }
  while (firstSeenMap.size > MAX_FIRST_SEEN) {
    const oldest = firstSeenMap.keys().next().value;
    if (oldest === undefined) break;
    firstSeenMap.delete(oldest);
  }
  return firstSeenMap;
};

const sessionPriority = (s) => (s?.status === 'blocked' ? 0 : s?.status === 'working' ? 1 : 2);
const liveKidsFor = (addr, s, deps) => (
  typeof deps.terminals === 'function' && typeof deps.collectLiveChildren === 'function' && typeof deps.describeSubTerminal === 'function'
    ? deps.collectLiveChildren(addr, deps.terminals().filter((tm) => tm.state === 'live')).map((tm) => deps.describeSubTerminal(tm, s))
    : []
);
const setComposerValue = (view, value, range = null) => {
  view.syncingDraft = true;
  try { view.ta?.set_value?.(value); if (range) view.ta?.set_selected_range?.(range); } finally { view.syncingDraft = false; }
};
const ensureMap = (obj, k) => (obj[k] instanceof Map ? obj[k] : (obj[k] = new Map()));
const ensureSet = (obj, k) => (obj[k] instanceof Set ? obj[k] : (obj[k] = new Set()));

export const refreshRoomSessions = (view, cx, sessions = [], deps = {}, force = false) => {
  if (!view || deps.checking?.() || deps.visible === false || !cx?.spawn || !Array.isArray(sessions) || !sessions.length) return;
  const reading = ensureSet(view, '_roomReading'), probing = ensureSet(view, '_roomProbing');
  const lastRead = ensureMap(view, '_roomLastReadAt'), firstSeen = ensureMap(view, '_roomFirstSeen');
  const transcripts = ensureMap(view, 'transcripts'), nativeData = ensureMap(view, 'nativeData');
  const now = Date.now(), parseFn = deps.parseScreenTranscript || parseScreenTranscript, hhmmFn = deps.nowHHMM || nowHHMM;
  const eligible = sessions
    .filter((s) => s?.address && !reading.has(s.address) && (force || now - (lastRead.get(s.address) || 0) >= (s.status === 'working' ? ROOM_TTL_WORKING_MS : ROOM_TTL_IDLE_MS)))
    .sort((a, b) => sessionPriority(a) - sessionPriority(b));

  for (const s of eligible.slice(0, Math.max(0, ROOM_MAX_CONCURRENT - reading.size))) {
    const addr = s.address;
    reading.add(addr);
    lastRead.set(addr, now);
    cx.spawn(async (nextCx) => {
      const notifyCx = nextCx || cx, prev = transcripts.get(addr);
      let raw = prev?.raw || '', readOk = false;
      try {
        try {
          const res = await deps.hc?.(['read', '--lines', '120', addr]);
          raw = res?.stdout || '';
          readOk = res?.code === 0;
          const turns = readOk ? parseFn(raw) : (prev?.turns || []);
          if (readOk) { recordTurnFirstSeen(firstSeen, addr, turns); deps.ensureTurnImages?.(view, notifyCx, turns, addr, s.cwd || null); }
          const trEntry = { raw, turns, updatedAt: hhmmFn(), error: readOk ? null : String(res?.stderr || `hc read exited with ${res?.code}`).trim(), loading: false };
          transcripts.set(addr, trEntry);
          if (readOk && deps.shared && deps.setShared) publishSessionDuty(s, nativeData.get(addr) || null, trEntry, deps);
        } catch (err) {
          transcripts.set(addr, { raw: prev?.raw || '', turns: prev?.turns || [], updatedAt: hhmmFn(), error: String(err?.message || err), loading: false });
        } finally { reading.delete(addr); }
        const prov = deps.detectProvider?.(s) || 'generic';
        if (prov !== 'generic' && typeof deps.probeProvider === 'function' && !probing.has(addr) && probing.size < ROOM_MAX_CONCURRENT) {
          probing.add(addr);
          try {
            const next = await deps.probeProvider(s, raw, liveKidsFor(addr, s, deps));
            if (next) {
              if (Array.isArray(next.turns) && next.turns.length) recordTurnFirstSeen(firstSeen, addr, next.turns);
              nativeData.set(addr, next);
              if (deps.shared && deps.setShared) publishSessionDuty(s, next, transcripts.get(addr) || null, deps);
              deps.onRoomNativeUpdated?.(s, next);
            }
          } finally { probing.delete(addr); }
        } else if (readOk && prov !== 'generic' && nativeData.has(addr) && typeof deps.mergeProviderState === 'function') {
          const merged = deps.mergeProviderState(prov, nativeData.get(addr), raw, liveKidsFor(addr, s, deps));
          nativeData.set(addr, merged);
          if (deps.shared && deps.setShared) publishSessionDuty(s, merged, transcripts.get(addr) || null, deps);
        }
      } finally { notifyCx?.notify?.(); }
    });
  }
};

export const sendRoomMessage = (view, roomTarget, sessions = [], personaMap = new Map(), cx, deps = {}) => {
  if (!view || view.sending || !roomTarget?.spaceId) return false;
  const files = [...(view.attachments || [])];
  if (files.some((a) => a?.pending)) return false;
  const rawVal = typeof view.ta?.value === 'function' ? view.ta.value() : view.draft;
  const rawText = String(rawVal || '').trim();
  if (!rawText && !files.length) return false;
  const res = resolveRoomRecipients({ text: rawText, sessions, personaMap, replyTargetAddr: view.roomReplyTarget?.address || '', defaultTargetAddr: view.roomDefaultTargetAddr || '' });
  if (res.mode === 'none' || res.targets.length === 0) {
    deps.notify?.({ title: '수신자 선택 필요', body: '상단에서 에이전트 탭을 선택하거나 메시지에 @이름 / @all을 입력하세요.', level: 'warning' });
    view.roomNeedRecipientHint = true;
    cx?.notify?.();
    return false;
  }
  const { quote: activeQuote, text: quotedPayload } = consumeComposerQuote(view, roomTarget.address, res.cleanText || rawText);
  const text = activeQuote ? quotedPayload : rawText;

  setComposerValue(view, '');
  Object.assign(view, { draft: '', attachments: [], roomNeedRecipientHint: false, slashManualOpen: false, slashDismissedAt: null, mentionManualOpen: false, personaMentionManualOpen: false, personaMentionDismissedAt: null, fileManualOpen: false, fileDismissedAt: null });
  (deps.clearSessionDraft || clearSessionDraft)(view, roomTarget.address, { setShared: deps.setShared });
  const sendToken = (view._sendSeq = (view._sendSeq || 0) + 1);
  view.sending = true;
  cx?.timer?.after?.(10000, (wCx) => { if (view.sending && view._sendSeq === sendToken) { view.sending = false; wCx?.notify?.(); } });
  view.forceRefreshUntil = Date.now() + 8000;
  const sentMap = ensureMap(view, 'roomSentBySpace');
  if (!Number.isInteger(view.nextMsgId)) view.nextMsgId = 1;
  const payloadText = activeQuote ? quotedPayload : (res.cleanText || rawText);
  const entry = {
    id: view.nextMsgId++, spaceId: roomTarget.spaceId, text, cleanText: payloadText,
    recipients: res.targets.map((s) => s.address),
    recipientNames: res.targets.map((s) => personaMap?.get?.(s.address)?.displayName || s.name || s.address),
    matchedHandles: res.matchedHandles, at: new Date().toISOString(), time: (deps.nowHHMM || nowHHMM)(),
    tsMs: Date.now(), deliveryStatus: 'sending', error: '', results: [],
  };
  const sentKey = roomSentKey(roomTarget);
  sentMap.set(sentKey, [...(sentMap.get(sentKey) || []).slice(-29), entry]);
  cx?.notify?.();
  view.scrollToBottom?.(cx, true);

  const runDispatch = async (nextCx) => {
    try {
      const results = await Promise.all(res.targets.map(async (tSession) => {
        const persona = personaMap?.get?.(tSession.address), name = persona?.displayName || tSession.name || tSession.address;
        const tempEntry = { status: 'sending', error: null };
        try {
          const r = await deps.uploadAndSend(tSession, formatPersonaOutboundText(payloadText, persona), files, tempEntry, { force: true, hcFn: deps.hc, notifyFn: () => {} });
          return { address: tSession.address, name, ok: Boolean(r?.ok), error: tempEntry.error || (r?.ok ? '' : 'send failed') };
        } catch (err) {
          return { address: tSession.address, name, ok: false, error: String(err?.message || err) };
        }
      }));
      entry.results = results;
      const okCount = results.filter((r) => r.ok).length;
      const errMsg = results.filter((r) => !r.ok).map((r) => `${r.name}: ${r.error}`).join('; ');
      if (okCount === results.length) entry.deliveryStatus = 'sent';
      else if (okCount > 0) { entry.deliveryStatus = 'partial'; entry.error = errMsg; deps.notify?.({ title: '일부 수신자 전송 실패', body: errMsg, level: 'warning' }); }
      else {
        entry.deliveryStatus = 'error';
        entry.error = errMsg || '전송 실패';
        if (activeQuote) setComposerQuote(view, roomTarget.address, activeQuote);
        setComposerValue(view, rawText);
        Object.assign(view, { draft: rawText, attachments: files });
        (deps.saveSessionDraft || saveSessionDraft)(ensureMap(view, 'draftsByAddr'), roomTarget.address, rawText);
        (deps.saveSessionAttachments || saveSessionAttachments)(ensureMap(view, 'attachmentsByAddr'), roomTarget.address, files);
        (deps.publishDraftMap || publishDraftMap)(view.draftsByAddr, deps.setShared);
        deps.notify?.({ title: '메시지 전송 실패', body: entry.error, level: 'error' });
      }
      if (okCount > 0) { view.roomReplyTarget = null; nextCx?.timer?.after?.(500, (tCx) => deps.refreshRoom?.(tCx, true)); }
    } finally {
      view.sending = false; view.focusComposer?.(nextCx, true); nextCx?.notify?.(); view.scrollToBottom?.(nextCx, true);
    }
  };
  if (typeof cx?.spawn === 'function') { cx.spawn(runDispatch); return true; }
  return runDispatch(cx).then(() => true);
};

export const openPersonaEditor = (session, persona, { openOverlay } = {}) => openOverlay?.({
  mod: 'chat-layout', kind: 'dialog', width: 480, height: 560,
  props: {
    role: 'persona-editor', address: session?.address || persona?.address || '',
    shortAddr: persona?.shortAddr || '', rawName: persona?.rawName || session?.name || '',
    roleHint: persona?.role || '', runtime: persona?.runtime || '', provider: persona?.provider || '',
    sessionTitle: persona?.sessionTitle || persona?.duty || '', program: session?.program || persona?.program || null,
    status: session?.status || 'idle', spaceName: session?.spaceName || '',
    machine: session?.machine || null, cwd: session?.cwd || '', folder: session?.folder || '',
  },
});

export const warmWorkspaceSessionDuties = (view, cx, sessions = [], deps = {}) => {
  if (!view || deps.checking?.() || !Array.isArray(sessions) || !sessions.length) return;
  const dutyMap = deps.shared?.('chat-layout.session-duties') || {};
  for (const s of sessions) {
    if (s?.address && !dutyMap[s.address]) publishSessionDuty(s, view.nativeData?.get?.(s.address) || null, view.transcripts?.get?.(s.address) || null, deps);
  }
  const unprobed = sessions.filter((s) => s?.address && !s.isSubAgent && !view.nativeData?.has?.(s.address) && !view._roomProbing?.has?.(s.address));
  if (!unprobed.length) return;
  refreshRoomSessions(view, cx, unprobed, deps, false);
  const pass = (view._warmPasses || 0) + 1;
  if (unprobed.length > ROOM_MAX_CONCURRENT && pass < 5 && cx?.timer?.after) {
    view._warmPasses = pass;
    cx.timer.after(1800, (nextCx) => warmWorkspaceSessionDuties(view, nextCx || cx, sessions, deps));
  }
};

export const selectProjectRoom = (view, space, cx, { setShared, shared, layout, run, TARGET_KEY: targetKey = TARGET_KEY, emitFeedPulse, workspaceCwd = '', switchWorkspaceLayout } = {}) => {
  if (!space?.id) return;
  const addr = makeRoomAddress(space.id, workspaceCwd);
  if (typeof switchWorkspaceLayout === 'function' && typeof layout === 'function') {
    switchWorkspaceLayout({ spaceId: space.id, workspaceCwd, defaultRoomAddr: addr, layout, run, shared, setShared, cx, view, spaceActive: Boolean(space.active) });
    return;
  }
  setShared?.(targetKey, addr);
  if (!space.active) run?.('space.select', { id: space.id });
  run?.('layout.hide', { id: 'thread' });
  run?.('layout.show', { id: 'feed' });
  emitFeedPulse?.(addr, { focus: true });
  if (view) view.roomFilterPersonaAddr = '';
  cx?.notify?.();
};

export const movePersonaMentionSel = (view, items, delta, cx) => {
  const n = items?.length || 0;
  if (!view || !n) return;
  const cur = Number.isInteger(view.personaMentionSel) ? view.personaMentionSel : 0;
  view.personaMentionSel = (cur + delta + n) % n;
  const top = Number.isInteger(view.personaMentionTop) ? view.personaMentionTop : 0;
  if (view.personaMentionSel < top) view.personaMentionTop = view.personaMentionSel;
  else if (view.personaMentionSel >= top + MENTION_MAX_ROWS) view.personaMentionTop = view.personaMentionSel - MENTION_MAX_ROWS + 1;
  cx?.notify?.();
};

export const insertPersonaMention = (view, det, candidate, cx, { updateActiveDraft: updateDraft = updateActiveDraft, setShared } = {}) => {
  if (!view || !candidate) return;
  const baseDraft = String(view.draft || (typeof view.ta?.value === 'function' ? view.ta.value() : '') || '');
  const { text: next, cursor: nextCur } = splicePersonaMention(baseDraft, det, candidate);
  setComposerValue(view, next, { start: nextCur, end: nextCur });
  updateDraft?.(view, view.lastAddr, next, { setShared });
  Object.assign(view, { personaMentionManualOpen: false, personaMentionDismissedAt: null, personaMentionSel: 0, personaMentionTop: 0, roomNeedRecipientHint: false });
  view.ta?.focus?.();
  cx?.notify?.();
};
