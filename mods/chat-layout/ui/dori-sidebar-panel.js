import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { appHome, exec, notify, setShared, shared, window as appWindow } from 'herdr';
import { ARTIFACT_KEY, DORI_FEED_KEY, SIDEBAR_PANEL_KEY } from '../lib/channels.js';
import { launchWebMessengerDock } from '../lib/web-messenger.js';
import { formatDoriSourceLabel } from '../lib/dori-state.js';
import { buildDoriSlackPanelState } from '../lib/dori-threads.js';
import { alpha, semanticTokens } from '../lib/format.js';
import { copyArtifactAddress } from '../lib/message-copy.js';
import { isSectionCollapsed, toggleSectionCollapsed } from '../lib/overview-state.js';
import { renderDoriOverviewHcCard } from './dori-hc-panel.js';
import {
  ensureDoriSidebarFeed, miniAct, renderSlackMsgCard, renderThreadRow, sendDoriFeedAction,
} from './dori-slack-cards.js';
import { badge, reloadBtn, uiIcon } from './primitives.js';
import { renderWebMessengerQuickStrip } from './web-messenger-panel.js';
import { openImageModal } from './viewers.js';

const statusBadge = (label, color) =>
  h_flex().h(18).px(6).rounded(4).flex_shrink(0).items_center().justify_center()
    .bg(alpha(color, 0.16)).border(1).border_color(alpha(color, 0.45))
    .text_size(9.5).font_semibold().text_color(color).child(label);

export const renderDoriOverviewPanel = (view, insp, artItems, t, query = '', cx = null, hcState = null) => {
  ensureDoriSidebarFeed(view, insp, cx, false);
  const sem = semanticTokens(t);
  const feed = shared(DORI_FEED_KEY) || {};
  const state = buildDoriSlackPanelState({
    turns: feed.turns || [],
    query,
    sourceFilter: 'external',
    labelFn: formatDoriSourceLabel,
  });
  const mediaList = artItems?.length ? artItems : state.artifacts;
  const hubTitle = insp?.label ? `${insp.label} 허브` : '메신저 허브';
  const totalTurns = (feed.turns || []).length;

  const thCol = isSectionCollapsed(view, 'dori-threads', state.searching);
  const msgCol = isSectionCollapsed(view, 'dori-msgs', state.searching);
  const medCol = isSectionCollapsed(view, 'dori-media', state.searching);

  return v_flex().w_full().min_w(0).p(10).gap(9)
    .child(v_flex().w_full().min_w(0).p(9).gap(6).rounded(8).bg(t.surface).border(1).border_color(t.border)
      .child(h_flex().w_full().min_w(0).gap(5).items_center()
        .child(uiIcon('sparkles', 12, t.accent))
        .child(div().text_size(10.5).font_semibold().text_color(t.foreground).truncate().child(hubTitle))
        .child(badge(insp?.machine || 'local', t, false))
        .when(Boolean(feed.waiting), (e) => e.child(statusBadge('응답 대기', sem.working)))
        .child(div().flex_1())
        .when(Boolean(feed.updatedAt), (e) => e.child(div().text_size(9).text_color(sem.subtleText).child(feed.updatedAt)))
        .child(reloadBtn('dori-ov-reload', Boolean(view.doriSbLoading), t, (_ev, nextCx) => ensureDoriSidebarFeed(view, insp, nextCx, true))))
      .child(h_flex().gap(5).flex_wrap().items_center()
        .child(miniAct('dori-ov-direct', `다이렉트 ${state.directCount}`, false, t, (_ev, nextCx) => {
          sendDoriFeedAction({ kind: 'open-direct' }); nextCx.notify();
        }, 'message'))
        .when(totalTurns > state.directCount, (e) => e.child(
          miniAct('dori-ov-all-log', `전체 로그 ${totalTurns}`, false, t, (_ev, nextCx) => {
            sendDoriFeedAction({ kind: 'open-all' }); nextCx.notify();
          }, 'list-checks')
        ))
        .child(miniAct('dori-ov-slack-app', '웹 메신저 열기', true, t, (_ev, nextCx) => {
          const c = nextCx || cx;
          c?.spawn?.(async () => {
            await launchWebMessengerDock('slack', { appHome, exec, platform: appWindow()?.platform || 'linux', setShared, shared, notify });
            c.notify();
          });
        }, 'globe'))))
    .when(Boolean(hcState), (e) => e.child(renderDoriOverviewHcCard(view, insp, hcState, t)))
    .child(v_flex().w_full().min_w(0).p(9).gap(6).rounded(8).bg(t.surface).border(1).border_color(t.border)
      .child(h_flex().id('ov-sec-dori-threads').w_full().min_w(0).gap(6).items_center().cursor_pointer()
        .on_click((_ev, nextCx) => { toggleSectionCollapsed(view, 'dori-threads'); nextCx.notify(); })
        .child(uiIcon(thCol ? 'chevron-right' : 'chevron-down', 11, t.muted))
        .child(uiIcon('message', 12, t.accent))
        .child(div().text_size(10).font_semibold().text_color(t.muted).child('외부 메신저 스레드'))
        .when(state.threads.length > 0, (e) => e.child(statusBadge(`${state.threads.length}`, sem.info)))
        .child(div().flex_1())
        .child(miniAct('dori-ov-go-slack', 'Slack 탭', true, t, (_ev, nextCx) => {
          nextCx.stop_propagation?.(); view.doriSbThreadKey = ''; setShared(SIDEBAR_PANEL_KEY, 'slack'); nextCx.notify();
        }, 'chevron-right')))
      .when(!thCol && state.threads.length === 0, (e) => e.child(
        div().text_size(10.5).text_color(sem.subtleText).child(state.searching ? '일치하는 Slack 스레드가 없습니다.' : '수신된 Slack / 외부 메신저 스레드가 없습니다.')
      ))
      .when(!thCol, (e) => e.children(state.threads.slice(0, 5).map((th, idx) => renderThreadRow(view, th, idx, t)))))
    .child(v_flex().w_full().min_w(0).p(9).gap(6).rounded(8).bg(t.surface).border(1).border_color(t.border)
      .child(h_flex().id('ov-sec-dori-msgs').w_full().min_w(0).gap(6).items_center().cursor_pointer()
        .on_click((_ev, nextCx) => { toggleSectionCollapsed(view, 'dori-msgs'); nextCx.notify(); })
        .child(uiIcon(msgCol ? 'chevron-right' : 'chevron-down', 11, t.muted))
        .child(uiIcon('message', 12, t.muted))
        .child(div().text_size(10).font_semibold().text_color(t.muted).child('최근 외부 메시지'))
        .when(state.messages.length > 0, (e) => e.child(badge(`${state.messages.length}`, t, false)))
        .child(div().flex_1())
        .when(state.messages.length > 0, (e) => e.child(miniAct('dori-ov-all-msgs', '전체 메시지', false, t, (_ev, nextCx) => {
          nextCx.stop_propagation?.(); view.doriSbMode = 'messages'; view.doriSbThreadKey = ''; setShared(SIDEBAR_PANEL_KEY, 'slack'); nextCx.notify();
        }, 'chevron-right'))))
      .when(!msgCol && state.recentMessages.length === 0, (e) => e.child(
        div().text_size(10.5).text_color(sem.subtleText).child(state.searching ? '일치하는 Slack 메시지가 없습니다.' : '표시할 최근 Slack 메시지가 없습니다.')
      ))
      .when(!msgCol, (e) => e.children(state.recentMessages.slice(0, 6).map((tn, idx) => renderSlackMsgCard(view, tn, idx, t, false)))))
    .when(mediaList.length > 0, (e) => e.child(
      v_flex().w_full().min_w(0).p(9).gap(5).rounded(8).bg(t.surface).border(1).border_color(t.border)
        .child(h_flex().id('ov-sec-dori-media').gap(6).items_center().cursor_pointer()
          .on_click((_ev, nextCx) => { toggleSectionCollapsed(view, 'dori-media'); nextCx.notify(); })
          .child(uiIcon(medCol ? 'chevron-right' : 'chevron-down', 11, t.muted))
          .child(uiIcon('image', 12, t.accent))
          .child(div().text_size(10).font_semibold().text_color(t.muted).child('공유 미디어'))
          .child(badge(`${mediaList.length}`, t, false))
          .child(div().flex_1())
          .child(miniAct('dori-ov-art', 'Art 탭', false, t, (_ev, nextCx) => { nextCx.stop_propagation?.(); setShared(SIDEBAR_PANEL_KEY, 'artifacts'); nextCx.notify(); }, 'chevron-right')))
        .when(!medCol, (x) => x.children(mediaList.slice(0, 6).map((item, idx) => {
          const cpId = `dori-ov-med-cp-${idx}`;
          const copied = view.copiedId === cpId;
          return h_flex().id(`dori-ov-med-${idx}`).px(7).py(4).gap(6).items_center().rounded(6).cursor_pointer()
            .bg(t.raised).border(1).border_color('#00000000')
            .hover((s) => s.bg(t.hover).border_color(t.accent))
            .on_click((_ev, nextCx) => {
              const cached = view.imgCache?.get?.(`${insp?.machine ? 'remote' : 'local'}|${insp?.machine || ''}|${item.path}`);
              if (cached?.status === 'ready' && cached.rel) { openImageModal({ rel: cached.rel, label: item.name, src: item.path, machine: insp?.machine || null }); return; }
              setShared(ARTIFACT_KEY, { path: item.path, name: item.name, kind: 'image', session: insp?.address || '', machine: insp?.machine || null, pinned: true });
              setShared(SIDEBAR_PANEL_KEY, 'artifacts');
              nextCx.notify();
            })
            .child(uiIcon('image', 11.5, t.accent))
            .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.foreground).child(item.name))
            .child(h_flex().id(cpId).size(20).rounded(4).items_center().justify_center().cursor_pointer()
              .hover((s) => s.bg(t.selected))
              .on_click((_ev, nextCx) => { nextCx.stop_propagation(); copyArtifactAddress(view, cpId, item.path, nextCx, notify); })
              .child(uiIcon(copied ? 'check' : 'copy', 10.5, copied ? sem.done : sem.subtleText)));
        })))
    ));
};

export const renderDoriSlackPanel = (view, insp, t, query = '', cx = null) => {
  ensureDoriSidebarFeed(view, insp, cx, false);
  const sem = semanticTokens(t);
  const feed = shared(DORI_FEED_KEY) || {};
  const srcFilter = view.doriSbSource || 'external';
  const mode = view.doriSbMode || 'threads';
  const state = buildDoriSlackPanelState({
    turns: feed.turns || [],
    query,
    sourceFilter: srcFilter,
    selectedThreadKey: view.doriSbThreadKey || '',
    labelFn: formatDoriSourceLabel,
  });
  const activeTh = state.activeThread;
  return v_flex().w_full().min_w(0).p(10).gap(8)
    .child(renderWebMessengerQuickStrip('slack', t, cx))
    .child(h_flex().w_full().min_w(0).gap(4).items_center().flex_wrap()
      .child(miniAct('dori-sl-src-all', '전체 메신저', srcFilter === 'external', t, (_ev, nextCx) => {
        view.doriSbSource = 'external'; view.doriSbThreadKey = ''; nextCx.notify();
      }))
      .children(state.sources.map((src) =>
        miniAct(`dori-sl-src-${src.id}`, `${src.label} (${src.threadCount})`, srcFilter === src.id, t, (_ev, nextCx) => {
          view.doriSbSource = src.id; view.doriSbThreadKey = ''; nextCx.notify();
        })
      ))
      .child(div().flex_1())
      .child(reloadBtn('dori-sl-reload', Boolean(view.doriSbLoading), t, (_ev, nextCx) => ensureDoriSidebarFeed(view, insp, nextCx, true))))
    .when(!activeTh, (e) => e.child(
      h_flex().gap(4).items_center()
        .child(miniAct('dori-sl-mode-th', `스레드 (${state.threads.length})`, mode === 'threads', t, (_ev, nextCx) => { view.doriSbMode = 'threads'; nextCx.notify(); }, 'list-checks'))
        .child(miniAct('dori-sl-mode-msg', `전체 메시지 (${state.messages.length})`, mode === 'messages', t, (_ev, nextCx) => { view.doriSbMode = 'messages'; nextCx.notify(); }, 'message'))
    ))
    .when(Boolean(activeTh), (e) => e
      .child(v_flex().w_full().min_w(0).p(8).gap(5).rounded(8).bg(alpha(t.accent, 0.12)).border(1).border_color(alpha(t.accent, 0.45))
        .child(h_flex().w_full().min_w(0).gap(5).items_center().flex_wrap()
          .child(miniAct('dori-sl-back', '목록', false, t, (_ev, nextCx) => { view.doriSbThreadKey = ''; nextCx.notify(); }, 'panel'))
          .child(badge(activeTh.sourceLabel || activeTh.source, t, true))
          .when(Boolean(activeTh.channelDisplay || activeTh.channel), (x) => x.child(badge(activeTh.channelDisplay || activeTh.channel, t, false)))
          .when(Boolean(activeTh.threadDisplay), (x) => x.child(badge(`${activeTh.threadDisplay} 스레드`, t, false)))
          .when(Boolean(activeTh.rootAuthor || activeTh.senderName), (x) => x.child(div().text_size(9.5).text_color(t.accent).child(`@${activeTh.rootAuthor || activeTh.senderName}`)))
          .child(div().flex_1()))
        .child(div().w_full().min_w(0).text_size(11.5).font_semibold().text_color(t.foreground).child(activeTh.topic))
        .child(h_flex().gap(5).items_center().flex_wrap()
          .child(miniAct('dori-th-act-disc', '다이렉트 논의', false, t, (_ev, nextCx) => {
            sendDoriFeedAction({ kind: 'reply', replyTarget: { ...activeTh.replyRef, mode: 'discuss' } }); nextCx.notify();
          }, 'message'))
          .child(miniAct('dori-th-act-ext', '슬랙으로 회신', true, t, (_ev, nextCx) => {
            sendDoriFeedAction({ kind: 'reply', replyTarget: { ...activeTh.replyRef, mode: 'external' } }); nextCx.notify();
          }, 'corner-up-right'))
          .child(miniAct('dori-th-act-main', '메인 채팅에서 열기', false, t, (_ev, nextCx) => {
            sendDoriFeedAction({ kind: 'open-thread', source: activeTh.source, threadKey: activeTh.key }); nextCx.notify();
          }, 'panel'))))
      .children(state.messages.map((tn, idx) => renderSlackMsgCard(view, tn, idx, t, true))))
    .when(!activeTh && mode === 'threads', (e) => e
      .when(state.threads.length === 0, (x) => x.child(
        div().p(10).rounded(7).bg(t.surface).border(1).border_color(t.border).text_size(11).text_color(sem.subtleText)
          .child(state.searching ? '검색 결과가 없습니다.' : '수신된 Slack / 외부 메신저 스레드가 없습니다.')
      ))
      .children(state.threads.map((th, idx) => renderThreadRow(view, th, idx, t)))
      .when(state.recentMessages.length > 0, (x) => x
        .child(div().pt(4).text_size(9.5).font_semibold().text_color(sem.subtleText).child('최근 메시지 미리보기'))
        .children(state.recentMessages.slice(0, 8).map((tn, idx) => renderSlackMsgCard(view, tn, idx, t, false)))))
    .when(!activeTh && mode === 'messages', (e) => e
      .when(state.messages.length === 0, (x) => x.child(
        div().p(10).rounded(7).bg(t.surface).border(1).border_color(t.border).text_size(11).text_color(sem.subtleText)
          .child(state.searching ? '검색 결과가 없습니다.' : '수신된 Slack / 외부 메신저 메시지가 없습니다.')
      ))
      .children(state.messages.slice(-25).map((tn, idx) => renderSlackMsgCard(view, tn, idx, t, true))));
};
