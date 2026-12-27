import { div } from 'gpui-kit';
import { h_flex } from 'gpui-base';
import { closeOverlay, layout, openOverlay, run, setShared, shared } from 'herdr';
import { DORI_FEED_KEY, INSPECTOR_DATA_KEY, SIDEBAR_PANEL_KEY, TARGET_KEY, resolveTargetMachine } from '../lib/channels.js';
import { closeTabItem } from '../lib/composer-actions.js';
import { extractDiffTelemetry } from '../lib/crafted-telemetry.js';
import { buildDoriHcSessionsState } from '../lib/dori-hc-sessions.js';
import { emitFeedPulse } from '../lib/feed-sync.js';
import { alpha, bareAddr, semanticTokens } from '../lib/format.js';
import { PERSONAS_KEY, resolveProjectPersonas, resolveSessionPersona } from '../lib/personas.js';
import { PINNED_KEY, isPinned, makeItemPin, pinKeyForItem } from '../lib/pins.js';
import { openPersonaEditor, selectProjectRoom } from '../lib/room-actions.js';
import { openRightPanel } from '../lib/right-drawer.js';
import { SESSION_DUTIES_KEY } from '../lib/session-duty.js';
import { deriveSessionTitle, formatSessionDisplayLabel } from '../lib/session-title.js';
import { getGlobalViewMode } from '../lib/settings-store.js';
import { renderDoriHcFeedHeader } from './dori-hc-header.js';
import { personaAvatar } from './persona-avatar.js';
import { botAvatar, dot, headerDivider, miniBtn, statusPill, uiIcon, uiSpinner, viewModeToggle } from './primitives.js';
import { openLauncherOverlay } from './launcher.js';
import { pinBtn } from './sidebar-pins.js';

export const renderFeedHeader = (ctx) => {
  const { view, t, channel, target, transcript, tabItems, subItems, paneCountByTab } = ctx;
  const sem = semanticTokens(t), isDori = Boolean(target?.isDori), isRoom = Boolean(target?.isRoom);
  const personaMap = ctx.roomPersonas || resolveProjectPersonas([...tabItems, ...subItems], shared(PERSONAS_KEY), shared(SESSION_DUTIES_KEY));
  const roomSessions = ctx.roomSessions || tabItems;
  const roomBlocked = isRoom ? roomSessions.filter((s) => s?.status === 'blocked').length : 0;
  const livePill = ctx.pendingPrompt?.kind === 'artifact-approval'
    ? statusPill('blocked', t, '승인 대기')
    : ((target?.status === 'blocked' || Boolean(ctx.pendingPrompt) || roomBlocked > 0)
      ? statusPill('blocked', t, roomBlocked > 1 ? `응답 대기 ${roomBlocked}` : '응답 대기')
      : (isDori && (view.sending || transcript?.waiting) ? statusPill('working', t, `${target.name || 'Dori'} 대기…`) : null));

  const scrollBottomBtn = h_flex().id('scroll-bottom-btn').tooltip('맨 아래 최신 메시지로 이동').h(26).px(6).gap(3).items_center().justify_center().rounded(6).cursor_pointer().flex_shrink(0)
    .bg(view.hasUnseenBelow ? alpha(t.foreground, 0.09) : '#00000000')
    .hover((s) => s.bg(alpha(t.foreground, 0.08)))
    .on_click((_e, cx) => { view.scrollToBottom(cx, true); cx.notify(); })
    .child(uiIcon('arrow-down', 11, view.hasUnseenBelow ? t.foreground : t.muted))
    .when(Boolean(view.hasUnseenBelow), (e) => e.child(div().text_size(9.5).font_medium().text_color(t.foreground).child('최신')));

  if (isDori) {
    const hcCounts = ctx.artifactHidden
      ? buildDoriHcSessionsState({ hcData: transcript?.hc || shared(DORI_FEED_KEY)?.hc || null, liveTerminals: ctx.liveTerminals || [], doriMachine: target.machine || null }).counts
      : null;
    const hcDot = hcCounts?.blockedCount > 0 ? 'blocked' : (hcCounts?.workingCount > 0 ? 'working' : '');
    const hostLabel = target.machine || '';
    return h_flex().w_full().min_w(0).overflow_hidden().h(40).flex_shrink(0).px(14).gap(7).items_center()
      .bg(t.chrome).border_b(1).border_color(alpha(t.border, 0.7))
      .child(h_flex().id('dori-hdr-avatar-btn').tooltip('다이렉트 봇 커스텀 아바타 설정 (전 머신 동기화)').rounded(6).cursor_pointer()
        .on_click(() => openOverlay({ mod: 'chat-layout', props: { role: 'switcher', tab: 'alerts' }, kind: 'popup', width: 340, height: 420 }))
        .child(botAvatar(target.avatarRel, 22, '', t)))
      .child(div().min_w(0).text_size(13).font_semibold().truncate().child(target.name || 'Dori'))
      .when(Boolean(hostLabel), (e) => e.child(div().flex_shrink(0).text_size(11).text_color(t.dim).child(hostLabel)))
      .when(Boolean(livePill), (e) => e.child(livePill))
      .child(div().flex_1())
      .when(Boolean(view.hasUnseenBelow), (e) => e.child(scrollBottomBtn))
      .when(Boolean(ctx.artifactHidden), (e) => e.child(
        h_flex().id('dori-hdr-panel-btn').tooltip('오른쪽 패널 열기').h(26).px(7).gap(5).items_center().rounded(6).cursor_pointer().flex_shrink(0)
          .bg(hcDot ? alpha(t.foreground, 0.06) : '#00000000')
          .hover((s) => s.bg(alpha(t.foreground, 0.08)))
          .on_click((_ev, cx) => { cx.stop_propagation(); openRightPanel(hcCounts?.activeCount > 0 ? 'hc' : 'overview', { shared, setShared, run, openOverlay, closeOverlay, layout }); cx.notify(); })
          .when(Boolean(hcDot), (x) => x.child(dot(hcDot, t, 6)))
          .when(!hcDot, (x) => x.child(uiIcon('panel-right', 11.5, t.muted)))
          .child(div().text_size(10.5).font_medium().text_color(t.muted).child(hcCounts?.activeCount > 0 ? `HC ${hcCounts.activeCount}` : '패널'))
      ))
      .child(h_flex().id('refresh-chat').tooltip('대화 내용 새로고침').size(26).items_center().justify_center().rounded(6).cursor_pointer().flex_shrink(0)
        .hover((s) => s.bg(alpha(t.foreground, 0.08))).on_click((_e, cx) => { view.refreshTranscript(cx, target.address, true); })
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
  const singleSession = mainSessions.length === 1 ? mainSessions[0] : null;
  const hdrTarget = singleSession || target;
  const hdrBreadcrumb = [hdrTarget?.branch || target?.branch || '', resolveTargetMachine(hdrTarget) || 'local'].filter(Boolean).join(' / ');
  const multiAgent = mainSessions.length >= 2;
  const openAllRoom = (_e, cx) => {
    cx.stop_propagation();
    if (channel) selectProjectRoom(view, channel, cx, { setShared, run, TARGET_KEY, emitFeedPulse, workspaceCwd: target?.cwd || target?.workspaceCwd || '' });
  };
  const stop = (_e, cx) => cx.stop_propagation();
  const agentChip = (s) => {
    const p = personaMap.get(s.address) || resolveSessionPersona(s, shared(PERSONAS_KEY), null, null, shared(SESSION_DUTIES_KEY));
    const active = !isRoom && (target?.address === s.address || target?.parentAddress === s.address);
    const label = formatSessionDisplayLabel(s, p);
    const kids = subCounts.get(s.address) || s.subCount || 0;
    const shortId = bareAddr(s.address);
    const chipMach = resolveTargetMachine(s) || 'local';
    const canClose = !s.isSubAgent && Boolean(s.tabId || s.paneId);
    const closeKey = `hdr-close-${s.address}`;
    const closing = canClose && view.isConfirming(closeKey);
    return h_flex().id(`hdr-ag-${s.address}`).tooltip(`${label} (${p?.runtime || 'Agent'} · ${chipMach} · ${shortId}) · 우클릭 메뉴`)
      .h(26).pl(6).pr(canClose ? 4 : 7).gap(5).flex_shrink(0).items_center().rounded(6).cursor_pointer()
      .bg(active ? alpha(t.foreground, 0.09) : '#00000000')
      .hover((st) => st.bg(active ? alpha(t.foreground, 0.09) : alpha(t.foreground, 0.06)))
      .on_mouse_down('right', (_e, cx) => { cx.stop_propagation(); if (s.tabId) view.openMenu('tab', { id: s.tabId, space: channel?.id }, cx); })
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (active) { view.focusComposer?.(cx, true); return; }
        view.selectItem(s, false, cx);
      })
      .child(dot(s.status, t, 6))
      .child(personaAvatar(p, s.status, t, { size: 17, showPresence: false, showTool: false, bgCutout: t.chrome }))
      .child(div().max_w(116).truncate().text_size(11).when(active, (e) => e.font_semibold()).when(!active, (e) => e.font_medium()).text_color(active ? t.foreground : t.muted).child(label))
      .when(Boolean(shortId), (x) => x.child(div().text_size(9.5).text_color(t.dim).child(shortId)))
      .when(kids > 0, (x) => x.child(div().text_size(9.5).font_medium().text_color(t.dim).child(`↳${kids}`)))
      .when(canClose, (x) => x.child(
        h_flex().id(`hdr-close-chip-${s.address}`).tooltip(closing ? '한 번 더 클릭해 탭 닫기' : '탭 닫기').px(3).py(1).rounded(4).items_center().justify_center()
          .bg(closing ? alpha(sem.blocked, 0.18) : '#00000000').text_color(closing ? sem.blocked : t.dim)
          .hover((st) => st.bg(alpha(sem.blocked, 0.16)).text_color(sem.blocked))
          .on_mouse_down('left', stop).on_mouse_up('left', stop)
          .on_click((_e, cx) => { cx.stop_propagation(); view.requestClose(closeKey, () => closeTabItem(s, paneCountByTab?.get(s.tabId) || 1), cx); })
          .child(closing ? div().text_size(9.5).child('?') : uiIcon('x', 10.5, t.dim))
      ));
  };

  const leftArea = h_flex().flex_1().min_w(0).gap(6).items_center().overflow_hidden()
    .when(multiAgent, (e) => e
      .child(
        h_flex().id('feed-room-all').tooltip('워크스페이스 전체 타임라인')
          .h(26).px(7).gap(4).flex_shrink(0).items_center().rounded(6).cursor_pointer()
          .bg(isRoom ? alpha(t.foreground, 0.09) : '#00000000')
          .hover((s) => s.bg(isRoom ? alpha(t.foreground, 0.09) : alpha(t.foreground, 0.06)))
          .on_click(openAllRoom)
          .child(div().text_size(12.5).font_semibold().text_color(isRoom ? t.foreground : t.muted).child(`# ${spaceLabel}`))
      )
      .child(
        h_flex().id('feed-hdr-agents').flex_1().min_w(0).h(30).gap(3).items_center().overflow_x_scroll()
          .children(mainSessions.slice(0, 12).map(agentChip))
      ))
    .when(!multiAgent, (e) => e.child(
      h_flex().id('feed-space-title').min_w(0).gap(8).items_center().cursor_pointer()
        .on_mouse_down('right', (_ev, cx) => {
          if (singleSession?.tabId) { cx.stop_propagation(); view.openMenu('tab', { id: singleSession.tabId, space: channel?.id }, cx); }
        })
        .on_click((_ev, cx) => {
          if (singleSession && !isRoom) { cx.stop_propagation(); view.focusComposer?.(cx, true); }
        })
        .child(div().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).child(
          spaceLabel ? `# ${spaceLabel}` : (target && !isRoom ? formatSessionDisplayLabel(target, activePersona) : '# workspace')
        ))
        .when(Boolean(hdrBreadcrumb), (x) => x.child(div().flex_shrink(0).text_size(11).text_color(t.dim).child(hdrBreadcrumb)))
    ));

  const iconBtn = (id, tip, iconName, onClick, spinning = false) =>
    h_flex().id(id).tooltip(tip).size(26).flex_shrink(0).items_center().justify_center().rounded(6).cursor_pointer()
      .text_color(t.muted).hover((st) => st.bg(alpha(t.foreground, 0.08)).text_color(t.foreground)).on_click(onClick)
      .child(spinning ? uiSpinner(11.5, t.accent) : uiIcon(iconName, 12, t.muted));

  const pid = ctx.paneId || 'feed';
  const diffStats = extractDiffTelemetry(ctx.nativeState, shared(INSPECTOR_DATA_KEY));
  return h_flex().w_full().min_w(0).overflow_hidden().h(40).flex_shrink(0).px(14).gap(4).items_center()
    .bg(t.chrome).border_b(1).border_color(alpha(t.border, 0.7))
    .child(leftArea)
    .when(Boolean(livePill), (e) => e.child(livePill))
    .when(Boolean(view.hasUnseenBelow), (e) => e.child(scrollBottomBtn))
    .child(iconBtn(`feed-new-tab-${pid}`, '새 에이전트 / 터미널 열기', 'plus', () => openLauncherOverlay(channel)))
    .child(iconBtn(`feed-resume-btn-${pid}`, '이전 세션 이어가기 (Ctrl+Shift+R)', 'clock', (_ev, cx) => {
      cx.stop_propagation();
      openLauncherOverlay(target && !isRoom ? target : channel, { mode: 'resume', activeAddress: !isRoom ? (target?.address || '') : '', activeProvider: ctx.provider || '' });
    }))
    .when(Boolean(target?.address), (e) => e.child(iconBtn(`refresh-chat-${pid}`, '대화 및 상태 새로고침', 'rotate', (_ev, cx) => {
      if (isRoom) { view.refreshRoom?.(cx, true); return; }
      view.refreshTranscript(cx, target.address, true); view.refreshNative(cx, target, true, true);
    }, view.readingAddr === target.address)))
    .when(Boolean(diffStats), (e) => e.child(
      h_flex().id(`feed-diff-pill-${pid}`).tooltip(`변경 사항 보기 (+${diffStats.added} -${diffStats.deleted})`)
        .h(24).px(7).gap(4).flex_shrink(0).items_center().rounded(6).cursor_pointer()
        .bg('#00000000').hover((s) => s.bg(alpha(t.foreground, 0.08)))
        .on_click((_ev, cx) => {
          cx.stop_propagation();
          openRightPanel('diff', { shared, setShared, run, openOverlay, closeOverlay, layout });
          cx.notify();
        })
        .child(div().text_size(10.5).font_medium().text_color(t.muted).child('Diff'))
        .when(diffStats.added > 0, (x) => x.child(div().text_size(10.5).font_medium().text_color(sem.done).child(`+${diffStats.added}`)))
        .when(diffStats.deleted > 0, (x) => x.child(div().text_size(10.5).font_medium().text_color(sem.blocked).child(`-${diffStats.deleted}`)))
    ))
    .child(headerDivider(t))
    .child(viewModeToggle(`feed-${pid}`, getGlobalViewMode(), (mode, cx) => view.setViewMode(mode, cx), t));
};

export const renderFeedTitleBar = (ctx) => {
  const { view, t, target, nativeState, transcript, activePersona, channel } = ctx;
  if (!target || target.isDori || target.isRoom) return null;
  const title = deriveSessionTitle({ target, nativeState, transcript, persona: activePersona, channel }) || formatSessionDisplayLabel(target, activePersona) || target.name || bareAddr(target.address);
  if (!title) return null;
  const pid = ctx.paneId || 'feed';
  const canMove = !target.isSubAgent && Boolean(target.paneId || target.tabId);
  const qBtn = (id, iconName, text, tip, onClick) => h_flex().id(`ft-${id}-${pid}`).tooltip(tip).h(22).px(text ? 6 : 5).gap(3).rounded(5).flex_shrink(0).items_center().justify_center().cursor_pointer()
    .text_size(9.5).font_medium().text_color(t.muted)
    .hover((s) => s.bg(alpha(t.foreground, 0.08)).text_color(t.foreground)).on_click(onClick).child(uiIcon(iconName, 10.5, t.muted)).when(Boolean(text), (e) => e.child(text));
  return h_flex().id(`feed-title-${pid}`).w_full().min_w(0).overflow_hidden().h(26).flex_shrink(0).px(14).gap(6).items_center().bg(t.surface).border_b(1).border_color(alpha(t.border, 0.6))
    .child(dot(target.status, t, 6)).child(div().flex_1().min_w(0).truncate().tooltip(title).text_size(11).font_medium().text_color(t.foreground).child(title))
    .when(Boolean(target.address), (e) => e.child(qBtn('edit', 'pencil', '', '세션 이름 · 역할 편집', (_ev, cx) => { cx.stop_propagation(); openPersonaEditor(target, activePersona, { openOverlay }); })))
    .when(Boolean(target.address), (e) => e.child(pinBtn(`ft-pin-${pid}`, makeItemPin(target), isPinned(shared(PINNED_KEY), pinKeyForItem(target)), t)))
    .when(canMove, (e) => e.child(qBtn('move', 'arrow-left-right', '', '다른 워크스페이스/머신으로 이동 (Alt+M)', (_ev, cx) => { cx.stop_propagation(); view.openMoveTo(cx, target); })))
    .when(Boolean((target.isDoriHc || target.isUnassigned) && !target.paneId && target.address), (e) => e.child(miniBtn(`ft-keep-${pid}`, '탭으로 승격', false, t, (_ev, cx) => { cx.stop_propagation(); run('terminal.keep', { terminal: target.address }); }, 'HC 세션을 고정 탭으로 승격')));
};
