import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { appHome, exec, notify, readTextFile, setShared, shared, window as appWindow } from 'herdr';
import { SIDEBAR_PANEL_KEY } from '../lib/channels.js';
import { alpha, semanticTokens } from '../lib/format.js';
import {
  WEB_MESSENGER_ORDER,
  WEB_MESSENGER_STATE_KEY,
  getWebMessengerMeta,
  launchWebMessengerDock,
  pullWebMessengerQuote,
} from '../lib/web-messenger.js';
import { miniAct, sendDoriFeedAction } from './dori-slack-cards.js';
import { badge, dot, uiIcon } from './primitives.js';

const platformName = () => appWindow()?.platform || 'linux';

export const renderWebMessengerQuickStrip = (service, t, cx = null) => {
  const st = shared(WEB_MESSENGER_STATE_KEY) || {};
  const meta = getWebMessengerMeta(service);
  const live = Boolean(st.running && st.activeService === meta.id);
  const deps = { appHome, exec, readTextFile, platform: platformName(), setShared, shared, notify };
  return h_flex().w_full().min_w(0).px(8).py(6).gap(5).items_center().rounded(8)
    .bg(t.surface).border(1).border_color(live ? alpha(t.accent, 0.55) : t.border)
    .child(dot(live ? 'done' : 'idle', t))
    .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.muted).child(meta.host))
    .child(miniAct(`wm-open-${meta.id}`, live ? '웹 독 포커스' : `${meta.label} Web 열기`, true, t, (_ev, nextCx) => {
      const c = nextCx || cx;
      c?.spawn?.(async () => { await launchWebMessengerDock(meta.id, deps); c.notify(); });
    }, 'globe'))
    .child(miniAct(`wm-quote-${meta.id}`, '← Direct 인용', false, t, (_ev, nextCx) => {
      const c = nextCx || cx;
      c?.spawn?.(async () => {
        const res = await pullWebMessengerQuote(meta.id, deps);
        if (res.ok && res.formatted) sendDoriFeedAction({ kind: 'quote-text', text: res.formatted });
        c.notify();
      });
    }, 'corner-up-right'));
};

export const renderWebMessengerPanel = (view, service, t, cx = null) => {
  const sem = semanticTokens(t);
  const meta = getWebMessengerMeta(service);
  const st = shared(WEB_MESSENGER_STATE_KEY) || {};
  const isLive = Boolean(st.running && st.activeService === meta.id);
  const deps = { appHome, exec, readTextFile, platform: platformName(), setShared, shared, notify };

  const triggerOpen = (svc, nextCx) => {
    const c = nextCx || cx;
    view.webMsgBusy = svc;
    c?.notify?.();
    c?.spawn?.(async () => {
      try { await launchWebMessengerDock(svc, deps); }
      finally { view.webMsgBusy = ''; c.notify(); }
    });
  };

  const triggerQuote = (nextCx) => {
    const c = nextCx || cx;
    c?.spawn?.(async () => {
      const res = await pullWebMessengerQuote(meta.id, deps);
      if (res.ok && res.formatted) {
        sendDoriFeedAction({ kind: 'quote-text', text: res.formatted });
        notify?.(`${meta.label} 메시지를 Direct 입력창에 인용했습니다.`);
      }
      c.notify();
    });
  };

  const modeLabel = st.mode === 'qt-dock'
    ? 'Gild Chromium WebView 독 (영구 로그인)'
    : (st.mode === 'browser-app' ? '브라우저 앱 창 (영구 프로필)' : '공식 웹 세션 · 원클릭 실행');

  return v_flex().w_full().min_w(0).p(10).gap(9)
    .child(v_flex().w_full().min_w(0).p(9).gap(7).rounded(8).bg(t.surface).border(1).border_color(t.border)
      .child(h_flex().w_full().min_w(0).gap(6).items_center()
        .child(dot(isLive ? 'done' : 'idle', t))
        .child(div().text_size(11.5).font_semibold().text_color(t.foreground).child(`${meta.label} Web`))
        .child(badge(meta.host, t, false))
        .child(div().flex_1())
        .child(miniAct(`wm-hdr-quote-${meta.id}`, '← Direct로 인용', true, t, (_e, nCx) => triggerQuote(nCx), 'corner-up-right')))
      .child(div().text_size(10.5).text_color(t.muted).child(meta.desc))
      .child(div().text_size(10).text_color(sem.subtleText).child(modeLabel))
      .child(h_flex().w_full().gap(6).items_center().flex_wrap()
        .child(h_flex().id(`wm-launch-${meta.id}`).h(30).px(11).gap(6).rounded(7).items_center().justify_center().cursor_pointer()
          .bg(alpha(t.accent, 0.18)).border(1).border_color(t.accent)
          .text_size(11).font_semibold().text_color(t.foreground)
          .hover((s) => s.bg(alpha(t.accent, 0.28)))
          .on_click((_e, nCx) => triggerOpen(meta.id, nCx))
          .child(uiIcon('globe', 12, t.accent))
          .child(view.webMsgBusy === meta.id ? '여는 중…' : (isLive ? `${meta.label} 독 앞으로 가져오기` : `${meta.label} Web 독 열기`)))
        .child(miniAct(`wm-pull-clip-${meta.id}`, '선택/복사글 인용', false, t, (_e, nCx) => triggerQuote(nCx), 'copy'))))
    .child(v_flex().w_full().min_w(0).p(9).gap(6).rounded(8).bg(t.surface).border(1).border_color(t.border)
      .child(div().text_size(10).font_semibold().text_color(t.muted).child('통합 웹 메신저 전환 (1개의 영구 브라우저 독)'))
      .child(h_flex().w_full().gap(5).flex_wrap()
        .children(WEB_MESSENGER_ORDER.map((id) => {
          const item = getWebMessengerMeta(id);
          const active = st.running && st.activeService === id;
          return miniAct(`wm-sw-${id}`, active ? `${item.label} ●` : item.label, id === meta.id || active, t, (_e, nCx) => {
            if (id === 'slack') setShared(SIDEBAR_PANEL_KEY, 'slack');
            else setShared(SIDEBAR_PANEL_KEY, id);
            triggerOpen(id, nCx);
          }, 'message');
        }))))
    .when(Boolean(st.lastQuote?.preview), (e) => e.child(
      v_flex().w_full().min_w(0).p(9).gap(5).rounded(8).bg(t.surface).border(1).border_color(alpha(t.accent, 0.45))
        .child(h_flex().w_full().gap(5).items_center()
          .child(uiIcon('corner-up-right', 11, t.accent))
          .child(div().text_size(10).font_semibold().text_color(t.accent).child(`최근 Direct 인용 · ${getWebMessengerMeta(st.lastQuote.service).label}`))
          .child(div().flex_1()))
        .child(div().text_size(10.5).text_color(t.foreground).child(st.lastQuote.preview))
    ))
    .child(v_flex().w_full().min_w(0).p(9).gap(4).rounded(8).bg(alpha(t.surface, 0.6)).border(1).border_color(alpha(t.border, 0.7))
      .child(div().text_size(10).font_semibold().text_color(t.muted).child('사용 방법'))
      .child(div().text_size(10.5).text_color(sem.subtleText).child('1. 위 버튼으로 Slack · Discord · Telegram 공식 웹 세션을 엽니다(1회 로그인 후 영구 유지).'))
      .child(div().text_size(10.5).text_color(sem.subtleText).child('2. 메신저에서 텍스트를 드래그하거나 복사한 뒤 “← Direct로 인용”을 누르면 중앙 Gild Direct 입력창에 바로 들어갑니다.')));
};
