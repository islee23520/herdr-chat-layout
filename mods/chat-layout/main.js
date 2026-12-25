import { openHistory, renderHistory, watchHistory } from './ui/history.js';
import { openPreview } from './ui/preview.js';
import * as fs from 'fs/promises';
import { View, div } from 'gpui-kit';
import { InputState, ScrollHandle, TextareaState, v_flex } from 'gpui-base';
import { agents, appHome, checking, exec, focused, hc, knownAgents, machines, nextCommand, notify, openOverlay, panes, props, readTextFile, run, setShared, shared, settings, spaces, terminals, theme, watchFolder, window as appWindow, writeTextFile } from 'herdr';
import { isInteractionLocked, resolveActivePrompt } from './lib/answer-state.js';
import { ARTIFACT_KEY, SIDEBAR_PANEL_KEY, TARGET_KEY, buildChannelItems, resolveActiveTarget, wantsTerminalView } from './lib/channels.js';
import { pasteClipboardImage } from './lib/clipboard.js';
import { appendAttachments, runSendMessage } from './lib/composer-actions.js';
import { clearDrag } from './lib/drag-reorder.js';
import { activeSpace, applyTargetView, getCurrentTarget, getOverrides, isHidden, publishSessionArtifacts, runLoadArtifact, runNativeRefresh, runStartArtifactSync, runTranscriptRefresh, selectTabByIndex, setExplicitView, setOverride, stepAgentTarget, stepSpaceTarget, stepTabTarget, syncExternalSpaceTab, tickTopSync, toggleExclusiveView } from './lib/controller.js';
import { runInitDori } from './lib/dori-client.js';
import { DORI_INFO_KEY, isDoriAddress, makeDoriTarget } from './lib/dori-state.js';
import { updateActiveDraft } from './lib/draft-sync.js';
import { emitFeedPulse, syncFeedOnRender } from './lib/feed-sync.js';
import { confirmSlashSel, moveSlashSel, runSlashInsert, runSlashRefresh, runSlashSend, toggleSlashMenu } from './lib/slash-actions.js';
import { baseName } from './lib/format.js';
import { initImageViewer } from './lib/image-zoom.js';
import { initLauncherState, hydrateDefaultAgent } from './lib/launcher.js';
import { hydratePins } from './lib/pins.js';
import { buildComposerMenuState, refreshFileCatalog } from './lib/file-mention-actions.js';
import { syncMeasuredWidth } from './lib/sidebar-groups.js';
import { FileCatalog, detectFileMention } from './lib/file-mentions.js';
import { ImageCacheManager } from './lib/media.js';
import { openContextMenu, openMoveDialog } from './lib/move-to.js';
import { detectPendingPrompt } from './lib/prompt-detect.js';
import { hydrateVerboseMode, readSettingsState, saveAppearanceCAS, syncAppearanceShared } from './lib/settings-store.js';
import { SlashCatalog, slashCacheKey } from './lib/slash.js';
import { SHORTCUTS_KEY, applyComposerKeyBindings, defaultShortcutMap, hydrateChatShortcuts, syncComposerShortcuts } from './lib/shortcuts.js';
import { nextStickyAfterWheel, shouldFollowBottom } from './lib/transcript.js';
import { toggleVoiceInput } from './lib/voice.js';
import { detectProvider, probeSlashCommands } from './providers/index.js';
import { renderComposer } from './ui/composer.js';
import { initKeySettings } from './ui/keys-settings.js';
import { initArtifactSidebar, renderRightSidebar } from './ui/right-sidebar.js';
import { initAnswerInput, renderAnswerCard } from './ui/answer-card.js';
import { renderDoriSourceBar } from './ui/dori-bar.js';
import { renderFeedHeader, renderFeedTabStrip } from './ui/feedbar.js';
import { renderStatusInspector } from './ui/inspector.js';
import { renderLauncherOverlay } from './ui/launcher.js';
import { buildFeedChildren } from './ui/messages.js';
import { renderSidebar } from './ui/sidebar.js';
import { renderSlashOverlay } from './ui/slash-menu.js';
import { renderPaneHeader, renderThreadBar } from './ui/threadbar.js';
import { renderSwitcher, renderTopBar } from './ui/topbar.js';
import { openImageModal, renderArtifactViewer, renderImageViewer } from './ui/viewers.js';

export default class Chat extends View {
  init(_props, cx) {
    Object.assign(this, {
      sent: new Map(), transcripts: new Map(), nativeData: new Map(), lastProbeAt: new Map(), answerDrafts: new Map(), collapsed: new Map(),
      workToggles: new Map(), attachments: [], nextAttId: 1, nextMsgId: 1, sending: false, lastDoriPollAt: 0,
      inputFocused: false, draft: '', scroll: ScrollHandle.new(), artifactScroll: ScrollHandle.new(), sidebarScroll: ScrollHandle.new(), sideScroll: ScrollHandle.new(),
      appliedKeysVer: 0, bottomIndex: -1, stickToBottom: true, hasUnseenBelow: false, readingAddr: null, probingAddr: null,
      lastAddr: null, lastRenderedAddr: null, lastPulseSeq: 0, lastPollKey: null, lastAutoSyncAddr: null, forceRefreshUntil: 0, confirmClose: null,
      inspectorTab: null, switcherTab: props()?.tab || 'theme', person: {}, personLoaded: false,
      viewerZoom: 1, artifactContent: '', artifactLoading: false, artifactError: null, artifactLoadedKey: '',
      slashManualOpen: false, slashSel: 0, slashTop: 0, slashOverlayList: [], slashOverlayLoading: false, slashFilter: '', mentionManualOpen: false, mentionSel: 0,
      fileManualOpen: false, fileSel: 0, fileTop: 0, fileDismissedAt: null, copiedId: null, activeSel: null, voiceState: 'idle', voiceBackend: null,
    });
    this.imgCache = new ImageCacheManager({ exec, fs, appHome, checking }); this.slashCatalog = new SlashCatalog(); this.fileCatalog = new FileCatalog();
    const role = props()?.role;
    if ((role === 'switcher' || role === 'top') && !checking()) this.loadSettings(cx);
    if (role === 'top' && !checking()) { hydrateDefaultAgent({ appHome, readTextFile, setShared, checking }); hydratePins({ appHome, readTextFile, setShared, checking }); this.initDori(cx); this.startNavLoop(cx); this.startSyncLoop(cx); }
    if (role === 'switcher') initKeySettings(this, cx, { InputState, checking });
    if (role === 'artifact-viewer' && !checking()) this.loadArtifact(cx);
    if (role === 'image-viewer') initImageViewer(this, cx, props(), { appHome, exec, readTextFile, checking });
    if (role === 'artifact-sidebar') initArtifactSidebar(this, cx, { InputState, ScrollHandle, checking });
    if (role === 'statusbar' && !checking()) this.startArtifactSync(cx);
    if (role === 'slash-picker') this.initSlashOverlay(cx);
    if (role === 'launcher') initLauncherState(this, cx, props(), { InputState, knownAgents, checking, appHome, readTextFile, setShared });
    if (!role || role === 'feed') this.initFeed(cx);
  }

  initDori(cx) { runInitDori(cx, { machinesList: machines(), depsAddrList: [...agents().map((a) => a?.address), ...terminals().map((t) => t?.address)], appHome, readTextFile, exec, hc, checking, shared, setShared }, this); }

  initFeed(cx) {
    this.answerFocus = cx.focus_handle(); initAnswerInput(this, cx, { InputState, getTarget: getCurrentTarget });
    this.ta = TextareaState.new({ placeholder: '메시지 입력…   @ 파일   / 명령어' });
    this.ta.set_auto_grow(1, 5); this.ta.set_soft_wrap(true);
    this.ta.on('change', (_e, cx) => {
      if (this.syncingDraft) return;
      updateActiveDraft(this, getCurrentTarget()?.address, this.ta.value(), { setShared }); this.slashSel = 0; this.slashTop = 0; this.mentionSel = 0; this.fileSel = 0; this.fileTop = 0;
      if (this.fileDismissedAt && this.fileDismissedAt !== this.draft) this.fileDismissedAt = null;
      if (this.draft.startsWith('/')) this.refreshSlash(cx, getCurrentTarget(), false);
      else if (detectFileMention(this.draft).open) refreshFileCatalog(this, cx, getCurrentTarget(), activeSpace()?.folder || '', false);
      cx.notify();
    });
    this.ta.on('focus', (_e, cx) => { this.inputFocused = true; applyComposerKeyBindings(this, cx, shared(SHORTCUTS_KEY)?.map || defaultShortcutMap(), 0, { isMac: appWindow()?.platform === 'macos' }); cx.notify(); });
    this.ta.on('blur', (_e, cx) => { this.inputFocused = false; cx.notify(); });
    this.ta.on('paste_other', (_e, cx) => pasteClipboardImage(this, cx, { appHome, checking, exec, fs, notify }));
    applyComposerKeyBindings(this, cx, defaultShortcutMap(), 0, { isMac: appWindow()?.platform === 'macos' });
    if (checking()) return;
    hydrateChatShortcuts(this, cx, { appHome, checking, exec, readTextFile, setShared, shared, watchFolder, writeTextFile, isMac: () => appWindow()?.platform === 'macos' });
    hydratePins({ appHome, readTextFile, setShared, checking }); hydrateVerboseMode(); this.initDori(cx); this.startFeedLoop(cx); this.startPolling(cx);
    const target = getCurrentTarget();
    if (target?.address) { this.refreshTranscript(cx, target.address, true); this.refreshNative(cx, target, true, true); this.refreshSlash(cx, target, false); }
  }

  initSlashOverlay(cx) {
    this.slashFilterInput = InputState.new({ placeholder: '커맨드 검색…' }); this.slashFilterInput.on('change', (_e, cx) => { this.slashFilter = this.slashFilterInput.value(); cx.notify(); });
    if (!checking()) this.loadSlashOverlay(cx, false);
  }
  loadSlashOverlay(cx, force = false) {
    const p = props() || {}, target = { address: p.address, cwd: p.cwd || '', machine: p.machine || null }, provider = String(p.provider || 'generic'); this.slashOverlayLoading = true;
    cx.spawn(async (cx) => { try { this.slashOverlayList = await this.slashCatalog.load(slashCacheKey(target, provider), () => probeSlashCommands(target, provider), force); } finally { this.slashOverlayLoading = false; cx.notify(); } });
  }

  async close() { [this.ta, this.scroll, this.artifactScroll, this.artifactListScroll, this.sidebarScroll, this.sideScroll, this.slashFilterInput, this.launcherFolderInput, this.artifactSearchInput, this.answerInput, this.keyEditInput].forEach((x) => x?.release?.()); }
  loadSettings(cx) { cx.spawn(async (cx) => { const s = await readSettingsState().catch(() => null); if (s) { this.person = s.person; this.personLoaded = true; syncAppearanceShared(s.person); } cx.notify(); }); }
  saveAppearance(mode, cx) { cx.spawn(async (cx) => { const n = await saveAppearanceCAS(mode); if (n) { this.person = n; this.personLoaded = true; } cx.notify(); }); }

  loadArtifact(cx, artOverride = null, force = false) { runLoadArtifact(this, cx, artOverride, props(), force); }

  isConfirming(key) { return Boolean(this.confirmClose && this.confirmClose.key === key && Date.now() < this.confirmClose.expiresAt); }
  requestClose(key, actionFn, cx) {
    if (this.isConfirming(key)) { this.confirmClose = null; actionFn(); cx.notify(); return; }
    this.confirmClose = { key, expiresAt: Date.now() + 4000 }; cx.notify();
    if (!checking()) cx.timer.after(4100, (cx) => { if (this.confirmClose?.key === key && Date.now() >= this.confirmClose.expiresAt) { this.confirmClose = null; cx.notify(); } });
  }

  focusComposer(cx, force = false) {
    if (!force && isInteractionLocked(this.answerDrafts, getCurrentTarget()?.address)) return;
    this.ta?.focus(); cx?.timer?.after(60, () => { if (force || !isInteractionLocked(this.answerDrafts, getCurrentTarget()?.address)) this.ta?.focus(); });
  }
  scrollToBottom(cx, force = false) {
    if (!force && isInteractionLocked(this.answerDrafts, this.lastAddr)) { this.hasUnseenBelow = true; return; }
    if (!shouldFollowBottom(this.stickToBottom, force)) { this.hasUnseenBelow = true; return; }
    this.stickToBottom = true; this.hasUnseenBelow = false;
    const snap = () => { if (this.bottomIndex >= 0) this.scroll.scroll_to_item(this.bottomIndex); };
    snap(); cx?.timer?.after(30, snap); cx?.timer?.after(140, snap); cx?.timer?.after(350, snap);
  }

  refreshNative(cx, target, forceScroll = false, force = false) { runNativeRefresh(this, cx, target, forceScroll, force); }
  refreshTranscript(cx, address, forceScroll = false) { runTranscriptRefresh(this, cx, address, forceScroll); }
  refreshSlash(cx, target, force = false) { runSlashRefresh(this, cx, target, force); }
  insertSlashCommand(name, cx) { runSlashInsert(this, name, cx); } sendSlashCommand(name, cx) { runSlashSend(this, name, getCurrentTarget(), cx); }
  toggleSlashMenu(cx) { toggleSlashMenu(this, getCurrentTarget(), cx); } closeSlashMenu(cx) { this.slashManualOpen = false; cx.notify(); }
  moveSlashSel(delta, cx) { moveSlashSel(this, getCurrentTarget(), delta, cx); } confirmSlashSel(cx, runNow) { confirmSlashSel(this, getCurrentTarget(), cx, runNow); }
  setViewMode(mode, cx) { setExplicitView(this, mode, cx); } toggleChatTerminal(cx) { toggleExclusiveView(this, cx); }
  stepAgent(cx, delta) { stepAgentTarget(this, cx, delta); } stepSpace(cx, delta) { stepSpaceTarget(this, cx, delta); } stepTab(cx, delta) { stepTabTarget(this, cx, delta); } selectTabNum(cx, n) { selectTabByIndex(this, cx, n); }
  openMoveTo(cx, target = null) { openMoveDialog(target || getCurrentTarget(), cx, { appHome, checking, openOverlay, readTextFile, notify }); }
  openMenu(kind, targetObj, cx) { openContextMenu(kind, targetObj, cx, { appHome, checking, openOverlay, readTextFile }); }

  selectItem(item, openTerminal, cx) {
    setShared(TARGET_KEY, item.address); if (item.isDori) { applyTargetView(this, item, cx); return; }
    if (openTerminal) { if (item.isSubAgent) { run('terminal.peek', { terminal: item.address }); return; } setOverride(item.address, item.isAgent ? 'terminal' : null); }
    if (item.spaceId) run('space.select', { id: item.spaceId }); if (item.tabId) run('tab.select', { id: item.tabId });
    if (item.paneId && !openTerminal) run('pane.focus', { pane: item.paneId });
    applyTargetView(this, item, cx);
  }
  startNavLoop(cx) {
    cx.spawn(async (cx) => {
      for (;;) {
        const cmd = await nextCommand(); if (!cmd) break;
        const nav = { history: openHistory, 'agent-prev': () => this.stepAgent(cx, -1), 'agent-next': () => this.stepAgent(cx, 1), 'space-prev': () => this.stepSpace(cx, -1), 'space-next': () => this.stepSpace(cx, 1), 'tab-prev': () => this.stepTab(cx, -1), 'tab-next': () => this.stepTab(cx, 1), 'toggle-thread': () => this.toggleChatTerminal(cx), 'move-to': () => this.openMoveTo(cx), 'open-git': () => { setShared(SIDEBAR_PANEL_KEY, 'git'); run('layout.show', { id: 'artifact-pane' }); }, 'open-dag': () => { setShared(SIDEBAR_PANEL_KEY, 'dag'); run('layout.show', { id: 'artifact-pane' }); }, 'open-overview': () => { setShared(SIDEBAR_PANEL_KEY, 'overview'); run('layout.show', { id: 'artifact-pane' }); } };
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
        else if (cmd === 'voice-toggle') toggleVoiceInput(this, cx, { appHome, checking, exec, readTextFile, notify });
        else if (cmd === 'move-to') this.openMoveTo(cx);
        else if (cmd === 'refresh') { const cur = getCurrentTarget(); if (cur?.address) { this.refreshTranscript(cx, cur.address, true); this.refreshNative(cx, cur, true, true); this.refreshSlash(cx, cur, true); } }
        cx.notify();
      }
    });
  }

  startPolling(cx) {
    cx.timer.every(1500, (cx) => {
      if (checking() || appWindow()?.visible === false) return;
      syncComposerShortcuts(this, cx, shared, { isMac: appWindow()?.platform === 'macos' });
      const target = getCurrentTarget(); if (!target?.address) return;
      const key = `${target.address}:${target.seq ?? ''}:${target.status ?? ''}`, switched = target.address !== this.lastAddr;
      const activeStream = target.status === 'working' || Date.now() < this.forceRefreshUntil;
      if (target.isDori) {
        if (switched || (Date.now() - this.lastDoriPollAt) >= 2500) { this.lastAddr = target.address; this.lastDoriPollAt = Date.now(); this.refreshTranscript(cx, target.address, switched); }
        return;
      }
      if (switched || key !== this.lastPollKey || activeStream || !this.transcripts.has(target.address)) { this.lastAddr = target.address; this.lastPollKey = key; if (switched) publishSessionArtifacts(target, this.nativeData.get(target.address), { loading: detectProvider(target) !== 'generic' && !this.nativeData.has(target.address), guardCurrent: true }); this.refreshTranscript(cx, target.address, switched); }
      if (switched) this.stickToBottom = true;
      if (detectProvider(target) !== 'generic' && (switched || (Date.now() - (this.lastProbeAt.get(target.address) || 0)) >= (activeStream ? 2500 : 8000))) this.refreshNative(cx, target, switched, switched);
      if (switched) this.refreshSlash(cx, target, false);
    });
  }

  send(cx) { runSendMessage(this, getCurrentTarget(), cx); }
  startArtifactSync(cx) { runStartArtifactSync(this, cx); }
  openImageViewer(entry, ref) {
    const p = entry?.src || ref?.src || ''; if (!p && !entry?.rel) return;
    if (entry?.rel) return openImageModal({ rel: entry.rel, label: entry?.label || ref?.label || 'Image', src: p || entry.rel, machine: ref?.machine || null });
    setShared(ARTIFACT_KEY, { path: p, name: entry?.label || ref?.label || 'Image', kind: 'image', session: getCurrentTarget()?.address || '', machine: ref?.machine || null, rel: '', pinned: true }); setShared(SIDEBAR_PANEL_KEY, 'artifacts'); run('layout.show', { id: 'artifact-pane' });
  }
  openArtifactViewer(art) { if (art?.path) { setShared(ARTIFACT_KEY, { path: art.path, name: art.name || baseName(art.path), kind: art.kind || '', session: getCurrentTarget()?.address || '', machine: art.machine || null, pinned: true }); setShared(SIDEBAR_PANEL_KEY, 'artifacts'); run('layout.show', { id: 'artifact-pane' }); } }
  openArtifactModal(art) { if (art?.path) { run('layout.hide', { id: 'artifact-pane' }); openOverlay({ mod: 'chat-layout', props: { role: 'artifact-viewer', path: art.path, name: art.name || baseName(art.path), kind: art.kind || '', machine: art.machine || null }, kind: 'dialog', width: 860, height: 640 }); } }

  render(cx) {
    const base = theme(), role = props()?.role;
    const t = base.background?.toLowerCase() === '#ffffff'
      ? { ...base, foreground: '#1d1d1f', chrome: '#f5f5f7', muted: '#5f636c', dim: '#737783',
          accent: '#0066cc', selected: '#e4effc', hover: '#ebedf1', border: '#e5e6e9', input: '#d7d9df' }
      : base;
    if (role === 'history') return renderHistory(this, t);
    if (role === 'switcher') return renderSwitcher({ view: this, t, feedHidden: isHidden('feed') });
    if (role === 'image-viewer') return renderImageViewer({ view: this, t });
    if (role === 'artifact-viewer') return renderArtifactViewer({ view: this, t }, false);
    if (role === 'artifact-sidebar') return renderRightSidebar({ view: this, t, cx, art: shared(ARTIFACT_KEY) || null });
    if (role === 'slash-picker') return renderSlashOverlay({ view: this, t });
    if (role === 'launcher') return renderLauncherOverlay({ view: this, t });
    if (role === 'top') return renderTopBar({ view: this, t, sidebarHidden: isHidden('sidebar'), artifactHidden: isHidden('artifact-pane') });
    const allAgents = agents(), allPanes = panes(), paneCountByTab = new Map();
    for (const p of allPanes) if (p.tab) paneCountByTab.set(p.tab, (paneCountByTab.get(p.tab) || 0) + 1);
    const liveTerminals = terminals().filter((tm) => tm.state === 'live'), paneMap = new Map(allPanes.map((p) => [p.pane, p])), channel = activeSpace();
    const { tabItems, subItems, allItems } = buildChannelItems(channel, allPanes, allAgents, liveTerminals);
    const savedTarget = shared(TARGET_KEY), doriInfo = shared(DORI_INFO_KEY);
    const activeTarget = resolveActiveTarget(channel, allItems, allAgents, paneMap, savedTarget, doriInfo, focused()?.terminal, makeDoriTarget);
    const baseCtx = { view: this, t, channel, allAgents, allPanes, paneMap, paneCountByTab, liveTerminals, tabItems, subItems, activeTarget, artifactHidden: isHidden('artifact-pane') };
    if (role === 'sidebar') return renderSidebar(baseCtx);
    if (role === 'thread') return renderThreadBar(baseCtx);
    if (role === 'statusbar') return renderStatusInspector({ ...baseCtx, target: activeTarget, provider: activeTarget?.isDori ? 'generic' : detectProvider(activeTarget), isTerminalBar: true });
    if (role === 'pane') return renderPaneHeader(baseCtx);
    syncFeedOnRender(this, cx, activeTarget);
    const provider = activeTarget?.isDori ? 'generic' : detectProvider(activeTarget), nativeState = activeTarget?.address && !activeTarget?.isDori ? this.nativeData.get(activeTarget.address) : null;
    const transcript = activeTarget?.address ? this.transcripts.get(activeTarget.address) : null, usingNativeTurns = Boolean(nativeState?.turns?.length);
    const menus = buildComposerMenuState({ view: this, activeTarget, channel, provider, nativeState, cx, spaceList: spaces(), allPanes, allAgents, liveTerminals });
    const livePrompt = activeTarget?.isDori ? null : detectPendingPrompt({ status: activeTarget?.status, nativePrompt: nativeState?.pendingPrompt, rawScreen: transcript?.raw });
    const feedCtx = {
      ...baseCtx, ...menus, target: activeTarget, provider, nativeState, transcript, usingNativeTurns,
      turns: usingNativeTurns ? nativeState.turns : (transcript?.turns || []),
      targetMachine: activeTarget?.machine || (activeTarget?.address?.includes('/') ? activeTarget.address.split('/')[0] : null),
      canSend: Boolean((this.draft.trim() || this.attachments.some((a) => !a.pending)) && !this.attachments.some((a) => a.pending) && activeTarget && !this.sending),
      pendingPrompt: resolveActivePrompt(this.answerDrafts, activeTarget?.address, livePrompt, activeTarget?.status),
    };
    return v_flex().id('feed-root').size_full().bg(t.background).text_color(t.foreground).overflow_hidden().on_size_change((sz, cx) => syncMeasuredWidth(this, 'feedWidth', sz?.width, settings()?.zoom, cx))
      .on_mouse_up('left', (_e, cx) => clearDrag(this, cx)).on_drop((e, cx) => { if (e?.paths?.length) appendAttachments(this, e.paths, cx); })
      .child(renderFeedHeader(feedCtx)).when(Boolean(activeTarget?.isDori), (el) => el.child(renderDoriSourceBar(feedCtx)))
      .when(allItems.length > 0 && !activeTarget?.isDori, (el) => el.child(renderFeedTabStrip(feedCtx).id('feed-tabs-measure').on_size_change(s => { this.feedBarHeight = s.height; })))
      .child(v_flex().id('feed-scroll').track_scroll(this.scroll)
        .on_size_change((s, cx) => {
          const room = Math.round(s.height / (settings()?.zoom || 1));
          if (room !== this.videoRoom) { this.videoRoom = room; cx.notify(); }
        }).flex_1().w_full().min_w(0).min_h(0).overflow_y_scrollbar().px(20).pt(14).pb(20).gap(12)
        .on_scroll_wheel((e, cx) => {
          const off = this.scroll?.offset?.(), vp = this.scroll?.viewport_size?.(), cs = this.scroll?.content_size?.();
          const next = nextStickyAfterWheel(this.stickToBottom, e.delta.y, off?.y ?? 0, vp?.height ?? 0, cs?.height ?? 0);
          if (next !== this.stickToBottom) { this.stickToBottom = next; if (next) this.hasUnseenBelow = false; cx.notify(); }
        })
        .children(buildFeedChildren(feedCtx)))
      .when(Boolean(feedCtx.pendingPrompt), (el) => el.child(renderAnswerCard(feedCtx)))
      .child(renderComposer(feedCtx)).child(renderStatusInspector(feedCtx) || div());
  }
}
