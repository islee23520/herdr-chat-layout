import { openHistory } from './history.js';
import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { machines, run, setAgentOrder, setShared, settings, shared, spaces } from 'herdr';
import { DEFAULT_AGENT_KEY, TARGET_KEY, describeAgent, isRealAgent } from '../lib/channels.js';
import { DORI_INFO_KEY, makeDoriTarget } from '../lib/dori-state.js';
import { clearDrag, computeSpaceMoveTarget, dragDirection, finishDrag, hoverDrag, startDrag } from '../lib/drag-reorder.js';
import { alpha } from '../lib/format.js';
import { PINNED_KEY, isPinned, makeItemPin, makeSpacePin, pinKeyForItem, pinKeyForSpace } from '../lib/pins.js';
import { effectiveSidebarWidth, groupSessionsByMachine, isCollapsed, toggleCollapsed } from '../lib/sidebar-groups.js';
import { openLauncherOverlay, quickLaunchDefault } from './launcher.js';
import { badge, botAvatar, dot, miniStatusTag, sectionLabel } from './primitives.js';
import { closeBtn, pinBtn, renderPinnedSection, renderSubRow } from './sidebar-pins.js';
import { isCompactSidebar, renderSidebarRail } from './sidebar-rail.js';

export const renderSidebar = (ctx) => {
  const { view, t, channel, allAgents, allPanes, paneMap, liveTerminals, activeTarget } = ctx;
  const chatAgents = allAgents.filter(isRealAgent);
  setAgentOrder(chatAgents.map((a) => a.address));
  const hasDef = Boolean(shared(DEFAULT_AGENT_KEY)?.run?.length);
  const dori = shared(DORI_INFO_KEY);
  const doriTarget = dori?.detected ? makeDoriTarget(dori) : null;
  const doriSelected = Boolean(activeTarget?.isDori);
  const pins = shared(PINNED_KEY) || [];
  const col = view.collapsed || (view.collapsed = new Map());
  const allMachineGroups = groupSessionsByMachine({
    machineList: machines(),
    spaceList: spaces(),
    allPanes,
    allAgents,
    liveTerminals,
  });
  const machineGroups = allMachineGroups;
  const showDori = Boolean(doriTarget);
  const blockedAgents = chatAgents.filter((a) => a.status === 'blocked');
  if (isCompactSidebar(view.sidebarWidth)) {
    return renderSidebarRail({ view, t, channel, allMachineGroups, blockedAgents, doriTarget, doriSelected, chatAgents, paneMap });
  }

  const chevron = (id, key, size, onToggle) => {
    const hidden = isCollapsed(col, key);
    return h_flex().id(id).size(18).flex_shrink(0).rounded(4).items_center().justify_center().cursor_pointer()
      .text_size(size).text_color(t.muted).hover((st) => st.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); toggleCollapsed(col, key); if (onToggle) onToggle(); cx.notify(); })
      .child(hidden ? '▸' : '▾');
  };

  const subTogglePill = (id, key, count) => {
    const hidden = isCollapsed(col, key);
    return h_flex().id(id).px(4).py(1).flex_shrink(0).rounded(4).cursor_pointer()
      .bg(hidden ? alpha(t.accent, 0.14) : t.raised).border(1).border_color(hidden ? alpha(t.accent, 0.45) : t.border)
      .text_size(9).font_medium().text_color(hidden ? t.accent : t.muted)
      .hover((st) => st.border_color(t.accent).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); toggleCollapsed(col, key); cx.notify(); })
      .child(`${hidden ? '▸' : '▾'} ↳${count}`);
  };

  const machineRows = [];
  for (const mg of machineGroups) {
    const launchCtx = { machine: mg.name, spaceId: '' };
    const mKey = `m:${mg.id}`;
    const mHidden = isCollapsed(col, mKey);
    const mStatus = mg.blockedCount > 0 ? 'blocked' : (mg.ready ? (mg.sessionCount > 0 ? 'done' : 'idle') : 'blocked');
    machineRows.push(
      h_flex().id(`m-hdr-${mg.id}`).h(30).mx(8).mt(6).px(6).gap(4).items_center().min_w(0).overflow_hidden().rounded(6)
        .bg(alpha(t.surface, 0.7)).border(1).border_color(alpha(t.border, 0.8))
        .child(chevron(`m-tog-${mg.id}`, mKey, 10))
        .child(dot(mStatus, t))
        .child(div().flex_1().min_w(0).truncate().text_size(11).font_semibold().text_color(t.foreground).child(mg.label))
        .child(badge(String(mg.sessionCount), t, mg.sessionCount > 0))
        .when(hasDef && mg.ready, (e) => e.child(
          h_flex().id(`m-quick-${mg.id}`).size(20).flex_shrink(0).rounded(4).items_center().justify_center().cursor_pointer()
            .text_size(10.5).text_color(t.accent).hover((st) => st.bg(alpha(t.accent, 0.2)))
            .on_click((_e, cx) => { cx.stop_propagation(); quickLaunchDefault(launchCtx); })
            .child('⚡')
        ))
        .when(mg.ready || mg.status !== 'unavailable', (e) => e.child(
          h_flex().id(`m-add-${mg.id}`).size(20).flex_shrink(0).rounded(4).items_center().justify_center().cursor_pointer()
            .text_size(12).text_color(t.muted).hover((st) => st.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); openLauncherOverlay(launchCtx); })
            .child('+')
        ))
    );
    if (mHidden) continue;

    if (mg.spaces.length === 0 && mg.orphanAgents.length === 0) {
      machineRows.push(
        h_flex().id(`m-empty-${mg.id}`).h(26).ml(16).mr(8).px(8).items_center().min_w(0).overflow_hidden().rounded(5).cursor_pointer()
          .text_size(10.5).text_color(t.dim).hover((st) => st.bg(t.hover).text_color(t.muted))
          .on_click(() => openLauncherOverlay({ machine: mg.name, spaceId: '' }))
          .child(div().flex_1().min_w(0).truncate().child('에이전트 없음 · 클릭하여 열기'))
      );
      continue;
    }

    const spIds = mg.spaces.map((x) => x.space.id);
    const spDrag = view.drag?.kind === 'space' ? view.drag : null;
    for (const { space: s, summary, workspaces } of mg.spaces) {
      if (workspaces && workspaces.length >= 2) {
        for (const ws of workspaces) {
          const isWsActive = Boolean(s.active && !doriSelected && activeTarget
            && (ws.tabItems.some((it) => it.address === activeTarget.address) || ws.subItems.some((it) => it.address === activeTarget.address)));
          const wsPinItem = ws.summary?.primaryItem;
          const wsPin = wsPinItem ? { ...makeItemPin(wsPinItem), label: ws.label } : null;
          machineRows.push(
            h_flex().id(`ws-${ws.key}`).h(34).ml(9).mr(9).px(10).gap(8).items_center().min_w(0).overflow_hidden().rounded(6).cursor_pointer()
              .bg(isWsActive ? t.selected : '#00000000')
              .hover((st) => st.bg(isWsActive ? t.selected : t.hover))
              .on_click((_e, cx) => { if (wsPinItem) { view.selectItem(wsPinItem, false, cx); return; } setShared(TARGET_KEY, null); run('space.select', { id: s.id }); run('chat-layout.refresh'); })
              .child(dot(ws.summary?.aggStatus || s.status || 'idle', t))
              .child(div().text_color(isWsActive ? t.accent : t.muted).text_size(13).child('#'))
              .child(div().flex_1().min_w(0).truncate().text_size(12).font_medium().text_color(isWsActive ? t.foreground : t.muted).child(ws.label))
              .when((ws.summary?.blockedCount || 0) > 0, (e) => e.child(div().px(4).py(1).rounded(4).flex_shrink(0).bg(alpha(t.blocked, 0.2)).text_size(8.5).font_semibold().text_color(t.blocked).child(ws.summary.blockedCount > 1 ? `대기 ${ws.summary.blockedCount}` : '대기')))
              .when((ws.summary?.workingCount || 0) > 0, (e) => e.child(div().px(4).py(1).rounded(4).flex_shrink(0).bg(alpha(t.working || t.accent, 0.18)).text_size(8.5).font_semibold().text_color(t.working || t.accent).child(ws.summary.workingCount > 1 ? `작업중 ${ws.summary.workingCount}` : '작업중')))
              .when(Boolean(wsPin), (e) => e.child(pinBtn(`pin-ws-${ws.key}`, wsPin, isPinned(pins, wsPin.key), t)))
          );
        }
        continue;
      }
      const isSpActive = Boolean(s.active && !doriSelected);
      const dir = spDrag ? dragDirection(spIds, spDrag.fromId, s.id) : null;
      const sameMach = Boolean(spDrag && (spDrag.meta?.machine ?? null) === (s.machine ?? null));
      const isDragged = Boolean(sameMach && spDrag.fromId === s.id && spDrag.overId && spDrag.overId !== s.id);
      const showLine = Boolean(sameMach && spDrag.overId === s.id && spDrag.fromId !== s.id && dir);
      machineRows.push(
        h_flex().id(`space-${s.id}`).relative().h(34).ml(9).mr(9).px(10).gap(8).items_center().min_w(0).overflow_hidden().rounded(6).cursor_pointer()
          .bg(isSpActive ? t.selected : '#00000000').border_l(2).border_color(isSpActive ? t.accent : '#00000000')
          .when(isDragged, (e) => e.opacity(0.5))
          .when(showLine, (e) => e.child(div().absolute().left(0).right(0).h(2).bg(t.accent).when(dir === 'before', (b) => b.top(0)).when(dir === 'after', (b) => b.bottom(0))))
          .hover((st) => st.bg(isSpActive ? t.selected : t.hover))
          .on_mouse_down('right', (_e, cx) => { cx.stop_propagation(); view.openMenu('space', { id: s.id }, cx); })
          .on_mouse_down('left', (_e, cx) => { cx.stop_propagation(); startDrag(view, 'space', s.id, { machine: s.machine ?? null }); })
          .on_mouse_move((_e, cx) => hoverDrag(view, 'space', s.id, cx, (d) => (d.meta?.machine ?? null) === (s.machine ?? null)))
          .on_mouse_up('left', (_e, cx) => {
            cx.stop_propagation();
            const res = finishDrag(view, 'space', s.id, cx);
            if (res?.moved) { const mv = computeSpaceMoveTarget(spaces(), res.fromId, s.id); if (mv) run('space.move', mv); return; }
            if (summary?.primaryItem) { view.selectItem(summary.primaryItem, false, cx); return; }
            setShared(TARGET_KEY, null); run('space.select', { id: s.id }); run('chat-layout.refresh');
          })
          .child(dot(summary?.aggStatus || s.status || 'idle', t))
          .child(div().text_color(isSpActive ? t.accent : t.muted).text_size(13).child('#'))
          .child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(isSpActive ? t.foreground : t.muted).child(s.name))
          .when((summary?.blockedCount || 0) > 0, (e) => e.child(div().px(4).py(1).rounded(4).flex_shrink(0).bg(alpha(t.blocked, 0.2)).text_size(8.5).font_semibold().text_color(t.blocked).child(summary.blockedCount > 1 ? `대기 ${summary.blockedCount}` : '대기')))
          .when((summary?.workingCount || 0) > 0, (e) => e.child(div().px(4).py(1).rounded(4).flex_shrink(0).bg(alpha(t.working || t.accent, 0.18)).text_size(8.5).font_semibold().text_color(t.working || t.accent).child(summary.workingCount > 1 ? `작업중 ${summary.workingCount}` : '작업중')))
          .child(pinBtn(`pin-sp-${s.id}`, makeSpacePin(s), isPinned(pins, pinKeyForSpace(s)), t))
      );
    }

    for (const { info, children } of mg.orphanAgents) {
      const isSel = !doriSelected && activeTarget?.address === info.address;
      const oKey = `m-ag-${info.address}`;
      const subKey = `sub:${info.address}`;
      machineRows.push(
        h_flex().id(oKey).h(32).ml(14).mr(8).px(7).gap(4).items_center().min_w(0).overflow_hidden().rounded(5).cursor_pointer()
          .bg(isSel ? t.selected : '#00000000')
          .border_l(2).border_color(isSel ? t.accent : t.border)
          .hover((st) => st.bg(isSel ? t.selected : t.hover))
          .on_click((_e, cx) => view.selectItem(info, false, cx))
          .child(dot(info.status, t))
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(isSel ? t.foreground : t.muted).child(info.name))
          .when(Boolean(miniStatusTag(info.status, t)), (e) => e.child(miniStatusTag(info.status, t)))
          .when(children.length > 0, (e) => e.child(subTogglePill(`sub-tog-${info.address}`, subKey, children.length)))
          .child(badge(info.address.includes('/') ? info.address.split('/')[1] : info.address, t, isSel).max_w(58).truncate())
          .child(pinBtn(`pin-${oKey}`, makeItemPin(info), isPinned(pins, pinKeyForItem(info)), t))
          .child(closeBtn(`kill-${oKey}`, oKey, '?', view, t, () => run('terminal.kill', { terminal: info.address })))
      );
      if (children.length > 0 && !isCollapsed(col, subKey)) {
        for (const ch of children) machineRows.push(renderSubRow(ch, activeTarget, 'mo', view, t, pins));
      }
    }
  }

  const sectionToggle = (id, key, label, count, accent = false) => {
    const hidden = isCollapsed(col, key);
    return h_flex().id(id).px(12).pt(12).pb(3).gap(5).items_center().min_w(0).overflow_hidden().cursor_pointer()
      .on_click((_e, cx) => { toggleCollapsed(col, key); cx.notify(); })
      .child(div().flex_shrink(0).text_size(9.5).text_color(t.muted).child(hidden ? '▸' : '▾'))
      .child(div().flex_1().min_w(0).truncate().text_size(10).font_semibold().text_color(accent ? t.accent : t.muted).child(label))
      .child(badge(String(count), t, accent));
  };
  const needsHidden = isCollapsed(col, 'sec:needs-answer');
  const directHidden = isCollapsed(col, 'sec:direct');
  const machinesHidden = isCollapsed(col, 'sec:machines');

  return v_flex().id('sidebar-root').size_full().bg(t.chrome).text_color(t.foreground).text_size(13).overflow_hidden()
    .border_r(1).border_color(t.border)
    .on_mouse_up('left', (_e, cx) => clearDrag(view, cx))
    .on_size_change((sz, cx) => { const w = effectiveSidebarWidth(sz?.width, settings()?.zoom); if (w > 0 && Math.abs((view.sidebarWidth || 0) - w) >= 2) { view.sidebarWidth = w; cx.notify(); } })
    .child(h_flex().h(59).flex_shrink(0).px(12).items_center().gap(4).min_w(0).overflow_hidden().border_b(1).border_color(t.border)
      .child(div().flex_1().min_w(0).truncate().text_size(17).font_semibold().child('Workspaces'))
      .when(hasDef, (e) => e.child(
        h_flex().id('sidebar-quick-agent').size(24).flex_shrink(0).rounded(5).items_center().justify_center().cursor_pointer()
          .text_size(12).text_color(t.accent).hover((st) => st.bg(t.hover))
          .on_click(() => quickLaunchDefault(channel))
          .child('⚡')
      ))
      .child(h_flex().id('sidebar-new-tab').size(24).flex_shrink(0).rounded(5).items_center().justify_center().cursor_pointer()
        .text_color(t.muted).hover((st) => st.bg(t.hover).text_color(t.foreground))
        .on_click(() => openLauncherOverlay(channel))
        .child('+'))
      .child(h_flex().id('sidebar-compact-btn').size(24).flex_shrink(0).rounded(5).items_center().justify_center().cursor_pointer()
        .text_size(12).text_color(t.muted).hover((st) => st.bg(t.hover).text_color(t.foreground))
        .on_click(() => run('layout.resize', { id: 'sidebar', px: 64 }))
        .child('«')))
    .child(v_flex().id('sidebar-scroll').track_scroll(view.sidebarScroll).flex_1().min_h(0).w_full().min_w(0).overflow_y_scrollbar().pb(12)
      .when(showDori, (el) => el
        .child(sectionToggle('sec-direct-hdr', 'sec:direct', String(doriTarget.name || 'Dori').toUpperCase(), 1, true))
        .when(!directHidden, (x) => x.child(h_flex().id('dori-direct-row').h(44).mx(8).px(9).gap(7).items_center().min_w(0).overflow_hidden().rounded(7).cursor_pointer()
          .bg(doriSelected ? t.selected : alpha(t.accent, 0.1))
          .border(1).border_color(doriSelected ? t.accent : alpha(t.accent, 0.45))
          .hover((st) => st.bg(doriSelected ? t.selected : alpha(t.accent, 0.18)))
          .on_click((_e, cx) => view.selectItem(doriTarget, false, cx))
          .child(botAvatar(doriTarget.avatarRel, 26, '✦', t))
          .child(v_flex().flex_1().min_w(0).gap(1)
            .child(h_flex().gap(5).items_center().min_w(0).overflow_hidden()
              .child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(t.foreground).child(doriTarget.name))
              .child(badge(doriTarget.machine || 'local', t, true).max_w(68).truncate()))
            .child(div().text_size(9.5).text_color(t.muted).truncate().child(doriTarget.status === 'working' ? '응답 대기 중…' : '~/.dori')))
          .when(doriTarget.status === 'working', (e) => e.child(dot('working', t))))))
      .child(h_flex().id('sidebar-history').mx(8).mt(8).px(8).h(30).rounded(7).items_center().cursor_pointer().text_size(12).text_color(t.foreground).hover(st => st.bg(t.hover)).on_click(() => openHistory()).child('세션 기록'))
      .child(h_flex().id('sidebar-all-activity').px(14).mt(10).py(4).gap(8).items_center().min_w(0).overflow_hidden().text_color(t.muted).cursor_pointer()
        .hover((st) => st.bg(t.hover))
        .on_click((_e, cx) => {
          const first = chatAgents.find((a) => a.status === 'blocked');
          if (first) view.selectItem(describeAgent(first, paneMap), false, cx);
        })
        .child(div().flex_1().min_w(0).truncate().child('All activity'))
        .child(div().flex_shrink(0).px(6).py(1).rounded(99).bg(chatAgents.some((a) => a.status === 'blocked') ? alpha(t.blocked, 0.25) : t.surface).text_size(11).text_color(chatAgents.some((a) => a.status === 'blocked') ? t.blocked : t.foreground).child(String(chatAgents.filter((a) => a.status === 'blocked').length))))
      .when(blockedAgents.length > 0, (el) => el
        .child(sectionToggle('sec-needs-hdr', 'sec:needs-answer', 'NEEDS ANSWER', blockedAgents.length, true))
        .when(!needsHidden, (x) => x.children(blockedAgents.map((a) => {
          const info = describeAgent(a, paneMap);
          return h_flex().id(`need-ans-${a.address}`).h(38).mx(8).mb(2).px(8).gap(6).items_center().min_w(0).overflow_hidden().rounded(6).cursor_pointer()
            .bg(alpha(t.blocked, 0.12)).border(1).border_color(alpha(t.blocked, 0.5))
            .hover((st) => st.bg(alpha(t.blocked, 0.2)))
            .on_click((_e, cx) => view.selectItem(info, false, cx))
            .child(dot('blocked', t))
            .child(v_flex().flex_1().min_w(0)
              .child(div().text_size(11.5).font_semibold().text_color(t.foreground).truncate().child(info.name))
              .child(div().text_size(9.5).text_color(t.muted).truncate().child(`#${info.spaceName} · ${info.address}`)))
            .child(badge('ANSWER', t, false));
        }))))
      .child(renderPinnedSection({ view, t, col, machineGroups: allMachineGroups, activeTarget, doriSelected }) || div())
      .child(sectionToggle('sec-machines-hdr', 'sec:machines', 'Machines', machineGroups.length))
      .when(!machinesHidden, (x) => x.children(machineRows)))
    .child(h_flex().h(48).flex_shrink(0).px(12).gap(6).items_center().min_w(0).overflow_hidden().border_t(1).border_color(t.border)
      .child(dot(chatAgents.some((a) => a.status === 'blocked') ? 'blocked' : (chatAgents.some((a) => a.status === 'working') ? 'working' : 'done'), t))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(`${chatAgents.length} agents`))
      .when(chatAgents.some((a) => a.status === 'working'), (e) => e.child(
        div().flex_shrink(0).px(5).py(1).rounded(4).bg(alpha(t.working || t.accent, 0.16)).text_size(9.5).font_semibold().text_color(t.working || t.accent)
          .child(`${chatAgents.filter((a) => a.status === 'working').length} 작업중`)
      ))
      .when(chatAgents.some((a) => a.status === 'blocked'), (e) => e.child(
        div().flex_shrink(0).px(5).py(1).rounded(4).bg(alpha(t.blocked, 0.2)).text_size(9.5).font_semibold().text_color(t.blocked)
          .child(`${chatAgents.filter((a) => a.status === 'blocked').length} 대기`)
      )));
};
