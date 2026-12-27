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
import { spaceMarkColor } from '../lib/sidebar-herdr-model.js';
import { formatSpaceRoleMeta, formatSpaceRoleTooltip } from '../lib/space-role.js';
import { switchWorkspaceLayout } from '../lib/workspace-layout.js';
import { describeUnassignedTerminal } from '../lib/unassigned-hc.js';
import { openLauncherOverlay } from './launcher.js';
import { dot, statusDot, uiIcon, uiSpinner } from './primitives.js';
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
  const sbW = view.sidebarWidth || 240;
  const compactSb = sbW < 235;
  const veryCompactSb = sbW < 205;
  const spDrag = view.drag?.kind === 'space' ? view.drag : null;
  const allSpIds = model.groups.flatMap((g) => g.spaces.map((s) => s.id));
  const rows = [];

  for (const grp of model.groups) {
    const mKey = `herdr-m:${grp.id}`;
    const folded = isCollapsed(col, mKey, false);
    if (model.multiMachine) {
      rows.push(
        h_flex().id(`hsp-m-${grp.id}`).h(24).mx(6).mt(4).px(6).gap(6).items_center().min_w(0).rounded(6).cursor_pointer()
          .text_size(10.5).text_color(t.dim).hover((s) => s.bg(alpha(t.foreground, 0.05)).text_color(t.foreground))
          .on_click((_e, cx) => { toggleCollapsed(col, mKey, false); cx.notify(); })
          .child(uiIcon(grp.name ? 'globe' : 'terminal', 11, t.dim))
          .child(div().flex_1().min_w(0).truncate().child(grp.label))
          .child(h_flex().id(`hsp-m-add-${grp.id}`).tooltip(`${grp.label}에 새 세션 열기`).size(18).rounded(4).items_center().justify_center()
            .hover((s) => s.bg(alpha(t.foreground, 0.09)).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); openLauncherOverlay({ machine: grp.name, spaceId: '' }); })
            .child(uiIcon('plus', 10.5, t.dim)))
          .child(statusDot(grp.ready ? sem.done : t.dim, 6))
          .child(uiIcon(folded ? 'chevron-right' : 'chevron-down', 10, t.dim))
      );
    }
    if (folded) continue;

    if (grp.spaces.length === 0) {
      rows.push(
        h_flex().id(`hsp-empty-${grp.id}`).h(26).mx(8).px(8).gap(6).items_center().rounded(7).cursor_pointer()
          .text_size(11).text_color(t.dim).hover((s) => s.bg(alpha(t.foreground, 0.05)).text_color(t.foreground))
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
      const customColor = spaceColors?.[sp.id] ? spaceMarkColor(sp.id, sp.name, spaceColors) : null;
      const dir = spDrag ? dragDirection(allSpIds, spDrag.fromId, sp.id) : null;
      const isDragged = Boolean(spDrag && spDrag.fromId === sp.id && spDrag.overId && spDrag.overId !== sp.id);
      const showLine = Boolean(spDrag && spDrag.overId === sp.id && spDrag.fromId !== sp.id && dir);
      const roleKind = sp.role?.roleKind || 'empty';
      const isShellOnly = !sp.isUnassigned && (roleKind === 'child-shell' || roleKind === 'shell');
      const roleMeta = !sp.isUnassigned ? formatSpaceRoleMeta(sp.role, { compact: compactSb, veryCompact: veryCompactSb }) : null;
      const showRole = Boolean(roleMeta && (isShellOnly || roleMeta.tone === 'working' || roleMeta.tone === 'blocked' || sp.agentCount >= 1));
      const roleColor = roleMeta?.tone === 'blocked' ? sem.blocked
        : (roleMeta?.tone === 'working' ? sem.working : t.dim);

      rows.push(
        h_flex().id(`hsp-row-${sp.id}`).tooltip(sp.isUnassigned ? '미배정 HC 세션 · 클릭해 열기' : formatSpaceRoleTooltip(sp)).relative().h(sp.isWorktree ? 26 : 29).mx(6).px(8).gap(7).items_center().min_w(0).overflow_hidden().rounded(7).cursor_pointer()
          .bg(isSelected ? alpha(t.foreground, 0.09) : '#00000000')
          .hover((s) => s.bg(isSelected ? alpha(t.foreground, 0.09) : alpha(t.foreground, 0.05)))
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
            uiIcon(sp.isUnassignedAgent ? 'bot' : 'terminal', 11.5, sp.isUnassignedAgent ? t.accent : t.muted)
          ))
          .when(!sp.isUnassigned && isShellOnly, (e) => e.child(
            uiIcon('terminal', 11.5, roleKind === 'child-shell' ? t.muted : t.dim)
          ))
          .when(!sp.isUnassigned && !isShellOnly && sp.isWorktree, (e) => e.pl(22).child(uiIcon('git-branch', 11.5, t.dim)))
          .when(!sp.isUnassigned && !isShellOnly && !sp.isWorktree, (e) => e.child(
            div().w(14).flex_shrink(0).text_size(12.5).font_semibold().text_color(customColor || (isSelected ? t.foreground : t.dim)).child('#')
          ))
          .child(div().flex_1().min_w(0).truncate().text_size(12).when(isSelected, (e) => e.font_semibold()).when(!isSelected, (e) => e.font_medium()).text_color(isSelected ? t.foreground : ((sp.isWorktree || isShellOnly) ? t.muted : t.foreground)).child(sp.name))
          .when(sp.isUnassigned, (e) => e.child(
            div().flex_shrink(0).text_size(9.5).font_medium().text_color(t.dim).child('HC')
          ))
          .when(Boolean(sp.gitTail) && !compactSb && !isShellOnly, (e) => e.child(
            div().max_w(64).truncate().text_size(10).text_color(t.dim).child(sp.gitTail)
          ))
          .when(Boolean(roleMeta?.parentHint) && !compactSb, (e) => e.child(
            div().max_w(64).truncate().text_size(9.5).text_color(t.dim).child(roleMeta.parentHint)
          ))
          .when(showRole, (e) => e.child(
            h_flex().id(`hsp-role-${sp.id}`).gap(4).flex_shrink(0).items_center()
              .when(roleMeta.tone === 'working', (x) => x.child(uiSpinner(9, sem.working)))
              .when(roleMeta.tone === 'blocked', (x) => x.child(dot('blocked', t, 6)))
              .when(roleMeta.tone === 'done', (x) => x.child(statusDot(sem.done, 6)))
              .child(div().text_size(10).font_medium().text_color(roleColor).child(roleMeta.label))
          ))
      );
    }
  }

  return v_flex().w_full().min_w(0).gap(1).children(rows);
};
