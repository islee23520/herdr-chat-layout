import {
  GONOW_ATTR_KEY,
  extractOutboxRepliesForSession,
  formatSessionAgentLabel,
  makeAttributionEvent,
  persistAttributionStore,
  reconcileSessionAttributions,
} from './gonow-attribution.js';
import { DORI_FEED_KEY } from './channels.js';
import { DORI_INFO_KEY } from './dori-state.js';

export const parseDoriSummonCommand = (rawText, doriInfo = null) => {
  const text = String(rawText ?? '').trim();
  if (!text.startsWith('@')) return null;
  const m = text.match(/^@([^\s@]+)(?:\s+([\s\S]+))?$/);
  if (!m) return null;
  const handle = String(m[1] || '').trim();
  const prompt = String(m[2] || '').trim();
  if (!handle || !prompt) return null;
  const low = handle.toLowerCase();
  const custom = String(doriInfo?.name || doriInfo?.label || '').trim().toLowerCase().replace(/\s+/g, '');
  const matches = low === 'dori' || low === '도리' || low === '고나우' || low === 'gonow' || low === 'direct' || (Boolean(custom) && low === custom);
  if (!matches) return null;
  return { handle, prompt };
};

export const buildDoriSummonBridgeText = ({ target, prompt, turns = [] }) => {
  const scope = [target?.spaceName || target?.workspace || target?.name || target?.address || '', target?.machine || ''].filter(Boolean).join(' · ');
  const recent = (Array.isArray(turns) ? turns : []).slice(-4)
    .map((tn) => {
      const txt = String(tn?.text || '').trim().replace(/\s+/g, ' ');
      if (!txt) return '';
      return `${tn.role === 'user' ? 'User' : 'Agent'}: ${txt.slice(0, 140)}`;
    })
    .filter(Boolean)
    .join(' | ');
  const lines = [`[세션 합류 · ${scope || 'session'}]`];
  if (recent) lines.push(`최근 맥락: ${recent.slice(0, 420)}`);
  lines.push(`요청: ${String(prompt || '').trim()}`);
  return lines.join('\n');
};

const readSharedBySession = (deps = {}) => {
  try {
    const raw = deps.shared?.(GONOW_ATTR_KEY);
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
};

const writeSharedSession = (sessionAddr, list, deps = {}) => {
  try {
    const nextStore = { ...readSharedBySession(deps), [sessionAddr]: list };
    deps.setShared?.(GONOW_ATTR_KEY, nextStore);
    if (deps.appHome && deps.fs) persistAttributionStore(nextStore, { appHome: deps.appHome, fs: deps.fs });
  } catch {}
};

export const appendDoriSummonTurn = (view, sessionAddr, turn, deps = {}) => {
  if (!view || !sessionAddr || !turn) return;
  if (!(view.doriSummonTurns instanceof Map)) view.doriSummonTurns = new Map();
  const prev = view.doriSummonTurns.get(sessionAddr) || readSharedBySession(deps)[sessionAddr] || [];
  const invId = String(turn.invocationId || `inv_${Date.now().toString(36)}_${prev.length + 1}`);
  const kind = turn.kind || (turn.role === 'user' ? 'user-call' : 'gonow-reply');
  const doriId = turn.senderId || 'dori://local';
  const ev = makeAttributionEvent({
    ...turn,
    invocationId: invId,
    sessionAddress: sessionAddr,
    kind,
    fromRole: turn.fromRole || (kind === 'user-call' ? 'owner' : (kind === 'agent-to-gonow' ? 'session-agent' : 'gonow')),
    toRole: turn.toRole || (kind === 'user-call' ? 'gonow' : (kind === 'gonow-to-agent' ? 'session-agent' : (kind === 'agent-to-gonow' ? 'gonow' : 'owner'))),
    senderId: turn.senderId || (kind === 'user-call' ? 'owner' : (kind === 'agent-to-gonow' ? sessionAddr : doriId)),
    recipientId: turn.recipientId || (kind === 'user-call' ? doriId : (kind === 'gonow-to-agent' ? sessionAddr : (kind === 'agent-to-gonow' ? doriId : 'owner'))),
    senderLabel: turn.senderLabel || turn.sender || (kind === 'user-call' ? 'You' : 'Direct Bot'),
    recipientLabel: turn.recipientLabel || (kind === 'user-call' ? 'Direct Bot' : 'You'),
    seq: turn.seq || (prev.length + 1),
  });
  const next = reconcileSessionAttributions({ sessionAddress: sessionAddr, existing: prev, incoming: [ev] });
  view.doriSummonTurns.set(sessionAddr, next);
  writeSharedSession(sessionAddr, next, deps);
  return ev;
};

export const getDoriSummonTurns = (view, sessionAddr, deps = {}) => {
  if (!sessionAddr) return [];
  const local = (view?.doriSummonTurns instanceof Map ? view.doriSummonTurns.get(sessionAddr) : null) || [];
  const persisted = readSharedBySession(deps)[sessionAddr] || [];
  let base = reconcileSessionAttributions({ sessionAddress: sessionAddr, existing: persisted, incoming: local });
  if (base.length === 0) return [];
  const feedTurns = deps.shared?.(DORI_FEED_KEY)?.turns || [];
  const doriInfo = deps.shared?.(DORI_INFO_KEY) || null;
  const replies = extractOutboxRepliesForSession({ sessionAddress: sessionAddr, existing: base, doriTurns: feedTurns, doriInfo });
  if (replies.length > 0) {
    base = reconcileSessionAttributions({ sessionAddress: sessionAddr, existing: base, incoming: replies });
    if (view?.doriSummonTurns instanceof Map) view.doriSummonTurns.set(sessionAddr, base);
  }
  return base;
};

export const recordGonowAgentDelegation = (view, { target, doriInfo, invocationId, promptPreview, text }, deps = {}) => {
  if (!view || !target?.address || !invocationId || !text) return null;
  const doriId = doriInfo?.machine ? `dori://${doriInfo.machine}` : 'dori://local';
  const doriName = String(doriInfo?.label || doriInfo?.name || 'Direct Bot');
  return appendDoriSummonTurn(view, target.address, {
    invocationId,
    kind: 'gonow-to-agent',
    fromRole: 'gonow',
    toRole: 'session-agent',
    senderId: doriId,
    recipientId: target.address,
    senderLabel: doriName,
    recipientLabel: formatSessionAgentLabel(target),
    replyToId: invocationId,
    promptPreview,
    text,
  }, deps);
};

export const recordAgentResultToGonow = (view, { target, doriInfo, invocationId, promptPreview, text }, deps = {}) => {
  if (!view || !target?.address || !invocationId || !text) return null;
  const doriId = doriInfo?.machine ? `dori://${doriInfo.machine}` : 'dori://local';
  const doriName = String(doriInfo?.label || doriInfo?.name || 'Direct Bot');
  return appendDoriSummonTurn(view, target.address, {
    invocationId,
    kind: 'agent-to-gonow',
    fromRole: 'session-agent',
    toRole: 'gonow',
    senderId: target.address,
    recipientId: doriId,
    senderLabel: formatSessionAgentLabel(target),
    recipientLabel: doriName,
    replyToId: invocationId,
    promptPreview,
    text,
  }, deps);
};

export const dispatchDoriSummon = ({ view, target, doriInfo, text, files, summon, cx, sendDoriMessage, exec, hc, shared, setShared, appHome, fs }) => {
  const deps = { shared, setShared, appHome, fs };
  const doriName = String(doriInfo?.label || doriInfo?.name || 'Direct Bot');
  const doriId = doriInfo?.machine ? `dori://${doriInfo.machine}` : 'dori://local';
  const invocationId = `herdr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  appendDoriSummonTurn(view, target.address, {
    id: `${invocationId}:user-call`,
    invocationId,
    kind: 'user-call',
    fromRole: 'owner',
    toRole: 'gonow',
    senderId: 'owner',
    recipientId: doriId,
    senderLabel: 'You',
    recipientLabel: doriName,
    replyToId: invocationId,
    promptPreview: summon.prompt,
    text,
  }, deps);
  view.sending = true;
  cx.notify();
  view.scrollToBottom(cx, true);
  const recentTurns = view.transcripts?.get?.(target.address)?.turns || [];
  const bridged = buildDoriSummonBridgeText({ target, prompt: summon.prompt, turns: recentTurns });
  cx.spawn(async (ncx) => {
    try {
      const summonMeta = { kind: 'session-summon', invocationId, sessionAddress: target.address, sessionLabel: formatSessionAgentLabel(target) };
      const res = await sendDoriMessage(doriInfo, bridged, files, { exec, hc }, null, { reqId: invocationId, summonContext: summonMeta });
      const realReply = String(res?.reply || '').trim();
      appendDoriSummonTurn(view, target.address, {
        id: realReply ? `${invocationId}:gonow-reply:${doriId}` : `${invocationId}:gonow-reply:pending`,
        invocationId,
        kind: 'gonow-reply',
        fromRole: 'gonow',
        toRole: 'owner',
        senderId: doriId,
        recipientId: 'owner',
        senderLabel: doriName,
        recipientLabel: 'You',
        replyToId: invocationId,
        promptPreview: summon.prompt,
        provisional: !realReply && Boolean(res?.ok),
        text: res?.ok
          ? (realReply || `${doriName}에게 현재 세션 맥락과 함께 호출을 전달했습니다. 답변이 도착하면 이 대화에 표시됩니다.`)
          : `호출 전달 실패: ${res?.error || 'Direct Bot 응답 없음'}`,
      }, deps);
    } finally {
      view.sending = false;
      ncx.notify();
      view.scrollToBottom(ncx, true);
    }
  });
};
