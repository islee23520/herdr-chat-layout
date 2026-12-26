import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { closeOverlay, props, setShared, shared } from 'herdr';
import { alpha } from '../lib/format.js';
import { WINDOW_WIDTH_KEY, clearRightDrawerIfMatches, computeSlideInDrawerWidth } from '../lib/right-drawer.js';
import { renderRightSidebar } from './right-sidebar.js';

export const renderRightDrawerOverlay = (ctx) => {
  const { t } = ctx;
  const overlayId = props()?.overlay || '';
  const winW = Number(shared(WINDOW_WIDTH_KEY) || 0);
  const drawerW = computeSlideInDrawerWidth(winW);
  const closeDrawer = () => {
    clearRightDrawerIfMatches(overlayId, { shared, setShared });
    if (overlayId) closeOverlay(overlayId);
  };
  return h_flex().id('rs-drawer-backdrop').size_full().overflow_hidden()
    .on_key_down((e, nextCx) => {
      if (String(e.key || '').toLowerCase() === 'escape') { closeDrawer(); nextCx.stop_propagation(); }
    })
    .child(div().id('rs-drawer-scrim').flex_1().h_full().bg('#00000055').cursor_pointer().on_click(closeDrawer))
    .child(v_flex().id('rs-drawer-sheet').w(drawerW).h_full().flex_shrink(0).overflow_hidden()
      .bg(t.popover).border_l(1).border_color(alpha(t.accent, 0.55))
      .on_mouse_down('left', (_e, nextCx) => nextCx.stop_propagation())
      .child(renderRightSidebar({ ...ctx, isDrawerOverlay: true, onCloseDrawer: closeDrawer })));
};
