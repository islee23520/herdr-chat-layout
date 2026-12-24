import { canPreview, openPreview } from './preview.js';
import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { hc, notify, openOverlay, props, run, setShared, shared } from 'herdr';
import { sendWithForceRetry } from '../lib/answer-dispatch.js';
import { closeTabItem } from '../lib/composer-actions.js';
import { clearDrag, computeTabMoveTarget, dragDirection, finishDrag, hoverDrag, startDrag } from '../lib/drag-reorder.js';
import { DRAFTS_KEY, removeSharedDraft } from '../lib/draft-sync.js';
import { alpha } from '../lib/format.js';
import { detectProvider } from '../providers/index.js';
import { badge, dot, headerDivider, icon, miniStatusTag, statusPill, viewModeToggle } from './primitives.js';
import { openLauncherOverlay } from './launcher.js';

export const renderThreadBar = (ctx) => {
  const { view, t, channel, activeTarget, tabItems, subItems, paneCountByTab } = ctx;
  const killTermKey = `th-kill-${activeTarget?.address || ''}`;
  const killTermConfirm = view.isConfirming(killTermKey);
  const closeTabKey = `th-tab-${activeTarget?.tabId || ''}`;
  const closeTabConfirm = view.isConfirming(closeTabKey);
  const termProvider = detectProvider(activeTarget);
  const termMachine = activeTarget?.machine || (activeTarget?.address?.includes('/') ? activeTarget.address.split('/')[0] : null);
  const termPill = activeTarget?.status === 'blocked'
    ? statusPill('blocked', t, '응답 대기')
    : (activeTarget?.status === 'working' ? statusPill('working', t, '작업 진행 중…') : null);

  const orderedTabIds = tabItems.map((x) => x.tabId).filter(Boolean);
  const activeDrag = view.drag?.kind === 'tab' ? view.drag : null;
  const stop = (_e, cx) => cx.stop_propagation();
  const liveDraft = activeTarget?.address ? String(shared(DRAFTS_KEY)?.[activeTarget.address] || '').trim() : '';
  const draftPreview = liveDraft.replace(/\s+/g, ' ').slice(0, 42) + (liveDraft.length > 42 ? '…' : '');

  return v_flex().size_full().bg(t.surface).border_b(1).border_color(t.border).text_color(t.foreground).overflow_hidden()
    .on_mouse_up('left', (_e, cx) => clearDrag(view, cx))
    .child(h_flex().h(46).flex_shrink(0).px(16).gap(6).items_center().border_b(1).border_color(alpha(t.border, 0.7))
      .child(div().text_size(16).font_semibold().truncate().child('# ' + (channel?.name || '')))
      .when(canPreview(), e => e.child(
        h_flex().id('terminal-preview').h(26).px(9).items_center().rounded(8).bg(t.chrome)
          .cursor_pointer().text_size(11).text_color(t.foreground).hover(st => st.bg(t.hover))
          .on_click((_, cx) => openPreview(view, cx)).child('Preview')))
      .when(Boolean(activeTarget), (e) => e
        .child(div().text_size(12).font_medium().text_color(t.muted).truncate().child(activeTarget.name))
        .child(badge(activeTarget.address, t, false))
        .when(Boolean(termPill), (el) => el.child(termPill))
        .child(div().text_size(10.5).text_color(t.dim).truncate().child(activeTarget.tabLabel)))
      .child(div().flex_1())
      .when(Boolean(activeTarget?.address && termProvider !== 'generic'), (e) => e.child(
        h_flex().id('th-slash-btn').h(26).px(8).items_center().justify_center().rounded(6).cursor_pointer()
          .border(1).border_color(t.border).bg(t.raised)
          .text_size(12).font_semibold().text_color(t.accent)
          .hover((st) => st.bg(t.hover).border_color(t.accent))
          .on_click(() => openOverlay({
            mod: 'chat-layout',
            props: {
              role: 'slash-picker',
              address: activeTarget.address,
              provider: termProvider,
              cwd: activeTarget.cwd || '',
              machine: termMachine,
            },
            kind: 'dialog',
            width: 540,
            height: 460,
          }))
          .child('/')
      ))
      .when(Boolean(activeTarget?.address), (e) => e.child(
        h_flex().id('th-kill-active').px(8).py(4).items_center().justify_center().rounded(6).cursor_pointer()
          .border(1).border_color(killTermConfirm ? t.blocked : t.border)
          .bg(killTermConfirm ? alpha(t.blocked, 0.2) : t.raised)
          .text_size(11).font_medium().text_color(killTermConfirm ? t.blocked : t.muted)
          .hover((st) => st.bg(alpha(t.blocked, 0.16)).border_color(t.blocked).text_color(t.blocked))
          .on_click((_e, cx) => {
            cx.stop_propagation();
            view.requestClose(killTermKey, () => run('terminal.kill', { terminal: activeTarget.address }), cx);
          })
          .child(killTermConfirm ? '종료?' : 'End')
      ))
      .when(Boolean(activeTarget && !activeTarget.isSubAgent && (activeTarget.paneId || activeTarget.tabId)), (e) => e.child(
        h_flex().id('th-move-tab').px(8).py(4).items_center().justify_center().rounded(6).cursor_pointer()
          .border(1).border_color(t.border).bg(t.raised)
          .text_size(11).font_medium().text_color(t.muted)
          .hover((st) => st.bg(t.hover).border_color(t.accent).text_color(t.foreground))
          .on_click((_e, cx) => { cx.stop_propagation(); view.openMoveTo(cx, activeTarget); })
          .child('Move')
      ))
      .when(Boolean(activeTarget && !activeTarget.isSubAgent && activeTarget.tabId), (e) => e.child(
        h_flex().id('th-close-tab').px(8).py(4).items_center().justify_center().rounded(6).cursor_pointer()
          .border(1).border_color(closeTabConfirm ? t.blocked : t.border)
          .bg(closeTabConfirm ? alpha(t.blocked, 0.2) : t.raised)
          .text_size(11).font_medium().text_color(closeTabConfirm ? t.blocked : t.muted)
          .hover((st) => st.bg(alpha(t.blocked, 0.16)).border_color(t.blocked).text_color(t.blocked))
          .on_click((_e, cx) => {
            cx.stop_propagation();
            view.requestClose(closeTabKey, () => run('tab.close', { id: activeTarget.tabId, confirmed: true }), cx);
          })
          .child(closeTabConfirm ? '탭 닫기?' : 'Close tab')
      ))
      .child(h_flex().id('th-new-tab').size(26).items_center().justify_center().rounded(6).cursor_pointer()
        .border(1).border_color(t.border).bg(t.raised).text_size(13).text_color(t.muted)
        .hover((st) => st.bg(t.hover).text_color(t.foreground))
        .on_click(() => openLauncherOverlay(channel))
        .child('+'))
      .child(headerDivider(t))
      .child(viewModeToggle('th', true, (mode, cx) => view.setViewMode(mode, cx), t)))
    .child(h_flex().h(45).flex_shrink(0).px(16).gap(6).items_center().overflow_x_scroll().bg(alpha(t.background, 0.55))
      .children(tabItems.map((it) => {
        const selected = activeTarget?.address === it.address;
        const chipKey = `th-chip-tab-${it.address}`;
        const chipClosing = view.isConfirming(chipKey);
        const dir = activeDrag && it.tabId ? dragDirection(orderedTabIds, activeDrag.fromId, it.tabId) : null;
        const isDragged = Boolean(activeDrag && activeDrag.fromId === it.tabId && activeDrag.overId && activeDrag.overId !== it.tabId);
        const showBar = Boolean(activeDrag && activeDrag.overId === it.tabId && activeDrag.fromId !== it.tabId && dir);
        return h_flex().id('th-tab-chip-' + it.address).relative().flex_shrink(0).px(8).py(4).gap(6).items_center().rounded(7).cursor_pointer()
          .border(1).border_color(selected ? t.accent : t.border)
          .bg(selected ? t.selected : t.surface)
          .when(isDragged, (e) => e.opacity(0.5))
          .when(showBar, (e) => e.child(div().absolute().top(2).bottom(2).w(2).rounded(2).bg(t.accent).when(dir === 'before', (b) => b.left(0)).when(dir === 'after', (b) => b.right(0))))
          .hover((st) => st.bg(selected ? t.selected : t.hover))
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
          .child(div().text_size(11.5).font_medium().text_color(selected ? t.foreground : t.muted).child(it.name))
          .when(Boolean(miniStatusTag(it.status, t)), (e) => e.child(miniStatusTag(it.status, t)))
          .child(badge(it.address, t, selected))
          .child(div().text_size(10).text_color(t.dim).child(it.isAgent ? 'chat' : 'term'))
          .child(div().id('th-close-chip-' + it.address).px(4).py(1).rounded(4).text_size(10)
            .bg(chipClosing ? alpha(t.blocked, 0.25) : '#00000000')
            .text_color(chipClosing ? t.blocked : t.dim)
            .hover((st) => st.bg(alpha(t.blocked, 0.2)).text_color(t.blocked))
            .on_mouse_down('left', stop).on_mouse_up('left', stop)
            .on_click((_e, cx) => {
              cx.stop_propagation();
              view.requestClose(chipKey, () => closeTabItem(it, paneCountByTab.get(it.tabId) || 1), cx);
            })
            .child(chipClosing ? '닫기?' : '✕'));
      }))
      .children(subItems.map((sub) => {
        const selected = activeTarget?.address === sub.address;
        const subKey = `th-chip-sub-${sub.address}`;
        const subKilling = view.isConfirming(subKey);
        return h_flex().id('th-sub-chip-' + sub.address).flex_shrink(0).px(7).py(3).gap(5).items_center().rounded(6).cursor_pointer()
          .border(1).border_color(selected ? t.accent : t.border)
          .bg(selected ? t.selected : t.raised)
          .hover((st) => st.bg(selected ? t.selected : t.hover))
          .on_click((_e, cx) => view.selectItem(sub, false, cx))
          .child(div().text_size(10).text_color(t.dim).child('↳'))
          .child(dot(sub.status, t))
          .child(div().text_size(11).font_medium().text_color(selected ? t.foreground : t.muted).child(sub.name))
          .when(Boolean(miniStatusTag(sub.status, t)), (e) => e.child(miniStatusTag(sub.status, t)))
          .child(badge(sub.address, t, selected))
          .child(div().id('th-kill-sub-' + sub.address).px(4).py(1).rounded(4).text_size(10)
            .bg(subKilling ? alpha(t.blocked, 0.25) : '#00000000')
            .text_color(subKilling ? t.blocked : t.dim)
            .hover((st) => st.bg(alpha(t.blocked, 0.2)).text_color(t.blocked))
            .on_click((_e, cx) => {
              cx.stop_propagation();
              view.requestClose(subKey, () => run('terminal.kill', { terminal: sub.address }), cx);
            })
            .child(subKilling ? '종료?' : '✕'));
      }))
      .when(Boolean(liveDraft && activeTarget?.address), (e) => e.child(
        h_flex().id('th-live-draft').flex_shrink(0).ml(6).px(7).py(3).gap(5).items_center().rounded(6)
          .bg(alpha(t.accent, 0.14)).border(1).border_color(alpha(t.accent, 0.5))
          .child(div().max_w(200).truncate().text_size(10.5).text_color(t.foreground).child(`✎ ${draftPreview}`))
          .child(div().id('th-draft-paste').px(5).py(1).rounded(4).cursor_pointer().bg(alpha(t.accent, 0.24)).text_size(9.5).font_semibold().text_color(t.foreground)
            .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(liveDraft); run('pane.focus', { terminal: activeTarget.address }); run('terminal.paste'); removeSharedDraft(activeTarget.address, { shared, setShared }); cx.notify(); }).child('입력'))
          .child(div().id('th-draft-send').px(5).py(1).rounded(4).cursor_pointer().bg(t.solid).text_size(9.5).font_semibold().text_color(t.solid_foreground)
            .on_click((_e, cx) => { cx.stop_propagation(); const txt = liveDraft; removeSharedDraft(activeTarget.address, { shared, setShared }); cx.notify(); cx.spawn(async () => { const r = await sendWithForceRetry(hc, activeTarget.address, txt, { status: activeTarget.status }); if (r.code !== 0) notify({ title: '전송 실패', body: (r.stderr || r.stdout || '').trim(), level: 'error' }); }); }).child('전송'))
          .child(div().id('th-draft-clear').px(4).py(1).rounded(4).cursor_pointer().text_size(9.5).text_color(t.muted).hover((st) => st.text_color(t.blocked))
            .on_click((_e, cx) => { cx.stop_propagation(); removeSharedDraft(activeTarget.address, { shared, setShared }); cx.notify(); }).child('✕'))
      )));
};

export const renderPaneHeader = (ctx) => {
  const { view, t, allPanes } = ctx;
  const p = allPanes.find((x) => x.pane === props().pane);
  const paneCloseKey = `pane-close-${p?.pane || 'x'}`;
  const paneClosing = view.isConfirming(paneCloseKey);
  return h_flex().size_full().px(10).gap(8).items_center().bg(t.surface).border_b(1).border_color(t.border).text_color(t.foreground).text_size(11)
    .child(icon(p?.program, t, 22))
    .child(div().font_semibold().child(p?.name || p?.program?.name || 'Terminal'))
    .when(Boolean(p?.terminal), (e) => e.child(badge(p.terminal, t, false)))
    .when(Boolean(p?.branch), (e) => e.child(div().text_size(10).text_color(t.muted).truncate().child(p.branch)))
    .child(div().flex_1())
    .child(dot(p?.status, t))
    .when(Boolean(p?.pane), (e) => e.child(
      div().id('close-pane-' + p.pane).px(5).py(1).rounded(4).cursor_pointer().text_size(10)
        .bg(paneClosing ? alpha(t.blocked, 0.25) : '#00000000')
        .text_color(paneClosing ? t.blocked : t.dim)
        .hover((st) => st.bg(alpha(t.blocked, 0.2)).text_color(t.blocked))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          view.requestClose(paneCloseKey, () => run('pane.close', { pane: p.pane }), cx);
        })
        .child(paneClosing ? '닫기?' : '✕')
    ));
};
