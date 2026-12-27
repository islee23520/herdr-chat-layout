import { openHistory, renderHistory, watchHistory } from './ui/history.js';
import { openPreview } from './ui/preview.js';
import * as fs from 'fs/promises';
import { View, div } from 'gpui-kit';
import { InputState, ScrollHandle, TextareaState, v_flex } from 'gpui-base';
import { agents, appHome, checking, closeOverlay, exec, focused, hc, knownAgents, layout, machines, nextCommand, notify, openOverlay, panes, props, readTextFile, run, setShared, shared, settings, spaces, terminals, theme, watchFolder, window as appWindow, writeTextFile } from 'herdr';
import { isInteractionLocked, resolveActivePrompt } from './lib/answer-state.js';
import { ARTIFACT_KEY, DORI_FEED_KEY, SIDEBAR_PANEL_KEY, TARGET_KEY, TARGET_SET_AT_KEY, buildChannelItems, isExplicitTargetFresh, markExplicitTarget, resolveActiveTarget, resolveTargetMachine } from './lib/channels.js';
import { pasteClipboardImage } from './lib/clipboard.js';
import { appendAttachments, runSendMessage } from './lib/composer-actions.js';
import { clearDrag } from './lib/drag-reorder.js';
import { activeSpace, applyTargetView, getCurrentTarget, isHidden, publishSessionArtifacts, resolveRoomForAddr, runLoadArtifact, runNativeRefresh, runRoomRefresh, runStartArtifactSync, runTranscriptRefresh, selectTabByIndex, setExplicitView, setGlobalViewMode, stepAgentTarget, stepSpaceTarget, stepTabTarget, tickTopSync, toggleExclusiveView } from './lib/controller.js';
import { runInitDori } from './lib/dori-client.js';
import { enrichDoriHcTarget } from './lib/dori-hc-sessions.js';
import { DORI_INFO_KEY, makeDoriTarget } from './lib/dori-state.js';
import { updateActiveDraft } from './lib/draft-sync.js';
import { buildFeedSplitProps, resolveFeedPaneAddress, resolveOwnFeedContext } from './lib/feed-split-actions.js';
import { emitFeedPulse, initChatViewDefaults, openSessionArtifactModal, openSessionArtifactViewer, openSessionImageViewer, releaseChatViewResources, resolveRoomViewContext, syncFeedOnRender, toggleReportsFilter } from './lib/feed-sync.js';
import { confirmSlashSel, moveSlashSel, runSlashInsert, runSlashRefresh, runSlashSend, toggleSlashMenu } from './lib/slash-actions.js';
import { initImageViewer } from './lib/image-zoom.js';
import { initLauncherState, hydrateDefaultAgent, hydrateSpaceFolders } from './lib/launcher.js';
import { startAutoUpdateLoop } from './lib/auto-update.js';
import { hydratePersonas } from './lib/personas.js';
import { startPersonaSyncLoop } from './lib/persona-sync.js';
import { roomSentKey } from './lib/project-room.js';
import { openPersonaEditor, selectProjectRoom } from './lib/room-actions.js';
import { clearRightDrawerIfMatches, isRightPanelOpen, openRightPanel } from './lib/right-drawer.js';
import { hydratePins } from './lib/pins.js';
import { buildComposerMenuState, refreshFileCatalog, resetComposerDraftMentions, toggleComposerMentionCmd } from './lib/file-mention-actions.js';
import { hydrateSidebarState } from './lib/sidebar-archive.js';
import { syncMeasuredWidth } from './lib/sidebar-groups.js';
import { PRIMARY_FEED_ID, SPLIT_ACTIVE_PANE_KEY, clearSplitDrag, getSplitDrag, hasFeedSplits, setPaneTarget } from './lib/split-layout.js';
import { emitWorkspaceSync, stopWorkspaceWatcher } from './lib/workspace-sync.js';
import { FileCatalog, detectFileMention } from './lib/file-mentions.js';
import { ImageCacheManager } from './lib/media.js';
import { openContextMenu, openMoveDialog } from './lib/move-to.js';
import { memoDetectPendingPrompt } from './lib/perf-memo.js';
import { shouldForcePostTurnProbe } from './lib/turn-render-cache.js';
import { detectPendingPrompt } from './lib/prompt-detect.js';
import { hydrateVerboseMode, readSettingsState, saveAppearanceCAS, syncAppearanceShared } from './lib/settings-store.js';
import { SlashCatalog, detectSlashQuery, resolveCursorOffset, slashCacheKey } from './lib/slash.js';
import { SHORTCUTS_KEY, applyComposerKeyBindings, defaultShortcutMap, hydrateChatShortcuts, syncComposerShortcuts } from './lib/shortcuts.js';
import { nextStickyAfterWheel, shouldFollowBottom } from './lib/transcript.js';
import { startOrToggleCallMode, syncVoiceCallOnTargetSwitch, triggerSmartVoiceDictate } from './lib/voice-call-actions.js';
import { renderActiveCallBanner, voiceCallDeps } from './ui/voice-call-bar.js';
import { detectProvider, probeSlashCommands } from './providers/index.js';
import { renderComposer } from './ui/composer.js';
import { initKeySettings } from './ui/keys-settings.js';
import { initArtifactSidebar, renderRightSidebar } from './ui/right-sidebar.js';
import { renderRightDrawerOverlay } from './ui/right-drawer-overlay.js';
import { initAnswerInput, renderAnswerCard } from './ui/answer-card.js';
import { renderDoriSourceBar } from './ui/dori-bar.js';
import { renderFeedHeader, renderFeedTitleBar } from './ui/feedbar.js'; import { renderSplitDropOverlay } from './ui/feed-split-overlay.js';
import { renderStatusInspector } from './ui/inspector.js';
import { renderLauncherOverlay } from './ui/launcher.js';
import { initMachinesPage, renderMachinesOverlay } from './ui/machines-page.js';
import { buildFeedChildren } from './ui/messages.js';
import { initPersonaEditor, releasePersonaEditor, renderPersonaEditorOverlay } from './ui/persona-editor.js';
import { initSidebarControls, renderSidebar } from './ui/sidebar.js';
import { renderSlashOverlay } from './ui/slash-menu.js';
import { renderSlotHeader } from './ui/slot-header.js';
import { renderPaneHeader, renderThreadBar } from './ui/threadbar.js';
import { renderSwitcher, renderTopBar } from './ui/topbar.js';
import { isToastOverlayProps, maybeSuppressToast, renderArtifactViewer, renderChatToast, renderFeedArtifactDepth, renderImageViewer } from './ui/viewers.js';

export default class Chat extends View {
  init(_props, cx) {
    const p = props(); if (isToastOverlayProps(p)) { maybeSuppressToast(p); return; }
    initChatViewDefaults(this, p, ScrollHandle); this.imgCache = new ImageCacheManager({ exec, fs, appHome, checking }); this.slashCatalog = new SlashCatalog(); this.fileCatalog = new FileCatalog();
    const role = p?.role; if ((role === 'switcher' || role === 'top') && !checking()) this.loadSettings(cx);
    if (role === 'top' && !checking()) { hydrateDefaultAgent({ appHome, readTextFile, setShared, checking }); hydrateSpaceFolders({ appHome, readTextFile, setShared, checking }); hydratePins({ appHome, readTextFile, setShared, checking }); hydratePersonas({ appHome, readTextFile, setShared, checking }); startPersonaSyncLoop(this, cx, { exec, appHome, fs, readTextFile, shared, setShared, checking, visible: () => appWindow()?.visible }); startAutoUpdateLoop(this, cx, { exec, appHome, readTextFile, shared, setShared, run, notify, checking, visible: () => appWindow()?.visible, isWin: appWindow()?.platform === 'windows' }); hydrateSidebarState({ appHome, readTextFile, setShared, shared, checking }); hydrateVerboseMode(); this.initDori(cx); this.startNavLoop(cx); this.startSyncLoop(cx); }
    if (role === 'sidebar') initSidebarControls(this, cx, { InputState });
    else if (role === 'switcher') initKeySettings(this, cx, { InputState, checking });
    else if (role === 'artifact-viewer' && !checking()) this.loadArtifact(cx);
    else if (role === 'image-viewer') initImageViewer(this, cx, props(), { appHome, exec, readTextFile, checking });
    else if (role === 'artifact-sidebar' || role === 'right-drawer') initArtifactSidebar(this, cx, { InputState, ScrollHandle, checking });
    else if (role === 'slash-picker') this.initSlashOverlay(cx);
    else if (role === 'launcher') initLauncherState(this, cx, props(), { InputState, knownAgents, checking, appHome, readTextFile, setShared, shared, spaces, panes, terminals });
    else if (role === 'machines') initMachinesPage(this, cx, { exec, checking, readTextFile });
    else if (role === 'persona-editor') initPersonaEditor(this, cx, props(), { InputState, shared });
    else if (!role || role === 'feed') this.initFeed(cx);
  }

  initDori(cx) { runInitDori(cx, { machinesList: machines(), depsAddrList: [...agents().map((a) => a?.address), ...terminals().map((t) => t?.address)], appHome, readTextFile, exec, hc, checking, shared, setShared }, this); }

  ownTarget() {
    const allA = agents(), allP = panes(), live = terminals().filter((tm) => tm.state === 'live'), dori = shared(DORI_INFO_KEY);
    const hit = resolveOwnFeedContext({ role: props()?.role, paneId: props()?.paneId, layoutTree: layout(), shared, allSpaces: spaces(), allPanes: allP, allAgents: allA, liveTerminals: live, doriInfo: dori, doriHc: shared(DORI_FEED_KEY)?.hc, makeDoriTarget, resolveRoomForAddr: (a) => resolveRoomForAddr(a, allP, allA, live), enrichDoriHcTarget });
    return hit?.target || getCurrentTarget();
  }

  initFeed(cx) {
    const own = () => this.ownTarget();
    this.answerFocus = cx.focus_handle(); this.depthFocus = cx.focus_handle(); initAnswerInput(this, cx, { InputState, getTarget: own });
    this.ta = TextareaState.new({ placeholder: '메시지 입력…   @ 파일   / · $ 스킬/명령어' });
    this.ta.set_auto_grow(1, 5); this.ta.set_soft_wrap(true);
    this.ta.on('change', (_e, cx) => {
      if (this.syncingDraft) return;
      const tgt = own();
      updateActiveDraft(this, tgt?.address, this.ta.value(), { setShared });
      resetComposerDraftMentions(this);
      const cur = resolveCursorOffset(this.ta, this.draft);
      if (detectSlashQuery(this.draft, false, null, cur).open) this.refreshSlash(cx, tgt, false);
      else if (!tgt?.isRoom && !tgt?.isDori && detectFileMention(this.draft, false, null, cur).open) refreshFileCatalog(this, cx, tgt, activeSpace()?.folder || '', false);
      cx.notify();
    });
    this.ta.on('focus', (_e, cx) => { this.inputFocused = true; this.scrollToBottom(cx, true); syncComposerShortcuts(this, cx, shared, { isMac: appWindow()?.platform === 'macos' }); cx.notify(); });
    this.ta.on('blur', (_e, cx) => { this.inputFocused = false; cx.notify(); });
    this.ta.on('paste_other', (_e, cx) => pasteClipboardImage(this, cx, { appHome, checking, exec, fs, notify, shared, getTargetAddress: () => own()?.address || resolveFeedPaneAddress(props()?.paneId || PRIMARY_FEED_ID, { shared, isSplit: hasFeedSplits(layout()) }) }));
    if (checking()) return;
    hydrateChatShortcuts(this, cx, { appHome, checking, exec, fs, readTextFile, setShared, shared, watchFolder, writeTextFile, isMac: () => appWindow()?.platform === 'macos' });
    hydratePins({ appHome, readTextFile, setShared, checking }); hydratePersonas({ appHome, readTextFile, setShared, checking }); hydrateVerboseMode(); this.initDori(cx); this.startFeedLoop(cx); this.startPolling(cx);
    const target = own();
    if (target?.address) { this.refreshTranscript(cx, target.address, true); this.refreshNative(cx, target, true, true); this.refreshSlash(cx, target, false); }
  }

  initSlashOverlay(cx) { this.slashFilterInput = InputState.new({ placeholder: '커맨드 검색…' }); this.slashFilterInput.on('change', (_e, cx) => { this.slashFilter = this.slashFilterInput.value(); cx.notify(); }); if (!checking()) this.loadSlashOverlay(cx, false); }
  loadSlashOverlay(cx, force = false) { const p = props() || {}, target = { address: p.address, cwd: p.cwd || '', machine: p.machine || null }, provider = String(p.provider || 'generic'); this.slashOverlayLoading = true; cx.spawn(async (cx) => { try { this.slashOverlayList = await this.slashCatalog.load(slashCacheKey(target, provider), () => probeSlashCommands(target, provider), force); } finally { this.slashOverlayLoading = false; cx.notify(); } }); }
  loadSettings(cx) { cx.spawn(async (cx) => { const s = await readSettingsState().catch(() => null); if (s) { this.person = s.person; this.personLoaded = true; syncAppearanceShared(s.person); } cx.notify(); }); }
  saveAppearance(mode, cx) { cx.spawn(async (cx) => { const n = await saveAppearanceCAS(mode); if (n) { this.person = n; this.personLoaded = true; } cx.notify(); }); }
  loadArtifact(cx, artOverride = null, force = false) { runLoadArtifact(this, cx, artOverride, props(), force); }
  async close() { if (props()?.role === 'right-drawer') clearRightDrawerIfMatches(props()?.overlay, { shared, setShared }); stopWorkspaceWatcher(this); this.sidebarSearchInput?.release?.(); releaseChatViewResources(this, releasePersonaEditor); }
  isConfirming(key) { return Boolean(this.confirmClose && this.confirmClose.key === key && Date.now() < this.confirmClose.expiresAt); }
  requestClose(key, actionFn, cx) { if (this.isConfirming(key)) { this.confirmClose = null; actionFn(); cx.notify(); return; } this.confirmClose = { key, expiresAt: Date.now() + 4000 }; cx.notify(); if (!checking()) cx.timer.after(4100, (cx) => { if (this.confirmClose?.key === key && Date.now() >= this.confirmClose.expiresAt) { this.confirmClose = null; cx.notify(); } }); }
  focusComposer(cx, force = false) { if (!force && isInteractionLocked(this.answerDrafts, this.ownTarget()?.address)) return; this.ta?.focus(); cx?.timer?.after(60, () => { if (force || !isInteractionLocked(this.answerDrafts, this.ownTarget()?.address)) this.ta?.focus(); }); }
  scrollToBottom(cx, force = false) { if (!force && isInteractionLocked(this.answerDrafts, this.lastAddr)) { this.hasUnseenBelow = true; return; } if (!shouldFollowBottom(this.stickToBottom, force)) { this.hasUnseenBelow = true; return; } this.stickToBottom = true; this.hasUnseenBelow = false; const snap = () => { if (this.bottomIndex >= 0) this.scroll.scroll_to_item(this.bottomIndex); }; snap(); cx?.timer?.after(30, snap); cx?.timer?.after(140, snap); cx?.timer?.after(350, snap); }
  refreshNative(cx, target, forceScroll = false, force = false) { runNativeRefresh(this, cx, target, forceScroll, force); }
  refreshTranscript(cx, address, forceScroll = false) { runTranscriptRefresh(this, cx, address, forceScroll); }
  refreshSlash(cx, target, force = false) { runSlashRefresh(this, cx, target, force); }
  insertSlashCommand(name, cx) { runSlashInsert(this, name, cx, this.ownTarget()?.address || ''); } sendSlashCommand(name, cx, trigger = '/') { runSlashSend(this, name, this.ownTarget(), cx, trigger); }
  toggleSlashMenu(cx) { toggleSlashMenu(this, this.ownTarget(), cx); } closeSlashMenu(cx) { this.slashManualOpen = false; this.slashDismissedAt = this.draft; cx.notify(); }
  moveSlashSel(delta, cx) { moveSlashSel(this, this.ownTarget(), delta, cx); } confirmSlashSel(cx, runNow) { confirmSlashSel(this, this.ownTarget(), cx, runNow); }
  setViewMode(mode, cx) { setExplicitView(this, mode, cx); } toggleChatTerminal(cx) { toggleExclusiveView(this, cx); } stepAgent(cx, delta) { stepAgentTarget(this, cx, delta); } stepSpace(cx, delta) { stepSpaceTarget(this, cx, delta); } stepTab(cx, delta) { stepTabTarget(this, cx, delta); } selectTabNum(cx, n) { selectTabByIndex(this, cx, n); }
  openMoveTo(cx, target = null) { openMoveDialog(target || this.ownTarget(), cx, { appHome, checking, openOverlay, readTextFile, notify }); } openMenu(kind, targetObj, cx) { openContextMenu(kind, targetObj, cx, { appHome, checking, openOverlay, readTextFile }); }
  openImageViewer(entry, ref) { openSessionImageViewer(entry, ref, this.ownTarget()?.address); } openArtifactViewer(art) { openSessionArtifactViewer(art, this.ownTarget()?.address); } openArtifactModal(art) { openSessionArtifactModal(art, this.ownTarget()?.address); } startArtifactSync(cx) { runStartArtifactSync(this, cx); }

  selectItem(item, openTerminal, cx) {
    const role = props()?.role, split = hasFeedSplits(layout());
    if (!openTerminal && split) {
      const targetPane = (!role || role === 'feed') ? (props()?.paneId || PRIMARY_FEED_ID) : (shared(SPLIT_ACTIVE_PANE_KEY) || PRIMARY_FEED_ID);
      setPaneTarget(targetPane, item.address, { shared, setShared }); setShared(SPLIT_ACTIVE_PANE_KEY, targetPane); setShared(TARGET_KEY, item.address); emitFeedPulse(item.address, { focus: true }); cx.notify(); return;
    }
    setShared(TARGET_KEY, item.address); markExplicitTarget(item.address, setShared);
    if (item.isDori || item.isRoom) { applyTargetView(this, item, cx); return; }
    if (openTerminal) { if (item.isSubAgent) { run('terminal.peek', { terminal: item.address }); return; } setGlobalViewMode('terminal', cx); }
    if (item.spaceId) run('space.select', { id: item.spaceId }); if (item.tabId) run('tab.select', { id: item.tabId });
    if (item.paneId && !openTerminal) run('pane.focus', { pane: item.paneId });
    applyTargetView(this, item, cx);
  }
  startNavLoop(cx) {
    cx.spawn(async (cx) => {
      for (;;) {
        const cmd = await nextCommand(); if (!cmd) break;
        const rpDeps = { shared, setShared, run, openOverlay, closeOverlay, layout };
        const nav = { history: openHistory, 'agent-prev': () => this.stepAgent(cx, -1), 'agent-next': () => this.stepAgent(cx, 1), 'space-prev': () => this.stepSpace(cx, -1), 'space-next': () => this.stepSpace(cx, 1), 'tab-prev': () => this.stepTab(cx, -1), 'tab-next': () => this.stepTab(cx, 1), 'toggle-thread': () => this.toggleChatTerminal(cx), 'move-to': () => this.openMoveTo(cx), 'open-git': () => openRightPanel('git', rpDeps), 'open-dag': () => openRightPanel('dag', rpDeps), 'open-overview': () => openRightPanel('overview', rpDeps), 'open-members': () => openRightPanel('members', rpDeps), 'open-room': () => { const sp = activeSpace(); if (sp) selectProjectRoom(this, sp, cx, { setShared, run, TARGET_KEY, emitFeedPulse }); }, 'open-persona-editor': () => { const cur = getCurrentTarget(), allSp = spaces(), sp = activeSpace(), rc = resolveRoomViewContext({ channel: sp, activeTarget: cur, allSpaces: allSp, allPanes: panes(), allAgents: agents(), liveTerminals: terminals().filter((tm) => tm.state === 'live') }), s = (cur && !cur.isRoom && !cur.isDori) ? cur : rc.roomSessions[0]; if (s) openPersonaEditor(s, rc.personaMap.get(s.address) || rc.activePersona, { openOverlay }); } };
        const tm = /^tab-([1-9])$/.exec(cmd); if (tm) this.selectTabNum(cx, Number(tm[1])); else if (nav[cmd]) nav[cmd](); else if (cmd === 'refresh' || cmd === 'focus-input' || cmd === 'focus') emitFeedPulse(getCurrentTarget()?.address || '', { focus: cmd !== 'refresh' });
        cx.notify();
      }
    });
  }

  startSyncLoop(cx) { watchHistory(cx); cx.timer.every(1000, (cx) => tickTopSync(this, cx, { visible: appWindow()?.visible })); }

  startFeedLoop(cx) {
    cx.spawn(async (cx) => {
      for (;;) {
        const cmd = await nextCommand(); if (!cmd) break;
        if (cmd === 'focus' || cmd === 'focus-input') this.focusComposer(cx);
        else if (cmd === 'preview') openPreview(this, cx);
        else if (cmd === 'voice-toggle') { const cur = this.ownTarget(); triggerSmartVoiceDictate(this, cur, cur?.isDori || cur?.isRoom ? 'generic' : detectProvider(cur), cx, voiceCallDeps()); }
        else if (cmd === 'voice-call') { const cur = this.ownTarget(); startOrToggleCallMode(this, cur, cur?.isDori || cur?.isRoom ? 'generic' : detectProvider(cur), cx, voiceCallDeps()); }
        else if (cmd === 'move-to') this.openMoveTo(cx);
        else if (cmd === 'toggle-reports') toggleReportsFilter(this, this.ownTarget());
        else if (cmd === 'open-mention') toggleComposerMentionCmd(this, this.ownTarget(), cx);
        else if (cmd === 'refresh') { const cur = this.ownTarget(); if (cur?.address) { this.refreshTranscript(cx, cur.address, true); this.refreshNative(cx, cur, true, true); this.refreshSlash(cx, cur, true); } }
        cx.notify();
      }
    });
  }

  refreshRoom(cx, force = false) {
    const target = this.ownTarget(), allSp = spaces(), sp = (target?.spaceId && allSp.find((s) => s.id === target.spaceId)) || activeSpace();
    if (!sp) return;
    const { roomSessions } = resolveRoomViewContext({ channel: sp, activeTarget: target, allSpaces: allSp, allPanes: panes(), allAgents: agents(), liveTerminals: terminals().filter((tm) => tm.state === 'live') });
    runRoomRefresh(this, cx, roomSessions, force);
  }

  startPolling(cx) {
    cx.timer.every(1500, (cx) => {
      if (checking() || appWindow()?.visible === false) return;
      syncComposerShortcuts(this, cx, shared, { isMac: appWindow()?.platform === 'macos' });
      const target = this.ownTarget(); if (!target?.address) return;
      const key = `${target.address}:${target.seq ?? ''}:${target.status ?? ''}`, switched = target.address !== this.lastAddr;
      const finishedEdge = shouldForcePostTurnProbe(switched ? '' : (this.lastPolledStatus || ''), target.status);
      this.lastPolledStatus = target.status || '';
      if (finishedEdge) { this.forceRefreshUntil = Math.max(this.forceRefreshUntil || 0, Date.now() + 2500); emitWorkspaceSync({ cwd: target.cwd || '', address: target.address, reason: 'turn-done', setShared, shared }); }
      const activeStream = target.status === 'working' || Date.now() < this.forceRefreshUntil;
      if (target.isRoom) { if (switched) { this.lastAddr = target.address; this.stickToBottom = true; publishSessionArtifacts(target, null, { loading: false, guardCurrent: true }); } this.refreshRoom(cx, switched); return; }
      if (target.isDori) { if (switched || (Date.now() - this.lastDoriPollAt) >= 2500) { this.lastAddr = target.address; this.lastDoriPollAt = Date.now(); this.refreshTranscript(cx, target.address, switched); } return; }
      const spId = activeSpace()?.id || '';
      if (spId && spId !== this._dutyWarmSpace) { this._dutyWarmSpace = spId; this.refreshRoom(cx, false); }
      if (switched || finishedEdge || key !== this.lastPollKey || activeStream || !this.transcripts.has(target.address)) { this.lastAddr = target.address; this.lastPollKey = key; if (switched) publishSessionArtifacts(target, this.nativeData.get(target.address), { loading: detectProvider(target) !== 'generic' && !this.nativeData.has(target.address), guardCurrent: true }); this.refreshTranscript(cx, target.address, switched || finishedEdge); }
      if (switched) { this.stickToBottom = true; this.refreshSlash(cx, target, false); }
      if (detectProvider(target) !== 'generic' && (switched || finishedEdge || (Date.now() - (this.lastProbeAt.get(target.address) || 0)) >= (activeStream ? 1800 : 8000))) this.refreshNative(cx, target, switched || finishedEdge, switched || finishedEdge);
    });
  }

  send(cx) {
    const target = this.ownTarget(), allSp = spaces(), sp = (target?.spaceId && allSp.find((s) => s.id === target.spaceId)) || activeSpace();
    const rc = resolveRoomViewContext({ channel: sp, activeTarget: target, allSpaces: allSp, allPanes: panes(), allAgents: agents(), liveTerminals: terminals().filter((tm) => tm.state === 'live') });
    runSendMessage(this, target, cx, { ...rc, refreshRoom: (nCx, force) => runRoomRefresh(this, nCx, rc.roomSessions, force) });
  }

  render(cx) {
    this._renderCx = cx; const base = theme(), role = props()?.role;
    const t = base.background?.toLowerCase() === '#ffffff' ? { ...base, foreground: '#1d1d1f', chrome: '#f5f5f7', muted: '#5f636c', dim: '#737783', accent: '#0066cc', selected: '#e4effc', hover: '#ebedf1', border: '#e5e6e9', input: '#d7d9df' } : base;
    if (isToastOverlayProps(props())) return renderChatToast({ t });
    if (role === 'history') return renderHistory(this, t);
    if (role === 'switcher') return renderSwitcher({ view: this, t, feedHidden: isHidden('feed') });
    if (role === 'image-viewer') return renderImageViewer({ view: this, t });
    if (role === 'artifact-viewer') return renderArtifactViewer({ view: this, t }, false);
    if (role === 'artifact-sidebar') return renderRightSidebar({ view: this, t, cx, art: shared(ARTIFACT_KEY) || null });
    if (role === 'right-drawer') return renderRightDrawerOverlay({ view: this, t, cx, art: shared(ARTIFACT_KEY) || null });
    if (role === 'slash-picker' || role === 'launcher') return role === 'slash-picker' ? renderSlashOverlay({ view: this, t }) : renderLauncherOverlay({ view: this, t, cx });
    if (role === 'machines' || role === 'persona-editor') return role === 'machines' ? renderMachinesOverlay({ view: this, t, readTextFile }) : renderPersonaEditorOverlay({ view: this, t });
    if (role === 'slot-header' || role === 'top') return role === 'slot-header' ? renderSlotHeader({ view: this, t }) : renderTopBar({ view: this, t, sidebarHidden: isHidden('sidebar'), artifactHidden: isHidden('artifact-pane') });
    const allAgents = agents(), allPanes = panes(), paneCountByTab = new Map();
    for (const p of allPanes) if (p.tab) paneCountByTab.set(p.tab, (paneCountByTab.get(p.tab) || 0) + 1);
    const allSpaces = spaces(), liveTerminals = terminals().filter((tm) => tm.state === 'live'), paneMap = new Map(allPanes.map((p) => [p.pane, p])), channel = activeSpace();
    let { tabItems, subItems, allItems } = buildChannelItems(channel, allPanes, allAgents, liveTerminals), viewChannel = channel;
    const paneId = props()?.paneId || PRIMARY_FEED_ID, isFeed = !role || role === 'feed', doriInfo = shared(DORI_INFO_KEY);
    const paneHit = resolveOwnFeedContext({ role, paneId, layoutTree: layout(), shared, allSpaces, allPanes, allAgents, liveTerminals, doriInfo, doriHc: shared(DORI_FEED_KEY)?.hc, makeDoriTarget, resolveRoomForAddr: (a) => resolveRoomForAddr(a, allPanes, allAgents, liveTerminals), enrichDoriHcTarget });
    if (paneHit?.channel) { viewChannel = paneHit.channel; tabItems = paneHit.tabItems; subItems = paneHit.subItems; }
    const savedTarget = isFeed ? resolveFeedPaneAddress(paneId, { shared, isSplit: hasFeedSplits(layout()) }) : shared(TARGET_KEY);
    const activeTarget = paneHit?.target || enrichDoriHcTarget(resolveActiveTarget(channel, allItems, allAgents, paneMap, savedTarget, doriInfo, focused()?.terminal, makeDoriTarget, liveTerminals, (a) => resolveRoomForAddr(a, allPanes, allAgents, liveTerminals), { preferSaved: isExplicitTargetFresh(shared(TARGET_SET_AT_KEY), savedTarget) }), shared(DORI_FEED_KEY)?.hc, liveTerminals, doriInfo?.machine || null);
    const roomCtx = resolveRoomViewContext({ channel: viewChannel, activeTarget, allSpaces, allPanes, allAgents, liveTerminals });
    const baseCtx = { view: this, t, channel: viewChannel, allAgents, allPanes, paneMap, paneCountByTab, liveTerminals, tabItems, subItems, activeTarget, ...roomCtx, artifactHidden: !isRightPanelOpen({ shared, layout }) };
    if (role === 'sidebar') return renderSidebar(baseCtx); if (role === 'thread') return renderThreadBar(baseCtx); if (role === 'pane') return renderPaneHeader(baseCtx);
    if (role === 'statusbar') return renderStatusInspector({ ...baseCtx, target: activeTarget, provider: activeTarget?.isDori || activeTarget?.isRoom ? 'generic' : detectProvider(activeTarget), isTerminalBar: true });
    syncFeedOnRender(this, cx, activeTarget);
    const provider = activeTarget?.isDori || activeTarget?.isRoom ? 'generic' : detectProvider(activeTarget), nativeState = activeTarget?.address && !activeTarget?.isDori && !activeTarget?.isRoom ? this.nativeData.get(activeTarget.address) : null;
    const transcript = activeTarget?.address && !activeTarget?.isRoom ? this.transcripts.get(activeTarget.address) : null, usingNativeTurns = Boolean(nativeState?.turns?.length);
    const menus = buildComposerMenuState({ view: this, activeTarget, channel: viewChannel, provider, nativeState, cx, spaceList: allSpaces, allPanes, allAgents, liveTerminals, roomSessions: roomCtx.roomSessions, personaMap: roomCtx.personaMap });
    const livePrompt = activeTarget?.isDori || activeTarget?.isRoom ? null : memoDetectPendingPrompt(this, { status: activeTarget?.status, nativePrompt: nativeState?.pendingPrompt, rawScreen: transcript?.raw }, detectPendingPrompt);
    const sp = buildFeedSplitProps(this, paneId, activeTarget, { layout, run, shared, setShared, allSpaces, allPanes, allAgents, liveTerminals });
    const feedCtx = { ...baseCtx, ...menus, ...sp.splitMeta, target: activeTarget, provider, nativeState, transcript, usingNativeTurns, onSplitRight: sp.onSplitRight, onSplitDown: sp.onSplitDown, onClosePane: sp.onClosePane, onSwapPane: sp.onSwapPane, onTogglePaneMode: sp.onTogglePaneMode, roomSent: activeTarget?.isRoom ? (this.roomSentBySpace.get(roomSentKey(activeTarget)) || []) : [], turns: usingNativeTurns ? nativeState.turns : (transcript?.turns || []), targetMachine: resolveTargetMachine(activeTarget), canSend: Boolean((this.draft.trim() || this.attachments.some((a) => !a.pending)) && !this.attachments.some((a) => a.pending) && activeTarget && !this.sending), pendingPrompt: resolveActivePrompt(this.answerDrafts, activeTarget?.address, livePrompt, activeTarget?.status) };
    const doriSubBar = activeTarget?.isDori ? renderDoriSourceBar(feedCtx) : null, callBanner = renderActiveCallBanner(feedCtx), depthArt = renderFeedArtifactDepth({ ...feedCtx, cx }), splitDrag = getSplitDrag({ shared });
    return v_flex().id(`feed-root-${paneId}`).relative().size_full().bg(t.background).text_color(t.foreground).overflow_hidden().when(sp.splitMeta.splitCount > 1, (el) => el.border_t(2).border_color(sp.splitMeta.isActivePane ? t.accent : t.border)).on_size_change((sz, cx) => syncMeasuredWidth(this, 'feedWidth', sz?.width, settings()?.zoom, cx))
      .on_mouse_down('left', (_e, cx) => { if (sp.splitMeta.splitCount > 1 && !sp.splitMeta.isActivePane) { setShared(SPLIT_ACTIVE_PANE_KEY, paneId); if (activeTarget?.address) setShared(TARGET_KEY, activeTarget.address); cx.notify(); } }).on_mouse_up('left', (_e, cx) => { clearDrag(this, cx); clearSplitDrag({ setShared }); }).on_drop((e, cx) => { if (e?.paths?.length) appendAttachments(this, e.paths, cx); })
      .child(renderFeedHeader(feedCtx)).when(!activeTarget?.isDori, (el) => el.child(renderFeedTitleBar(feedCtx) || div())).when(Boolean(callBanner), (el) => el.child(callBanner)).when(Boolean(doriSubBar), (el) => el.child(doriSubBar))
      .when(Boolean(depthArt), (el) => el.child(depthArt))
      .when(!depthArt, (el) => el
        .child(v_flex().id(`feed-scroll-${paneId}`).track_scroll(this.scroll)
          .on_size_change((s, cx) => { const room = Math.round(s.height / (settings()?.zoom || 1)); if (room !== this.videoRoom) { this.videoRoom = room; cx.notify(); } })
          .flex_1().w_full().min_w(0).min_h(0).overflow_y_scrollbar().px(20).pt(14).pb(20).gap(12)
          .on_scroll_wheel((e, cx) => { const off = this.scroll?.offset?.(), vp = this.scroll?.viewport_size?.(), cs = this.scroll?.content_size?.(), next = nextStickyAfterWheel(this.stickToBottom, e.delta.y, off?.y ?? 0, vp?.height ?? 0, cs?.height ?? 0); if (next !== this.stickToBottom) { this.stickToBottom = next; if (next) this.hasUnseenBelow = false; cx.notify(); } })
          .children(buildFeedChildren(feedCtx)))
        .when(Boolean(feedCtx.pendingPrompt), (x) => x.child(renderAnswerCard(feedCtx)))
        .child(renderComposer(feedCtx)))
      .child(renderStatusInspector(feedCtx) || div()).when(Boolean(splitDrag && splitDrag.sourcePaneId !== paneId), (el) => el.child(renderSplitDropOverlay({ view: this, paneId, drag: splitDrag, t, onDrop: sp.onDrop, onCancel: sp.onCancel })));
  }
}
