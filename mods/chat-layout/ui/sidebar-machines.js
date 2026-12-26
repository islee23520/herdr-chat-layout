import { div } from 'gpui-kit';
import { h_flex } from 'gpui-base';
import { layout, openOverlay, run, setShared, shared, spaces } from 'herdr';
import { TARGET_KEY } from '../lib/channels.js';
import { computeSpaceMoveTarget, dragDirection, finishDrag, hoverDrag, startDrag } from '../lib/drag-reorder.js';
import { emitFeedPulse } from '../lib/feed-sync.js';
import { alpha, bareAddr, semanticTokens } from '../lib/format.js';
import { PERSONAS_KEY, resolveProjectPersonas } from '../lib/personas.js';
import { isPinned, makeItemPin, makeSpacePin, pinKeyForItem, pinKeyForSpace } from '../lib/pins.js';
import { makeRoomAddress } from '../lib/project-room.js';
import { selectProjectRoom } from '../lib/room-actions.js';
import { SESSION_DUTIES_KEY } from '../lib/session-duty.js';
import { formatSessionDisplayLabel } from '../lib/session-title.js';
import { archiveKeyForItem, archiveKeyForSpace, archiveKeyForWorkspace } from '../lib/sidebar-archive.js';
import { isCollapsed, toggleCollapsed } from '../lib/sidebar-groups.js';
import { switchWorkspaceLayout } from '../lib/workspace-layout.js';
import { openLauncherOverlay, quickLaunchDefault } from './launcher.js';
import { personaAccentColor } from './persona-avatar.js';
import { badge, dot, miniStatusTag, uiIcon } from './primitives.js';
import { closeBtn, pinBtn, renderPersonaSidebarRow, renderSubRow } from './sidebar-pins.js';
import { archiveBtn } from './sidebar-projects.js';

const statusCountTag = (label, color) =>
  h_flex().h(16).px(3).flex_shrink(0).items_center().justify_center()
    .text_size(9.5).font_medium().text_color(color).child(label);

export const buildMachineRows = ({
  view, t, col, machineGroups, hasDef, pins, activeTarget, doriSelected, archivedSet = new Set(),
}) => {
  const sem = semanticTokens(t);
  const personaStore = shared(PERSONAS_KEY), dutyMap = shared(SESSION_DUTIES_KEY);
  const rows = [];
  const stop = (_e, cx) => cx.stop_propagation();
  // Blocked rows stay visible even when archived.
  const isHiddenRow = (blocked, ...keys) => !blocked && keys.some((k) => archivedSet.has(k));
  const entryFor = (kind, key, id, label, cwd) => ({ key, kind, id, label, folder: cwd || '' });

  const chevron = (id, key, defaultCollapsed = false) => {
    const hidden = isCollapsed(col, key, defaultCollapsed);
    return h_flex().id(id).size(18).flex_shrink(0).rounded(4).items_center().justify_center().cursor_pointer()
      .hover((st) => st.bg(t.hover))
      .on_mouse_down('left', stop).on_mouse_up('left', stop)
      .on_click((_e, cx) => { cx.stop_propagation(); toggleCollapsed(col, key, defaultCollapsed); cx.notify(); })
      .child(uiIcon(hidden ? 'chevron-right' : 'chevron-down', 10, t.muted));
  };

  const subTogglePill = (id, key, count) => {
    const hidden = isCollapsed(col, key);
    return h_flex().id(id).h(18).px(4).gap(2).flex_shrink(0).items_center().rounded(4).cursor_pointer()
      .bg(hidden ? t.raised : '#00000000')
      .text_size(9.5).font_medium().text_color(hidden ? t.foreground : t.muted)
      .hover((st) => st.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); toggleCollapsed(col, key); cx.notify(); })
      .child(uiIcon(hidden ? 'chevron-right' : 'chevron-down', 9, t.muted))
      .child(String(count));
  };

  for (const mg of machineGroups) {
    const launchCtx = { machine: mg.name, spaceId: '' };
    const mKey = `m:${mg.id}`;
    const isEmpty = mg.spaces.length === 0 && mg.orphanAgents.length === 0;
    const mHidden = isCollapsed(col, mKey, isEmpty);
    const mStatus = mg.blockedCount > 0 ? 'blocked' : (mg.ready ? (mg.sessionCount > 0 ? 'done' : 'idle') : 'blocked');
    rows.push(
      h_flex().id(`m-hdr-${mg.id}`).h(26).mx(6).mt(6).px(5).gap(4).items_center().min_w(0).overflow_hidden().rounded(6).cursor_pointer()
        .hover((st) => st.bg(t.hover))
        .on_click((_e, cx) => { toggleCollapsed(col, mKey, isEmpty); cx.notify(); })
        .child(chevron(`m-tog-${mg.id}`, mKey, isEmpty))
        .child(dot(mStatus, t))
        .child(div().flex_1().min_w(0).truncate().text_size(11).font_semibold().text_color(t.muted).child(mg.label))
        .child(div().flex_shrink(0).text_size(10).text_color(t.dim).child(String(mg.sessionCount)))
        .when(hasDef && mg.ready, (e) => e.child(
          h_flex().id(`m-quick-${mg.id}`).tooltip('이 머신에서 기본 에이전트 실행').size(20).flex_shrink(0).rounded(4).items_center().justify_center().cursor_pointer()
            .hover((st) => st.bg(t.hover))
            .on_click((_e, cx) => { cx.stop_propagation(); quickLaunchDefault(launchCtx); })
            .child(uiIcon('sparkles', 11, t.muted))
        ))
        .when(mg.ready || mg.status !== 'unavailable', (e) => e.child(
          h_flex().id(`m-add-${mg.id}`).tooltip('이 머신에 새 세션 열기').size(20).flex_shrink(0).rounded(4).items_center().justify_center().cursor_pointer()
            .hover((st) => st.bg(t.hover))
            .on_click((_e, cx) => { cx.stop_propagation(); openLauncherOverlay(launchCtx); })
            .child(uiIcon('plus', 11, t.muted))
        ))
    );
    if (mHidden) continue;

    if (isEmpty) {
      rows.push(
        h_flex().id(`m-empty-${mg.id}`).h(26).ml(12).mr(6).px(6).items_center().min_w(0).overflow_hidden().rounded(6).cursor_pointer()
          .text_size(10.5).text_color(t.dim).hover((st) => st.bg(t.hover).text_color(t.muted))
          .on_click(() => openLauncherOverlay(launchCtx))
          .child(div().flex_1().min_w(0).truncate().child('에이전트 없음 · 클릭하여 열기'))
      );
      continue;
    }

    const spIds = mg.spaces.map((x) => x.space.id);
    const spDrag = view.drag?.kind === 'space' ? view.drag : null;
    for (const { space: s, tabItems = [], subItems = [], summary, workspaces } of mg.spaces) {
      if (workspaces && workspaces.length >= 2) {
        for (const ws of workspaces) {
          const wsKey = archiveKeyForWorkspace(ws);
          if (isHiddenRow(ws.summary?.blockedCount, wsKey, archiveKeyForSpace(s))) continue;
          const wsSessions = [...(ws.tabItems || []), ...(ws.subItems || [])];
          const wsPMap = resolveProjectPersonas(wsSessions, personaStore, dutyMap);
          const wsRoomAddr = makeRoomAddress(s.id, ws.cwd);
          const wsRoomOn = Boolean(!doriSelected && activeTarget?.isRoom && activeTarget.address === wsRoomAddr);
          const wsChildOn = Boolean(s.active && !doriSelected && activeTarget && !activeTarget.isRoom && wsSessions.some((it) => it.address === activeTarget.address));
          const isWsActive = wsRoomOn || wsChildOn;
          const wsPinItem = ws.summary?.primaryItem;
          const wsPin = wsPinItem ? { ...makeItemPin(wsPinItem), label: ws.label } : null;
          const wsBlocked = ws.summary?.blockedCount || 0;
          const wsWorking = ws.summary?.workingCount || 0;
          const wsMemKey = `ws-mem:${ws.key}`;
          const wsHidden = isCollapsed(col, wsMemKey, !s.active);
          rows.push(
            h_flex().id(`ws-${ws.key}`).h(28).ml(8).mr(6).px(6).gap(4).items_center().min_w(0).overflow_hidden().rounded(6).cursor_pointer()
              .bg(isWsActive ? t.selected : '#00000000')
              .hover((st) => st.bg(isWsActive ? t.selected : t.hover))
              .on_click((_e, cx) => {
                if (ws.tabItems?.length === 1) { view.selectItem(ws.tabItems[0], false, cx); return; }
                selectProjectRoom(view, s, cx, { setShared, shared, layout, run, TARGET_KEY, emitFeedPulse, switchWorkspaceLayout, workspaceCwd: ws.cwd });
              })
              .when(wsSessions.length > 0, (e) => e.child(chevron(`ws-mem-tog-${ws.key}`, wsMemKey, !s.active)))
              .child(dot(ws.summary?.aggStatus || s.status || 'idle', t))
              .child(div().text_color(isWsActive ? t.accent : t.dim).text_size(12).child('#'))
              .child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(isWsActive ? t.foreground : t.muted).child(ws.label))
              .when(wsBlocked > 0, (e) => e.child(statusCountTag(wsBlocked > 1 ? `대기 ${wsBlocked}` : '대기', sem.blocked)))
              .when(wsWorking > 1 && (view?.sidebarWidth || 216) >= 250, (e) => e.child(statusCountTag(`응답 중 ${wsWorking}`, sem.working)))
              .when(Boolean(wsPin && ((view?.sidebarWidth || 216) >= 250 || isPinned(pins, wsPin.key))), (e) => e.child(pinBtn(`pin-ws-${ws.key}`, wsPin, isPinned(pins, wsPin.key), t)))
              .when((view?.sidebarWidth || 216) >= 250, (e) => e.child(archiveBtn(`arch-ws-${ws.key}`, entryFor('workspace', wsKey, ws.key, ws.label, ws.cwd), t, archivedSet.has(wsKey))))
          );
          if (ws.tabItems?.length > 0 && !wsHidden) {
            for (const sess of ws.tabItems.slice(0, 8)) rows.push(renderPersonaSidebarRow(sess, wsPMap.get(sess.address), { activeTarget, doriSelected, view, t, openOverlay }));
          }
        }
        continue;
      }
      const spKey = archiveKeyForSpace(s);
      if (isHiddenRow(summary?.aggStatus === 'blocked', spKey)) continue;
      const spSessions = [...tabItems, ...subItems];
      const pMap = resolveProjectPersonas(spSessions, personaStore, dutyMap);
      const isSpActive = Boolean(s.active && !doriSelected);
      const spRoomActive = Boolean(!doriSelected && activeTarget?.isRoom && activeTarget.spaceId === s.id && !activeTarget.workspaceCwd);
      const spChildActive = Boolean(isSpActive && activeTarget && spSessions.some((it) => it.address === activeTarget.address));
      const spRowOn = spRoomActive || spChildActive || (isSpActive && !activeTarget);
      const dir = spDrag ? dragDirection(spIds, spDrag.fromId, s.id) : null;
      const sameMach = Boolean(spDrag && (spDrag.meta?.machine ?? null) === (s.machine ?? null));
      const isDragged = Boolean(sameMach && spDrag.fromId === s.id && spDrag.overId && spDrag.overId !== s.id);
      const showLine = Boolean(sameMach && spDrag.overId === s.id && spDrag.fromId !== s.id && dir);
      const spBlocked = summary?.blockedCount || 0;
      const spWorking = summary?.workingCount || 0;
      const memKey = `sp-mem:${s.id}`;
      const memHidden = isCollapsed(col, memKey, !s.active);
      rows.push(
        h_flex().id(`space-${s.id}`).relative().h(28).ml(8).mr(6).px(6).gap(4).items_center().min_w(0).overflow_hidden().rounded(6).cursor_pointer()
          .bg(spRowOn ? t.selected : '#00000000')
          .when(isDragged, (e) => e.opacity(0.5))
          .when(showLine, (e) => e.child(div().absolute().left(0).right(0).h(2).bg(t.accent).when(dir === 'before', (b) => b.top(0)).when(dir === 'after', (b) => b.bottom(0))))
          .hover((st) => st.bg(spRowOn ? t.selected : t.hover))
          .on_mouse_down('right', (_e, cx) => { cx.stop_propagation(); view.openMenu('space', { id: s.id }, cx); })
          .on_mouse_down('left', (_e, cx) => { cx.stop_propagation(); startDrag(view, 'space', s.id, { machine: s.machine ?? null }); })
          .on_mouse_move((_e, cx) => hoverDrag(view, 'space', s.id, cx, (d) => (d.meta?.machine ?? null) === (s.machine ?? null)))
          .on_mouse_up('left', (_e, cx) => {
            cx.stop_propagation();
            const res = finishDrag(view, 'space', s.id, cx);
            if (res?.moved) { const mv = computeSpaceMoveTarget(spaces(), res.fromId, s.id); if (mv) run('space.move', mv); return; }
            if (tabItems.length === 1) { view.selectItem(tabItems[0], false, cx); return; }
            selectProjectRoom(view, s, cx, { setShared, shared, layout, run, TARGET_KEY, emitFeedPulse, switchWorkspaceLayout });
          })
          .when(spSessions.length > 0, (e) => e.child(chevron(`sp-mem-tog-${s.id}`, memKey, !s.active)))
          .child(dot(summary?.aggStatus || s.status || 'idle', t))
          .child(div().text_color(spRowOn ? t.accent : t.dim).text_size(12).child('#'))
          .child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(spRowOn ? t.foreground : t.muted).child(s.name))
          .when(spBlocked > 0, (e) => e.child(statusCountTag(spBlocked > 1 ? `대기 ${spBlocked}` : '대기', sem.blocked)))
          .when(spWorking > 1 && (view?.sidebarWidth || 216) >= 250, (e) => e.child(statusCountTag(`응답 중 ${spWorking}`, sem.working)))
          .when((view?.sidebarWidth || 216) >= 250 || isPinned(pins, pinKeyForSpace(s)), (e) => e.child(pinBtn(`pin-sp-${s.id}`, makeSpacePin(s), isPinned(pins, pinKeyForSpace(s)), t)))
          .when((view?.sidebarWidth || 216) >= 250, (e) => e.child(archiveBtn(`arch-sp-${s.id}`, entryFor('space', spKey, s.id, s.name, s.folder), t, archivedSet.has(spKey))))
      );
      if (tabItems.length > 0 && !memHidden) {
        for (const sess of tabItems.slice(0, 8)) rows.push(renderPersonaSidebarRow(sess, pMap.get(sess.address), { activeTarget, doriSelected, view, t, openOverlay }));
      }
    }

    const orphanPMap = resolveProjectPersonas(mg.orphanAgents.map((x) => x.info), personaStore, dutyMap);
    for (const { info, children } of mg.orphanAgents) {
      const itemKey = archiveKeyForItem(info);
      if (isHiddenRow(info.status === 'blocked' || children.some((c) => c.status === 'blocked'), itemKey)) continue;
      const isSel = !doriSelected && activeTarget?.address === info.address;
      const oKey = `m-ag-${info.address}`;
      const subKey = `sub:${info.address}`;
      const op = orphanPMap.get(info.address);
      const opAcc = op ? personaAccentColor(op.colorIdx, t) : t.muted;
      rows.push(
        h_flex().id(oKey).h(30).ml(8).mr(6).px(6).gap(5).items_center().min_w(0).overflow_hidden().rounded(6).cursor_pointer()
          .bg(isSel ? t.selected : '#00000000')
          .border_l(2).border_color(isSel ? t.accent : t.border)
          .hover((st) => st.bg(isSel ? t.selected : t.hover))
          .on_click((_e, cx) => view.selectItem(info, false, cx))
          .child(dot(info.status, t))
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_medium().text_color(isSel ? t.foreground : opAcc).child(formatSessionDisplayLabel(info, op)))
          .when(Boolean(miniStatusTag(info.status, t)), (e) => e.child(miniStatusTag(info.status, t)))
          .child(badge(bareAddr(info.address), t, isSel).max_w(58).truncate())
          .when(children.length > 0, (e) => e.child(subTogglePill(`sub-tog-${info.address}`, subKey, children.length)))
          .child(pinBtn(`pin-${oKey}`, makeItemPin(info), isPinned(pins, pinKeyForItem(info)), t))
          .child(archiveBtn(`arch-${oKey}`, entryFor('item', itemKey, info.address, info.name, info.cwd), t, archivedSet.has(itemKey)))
          .child(closeBtn(`kill-${oKey}`, oKey, '?', view, t, () => run('terminal.kill', { terminal: info.address })))
      );
      if (children.length > 0 && !isCollapsed(col, subKey)) {
        for (const ch of children) rows.push(renderSubRow(ch, activeTarget, 'mo', view, t, pins));
      }
    }
  }
  return rows;
};
