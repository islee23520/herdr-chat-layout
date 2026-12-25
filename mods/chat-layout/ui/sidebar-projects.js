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
import { clearSplitDrag, startSplitDrag } from '../lib/split-layout.js';
import { switchWorkspaceLayout } from '../lib/workspace-layout.js';
import { SESSION_DUTIES_KEY } from '../lib/session-duty.js';
import { toggleArchiveAndSave, unarchiveAndSave } from '../lib/sidebar-archive.js';
import { isCollapsed, toggleCollapsed } from '../lib/sidebar-groups.js';
import { badge, dot, miniStatusTag, uiIcon } from './primitives.js';
import { pinBtn, renderPersonaSidebarRow, renderSubRow } from './sidebar-pins.js';

export const SEARCH_PLACEHOLDER = '프로젝트 · 워크트리 · 세션 검색…';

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

export const renderViewModeSwitch = (mode, t, onSetMode) => {
  const seg = (id, label, value, tip) => h_flex().id(id).tooltip(tip).flex_1().min_w(0).h_full().px(3).overflow_hidden().items_center().justify_center()
    .rounded(5).cursor_pointer().bg(mode === value ? t.selected : '#00000000')
    .text_size(10.5).font_medium().text_color(mode === value ? t.foreground : t.muted)
    .on_click((_e, cx) => onSetMode(value, cx))
    .child(div().min_w(0).truncate().child(label));
  return h_flex().id('sidebar-view-mode').h(24).p(2).gap(2).w_full().min_w(0).overflow_hidden().items_center()
    .rounded(7).bg(t.raised).border(1).border_color(t.border)
    .child(seg('sidebar-view-projects', '프로젝트', 'projects', '프로젝트별 묶어 보기'))
    .child(seg('sidebar-view-machines', '머신', 'machines', '머신별 묶어 보기'));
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
  view, t, col, projects, hasDef, pins, activeTarget, doriSelected, searching, archivedSet,
}) => {
  const sem = semanticTokens(t);
  const narrow = (view?.sidebarWidth || 216) < 250;
  const rows = [];
  if (projects.length === 0) {
    rows.push(h_flex().id('projects-empty').h(26).mx(12).items_center().min_w(0).text_size(10.5).text_color(t.dim)
      .child(div().flex_1().min_w(0).truncate().child(searching ? '검색 결과 없음' : '진행 중인 프로젝트 없음')));
  }
  for (const project of projects) {
    const pKey = `pj:${project.key}`;
    const hidden = !searching && isCollapsed(col, pKey);
    rows.push(
      h_flex().id(`pj-hdr-${project.key}`).h(28).mx(6).mt(4).px(5).gap(4).items_center().min_w(0).overflow_hidden().rounded(6).cursor_pointer()
        .hover((st) => st.bg(t.hover))
        .on_click((_e, cx) => { toggleCollapsed(col, pKey); cx.notify(); })
        .child(uiIcon(hidden ? 'chevron-right' : 'chevron-down', 10, t.muted))
        .child(uiIcon('folder', 11, project.blockedCount ? sem.blocked : t.muted))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_semibold().text_color(t.foreground).child(project.label))
        .when(Boolean(project.machine && !narrow), (e) => e.child(badge(project.machineLabel, t, false).max_w(48).truncate()))
        .child(badge(String(project.items.length), t, project.workingCount > 0))
        .when(hasDef && !narrow, (e) => e.child(iconBtn(`pj-quick-${project.key}`, 'sparkles', t, () => quickLaunchIn(project), t.muted, '이 프로젝트에서 기본 에이전트 실행')))
        .child(iconBtn(`pj-add-${project.key}`, 'plus', t, () => openLauncherIn(project), t.muted, '이 프로젝트에 새 세션 열기'))
    );
    if (hidden) continue;

    for (const item of project.items) {
      const sessions = item.sessions;
      const roomAddr = item.space?.id ? makeRoomAddress(item.space.id, item.kind === 'workspace' ? item.folder : '') : '';
      const active = Boolean(!doriSelected && activeTarget && (sessions.some((s) => s.address === activeTarget.address)
        || (activeTarget.isRoom && roomAddr && activeTarget.address === roomAddr)));
      const memKey = `pj-mem:${item.key}`;
      const memOpen = sessions.length > 1 && !isCollapsed(col, memKey, !active);
      const pin = itemPin(item);
      const name = item.isWorktree ? (item.branch || item.label) : item.label;
      const dragAddr = ((item.kind === 'space' || item.kind === 'workspace') && roomAddr)
        ? roomAddr
        : (item.primaryItem?.address || '');
      const dragPayload = dragAddr ? { kind: item.kind, address: dragAddr, spaceId: item.space?.id || '', label: name } : null;
      rows.push(
        h_flex().id(`pj-item-${item.key}`).h(30).ml(10).mr(6).px(5).gap(4).items_center().min_w(0).overflow_hidden().rounded(6).cursor_pointer()
          .bg(active ? t.selected : '#00000000')
          .border_l(2).border_color(active ? t.accent : t.border)
          .hover((st) => st.bg(active ? t.selected : t.hover))
          .on_mouse_down('left', (e) => {
            if (dragPayload) view._pendingSplit = { payload: dragPayload, x: e?.position?.x ?? 0, y: e?.position?.y ?? 0 };
          })
          .on_mouse_move((e, cx) => {
            const ps = view._pendingSplit;
            if (!ps || !dragPayload || ps.payload.address !== dragPayload.address) return;
            if (Math.hypot((e?.position?.x ?? 0) - ps.x, (e?.position?.y ?? 0) - ps.y) >= 6) {
              view._pendingSplit = null;
              startSplitDrag(ps.payload, { setShared });
              cx.notify();
            }
          })
          .on_click((_e, cx) => { view._pendingSplit = null; clearSplitDrag({ setShared }); openItem(view, item, cx); })
          .when(sessions.length > 1, (e) => e.child(iconBtn(`pj-tog-${item.key}`, memOpen ? 'chevron-down' : 'chevron-right', t,
            (cx) => { toggleCollapsed(col, memKey, !active); cx.notify(); })))
          .child(dot(item.status, t))
          .when(item.isWorktree, (e) => e.child(uiIcon('git-branch', 10, t.dim)))
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_medium().text_color(active ? t.foreground : t.muted).child(name))
          .when(!narrow && item.isWorktree, (e) => e.child(badge('wt', t, false)))
          .when(!narrow && !item.isWorktree && Boolean(item.branch), (e) => e.child(badge(item.branch, t, false).max_w(54).truncate()))
          .when(!narrow && Boolean(miniStatusTag(item.status, t)), (e) => e.child(miniStatusTag(item.status, t)))
          .when(Boolean(dragPayload && (!narrow || active)), (e) => e.child(iconBtn(`pj-split-${item.key}`, 'panel-right', t, (cx) => { startSplitDrag(dragPayload, { setShared }); cx.notify(); }, t.dim, '화면 분할로 열기 (또는 행을 드래그)')))
          .when(Boolean(pin && (!narrow || isPinned(pins, pin.key))), (e) => e.child(pinBtn(`pin-pj-${item.key}`, pin, isPinned(pins, pin.key), t)))
          .when(!narrow, (e) => e.child(archiveBtn(`arch-pj-${item.key}`, item.archiveEntry, t, archivedSet.has(item.key))))
      );
      if (!memOpen) continue;
      const pMap = resolveProjectPersonas(sessions, shared(PERSONAS_KEY), shared(SESSION_DUTIES_KEY));
      for (const s of sessions.slice(0, 8)) {
        rows.push(s.isSubAgent
          ? renderSubRow(s, activeTarget, 'pj', view, t, pins)
          : renderPersonaSidebarRow(s, pMap.get(s.address), { activeTarget, doriSelected, view, t, openOverlay }));
      }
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
      .child(uiIcon(entry.branch ? 'git-branch' : 'folder', 10, t.dim))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(entry.branch || entry.label))
      .when(!live, (e) => e.child(badge('종료', t, false)))
      .child(iconBtn(`restore-${entry.key}`, 'rotate', t, restore, t.muted, '아카이브에서 복원'));
  })];
};
