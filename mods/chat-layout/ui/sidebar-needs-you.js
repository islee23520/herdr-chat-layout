import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { emitFeedPulse } from '../lib/feed-sync.js';
import { alpha, semanticTokens } from '../lib/format.js';
import { cleanSpaceLabel, resolveAgentDetail } from '../lib/sidebar-herdr-model.js';
import { dot } from './primitives.js';

const MAX_NEEDS_YOU_ROWS = 4;

export const renderNeedsYouSection = ({
  view,
  t,
  blockedAgents = [],
  paneMap = new Map(),
  liveTerminals = [],
  activeTarget = null,
  doriSelected = false,
}) => {
  if (!Array.isArray(blockedAgents) || blockedAgents.length === 0) return null;
  const sem = semanticTokens(t);
  const termByAddr = new Map();
  for (const tm of liveTerminals) if (tm?.address) termByAddr.set(tm.address, tm);
  const activeAddr = !doriSelected && !activeTarget?.isRoom ? (activeTarget?.address || '') : '';
  const shown = blockedAgents.slice(0, MAX_NEEDS_YOU_ROWS);

  return v_flex().id('sec-needs-you').w_full().min_w(0).overflow_hidden().mt(4).mb(2)
    .child(h_flex().id('sec-needs-you-hdr').h(22).px(12).gap(6).items_center().min_w(0)
      .child(div().text_size(10).font_semibold().text_color(t.dim).child('NEEDS YOU'))
      .child(div().flex_1())
      .child(h_flex().id('sec-needs-you-count').h(16).min_w(16).px(5).rounded(99).flex_shrink(0).items_center().justify_center()
        .bg(sem.blocked).text_size(9.5).font_bold().text_color('#ffffff')
        .child(String(blockedAgents.length))))
    .children(shown.map((a) => {
      const on = activeAddr === a.address;
      const pane = a.pane ? paneMap.get(a.pane) : null;
      const spaceName = cleanSpaceLabel(a.space_name || '');
      const detail = resolveAgentDetail(a, paneMap, termByAddr);
      const machine = a.address?.includes('/') ? a.address.split('/')[0] : null;
      const title = spaceName ? `#${spaceName}` : detail;
      const cue = (spaceName && detail && detail.toLowerCase() !== spaceName.toLowerCase()) ? detail : '승인 · 응답 대기';
      const tip = [title, cue, machine || 'local'].filter(Boolean).join(' · ');
      return h_flex().id(`sb-needs-${a.address}`).tooltip(tip).mx(6).mt(1).px(8).py(5).gap(7).items_center().min_w(0).overflow_hidden().rounded(7).cursor_pointer()
        .bg(on ? alpha(t.foreground, 0.09) : alpha(sem.blocked, 0.06))
        .hover((st) => st.bg(on ? alpha(t.foreground, 0.1) : alpha(sem.blocked, 0.12)))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          view.selectItem({
            address: a.address,
            machine,
            cwd: pane?.cwd || '',
            spaceId: a.space,
            tabId: a.tab,
            paneId: a.pane,
            name: detail,
            spaceName: spaceName || detail,
            program: a.program,
            status: a.status,
            isAgent: true,
          }, false, cx);
          emitFeedPulse(a.address, { focus: true });
        })
        .child(dot('blocked', t, 6))
        .child(v_flex().flex_1().min_w(0).overflow_hidden().gap(1)
          .child(h_flex().w_full().min_w(0).gap(5).items_center()
            .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_semibold().text_color(t.foreground).child(title))
            .child(div().flex_shrink(0).text_size(9.5).font_medium().text_color(sem.blocked).child('대기')))
          .child(div().w_full().min_w(0).truncate().text_size(10).text_color(t.dim).child(cue)));
    }));
};
