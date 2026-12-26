import { div } from 'gpui-kit';
import { h_flex } from 'gpui-base';
import { closeOverlay, layout, openOverlay, run, setShared, shared } from 'herdr';
import { openRightPanel } from '../lib/right-drawer.js';
import { alpha, bareAddr, semanticTokens } from '../lib/format.js';
import { makeRoomAddress } from '../lib/project-room.js';
import { PRIMARY_FEED_ID } from '../lib/split-layout.js';
import { selectWorkspaceTab } from '../lib/workspace-layout.js';
import { personaAccentColor, personaAvatar } from './persona-avatar.js';
import { getRoomFeedMemo } from './project-room-feed.js';
import { dot, uiIcon } from './primitives.js';

export const renderWorkspaceTabBar = (ctx) => {
  const { view, t, target, channel, roomSessions = [] } = ctx;
  if (!target || target.isDori) return null;
  const personaMap = ctx.roomPersonas || ctx.personaMap || new Map();
  const sem = semanticTokens(t);
  const spaceId = target.spaceId || channel?.id || '';
  const workspaceCwd = target.workspaceCwd || '';
  const roomAddr = spaceId ? makeRoomAddress(spaceId, workspaceCwd) : '';
  const paneId = ctx.paneId || PRIMARY_FEED_ID;
  const isRoom = Boolean(target.isRoom);
  const feed = isRoom ? getRoomFeedMemo(ctx) : null;
  const curFilter = view?.roomFilter || 'all';

  const filterPill = (key, label, alert = false) => {
    const active = curFilter === key, tone = alert ? sem.blocked : t.accent;
    return h_flex().id(`room-flt-${key}-${paneId}`).h(22).px(7).gap(3).rounded(5).cursor_pointer().flex_shrink(0).items_center()
      .bg(active ? alpha(tone, 0.2) : t.raised).border(1).border_color(active ? tone : alpha(t.border, 0.7))
      .text_size(9.5).font_semibold().text_color(active ? tone : (alert ? sem.blocked : t.muted))
      .hover((st) => st.bg(t.hover).border_color(tone).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); view.roomFilter = active && key !== 'all' ? 'all' : key; cx.notify(); })
      .when(alert, (e) => e.child(dot('blocked', t))).child(label);
  };

  const tabDeps = { layout, run, shared, setShared, view, paneId, roomAddr, spaceId, workspaceCwd };
  const mainSessions = roomSessions.filter((s) => !s?.isSubAgent);
  const subCounts = new Map();
  for (const s of roomSessions) {
    if (s?.isSubAgent && s.parentAddress) subCounts.set(s.parentAddress, (subCounts.get(s.parentAddress) || 0) + 1);
  }

  return h_flex().id(`ws-tabbar-${paneId}`).w_full().min_w(0).overflow_hidden().h(34).flex_shrink(0)
    .px(10).gap(5).items_center().bg(t.chrome).border_b(1).border_color(t.border)
    .when(Boolean(roomAddr), (e) => e.child(
      h_flex().id(`ws-tab-room-${paneId}`).tooltip('워크스페이스 통합 챗룸').h(24).px(8).gap(4).flex_shrink(0)
        .items_center().rounded(6).cursor_pointer()
        .bg(isRoom ? t.selected : t.raised).border(1).border_color(isRoom ? t.accent : alpha(t.border, 0.75))
        .text_size(10.5).font_semibold().text_color(isRoom ? t.foreground : t.muted)
        .hover((st) => st.bg(isRoom ? t.selected : t.hover).border_color(t.accent))
        .on_click((_ev, cx) => { cx.stop_propagation(); selectWorkspaceTab({ ...tabDeps, item: null, cx }); })
        .child(div().text_size(11).font_semibold().text_color(isRoom ? t.accent : t.muted).child('#'))
        .child('챗룸')
    ))
    .child(div().w(1).h(14).flex_shrink(0).bg(t.border))
    .child(h_flex().id(`ws-tab-strip-${paneId}`).flex_1().min_w(0).h(26).pr(2).gap(4).items_center().overflow_x_scroll()
      .children(mainSessions.map((s) => {
        const p = personaMap.get(s.address), acc = personaAccentColor(p?.colorIdx, t);
        const active = !isRoom && (target.address === s.address || target.parentAddress === s.address);
        const label = p?.displayName || s.name || bareAddr(s.address);
        const roleSub = p?.role && p.role !== p?.runtime ? p.role : '';
        const childCount = subCounts.get(s.address) || s.subCount || 0;
        return h_flex().id(`ws-tab-${paneId}-${s.address}`).tooltip(`${label} 탭 선택`)
          .h(24).pl(3).pr(7).gap(4).flex_shrink(0).items_center().rounded(6).cursor_pointer()
          .bg(active ? alpha(acc, 0.2) : t.raised).border(1).border_color(active ? acc : alpha(t.border, 0.75))
          .hover((st) => st.bg(active ? alpha(acc, 0.24) : t.hover).border_color(acc))
          .on_click((_ev, cx) => { cx.stop_propagation(); selectWorkspaceTab({ ...tabDeps, item: s, cx }); })
          .child(personaAvatar(p, s.status, t, { size: 17, showPresence: true, bgCutout: t.chrome }))
          .child(div().max_w(96).truncate().text_size(10.5).font_semibold().text_color(active ? acc : t.foreground).child(label))
          .when(Boolean(roleSub), (r) => r.child(div().max_w(52).truncate().text_size(9).text_color(t.muted).child(roleSub)))
          .when(childCount > 0, (r) => r.child(div().px(4).py(1).rounded(4).bg(alpha(acc, 0.16)).text_size(8.5).font_semibold().text_color(acc).child(`↳${childCount}`)));
      })))
    .when(Boolean(isRoom && feed && (feed.reportCount > 0 || curFilter === 'reports')), (e) => e.child(filterPill('reports', feed.reportCount > 0 ? `리포트 ${feed.reportCount}` : '리포트')))
    .when(Boolean(isRoom && feed && feed.approvalCount > 0), (e) => e.child(filterPill('approvals', `승인대기 ${feed.approvalCount}`, true)))
    .when(Boolean(isRoom), (e) => e.child(
      h_flex().id(`room-members-btn-${paneId}`).tooltip('워크스페이스 멤버 목록').h(22).px(7).gap(4).rounded(5).cursor_pointer().flex_shrink(0).items_center()
        .bg(t.raised).border(1).border_color(alpha(t.border, 0.75)).text_size(9.5).font_semibold().text_color(t.muted)
        .hover((st) => st.bg(t.hover).border_color(t.accent).text_color(t.foreground))
        .on_click((_e, cx) => { cx.stop_propagation(); openRightPanel('members', { shared, setShared, run, openOverlay, closeOverlay, layout }); cx.notify(); })
        .child(uiIcon('bot', 10, t.accent)).child(`${mainSessions.length}`)
    ));
};
