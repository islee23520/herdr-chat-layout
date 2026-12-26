import { checking, run, setShared, shared } from 'herdr';
import { isRealReviewSession } from './artifact-review.js';
import { publishSessionArtifacts } from './artifact-sync.js';
import { ARTIFACT_KEY, COMPOSER_INSERT_KEY, DORI_ACTION_KEY, DORI_FEED_KEY, FEED_ARTIFACT_KEY, REFRESH_PULSE_KEY, SIDEBAR_PANEL_KEY, shouldTriggerTargetSync } from './channels.js';
import { DORI_INFO_KEY } from './dori-state.js';
import { applyPendingDoriAction } from './dori-threads.js';
import { DRAFTS_KEY, switchViewDraftState, syncExternalDraftClear, updateActiveDraft } from './draft-sync.js';
import { baseName } from './format.js';
import { PERSONAS_KEY, resolveProjectPersonas, resolveSessionPersona } from './personas.js';
import { collectProjectSessions } from './project-room.js';
import { SESSION_DUTIES_KEY } from './session-duty.js';
import { SUB_VIEW_KEY } from './subagent-feed.js';
import { detectProvider } from '../providers/index.js';

export const initChatViewDefaults = (view, propsObj, ScrollHandle) => Object.assign(view, {
  sent: new Map(), transcripts: new Map(), nativeData: new Map(), lastProbeAt: new Map(), answerDrafts: new Map(), collapsed: new Map(),
  workToggles: new Map(), attachments: [], nextAttId: 1, nextMsgId: 1, sending: false, lastDoriPollAt: 0,
  inputFocused: false, draft: '', scroll: ScrollHandle.new(), artifactScroll: ScrollHandle.new(), sidebarScroll: ScrollHandle.new(), sideScroll: ScrollHandle.new(),
  appliedKeysVer: 0, bottomIndex: -1, stickToBottom: true, hasUnseenBelow: false, readingAddr: null, probingAddr: null,
  lastAddr: null, lastRenderedAddr: null, lastPulseSeq: 0, lastPollKey: null, lastAutoSyncAddr: null, forceRefreshUntil: 0, confirmClose: null,
  inspectorTab: null, switcherTab: propsObj?.tab || 'theme', person: {}, personLoaded: false,
  viewerZoom: 1, artifactContent: '', artifactLoading: false, artifactError: null, artifactLoadedKey: '',
  slashManualOpen: false, slashDismissedAt: null, slashSel: 0, slashTop: 0, slashOverlayList: [], slashOverlayLoading: false, slashFilter: '', mentionManualOpen: false, mentionSel: 0,
  personaMentionManualOpen: false, personaMentionDismissedAt: null, personaMentionSel: 0, personaMentionTop: 0, roomFilter: 'all', roomFilterPersonaAddr: '', roomDefaultTargetAddr: '', roomReplyTarget: null, roomNeedRecipientHint: false, roomSentBySpace: new Map(),
  fileManualOpen: false, fileSel: 0, fileTop: 0, fileDismissedAt: null, copiedId: null, activeSel: null, voiceState: 'idle', voiceBackend: null,
});

export const resolveRoomViewContext = ({ channel, activeTarget, allSpaces = [], allPanes, allAgents, liveTerminals }) => {
  const roomSpace = (activeTarget?.isRoom && activeTarget.spaceId && Array.isArray(allSpaces)
    ? allSpaces.find((s) => s.id === activeTarget.spaceId)
    : null) || channel;
  const workspaceCwd = activeTarget?.isRoom ? (activeTarget.workspaceCwd || '') : '';
  const roomSessions = roomSpace
    ? collectProjectSessions({ space: roomSpace, workspaceCwd, allSpaces, allPanes, allAgents, liveTerminals, doriHcData: shared(DORI_FEED_KEY)?.hc || null, doriInfo: shared(DORI_INFO_KEY) })
    : [];
  const personaStore = shared(PERSONAS_KEY), dutyMap = shared(SESSION_DUTIES_KEY);
  const roomPersonas = resolveProjectPersonas(roomSessions, personaStore, dutyMap);
  const activePersona = activeTarget?.address && !activeTarget.isDori && !activeTarget.isRoom
    ? (roomPersonas.get(activeTarget.address) || resolveSessionPersona(activeTarget, personaStore, null, null, dutyMap))
    : null;
  const dutyRev = Object.values(dutyMap || {}).reduce((acc, v) => acc + (v?.updatedAt || 1), 0);
  const personaRev = Object.values(personaStore?.byAddress || {}).reduce((acc, v) => acc + (v?.updatedAt || 1), 0) + dutyRev;
  return { roomSessions, roomPersonas, personaMap: roomPersonas, activePersona, personaRev };
};

const applyPendingComposerInsert = (view, cx, activeTarget, req) => {
  if (!req?.seq || req.seq === view.lastComposerInsertSeq || !req.text) return;
  if (req.addr && activeTarget?.address && req.addr !== activeTarget.address) return;
  view.lastComposerInsertSeq = req.seq;
  const cur = String(view.draft || '');
  const next = cur.trim() ? `${cur.trimEnd()} ${req.text} ` : `${req.text} `;
  view.syncingDraft = true;
  try { view.ta?.set_value?.(next); } finally { view.syncingDraft = false; }
  updateActiveDraft(view, activeTarget?.address, next, { setShared });
  if (cx?.timer?.after) cx.timer.after(0, (cx2) => view.focusComposer?.(cx2, true));
  else view.focusComposer?.(cx, true);
};

export const openConfigPanel = (cx = null) => {
  setShared(SIDEBAR_PANEL_KEY, 'config');
  run('layout.show', { id: 'artifact-pane' });
  cx?.notify?.();
};

export const releaseChatViewResources = (view, releaseExtra = null) => {
  releaseExtra?.(view);
  const seen = new Set([
    view.ta, view.scroll, view.artifactScroll, view.artifactListScroll, view.sidebarScroll, view.sideScroll,
    view.slashFilterInput, view.launcherFolderInput, view.artifactSearchInput, view.artifactReviewInput, view.answerInput,
    view.keyEditInput, view.doriHcReplyInput,
  ]);
  view._searchInputs?.forEach?.((inp) => seen.add(inp));
  seen.forEach((x) => x?.release?.());
};

export const openSessionImageViewer = (entry, ref, currentAddr, openImageModalFn) => {
  const p = entry?.src || ref?.src || '';
  if (!p && !entry?.rel) return;
  if (entry?.rel) return openImageModalFn({ rel: entry.rel, label: entry?.label || ref?.label || 'Image', src: p || entry.rel, machine: ref?.machine || null });
  setShared(ARTIFACT_KEY, { path: p, name: entry?.label || ref?.label || 'Image', kind: 'image', session: currentAddr || '', machine: ref?.machine || null, rel: '', pinned: true });
  setShared(SIDEBAR_PANEL_KEY, 'artifacts');
  run('layout.show', { id: 'artifact-pane' });
};

const pushFeedArtifactDepth = (art, currentAddr = '') => {
  if (!art?.path) return;
  const session = isRealReviewSession(art.session) ? art.session : (isRealReviewSession(currentAddr) ? currentAddr : '');
  const ownerAddr = String(currentAddr || art.ownerAddr || session || '');
  const ref = {
    path: art.path,
    name: art.name || baseName(art.path),
    kind: art.kind || '',
    session,
    machine: art.machine || null,
    rel: art.rel || '',
    openReview: Boolean(art.openReview),
    ownerAddr,
    seq: Date.now(),
    pinned: true,
  };
  setShared(ARTIFACT_KEY, ref);
  setShared(FEED_ARTIFACT_KEY, ref);
  run('layout.show', { id: 'feed' });
  run('layout.hide', { id: 'thread' });
};

export const openSessionArtifactViewer = (art, currentAddr) => pushFeedArtifactDepth(art, currentAddr);

export const openSessionArtifactModal = (art, currentAddr = '') => pushFeedArtifactDepth(art, currentAddr);

export const toggleReportsFilter = (view, activeTarget) => {
  if (activeTarget?.isRoom) {
    view.roomFilter = view.roomFilter === 'reports' ? 'all' : 'reports';
    return;
  }
  const addr = activeTarget?.address || '';
  const cur = shared(SUB_VIEW_KEY) || {};
  const on = cur.filterSubId === '__all_sub__' && (!cur.targetAddr || cur.targetAddr === addr);
  setShared(SUB_VIEW_KEY, { showReports: true, filterSubId: on ? '' : '__all_sub__', targetAddr: addr });
};

export const emitFeedPulse = (addr = '', { focus = false } = {}) => {
  setShared(REFRESH_PULSE_KEY, {
    addr: String(addr || ''),
    seq: Date.now() + Math.random(),
    focus: Boolean(focus),
  });
};

export const syncFeedOnRender = (view, cx, activeTarget) => {
  if (checking() || !activeTarget?.address) return;
  applyPendingDoriAction(view, cx, activeTarget, shared(DORI_ACTION_KEY));
  applyPendingComposerInsert(view, cx, activeTarget, shared(COMPOSER_INSERT_KEY));
  if (!view._startupWarmed && cx?.timer?.after) {
    view._startupWarmed = true;
    cx.timer.after(120, (cx2) => view.refreshRoom?.(cx2, false));
  }
  const prevAddr = view.lastRenderedAddr;
  const d = shouldTriggerTargetSync({
    activeAddr: activeTarget.address,
    lastRenderedAddr: prevAddr,
    pulse: shared(REFRESH_PULSE_KEY),
    lastPulseSeq: view.lastPulseSeq,
  });
  if (!d.switched && !d.pulsed) {
    syncExternalDraftClear(view, activeTarget.address, shared(DRAFTS_KEY));
    return;
  }
  if (d.switched) {
    const openDepth = shared(FEED_ARTIFACT_KEY);
    if (openDepth?.ownerAddr && openDepth.ownerAddr !== activeTarget.address) setShared(FEED_ARTIFACT_KEY, null);
    switchViewDraftState(view, prevAddr, activeTarget.address, { setShared, shared });
    view.roomFilterPersonaAddr = '';
    view.roomDefaultTargetAddr = '';
    view.roomReplyTarget = null;
    view.roomNeedRecipientHint = false;
    view._roomFeedMemo = null;
    const sv = shared(SUB_VIEW_KEY);
    if (sv?.filterSubId) setShared(SUB_VIEW_KEY, { ...sv, filterSubId: '', targetAddr: activeTarget.address });
  }
  view.lastRenderedAddr = activeTarget.address;
  view.lastAddr = activeTarget.address;
  view.lastPulseSeq = d.nextPulseSeq;
  if (d.switched) {
    view.stickToBottom = true;
    view.hasUnseenBelow = false;
  }
  const runSync = (cx2) => {
    if (view.lastRenderedAddr !== activeTarget.address) return;
    if (activeTarget.isRoom) {
      publishSessionArtifacts(activeTarget, null, { loading: false, guardCurrent: true });
      view.refreshRoom?.(cx2, true);
    } else {
      if (!activeTarget.isDori) {
        publishSessionArtifacts(activeTarget, view.nativeData.get(activeTarget.address), {
          loading: detectProvider(activeTarget) !== 'generic' && !view.nativeData.has(activeTarget.address),
          guardCurrent: true,
        });
      }
      view.refreshTranscript(cx2, activeTarget.address, true);
      if (!activeTarget.isDori) {
        view.refreshNative(cx2, activeTarget, true, true);
        view.refreshSlash(cx2, activeTarget, false);
      }
    }
    if (d.focus) view.focusComposer(cx2);
    view.scrollToBottom(cx2, true);
  };
  if (cx?.timer?.after) cx.timer.after(0, runSync);
};
