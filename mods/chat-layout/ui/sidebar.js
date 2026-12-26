import { openHistory } from './history.js';
import { div } from 'gpui-kit';
import { InputState, h_flex, v_flex } from 'gpui-base';
import { machines, run, setAgentOrder, setShared, settings, shared, spaces } from 'herdr';
import { orderAgentsBySpaceOrder } from '../lib/agent-order.js';
import { DEFAULT_AGENT_KEY, DORI_FEED_KEY, SIDEBAR_STATE_KEY, describeAgent, isRealAgent } from '../lib/channels.js';
import { openHcSessionInChat } from '../lib/dori-hc-actions.js';
import { buildDoriHcSessionsState, formatDoriHcPillText, formatDoriHcStatusMeta } from '../lib/dori-hc-sessions.js';
import { DORI_INFO_KEY, makeDoriTarget } from '../lib/dori-state.js';
import { collectDoriManagedAddresses } from '../lib/dori-visibility.js';
import { clearDrag } from '../lib/drag-reorder.js';
import { alpha, semanticTokens } from '../lib/format.js';
import { PINNED_KEY } from '../lib/pins.js';
import { SIDEBAR_WIDTH_KEY } from '../lib/right-drawer.js';
import { archiveCompletedAndSave, hydrateSidebarState, normalizeSidebarState } from '../lib/sidebar-archive.js';
import { effectiveSidebarWidth, groupSessionsByMachine, groupSessionsByProject, isCollapsed, toggleCollapsed } from '../lib/sidebar-groups.js';
import { openLauncherOverlay, quickLaunchDefault } from './launcher.js';
import { openMachinesOverlay } from './machines-page.js';
import { badge, botAvatar, dot, uiIcon } from './primitives.js';
import { renderPinnedSection } from './sidebar-pins.js';
import { SEARCH_PLACEHOLDER, buildProjectRows, renderArchivedSection, renderSearchBar, saveSidebarState, sidebarDeps } from './sidebar-projects.js';
import { isCompactSidebar, renderSidebarRail } from './sidebar-rail.js';

// Safe to call repeatedly: from init() with InputState, or from render without it.
export const initSidebarControls = (view, cx, deps = {}) => {
  if (!view.sidebarHydrated) {
    view.sidebarHydrated = true;
    hydrateSidebarState(sidebarDeps());
  }
  if (view.sidebarSearchInput || !deps.InputState) return;
  const input = deps.InputState.new({ placeholder: SEARCH_PLACEHOLDER });
  input.on('change', (_e, nextCx) => {
    view.sidebarQuery = input.value();
    nextCx.notify();
  });
  view.sidebarSearchInput = input;
};

const toggleSearch = (view, cx) => {
  const open = !(view.sidebarSearchOpen || view.sidebarQuery);
  initSidebarControls(view, cx, { InputState });
  view.sidebarSearchOpen = open;
  if (open) {
    view.sidebarSearchInput?.focus?.();
  } else {
    view.sidebarQuery = '';
    view.sidebarSearchInput?.set_value?.('');
  }
  cx.notify();
};

export const renderSidebar = (ctx) => {
  const { view, t, channel, allAgents, allPanes, paneMap, liveTerminals, activeTarget } = ctx;
  initSidebarControls(view, null);
  const sem = semanticTokens(t);
  const dori = shared(DORI_INFO_KEY);
  const doriHcData = shared(DORI_FEED_KEY)?.hc || null;
  const hiddenDoriAddrs = collectDoriManagedAddresses({ doriInfo: dori, hcData: doriHcData, liveTerminals });
  const spaceList = spaces();
  const sidebarState = normalizeSidebarState(shared(SIDEBAR_STATE_KEY));
  const spaceOrder = sidebarState.spaceOrder || [];
  const chatAgents = allAgents.filter((a) => isRealAgent(a) && !hiddenDoriAddrs.has(a.address));
  setAgentOrder(orderAgentsBySpaceOrder(chatAgents, spaceList, allPanes, spaceOrder).map((a) => a.address));
  const hasDef = Boolean(shared(DEFAULT_AGENT_KEY)?.run?.length);
  const doriTarget = dori?.detected ? makeDoriTarget(dori) : null;
  const doriSelected = Boolean(activeTarget?.isDori);
  const doriHc = doriTarget
    ? buildDoriHcSessionsState({ hcData: doriHcData, liveTerminals, doriMachine: doriTarget.machine || null })
    : null;
  const doriHcText = doriHc ? formatDoriHcPillText(doriHc.counts) : '';
  const doriHcColor = doriHc?.counts?.blockedCount > 0 ? sem.blocked : (doriHc?.counts?.workingCount > 0 ? sem.working : t.accent);
  const pins = shared(PINNED_KEY) || [];
  const col = view.collapsed || (view.collapsed = new Map());
  const doriHcList = doriHc?.active || [];
  const doriHcOpen = doriHcList.length > 0 && !isCollapsed(col, 'dori:hc', !doriSelected && !activeTarget?.isDoriHc);
  const allMachineGroups = groupSessionsByMachine({ machineList: machines(), spaceList, allPanes, allAgents, liveTerminals, hiddenAddrs: hiddenDoriAddrs });
  const blockedAgents = chatAgents.filter((a) => a.status === 'blocked');
  const workingCount = chatAgents.filter((a) => a.status === 'working').length;
  if (isCompactSidebar(view.sidebarWidth)) return renderSidebarRail({ view, t, channel, allMachineGroups, spaceList, spaceOrder, blockedAgents, doriTarget, doriSelected, chatAgents, paneMap, activeTarget });

  const query = view.sidebarQuery || '';
  const searchOpen = Boolean(view.sidebarSearchInput && (view.sidebarSearchOpen || query));
  const archivedSet = new Set(sidebarState.archived.map((e) => e.key));
  const { projects, archivedItems } = groupSessionsByProject({ machineGroups: allMachineGroups, archivedSet, query });
  const workspaceCount = projects.reduce((n, p) => n + p.items.length, 0);
  const doneEntries = projects.flatMap((p) => p.items)
    .filter((i) => i.canQuickArchive && !archivedSet.has(i.key))
    .map((i) => ({ ...i.archiveEntry, status: i.status }));
  const mainRows = buildProjectRows({
    view, t, col, projects, spaceList, spaceOrder, pins, activeTarget, doriSelected, searching: Boolean(query), archivedSet,
  });

  const sectionToggle = (id, key, label, count, accent = false, action = null) => {
    const hidden = isCollapsed(col, key);
    return h_flex().id(id).px(10).pt(10).pb(3).gap(5).items_center().min_w(0).overflow_hidden().cursor_pointer()
      .on_click((_e, cx) => { toggleCollapsed(col, key); cx.notify(); })
      .child(uiIcon(hidden ? 'chevron-right' : 'chevron-down', 10, t.muted))
      .child(div().flex_1().min_w(0).truncate().text_size(10).font_semibold().text_color(accent ? t.accent : t.muted).child(label))
      .child(badge(String(count), t, accent))
      .when(Boolean(action), (e) => e.child(action));
  };

  const footerBadge = (label, color) =>
    h_flex().h(18).px(4).flex_shrink(0).items_center().justify_center()
      .text_size(10).font_medium().text_color(color).child(label);

  const needsHidden = isCollapsed(col, 'sec:needs-answer');
  const directHidden = isCollapsed(col, 'sec:direct');
  const mainKey = 'sec:spaces';
  const mainHidden = isCollapsed(col, mainKey);
  const cleanupBtn = doneEntries.length > 0
    ? h_flex().id('sidebar-archive-done').tooltip('완료된 워크스페이스 일괄 아카이브').h(18).px(5).gap(3).rounded(4).flex_shrink(0).items_center().cursor_pointer()
      .text_size(9.5).text_color(t.muted).hover((st) => st.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); saveSidebarState(cx, (d) => archiveCompletedAndSave(doneEntries, d)); })
      .child(uiIcon('check', 10, t.muted))
      .child('완료 정리')
    : null;
  const aggStatus = blockedAgents.length > 0 ? 'blocked' : (workingCount > 0 ? 'working' : 'done');
  const tightSb = (view.sidebarWidth || 220) < 215;

  return v_flex().id('sidebar-root').size_full().bg(t.chrome).text_color(t.foreground).text_size(13).overflow_hidden()
    .border_r(1).border_color(t.border)
    .on_mouse_up('left', (_e, cx) => { clearDrag(view, cx); cx.notify(); })
    .on_size_change((sz, cx) => {
      const rawW = Math.round(Number(sz?.width) || 0);
      if (rawW > 0 && Math.abs((view.rawSidebarWidth || 0) - rawW) >= 4) { view.rawSidebarWidth = rawW; setShared(SIDEBAR_WIDTH_KEY, rawW); }
      const w = effectiveSidebarWidth(sz?.width, settings()?.zoom);
      if (w > 0 && Math.abs((view.sidebarWidth || 0) - w) >= 2) { view.sidebarWidth = w; cx.notify(); }
    })
    .child(h_flex().h(40).flex_shrink(0).px(8).items_center().gap(3).min_w(0).overflow_hidden().border_b(1).border_color(t.border)
      .child(h_flex().flex_1().min_w(0).gap(4).items_center().overflow_hidden()
        .child(div().flex_shrink(0).text_size(12.5).font_semibold().text_color(t.accent).child('#'))
        .child(div().min_w(0).truncate().text_size(12).font_semibold().text_color(t.foreground).child(tightSb ? '스페이스' : '워크스페이스')))
      .when(!tightSb, (e) => e.child(h_flex().id('sidebar-machines-btn').tooltip('머신 · 메시 연결 상태 (Doriterm)').size(22).flex_shrink(0).rounded(5).items_center().justify_center().cursor_pointer()
        .hover((st) => st.bg(t.hover)).on_click(() => openMachinesOverlay())
        .child(uiIcon('globe', 11.5, t.muted))))
      .when(!tightSb, (e) => e.child(h_flex().id('sidebar-history').tooltip('이전 세션 이어가기 · 이동 (AGY · Codex · Claude)').size(22).flex_shrink(0).rounded(5).items_center().justify_center().cursor_pointer()
        .hover((st) => st.bg(t.hover)).on_click(() => openLauncherOverlay(channel, { mode: 'resume' }))
        .child(uiIcon('clock', 11.5, t.muted))))
      .child(h_flex().id('sidebar-search-btn').tooltip('워크스페이스 · 세션 검색').size(22).flex_shrink(0).rounded(5).items_center().justify_center().cursor_pointer()
        .bg(searchOpen ? t.selected : '#00000000').hover((st) => st.bg(t.hover))
        .on_click((_e, cx) => toggleSearch(view, cx))
        .child(uiIcon('search', 11.5, t.muted)))
      .child(h_flex().id('sidebar-compact-btn').tooltip('사이드바 아이콘 레일로 접기').size(22).flex_shrink(0).rounded(5).items_center().justify_center().cursor_pointer()
        .text_color(t.muted).hover((st) => st.bg(t.hover).text_color(t.foreground))
        .on_click(() => run('layout.resize', { id: 'sidebar', px: 64 }))
        .child(uiIcon('panel', 11.5, t.muted))))
    .child(h_flex().flex_shrink(0).px(8).pt(7).pb(4).gap(4).items_center().min_w(0).overflow_hidden()
      .child(h_flex().id('sidebar-new-tab').tooltip('새 에이전트 실행 또는 이전 세션 이어가기').flex_1().min_w(0).overflow_hidden().h(30).px(8).gap(5).rounded(7).items_center().cursor_pointer()
        .bg(t.raised).border(1).border_color(t.border).text_size(11.5).font_semibold().text_color(t.foreground)
        .hover((st) => st.bg(t.hover).border_color(t.accent))
        .on_click(() => openLauncherOverlay(channel))
        .child(uiIcon('plus', 13, t.accent))
        .child(div().flex_1().min_w(0).truncate().child('새 세션')))
      .when(hasDef, (e) => e.child(
        h_flex().id('sidebar-quick-agent').tooltip('기본 에이전트 즉시 실행').size(30).flex_shrink(0).rounded(7).items_center().justify_center().cursor_pointer()
          .bg(t.raised).border(1).border_color(t.border).text_color(t.accent)
          .hover((st) => st.bg(t.hover).border_color(t.accent))
          .on_click(() => quickLaunchDefault(channel))
          .child(uiIcon('sparkles', 12, t.accent))
      )))
    .when(searchOpen, (e) => e.child(renderSearchBar(view.sidebarSearchInput, t, (cx) => toggleSearch(view, cx))))
    .child(v_flex().id('sidebar-scroll').track_scroll(view.sidebarScroll).flex_1().min_h(0).w_full().min_w(0).overflow_hidden().overflow_y_scrollbar().pb(12)
      .when(Boolean(doriTarget), (el) => el
        .child(sectionToggle('sec-direct-hdr', 'sec:direct', String(doriTarget.name || 'Dori').toUpperCase(), 1, true))
        .when(!directHidden, (x) => x.child(h_flex().id('dori-direct-row').h(40).mx(6).px(8).gap(7).items_center().min_w(0).overflow_hidden().rounded(6).cursor_pointer()
          .bg(doriSelected ? t.selected : '#00000000')
          .border(1).border_color(doriSelected ? t.border : '#00000000')
          .hover((st) => st.bg(doriSelected ? t.selected : t.hover))
          .on_click((_e, cx) => view.selectItem(doriTarget, false, cx))
          .child(botAvatar(doriTarget.avatarRel, 24, '', t))
          .child(v_flex().flex_1().min_w(0).gap(1)
            .child(div().min_w(0).truncate().text_size(12).font_semibold().text_color(t.foreground).child(doriTarget.name))
            .child(div().text_size(9.5).text_color(t.muted).truncate().child(
              doriTarget.status === 'working'
                ? '응답 대기 중…'
                : `${doriTarget.machine || 'local'} · ~/.dori`
            )))
          .when(Boolean(doriHcText), (e) => e.child(
            h_flex().id('dori-hc-sb-toggle').h(18).px(4).gap(2).rounded(4).flex_shrink(0).items_center().justify_center().cursor_pointer()
              .bg(doriHcOpen ? t.raised : '#00000000')
              .text_size(9.5).font_medium().text_color(doriHcColor)
              .hover((st) => st.bg(t.hover))
              .on_click((_e, cx) => { cx.stop_propagation(); toggleCollapsed(col, 'dori:hc', !doriSelected && !activeTarget?.isDoriHc); cx.notify(); })
              .child(uiIcon(doriHcOpen ? 'chevron-down' : 'chevron-right', 9, doriHcColor))
              .child(tightSb ? String(doriHc?.counts?.activeCount || doriHcText) : `HC ${doriHcText}`)
          ))
          .when(doriTarget.status === 'working', (e) => e.child(dot('working', t))))
        .when(!directHidden && doriHcOpen, (x) => x.children(doriHcList.slice(0, 12).map((s) => {
          const isSel = activeTarget?.address === s.address;
          const sm = formatDoriHcStatusMeta(s.effectiveStatus);
          return v_flex().id(`sb-dori-hc-${s.address}`).ml(18).mr(8).mt(2).px(6).py(4).gap(2).min_w(0).overflow_hidden().rounded(6).cursor_pointer()
            .bg(isSel ? t.selected : '#00000000').border_l(2).border_color(isSel ? t.accent : t.border)
            .hover((st) => st.bg(isSel ? t.selected : t.hover))
            .on_click((_e, cx) => { openHcSessionInChat(s.address); cx.notify(); })
            .child(h_flex().w_full().min_w(0).gap(4).items_center()
              .child(uiIcon('corner-up-right', 10, t.dim))
              .child(dot(sm.dot, t))
              .child(div().flex_1().min_w(0).truncate().text_size(11).font_medium().text_color(isSel ? t.foreground : t.muted).child(s.title || s.key))
              .when(Boolean(s.roleLabel), (e) => e.child(badge(s.roleLabel, t, isSel).max_w(64).truncate()))
              .when(Boolean(s.live && s.address), (e) => e.child(
                h_flex().id(`sb-dori-hc-pk-${s.address}`).size(18).rounded(4).flex_shrink(0).items_center().justify_center().cursor_pointer()
                  .hover((st) => st.bg(t.selected))
                  .on_click((_e, cx) => { cx.stop_propagation(); run('terminal.peek', { terminal: s.address }); })
                  .child(uiIcon('terminal', 10, t.muted))
              )))
            .when(Boolean(s.responsibility || s.shortAddr), (e) => e.child(
              h_flex().w_full().min_w(0).pl(14).gap(4).items_center()
                .child(div().flex_1().min_w(0).truncate().text_size(9.5).text_color(sem.subtleText).child(s.responsibility || s.shortAddr))
                .when(Boolean(s.responsibility && s.shortAddr), (y) => y.child(div().flex_shrink(0).text_size(9).text_color(t.dim).child(s.shortAddr)))
            ));
        })))))
      .when(blockedAgents.length > 0, (el) => el
        .child(h_flex().id('sidebar-all-activity').h(30).mx(8).mt(6).px(8).gap(6).items_center().min_w(0).overflow_hidden().rounded(6).cursor_pointer()
          .bg(alpha(sem.blocked, 0.12)).border(1).border_color(alpha(sem.blocked, 0.45))
          .hover((st) => st.bg(alpha(sem.blocked, 0.18)))
          .on_click((_e, cx) => {
            const first = blockedAgents[0];
            if (first) view.selectItem(describeAgent(first, paneMap), false, cx);
          })
          .child(uiIcon('alert', 11, sem.blocked))
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_semibold().text_color(t.foreground).child('All activity'))
          .child(footerBadge(String(blockedAgents.length), sem.blocked)))
        .child(sectionToggle('sec-needs-hdr', 'sec:needs-answer', 'NEEDS ANSWER', blockedAgents.length, true))
        .when(!needsHidden, (x) => x.children(blockedAgents.map((a) => {
          const info = describeAgent(a, paneMap);
          return h_flex().id(`need-ans-${a.address}`).h(38).mx(8).mb(2).px(8).gap(6).items_center().min_w(0).overflow_hidden().rounded(6).cursor_pointer()
            .bg(alpha(sem.blocked, 0.12)).border(1).border_color(alpha(sem.blocked, 0.5))
            .hover((st) => st.bg(alpha(sem.blocked, 0.2)))
            .on_click((_e, cx) => view.selectItem(info, false, cx))
            .child(dot('blocked', t))
            .child(v_flex().flex_1().min_w(0)
              .child(div().text_size(11.5).font_semibold().text_color(t.foreground).truncate().child(info.name))
              .child(div().text_size(9.5).text_color(t.muted).truncate().child(`#${info.spaceName} · ${info.address}`)))
            .child(badge('ANSWER', t, false));
        }))))
      .child(renderPinnedSection({ view, t, col, machineGroups: allMachineGroups, activeTarget, doriSelected }) || div())
      .child(sectionToggle('sec-spaces-hdr', mainKey, 'SPACES', workspaceCount, false, cleanupBtn))
      .when(!mainHidden, (x) => x.children(mainRows))
      .when(sidebarState.archived.length > 0, (x) => x.children(
        renderArchivedSection({ view, t, col, entries: sidebarState.archived, liveItems: [...archivedItems, ...projects.flatMap((p) => p.items).filter((i) => archivedSet.has(i.key) || archivedSet.has(i.spaceKey))] }))))
    .child(h_flex().id('sidebar-machines-footer').tooltip('머신 · 메시 연결 상태 페이지 열기').h(32).flex_shrink(0).px(8).gap(4).items_center().min_w(0).overflow_hidden().cursor_pointer()
      .border_t(1).border_color(t.border).hover((st) => st.bg(t.hover))
      .on_click(() => openMachinesOverlay())
      .child(dot(aggStatus, t))
      .child(uiIcon('globe', 11, t.muted))
      .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.muted).child(tightSb ? `머신 ${allMachineGroups.length} · ${chatAgents.length}` : `머신 ${allMachineGroups.length} · 에이전트 ${chatAgents.length}`))
      .when(workingCount > 0, (e) => e.child(footerBadge(tightSb ? `${workingCount} 활성` : `${workingCount} 응답 중`, sem.working)))
      .when(blockedAgents.length > 0, (e) => e.child(footerBadge(`${blockedAgents.length} 대기`, sem.blocked))));
};
