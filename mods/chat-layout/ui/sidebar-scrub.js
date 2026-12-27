import { div } from 'gpui-kit';
import { v_flex } from 'gpui-base';
import { emitFeedPulse } from '../lib/feed-sync.js';
import { alpha, semanticTokens } from '../lib/format.js';
import {
  endFocusScrub,
  resolveScrubEntryAtY,
  startFocusScrub,
  stepFocusByWheel,
  stepFocusScrub,
} from '../lib/sidebar-scrub.js';

const selectScrubEntry = (view, entry, cx) => {
  if (!entry?.target) return;
  view.selectItem(entry.target, false, cx);
  emitFeedPulse(entry.address, { focus: true });
};

export const handleSidebarWheelFocus = (view, ev, cx, entries, activeAddr) => {
  const next = stepFocusByWheel(view, ev?.delta?.x, ev?.delta?.y, entries, activeAddr);
  cx.stop_propagation();
  if (!next) return;
  selectScrubEntry(view, next, cx);
  cx.notify();
};

export const renderSessionScrubRail = ({ view, t, entries = [], activeAddr = '' }) => {
  if (!Array.isArray(entries) || entries.length < 2) return null;
  const sem = semanticTokens(t);
  const active = Boolean(view?.focusScrub?.active);
  const shown = entries.slice(0, 28);

  const pickByPointer = (ev, cx, isDown) => {
    const hit = resolveScrubEntryAtY(shown, ev?.local_position?.y, ev?.bounds?.height);
    if (!hit) return;
    if (isDown) {
      startFocusScrub(view, hit.address);
      selectScrubEntry(view, hit, cx);
      cx.notify();
      return;
    }
    if (stepFocusScrub(view, hit.address)) {
      selectScrubEntry(view, hit, cx);
      cx.notify();
    }
  };

  return v_flex()
    .id('sidebar-scrub-rail')
    .tooltip('스크롤 또는 드래그해 세션 포커스 이동 (목록 스크롤과 독립)')
    .w(18)
    .flex_shrink(0)
    .h_full()
    .py(8)
    .gap(2)
    .items_center()
    .justify_center()
    .cursor_pointer()
    .border_l(1)
    .border_color(active ? alpha(t.accent, 0.5) : alpha(t.border, 0.55))
    .bg(active ? alpha(t.accent, 0.1) : '#00000000')
    .hover((st) => st.bg(active ? alpha(t.accent, 0.12) : alpha(t.hover, 0.55)))
    .on_scroll_wheel((ev, cx) => handleSidebarWheelFocus(view, ev, cx, shown, activeAddr))
    .on_mouse_down('left', (ev, cx) => {
      cx.stop_propagation();
      pickByPointer(ev, cx, true);
    })
    .on_mouse_move((ev, cx) => {
      if (!view?.focusScrub?.active) return;
      cx.stop_propagation();
      pickByPointer(ev, cx, false);
    })
    .on_window_mouse_up('left', (_e, cx) => {
      if (endFocusScrub(view)) cx.notify();
    })
    .children(shown.map((entry, idx) => {
      const isSel = entry.address === activeAddr;
      const dotColor = isSel
        ? t.accent
        : (entry.status === 'blocked'
          ? sem.blocked
          : (entry.status === 'working'
            ? sem.working
            : (entry.isDori ? sem.done : alpha(t.muted, 0.45))));
      return v_flex()
        .id(`sb-scrub-${idx}`)
        .tooltip(entry.label)
        .w(18)
        .h(isSel ? 20 : 12)
        .items_center()
        .justify_center()
        .cursor_pointer()
        .on_mouse_down('left', (_e, cx) => {
          cx.stop_propagation();
          startFocusScrub(view, entry.address);
          selectScrubEntry(view, entry, cx);
          cx.notify();
        })
        .on_mouse_move((_e, cx) => {
          if (!stepFocusScrub(view, entry.address)) return;
          cx.stop_propagation();
          selectScrubEntry(view, entry, cx);
          cx.notify();
        })
        .child(
          div()
            .w(isSel ? 4 : 3)
            .h(isSel ? 14 : (entry.status === 'blocked' || entry.status === 'working' ? 7 : 5))
            .rounded(99)
            .bg(dotColor)
        );
    }));
};
