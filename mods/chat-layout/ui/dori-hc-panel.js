import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { run, setShared } from 'herdr';
import { SIDEBAR_PANEL_KEY } from '../lib/channels.js';
import { ensureDoriHcScreenLoaded, openHcSessionInChat } from '../lib/dori-hc-actions.js';
import { formatDoriHcStatusMeta } from '../lib/dori-hc-sessions.js';
import { alpha, semanticTokens, shortTimeHHMM } from '../lib/format.js';
import { isSectionCollapsed, toggleSectionCollapsed } from '../lib/overview-state.js';
import { renderDoriHcDetail } from './dori-hc-detail.js';
import { ensureDoriSidebarFeed, miniAct, sendDoriFeedAction } from './dori-slack-cards.js';
import { badge, dot, reloadBtn, uiIcon } from './primitives.js';

const MAX_RENDERED_SESSIONS = 30;

const toneColor = (tone, sem, t) =>
  (tone === 'blocked' ? sem.blocked : (tone === 'working' ? sem.working : (tone === 'done' ? sem.done : (tone === 'info' ? sem.info : t.muted))));

const semPill = (label, color) =>
  h_flex().h(18).px(5).rounded(4).flex_shrink(0).items_center().justify_center()
    .bg(alpha(color, 0.16)).border(1).border_color(alpha(color, 0.4))
    .text_size(9.5).font_semibold().text_color(color).child(label);

const openSessionDetail = (view, session, cx) => {
  view.doriHcSelectedAddr = session.address || session.id;
  view.doriHcLastError = '';
  setShared(SIDEBAR_PANEL_KEY, 'hc');
  if (session.live && session.address) ensureDoriHcScreenLoaded(view, session.address, cx, false);
  cx.notify();
};

const renderSessionCard = (view, s, idx, t, sem) => {
  const meta = formatDoriHcStatusMeta(s.effectiveStatus);
  const stColor = toneColor(meta.tone, sem, t);
  const roleTag = s.roleLabel || (s.kind === 'role' ? '코어' : (s.kind === 'child' ? '하위 워커' : '작업 레인'));
  const killKey = s.address ? `dori-hc-kill-${s.address}` : '';
  const killing = killKey ? view.isConfirming(killKey) : false;
  const hhmm = shortTimeHHMM(s.updatedAt || s.openedAt);
  const borderCol = s.effectiveStatus === 'blocked'
    ? alpha(sem.blocked, 0.55)
    : (s.effectiveStatus === 'working' ? alpha(sem.working, 0.45) : t.border);
  const showProgress = Boolean(s.progressPreview && s.progressPreview !== s.responsibility);

  return v_flex().id(`dori-hc-card-${idx}`).w_full().min_w(0).p(8).gap(5).rounded(7).cursor_pointer()
    .bg(t.surface).border(1).border_color(borderCol)
    .hover((st) => st.bg(t.hover).border_color(t.accent))
    .on_click((_ev, nextCx) => openSessionDetail(view, s, nextCx))
    .child(h_flex().w_full().min_w(0).gap(5).items_center()
      .child(dot(meta.dot, t))
      .child(badge(roleTag, t, s.kind !== 'closed'))
      .child(div().flex_1().min_w(0).truncate().text_size(11).font_semibold().text_color(t.foreground).child(s.title || s.key))
      .when(Boolean(s.shortAddr), (e) => e.child(badge(s.shortAddr, t, false)))
      .when(Boolean(s.live && s.address && s.kind !== 'role'), (e) => e.child(
        h_flex().id(`dori-hc-kill-btn-${idx}`).h(20).px(4).rounded(4).items_center().justify_center().cursor_pointer()
          .bg(killing ? alpha(sem.blocked, 0.22) : '#00000000')
          .text_size(9.5).text_color(killing ? sem.blocked : t.muted)
          .hover((st) => st.bg(alpha(sem.blocked, 0.18)).text_color(sem.blocked))
          .on_click((_ev, nextCx) => {
            nextCx.stop_propagation();
            view.requestClose(killKey, () => run('terminal.kill', { terminal: s.address }), nextCx);
          })
          .child(killing ? '종료?' : uiIcon('x', 10.5, t.muted))
      )))
    .when(Boolean(s.responsibility), (e) => e.child(
      h_flex().w_full().min_w(0).gap(4).items_center()
        .child(div().flex_shrink(0).text_size(9.5).font_semibold().text_color(t.accent).child('담당'))
        .child(div().flex_1().min_w(0).truncate().text_size(10).text_color(t.foreground).child(s.responsibility))
    ))
    .child(h_flex().w_full().min_w(0).gap(4).flex_wrap().items_center()
      .child(semPill(meta.label, stColor))
      .when(Boolean(s.agent), (e) => e.child(badge(s.agent, t, false)))
      .when(Boolean(s.model), (e) => e.child(badge(s.model, t, false)))
      .when(s.turn != null && s.turn > 0, (e) => e.child(badge(`t${s.turn}`, t, false)))
      .when(s.checkpointCount > 0, (e) => e.child(badge(`CP ${s.checkpointCount}`, t, false)))
      .when(Boolean(s.folder), (e) => e.child(div().min_w(0).truncate().text_size(9.5).text_color(sem.subtleText).child(s.folder)))
      .child(div().flex_1())
      .when(Boolean(hhmm), (e) => e.child(div().text_size(9).text_color(sem.subtleText).child(hhmm))))
    .when(showProgress, (e) => e.child(
      div().w_full().min_w(0).truncate().text_size(9.5).text_color(t.muted).child(s.progressPreview)
    ))
    .when(Boolean(s.live && s.address), (e) => e.child(
      h_flex().w_full().min_w(0).pt(2).gap(4).flex_wrap().items_center()
        .child(miniAct(`dori-hc-chat-${idx}`, '채팅 열기', true, t, (_ev, nextCx) => {
          nextCx.stop_propagation();
          openHcSessionInChat(s.address);
        }, 'message'))
        .child(miniAct(`dori-hc-bind-${idx}`, '직접 소통', false, t, (_ev, nextCx) => {
          nextCx.stop_propagation();
          sendDoriFeedAction({ kind: 'target-hc', session: s });
          openSessionDetail(view, s, nextCx);
        }, 'terminal'))
        .child(miniAct(`dori-hc-peek-${idx}`, 'Peek', false, t, (_ev, nextCx) => {
          nextCx.stop_propagation();
          run('terminal.peek', { terminal: s.address });
        }, 'corner-up-right'))
    ));
};

export const renderDoriOverviewHcCard = (view, insp, hcState, t) => {
  const sem = semanticTokens(t);
  const c = hcState?.counts || { activeCount: 0, workingCount: 0, blockedCount: 0, roleCount: 0 };
  const topActive = (hcState?.active || []).slice(0, 5);
  const roles = hcState?.roles || [];
  const collapsed = isSectionCollapsed(view, 'dori-hc', Boolean(hcState?.searching));

  return v_flex().w_full().min_w(0).p(9).gap(6).rounded(8).bg(t.surface).border(1)
    .border_color(c.blockedCount > 0 ? alpha(sem.blocked, 0.55) : (c.workingCount > 0 ? alpha(sem.working, 0.45) : t.border))
    .child(h_flex().id('ov-sec-dori-hc').w_full().min_w(0).gap(5).items_center().flex_wrap().cursor_pointer()
      .on_click((_ev, nextCx) => { toggleSectionCollapsed(view, 'dori-hc'); nextCx.notify(); })
      .child(uiIcon(collapsed ? 'chevron-right' : 'chevron-down', 11, t.muted))
      .child(uiIcon('terminal', 12, t.accent))
      .child(div().text_size(10).font_semibold().text_color(t.muted).child('열린 HC 세션'))
      .when(c.blockedCount > 0, (e) => e.child(semPill(`대기 ${c.blockedCount}`, sem.blocked)))
      .when(c.workingCount > 0, (e) => e.child(semPill(`응답 중 ${c.workingCount}`, sem.working)))
      .when(c.activeCount > 0, (e) => e.child(badge(`${c.activeCount}`, t, false)))
      .child(div().flex_1())
      .child(miniAct('dori-ov-go-hc', 'HC 탭', true, t, (_ev, nextCx) => {
        nextCx.stop_propagation?.();
        view.doriHcSelectedAddr = '';
        setShared(SIDEBAR_PANEL_KEY, 'hc');
        nextCx.notify();
      }, 'chevron-right')))
    .when(!collapsed, (body) => body
    .when(topActive.length === 0, (e) => e.child(
      div().text_size(10.5).text_color(sem.subtleText)
        .child(hcState?.searching ? '일치하는 HC 세션이 없습니다.' : '활성화된 도리 HC 세션이 없습니다.')
    ))
    .children(topActive.map((s, idx) => {
      const meta = formatDoriHcStatusMeta(s.effectiveStatus);
      const stColor = toneColor(meta.tone, sem, t);
      return v_flex().id(`dori-ov-hc-${idx}`).w_full().min_w(0).px(7).py(5).gap(3).rounded(6).cursor_pointer()
        .bg(t.raised).border(1).border_color(alpha(t.border, 0.7))
        .hover((st) => st.bg(t.hover).border_color(t.accent))
        .on_click((_ev, nextCx) => openSessionDetail(view, s, nextCx))
        .child(h_flex().w_full().min_w(0).gap(5).items_center()
          .child(dot(meta.dot, t))
          .child(div().flex_1().min_w(0).truncate().text_size(10.5).font_semibold().text_color(t.foreground).child(s.title || s.key))
          .when(Boolean(s.roleLabel), (x) => x.child(badge(s.roleLabel, t, false).max_w(68).truncate()))
          .child(semPill(meta.label, stColor))
          .when(Boolean(s.shortAddr), (x) => x.child(badge(s.shortAddr, t, false)))
          .when(Boolean(s.live && s.address), (x) => x
            .child(h_flex().id(`dori-ov-hc-chat-${idx}`).size(18).rounded(4).items_center().justify_center().cursor_pointer()
              .hover((st) => st.bg(t.selected))
              .on_click((_ev, nextCx) => { nextCx.stop_propagation(); openHcSessionInChat(s.address); })
              .child(uiIcon('message', 10, t.accent)))
            .child(h_flex().id(`dori-ov-hc-pk-${idx}`).size(18).rounded(4).items_center().justify_center().cursor_pointer()
              .hover((st) => st.bg(t.selected))
              .on_click((_ev, nextCx) => { nextCx.stop_propagation(); run('terminal.peek', { terminal: s.address }); })
              .child(uiIcon('corner-up-right', 10, t.muted)))))
        .when(Boolean(s.responsibility || s.progressPreview), (x) => x.child(
          div().w_full().min_w(0).truncate().text_size(9.5).text_color(sem.subtleText).child(s.responsibility || s.progressPreview)
        ));
    }))
    .when(c.activeCount > topActive.length, (e) => e.child(
      miniAct('dori-ov-hc-more', `+${c.activeCount - topActive.length}개 더 보기`, false, t, (_ev, nextCx) => {
        view.doriHcSelectedAddr = '';
        setShared(SIDEBAR_PANEL_KEY, 'hc');
        nextCx.notify();
      }, 'chevron-right').self_start()
    ))
    .when(roles.length > 0, (e) => e.child(
      h_flex().w_full().min_w(0).pt(3).gap(4).flex_wrap().items_center().border_t(1).border_color(alpha(t.border, 0.5))
        .child(div().text_size(9).font_semibold().text_color(sem.subtleText).child('코어'))
        .children(roles.map((r, ri) => {
          const rm = formatDoriHcStatusMeta(r.effectiveStatus);
          const roleDesc = r.roleLabel && r.roleLabel !== r.role ? ` · ${r.roleLabel}` : '';
          const extra = r.turn != null && r.turn > 0 ? ` · t${r.turn}` : '';
          return h_flex().id(`dori-ov-role-${ri}`).h(20).px(5).gap(4).rounded(4).cursor_pointer().items_center()
            .bg(t.raised).border(1).border_color(alpha(t.border, 0.7))
            .hover((st) => st.bg(t.hover).border_color(t.accent))
            .on_click((_ev, nextCx) => openSessionDetail(view, r, nextCx))
            .child(dot(rm.dot, t))
            .child(div().text_size(9.5).text_color(t.muted).child(`${r.role}${roleDesc}${extra}`));
        }))
    )));
};

export const renderDoriHcPanel = (view, insp, hcState, t, _query = '', cx = null) => {
  ensureDoriSidebarFeed(view, insp, cx, false);
  const sem = semanticTokens(t);
  const c = hcState?.counts || { activeCount: 0, workingCount: 0, blockedCount: 0, roleCount: 0, closedCount: 0, totalCount: 0 };
  const selectedKey = String(view.doriHcSelectedAddr || '');
  const selected = selectedKey ? (hcState?.all || []).find((x) => x.address === selectedKey || x.id === selectedKey) : null;
  if (selected) {
    return renderDoriHcDetail({
      view,
      session: selected,
      insp,
      t,
      cx,
      onBack: (nextCx) => { view.doriHcSelectedAddr = ''; view.doriHcLastError = ''; nextCx.notify(); },
    });
  }

  const filter = view.doriHcFilter || 'active';
  const rows = (hcState?.visible || []).slice(0, MAX_RENDERED_SESSIONS);

  return v_flex().w_full().min_w(0).p(10).gap(8)
    .child(v_flex().w_full().min_w(0).p(9).gap(6).rounded(8).bg(t.surface).border(1).border_color(t.border)
      .child(h_flex().w_full().min_w(0).gap(5).items_center().flex_wrap()
        .child(uiIcon('terminal', 12, t.accent))
        .child(div().text_size(10.5).font_semibold().text_color(t.foreground).child('도리 HC 세션'))
        .when(c.blockedCount > 0, (e) => e.child(semPill(`승인대기 ${c.blockedCount}`, sem.blocked)))
        .when(c.workingCount > 0, (e) => e.child(semPill(`응답 중 ${c.workingCount}`, sem.working)))
        .when(c.notDoneCount > 0, (e) => e.child(semPill(`미완료 ${c.notDoneCount}`, t.accent)))
        .when(c.doneLiveCount > 0, (e) => e.child(semPill(`완료 ${c.doneLiveCount}`, sem.done)))
        .child(div().flex_1())
        .child(reloadBtn('dori-hc-reload', Boolean(view.doriSbLoading), t, (_ev, nextCx) => ensureDoriSidebarFeed(view, insp, nextCx, true))))
      .child(h_flex().w_full().min_w(0).gap(4).flex_wrap().items_center()
        .child(miniAct('dori-hc-flt-active', `활성 (${c.activeCount})`, filter === 'active' && !hcState?.searching, t, (_ev, nextCx) => { view.doriHcFilter = 'active'; nextCx.notify(); }))
        .child(miniAct('dori-hc-flt-roles', `코어 (${c.roleCount})`, filter === 'roles' && !hcState?.searching, t, (_ev, nextCx) => { view.doriHcFilter = 'roles'; nextCx.notify(); }))
        .child(miniAct('dori-hc-flt-closed', `종료됨 (${c.closedCount})`, filter === 'closed' && !hcState?.searching, t, (_ev, nextCx) => { view.doriHcFilter = 'closed'; nextCx.notify(); }))
        .child(miniAct('dori-hc-flt-all', `전체 (${c.totalCount})`, filter === 'all' && !hcState?.searching, t, (_ev, nextCx) => { view.doriHcFilter = 'all'; nextCx.notify(); }))))
    .when(rows.length === 0, (e) => e.child(
      div().p(10).rounded(7).bg(t.surface).border(1).border_color(t.border).text_size(11).text_color(sem.subtleText)
        .child(hcState?.searching ? '일치하는 HC 세션이 없습니다.' : '표시할 도리 HC 세션이 없습니다.')
    ))
    .children(rows.map((s, idx) => renderSessionCard(view, s, idx, t, sem)));
};
