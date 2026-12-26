import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { shared } from 'herdr';
import { emitFeedPulse } from '../lib/feed-sync.js';
import { alpha, bareAddr } from '../lib/format.js';
import { PERSONAS_KEY } from '../lib/personas.js';
import { SESSION_DUTIES_KEY } from '../lib/session-duty.js';
import { resolvePaneLabel, summarizeMultiPaneMeta } from '../lib/sidebar-panes.js';
import { personaAccentColor, personaAvatar } from './persona-avatar.js';
import { dot, miniStatusTag, uiIcon } from './primitives.js';

export { resolvePaneLabel, summarizeMultiPaneMeta };

export const renderStackedAvatars = (mainSessions = [], t, bgCutout = null) => {
  const list = (Array.isArray(mainSessions) ? mainSessions : []).filter(Boolean).slice(0, 3);
  const personaStore = shared(PERSONAS_KEY);
  const dutyMap = shared(SESSION_DUTIES_KEY);
  const cutout = bgCutout || t.chrome;
  if (list.length <= 1) {
    const first = list[0] || {};
    const { persona } = resolvePaneLabel(first, personaStore, dutyMap);
    return personaAvatar(persona, first.status, t, { size: 26, showTool: false, bgCutout: cutout });
  }
  const avSize = 20;
  const step = list.length === 2 ? 12 : 9;
  const totalW = avSize + step * (list.length - 1);
  return div().relative().w(totalW).h(26).flex_shrink(0)
    .children(list.map((s, idx) => {
      const { persona } = resolvePaneLabel(s, personaStore, dutyMap);
      return div().absolute().left(idx * step).top(idx % 2 === 0 ? 1 : 4)
        .rounded(99).border(1.5).border_color(cutout)
        .child(personaAvatar(persona, s.status, t, {
          size: avSize,
          showPresence: idx === list.length - 1,
          showTool: false,
          bgCutout: cutout,
        }));
    }));
};

export const renderPaneExpandToggle = ({ id, count, expanded, active, t, onToggle }) => {
  const stop = (_e, cx) => cx.stop_propagation();
  return h_flex().id(id).tooltip(expanded ? '에이전트 페인 목록 접기' : '에이전트 페인 목록 펼치기')
    .h(18).px(5).gap(2).flex_shrink(0).rounded(5).items_center().justify_center().cursor_pointer()
    .bg(active ? alpha(t.accent, 0.2) : t.raised)
    .border(1).border_color(active ? alpha(t.accent, 0.5) : alpha(t.border, 0.75))
    .hover((st) => st.bg(t.hover).border_color(t.accent))
    .on_mouse_down('left', stop).on_mouse_up('left', stop)
    .on_click((_e, cx) => { cx.stop_propagation(); onToggle(cx); })
    .child(uiIcon(expanded ? 'chevron-down' : 'chevron-right', 9, active ? t.accent : t.muted))
    .child(div().text_size(9.5).font_semibold().text_color(active ? t.accent : t.muted).child(String(count)));
};

export const renderWorkspacePaneSubRows = ({
  view, item, mainSessions = [], activeTarget, doriSelected, t, narrow = false,
}) => {
  const list = (Array.isArray(mainSessions) ? mainSessions : []).filter((s) => s?.address);
  if (list.length < 2) return [];
  const personaStore = shared(PERSONAS_KEY);
  const dutyMap = shared(SESSION_DUTIES_KEY);
  const spaceId = item?.space?.id || '';
  return [
    v_flex().id(`pj-panes-${item.key}`).ml(18).mr(6).mb(4).pl(6).gap(1)
      .border_l(1).border_color(alpha(t.border, 0.7))
      .children(list.slice(0, 12).map((s) => {
        const { persona, name, role } = resolvePaneLabel(s, personaStore, dutyMap);
        const acc = personaAccentColor(persona?.colorIdx, t);
        const isSel = Boolean(!doriSelected && activeTarget && !activeTarget.isRoom
          && (activeTarget.address === s.address || activeTarget.parentAddress === s.address));
        const shortId = bareAddr(s.address);
        const detail = [role, shortId].filter(Boolean).join(' · ');
        const tag = !narrow ? miniStatusTag(s.status, t) : null;
        return h_flex().id(`pj-subpane-${item.key}-${s.address}`).h(30).px(6).gap(6).items_center().min_w(0).overflow_hidden().rounded(6).cursor_pointer()
          .bg(isSel ? alpha(acc, 0.16) : '#00000000')
          .border(1).border_color(isSel ? alpha(acc, 0.5) : '#00000000')
          .hover((st) => st.bg(isSel ? alpha(acc, 0.22) : t.hover))
          .on_mouse_down('right', (_e, cx) => {
            if (s.tabId) { cx.stop_propagation(); view.openMenu('tab', { id: s.tabId, space: spaceId }, cx); }
          })
          .on_click((_e, cx) => {
            cx.stop_propagation();
            view.selectItem(s, false, cx);
            emitFeedPulse(s.address, { focus: true });
          })
          .child(personaAvatar(persona, s.status, t, { size: 20, showPresence: false, showTool: false, bgCutout: isSel ? t.selected : t.chrome }))
          .child(div().min_w(0).max_w(90).truncate().text_size(11).font_semibold().text_color(isSel ? acc : t.foreground).child(name))
          .when(Boolean(detail), (e) => e.child(div().flex_1().min_w(0).truncate().text_size(9.5).text_color(t.dim).child(detail)))
          .when(!detail, (e) => e.child(div().flex_1().min_w(0)))
          .when(Boolean(tag), (e) => e.child(tag))
          .when(!tag, (e) => e.child(dot(s.status, t)));
      })),
  ];
};
