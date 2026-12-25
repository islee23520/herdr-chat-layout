import * as fs from 'fs/promises';
import { div } from 'gpui-kit';
import { Input, h_flex } from 'gpui-base';
import {
  appHome, checking, layout, notify, openOverlay, readTextFile, run, setShared, shared, writeTextFile,
} from 'herdr';
import { DEFAULT_AGENT_KEY, TARGET_KEY } from '../lib/channels.js';
import { emitFeedPulse } from '../lib/feed-sync.js';
import { alpha, semanticTokens } from '../lib/format.js';
import { buildLaunchCommand } from '../lib/launcher.js';
import { PERSONAS_KEY, resolveProjectPersonas } from '../lib/personas.js';
import { isPinned, makeItemPin, makeSpacePin } from '../lib/pins.js';
import { makeRoomAddress } from '../lib/project-room.js';
import { selectProjectRoom } from '../lib/room-actions.js';
import { switchWorkspaceLayout } from '../lib/workspace-layout.js';
import { SESSION_DUTIES_KEY } from '../lib/session-duty.js';
import { toggleArchiveAndSave, unarchiveAndSave } from '../lib/sidebar-archive.js';
import { isCollapsed, partitionSubItems, toggleCollapsed } from '../lib/sidebar-groups.js';
import { badge, dot, miniStatusTag, uiIcon } from './primitives.js';
import { pinBtn, renderPersonaSidebarRow, renderSubRow } from './sidebar-pins.js';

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
  view, t, col, projects, pins, activeTarget, doriSelected, searching, archivedSet,
}) => {
  const narrow = (view?.sidebarWidth || 216) < 250;
  const flatItems = projects.flatMap((p) => p.items.map((item) => ({ project: p, item })));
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
    const roomAddr = item.space?.id ? makeRoomAddress(item.space.id, item.kind === 'workspace' ? item.folder : '') : '';
    const active = Boolean(!doriSelected && activeTarget && (sessions.some((s) => s.address === activeTarget.address)
      || (activeTarget.isRoom && roomAddr && activeTarget.address === roomAddr)));
    const memKey = `pj-mem:${item.key}`;
    const memOpen = sessions.length > 1 && !isCollapsed(col, memKey, !active);
    const pin = itemPin(item);
    const rawName = item.isWorktree ? (item.branch || item.label) : item.label;
    const name = String(rawName || 'workspace').replace(/^#+\s*/, '');
    const dupName = (nameCounts.get(name.toLowerCase()) || 0) > 1;
    const showMachine = Boolean(item.machine && (!narrow || dupName));
    rows.push(
      h_flex().id(`pj-item-${item.key}`).h(30).mx(6).px(6).gap(4).items_center().min_w(0).overflow_hidden().rounded(6).cursor_pointer()
        .bg(active ? t.selected : '#00000000')
        .hover((st) => st.bg(active ? t.selected : t.hover))
        .on_mouse_down('right', (_e, cx) => {
          if (item.space?.id) { cx.stop_propagation(); view.openMenu('space', { id: item.space.id }, cx); }
        })
        .on_click((_e, cx) => { openItem(view, item, cx); })
        .when(sessions.length > 1, (e) => e.child(iconBtn(`pj-tog-${item.key}`, memOpen ? 'chevron-down' : 'chevron-right', t,
          (cx) => { toggleCollapsed(col, memKey, !active); cx.notify(); })))
        .child(dot(item.status, t))
        .child(div().flex_shrink(0).text_size(12).font_semibold().text_color(active ? t.accent : t.dim).child('#'))
        .child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(active ? t.foreground : t.muted).child(name))
        .when(item.isWorktree && !narrow, (e) => e.child(badge('wt', t, false)))
        .when(showMachine, (e) => e.child(badge(project.machineLabel, t, false).max_w(58).truncate()))
        .when(!narrow && Boolean(miniStatusTag(item.status, t)), (e) => e.child(miniStatusTag(item.status, t)))
        .when(Boolean(pin && (!narrow || isPinned(pins, pin.key))), (e) => e.child(pinBtn(`pin-pj-${item.key}`, pin, isPinned(pins, pin.key), t)))
        .when(!narrow, (e) => e.child(archiveBtn(`arch-pj-${item.key}`, item.archiveEntry, t, archivedSet.has(item.key))))
    );
    if (!memOpen) continue;
    const pMap = resolveProjectPersonas(sessions, shared(PERSONAS_KEY), shared(SESSION_DUTIES_KEY));
    const mainList = sessions.filter((s) => !s?.isSubAgent), subList = sessions.filter((s) => s?.isSubAgent);
    const { byParent, ungrouped } = partitionSubItems(mainList, subList);
    for (const s of mainList.slice(0, 8)) {
      const kids = byParent.get(s.address) || [];
      const subKey = `pj-sub:${s.address}`;
      const kidActive = kids.some((k) => k.address === activeTarget?.address || k.status === 'working' || k.status === 'blocked');
      const subOpen = kids.length > 0 && !isCollapsed(col, subKey, !kidActive);
      rows.push(renderPersonaSidebarRow(s, pMap.get(s.address), {
        activeTarget, doriSelected, view, t, openOverlay,
        subCount: kids.length, subOpen,
        onToggleSubs: (cx) => { toggleCollapsed(col, subKey, !kidActive); cx.notify(); },
      }));
      if (subOpen) {
        for (const kid of kids.slice(0, 6)) rows.push(renderSubRow(kid, activeTarget, 'pj', view, t, pins));
      }
    }
    for (const orphanSub of ungrouped.slice(0, 4)) rows.push(renderSubRow(orphanSub, activeTarget, 'pj', view, t, pins));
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
