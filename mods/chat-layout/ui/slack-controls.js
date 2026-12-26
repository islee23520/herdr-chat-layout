import { div } from 'gpui-kit';
import { h_flex } from 'gpui-base';
import { alpha, semanticTokens } from '../lib/format.js';
import { readSlackSummary, toggleSlackPane } from '../lib/slack-panel.js';
import { uiIcon } from './primitives.js';

const slackDotColor = (info, sem, t) => {
  if (info.unread > 0) return sem.blocked;
  if (info.live) return sem.done;
  if (info.reconnecting) return sem.working;
  return info.needsSetup ? t.dim : '';
};

const slackTip = (info) => {
  const base = info.open ? 'Slack 앱 패널 닫기' : 'Slack 앱 패널 열기';
  if (info.live && info.team) return `${base} (${info.team} · live${info.unread ? ` · 미읽음 ${info.unread}` : ''})`;
  if (info.reconnecting) return `${base} (재연결 중…)`;
  if (info.needsSetup) return `${base} (초기 토큰 연결 필요)`;
  return base;
};

export const renderTopSlackBtn = ({ t, compact = false, deps, isDori = false, own = (el) => el }) => {
  const info = readSlackSummary(deps);
  if (!info.installed) return null;
  const sem = semanticTokens(t);
  const dotCol = slackDotColor(info, sem, t);
  return own(
    h_flex().id('top-slack-btn').tooltip(slackTip(info)).relative().h(26).px(compact ? 6 : 8).gap(4).flex_shrink(0).items_center().justify_center().rounded(6).cursor_pointer()
      .bg(info.open ? t.selected : '#00000000')
      .border(1).border_color(info.open ? alpha(t.accent, 0.7) : '#00000000')
      .text_size(11.5).font_medium().text_color(info.open ? t.foreground : t.muted)
      .hover((st) => st.bg(info.open ? t.selected : t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { toggleSlackPane(deps, { isDori }); cx?.notify?.(); })
      .child(uiIcon('message', 12, info.open ? t.accent : t.muted))
      .when(!compact, (e) => e.child('Slack'))
      .when(info.unread > 0, (e) => e.child(
        div().px(4).h(15).rounded(99).bg(sem.blocked).text_size(9).font_semibold().text_color('#ffffff')
          .child(info.unread > 99 ? '99+' : String(info.unread))
      ))
      .when(info.unread === 0 && Boolean(dotCol), (e) => e.child(
        div().absolute().top(3).right(3).size(6).rounded(99).bg(dotCol)
      ))
  );
};

export const renderDoriSlackBtn = ({ t, deps }) => {
  const info = readSlackSummary(deps);
  if (!info.installed) return null;
  const sem = semanticTokens(t);
  const dotCol = slackDotColor(info, sem, t);
  const label = info.unread > 0 ? `Slack ${info.unread > 99 ? '99+' : info.unread}` : 'Slack 앱';
  return h_flex().id('dori-hdr-slack-btn').tooltip(slackTip(info)).h(26).px(7).gap(4).items_center().rounded(6).cursor_pointer().flex_shrink(0)
    .bg(info.open ? alpha(t.accent, 0.2) : t.raised)
    .border(1).border_color(info.open ? t.accent : (info.unread > 0 ? alpha(sem.blocked, 0.7) : alpha(t.border, 0.8)))
    .hover((st) => st.bg(info.open ? alpha(t.accent, 0.26) : t.hover).border_color(t.accent))
    .on_click((_ev, cx) => { cx?.stop_propagation?.(); toggleSlackPane(deps, { isDori: true }); cx?.notify?.(); })
    .when(Boolean(dotCol), (e) => e.child(div().size(6).rounded(99).flex_shrink(0).bg(dotCol)))
    .when(!dotCol, (e) => e.child(uiIcon('message', 11, info.open ? t.accent : t.muted)))
    .child(div().text_size(10).font_semibold().text_color(info.open ? t.foreground : t.muted).child(label));
};
