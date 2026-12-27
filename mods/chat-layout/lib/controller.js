import { agents, appHome, checking, exec, focused, hc, home, layout, panes, readTextFile, run, setShared, shared, spaces, terminals, window as appWindow } from 'herdr';
import { collectRoomArtifacts } from './artifact-review.js';
import { getFocusedSessionTarget, publishSessionArtifacts, runLoadArtifact, runStartArtifactSync } from './artifact-sync.js';
import { ARTIFACT_LIST_KEY, DORI_FEED_KEY, TARGET_KEY, TARGET_SET_AT_KEY, buildChannelItems, collectLiveChildren, describeSubTerminal, findNode, isExplicitTargetFresh, resolveActiveTarget, resolveTargetMachine, wantsSplitChatTerminal, wantsTerminalView } from './channels.js';
import { refreshDoriTranscript } from './dori-client.js';
import { tryGonowdChatRead } from './gonowd-bridge.js';
import { enrichDoriHcTarget } from './dori-hc-sessions.js';
import { DORI_INFO_KEY, isDoriAddress, makeDoriTarget } from './dori-state.js';
import { emitFeedPulse } from './feed-sync.js';
import { nowHHMM } from './format.js';
import { extractImages, mergeTurnMedia } from './media.js';
import { nativeSnapshotSig, shouldSkipNoopTranscript } from './perf-memo.js';
import { createTrailingProbeCoalescer } from './turn-render-cache.js';
import { activeSpace, selectTabByIndex as runSelectTabByIndex, stepAgentTarget as runStepAgent, stepSpaceTarget as runStepSpace, stepTabTarget as runStepTab, syncExternalSpaceTab as runSyncSpaceTab } from './nav-controller.js';
import { PERSONAS_KEY, resolveProjectPersonas } from './personas.js';
import { collectProjectSessions, isRoomAddress, makeRoomTarget, parseRoomAddress } from './project-room.js';
import { pickRoomTerminalTarget } from './room-scope.js';
import { refreshRoomSessions, warmWorkspaceSessionDuties } from './room-actions.js';
import { SESSION_DUTIES_KEY, publishSessionDuty } from './session-duty.js';
import { deriveSessionTitle, publishSessionTitle } from './session-title.js';
import { getGlobalViewMode, setGlobalViewMode } from './settings-store.js';
import { findFeedAreaRootId } from './split-layout.js';
import { parseScreenTranscript } from './transcript.js';
import { emitWorkspaceSync } from './workspace-sync.js';
import { detectProvider, mergeProviderState, probeProvider } from '../providers/index.js';

export { activeSpace, getFocusedSessionTarget, getGlobalViewMode, publishSessionArtifacts, runLoadArtifact, runStartArtifactSync, setGlobalViewMode };

export const isHidden = (id) => Boolean(findNode(layout(), id)?.hidden);
const liveTerms = () => terminals().filter((tm) => tm.state === 'live');

export const resolveRoomForAddr = (addr, allP, allA, live) => {
  if (!isRoomAddress(addr)) return null;
  const { spaceId, workspaceCwd } = parseRoomAddress(addr), allSp = spaces(), sp = allSp.find((s) => s.id === spaceId) || activeSpace();
  if (!sp) return null;
  return makeRoomTarget(sp, collectProjectSessions({ space: sp, workspaceCwd, allSpaces: allSp, allPanes: allP, allAgents: allA, liveTerminals: live, doriHcData: shared(DORI_FEED_KEY)?.hc || null, doriInfo: shared(DORI_INFO_KEY) }), workspaceCwd);
};

const publishRoomArtifacts = (view, roomTarget, sessions) => {
  if (!roomTarget?.isRoom) return;
  const pMap = resolveProjectPersonas(sessions || [], shared(PERSONAS_KEY), shared(SESSION_DUTIES_KEY));
  const artifacts = collectRoomArtifacts({ roomSessions: sessions, nativeDataMap: view?.nativeData, personaMap: pMap });
  publishSessionArtifacts(roomTarget, artifacts.length ? { artifacts } : null, { loading: false, guardCurrent: false });
};

export const runRoomRefresh = (view, cx, sessions, force = false) => {
  const onRoomNativeUpdated = () => { const cur = getCurrentTarget(); if (cur?.isRoom) publishRoomArtifacts(view, cur, sessions); };
  const deps = { hc, checking, visible: appWindow()?.visible, detectProvider, probeProvider, mergeProviderState, parseScreenTranscript, ensureTurnImages, terminals, collectLiveChildren, describeSubTerminal, nowHHMM, shared, setShared, onRoomNativeUpdated };
  return force ? refreshRoomSessions(view, cx, sessions, deps, true) : warmWorkspaceSessionDuties(view, cx, sessions, deps);
};

export const getCurrentTarget = () => {
  const saved = shared(TARGET_KEY), dori = shared(DORI_INFO_KEY), channel = activeSpace();
  const allP = panes(), allA = agents(), live = liveTerms(), { allItems } = buildChannelItems(channel, allP, allA, live);
  const resolved = resolveActiveTarget(channel, allItems, allA, new Map(allP.map((p) => [p.pane, p])), saved, dori, focused()?.terminal, makeDoriTarget, live, (a) => resolveRoomForAddr(a, allP, allA, live), { preferSaved: isExplicitTargetFresh(shared(TARGET_SET_AT_KEY), saved) });
  return enrichDoriHcTarget(resolved, shared(DORI_FEED_KEY)?.hc, live, dori?.machine || null);
};

const feedRootId = () => findFeedAreaRootId(layout());
const showFeedPane = () => { const fid = feedRootId(); if (!isHidden('thread')) run('layout.hide', { id: 'thread' }); if (isHidden(fid)) run('layout.show', { id: fid }); };
const showThreadPane = () => { const fid = feedRootId(); if (!isHidden(fid)) run('layout.hide', { id: fid }); if (isHidden('thread')) run('layout.show', { id: 'thread' }); };
const showSplitPane = () => { const fid = feedRootId(); if (isHidden(fid)) run('layout.show', { id: fid }); if (isHidden('thread')) run('layout.show', { id: 'thread' }); };
const focusTerminalTarget = (item) => { if (!item) return; if (item.spaceId) run('space.select', { id: item.spaceId }); if (item.tabId) run('tab.select', { id: item.tabId }); if (item.address) run('pane.focus', { terminal: item.address }); };

export const applyTargetView = (view, item, cx) => {
  if (!item) return;
  view.lastAutoSyncAddr = item.address;
  if (item.isDori || item.isRoom) {
    publishSessionArtifacts(item, null, { loading: false, guardCurrent: false });
    showFeedPane();
    if (!view.ta) return emitFeedPulse(item.address, { focus: true });
    view.focusComposer(cx);
    if (item.isDori) view.refreshTranscript(cx, item.address, true);
    else {
      const allSp = spaces(), sp = allSp.find((s) => s.id === item.spaceId) || activeSpace();
      const sess = collectProjectSessions({ space: sp, workspaceCwd: item.workspaceCwd || '', allSpaces: allSp, allPanes: panes(), allAgents: agents(), liveTerminals: liveTerms(), doriHcData: shared(DORI_FEED_KEY)?.hc || null, doriInfo: shared(DORI_INFO_KEY) });
      publishRoomArtifacts(view, item, sess); runRoomRefresh(view, cx, sess, true);
    }
    view.scrollToBottom(cx, true);
    return;
  }
  if (view.nativeData?.has?.(item.address)) publishSessionArtifacts(item, view.nativeData.get(item.address), { loading: false, guardCurrent: false });
  else if (shared(ARTIFACT_LIST_KEY)?.address !== item.address) publishSessionArtifacts(item, null, { loading: detectProvider(item) !== 'generic', guardCurrent: false });
  const vm = getGlobalViewMode();
  if (wantsTerminalView(item, vm)) { showThreadPane(); focusTerminalTarget(item); return; }
  if (wantsSplitChatTerminal(item, vm)) { showSplitPane(); focusTerminalTarget(item); } else showFeedPane();
  if (!view.ta) return emitFeedPulse(item.address, { focus: !wantsSplitChatTerminal(item, vm) });
  if (!wantsSplitChatTerminal(item, vm)) view.focusComposer(cx);
  view.lastProbeAt?.delete?.(item.address);
  view.refreshTranscript(cx, item.address, true); view.refreshNative(cx, item, true, true); view.refreshSlash(cx, item, false); view.scrollToBottom(cx, true);
};

export const setExplicitView = (view, mode, cx) => {
  const target = getCurrentTarget();
  if (target?.isDori && mode !== 'chat') return;
  if (target?.isRoom && mode !== 'chat') {
    const allSp = spaces(), sp = allSp.find((s) => s.id === target.spaceId) || activeSpace();
    const pick = pickRoomTerminalTarget(sp ? collectProjectSessions({ space: sp, workspaceCwd: target.workspaceCwd || '', allSpaces: allSp, allPanes: panes(), allAgents: agents(), liveTerminals: liveTerms(), doriHcData: shared(DORI_FEED_KEY)?.hc || null, doriInfo: shared(DORI_INFO_KEY) }) : []);
    if (!pick) return;
    setShared('chat-layout.return-room', target.address); setShared(TARGET_KEY, pick.address);
    setGlobalViewMode(mode === 'split' ? 'split' : 'terminal', cx);
    if (mode === 'split') showSplitPane(); else showThreadPane();
    focusTerminalTarget(pick); cx?.notify?.(); return;
  }
  if (mode === 'terminal') {
    if (target && (target.isSubAgent || !target.paneId)) { if (target.address) run('terminal.peek', { terminal: target.address }); cx?.notify?.(); return; }
    setGlobalViewMode('terminal', cx); showThreadPane(); focusTerminalTarget(target); cx?.notify?.(); return;
  }
  if (mode === 'split') {
    if (target && (target.isSubAgent || !target.paneId)) { setExplicitView(view, 'chat', cx); return; }
    setGlobalViewMode('split', cx); showSplitPane(); focusTerminalTarget(target);
    if (target?.address) {
      view.lastProbeAt?.delete?.(target.address);
      if (view.ta) { view.refreshTranscript(cx, target.address, true); view.refreshNative(cx, target, true, true); } else emitFeedPulse(target.address, { focus: false });
      emitWorkspaceSync({ cwd: target.cwd || '', address: target.address, reason: 'mode-sync', setShared, shared });
    }
    cx?.notify?.(); return;
  }
  if (mode !== 'chat') return;
  const wasTerm = isHidden(feedRootId()) || !isHidden('thread'), retRoom = wasTerm ? shared('chat-layout.return-room') : '';
  setGlobalViewMode('chat', cx); showFeedPane();
  if (retRoom && isRoomAddress(retRoom) && parseRoomAddress(retRoom).spaceId === (activeSpace()?.id || '')) {
    setShared('chat-layout.return-room', ''); setShared(TARGET_KEY, retRoom); emitFeedPulse(retRoom, { focus: true }); cx?.notify?.(); return;
  }
  if (wasTerm) {
    if (target?.address) { view.lastProbeAt?.delete?.(target.address); emitWorkspaceSync({ cwd: target.cwd || '', address: target.address, reason: 'mode-sync', setShared, shared }); }
    if (view.ta) { view.focusComposer(cx); if (target) { view.refreshTranscript(cx, target.address, true); view.refreshNative(cx, target, true, true); view.refreshSlash(cx, target, false); } }
    else emitFeedPulse(target?.address || '', { focus: true });
  }
  cx?.notify?.();
};

export const toggleExclusiveView = (view, cx) => {
  setExplicitView(view, !isHidden(feedRootId()) && isHidden('thread') ? 'terminal' : 'chat', cx);
};

export const stepAgentTarget = (view, cx, delta) => runStepAgent(view, cx, delta, applyTargetView, getCurrentTarget);
export const stepSpaceTarget = (view, cx, delta) => runStepSpace(view, cx, delta, applyTargetView);
export const stepTabTarget = (view, cx, delta) => runStepTab(view, cx, delta, applyTargetView);
export const selectTabByIndex = (view, cx, index1Based) => runSelectTabByIndex(view, cx, index1Based, applyTargetView);
export const syncExternalSpaceTab = (view, cx) => runSyncSpaceTab(view, cx, applyTargetView);

export const tickTopSync = (view, cx, { visible }) => {
  if (checking() || visible === false) return;
  if (!shared(DORI_INFO_KEY)?.detected && (Date.now() - (view.lastDoriDiscoverAt || 0)) >= 4000) view.initDori(cx);
  syncExternalSpaceTab(view, cx);
  const target = getCurrentTarget();
  if (!target?.address) return;
  const fid = feedRootId(), feedVis = !isHidden(fid), threadVis = !isHidden('thread'), vm = getGlobalViewMode();
  const wantTerm = wantsTerminalView(target, vm), wantSplit = wantsSplitChatTerminal(target, vm);
  const switched = target.address !== view.lastAutoSyncAddr, modeMismatch = wantSplit ? (!feedVis || !threadVis) : (wantTerm ? (feedVis || !threadVis) : (!feedVis || threadVis));
  if (switched || modeMismatch) { view.lastAutoSyncAddr = target.address; if (modeMismatch) applyTargetView(view, target, cx); }
  if ((wantTerm || wantSplit) && !target.isDori && !target.isRoom && detectProvider(target) !== 'generic') {
    const gap = target.status === 'working' ? 2500 : 6000;
    if (switched || (Date.now() - (view.lastProbeAt.get(target.address) || 0)) >= gap) view.refreshNative(cx, target, false, switched);
  }
};

export const ensureTurnImages = (view, cx, turns, address, cwdHint = null) => {
  if (checking() || !turns?.length || !address) return;
  const cwd = cwdHint || panes().find((p) => p.terminal === address)?.cwd || terminals().find((tm) => tm.address === address)?.cwd || null;
  const machine = address.includes('/') ? address.split('/')[0] : null, homeDir = home();
  for (const turn of turns) {
    const sig = `${turn.text?.length || 0}:${turn.media?.length || 0}:${turn.text ? turn.text.slice(-32) : ''}`;
    if (!Array.isArray(turn.images) || turn._imgSig !== sig) { turn.images = mergeTurnMedia(extractImages(turn.text, cwd, machine, homeDir), turn.media, machine); turn._imgSig = sig; }
    for (const ref of turn.images) view.imgCache.ensure(cx, ref);
  }
};

export const runNativeRefresh = (view, cx, target, forceScroll = false, force = false) => {
  const provider = detectProvider(target);
  if (checking() || !target?.address || provider === 'generic') return;
  const probes = (view._probeQ ||= createTrailingProbeCoalescer());
  if (probes.isBusy(target.address)) { if (force || forceScroll) probes.tryBegin(target.address, { target, forceScroll }); return; }
  if (!force && (Date.now() - (view.lastProbeAt.get(target.address) || 0)) < 3500) return;
  probes.tryBegin(target.address, { target, forceScroll }); view.probingAddr = target.address; view.lastProbeAt.set(target.address, Date.now());
  cx.spawn(async (cx) => {
    let emitted = forceScroll;
    try {
      const kids = collectLiveChildren(target.address, terminals().filter((tm) => tm.state === 'live')).map((tm) => describeSubTerminal(tm, target));
      if (kids.length > 0) runRoomRefresh(view, cx, kids.slice(0, 4), false);
      const prev = view.nativeData.get(target.address), prevSig = nativeSnapshotSig(prev);
      const next = await probeProvider(target, view.transcripts.get(target.address)?.raw || '', kids);
      if (next) {
        if (next.turns?.length) ensureTurnImages(view, cx, next.turns, target.address, next.resolvedCwd || target.cwd || null);
        if (nativeSnapshotSig(next) !== prevSig || !prev) {
          emitted = true; view.nativeData.set(target.address, next);
          publishSessionDuty(target, next, view.transcripts.get(target.address) || null, { shared, setShared });
          publishSessionTitle(target.address, deriveSessionTitle({ target, nativeState: next, transcript: view.transcripts.get(target.address) || null }), { shared, setShared });
          const machine = resolveTargetMachine(target), kind = machine ? 'remote' : 'local';
          for (const art of (next.artifacts || []).filter((a) => a.kind === 'image').slice(0, 12)) view.imgCache.ensure(cx, { key: `${kind}|${machine || ''}|${art.path}`, src: art.path, label: art.name, kind, machine, explicit: true });
          publishSessionArtifacts(target, next, { loading: false, guardCurrent: true });
          if ((view.ownTarget?.() || getCurrentTarget())?.address === target.address) view.scrollToBottom(cx, forceScroll);
        }
      } else if (shared(ARTIFACT_LIST_KEY)?.address === target.address && shared(ARTIFACT_LIST_KEY)?.loading) {
        emitted = true; publishSessionArtifacts(target, null, { loading: false, guardCurrent: true });
      }
    } finally {
      if (view.probingAddr === target.address) view.probingAddr = null;
      if (emitted) cx.notify();
      const pending = probes.finish(target.address);
      if (pending?.target) runNativeRefresh(view, cx, pending.target, pending.forceScroll, true);
    }
  });
};

export const runTranscriptRefresh = (view, cx, address, forceScroll = false) => {
  if (checking() || !address || isRoomAddress(address) || view.readingAddr === address) return;
  if (isDoriAddress(address)) { refreshDoriTranscript(view, cx, address, forceScroll, { exec, appHome, readTextFile, shared, setShared }); return; }
  view.readingAddr = address;
  const prev = view.transcripts.get(address);
  if (!prev) { view.transcripts.set(address, { raw: '', turns: [], updatedAt: '', error: null, loading: true }); cx.notify(); }
  cx.spawn(async (cx) => {
    let changed = forceScroll, shouldNotify = forceScroll || !prev;
    try {
      const gn = await tryGonowdChatRead(address);
      const res = gn.ok && typeof gn.data?.rawScreen === 'string'
        ? { code: 0, stdout: gn.data.rawScreen, stderr: '' }
        : await hc(['read', '--lines', '140', address]);
      const raw = res.stdout || '';
      if (shouldSkipNoopTranscript({ resCode: res.code, raw, prev, forceScroll })) return;
      shouldNotify = true;
      const turns = res.code === 0 ? parseScreenTranscript(raw) : (prev?.turns || []);
      if (res.code === 0) ensureTurnImages(view, cx, turns, address);
      view.transcripts.set(address, { raw, turns, updatedAt: nowHHMM(), error: res.code === 0 ? null : (res.stderr || `hc read exited with ${res.code}`).trim(), loading: false });
      const cur = view.ownTarget?.() || getCurrentTarget();
      if (res.code === 0 && cur?.address === address && view.nativeData.has(address)) {
        const kids = collectLiveChildren(address, terminals().filter((tm) => tm.state === 'live')).map((tm) => describeSubTerminal(tm, cur));
        view.nativeData.set(address, mergeProviderState(detectProvider(cur), view.nativeData.get(address), raw, kids));
      }
      if (raw !== prev?.raw) { changed = true; if (res.code === 0 && cur?.address === address && detectProvider(cur) !== 'generic') view.refreshNative(cx, cur, false, true); }
    } catch (err) {
      shouldNotify = true;
      view.transcripts.set(address, { raw: prev?.raw || '', turns: prev?.turns || [], updatedAt: nowHHMM(), error: String(err?.message || err), loading: false });
    } finally {
      if (view.readingAddr === address) view.readingAddr = null;
      if (shouldNotify) cx.notify();
      if (changed && (view.ownTarget?.() || getCurrentTarget())?.address === address) view.scrollToBottom(cx, forceScroll);
    }
  });
};
