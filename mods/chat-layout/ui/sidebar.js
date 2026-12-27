import { div } from 'gpui-kit';
import { InputState, h_flex, v_flex } from 'gpui-base';
import { layout, machines, run, setAgentOrder, setShared, settings, shared, spaces } from 'herdr';
import { orderAgentsBySpaceOrder } from '../lib/agent-order.js';
import { DEFAULT_AGENT_KEY, DORI_FEED_KEY, SIDEBAR_STATE_KEY, isRealAgent } from '../lib/channels.js';
import { openHcSessionInChat } from '../lib/dori-hc-actions.js';
import { buildDoriHcSessionsState, formatDoriHcPillText, formatDoriHcStatusMeta } from '../lib/dori-hc-sessions.js';
import { DORI_INFO_KEY, makeDoriTarget } from '../lib/dori-state.js';
import { collectDoriManagedAddresses } from '../lib/dori-visibility.js';
import { clearDrag } from '../lib/drag-reorder.js';
import { alpha, semanticTokens } from '../lib/format.js';
import { PINNED_KEY } from '../lib/pins.js';
import { SIDEBAR_WIDTH_KEY } from '../lib/right-drawer.js';
import { hydrateSidebarState, normalizeSidebarState } from '../lib/sidebar-archive.js';
import { effectiveSidebarWidth, groupSessionsByMachine, isCollapsed, toggleCollapsed } from '../lib/sidebar-groups.js';
import { buildHerdrAgentsModel, buildHerdrSpacesModel } from '../lib/sidebar-herdr-model.js';
import { SIDEBAR_DEFAULT_PX, buildScrubTargets, collectVisibleSidebarAgentOrder, endFocusScrub, shouldAutoHideSidebar } from '../lib/sidebar-scrub.js';
import { openLauncherOverlay, quickLaunchDefault } from './launcher.js';
import { openMachinesOverlay } from './machines-page.js';
import { badge, botAvatar, dot, uiIcon } from './primitives.js';
import { renderHerdrAgentsSection } from './sidebar-herdr-agents.js';
import { renderHerdrSpacesSection } from './sidebar-herdr-spaces.js';
import { SEARCH_PLACEHOLDER, renderSearchBar, sidebarDeps } from './sidebar-projects.js';
import { handleSidebarWheelFocus, renderSessionScrubRail } from './sidebar-scrub.js';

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
  if (open) view.sidebarSearchInput?.focus?.();
  else { view.sidebarQuery = ''; view.sidebarSearchInput?.set_value?.(''); }
  cx.notify();
};

const trackAgentChanges = (view, list) => {
  const map = view.agentChangedAt || (view.agentChangedAt = {});
  const now = Date.now();
  for (const a of list) {
    const norm = a.status === 'done' ? 'idle' : (a.status || 'idle');
    if (map[a.address]?.s !== norm) map[a.address] = { s: norm, at: now };
  }
  return map;
};

export const renderSidebar = (ctx) => {
  const { view, t, channel, allAgents, allPanes, paneMap, liveTerminals, activeTarget } = ctx;
  initSidebarControls(view, null);
  const sem = semanticTokens(t);
  const dori = shared(DORI_INFO_KEY);
  const doriHcData = shared(DORI_FEED_KEY)?.hc || null;
  const machineList = machines();
  const hiddenDoriAddrs = collectDoriManagedAddresses({ doriInfo: dori, hcData: doriHcData, liveTerminals, machineList });
  const spaceList = spaces();
  const sidebarState = normalizeSidebarState(shared(SIDEBAR_STATE_KEY));
  const spaceOrder = sidebarState.spaceOrder || [];
  const chatAgents = orderAgentsBySpaceOrder(
    allAgents.filter((a) => isRealAgent(a) && !hiddenDoriAddrs.has(a.address)),
    spaceList, allPanes, spaceOrder,
  );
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

  const query = view.sidebarQuery || '';
  const searchOpen = Boolean(view.sidebarSearchInput && (view.sidebarSearchOpen || query));
  const archivedSet = new Set(sidebarState.archived.map((e) => e.key));
  const changedMap = trackAgentChanges(view, chatAgents);
  const spacesModel = buildHerdrSpacesModel({
    machineList, spaceList, allPanes, liveTerminals, allAgents, hiddenAddrs: hiddenDoriAddrs, spaceOrder, archivedSet, query,
  });
  const agentsModel = buildHerdrAgentsModel({
    chatAgents, liveTerminals, paneMap, pins, pinOverrides: view.pinOverrides, spacesModel, hiddenAddrs: hiddenDoriAddrs, machineList, query, changedMap,
  });

  const activeTab = shared('chat-layout.sidebar-tab') === 'agents' ? 'agents' : 'spaces';
  const visibleOrder = collectVisibleSidebarAgentOrder({ activeTab, spacesModel, agentsModel });
  setAgentOrder(visibleOrder);
  setShared('chat-layout.visible-agent-order', visibleOrder);
  const scrubEntries = buildScrubTargets({ visibleOrder, doriTarget, chatAgents, paneMap });
  const scrubActiveAddr = doriSelected ? (doriTarget?.address || '') : (activeTarget?.address || '');
  const scrubRail = renderSessionScrubRail({ view, t, entries: scrubEntries, activeAddr: scrubActiveAddr });
  const aggStatus = blockedAgents.length > 0 ? 'blocked' : (workingCount > 0 ? 'working' : 'done');
  const tightSb = (view.sidebarWidth || 220) < 215;

  const segTab = (id, label, count, on, onClick, alertCount = 0) =>
    h_flex().id(id).flex_1().h(26).px(6).gap(4).rounded(6).items_center().justify_center().cursor_pointer()
      .bg(on ? t.selected : '#00000000')
      .border(1).border_color(on ? alpha(t.accent, 0.45) : '#00000000')
      .hover((s) => s.bg(on ? t.selected : t.hover))
      .on_click(onClick)
      .child(div().text_size(11).font_semibold().text_color(on ? t.foreground : t.muted).child(label))
      .child(div().text_size(10).text_color(on ? t.accent : t.dim).child(String(count)))
      .when(alertCount > 0, (e) => e.child(
        div().px(4).py(0.5).rounded(4).bg(alpha(sem.blocked, 0.2)).text_size(9).font_bold().text_color(sem.blocked).child(`!${alertCount}`)
      ));

  const footerBadge = (label, color) =>
    h_flex().h(18).px(4).flex_shrink(0).items_center().justify_center()
      .text_size(10).font_medium().text_color(color).child(label);

  return v_flex().id('sidebar-root').size_full().bg(t.chrome).text_color(t.foreground).text_size(13).overflow_hidden()
    .border_r(1).border_color(t.border)
    .on_mouse_up('left', (_e, cx) => { clearDrag(view, cx); endFocusScrub(view); cx.notify(); })
    .on_size_change((sz, cx) => {
      const rawW = Math.round(Number(sz?.width) || 0);
      const w = effectiveSidebarWidth(sz?.width, settings()?.zoom);
      if (shouldAutoHideSidebar(w, view)) {
        view.rawSidebarWidth = SIDEBAR_DEFAULT_PX;
        view.sidebarWidth = SIDEBAR_DEFAULT_PX;
        setShared(SIDEBAR_WIDTH_KEY, SIDEBAR_DEFAULT_PX);
        run('layout.resize', { id: 'sidebar', px: SIDEBAR_DEFAULT_PX });
        run('layout.hide', { id: 'sidebar' });
        return;
      }
      if (rawW > 0 && Math.abs((view.rawSidebarWidth || 0) - rawW) >= 4) { view.rawSidebarWidth = rawW; setShared(SIDEBAR_WIDTH_KEY, rawW); }
      if (w > 0 && Math.abs((view.sidebarWidth || 0) - w) >= 2) { view.sidebarWidth = w; cx.notify(); }
    })
    .child(h_flex().h(40).flex_shrink(0).px(8).items_center().gap(3).min_w(0).overflow_hidden().border_b(1).border_color(t.border)
      .child(h_flex().flex_1().min_w(0).gap(5).items_center().overflow_hidden()
        .child(div().min_w(0).truncate().text_size(12.5).font_semibold().text_color(t.foreground).child('Gild')))
      .when(!tightSb, (e) => e.child(h_flex().id('sidebar-machines-btn').tooltip('머신 · 메시 연결 상태').size(22).flex_shrink(0).rounded(5).items_center().justify_center().cursor_pointer()
        .hover((st) => st.bg(t.hover)).on_click(() => openMachinesOverlay())
        .child(uiIcon('globe', 11.5, t.muted))))
      .when(!tightSb, (e) => e.child(h_flex().id('sidebar-history').tooltip('이전 세션 이어가기 (Resume)').size(22).flex_shrink(0).rounded(5).items_center().justify_center().cursor_pointer()
        .hover((st) => st.bg(t.hover)).on_click(() => openLauncherOverlay(channel, { mode: 'resume' }))
        .child(uiIcon('clock', 11.5, t.muted))))
      .child(h_flex().id('sidebar-search-btn').tooltip('스페이스 · 에이전트 검색').size(22).flex_shrink(0).rounded(5).items_center().justify_center().cursor_pointer()
        .bg(searchOpen ? t.selected : '#00000000').hover((st) => st.bg(t.hover))
        .on_click((_e, cx) => toggleSearch(view, cx))
        .child(uiIcon('search', 11.5, t.muted)))
      .child(h_flex().id('sidebar-hide-btn').tooltip('사이드바 닫기').size(22).flex_shrink(0).rounded(5).items_center().justify_center().cursor_pointer()
        .text_color(t.muted).hover((st) => st.bg(t.hover).text_color(t.foreground))
        .on_click(() => run('layout.toggle', { id: 'sidebar' }))
        .child(uiIcon('panel', 11.5, t.muted))))
    .child(h_flex().flex_shrink(0).px(8).pt(7).pb(4).gap(4).items_center().min_w(0).overflow_hidden()
      .child(h_flex().id('sidebar-new-tab').tooltip('새 에이전트 실행 또는 이전 세션 이어가기').flex_1().min_w(0).overflow_hidden().h(28).px(8).gap(5).rounded(7).items_center().cursor_pointer()
        .bg(t.raised).border(1).border_color(t.border).text_size(11.5).font_semibold().text_color(t.foreground)
        .hover((st) => st.bg(t.hover).border_color(t.accent))
        .on_click(() => openLauncherOverlay(channel))
        .child(uiIcon('plus', 12, t.accent))
        .child(div().flex_1().min_w(0).truncate().child('새 세션')))
      .when(hasDef, (e) => e.child(
        h_flex().id('sidebar-quick-agent').tooltip('기본 에이전트 즉시 실행').size(28).flex_shrink(0).rounded(7).items_center().justify_center().cursor_pointer()
          .bg(t.raised).border(1).border_color(t.border).text_color(t.accent)
          .hover((st) => st.bg(t.hover).border_color(t.accent))
          .on_click(() => quickLaunchDefault(channel))
          .child(uiIcon('sparkles', 12, t.accent))
      )))
    .when(searchOpen, (e) => e.child(renderSearchBar(view.sidebarSearchInput, t, (cx) => toggleSearch(view, cx))))
    .child(h_flex().id('sb-mode-tabs').tooltip('스크롤(휠)로 세션 포커스 이동').flex_shrink(0).mx(6).mt(4).mb(2).p(2).gap(2).rounded(8).bg(t.surface).border(1).border_color(t.border)
      .on_scroll_wheel((ev, cx) => handleSidebarWheelFocus(view, ev, cx, scrubEntries, scrubActiveAddr))
      .child(segTab('sb-tab-spaces', 'Spaces', spacesModel.totalSpaces, activeTab === 'spaces', (_e, cx) => { setShared('chat-layout.sidebar-tab', 'spaces'); cx.notify(); }))
      .child(segTab('sb-tab-agents', 'Agents', agentsModel.totalAgents, activeTab === 'agents', (_e, cx) => { setShared('chat-layout.sidebar-tab', 'agents'); cx.notify(); }, agentsModel.needsCount)))
    .child(v_flex().id('sidebar-scroll').track_scroll(view.sidebarScroll).flex_1().min_h(0).w_full().min_w(0).overflow_hidden().overflow_y_scrollbar().pb(8)
      .when(Boolean(doriTarget), (el) => el
        .child(h_flex().id('dori-direct-row').h(36).mx(6).mt(4).px(8).gap(7).items_center().min_w(0).overflow_hidden().rounded(8).cursor_pointer()
          .bg(doriSelected ? t.selected : t.surface)
          .border(1).border_color(doriSelected ? alpha(t.accent, 0.5) : t.border)
          .hover((st) => st.bg(doriSelected ? t.selected : t.hover))
          .on_click((_e, cx) => view.selectItem(doriTarget, false, cx))
          .child(botAvatar(doriTarget.avatarRel, 20, '', t))
          .child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(t.foreground).child(doriTarget.name))
          .when(Boolean(doriHcText), (e) => e.child(
            h_flex().id('dori-hc-sb-toggle').h(18).px(5).gap(2).rounded(4).flex_shrink(0).items_center().justify_center().cursor_pointer()
              .bg(doriHcOpen ? t.raised : '#00000000').text_size(9.5).font_semibold().text_color(doriHcColor)
              .hover((st) => st.bg(t.hover))
              .on_click((_e, cx) => { cx.stop_propagation(); toggleCollapsed(col, 'dori:hc', !doriSelected && !activeTarget?.isDoriHc); cx.notify(); })
              .child(uiIcon(doriHcOpen ? 'chevron-down' : 'chevron-right', 9, doriHcColor))
              .child(tightSb ? String(doriHc?.counts?.activeCount || doriHcText) : `HC ${doriHcText}`)
          ))
          .when(doriTarget.status === 'working', (e) => e.child(dot('working', t))))
        .when(doriHcOpen, (x) => x.children(doriHcList.slice(0, 12).map((s) => {
          const isSel = activeTarget?.address === s.address;
          const sm = formatDoriHcStatusMeta(s.effectiveStatus);
          return h_flex().id(`sb-dori-hc-${s.address}`).h(26).ml(18).mr(8).mt(2).px(6).gap(5).items_center().min_w(0).rounded(6).cursor_pointer()
            .bg(isSel ? t.selected : '#00000000').border_l(2).border_color(isSel ? t.accent : t.border)
            .hover((st) => st.bg(isSel ? t.selected : t.hover))
            .on_click((_e, cx) => { openHcSessionInChat(s.address); cx.notify(); })
            .child(dot(sm.dot, t))
            .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(isSel ? t.foreground : t.muted).child(s.title || s.key))
            .when(Boolean(s.roleLabel), (e) => e.child(badge(s.roleLabel, t, isSel).max_w(58).truncate()));
        }))))
      .when(activeTab === 'spaces', (x) => x
        .child(h_flex().id('sec-spaces-hdr').h(24).px(12).gap(5).items_center()
          .child(div().text_size(10.5).font_semibold().text_color(t.dim).child('머신별 스페이스'))
          .child(div().flex_1())
          .child(h_flex().id('sec-spaces-add').tooltip('새 스페이스 열기').size(20).rounded(5).items_center().justify_center().cursor_pointer()
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); openLauncherOverlay(channel); })
            .child(uiIcon('plus', 11.5, t.dim))))
        .child(renderHerdrSpacesSection({
          view, t, col, model: spacesModel, activeTarget, doriSelected, spaceColors: shared('space.colors'),
        })))
      .when(activeTab === 'agents', (x) => x
        .child(h_flex().id('sec-agents-hdr').h(24).px(12).gap(6).items_center()
          .child(div().text_size(10.5).font_semibold().text_color(t.dim).child(agentsModel.needsCount > 0 ? `${agentsModel.needsCount} needs you` : '실행 중인 에이전트'))
          .child(div().flex_1()))
        .child(renderHerdrAgentsSection({
          view, t, col, model: agentsModel, activeTarget, doriSelected, paneMap,
        }))))
    .when(Boolean(scrubRail), (el) => el.child(scrubRail))
    .child(h_flex().id('sidebar-machines-footer').tooltip('머신 · 메시 연결 상태 페이지 열기 · 스크롤로 세션 이동').h(32).flex_shrink(0).px(8).gap(4).items_center().min_w(0).overflow_hidden().cursor_pointer()
      .border_t(1).border_color(t.border).hover((st) => st.bg(t.hover))
      .on_scroll_wheel((ev, cx) => handleSidebarWheelFocus(view, ev, cx, scrubEntries, scrubActiveAddr))
      .on_click(() => openMachinesOverlay())
      .child(dot(aggStatus, t))
      .child(uiIcon('globe', 11, t.muted))
      .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.muted).child(tightSb ? `머신 ${allMachineGroups.length} · ${chatAgents.length}` : `머신 ${allMachineGroups.length} · 에이전트 ${chatAgents.length}`))
      .when(workingCount > 0, (e) => e.child(footerBadge(tightSb ? `${workingCount} 활성` : `${workingCount} 응답 중`, sem.working)))
      .when(blockedAgents.length > 0, (e) => e.child(footerBadge(`${blockedAgents.length} 대기`, sem.blocked))));
};
