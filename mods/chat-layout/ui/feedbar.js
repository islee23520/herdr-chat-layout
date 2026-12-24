import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { run, shared } from 'herdr';
import { DEFAULT_AGENT_KEY } from '../lib/channels.js';
import { closeTabItem } from '../lib/composer-actions.js';
import { clearDrag, computeTabMoveTarget, dragDirection, finishDrag, hoverDrag, startDrag } from '../lib/drag-reorder.js';
import { alpha } from '../lib/format.js';
import { PINNED_KEY, isPinned, makeItemPin, pinKeyForItem } from '../lib/pins.js';
import { isVerboseOn, toggleVerboseMode } from '../lib/settings-store.js';
import { isCollapsed, toggleCollapsed } from '../lib/sidebar-groups.js';
import { badge, botAvatar, dot, headerDivider, miniStatusTag, statusPill, viewModeToggle } from './primitives.js';
import { openLauncherOverlay, quickLaunchDefault } from './launcher.js';
import { pinBtn } from './sidebar-pins.js';

export const renderFeedHeader = (ctx) => {
  const { view, t, channel, target, transcript, tabItems } = ctx;
  const killKey = `hdr-kill-${target?.address || ''}`;
  const tabKey = `hdr-tab-${target?.tabId || ''}`;
  const killOn = view.isConfirming(killKey);
  const tabOn = view.isConfirming(tabKey);
  const verboseOn = isVerboseOn();
  const isDori = Boolean(target?.isDori);
  const livePill = ctx.pendingPrompt?.kind === 'artifact-approval'
    ? statusPill('blocked', t, '승인 대기')
    : ((target?.status === 'blocked' || Boolean(ctx.pendingPrompt))
      ? statusPill('blocked', t, '응답 대기')
      : ((view.sending || target?.status === 'working' || (isDori && transcript?.waiting))
        ? statusPill('working', t, isDori ? `${target.name || 'Dori'} 응답 대기 중…` : '작업 진행 중…')
        : null));
  const subtitle = isDori
    ? `${target.machine || 'local'} · ~/.dori`
    : (target ? [target.folder, target.branch, target.title].filter(Boolean).join(' · ') : `${tabItems.length} tabs`);
  return v_flex().w_full().min_w(0).overflow_hidden().id('feed-heading').h(view.showSessionActions && !isDori ? 95 : 59).on_size_change(sz => { view.feedHeading = sz.height; }).flex_shrink(0).border_b(1).border_color(t.border)
    .child(h_flex().w_full().min_w(0).overflow_hidden().h(38).flex_shrink(0).px(16).gap(6).items_center()
      .when(isDori, (e) => e.child(botAvatar(target.avatarRel, 24, '✦', t)))
      .child(div().min_w(0).text_size(17).font_semibold().truncate().child(isDori ? (target.name || 'Dori') : (target?.tabLabel || channel?.name || 'Chat')))
      .when(isDori, (e) => e.child(badge(target.machine || 'local', t, true)))
      .when(Boolean(livePill), (e) => e.child(livePill))
      .child(div().flex_1())
      .when(!isDori && Boolean(target?.address), e => e.child(
        h_flex().id('session-options').size(28).rounded(8).items_center().justify_center().cursor_pointer()
          .accessibility_label('Session actions').text_size(16).text_color(t.muted)
          .bg(view.showSessionActions ? t.selected : '#00000000').hover(st => st.bg(t.hover))
          .on_click((_, cx) => { view.showSessionActions = !view.showSessionActions; cx.notify(); }).child('•••')))
      .child(h_flex().id('toggle-verbose-btn').flex_shrink(0).px(7).py(4).rounded(6).cursor_pointer()

        .bg(verboseOn ? alpha(t.accent, 0.16) : t.surface)
        .text_size(10.5).font_medium().text_color(verboseOn ? t.accent : t.muted)
        .hover((st) => st.bg(t.hover).border_color(t.accent))
        .on_click((_e, cx) => toggleVerboseMode(cx))
        .child('Details'))
      .child(h_flex().id('scroll-bottom-btn').flex_shrink(0).px(8).py(4).rounded(6).cursor_pointer()
        .border(1).border_color(view.hasUnseenBelow ? t.accent : t.border)
        .bg(view.hasUnseenBelow ? t.selected : t.surface)
        .text_size(11).text_color(view.hasUnseenBelow ? t.foreground : t.muted)
        .hover((st) => st.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => { view.scrollToBottom(cx, true); cx.notify(); })
        .child(view.hasUnseenBelow ? '↓ 최신' : '↓'))
      .when(Boolean(target?.address), (e) => e.child(
        h_flex().id('refresh-chat').flex_shrink(0).px(8).py(4).gap(5).items_center().rounded(6).cursor_pointer()
          .bg('#00000000').hover((st) => st.bg(t.hover))
          .on_click((_e, cx) => {
            view.refreshTranscript(cx, target.address, true);
            view.refreshNative(cx, target, true, true);
          })
          .child(div().text_size(11).text_color(t.muted).child(view.readingAddr === target.address ? '…' : '↻'))

      ))
      .when(!isDori && Boolean(target?.address), (e) => e.child(
        pinBtn('hdr-pin', makeItemPin(target), isPinned(shared(PINNED_KEY), pinKeyForItem(target)), t)
      ))
      .when(!isDori, (e) => e
        .child(headerDivider(t))
        .child(viewModeToggle('feed', false, (mode, cx) => view.setViewMode(mode, cx), t))))
    .child(h_flex().w_full().min_w(0).overflow_hidden().h(21).flex_shrink(0).px(16).items_center()
      .child(div().flex_1().min_w(0).text_size(11).text_color(t.muted).truncate().child(subtitle)))
    .when(view.showSessionActions && !isDori, el => el.child(
      h_flex().id('session-actions').h(36).flex_shrink(0).items_center().gap(8).px(16).overflow_x_scroll()
      .when(!isDori && Boolean(target?.address), (e) => e.child(
        h_flex().id('kill-active-agent').flex_shrink(0).px(8).py(4).rounded(6).cursor_pointer()
          .border(1).border_color(killOn ? t.blocked : t.border)
          .bg(killOn ? alpha(t.blocked, 0.2) : t.surface)
          .text_size(11).font_medium().text_color(killOn ? t.blocked : t.muted)
          .hover((st) => st.bg(alpha(t.blocked, 0.16)).border_color(t.blocked).text_color(t.blocked))
          .on_click((_e, cx) => {
            cx.stop_propagation();
            view.requestClose(killKey, () => run('terminal.kill', { terminal: target.address }), cx);
          })
          .child(killOn ? '종료?' : 'End')
      ))
      .when(!isDori && Boolean(target && !target.isSubAgent && (target.paneId || target.tabId)), (e) => e.child(
        h_flex().id('move-active-tab').flex_shrink(0).px(8).py(4).rounded(6).cursor_pointer()
          .bg('#00000000')
          .text_size(11).font_medium().text_color(t.muted)
          .hover((st) => st.bg(t.hover).border_color(t.accent).text_color(t.foreground))
          .on_click((_e, cx) => { cx.stop_propagation(); view.openMoveTo(cx, target); })
          .child('Move')
      ))
      .when(!isDori && Boolean(target && !target.isSubAgent && target.tabId), (e) => e.child(
        h_flex().id('close-active-tab').flex_shrink(0).px(8).py(4).rounded(6).cursor_pointer()
          .border(1).border_color(tabOn ? t.blocked : t.border)
          .bg(tabOn ? alpha(t.blocked, 0.2) : t.surface)
          .text_size(11).font_medium().text_color(tabOn ? t.blocked : t.muted)
          .hover((st) => st.bg(alpha(t.blocked, 0.16)).border_color(t.blocked).text_color(t.blocked))
          .on_click((_e, cx) => {
            cx.stop_propagation();
            view.requestClose(tabKey, () => run('tab.close', { id: target.tabId, confirmed: true }), cx);
          })
          .child(tabOn ? '탭 닫기?' : 'Close tab')
      ))
    ));
};

export const renderFeedTabStrip = (ctx) => {
  const { view, t, channel, target, tabItems, subItems, paneCountByTab } = ctx;
  const col = view.collapsed || (view.collapsed = new Map());
  const subsKey = `feed-subs:${channel?.id || ''}`;
  const subsHidden = isCollapsed(col, subsKey);
  const orderedTabIds = tabItems.map((x) => x.tabId).filter(Boolean);
  const activeDrag = view.drag?.kind === 'tab' ? view.drag : null;
  const stop = (_e, cx) => cx.stop_propagation();
  return h_flex().flex_shrink(0).h(36).px(12).gap(4).items_center().overflow_x_scroll()
    .border_b(1).border_color(alpha(t.border, 0.7)).bg(alpha(t.surface, 0.55))
    .on_mouse_up('left', (_e, cx) => clearDrag(view, cx))
    .children(tabItems.map((it) => {
      const sel = target?.address === it.address;
      const ck = `chip-tab-${it.address}`;
      const cl = view.isConfirming(ck);
      const dir = activeDrag && it.tabId ? dragDirection(orderedTabIds, activeDrag.fromId, it.tabId) : null;
      const isDragged = Boolean(activeDrag && activeDrag.fromId === it.tabId && activeDrag.overId && activeDrag.overId !== it.tabId);
      const showBar = Boolean(activeDrag && activeDrag.overId === it.tabId && activeDrag.fromId !== it.tabId && dir);
      return h_flex().id('tab-chip-' + it.address).relative().flex_shrink(0).px(9).py(4).gap(5).items_center().rounded(7).cursor_pointer()
        .bg(sel ? t.selected : '#00000000')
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
        .child(div().text_size(11.5).font_medium().text_color(sel ? t.foreground : t.muted).max_w(112).truncate().child(it.tabLabel || it.name))
        .when(Boolean(miniStatusTag(it.status, t)), (e) => e.child(miniStatusTag(it.status, t)))
        .when(sel, el => el.child(div().id('open-thread-' + it.address).ml(2).px(4).py(1).rounded(4).text_size(10).text_color(t.muted)
          .hover((st) => st.bg(t.raised).text_color(t.foreground))
          .on_mouse_down('left', stop).on_mouse_up('left', stop)
          .on_click((_e, cx) => { cx.stop_propagation(); view.selectItem(it, true, cx); })
          .child('↗')))
        .when(sel, el => el.child(div().id('close-tab-chip-' + it.address).px(4).py(1).rounded(4).text_size(10)
          .bg(cl ? alpha(t.blocked, 0.25) : '#00000000')
          .text_color(cl ? t.blocked : t.dim)
          .hover((st) => st.bg(alpha(t.blocked, 0.2)).text_color(t.blocked))
          .on_mouse_down('left', stop).on_mouse_up('left', stop)
          .on_click((_e, cx) => {
            cx.stop_propagation();
            view.requestClose(ck, () => closeTabItem(it, paneCountByTab.get(it.tabId) || 1), cx);
          })
          .child(cl ? '닫기?' : '✕')));
    }))
    .when(subItems.length > 0, (e) => e.child(
      h_flex().id('feed-sub-toggle').px(7).py(3).gap(4).items_center().rounded(6).cursor_pointer()
        .border(1).border_color(subsHidden ? t.accent : t.border)
        .bg(subsHidden ? alpha(t.accent, 0.14) : t.raised)
        .text_size(10.5).font_medium().text_color(subsHidden ? t.accent : t.muted)
        .hover((st) => st.border_color(t.accent).text_color(t.foreground))
        .on_click((_e, cx) => { cx.stop_propagation(); toggleCollapsed(col, subsKey); cx.notify(); })
        .child(`${subsHidden ? '▸' : '▾'} ↳ ${subItems.length}`)
    ))
    .children(subsHidden ? [] : subItems.map((sub) => {
      const sel = target?.address === sub.address;
      const sk = `chip-sub-${sub.address}`;
      const kl = view.isConfirming(sk);
      return h_flex().id('sub-chip-' + sub.address).px(7).py(3).gap(5).items_center().rounded(6).cursor_pointer()
        .border(1).border_color(sel ? t.accent : t.border)
        .bg(sel ? t.selected : t.raised)
        .on_click((_e, cx) => view.selectItem(sub, false, cx))
        .child(div().text_size(10).text_color(t.dim).child('↳'))
        .child(dot(sub.status, t))
        .child(div().text_size(11).text_color(sel ? t.foreground : t.muted).child(sub.name))
        .when(Boolean(miniStatusTag(sub.status, t)), (e) => e.child(miniStatusTag(sub.status, t)))
        .child(badge(sub.address, t, sel))
        .child(div().id('peek-sub-' + sub.address).px(4).py(1).rounded(4).text_size(10).text_color(t.muted)
          .on_click((_e, cx) => { cx.stop_propagation(); view.selectItem(sub, true, cx); })
          .child('↗'))
        .child(div().id('kill-sub-chip-' + sub.address).px(4).py(1).rounded(4).text_size(10)
          .text_color(kl ? t.blocked : t.dim)
          .on_click((_e, cx) => {
            cx.stop_propagation();
            view.requestClose(sk, () => run('terminal.kill', { terminal: sub.address }), cx);
          })
          .child(kl ? '종료?' : '✕'));
    }))
    .when(Boolean(shared(DEFAULT_AGENT_KEY)?.run?.length), (e) => e.child(
      h_flex().id('feed-quick-agent').px(7).py(4).rounded(7).cursor_pointer()
        .border(1).border_color(t.accent).bg(alpha(t.accent, 0.14)).text_size(11).text_color(t.accent)
        .hover((st) => st.bg(alpha(t.accent, 0.24)))
        .on_click(() => quickLaunchDefault(channel))
        .child('⚡')
    ))
    .child(h_flex().id('feed-new-tab').px(8).py(4).rounded(7).cursor_pointer()
      .bg('#00000000').text_size(11.5).text_color(t.muted)
      .hover((st) => st.bg(t.hover).text_color(t.foreground))
      .on_click(() => openLauncherOverlay(channel))
      .child('+'));
};
