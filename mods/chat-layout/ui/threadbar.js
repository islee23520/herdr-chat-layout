import { canPreview, openPreview } from './preview.js';
import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { hc, layout, notify, openOverlay, props, run, setShared, settings, shared, spaces } from 'herdr';
import { sendWithForceRetry } from '../lib/answer-dispatch.js';
import { INSPECTOR_DATA_KEY, resolveTargetMachine } from '../lib/channels.js';
import { closeTabItem } from '../lib/composer-actions.js';
import { clearDrag, computeTabMoveTarget, dragDirection, finishDrag, hoverDrag, startDrag } from '../lib/drag-reorder.js';
import { DRAFTS_KEY, removeSharedDraft } from '../lib/draft-sync.js';
import { applySplitDrop, splitCurrentFeed } from '../lib/feed-split-actions.js';
import { alpha, bareAddr, semanticTokens } from '../lib/format.js';
import { PERSONAS_KEY, resolveProjectPersonas } from '../lib/personas.js';
import { SESSION_DUTIES_KEY } from '../lib/session-duty.js';
import { formatSessionDisplayLabel, formatSessionMonogram } from '../lib/session-title.js';
import { getGlobalViewMode } from '../lib/settings-store.js';
import { isCollapsed, syncMeasuredWidth, toggleCollapsed } from '../lib/sidebar-groups.js';
import { PRIMARY_FEED_ID, clearSplitDrag, getSplitDrag } from '../lib/split-layout.js';
import { detectProvider } from '../providers/index.js';
import { renderSplitHeaderDropBar } from './feed-split-overlay.js';
import { renderFeedTitleBar } from './feedbar.js';
import { personaAccentColor } from './persona-avatar.js';
import { badge, dot, headerDivider, icon, miniBtn, uiIcon, viewModeToggle } from './primitives.js';
import { openLauncherOverlay } from './launcher.js';

export const renderThreadBar = (ctx) => {
  const { view, t, channel, activeTarget, tabItems, subItems, paneCountByTab } = ctx;
  const sem = semanticTokens(t);
  const termProvider = detectProvider(activeTarget);
  const termMachine = resolveTargetMachine(activeTarget);
  const col = view.collapsed || (view.collapsed = new Map());
  const subsKey = `th-subs:${channel?.id || ''}`;
  const subsHidden = isCollapsed(col, subsKey, true);
  const orderedTabIds = tabItems.map((x) => x.tabId).filter(Boolean);
  const activeDrag = view.drag?.kind === 'tab' ? view.drag : null;
  const personaMap = resolveProjectPersonas([...tabItems, ...subItems], shared(PERSONAS_KEY), shared(SESSION_DUTIES_KEY));
  const stop = (_e, cx) => cx.stop_propagation();
  const liveDraft = activeTarget?.address ? String(shared(DRAFTS_KEY)?.[activeTarget.address] || '').trim() : '';
  const draftPreview = liveDraft.replace(/\s+/g, ' ').slice(0, 28) + (liveDraft.length > 28 ? '…' : '');
  const insp = shared(INSPECTOR_DATA_KEY);
  const titleBar = renderFeedTitleBar({
    ...ctx,
    paneId: 'thread',
    target: activeTarget,
    activePersona: activeTarget?.address ? personaMap.get(activeTarget.address) : null,
    nativeState: insp?.address === activeTarget?.address ? insp : null,
  });

  const splitDrag = getSplitDrag({ shared });
  const splitDeps = { layout, run, shared, setShared, allSpaces: spaces(), allPanes: ctx.allPanes, allAgents: ctx.allAgents, liveTerminals: ctx.liveTerminals };
  const dropBar = splitDrag ? renderSplitHeaderDropBar({
    paneId: PRIMARY_FEED_ID, drag: splitDrag, t,
    onDrop: (zone, drag, cx) => applySplitDrop(view, PRIMARY_FEED_ID, zone, drag, cx, { ...splitDeps, currentAddress: activeTarget?.address || '' }),
    onCancel: (cx) => { clearSplitDrag({ setShared }); cx.notify(); },
  }) : null;

  const tabRow = h_flex().w_full().h(40).min_w(0).px(10).gap(5).items_center().bg(t.chrome)
    .border_b(1).border_color(t.border).text_color(t.foreground).overflow_hidden()
    .on_mouse_up('left', (_e, cx) => clearDrag(view, cx))
    .when(Boolean(dropBar), (e) => e.child(dropBar))
    .when(!dropBar, (e) => e.child(h_flex().id('th-tabs-scroll').flex_1().min_w(0).h(36).gap(4).items_center().overflow_x_scroll()
      .children(tabItems.map((it) => {
        const sel = activeTarget?.address === it.address;
        const p = personaMap.get(it.address);
        const acc = p ? personaAccentColor(p.colorIdx, t) : null;
        const ck = `th-chip-tab-${it.address}`;
        const cl = view.isConfirming(ck);
        const dir = activeDrag && it.tabId ? dragDirection(orderedTabIds, activeDrag.fromId, it.tabId) : null;
        const isDragged = Boolean(activeDrag && activeDrag.fromId === it.tabId && activeDrag.overId && activeDrag.overId !== it.tabId);
        const showBar = Boolean(activeDrag && activeDrag.overId === it.tabId && activeDrag.fromId !== it.tabId && dir);
        return h_flex().id('th-tab-chip-' + it.address).tooltip(`${formatSessionDisplayLabel(it, p)} (${bareAddr(it.address)}) · 클릭해 전환, 드래그해 순서 변경`).relative().h(26).flex_shrink(0).px(7).gap(5).items_center().rounded(6).cursor_pointer()
          .border(1).border_color(sel ? t.accent : alpha(t.border, 0.8))
          .bg(sel ? t.selected : t.surface)
          .when(isDragged, (e) => e.opacity(0.5))
          .when(showBar, (e) => e.child(div().absolute().top(2).bottom(2).w(2).rounded(2).bg(t.accent).when(dir === 'before', (b) => b.left(0)).when(dir === 'after', (b) => b.right(0))))
          .hover((st) => st.bg(sel ? t.selected : t.hover))
          .on_mouse_down('right', (_e, cx) => { cx.stop_propagation(); if (it.tabId) view.openMenu('tab', { id: it.tabId, space: channel?.id }, cx); })
          .on_mouse_down('left', (_e, cx) => { cx.stop_propagation(); if (it.tabId) startDrag(view, 'tab', it.tabId); })
          .on_mouse_move((_e, cx) => { if (it.tabId) hoverDrag(view, 'tab', it.tabId, cx); })
          .on_mouse_up('left', (_e, cx) => {
            cx.stop_propagation();
            const res = finishDrag(view, 'tab', it.tabId, cx);
            if (res?.moved) { const mv = computeTabMoveTarget(channel?.tabs || [], res.fromId, it.tabId); if (mv) run('tab.move', mv); }
            else view.selectItem(it, false, cx);
          })
          .child(dot(it.status, t))
          .when(Boolean(p), (e) => e.child(div().size(14).rounded(3).flex_shrink(0).flex().items_center().justify_center()
            .bg(alpha(acc, 0.22)).text_size(8).font_bold().text_color(acc).child(formatSessionMonogram(it, p))))
          .child(div().max_w(110).truncate().text_size(11).font_semibold().text_color(sel ? t.foreground : (acc || t.muted)).child(formatSessionDisplayLabel(it, p)))
          .when(Boolean(p?.role && p.role !== p.runtime), (e) => e.child(div().max_w(82).truncate().text_size(9.5).text_color(t.muted).child(`· ${p.role}`)))
          .child(div().text_size(9.5).text_color(sel ? t.accent : t.dim).child(bareAddr(it.address)))
          .child(h_flex().id('th-close-chip-' + it.address).tooltip('탭 닫기').px(3).py(1).rounded(4).items_center().justify_center()
            .bg(cl ? alpha(sem.blocked, 0.25) : '#00000000').text_color(cl ? sem.blocked : t.dim)
            .hover((st) => st.bg(alpha(sem.blocked, 0.2)).text_color(sem.blocked))
            .on_mouse_down('left', stop).on_mouse_up('left', stop)
            .on_click((_e, cx) => { cx.stop_propagation(); view.requestClose(ck, () => closeTabItem(it, paneCountByTab.get(it.tabId) || 1), cx); })
            .child(cl ? div().text_size(9.5).child('?') : uiIcon('x', 11, t.dim)));
      }))
      .when(subItems.length > 0, (e) => e.child(
        h_flex().id('th-sub-toggle').tooltip(subsHidden ? '서브에이전트 펼치기' : '서브에이전트 접기').h(26).flex_shrink(0).px(6).gap(3).items_center().rounded(6).cursor_pointer()
          .border(1).border_color(!subsHidden ? t.accent : t.border)
          .bg(!subsHidden ? alpha(t.accent, 0.16) : t.raised)
          .text_size(10).font_semibold().text_color(!subsHidden ? t.accent : t.muted)
          .on_click((_e, cx) => { cx.stop_propagation(); toggleCollapsed(col, subsKey, true); cx.notify(); })
          .child(uiIcon(subsHidden ? 'chevron-right' : 'chevron-down', 10, !subsHidden ? t.accent : t.muted))
          .child(uiIcon('bot', 10, !subsHidden ? t.accent : t.muted))
          .child(String(subItems.length))
      ))
      .children(subsHidden ? [] : subItems.map((sub) => {
        const sel = activeTarget?.address === sub.address;
        const sp = personaMap.get(sub.address);
        const sAcc = sp ? personaAccentColor(sp.colorIdx, t) : null;
        return h_flex().id('th-sub-chip-' + sub.address).h(26).flex_shrink(0).px(6).gap(4).items_center().rounded(6).cursor_pointer()
          .border(1).border_color(sel ? t.accent : t.border).bg(sel ? t.selected : t.raised)
          .on_click((_e, cx) => view.selectItem(sub, false, cx))
          .child(dot(sub.status, t))
          .child(div().max_w(100).truncate().text_size(10.5).text_color(sel ? t.foreground : (sAcc || t.muted)).child(formatSessionDisplayLabel(sub, sp)))
          .child(div().text_size(9).text_color(t.dim).child(bareAddr(sub.address)));
      }))
      .child(h_flex().id('th-new-tab').tooltip('새 에이전트 / 터미널 열기').size(26).flex_shrink(0).items_center().justify_center().rounded(6).cursor_pointer()
        .border(1).border_color(t.border).bg(t.surface).text_color(t.muted)
        .hover((st) => st.bg(t.hover).text_color(t.foreground)).on_click(() => openLauncherOverlay(channel)).child(uiIcon('plus', 12, t.muted)))))
    .when(Boolean(liveDraft && activeTarget?.address), (e) => e.child(
      h_flex().id('th-live-draft').h(26).flex_shrink(0).px(6).gap(4).items_center().rounded(6)
        .bg(alpha(t.accent, 0.14)).border(1).border_color(alpha(t.accent, 0.5))
        .child(uiIcon('pencil', 10, t.accent))
        .child(div().max_w(130).truncate().text_size(10).text_color(t.foreground).child(draftPreview))
        .child(h_flex().id('th-draft-send').tooltip('채팅 초안을 터미널로 즉시 전송').h(18).px(5).rounded(4).items_center().justify_center().cursor_pointer().bg(t.solid).text_size(9.5).font_semibold().text_color(t.solid_foreground)
          .on_click((_e, cx) => { cx.stop_propagation(); const txt = liveDraft; removeSharedDraft(activeTarget.address, { shared, setShared }); cx.notify(); cx.spawn(async () => { const r = await sendWithForceRetry(hc, activeTarget.address, txt, { status: activeTarget.status }); if (r.code !== 0) notify({ title: '전송 실패', body: (r.stderr || r.stdout || '').trim(), level: 'error' }); }); }).child('전송'))
        .child(h_flex().id('th-draft-clear').tooltip('초안 지우기').size(18).rounded(4).items_center().justify_center().cursor_pointer()
          .hover((st) => st.bg(t.hover))
          .on_click((_e, cx) => { cx.stop_propagation(); removeSharedDraft(activeTarget.address, { shared, setShared }); cx.notify(); })
          .child(uiIcon('x', 10, t.muted)))
    ))
    .when(canPreview(), (e) => e.child(
      miniBtn('terminal-preview', 'Preview', false, t, (_ev, cx) => openPreview(view, cx), 'Windows 미디어/문서 미리보기')
    ))
    .child(h_flex().id('th-split-r').tooltip('오른쪽으로 멀티 워크스페이스 터미널 분할').size(26).flex_shrink(0).items_center().justify_center().rounded(6).cursor_pointer()
      .text_color(t.muted).hover((st) => st.bg(t.hover).text_color(t.foreground))
      .on_click((_ev, cx) => { cx.stop_propagation(); splitCurrentFeed(PRIMARY_FEED_ID, 'right', activeTarget?.address || '', cx, { ...splitDeps, slotMode: 'terminal' }); })
      .child(uiIcon('panel-right', 12, t.muted)))
    .child(h_flex().id('th-split-d').tooltip('아래쪽으로 멀티 워크스페이스 터미널 분할').size(26).flex_shrink(0).items_center().justify_center().rounded(6).cursor_pointer()
      .text_color(t.muted).hover((st) => st.bg(t.hover).text_color(t.foreground))
      .on_click((_ev, cx) => { cx.stop_propagation(); splitCurrentFeed(PRIMARY_FEED_ID, 'bottom', activeTarget?.address || '', cx, { ...splitDeps, slotMode: 'terminal' }); })
      .child(uiIcon('panel', 12, t.muted)))
    .child(headerDivider(t))
    .child(viewModeToggle('th', getGlobalViewMode(), (mode, cx) => view.setViewMode(mode, cx), t));

  return v_flex().size_full().min_w(0).overflow_hidden().bg(t.chrome)
    .on_size_change((sz, cx) => syncMeasuredWidth(view, 'feedWidth', sz?.width, settings()?.zoom, cx))
    .child(tabRow)
    .when(Boolean(titleBar), (e) => e.child(titleBar));
};

export const renderPaneHeader = (ctx) => {
  const { view, t, allPanes } = ctx;
  const sem = semanticTokens(t);
  const p = allPanes.find((x) => x.pane === props().pane);
  const paneCloseKey = `pane-close-${p?.pane || 'x'}`;
  const paneClosing = view.isConfirming(paneCloseKey);
  return h_flex().size_full().min_w(0).px(10).gap(8).items_center().bg(t.surface).border_b(1).border_color(t.border).text_color(t.foreground).text_size(11)
    .child(icon(p?.program, t, 22))
    .child(div().min_w(0).truncate().font_semibold().child(p?.name || p?.program?.name || 'Terminal'))
    .when(Boolean(p?.terminal), (e) => e.child(badge(p.terminal, t, false)))
    .when(Boolean(p?.branch), (e) => e.child(div().min_w(0).truncate().text_size(10).text_color(t.muted).child(p.branch)))
    .child(div().flex_1().min_w(4))
    .child(dot(p?.status, t))
    .when(Boolean(p?.pane), (e) => e.child(
      h_flex().id('close-pane-' + p.pane).tooltip(paneClosing ? '한 번 더 클릭해 닫기' : '터미널 팬 닫기').h(20).px(4).rounded(4).flex_shrink(0).items_center().justify_center().cursor_pointer()
        .bg(paneClosing ? alpha(sem.blocked, 0.25) : '#00000000').text_color(paneClosing ? sem.blocked : t.dim)
        .hover((st) => st.bg(alpha(sem.blocked, 0.2)).text_color(sem.blocked))
        .on_click((_e, cx) => { cx.stop_propagation(); view.requestClose(paneCloseKey, () => run('pane.close', { pane: p.pane }), cx); })
        .child(paneClosing ? div().text_size(10).child('닫기?') : uiIcon('x', 11, t.dim))
    ));
};
