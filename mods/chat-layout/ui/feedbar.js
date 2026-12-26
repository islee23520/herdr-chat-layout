import { div } from 'gpui-kit';
import { h_flex } from 'gpui-base';
import { closeOverlay, layout, openOverlay, run, setShared, shared } from 'herdr';
import { DORI_FEED_KEY, SIDEBAR_PANEL_KEY, TARGET_KEY, resolveTargetMachine } from '../lib/channels.js';
import { closeTabItem } from '../lib/composer-actions.js';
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
import { personaAccentColor, personaAvatar } from './persona-avatar.js';
import { badge, botAvatar, dot, headerDivider, miniBtn, statusPill, uiIcon, uiSpinner, viewModeToggle } from './primitives.js';
import { openLauncherOverlay } from './launcher.js';
import { renderDoriSlackBtn } from './slack-controls.js';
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
      .when(Boolean(renderDoriSlackBtn({ t, deps: { shared, setShared, run, closeOverlay, layout } })), (e) => e.child(renderDoriSlackBtn({ t, deps: { shared, setShared, run, closeOverlay, layout } })))
      .when(Boolean(ctx.artifactHidden), (e) => e.child(
        h_flex().id('dori-hdr-panel-btn').tooltip('오른쪽 패널 열기').h(26).px(7).gap(4).items_center().rounded(6).cursor_pointer().flex_shrink(0)
          .bg(t.raised).border(1).border_color(hcDot ? alpha(t.accent, 0.6) : alpha(t.border, 0.8))
          .hover((s) => s.bg(t.hover).border_color(t.accent))
          .on_click((_ev, cx) => { cx.stop_propagation(); openRightPanel(hcCounts?.activeCount > 0 ? 'hc' : 'overview', { shared, setShared, run, openOverlay, closeOverlay, layout }); cx.notify(); })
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
  const openAllRoom = (_e, cx) => {
    cx.stop_propagation();
    if (channel) selectProjectRoom(view, channel, cx, { setShared, run, TARGET_KEY, emitFeedPulse, workspaceCwd: target?.cwd || target?.workspaceCwd || '' });
  };
  const stop = (_e, cx) => cx.stop_propagation();
  const agentChip = (s) => {
    const p = personaMap.get(s.address) || resolveSessionPersona(s, shared(PERSONAS_KEY), null, null, shared(SESSION_DUTIES_KEY));
    const acc = personaAccentColor(p?.colorIdx, t);
    const active = !isRoom && (target?.address === s.address || target?.parentAddress === s.address);
    const label = formatSessionDisplayLabel(s, p);
    const kids = subCounts.get(s.address) || s.subCount || 0;
    const shortId = bareAddr(s.address);
    const chipMach = resolveTargetMachine(s) || 'local';
    const canClose = !s.isSubAgent && Boolean(s.tabId || s.paneId);
    const closeKey = `hdr-close-${s.address}`;
    const closing = canClose && view.isConfirming(closeKey);
    return h_flex().id(`hdr-ag-${s.address}`).tooltip(`${label} (${p?.runtime || 'Agent'} · ${chipMach} · ${shortId}) · 우클릭 메뉴`)
      .h(26).pl(5).pr(canClose ? 4 : 7).gap(4).flex_shrink(0).items_center().rounded(6).cursor_pointer()
      .bg(active ? alpha(acc, 0.2) : t.raised).border(1).border_color(active ? acc : alpha(t.border, 0.75))
      .hover((st) => st.bg(active ? alpha(acc, 0.26) : t.hover).border_color(acc))
      .on_mouse_down('right', (_e, cx) => { cx.stop_propagation(); if (s.tabId) view.openMenu('tab', { id: s.tabId, space: channel?.id }, cx); })
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (active) { view.focusComposer?.(cx, true); return; }
        view.selectItem(s, false, cx);
      })
      .child(dot(s.status, t))
      .child(personaAvatar(p, s.status, t, { size: 17, showPresence: false, showTool: false, bgCutout: t.chrome }))
      .child(div().max_w(116).truncate().text_size(11).font_semibold().text_color(active ? acc : t.foreground).child(label))
      .when(Boolean(shortId), (x) => x.child(div().text_size(9.5).text_color(t.dim).child(shortId)))
      .when(kids > 0, (x) => x.child(div().px(4).rounded(4).bg(alpha(acc, 0.16)).text_size(8.5).font_semibold().text_color(acc).child(`↳${kids}`)))
      .when(canClose, (x) => x.child(
        h_flex().id(`hdr-close-chip-${s.address}`).tooltip(closing ? '한 번 더 클릭해 탭 닫기' : '탭 닫기').px(3).py(1).rounded(4).items_center().justify_center()
          .bg(closing ? alpha(sem.blocked, 0.25) : '#00000000').text_color(closing ? sem.blocked : t.dim)
          .hover((st) => st.bg(alpha(sem.blocked, 0.2)).text_color(sem.blocked))
          .on_mouse_down('left', stop).on_mouse_up('left', stop)
          .on_click((_e, cx) => { cx.stop_propagation(); view.requestClose(closeKey, () => closeTabItem(s, paneCountByTab?.get(s.tabId) || 1), cx); })
          .child(closing ? div().text_size(9.5).child('?') : uiIcon('x', 10.5, t.dim))
      ));
  };

  const leftArea = h_flex().flex_1().min_w(0).gap(5).items_center().overflow_hidden()
    .when(multiAgent, (e) => e.child(
      h_flex().id('feed-room-all').tooltip('워크스페이스 전체 타임라인')
        .h(24).px(8).gap(4).flex_shrink(0).items_center().rounded(6).cursor_pointer()
        .bg(isRoom ? alpha(t.accent, 0.2) : t.raised).border(1).border_color(isRoom ? t.accent : alpha(t.border, 0.75))
        .hover((s) => s.bg(isRoom ? alpha(t.accent, 0.26) : t.hover).border_color(t.accent))
        .on_click(openAllRoom)
        .child(div().text_size(11).font_semibold().text_color(isRoom ? t.accent : t.muted).child('전체'))
    ))
    .when(mainSessions.length > 0, (e) => e.child(
      h_flex().id('feed-hdr-agents').flex_1().min_w(0).h(30).gap(4).items_center().overflow_x_scroll()
        .children(mainSessions.slice(0, 12).map(agentChip))
    ))
    .when(mainSessions.length === 0, (e) => e.child(
      h_flex().id('feed-space-title').min_w(0).gap(5).items_center()
        .child(dot(target?.status || 'idle', t))
        .child(div().min_w(0).truncate().text_size(12.5).font_semibold().text_color(t.foreground).child(
          target && !isRoom ? formatSessionDisplayLabel(target, activePersona) : `# ${spaceLabel}`
        ))
    ));

  const iconBtn = (id, tip, iconName, onClick, spinning = false) =>
    h_flex().id(id).tooltip(tip).size(26).flex_shrink(0).items_center().justify_center().rounded(6).cursor_pointer()
      .text_color(t.muted).hover((st) => st.bg(t.hover).text_color(t.foreground)).on_click(onClick)
      .child(spinning ? uiSpinner(11.5, t.accent) : uiIcon(iconName, 12, t.muted));

  return h_flex().w_full().min_w(0).overflow_hidden().h(40).flex_shrink(0).px(12).gap(4).items_center()
    .bg(t.chrome).border_b(1).border_color(t.border)
    .child(leftArea)
    .when(Boolean(livePill), (e) => e.child(livePill))
    .when(Boolean(view.hasUnseenBelow), (e) => e.child(scrollBottomBtn))
    .child(iconBtn('feed-new-tab', '새 에이전트 / 터미널 열기', 'plus', () => openLauncherOverlay(channel)))
    .child(iconBtn('feed-resume-btn', '이전 세션 이어가기 (Ctrl+Shift+R)', 'clock', (_ev, cx) => {
      cx.stop_propagation();
      openLauncherOverlay(target && !isRoom ? target : channel, { mode: 'resume', activeAddress: !isRoom ? (target?.address || '') : '', activeProvider: ctx.provider || '' });
    }))
    .when(Boolean(target?.address), (e) => e.child(iconBtn('refresh-chat', '대화 및 상태 새로고침', 'rotate', (_ev, cx) => {
      if (isRoom) { view.refreshRoom?.(cx, true); return; }
      view.refreshTranscript(cx, target.address, true); view.refreshNative(cx, target, true, true);
    }, view.readingAddr === target.address)))
    .child(headerDivider(t))
    .child(viewModeToggle('feed', getGlobalViewMode(), (mode, cx) => view.setViewMode(mode, cx), t));
};

export const renderFeedTitleBar = (ctx) => {
  const { view, t, target, nativeState, transcript, activePersona, channel } = ctx;
  if (!target || target.isDori || target.isRoom) return null;
  const title = deriveSessionTitle({ target, nativeState, transcript, persona: activePersona, channel }) || formatSessionDisplayLabel(target, activePersona) || target.name || bareAddr(target.address);
  if (!title) return null;
  const pid = ctx.paneId || 'feed', spaceTag = String(channel?.name || target.spaceName || '').replace(/^#+\s*/, '').trim();
  const mach = resolveTargetMachine(target), machLabel = mach || 'local', w = view.feedWidth || 640;
  const compact = w < 580, showMeta = w >= 740;
  const meta = showMeta ? [spaceTag ? `#${spaceTag}` : '', target.branch].filter(Boolean).join(' · ') : '';
  const todoTotal = nativeState?.todoTotal || nativeState?.todos?.length || 0, todoDone = nativeState?.todoDone || 0;
  const canMove = !target.isSubAgent && Boolean(target.paneId || target.tabId);
  const openPanel = (tab) => (_e, cx) => { cx.stop_propagation(); openRightPanel(tab, { shared, setShared, run, openOverlay, closeOverlay, layout }); cx.notify(); };
  const qBtn = (id, iconName, text, tip, onClick) => h_flex().id(`ft-${id}-${pid}`).tooltip(tip).h(20).px(text ? 6 : 5).gap(3).rounded(5).flex_shrink(0).items_center().justify_center().cursor_pointer()
    .bg(t.raised).border(1).border_color(alpha(t.border, 0.7)).text_size(9.5).font_medium().text_color(t.muted)
    .hover((s) => s.bg(t.hover).border_color(t.accent).text_color(t.foreground)).on_click(onClick).child(uiIcon(iconName, 10, t.muted)).when(Boolean(text), (e) => e.child(text));
  const machPill = h_flex().id(`ft-mach-${pid}`).tooltip(`실행 머신: ${machLabel}`).h(19).px(5).gap(3).rounded(4).flex_shrink(0).items_center()
    .bg(mach ? alpha(t.accent, 0.14) : t.raised).border(1).border_color(alpha(mach ? t.accent : t.border, 0.7))
    .child(uiIcon('cpu', 9.5, mach ? t.accent : t.muted))
    .child(div().max_w(72).truncate().text_size(9.5).font_semibold().text_color(mach ? t.accent : t.muted).child(machLabel));
  const todoLabel = todoTotal > 0 ? (compact ? `${todoDone}/${todoTotal}` : `Todo ${todoDone}/${todoTotal}`) : (compact ? '' : 'Todo');
  return h_flex().id(`feed-title-${pid}`).w_full().min_w(0).overflow_hidden().h(28).flex_shrink(0).px(12).gap(5).items_center().bg(t.surface).border_b(1).border_color(alpha(t.border, 0.7))
    .child(dot(target.status, t)).child(div().flex_1().min_w(0).truncate().tooltip(title).text_size(11.5).font_semibold().text_color(t.foreground).child(title))
    .child(machPill)
    .when(Boolean(meta), (e) => e.child(div().flex_shrink(1).min_w(0).max_w(140).truncate().text_size(10).text_color(t.muted).child(meta)))
    .when(Boolean(target.address), (e) => e.child(qBtn('edit', 'pencil', '', '세션 이름 · 역할 편집', (_ev, cx) => { cx.stop_propagation(); openPersonaEditor(target, activePersona, { openOverlay }); })))
    .when(Boolean(target.address), (e) => e.child(
      h_flex().h(20).rounded(5).flex_shrink(0).items_center().justify_center().bg(t.raised).border(1).border_color(alpha(t.border, 0.7))
        .child(pinBtn(`ft-pin-${pid}`, makeItemPin(target), isPinned(shared(PINNED_KEY), pinKeyForItem(target)), t))
    ))
    .when(canMove, (e) => e.child(qBtn('move', 'arrow-left-right', '', '다른 워크스페이스/머신으로 이동 (Alt+M)', (_ev, cx) => { cx.stop_propagation(); view.openMoveTo(cx, target); })))
    .when(Boolean(target.isDoriHc && !target.paneId && target.address), (e) => e.child(miniBtn(`ft-keep-${pid}`, '탭으로 승격', false, t, (_ev, cx) => { cx.stop_propagation(); run('terminal.keep', { terminal: target.address }); }, 'HC 세션을 고정 탭으로 승격')))
    .child(qBtn('git', 'git-branch', compact ? '' : 'Git', 'Git 변경(Diff) · 브랜치 · 워크트리 · PR 보기', openPanel('git')))
    .child(qBtn('todo', 'list-checks', todoLabel, '진행 중인 체크리스트 보기', openPanel('todos')));
};
