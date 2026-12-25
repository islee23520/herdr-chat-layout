import { div } from 'gpui-kit';
import { h_flex } from 'gpui-base';
import { agents, layout, panes, props, run, setShared, shared, spaces, terminals } from 'herdr';
import { DORI_FEED_KEY, TARGET_KEY, buildChannelItems } from '../lib/channels.js';
import { DORI_INFO_KEY, makeDoriTarget } from '../lib/dori-state.js';
import { closeCurrentFeedSplit, resolveFeedSplitMeta, resolvePaneSessionTarget, swapPaneWithNeighbor, togglePaneSlotMode } from '../lib/feed-split-actions.js';
import { alpha, bareAddr } from '../lib/format.js';
import { PERSONAS_KEY, resolveProjectPersonas } from '../lib/personas.js';
import { makeRoomAddress } from '../lib/project-room.js';
import { SESSION_DUTIES_KEY } from '../lib/session-duty.js';
import { formatSessionDisplayLabel } from '../lib/session-title.js';
import { PRIMARY_FEED_ID, SPLIT_ACTIVE_PANE_KEY, setPaneSlotMode, setPaneTarget } from '../lib/split-layout.js';
import { selectWorkspaceTab } from '../lib/workspace-layout.js';
import { dot, uiIcon, viewModeToggle } from './primitives.js';

export const renderSlotHeader = (ctx) => {
  const { view, t } = ctx;
  const p = props() || {};
  const paneId = p.paneId || PRIMARY_FEED_ID;
  const termAddr = String(p.terminal || '');
  const allSpaces = spaces(), allPanes = panes(), allAgents = agents();
  const liveTerminals = terminals().filter((tm) => tm.state === 'live');
  const tree = layout();
  const meta = resolveFeedSplitMeta(tree, paneId, { shared });
  const hit = resolvePaneSessionTarget(termAddr, {
    allSpaces, allPanes, allAgents, liveTerminals, doriInfo: shared(DORI_INFO_KEY), makeDoriTarget,
  });
  const channel = hit?.channel || allSpaces.find((s) => s.active) || null;
  const built = channel ? buildChannelItems(channel, allPanes, allAgents, liveTerminals) : { tabItems: [] };
  const sessions = built.tabItems || [];
  const pMap = resolveProjectPersonas(sessions, shared(PERSONAS_KEY), shared(SESSION_DUTIES_KEY));
  const curItem = hit?.target || sessions.find((s) => s.address === termAddr) || null;
  const curLabel = curItem ? formatSessionDisplayLabel(curItem, pMap.get(curItem.address)) : (bareAddr(termAddr) || 'Terminal');
  const roomAddr = channel?.id ? makeRoomAddress(channel.id, '') : '';
  const deps = { layout, run, shared, setShared, allSpaces, allPanes, allAgents, liveTerminals };

  const switchToSession = (sess, cx) => {
    if (!sess?.address || sess.address === termAddr) return;
    const nextTree = setPaneSlotMode(layout(), paneId, 'terminal', sess.address);
    if (!nextTree) return;
    setPaneTarget(paneId, sess.address, { shared, setShared });
    setShared(SPLIT_ACTIVE_PANE_KEY, paneId);
    setShared(TARGET_KEY, sess.address);
    if (sess.tabId) run('tab.select', { id: sess.tabId });
    run('layout.set', { layout: nextTree });
    cx.notify();
  };

  return h_flex().id(`slot-hdr-${paneId}`).w_full().min_w(0).h(32).px(8).gap(5).items_center()
    .bg(t.chrome).border_b(1).border_color(meta.isActivePane ? t.accent : t.border)
    .on_mouse_down('left', (_ev, cx) => {
      if (!meta.isActivePane) {
        setShared(SPLIT_ACTIVE_PANE_KEY, paneId);
        if (termAddr) setShared(TARGET_KEY, termAddr);
        cx.notify();
      }
    })
    .child(dot(curItem?.status || 'idle', t))
    .child(div().max_w(130).truncate().text_size(11).font_semibold().text_color(t.foreground).child(curLabel))
    .when(sessions.length > 1, (e) => e.child(
      h_flex().id(`slot-tabs-${paneId}`).flex_1().min_w(0).gap(3).items_center().overflow_x_scroll()
        .children(sessions.slice(0, 6).map((s) => {
          const on = s.address === termAddr;
          const lbl = formatSessionDisplayLabel(s, pMap.get(s.address));
          return h_flex().id(`slot-t-${paneId}-${s.address}`).h(20).px(6).gap(3).flex_shrink(0).items_center().rounded(4).cursor_pointer()
            .bg(on ? t.selected : t.raised).border(1).border_color(on ? t.accent : alpha(t.border, 0.7))
            .text_size(9.5).font_medium().text_color(on ? t.foreground : t.muted)
            .hover((st) => st.bg(t.hover).border_color(t.accent))
            .on_click((_ev, cx) => { cx.stop_propagation(); switchToSession(s, cx); })
            .child(dot(s.status, t)).child(div().max_w(72).truncate().child(lbl));
        }))
    ))
    .when(sessions.length <= 1, (e) => e.child(div().flex_1()))
    .when(Boolean(roomAddr), (e) => e.child(
      h_flex().id(`slot-room-${paneId}`).tooltip('이 페인을 챗룸으로 전환').h(22).px(6).gap(3).flex_shrink(0).items_center().rounded(5).cursor_pointer()
        .bg(t.raised).border(1).border_color(alpha(t.border, 0.75)).text_size(9.5).font_medium().text_color(t.muted)
        .hover((st) => st.bg(t.hover).border_color(t.accent).text_color(t.foreground))
        .on_click((_ev, cx) => { cx.stop_propagation(); selectWorkspaceTab({ paneId, item: null, roomAddr, spaceId: channel?.id || '', layout, run, shared, setShared, cx, view }); })
        .child(uiIcon('message', 10, t.accent)).child('챗룸')
    ))
    .child(viewModeToggle(`slot-${paneId}`, 'terminal', (mode, cx) => {
      if (mode === 'chat') togglePaneSlotMode(paneId, 'chat', termAddr, cx, deps);
    }, t))
    .when(meta.splitCount > 1, (e) => e
      .child(h_flex().id(`slot-swap-${paneId}`).tooltip('인접 페인과 위치 교환').size(22).rounded(5).flex_shrink(0).items_center().justify_center().cursor_pointer()
        .hover((st) => st.bg(t.hover)).on_click((_ev, cx) => { cx.stop_propagation(); swapPaneWithNeighbor(paneId, cx, deps); })
        .child(uiIcon('arrow-left-right', 11, t.muted)))
      .child(h_flex().id(`slot-close-${paneId}`).tooltip('현재 분할 페인 닫기').size(22).rounded(5).flex_shrink(0).items_center().justify_center().cursor_pointer()
        .hover((st) => st.bg(t.hover)).on_click((_ev, cx) => { cx.stop_propagation(); closeCurrentFeedSplit(paneId, cx, deps); })
        .child(uiIcon('x', 11, t.muted))));
};
