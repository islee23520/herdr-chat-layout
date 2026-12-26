import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { run, setShared, settings, spaces } from 'herdr';
import { collectFlatSpaceEntries, reorderSpaceIds } from '../lib/agent-order.js';
import { TARGET_KEY, describeAgent } from '../lib/channels.js';
import { clearDrag, computeSpaceMoveTarget, dragDirection, finishDrag, hoverDrag, startDrag } from '../lib/drag-reorder.js';
import { alpha, semanticTokens, statusColor } from '../lib/format.js';
import { SIDEBAR_WIDTH_KEY } from '../lib/right-drawer.js';
import { setSpaceOrderAndSave } from '../lib/sidebar-archive.js';
import { COMPACT_SIDEBAR_PX, effectiveSidebarWidth, isCompactSidebar } from '../lib/sidebar-groups.js';
import { openLauncherOverlay } from './launcher.js';
import { botAvatar, dot, uiIcon } from './primitives.js';
import { saveSidebarState } from './sidebar-projects.js';

export { COMPACT_SIDEBAR_PX, isCompactSidebar };

const monogram = (name) => {
  const parts = String(name || '')
    .replace(/^[#@]+/, '')
    .split(/[\s\-_/]+/)
    .filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  const s = parts[0] || '?';
  return s.slice(0, 2).toUpperCase();
};

const railDot = (status, t) => {
  const el = div().size(6).rounded(99).flex_shrink(0).bg(statusColor(status, t));
  return (status === 'working' || status === 'blocked')
    ? el.loop('opacity', { from: 0.35, to: 1, period: 1000 })
    : el;
};

const iconTile = (id, label, active, status, t, onClick, tip = '') =>
  div().id(id).when(Boolean(tip), (e) => e.tooltip(tip)).relative().size(34).flex_shrink(0).rounded(8).cursor_pointer()
    .flex().items_center().justify_center()
    .bg(active ? t.selected : t.surface)
    .border(1).border_color(active ? t.accent : t.border)
    .hover((st) => st.bg(active ? t.selected : t.hover).border_color(t.accent))
    .when(typeof onClick === 'function', (e) => e.on_click(onClick))
    .child(div().pb(3).text_size(11).font_semibold().text_color(active ? t.foreground : t.muted).child(label))
    .when(Boolean(status), (e) => e.child(
      div().absolute().right(3).bottom(2).child(railDot(status, t))
    ));

export const renderSidebarRail = (ctx) => {
  const {
    view, t, channel, allMachineGroups = [], spaceList = spaces(), spaceOrder = [], blockedAgents = [],
    doriTarget = null, doriSelected = false, chatAgents = [], paneMap, activeTarget = null,
  } = ctx;
  const sem = semanticTokens(t);

  const tiles = [];
  const spIds = [];
  const { spaces: flatSpaces } = collectFlatSpaceEntries(allMachineGroups, spaceList, spaceOrder);
  for (const spEntry of flatSpaces) {
    const s = spEntry.space;
    const wsList = spEntry.workspaces?.length ? spEntry.workspaces : [{ key: s.id, isSingle: true, label: s.name, space: s, tabItems: spEntry.tabItems, subItems: spEntry.subItems, summary: spEntry.summary }];
    if (wsList.length === 1) spIds.push(s.id);
    for (const ws of wsList) tiles.push({ s, ws, multi: wsList.length >= 2 });
  }
  const spDrag = view.drag?.kind === 'space' ? view.drag : null;
  const aggStatus = chatAgents.some((a) => a.status === 'blocked')
    ? 'blocked'
    : (chatAgents.some((a) => a.status === 'working') ? 'working' : 'done');

  return v_flex().id('sidebar-root').size_full().bg(t.chrome).border_r(1).border_color(t.border)
    .overflow_hidden().items_center()
    .on_mouse_up('left', (_e, cx) => clearDrag(view, cx))
    .on_size_change((sz, cx) => {
      const rawW = Math.round(Number(sz?.width) || 0);
      if (rawW > 0 && Math.abs((view.rawSidebarWidth || 0) - rawW) >= 4) { view.rawSidebarWidth = rawW; setShared(SIDEBAR_WIDTH_KEY, rawW); }
      const w = effectiveSidebarWidth(sz?.width, settings()?.zoom);
      if (w > 0 && Math.abs((view.sidebarWidth || 0) - w) >= 2) {
        view.sidebarWidth = w;
        cx.notify();
      }
    })
    .child(h_flex().w_full().h(40).flex_shrink(0).items_center().justify_center().border_b(1).border_color(t.border)
      .child(h_flex().id('sidebar-expand-btn').tooltip('사이드바 펼치기').size(28).rounded(6).items_center().justify_center().cursor_pointer()
        .bg(t.surface).border(1).border_color(t.border).text_color(t.muted)
        .hover((st) => st.bg(t.hover).border_color(t.accent).text_color(t.foreground))
        .on_click(() => run('layout.resize', { id: 'sidebar', px: 232 }))
        .child(uiIcon('chevron-right', 13, t.muted))))
    .child(v_flex().id('sidebar-rail-scroll').track_scroll(view.sidebarScroll).flex_1().min_h(0).w_full()
      .overflow_y_scrollbar().items_center().gap(6).py(8)
      .child(h_flex().id('sidebar-rail-new').tooltip('새 에이전트 / 터미널 열기').size(34).flex_shrink(0).rounded(8).items_center().justify_center().cursor_pointer()
        .bg(t.surface).border(1).border_color(t.border).text_color(t.muted)
        .hover((st) => st.bg(t.hover).border_color(t.accent).text_color(t.foreground))
        .on_click(() => openLauncherOverlay(channel))
        .child(uiIcon('plus', 14, t.muted)))
      .when(Boolean(doriTarget), (e) => e.child(
        h_flex().id('rail-dori').tooltip(doriTarget.name || 'Dori').size(34).flex_shrink(0).rounded(8).cursor_pointer()
          .items_center().justify_center()
          .bg(doriSelected ? t.selected : alpha(t.accent, 0.12))
          .border(1).border_color(doriSelected ? t.accent : alpha(t.accent, 0.45))
          .hover((st) => st.border_color(t.accent))
          .on_click((_e, cx) => view.selectItem(doriTarget, false, cx))
          .child(botAvatar(doriTarget.avatarRel, 26, '', t))
      ))
      .when(blockedAgents.length > 0, (e) => e.child(
        h_flex().id('rail-blocked').tooltip(`응답 대기 중인 세션 ${blockedAgents.length}개`).size(34).flex_shrink(0).rounded(8).gap(2).cursor_pointer()
          .items_center().justify_center()
          .bg(alpha(sem.blocked, 0.2)).border(1).border_color(sem.blocked)
          .on_click((_e, cx) => {
            const first = blockedAgents[0];
            if (first) view.selectItem(describeAgent(first, paneMap), false, cx);
          })
          .child(uiIcon('alert', 11, sem.blocked))
          .child(div().text_size(10).font_semibold().text_color(sem.blocked).child(String(blockedAgents.length)))
      ))
      .children(tiles.map(({ s, ws, multi }) => {
        const active = multi
          ? Boolean(s.active && !doriSelected && activeTarget && (ws.tabItems.some((it) => it.address === activeTarget.address) || ws.subItems.some((it) => it.address === activeTarget.address)))
          : Boolean(s.active && !doriSelected);
        if (multi) {
          return iconTile(`rail-ws-${ws.key}`, monogram(ws.label), active, ws.summary?.aggStatus || s.status || 'idle', t, (_e, cx) => {
            if (ws.summary?.primaryItem) { view.selectItem(ws.summary.primaryItem, false, cx); return; }
            setShared(TARGET_KEY, null);
            run('space.select', { id: s.id });
            run('chat-layout.refresh');
          }, ws.label);
        }
        const dir = spDrag ? dragDirection(spIds, spDrag.fromId, s.id) : null;
        const isDragged = Boolean(spDrag && spDrag.fromId === s.id && spDrag.overId && spDrag.overId !== s.id);
        const showLine = Boolean(spDrag && spDrag.overId === s.id && spDrag.fromId !== s.id && dir);
        return iconTile(`rail-sp-${s.id}`, monogram(s.name), active, ws.summary?.aggStatus || s.status || 'idle', t, null, s.name)
          .when(isDragged, (e) => e.opacity(0.5))
          .when(showLine, (e) => e.child(div().absolute().left(2).right(2).h(2).rounded(2).bg(t.accent).when(dir === 'before', (b) => b.top(0)).when(dir === 'after', (b) => b.bottom(0))))
          .on_mouse_down('left', (_e, cx) => { cx.stop_propagation(); startDrag(view, 'space', s.id); })
          .on_mouse_move((_e, cx) => hoverDrag(view, 'space', s.id, cx))
          .on_mouse_up('left', (_e, cx) => {
            cx.stop_propagation();
            const res = finishDrag(view, 'space', s.id, cx);
            if (res?.moved) {
              const nextOrder = reorderSpaceIds(spIds, res.fromId, s.id);
              if (nextOrder) saveSidebarState(cx, (d) => setSpaceOrderAndSave(nextOrder, d));
              const mv = computeSpaceMoveTarget(spaces(), res.fromId, s.id);
              if (mv) run('space.move', mv);
              return;
            }
            if (ws.summary?.primaryItem) { view.selectItem(ws.summary.primaryItem, false, cx); return; }
            setShared(TARGET_KEY, null);
            run('space.select', { id: s.id });
            run('chat-layout.refresh');
          });
      })))
    .child(h_flex().w_full().h(32).flex_shrink(0).gap(5).items_center().justify_center().border_t(1).border_color(t.border)
      .child(dot(aggStatus, t))
      .child(div().text_size(10.5).font_medium().text_color(t.muted).child(String(chatAgents.length))));
};
