import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { openOverlay } from 'herdr';
import { alpha, semanticTokens } from '../lib/format.js';
import {
  isNotificationsOn, isSoundsOn, isVerboseOn,
  setAllAlertsCAS, toggleNotificationsMode, toggleSoundsCAS, toggleVerboseMode,
} from '../lib/settings-store.js';
import { uiIcon } from './primitives.js';

export const renderTopAlertsBtn = ({ t, compact = false, tight = false, own }) => {
  const notifOn = isNotificationsOn();
  const soundOn = isSoundsOn();
  const anyOn = notifOn || soundOn;
  const mutedAll = !notifOn && !soundOn;
  const label = mutedAll ? '음소거' : (notifOn && soundOn ? '알림' : (notifOn ? '팝업' : '소리'));
  const tip = `알림 · 소리 설정 (팝업 ${notifOn ? 'ON' : 'OFF'} · 소리 ${soundOn ? 'ON' : 'OFF'})`;
  const btn = h_flex().id('top-alerts-btn').tooltip(tip)
    .h(26).px(compact ? 6 : 8).gap(4).flex_shrink(0).items_center().rounded(6).cursor_pointer()
    .bg(mutedAll ? alpha(t.raised, 0.7) : '#00000000')
    .hover((st) => st.bg(t.hover))
    .on_click(() => openOverlay({
      mod: 'chat-layout',
      props: { role: 'switcher', tab: 'alerts' },
      kind: 'popup',
      width: 340,
      height: 360,
    }))
    .child(uiIcon(anyOn ? 'bell' : 'bell-off', 12, anyOn ? t.accent : t.dim))
    .when(!tight, (e) => e.child(div().text_size(11.5).font_medium().text_color(anyOn ? t.muted : t.dim).child(label)));
  return typeof own === 'function' ? own(btn) : btn;
};

const toggleRow = ({ id, iconName, title, desc, on, t, onClick }) =>
  h_flex().id(id).px(10).py(9).gap(10).items_center().rounded(8).cursor_pointer()
    .bg(t.surface).border(1).border_color(on ? alpha(t.accent, 0.45) : t.border)
    .hover((st) => st.bg(t.hover).border_color(t.accent))
    .on_click(onClick)
    .child(h_flex().size(28).rounded(7).flex_shrink(0).items_center().justify_center()
      .bg(on ? alpha(t.accent, 0.16) : t.raised)
      .child(uiIcon(iconName, 13, on ? t.accent : t.dim)))
    .child(v_flex().flex_1().min_w(0).gap(1)
      .child(div().text_size(12).font_semibold().text_color(t.foreground).truncate().child(title))
      .child(div().text_size(10).text_color(t.dim).truncate().child(desc)))
    .child(h_flex().h(24).px(9).rounded(99).flex_shrink(0).items_center().justify_center()
      .bg(on ? alpha(t.accent, 0.22) : t.raised)
      .border(1).border_color(on ? t.accent : t.border)
      .text_size(10).font_semibold().text_color(on ? t.accent : t.muted)
      .child(on ? 'ON' : 'OFF'));

export const renderAlertsSettings = ({ t }) => {
  const sem = semanticTokens(t);
  const notifOn = isNotificationsOn();
  const soundOn = isSoundsOn();
  const verboseOn = isVerboseOn();
  const anyOn = notifOn || soundOn;

  return v_flex().id('sw-alerts-scroll').flex_1().min_h(0).overflow_y_scrollbar().p(12).gap(8)
    .child(h_flex().id('sw-alerts-master').px(10).py(9).gap(10).items_center().rounded(9).cursor_pointer()
      .bg(anyOn ? alpha(t.accent, 0.12) : alpha(sem.blocked, 0.1))
      .border(1).border_color(anyOn ? alpha(t.accent, 0.5) : alpha(sem.blocked, 0.4))
      .hover((st) => st.bg(anyOn ? alpha(t.accent, 0.18) : alpha(sem.blocked, 0.16)))
      .on_click((_e, cx) => setAllAlertsCAS(!anyOn, cx))
      .child(uiIcon(anyOn ? 'bell' : 'bell-off', 15, anyOn ? t.accent : sem.blocked))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().text_size(12).font_bold().text_color(t.foreground).child(anyOn ? '알림 · 소리 모두 끄기' : '알림 · 소리 모두 켜기'))
        .child(div().text_size(10).text_color(t.muted).child(anyOn ? '팝업과 소리를 한 번에 음소거합니다' : '현재 모든 알림과 소리가 꺼져 있습니다')))
      .child(h_flex().h(24).px(9).rounded(6).flex_shrink(0).items_center().justify_center()
        .bg(t.raised).border(1).border_color(t.border)
        .text_size(10).font_semibold().text_color(anyOn ? t.foreground : t.accent)
        .child(anyOn ? '전체 끄기' : '전체 켜기')))
    .child(div().px(2).pt(4).text_size(10).font_semibold().text_color(t.muted).child('INDIVIDUAL CONTROLS'))
    .child(toggleRow({
      id: 'sw-tg-notif', iconName: notifOn ? 'bell' : 'bell-off',
      title: '허더 토스트 알림 팝업',
      desc: '응답 완료·대기 팝업 알림 (연결된 머신 동기화)',
      on: notifOn, t,
      onClick: (_e, cx) => toggleNotificationsMode(cx),
    }))
    .child(toggleRow({
      id: 'sw-tg-sounds', iconName: soundOn ? 'bell' : 'bell-off',
      title: '허더 알림 소리',
      desc: '완료·승인 대기 효과음 (연결된 머신 동기화)',
      on: soundOn, t,
      onClick: (_e, cx) => toggleSoundsCAS(cx),
    }))
    .child(toggleRow({
      id: 'sw-tg-verbose', iconName: 'terminal',
      title: '도구 호출 상세 (Verbose)',
      desc: '응답 중 실행 중인 툴·명령 상세 표시',
      on: verboseOn, t,
      onClick: (_e, cx) => toggleVerboseMode(cx),
    }))
    .child(div().px(4).pt(2).text_size(10).text_color(t.dim)
      .child('변경 시 로컬 및 연결된 HC 머신 설정에 자동 반영됩니다.'));
};
