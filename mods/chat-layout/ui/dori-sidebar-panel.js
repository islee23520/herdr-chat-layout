import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { notify, setShared, shared } from 'herdr';
import { ARTIFACT_KEY, DORI_FEED_KEY, SIDEBAR_PANEL_KEY } from '../lib/channels.js';
import { formatDoriSourceLabel } from '../lib/dori-state.js';
import { buildDoriSlackPanelState } from '../lib/dori-threads.js';
import { alpha, semanticTokens } from '../lib/format.js';
import { copyArtifactAddress } from '../lib/message-copy.js';
import { isSectionCollapsed, toggleSectionCollapsed } from '../lib/overview-state.js';
import { renderDoriOverviewHcCard } from './dori-hc-panel.js';
import { ensureDoriSidebarFeed, miniAct, sendDoriFeedAction } from './dori-slack-cards.js';
import { badge, reloadBtn, uiIcon } from './primitives.js';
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
        ))))
    .when(Boolean(hcState), (e) => e.child(renderDoriOverviewHcCard(view, insp, hcState, t)))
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
