import { div } from 'gpui-kit';
import { h_flex } from 'gpui-base';
import { appHome, exec, notify, setShared, shared, window as appWindow } from 'herdr';
import { alpha, semanticTokens } from '../lib/format.js';
import { readSlackSummary, toggleSlackPane } from '../lib/slack-panel.js';
import { WEB_MESSENGER_STATE_KEY, getWebMessengerMeta, launchWebMessengerDock } from '../lib/web-messenger.js';
import { uiIcon } from './primitives.js';

const openDirectMessenger = (cx) => {
  const st = shared(WEB_MESSENGER_STATE_KEY) || {};
  const svc = st.activeService || 'slack';
  const deps = { appHome, exec, platform: appWindow()?.platform || 'linux', setShared, shared, notify };
  cx?.spawn?.(async () => {
    await launchWebMessengerDock(svc, deps);
    cx.notify();
  });
};

export const renderTopSlackBtn = ({ t, compact = false, deps, isDori = false, own = (el) => el }) => {
  const info = readSlackSummary(deps);
  const wm = shared(WEB_MESSENGER_STATE_KEY) || {};
  const sem = semanticTokens(t);
  const useNative = info.installed && info.live;
  const active = useNative ? info.open : Boolean(wm.running);
  const activeLabel = wm.running && wm.activeService ? getWebMessengerMeta(wm.activeService).label : '메신저';
  const dotCol = info.unread > 0 ? sem.blocked : (active ? sem.done : '');
  const tip = useNative
    ? (info.open ? 'Slack 패널 닫기' : `Slack 패널 열기 (${info.team || 'live'})`)
    : 'Slack · Discord · Telegram 공식 웹 로그인 독 열기 (앱 생성·토큰 불필요)';
  return own(
    h_flex().id('top-slack-btn').tooltip(tip).relative().h(26).px(compact ? 6 : 8).gap(4).flex_shrink(0).items_center().justify_center().rounded(6).cursor_pointer()
      .bg(active ? t.selected : '#00000000')
      .border(1).border_color(active ? alpha(t.accent, 0.7) : '#00000000')
      .text_size(11.5).font_medium().text_color(active ? t.foreground : t.muted)
      .hover((st) => st.bg(active ? t.selected : t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        if (useNative) { toggleSlackPane(deps, { isDori }); cx?.notify?.(); }
        else openDirectMessenger(cx);
      })
      .child(uiIcon('message', 12, active ? t.accent : t.muted))
      .when(!compact, (e) => e.child(useNative ? 'Slack' : activeLabel))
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
  const wm = shared(WEB_MESSENGER_STATE_KEY) || {};
  const sem = semanticTokens(t);
  const useNative = info.installed && info.live;
  const active = useNative ? info.open : Boolean(wm.running);
  const dotCol = info.unread > 0 ? sem.blocked : (active ? sem.done : '');
  const label = info.unread > 0
    ? `Slack ${info.unread > 99 ? '99+' : info.unread}`
    : (wm.running && wm.activeService ? `${getWebMessengerMeta(wm.activeService).label} Web` : '웹 메신저');
  return h_flex().id('dori-hdr-slack-btn').tooltip('Slack · Discord · Telegram 본인 계정 로그인 독 열기').h(26).px(7).gap(4).items_center().rounded(6).cursor_pointer().flex_shrink(0)
    .bg(active ? alpha(t.accent, 0.2) : t.raised)
    .border(1).border_color(active ? t.accent : (info.unread > 0 ? alpha(sem.blocked, 0.7) : alpha(t.border, 0.8)))
    .hover((st) => st.bg(active ? alpha(t.accent, 0.26) : t.hover).border_color(t.accent))
    .on_click((_ev, cx) => {
      cx?.stop_propagation?.();
      if (useNative) { toggleSlackPane(deps, { isDori: true }); cx?.notify?.(); }
      else openDirectMessenger(cx);
    })
    .when(Boolean(dotCol), (e) => e.child(div().size(6).rounded(99).flex_shrink(0).bg(dotCol)))
    .when(!dotCol, (e) => e.child(uiIcon('globe', 11, active ? t.accent : t.muted)))
    .child(div().text_size(10).font_semibold().text_color(active ? t.foreground : t.muted).child(label));
};
