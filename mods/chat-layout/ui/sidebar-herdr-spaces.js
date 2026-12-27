import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { layout, run, setShared, shared, spaces } from 'herdr';
import { TARGET_KEY } from '../lib/channels.js';
import { clearDrag, computeSpaceMoveTarget, dragDirection, finishDrag, hoverDrag, startDrag } from '../lib/drag-reorder.js';
import { emitFeedPulse } from '../lib/feed-sync.js';
import { alpha } from '../lib/format.js';
import { reorderSpaceIds } from '../lib/agent-order.js';
import { makeRoomAddress } from '../lib/project-room.js';
import { selectProjectRoom } from '../lib/room-actions.js';
import { getGlobalViewMode } from '../lib/settings-store.js';
import { setSpaceOrderAndSave } from '../lib/sidebar-archive.js';
import { isCollapsed, toggleCollapsed } from '../lib/sidebar-groups.js';
import { spaceMarkColor, spaceMarkGlyph } from '../lib/sidebar-herdr-model.js';
import { PRIMARY_FEED_ID, SPLIT_ACTIVE_PANE_KEY, hasFeedSplits, setPaneTarget, startSplitDrag } from '../lib/split-layout.js';
import { switchWorkspaceLayout } from '../lib/workspace-layout.js';
import { describeUnassignedTerminal } from '../lib/unassigned-hc.js';
import { openLauncherOverlay } from './launcher.js';
import { splitPaneNumberBadge } from './feed-split-overlay.js';
import { dot, uiIcon } from './primitives.js';
import { saveSidebarState } from './sidebar-projects.js';

const spaceSplitPayload = (sp) => ({
  kind: 'space',
  address: sp.primaryAgent?.address || makeRoomAddress(sp.id, sp.cwd || ''),
  spaceId: sp.id,
  label: sp.name,
  mode: getGlobalViewMode() === 'terminal' ? 'terminal' : 'chat',
});

const openHerdrSpace = (view, sp, cx) => {
  if (sp.isUnassigned && sp.unassignedTerminal) {
    const target = describeUnassignedTerminal(sp.unassignedTerminal);
    view.selectItem(target, false, cx);
    emitFeedPulse(target.address, { focus: true });
    return;
  }
  if (sp.primaryAgent?.address && sp.agentCount === 1) {
    view.selectItem({
      address: sp.primaryAgent.address,
      machine: sp.machine,
      cwd: sp.cwd,
      spaceId: sp.id,
      tabId: sp.primaryAgent.tab,
      paneId: sp.primaryAgent.pane,
      name: sp.name,
      spaceName: sp.name,
      isAgent: true,
    }, false, cx);
    emitFeedPulse(sp.primaryAgent.address, { focus: true });
    return;
  }
  if (hasFeedSplits(layout()) && sp.id) {
    const activePane = shared(SPLIT_ACTIVE_PANE_KEY) || PRIMARY_FEED_ID;
    const roomAddr = sp.primaryAgent?.address || makeRoomAddress(sp.id, sp.cwd || '');
    setPaneTarget(activePane, roomAddr, { shared, setShared });
    setShared(TARGET_KEY, roomAddr);
    emitFeedPulse(roomAddr, { focus: true });
    cx.notify();
    return;
  }
  if (sp.space) {
    selectProjectRoom(view, sp.space, cx, {
      setShared, shared, layout, run, TARGET_KEY, emitFeedPulse, switchWorkspaceLayout,
      workspaceCwd: sp.cwd || '',
    });
    return;
  }
  run('space.select', { id: sp.id });
};

export const renderHerdrSpacesSection = ({
  view, t, col, model, activeTarget, doriSelected, spaceColors, splitBadges = null,
}) => {
  const spDrag = view.drag?.kind === 'space' ? view.drag : null;
  const allSpIds = model.groups.flatMap((g) => g.spaces.map((s) => s.id));
  const isSplit = Boolean((splitBadges?.splitCount || 1) > 1);
  const activePaneNum = splitBadges?.byPaneId?.get?.(splitBadges.activePaneId)?.index || 1;
  const rows = [];

  for (const grp of model.groups) {
    const mKey = `herdr-m:${grp.id}`;
    const folded = isCollapsed(col, mKey, false);
    if (model.multiMachine) {
      rows.push(
        h_flex().id(`hsp-m-${grp.id}`).h(24).mx(6).mt(4).px(6).gap(6).items_center().min_w(0).rounded(6).cursor_pointer()
          .text_size(10.5).text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { toggleCollapsed(col, mKey, false); cx.notify(); })
          .child(uiIcon(grp.name ? 'globe' : 'terminal', 11, t.dim))
          .child(div().flex_1().min_w(0).truncate().child(grp.label))
          .child(h_flex().id(`hsp-m-add-${grp.id}`).tooltip(`${grp.label}에 새 세션 열기`).size(18).rounded(4).items_center().justify_center()
            .hover((s) => s.bg(t.selected).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); openLauncherOverlay({ machine: grp.name, spaceId: '' }); })
            .child(uiIcon('plus', 10.5, t.dim)))
          .child(div().size(6).rounded(99).flex_shrink(0).bg(grp.ready ? '#3fae6a' : t.dim))
          .child(uiIcon(folded ? 'chevron-right' : 'chevron-down', 10, t.dim))
      );
    }
    if (folded) continue;

    if (grp.spaces.length === 0) {
      rows.push(
        h_flex().id(`hsp-empty-${grp.id}`).h(26).mx(8).px(8).gap(6).items_center().rounded(7).cursor_pointer()
          .text_size(11).text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => openLauncherOverlay({ machine: grp.name, spaceId: '' }))
          .child(uiIcon('plus', 11, t.dim))
          .child('New space')
      );
      continue;
    }

    for (const sp of grp.spaces) {
      const paneBadges = isSplit ? (splitBadges?.bySpaceId?.get?.(sp.id) || []) : [];
      const isSelected = Boolean(!doriSelected && (
        paneBadges.some((b) => b.active)
        || (!isSplit && ((activeTarget?.spaceId && activeTarget.spaceId === sp.id)
          || (activeTarget?.isRoom && String(activeTarget.address || '').startsWith(`room://${sp.id}`))
          || (!activeTarget && sp.active)))
      ));
      const fill = spaceMarkColor(sp.id, sp.name, spaceColors);
      const glyph = spaceMarkGlyph(sp.name);
      const dir = spDrag ? dragDirection(allSpIds, spDrag.fromId, sp.id) : null;
      const isDragged = Boolean(spDrag && spDrag.fromId === sp.id && spDrag.overId && spDrag.overId !== sp.id);
      const showLine = Boolean(spDrag && spDrag.overId === sp.id && spDrag.fromId !== sp.id && dir);

      rows.push(
        h_flex().id(`hsp-row-${sp.id}`).tooltip(isSplit ? `클릭 시 포커스 페인 #${activePaneNum}에 열기 · 메인 화면으로 드래그해 새 분할 배치` : '클릭해 열기 · 메인 화면으로 드래그해 분할 배치').relative().h(sp.isWorktree ? 26 : 29).mx(6).px(7).gap(8).items_center().min_w(0).rounded(7).cursor_pointer()
          .bg(isSelected ? t.selected : '#00000000')
          .hover((s) => s.bg(isSelected ? t.selected : t.hover))
          .when(isDragged, (e) => e.opacity(0.45))
          .when(showLine, (e) => e.child(div().absolute().left(0).right(0).h(2).bg(t.accent).when(dir === 'before', (b) => b.top(0)).when(dir === 'after', (b) => b.bottom(0))))
          .on_mouse_down('right', (_e, cx) => { cx.stop_propagation(); view.openMenu('space', { id: sp.id }, cx); })
          .on_mouse_down('left', (_e, cx) => { cx.stop_propagation(); startDrag(view, 'space', sp.id, spaceSplitPayload(sp)); })
          .on_mouse_move((ev, cx) => {
            const sbRight = Number(view.rawSidebarWidth || view.sidebarWidth || 220) - 6;
            if (view.drag?.kind === 'space' && view.drag?.meta && Number(ev?.position?.x) > sbRight) {
              const payload = view.drag.meta;
              clearDrag(view, cx);
              startSplitDrag(payload, { setShared });
              cx.notify();
              return;
            }
            hoverDrag(view, 'space', sp.id, cx);
          })
          .on_mouse_up('left', (_e, cx) => {
            cx.stop_propagation();
            const res = finishDrag(view, 'space', sp.id, cx);
            if (res?.moved) {
              const nextOrder = reorderSpaceIds(allSpIds, res.fromId, sp.id);
              if (nextOrder) saveSidebarState(cx, (d) => setSpaceOrderAndSave(nextOrder, d));
              const mv = computeSpaceMoveTarget(spaces(), res.fromId, sp.id);
              if (mv) run('space.move', mv);
              return;
            }
            openHerdrSpace(view, sp, cx);
          })
          .when(sp.isUnassigned, (e) => e.child(
            h_flex().size(18).flex_shrink(0).rounded(5).bg(t.raised).border(1).border_color(alpha(t.border, 0.85)).items_center().justify_center()
              .child(uiIcon(sp.isUnassignedAgent ? 'bot' : 'terminal', 10.5, sp.isUnassignedAgent ? t.accent : t.muted))
          ))
          .when(!sp.isUnassigned && sp.isWorktree, (e) => e.pl(24).child(uiIcon('git-branch', 11.5, t.dim)))
          .when(!sp.isUnassigned && !sp.isWorktree, (e) => e.child(
            h_flex().size(18).flex_shrink(0).rounded(5).bg(fill).items_center().justify_center()
              .text_size(10).font_bold().text_color('#ffffff').child(glyph)
          ))
          .child(div().flex_1().min_w(0).truncate().text_size(12).font_medium().text_color(isSelected ? t.foreground : (sp.isWorktree ? t.muted : t.foreground)).child(sp.name))
          .when(sp.isUnassigned, (e) => e.child(
            div().px(4).py(1).rounded(4).flex_shrink(0).bg(t.raised).border(1).border_color(alpha(t.border, 0.7)).text_size(9).font_semibold().text_color(t.dim).child('HC')
          ))
          .when(Boolean(sp.gitTail), (e) => e.child(
            div().max_w(82).truncate().text_size(10.5).text_color(t.dim).child(sp.gitTail)
          ))
          .when(sp.agentCount > 1, (e) => e.child(
            div().px(4).py(1).rounded(4).flex_shrink(0).bg(alpha(t.accent, 0.14)).text_size(9.5).font_semibold().text_color(t.muted).child(String(sp.agentCount))
          ))
          .when(paneBadges.length > 0, (e) => e.child(
            h_flex().gap(2).flex_shrink(0).items_center().children(paneBadges.map((b) => splitPaneNumberBadge(b.index, b.active, t, true)))
          ))
          .when(sp.status === 'blocked', (e) => e.child(dot('blocked', t)))
      );
    }
  }

  return v_flex().w_full().min_w(0).gap(1).children(rows);
};
