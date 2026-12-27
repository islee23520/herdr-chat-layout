import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { layout, run, setShared, shared, spaces } from 'herdr';
import { TARGET_KEY } from '../lib/channels.js';
import { dragDirection, finishDrag, hoverDrag, startDrag, computeSpaceMoveTarget } from '../lib/drag-reorder.js';
import { emitFeedPulse } from '../lib/feed-sync.js';
import { alpha, semanticTokens } from '../lib/format.js';
import { reorderSpaceIds } from '../lib/agent-order.js';
import { selectProjectRoom } from '../lib/room-actions.js';
import { setSpaceOrderAndSave } from '../lib/sidebar-archive.js';
import { isCollapsed, toggleCollapsed } from '../lib/sidebar-groups.js';
import { spaceMarkColor, spaceMarkGlyph } from '../lib/sidebar-herdr-model.js';
import { formatSpaceRoleMeta, formatSpaceRoleTooltip } from '../lib/space-role.js';
import { switchWorkspaceLayout } from '../lib/workspace-layout.js';
import { describeUnassignedTerminal } from '../lib/unassigned-hc.js';
import { openLauncherOverlay } from './launcher.js';
import { dot, uiIcon, uiSpinner } from './primitives.js';
import { saveSidebarState } from './sidebar-projects.js';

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
  view, t, col, model, activeTarget, doriSelected, spaceColors,
}) => {
  const sem = semanticTokens(t);
  const compactSb = (view.sidebarWidth || 240) < 235;
  const spDrag = view.drag?.kind === 'space' ? view.drag : null;
  const allSpIds = model.groups.flatMap((g) => g.spaces.map((s) => s.id));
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
      const isSelected = Boolean(!doriSelected && (
        (activeTarget?.spaceId && activeTarget.spaceId === sp.id)
        || (activeTarget?.isRoom && String(activeTarget.address || '').startsWith(`room://${sp.id}`))
        || (!activeTarget && sp.active)
      ));
      const fill = spaceMarkColor(sp.id, sp.name, spaceColors);
      const glyph = spaceMarkGlyph(sp.name);
      const dir = spDrag ? dragDirection(allSpIds, spDrag.fromId, sp.id) : null;
      const isDragged = Boolean(spDrag && spDrag.fromId === sp.id && spDrag.overId && spDrag.overId !== sp.id);
      const showLine = Boolean(spDrag && spDrag.overId === sp.id && spDrag.fromId !== sp.id && dir);
      const roleKind = sp.role?.roleKind || 'empty';
      const isShellOnly = !sp.isUnassigned && (roleKind === 'child-shell' || roleKind === 'shell');
      const roleMeta = !sp.isUnassigned ? formatSpaceRoleMeta(sp.role, { compact: compactSb }) : null;
      const showRolePill = Boolean(roleMeta && (isShellOnly || roleMeta.tone === 'working' || roleMeta.tone === 'blocked' || sp.agentCount >= 1));
      const pillTone = roleMeta?.tone === 'blocked' ? sem.blocked
        : (roleMeta?.tone === 'working' ? sem.working
          : (roleMeta?.tone === 'subshell' ? t.muted : t.dim));
      const pillBg = roleMeta?.tone === 'blocked' ? alpha(sem.blocked, 0.16)
        : (roleMeta?.tone === 'working' ? alpha(sem.working, 0.14)
          : (roleMeta?.tone === 'subshell' ? t.surface : alpha(t.border, 0.35)));
      const pillBorder = roleMeta?.tone === 'blocked' ? alpha(sem.blocked, 0.45)
        : (roleMeta?.tone === 'working' ? alpha(sem.working, 0.38)
          : alpha(t.border, roleMeta?.tone === 'subshell' ? 0.85 : 0.6));

      rows.push(
        h_flex().id(`hsp-row-${sp.id}`).tooltip(sp.isUnassigned ? '미배정 HC 세션 · 클릭해 열기' : formatSpaceRoleTooltip(sp)).relative().h(sp.isWorktree ? 26 : 29).mx(6).px(7).gap(7).items_center().min_w(0).rounded(7).cursor_pointer()
          .bg(isSelected ? t.selected : '#00000000')
          .hover((s) => s.bg(isSelected ? t.selected : t.hover))
          .when(isDragged, (e) => e.opacity(0.45))
          .when(showLine, (e) => e.child(div().absolute().left(0).right(0).h(2).bg(t.accent).when(dir === 'before', (b) => b.top(0)).when(dir === 'after', (b) => b.bottom(0))))
          .on_mouse_down('right', (_e, cx) => { cx.stop_propagation(); view.openMenu('space', { id: sp.id }, cx); })
          .on_mouse_down('left', (_e, cx) => { cx.stop_propagation(); startDrag(view, 'space', sp.id); })
          .on_mouse_move((_ev, cx) => hoverDrag(view, 'space', sp.id, cx))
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
          .when(!sp.isUnassigned && isShellOnly, (e) => e.child(
            h_flex().size(18).flex_shrink(0).rounded(5).bg(t.surface).border(1).border_color(alpha(t.border, 0.75)).items_center().justify_center()
              .child(uiIcon('terminal', 10, roleKind === 'child-shell' ? t.muted : t.dim))
          ))
          .when(!sp.isUnassigned && !isShellOnly && sp.isWorktree, (e) => e.pl(24).child(uiIcon('git-branch', 11.5, t.dim)))
          .when(!sp.isUnassigned && !isShellOnly && !sp.isWorktree, (e) => e.child(
            h_flex().size(18).flex_shrink(0).rounded(5).bg(fill).items_center().justify_center()
              .text_size(10).font_bold().text_color('#ffffff').child(glyph)
          ))
          .child(div().flex_1().min_w(0).truncate().text_size(12).font_medium().text_color(isSelected ? t.foreground : ((sp.isWorktree || isShellOnly) ? t.muted : t.foreground)).child(sp.name))
          .when(sp.isUnassigned, (e) => e.child(
            div().px(4).py(1).rounded(4).flex_shrink(0).bg(t.raised).border(1).border_color(alpha(t.border, 0.7)).text_size(9).font_semibold().text_color(t.dim).child('HC')
          ))
          .when(Boolean(sp.gitTail) && !compactSb && !isShellOnly, (e) => e.child(
            div().max_w(64).truncate().text_size(10).text_color(t.dim).child(sp.gitTail)
          ))
          .when(Boolean(roleMeta?.parentHint) && !compactSb, (e) => e.child(
            div().max_w(64).truncate().text_size(9).text_color(t.dim).child(roleMeta.parentHint)
          ))
          .when(showRolePill, (e) => e.child(
            h_flex().id(`hsp-role-${sp.id}`).h(17).px(5).gap(3).rounded(4).flex_shrink(0).items_center()
              .bg(pillBg).border(1).border_color(pillBorder)
              .when(roleMeta.tone === 'working', (x) => x.child(uiSpinner(8.5, sem.working)))
              .when(roleMeta.tone === 'blocked', (x) => x.child(dot('blocked', t)))
              .child(div().text_size(9).font_semibold().text_color(pillTone).child(roleMeta.label))
          ))
      );
    }
  }

  return v_flex().w_full().min_w(0).gap(1).children(rows);
};
