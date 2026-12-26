import * as fs from 'fs/promises';
import { div } from 'gpui-kit';
import { Input, h_flex, v_flex } from 'gpui-base';
import {
  appHome, checking, layout, notify, openOverlay, readTextFile, run, setShared, shared, spaces, writeTextFile,
} from 'herdr';
import { orderItemsBySpaceOrder, reorderSpaceIds } from '../lib/agent-order.js';
import { DEFAULT_AGENT_KEY, TARGET_KEY } from '../lib/channels.js';
import { computeSpaceMoveTarget, dragDirection, finishDrag, hoverDrag, startDrag } from '../lib/drag-reorder.js';
import { emitFeedPulse } from '../lib/feed-sync.js';
import { alpha, semanticTokens } from '../lib/format.js';
import { buildLaunchCommand } from '../lib/launcher.js';
import { isPinned, makeItemPin, makeSpacePin } from '../lib/pins.js';
import { makeRoomAddress } from '../lib/project-room.js';
import { selectProjectRoom } from '../lib/room-actions.js';
import { switchWorkspaceLayout } from '../lib/workspace-layout.js';
import { setSpaceOrderAndSave, toggleArchiveAndSave, unarchiveAndSave } from '../lib/sidebar-archive.js';
import { isCollapsed, toggleCollapsed } from '../lib/sidebar-groups.js';
import { PERSONAS_KEY, resolveSessionPersona } from '../lib/personas.js';
import { SESSION_DUTIES_KEY } from '../lib/session-duty.js';
import { resolveTeammateForSession } from '../lib/teammate-avatars.js';
import { personaAvatar } from './persona-avatar.js';
import { badge, dot, miniStatusTag, uiIcon } from './primitives.js';
import { renderPaneExpandToggle, renderStackedAvatars, renderWorkspacePaneSubRows, summarizeMultiPaneMeta } from './sidebar-pane-rows.js';
import { pinBtn } from './sidebar-pins.js';

export const SEARCH_PLACEHOLDER = '워크스페이스 · 세션 검색…';

export const sidebarDeps = () => ({ appHome, readTextFile, writeTextFile, fs, setShared, shared, checking });

export const saveSidebarState = (cx, action) => {
  cx.spawn(async (cx) => {
    try {
      await action(sidebarDeps());
    } catch (err) {
      notify({ title: '사이드바 저장 실패', body: String(err?.message || err), level: 'error' });
    } finally {
      cx.notify();
    }
  });
  cx.notify();
};

export const iconBtn = (id, iconName, t, onClick, color = t.muted, tip = '') => {
  const stop = (_e, cx) => cx.stop_propagation();
  return h_flex().id(id).when(Boolean(tip), (e) => e.tooltip(tip)).size(20).flex_shrink(0).rounded(4).items_center().justify_center().cursor_pointer()
    .hover((st) => st.bg(t.hover))
    .on_mouse_down('left', stop).on_mouse_up('left', stop)
    .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); })
    .child(uiIcon(iconName, 11, color));
};

export const archiveBtn = (id, entry, t, archived = false) =>
  iconBtn(id, archived ? 'eye' : 'eye-off', t, (cx) => saveSidebarState(cx, (d) => toggleArchiveAndSave(entry, d)), t.dim, archived ? '아카이브에서 복원' : '목록에서 아카이브');

const openLauncherIn = (project) => openOverlay({
  mod: 'chat-layout',
  props: { role: 'launcher', machine: project.machine, spaceId: project.primarySpaceId, folder: project.folder },
  kind: 'dialog',
  width: 580,
  height: 560,
});

const quickLaunchIn = (project) => {
  const def = shared(DEFAULT_AGENT_KEY);
  if (!def?.run?.length) { openLauncherIn(project); return; }
  const cmd = buildLaunchCommand({ machine: project.machine, spaceId: project.primarySpaceId, folder: project.folder, argv: def.run });
  run(cmd.command, cmd.args);
};

const openItem = (view, item, cx) => {
  if ((item.kind === 'space' || item.kind === 'workspace') && item.space) {
    const mainSessions = (item.sessions || []).filter((s) => s?.address && !s.isSubAgent);
    if (mainSessions.length === 1) {
      view.selectItem(mainSessions[0], false, cx);
      emitFeedPulse(mainSessions[0].address, { focus: true });
      return;
    }
    selectProjectRoom(view, item.space, cx, {
      setShared, shared, layout, run, TARGET_KEY, emitFeedPulse, switchWorkspaceLayout,
      workspaceCwd: item.kind === 'workspace' ? item.folder : '',
    });
    return;
  }
  if (item.primaryItem) {
    view.selectItem(item.primaryItem, false, cx);
    emitFeedPulse(item.primaryItem.address, { focus: true });
    return;
  }
  setShared(TARGET_KEY, null);
  run('space.select', { id: item.space?.id });
  run('chat-layout.refresh');
};

export const renderSearchBar = (input, t, onClose) =>
  h_flex().id('sidebar-search-bar').flex_shrink(0).mx(8).mt(6).h(28).px(6).gap(5).items_center().min_w(0)
    .rounded(6).bg(t.raised).border(1).border_color(t.border)
    .child(uiIcon('search', 11, t.muted))
    .child(Input.new(input).flex_1().min_w(0).text_size(11).text_color(t.foreground).bg('#00000000'))
    .child(iconBtn('sidebar-search-close', 'x', t, onClose, t.muted, '검색 닫기'));

const itemPin = (item) => {
  if (item.kind === 'space') return makeSpacePin(item.space);
  return item.primaryItem ? { ...makeItemPin(item.primaryItem), label: item.label } : null;
};

export const buildProjectRows = ({
  view, t, col, projects, spaceList = spaces(), spaceOrder = [], pins, activeTarget, doriSelected, searching, archivedSet,
}) => {
  const narrow = (view?.sidebarWidth || 216) < 250;
  const flatItems = orderItemsBySpaceOrder(
    projects.flatMap((p) => p.items.map((item) => ({ project: p, item }))),
    spaceList,
    spaceOrder,
  );
  const spIds = [...new Set(flatItems.map(({ item }) => item.space?.id).filter(Boolean))];
  const spDrag = view.drag?.kind === 'space' ? view.drag : null;
  const nameCounts = new Map();
  for (const { item } of flatItems) {
    const nm = String(item.isWorktree ? (item.branch || item.label) : item.label).toLowerCase();
    nameCounts.set(nm, (nameCounts.get(nm) || 0) + 1);
  }
  const rows = [];
  if (flatItems.length === 0) {
    rows.push(h_flex().id('projects-empty').h(26).mx(12).items_center().min_w(0).text_size(10.5).text_color(t.dim)
      .child(div().flex_1().min_w(0).truncate().child(searching ? '검색 결과 없음' : '진행 중인 워크스페이스 없음')));
  }
  for (const { project, item } of flatItems) {
    const sessions = item.sessions;
    const mainSessions = sessions.filter((s) => s?.address && !s.isSubAgent);
    const mainCount = mainSessions.length;
    const multiPane = mainCount >= 2;
    const panesExpanded = multiPane && !isCollapsed(col, `sp-panes:${item.key}`, !active);
    const roomAddr = item.space?.id ? makeRoomAddress(item.space.id, item.kind === 'workspace' ? item.folder : '') : '';
    const active = Boolean(!doriSelected && activeTarget && (sessions.some((s) => s.address === activeTarget.address)
      || (activeTarget.isRoom && roomAddr && activeTarget.address === roomAddr)));
    const pin = itemPin(item);
    const rawName = item.isWorktree ? (item.branch || item.label) : item.label;
    const name = String(rawName || 'workspace').replace(/^#+\s*/, '');
    const dupName = (nameCounts.get(name.toLowerCase()) || 0) > 1;
    const machineTag = item.machine ? (project.machineLabel || item.machine) : 'local';
    const showMachine = Boolean(machineTag && ((view?.sidebarWidth || 232) >= 160 || dupName));
    const sid = item.space?.id || '';
    const personaStore = shared(PERSONAS_KEY);
    const dutyMap = shared(SESSION_DUTIES_KEY);
    const leadSess = item.primaryItem || mainSessions[0] || sessions[0] || { address: item.key, spaceName: name };
    const leadPersona = resolveSessionPersona(leadSess, personaStore, null, null, dutyMap);
    const leadTm = resolveTeammateForSession(leadPersona);
    const subMeta = multiPane
      ? summarizeMultiPaneMeta(mainSessions, personaStore, dutyMap)
      : [leadTm?.name, leadPersona?.role && leadPersona.role !== leadTm?.name ? leadPersona.role : leadTm?.role].filter(Boolean).join(' · ');
    const cutout = active ? t.selected : t.chrome;
    const dir = sid && spDrag ? dragDirection(spIds, spDrag.fromId, sid) : null;
    const isDragged = Boolean(sid && spDrag && spDrag.fromId === sid && spDrag.overId && spDrag.overId !== sid);
    const showLine = Boolean(sid && spDrag && spDrag.overId === sid && spDrag.fromId !== sid && dir);
    rows.push(
      h_flex().id(`pj-item-${item.key}`).relative().h(44).mx(6).mb(panesExpanded ? 1 : 2).px(7).gap(7).items_center().min_w(0).overflow_hidden().rounded(8).cursor_pointer()
        .bg(active ? t.selected : '#00000000')
        .border(1).border_color(active ? alpha(t.accent, 0.55) : '#00000000')
        .when(isDragged, (e) => e.opacity(0.5))
        .when(showLine, (e) => e.child(div().absolute().left(0).right(0).h(2).bg(t.accent).when(dir === 'before', (b) => b.top(0)).when(dir === 'after', (b) => b.bottom(0))))
        .hover((st) => st.bg(active ? t.selected : t.hover))
        .on_mouse_down('right', (_e, cx) => {
          if (sid) { cx.stop_propagation(); view.openMenu('space', { id: sid }, cx); }
        })
        .on_mouse_down('left', (_e, cx) => {
          if (!sid) return;
          cx.stop_propagation();
          startDrag(view, 'space', sid);
        })
        .on_mouse_move((_e, cx) => { if (sid) hoverDrag(view, 'space', sid, cx); })
        .on_mouse_up('left', (_e, cx) => {
          cx.stop_propagation();
          if (sid) {
            const res = finishDrag(view, 'space', sid, cx);
            if (res?.moved) {
              const nextOrder = reorderSpaceIds(spIds, res.fromId, sid);
              if (nextOrder) saveSidebarState(cx, (d) => setSpaceOrderAndSave(nextOrder, d));
              const mv = computeSpaceMoveTarget(spaces(), res.fromId, sid);
              if (mv) run('space.move', mv);
              return;
            }
          }
          openItem(view, item, cx);
        })
        .child(multiPane
          ? renderStackedAvatars(mainSessions, t, cutout)
          : personaAvatar(leadPersona, item.status, t, { size: 26, showTool: false, bgCutout: cutout }))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(h_flex().w_full().min_w(0).gap(4).items_center()
            .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_semibold().text_color(active ? t.foreground : t.muted).child(name))
            .when(multiPane, (e) => e.child(renderPaneExpandToggle({
              id: `pj-exp-${item.key}`, count: mainCount, expanded: panesExpanded, active, t,
              onToggle: (cx) => { toggleCollapsed(col, `sp-panes:${item.key}`, !active); cx.notify(); },
            })))
            .when(showMachine, (e) => e.child(badge(machineTag, t, Boolean(item.machine)).max_w(58).truncate())))
          .child(h_flex().w_full().min_w(0).gap(4).items_center()
            .child(div().flex_1().min_w(0).truncate().text_size(9.5).text_color(t.dim).child(subMeta || (item.isWorktree ? 'worktree' : 'session')))
            .when(!narrow && Boolean(miniStatusTag(item.status, t)), (e) => e.child(miniStatusTag(item.status, t)))))
        .when(Boolean(pin && (!narrow || isPinned(pins, pin.key))), (e) => e.child(pinBtn(`pin-pj-${item.key}`, pin, isPinned(pins, pin.key), t)))
        .when(!narrow, (e) => e.child(archiveBtn(`arch-pj-${item.key}`, item.archiveEntry, t, archivedSet.has(item.key))))
    );
    if (panesExpanded) {
      rows.push(...renderWorkspacePaneSubRows({ view, item, mainSessions, activeTarget, doriSelected, t, narrow }));
    }
  }
  return rows;
};

export const renderArchivedSection = ({ view, t, col, entries, liveItems }) => {
  const liveByKey = new Map();
  for (const item of liveItems) {
    liveByKey.set(item.spaceKey || item.key, item);
    liveByKey.set(item.key, item);
  }
  const hidden = isCollapsed(col, 'sec:archived', true);
  const header = h_flex().id('sec-archived-hdr').mt(6).px(10).pt(10).pb(3).gap(5).items_center().min_w(0).overflow_hidden().cursor_pointer()
    .border_t(1).border_color(alpha(t.border, 0.6))
    .on_click((_e, cx) => { toggleCollapsed(col, 'sec:archived', true); cx.notify(); })
    .child(uiIcon(hidden ? 'chevron-right' : 'chevron-down', 10, t.muted))
    .child(div().flex_1().min_w(0).truncate().text_size(10).font_semibold().text_color(t.muted).child(`ARCHIVED (${entries.length})`));
  if (hidden) return [header];
  return [header, ...[...entries].reverse().map((entry) => {
    const live = liveByKey.get(entry.key);
    const restore = (cx) => saveSidebarState(cx, (d) => unarchiveAndSave(entry.key, d));
    return h_flex().id(`archived-${entry.key}`).h(28).mx(8).px(6).gap(5).items_center().min_w(0).overflow_hidden().rounded(6).cursor_pointer()
      .hover((st) => st.bg(t.hover))
      .on_click((_e, cx) => { restore(cx); if (live) openItem(view, live, cx); })
      .child(div().flex_shrink(0).text_size(11).text_color(t.dim).child('#'))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(String(entry.branch || entry.label || '').replace(/^#+\s*/, '')))
      .when(!live, (e) => e.child(badge('종료', t, false)))
      .child(iconBtn(`restore-${entry.key}`, 'rotate', t, restore, t.muted, '아카이브에서 복원'));
  })];
};
