import { div } from 'gpui-kit';
import { h_flex } from 'gpui-base';
import { openOverlay, run, setShared, shared } from 'herdr';
import { DEFAULT_AGENT_KEY, DORI_FEED_KEY, SIDEBAR_PANEL_KEY, TARGET_KEY } from '../lib/channels.js';
import { buildDoriHcSessionsState } from '../lib/dori-hc-sessions.js';
import { emitFeedPulse } from '../lib/feed-sync.js';
import { alpha, bareAddr, semanticTokens } from '../lib/format.js';
import { PERSONAS_KEY, resolveProjectPersonas, resolveSessionPersona } from '../lib/personas.js';
import { PINNED_KEY, isPinned, makeItemPin, pinKeyForItem } from '../lib/pins.js';
import { openPersonaEditor, selectProjectRoom } from '../lib/room-actions.js';
import { SESSION_DUTIES_KEY } from '../lib/session-duty.js';
import { deriveSessionTitle, formatSessionDisplayLabel } from '../lib/session-title.js';
import { getGlobalViewMode, isVerboseOn, toggleVerboseMode } from '../lib/settings-store.js';
import { renderDoriHcFeedHeader } from './dori-hc-header.js';
import { personaAccentColor, personaAvatar } from './persona-avatar.js';
import { badge, botAvatar, dot, headerDivider, miniBtn, statusPill, uiIcon, uiSpinner, viewModeToggle } from './primitives.js';
import { openLauncherOverlay, quickLaunchDefault } from './launcher.js';
import { pinBtn } from './sidebar-pins.js';

export const renderFeedHeader = (ctx) => {
  const { view, t, channel, target, transcript, tabItems, subItems } = ctx;
  const sem = semanticTokens(t), isDori = Boolean(target?.isDori), isRoom = Boolean(target?.isRoom);
  const personaMap = ctx.roomPersonas || resolveProjectPersonas([...tabItems, ...subItems], shared(PERSONAS_KEY), shared(SESSION_DUTIES_KEY));
  const roomSessions = ctx.roomSessions || tabItems, roomCount = roomSessions.length;
  const roomBlocked = isRoom ? roomSessions.filter((s) => s?.status === 'blocked').length : 0;
  const livePill = ctx.pendingPrompt?.kind === 'artifact-approval'
    ? statusPill('blocked', t, '승인 대기')
    : ((target?.status === 'blocked' || Boolean(ctx.pendingPrompt) || roomBlocked > 0)
      ? statusPill('blocked', t, roomBlocked > 1 ? `응답 대기 ${roomBlocked}` : '응답 대기')
      : (isDori && (view.sending || transcript?.waiting) ? statusPill('working', t, `${target.name || 'Dori'} 대기…`) : null));

  const scrollBottomBtn = h_flex().id('scroll-bottom-btn').tooltip('맨 아래 최신 메시지로 이동').h(26).px(6).gap(3).items_center().justify_center().rounded(6).cursor_pointer().flex_shrink(0)
    .bg(view.hasUnseenBelow ? t.selected : '#00000000').border(1).border_color(view.hasUnseenBelow ? t.border : '#00000000')
    .hover((s) => s.bg(t.hover))
    .on_click((_e, cx) => { view.scrollToBottom(cx, true); cx.notify(); })
    .child(uiIcon('arrow-down', 11, view.hasUnseenBelow ? t.foreground : t.muted))
    .when(Boolean(view.hasUnseenBelow), (e) => e.child(div().text_size(9.5).font_medium().text_color(t.foreground).child('최신')));

  if (isDori) {
    const hcCounts = ctx.artifactHidden
      ? buildDoriHcSessionsState({ hcData: transcript?.hc || shared(DORI_FEED_KEY)?.hc || null, liveTerminals: ctx.liveTerminals || [], doriMachine: target.machine || null }).counts
      : null;
    const hcDot = hcCounts?.blockedCount > 0 ? 'blocked' : (hcCounts?.workingCount > 0 ? 'working' : '');
    const hostLabel = target.machine ? `· ${target.machine}` : '';
    return h_flex().w_full().min_w(0).overflow_hidden().h(40).flex_shrink(0).px(12).gap(6).items_center()
      .bg(t.chrome).border_b(1).border_color(t.border)
      .child(botAvatar(target.avatarRel, 22, '', t))
      .child(div().min_w(0).text_size(13).font_semibold().truncate().child(target.name || 'Dori'))
      .when(Boolean(hostLabel), (e) => e.child(div().flex_shrink(0).text_size(10.5).text_color(t.dim).child(hostLabel)))
      .when(Boolean(livePill), (e) => e.child(livePill))
      .child(div().flex_1())
      .when(Boolean(view.hasUnseenBelow), (e) => e.child(scrollBottomBtn))
      .when(Boolean(ctx.artifactHidden), (e) => e.child(
        h_flex().id('dori-hdr-panel-btn').tooltip('오른쪽 패널 열기').h(26).px(7).gap(4).items_center().rounded(6).cursor_pointer().flex_shrink(0)
          .bg(t.raised).border(1).border_color(hcDot ? alpha(t.accent, 0.6) : alpha(t.border, 0.8))
          .hover((s) => s.bg(t.hover).border_color(t.accent))
          .on_click((_ev, cx) => { cx.stop_propagation(); setShared(SIDEBAR_PANEL_KEY, hcCounts?.activeCount > 0 ? 'hc' : 'overview'); run('layout.show', { id: 'artifact-pane' }); cx.notify(); })
          .when(Boolean(hcDot), (x) => x.child(dot(hcDot, t)))
          .when(!hcDot, (x) => x.child(uiIcon('panel-right', 11, t.muted)))
          .child(div().text_size(10).font_medium().text_color(t.muted).child(hcCounts?.activeCount > 0 ? `HC ${hcCounts.activeCount}` : '패널'))
      ))
      .child(h_flex().id('refresh-chat').tooltip('대화 내용 새로고침').size(26).items_center().justify_center().rounded(6).cursor_pointer().flex_shrink(0)
        .hover((s) => s.bg(t.hover)).on_click((_e, cx) => { view.refreshTranscript(cx, target.address, true); })
        .child(view.readingAddr === target.address ? uiSpinner(11.5, t.accent) : uiIcon('rotate', 11.5, t.muted)));
  }

  if (target?.isDoriHc && !target.paneId) return renderDoriHcFeedHeader(ctx, { livePill, scrollBottomBtn, sem });

  const activePersona = !isRoom && target?.address
    ? (personaMap.get(target.address) || resolveSessionPersona(target, shared(PERSONAS_KEY), null, null, shared(SESSION_DUTIES_KEY)))
    : null;
  const mainSessions = roomSessions.filter((s) => !s?.isSubAgent);
  const subCounts = new Map();
  for (const s of roomSessions) {
    if (s?.isSubAgent && s.parentAddress) subCounts.set(s.parentAddress, (subCounts.get(s.parentAddress) || 0) + 1);
  }
  const spaceLabel = String(channel?.name || target?.spaceName || target?.name || 'workspace').replace(/^#+\s*/, '');
  const multiAgent = mainSessions.length >= 2;
  const onSpaceClick = (_e, cx) => {
    cx.stop_propagation();
    if (!multiAgent) {
      if (isRoom && mainSessions[0]) view.selectItem(mainSessions[0], false, cx);
      return;
    }
    if (channel) selectProjectRoom(view, channel, cx, { setShared, run, TARGET_KEY, emitFeedPulse, workspaceCwd: target?.cwd || target?.workspaceCwd || '' });
  };
  const agentChip = (s) => {
    const p = personaMap.get(s.address) || resolveSessionPersona(s, shared(PERSONAS_KEY), null, null, shared(SESSION_DUTIES_KEY));
    const acc = personaAccentColor(p?.colorIdx, t);
    const active = !isRoom && (target?.address === s.address || target?.parentAddress === s.address);
    const label = formatSessionDisplayLabel(s, p);
    const kids = subCounts.get(s.address) || s.subCount || 0;
    const shortId = bareAddr(s.address);
    return h_flex().id(`hdr-ag-${s.address}`).tooltip(`${label} (${p?.runtime || 'Agent'} · ${shortId})`)
      .h(24).pl(3).pr(7).gap(4).flex_shrink(0).items_center().rounded(6).cursor_pointer()
      .bg(active ? alpha(acc, 0.2) : t.raised).border(1).border_color(active ? acc : alpha(t.border, 0.75))
      .hover((st) => st.bg(active ? alpha(acc, 0.26) : t.hover).border_color(acc))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (active) { view.focusComposer?.(cx, true); return; }
        view.selectItem(s, false, cx);
      })
      .child(personaAvatar(p, s.status, t, { size: 17, showPresence: true, bgCutout: t.chrome }))
      .child(div().max_w(110).truncate().text_size(11).font_semibold().text_color(active ? acc : t.foreground).child(label))
      .when(Boolean(shortId), (x) => x.child(div().text_size(9.5).text_color(t.dim).child(shortId)))
      .when(kids > 0, (x) => x.child(div().px(4).rounded(4).bg(alpha(acc, 0.16)).text_size(8.5).font_semibold().text_color(acc).child(`↳${kids}`)));
  };

  const leftArea = h_flex().flex_1().min_w(0).gap(6).items_center().overflow_hidden()
    .child(h_flex().id('feed-space-title')
      .when(multiAgent, (e) => e.tooltip(isRoom ? '워크스페이스 전체 타임라인' : '워크스페이스 전체 타임라인 보기').cursor_pointer().hover((s) => s.bg(isRoom ? t.selected : t.hover)))
      .h(26).px(6).gap(5).flex_shrink(0).items_center().rounded(6)
      .bg(multiAgent && isRoom ? t.selected : '#00000000')
      .on_click(onSpaceClick)
      .child(dot(target?.status || 'idle', t))
      .child(div().text_size(13).font_semibold().text_color(multiAgent && isRoom ? t.accent : t.dim).child('#'))
      .child(div().max_w(180).truncate().text_size(13).font_semibold().text_color(t.foreground).child(spaceLabel))
      .when(multiAgent && isRoom, (e) => e.child(badge('전체', t, true))))
    .when(mainSessions.length > 0, (e) => e.child(
      h_flex().id('feed-hdr-agents').flex_1().min_w(0).h(26).gap(4).items_center().overflow_x_scroll()
        .children(mainSessions.slice(0, 6).map(agentChip))
    ))
    .when(mainSessions.length === 0 && Boolean(target && !isRoom), (e) => e.child(
      h_flex().min_w(0).gap(5).items_center()
        .child(div().min_w(0).truncate().text_size(12).font_semibold().text_color(t.foreground).child(formatSessionDisplayLabel(target, activePersona)))
    ));

  return h_flex().w_full().min_w(0).overflow_hidden().h(40).flex_shrink(0).px(12).gap(5).items_center()
    .bg(t.chrome).border_b(1).border_color(t.border)
    .child(leftArea)
    .when(Boolean(livePill), (e) => e.child(livePill))
    .when(Boolean(view.hasUnseenBelow), (e) => e.child(scrollBottomBtn))
    .child(h_flex().id('feed-new-tab').tooltip('새 에이전트 / 터미널 열기').size(26).flex_shrink(0).items_center().justify_center().rounded(6).cursor_pointer()
      .text_color(t.muted).hover((st) => st.bg(t.hover).text_color(t.foreground)).on_click(() => openLauncherOverlay(channel))
      .child(uiIcon('plus', 12, t.muted)))
    .child(h_flex().id('hdr-more-btn').tooltip('추가 작업 (이어가기 · 새로고침 · 설정 · 종료)').size(26).items_center().justify_center().rounded(6).cursor_pointer().flex_shrink(0)
      .bg(view.hdrActionsOpen ? t.selected : '#00000000').hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { view.hdrActionsOpen = !view.hdrActionsOpen; cx.notify(); })
      .child(uiIcon(view.hdrActionsOpen ? 'x' : 'more', 12, view.hdrActionsOpen ? t.foreground : t.muted)))
    .child(headerDivider(t))
    .child(viewModeToggle('feed', getGlobalViewMode(), (mode, cx) => view.setViewMode(mode, cx), t));
};

export const renderFeedTitleBar = (ctx) => {
  const { t, target, nativeState, transcript, activePersona, channel } = ctx;
  if (!target || target.isDori || target.isRoom) return null;
  const title = deriveSessionTitle({ target, nativeState, transcript, persona: activePersona, channel });
  if (!title) return null;
  const pid = ctx.paneId || 'feed', label = formatSessionDisplayLabel(target, activePersona), meta = [target.branch, nativeState?.model].filter(Boolean).join(' · ');
  const todoTotal = nativeState?.todoTotal || nativeState?.todos?.length || 0, todoDone = nativeState?.todoDone || 0;
  const openPanel = (tab) => (_e, cx) => { cx.stop_propagation(); setShared(SIDEBAR_PANEL_KEY, tab); run('layout.show', { id: 'artifact-pane' }); cx.notify(); };
  const qBtn = (id, iconName, text, tip, tab) => h_flex().id(`ft-${id}-${pid}`).tooltip(tip).h(20).px(6).gap(3).rounded(5).flex_shrink(0).items_center().cursor_pointer()
    .bg(t.raised).border(1).border_color(alpha(t.border, 0.7)).text_size(9.5).font_medium().text_color(t.muted)
    .hover((s) => s.bg(t.hover).border_color(t.accent).text_color(t.foreground)).on_click(openPanel(tab)).child(uiIcon(iconName, 10, t.muted)).child(text);
  return h_flex().id(`feed-title-${pid}`).w_full().min_w(0).h(28).flex_shrink(0).px(12).gap(6).items_center().bg(t.surface).border_b(1).border_color(alpha(t.border, 0.7))
    .child(dot(target.status, t)).child(div().flex_1().min_w(0).truncate().text_size(11.5).font_semibold().text_color(t.foreground).child(title))
    .when(Boolean(label && label !== title), (e) => e.child(badge(label, t, false).max_w(130).truncate()))
    .when(Boolean(meta), (e) => e.child(div().flex_shrink(0).max_w(150).truncate().text_size(10).text_color(t.muted).child(meta)))
    .child(qBtn('git', 'git-branch', 'Git', 'Git 변경(Diff) · 브랜치 · 워크트리 · PR 보기', 'git'))
    .child(qBtn('todo', 'list-checks', todoTotal > 0 ? `Todo ${todoDone}/${todoTotal}` : 'Todo', '진행 중인 체크리스트 보기', 'todos'));
};

export const renderFeedTabStrip = (ctx) => {
  const { view, t, channel, target, transcript } = ctx;
  if (!view.hdrActionsOpen) return null;
  const isRoom = Boolean(target?.isRoom), killKey = `hdr-kill-${target?.address || ''}`, tabKey = `hdr-tab-${target?.tabId || ''}`;
  const killOn = view.isConfirming(killKey), tabOn = view.isConfirming(tabKey), verboseOn = isVerboseOn(), pid = ctx.paneId || 'feed';
  const meta = target ? [channel?.name ? `#${channel.name}` : '', target.folder, target.branch, target.title].filter(Boolean).join(' · ') : '';

  return h_flex().w_full().min_w(0).flex_shrink(0).px(12).py(4).gap(5).items_center().flex_wrap()
    .border_b(1).border_color(t.border).bg(t.surface)
    .when(Boolean(meta), (x) => x.child(div().flex_1().min_w(80).truncate().text_size(10).text_color(t.muted).child(meta)))
    .when(!meta, (x) => x.child(div().flex_1()))
    .when(Boolean(shared(DEFAULT_AGENT_KEY)?.run?.length), (x) => x.child(miniBtn('feed-quick-agent', '빠른 실행', false, t, () => quickLaunchDefault(channel), '기본 에이전트 빠르게 실행')))
    .child(miniBtn(`feed-resume-${pid}`, '이전 세션 이어가기', false, t, (_ev, cx) => {
      cx.stop_propagation();
      openLauncherOverlay(target && !isRoom ? target : channel, { mode: 'resume', activeAddress: !isRoom ? (target?.address || '') : '', activeProvider: ctx.provider || '' });
    }, 'AGY · Codex · Claude 이전 세션 이어가기 또는 실행 중 세션으로 이동'))
    .when(Boolean(!isRoom && target?.address), (x) => x.child(miniBtn('feed-persona-edit', '이름·역할', false, t, (_ev, cx) => { cx.stop_propagation(); openPersonaEditor(target, ctx.activePersona, { openOverlay }); }, '세션 이름 · 역할 편집')))
    .child(miniBtn('toggle-verbose-btn', 'Verbose', verboseOn, t, (_ev, cx) => toggleVerboseMode(cx), '도구 호출 상세 표시 전환'))
    .when(Boolean(target?.address), (x) => x.child(
      h_flex().id('refresh-chat').tooltip('대화 및 상태 새로고침').h(26).px(7).gap(4).rounded(6).cursor_pointer().flex_shrink(0).items_center().justify_center()
        .bg(t.raised).border(1).border_color(alpha(t.border, 0.8)).hover((s) => s.bg(t.hover).border_color(t.accent))
        .on_click((_ev, cx) => {
          if (isRoom) { view.refreshRoom?.(cx, true); return; }
          view.refreshTranscript(cx, target.address, true); view.refreshNative(cx, target, true, true);
        })
        .child(view.readingAddr === target.address ? uiSpinner(11, t.accent) : uiIcon('rotate', 11, t.muted))
        .when(Boolean(!isRoom && transcript?.updatedAt), (y) => y.child(div().text_size(9.5).text_color(t.muted).child(transcript.updatedAt)))
    ))
    .when(Boolean(!isRoom && target?.address), (x) => x.child(pinBtn('hdr-pin', makeItemPin(target), isPinned(shared(PINNED_KEY), pinKeyForItem(target)), t)))
    .when(Boolean(!isRoom && target && !target.isSubAgent && (target.paneId || target.tabId)), (x) => x.child(miniBtn('move-active-tab', 'Move', false, t, (_ev, cx) => { cx.stop_propagation(); view.openMoveTo(cx, target); }, '다른 프로젝트/머신으로 이동')))
    .when(Boolean(!isRoom && target?.isDoriHc && !target.paneId && target.address), (x) => x.child(miniBtn('keep-dori-hc-tab', '탭으로 승격', false, t, (_ev, cx) => { cx.stop_propagation(); run('terminal.keep', { terminal: target.address }); }, 'HC 세션을 고정 탭으로 승격')))
    .when(Boolean(!isRoom && target?.address), (x) => x.child(miniBtn('kill-active-agent', killOn ? '종료?' : 'End', killOn, t, (_ev, cx) => { cx.stop_propagation(); view.requestClose(killKey, () => run('terminal.kill', { terminal: target.address }), cx); }, '실행 중인 세션 프로세스 종료')))
    .when(Boolean(!isRoom && target && !target.isSubAgent && target.tabId), (x) => x.child(miniBtn('close-active-tab', tabOn ? '탭 닫기?' : 'Close tab', tabOn, t, (_ev, cx) => { cx.stop_propagation(); view.requestClose(tabKey, () => run('tab.close', { id: target.tabId, confirmed: true }), cx); }, '현재 탭 닫기')));
};
