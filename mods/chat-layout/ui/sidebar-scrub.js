import { div } from 'gpui-kit';
import { h_flex } from 'gpui-base';
import { emitFeedPulse } from '../lib/feed-sync.js';
import { alpha, semanticTokens } from '../lib/format.js';
import {
  endFocusScrub,
  resolveScrubEntryAtX,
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
  const shown = entries.slice(0, 20);
  const activeIdx = Math.max(0, shown.findIndex((e) => e.address === activeAddr));

  const pickByPointer = (ev, cx, isDown) => {
    const hit = resolveScrubEntryAtX(shown, ev?.local_position?.x, ev?.bounds?.width);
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

  return h_flex()
    .id('sidebar-scrub-bar')
    .tooltip('휠 스크롤 또는 좌우 드래그로 세션 포커스 이동 (목록 스크롤과 독립)')
    .h(24)
    .mx(6)
    .mb(4)
    .px(8)
    .gap(6)
    .flex_shrink(0)
    .items_center()
    .rounded(7)
    .cursor_pointer()
    .bg(active ? alpha(t.accent, 0.14) : t.surface)
    .border(1)
    .border_color(active ? alpha(t.accent, 0.55) : t.border)
    .hover((st) => st.border_color(alpha(t.accent, 0.55)))
    .on_scroll_wheel((ev, cx) => handleSidebarWheelFocus(view, ev, cx, shown, activeAddr))
    .on_window_mouse_up('left', (_e, cx) => {
      if (endFocusScrub(view)) cx.notify();
    })
    .child(
      h_flex()
        .id('sidebar-scrub-track')
        .flex_1()
        .min_w(0)
        .h_full()
        .gap(4)
        .items_center()
        .on_mouse_down('left', (ev, cx) => {
          cx.stop_propagation();
          pickByPointer(ev, cx, true);
        })
        .on_mouse_move((ev, cx) => {
          if (!view?.focusScrub?.active) return;
          cx.stop_propagation();
          pickByPointer(ev, cx, false);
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
          return h_flex()
            .id(`sb-scrub-${idx}`)
            .tooltip(entry.label)
            .flex_1()
            .min_w(4)
            .h_full()
            .items_center()
            .justify_center()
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
                .w(isSel ? 16 : 6)
                .h(isSel ? 5 : 4)
                .rounded(99)
                .bg(dotColor)
            );
        }))
    )
    .child(
      div()
        .flex_shrink(0)
        .text_size(9.5)
        .font_semibold()
        .text_color(t.dim)
        .child(`${activeIdx + 1}/${shown.length}`)
    );
};
