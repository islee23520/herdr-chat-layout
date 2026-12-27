import { appHome, checking, exec, hc, notify, pickFiles, readTextFile, run, setShared, shared, terminals } from 'herdr';
import { BLOCKED_SEND_ERR_RE, sendWithForceRetry } from './answer-dispatch.js';
import { DORI_FEED_KEY, DORI_HC_SENT_KEY, TARGET_KEY, WORKSPACE_SYNC_KEY, isGuiConfigCommand } from './channels.js';
export { BLOCKED_SEND_ERR_RE };
import { sendDoriMessage } from './dori-client.js';
import { parseDoriAgentMentions, sendDoriAgentMessage } from './dori-room-dispatch.js';
import { DORI_INFO_KEY, formatDoriSourceLabel } from './dori-state.js';
import { dispatchDoriSummon, parseDoriSummonCommand } from './dori-summon.js';
import { resolveEffectiveDoriReplyTarget } from './dori-threads.js';
import { clearSessionDraft, publishDraftMap, saveSessionAttachments, saveSessionDraft, updateActiveAttachments } from './draft-sync.js';
import { openConfigPanel } from './feed-sync.js';
import { baseName, fmtQuotedPath, nowHHMM, parsePutPath } from './format.js';
import { IMG_EXT_RE } from './media.js';
import { PERSONAS_KEY, formatPersonaOutboundText, resolveSessionPersona } from './personas.js';
import { consumeComposerQuote, setComposerQuote } from './quote-reply.js';
import { sendRoomMessage } from './room-actions.js';
import { handleVoiceSlashCommand } from './voice-call-actions.js';
import { detectProvider } from '../providers/index.js';

export const MAX_ATTACHMENTS = 10;

export const closeTabItem = (it, tabPaneCount) => {
  if (!it) return;
  if (it.isSubAgent) run('terminal.kill', { terminal: it.address });
  else if (tabPaneCount <= 1 && it.tabId) run('tab.close', { id: it.tabId, confirmed: true });
  else if (it.paneId) run('pane.close', { pane: it.paneId });
  else run('terminal.kill', { terminal: it.address });
};

export const appendAttachments = (view, paths, cx) => {
  if (!Array.isArray(paths) || paths.length === 0) return;
  const existing = new Set(view.attachments.map((a) => a.path));
  let added = false;
  for (const raw of paths) {
    if (view.attachments.length >= MAX_ATTACHMENTS) {
      notify({ title: '첨부 제한', body: `최대 ${MAX_ATTACHMENTS}개까지 첨부할 수 있습니다.`, level: 'warning' });
      break;
    }
    const p = String(raw || '').trim();
    if (!p || existing.has(p)) continue;
    existing.add(p);
    const name = baseName(p);
    const isImage = IMG_EXT_RE.test(p);
    const cacheKey = isImage ? `local||${p}` : null;
    view.attachments.push({ id: view.nextAttId++, path: p, name, isImage, cacheKey });
    if (isImage) {
      view.imgCache.ensure(cx, { key: cacheKey, src: p, label: name, kind: 'local', machine: null, explicit: true });
    }
    added = true;
  }
  if (added) {
    updateActiveAttachments(view, shared(TARGET_KEY));
    cx.notify();
  }
};

export const pickAndAttachFiles = (view, cx) => {
  if (checking()) return;
  cx.spawn(async (cx) => {
    try {
      const picked = await pickFiles({ prompt: 'Attach', multiple: true });
      if (Array.isArray(picked) && picked.length > 0) appendAttachments(view, picked, cx);
    } catch (err) {
      notify({ title: '파일 선택 실패', body: String(err?.message || err), level: 'error' });
    }
  });
};

export const uploadAndSend = async (target, text, files, entry, opts = {}) => {
  const { force = false, hcFn = hc, notifyFn = notify } = opts;
  const isRemote = target.address.includes('/');
  const landedPaths = [];
  for (const f of files) {
    if (isRemote) {
      const putRes = await hcFn(['put', '--json', target.address, f.path]);
      if (putRes.code !== 0) {
        const errMsg = (putRes.stderr || putRes.stdout || `hc put exited with ${putRes.code}`).trim();
        entry.status = 'error';
        entry.error = errMsg;
        notifyFn({ title: '파일 업로드 실패', body: errMsg, level: 'error' });
        return { ok: false, restore: true };
      }
      landedPaths.push(parsePutPath(putRes.stdout) || f.path);
    } else {
      landedPaths.push(f.path);
    }
  }
  const parts = [];
  if (String(text || '').trim()) parts.push(text);
  const quoted = landedPaths.map((p) => String(p || '').trim()).filter(Boolean).map(fmtQuotedPath);
  if (quoted.length > 0) parts.push(quoted.join('\n'));
  const payload = parts.join('\n');
  const res = await sendWithForceRetry(hcFn, target.address, payload, { force, status: target.status });
  if (res.code === 0) {
    entry.status = 'sent';
    return { ok: true, restore: false };
  }
  entry.status = 'error';
  entry.error = (res.stderr || res.stdout || `hc send exited with ${res.code}`).trim();
  notifyFn({ title: '메시지 전송 실패', body: entry.error, level: 'error' });
  return { ok: false, restore: true };
};

export const makeSentEntry = (id, target, text, files) => ({
  id,
  time: nowHHMM(),
  targetAddress: target.address,
  targetName: target.name,
  targetTab: target.tabLabel,
  text,
  attachments: files,
  status: 'sending',
  error: null,
});

const publishWorkspaceSync = (target) => setShared(WORKSPACE_SYNC_KEY, {
  rev: (shared(WORKSPACE_SYNC_KEY)?.rev || 0) + 1, at: Date.now(),
  cwd: String(target.cwd || ''), address: String(target.address || ''), reason: 'message-sent',
});

export const runSendMessage = (view, target, cx, extra = {}) => {
  if (!view.ta || view.sending) return;
  if (view.attachments.some((a) => a.pending)) return;
  if (target?.isRoom) {
    sendRoomMessage(view, target, extra.roomSessions || [], extra.personaMap || new Map(), cx, {
      uploadAndSend, hc, notify, setShared, clearSessionDraft, saveSessionDraft, saveSessionAttachments,
      publishDraftMap, refreshRoom: extra.refreshRoom, nowHHMM,
    });
    return;
  }
  const rawText = view.ta.value().trim();
  const files = [...view.attachments];
  if (!rawText && !files.length) return;
  if (!target) {
    notify({ title: '전송할 대상 없음', body: '현재 채널에 열려 있는 에이전트가 없습니다.', level: 'warning' });
    return;
  }
  const { quote: activeQuote, text } = consumeComposerQuote(view, target.address, rawText);
  const directHc = target.isDori && view.doriHcTarget?.address ? view.doriHcTarget : null;
  const doriFeed = target.isDori ? view.transcripts.get(target.address) : null;
  const doriRoom = target.isDori ? (doriFeed?.agentRoom || shared(DORI_FEED_KEY)?.agentRoom || null) : null;
  const doriAgentReply = target.isDori && !directHc ? (view.doriAgentReplyTarget || null) : null;
  const doriRoute = target.isDori && !directHc ? parseDoriAgentMentions(text, doriRoom, doriAgentReply, target.name || 'Dori') : null;
  if (doriRoute?.mode === 'invalid') {
    notify({ title: '에이전트 발신 불가', body: doriRoute.error, level: 'error' });
    return;
  }
  view.syncingDraft = true;
  try { view.ta.set_value(''); } finally { view.syncingDraft = false; }
  view.draft = '';
  view.slashManualOpen = false; view.slashDismissedAt = null;
  view.mentionManualOpen = false; view.doriMentionManualOpen = false;
  view.doriRecipientPickerOpen = false; view.doriMentionDismissedAt = null;
  view.fileManualOpen = false; view.fileDismissedAt = null;
  view.attachments = [];
  clearSessionDraft(view, target.address, { setShared });
  if (!files.length && handleVoiceSlashCommand(text, view, target, target.isDori || target.isRoom ? 'generic' : detectProvider(target), cx, { appHome, checking, exec, hc, notify, readTextFile, setShared, shared, terminals })) {
    return;
  }
  if (!target.isDori && !files.length && isGuiConfigCommand(text)) {
    openConfigPanel(cx);
    return;
  }
  const doriInfo = shared(DORI_INFO_KEY);
  const summon = !target.isDori && doriInfo?.detected ? parseDoriSummonCommand(text, doriInfo) : null;
  if (summon) {
    dispatchDoriSummon({ view, target, doriInfo, text, files, summon, cx, sendDoriMessage, exec, hc, shared, setShared, appHome, fs });
    return;
  }
  const sendToken = (view._sendSeq = (view._sendSeq || 0) + 1);
  view.sending = true;
  cx.timer?.after?.(10000, (wCx) => {
    if (view.sending && view._sendSeq === sendToken) { view.sending = false; wCx.notify(); }
  });
  const isDirectAgent = doriRoute?.mode === 'direct-agent' || doriRoute?.mode === 'mixed';
  view.forceRefreshUntil = Date.now() + (isDirectAgent ? 65000 : 8000);
  setShared(TARGET_KEY, target.address);
  const replyTarget = target.isDori && !directHc && !isDirectAgent ? resolveEffectiveDoriReplyTarget(view, doriFeed?.turns || [], formatDoriSourceLabel) : null;
  const persona = target.isDori ? null : (extra.activePersona || resolveSessionPersona(target, shared(PERSONAS_KEY)));
  const outboundText = (target.isDori || text.startsWith('/')) ? text : formatPersonaOutboundText(text, persona);
  view.answerDrafts?.delete?.(target.address);
  const entry = makeSentEntry(view.nextMsgId++, directHc ? { address: directHc.address, name: directHc.title || directHc.key, tabLabel: directHc.key || '' } : target, text, files);
  if (!directHc) view.sent.set(target.address, [...(view.sent.get(target.address) || []).slice(-9), entry]);
  cx.notify();
  view.scrollToBottom(cx, true);
  cx.spawn(async (cx) => {
    try {
      let res;
      if (directHc) res = await uploadAndSend({ address: directHc.address, status: directHc.status || '' }, text, files, entry, { force: true });
      else if (target.isDori && doriRoute?.mode === 'direct-agent') res = await sendDoriAgentMessage({ info: shared(DORI_INFO_KEY), text, route: doriRoute, turns: doriFeed?.turns || [], replyTarget: doriAgentReply, exec, appHome });
      else if (target.isDori && doriRoute?.mode === 'mixed') {
        const dRes = await sendDoriMessage(shared(DORI_INFO_KEY), text, files, { exec, hc }, replyTarget);
        const aRes = await sendDoriAgentMessage({ info: shared(DORI_INFO_KEY), text, route: doriRoute, turns: doriFeed?.turns || [], replyTarget: doriAgentReply, exec, appHome, threadIdOverride: dRes?.id || '', noOwnerLog: true });
        res = { ok: Boolean(dRes?.ok || aRes?.ok), restore: Boolean(!dRes?.ok && !aRes?.ok), error: aRes?.error || dRes?.error || null, threadId: aRes?.threadId || dRes?.id || '', dispatched: aRes?.dispatched || [], errors: aRes?.errors || [] };
      } else if (target.isDori) res = await sendDoriMessage(shared(DORI_INFO_KEY), text, files, { exec, hc }, replyTarget);
      else res = await uploadAndSend(target, outboundText, files, entry, { force: true });
      if (directHc && res.ok) {
        setShared(DORI_HC_SENT_KEY, { address: directHc.address, text: text || `${files.length}개 파일`, at: nowHHMM(), seq: Date.now() + Math.random() });
        notify({ title: `${directHc.title || directHc.key || directHc.address}로 전송됨`, body: text ? text.slice(0, 80) : `${files.length}개 파일 업로드`, level: 'info' });
      } else if (target.isDori && !directHc) {
        entry.status = res.ok ? 'sent' : 'error';
        entry.error = res.error || null;
        if (res.ok) {
          view.doriReplyTarget = null;
          if (isDirectAgent) {
            view.doriAgentReplyTarget = null;
            if (res.threadId && res.dispatched?.length) view.doriAgentPending = { threadId: res.threadId, targets: res.dispatched, startedAt: Date.now(), expiresAt: Date.now() + 65000 };
            if (res.errors?.length) notify({ title: '일부 에이전트 발신 실패', body: res.errors.join(' / ').slice(0, 140), level: 'warning' });
          }
        } else notify({ title: isDirectAgent ? '에이전트 발신 실패' : `${target.name || 'Dori'} 전송 실패`, body: entry.error, level: 'error' });
      }
      if (res.restore) {
        if (activeQuote) setComposerQuote(view, target.address, activeQuote);
        if (shared(TARGET_KEY) === target.address && !String(view.draft || '').trim()) {
          view.syncingDraft = true;
          try { view.ta?.set_value(rawText); } finally { view.syncingDraft = false; }
          view.draft = rawText; view.attachments = files;
        }
        if (!(view.draftsByAddr instanceof Map)) view.draftsByAddr = new Map();
        if (!(view.attachmentsByAddr instanceof Map)) view.attachmentsByAddr = new Map();
        if (!String(view.draftsByAddr.get(target.address) || '').trim()) saveSessionDraft(view.draftsByAddr, target.address, rawText);
        saveSessionAttachments(view.attachmentsByAddr, target.address, files);
        publishDraftMap(view.draftsByAddr, setShared);
      }
      if (res.ok) {
        const sentTo = directHc || target;
        publishWorkspaceSync(sentTo);
        cx.timer.after(target.isDori ? 700 : 450, (cx) => {
          if (!directHc) view.refreshTranscript(cx, target.address, true);
          if (!target.isDori) view.refreshNative(cx, target, true, true);
          publishWorkspaceSync(sentTo);
        });
        if (isDirectAgent) {
          cx.timer.after(3500, (c2) => view.refreshTranscript(c2, target.address, true));
          cx.timer.after(9000, (c3) => view.refreshTranscript(c3, target.address, true));
        }
      }
    } finally {
      view.sending = false;
      const stillSame = shared(TARGET_KEY) === target.address;
      if (stillSame) view.focusComposer(cx, true);
      cx.notify();
      if (stillSame) view.scrollToBottom(cx, true);
    }
  });
};
