import { div } from 'gpui-kit';
import { v_flex } from 'gpui-base';
import { emitFeedPulse } from '../lib/feed-sync.js';
import { alpha, semanticTokens } from '../lib/format.js';
import { endFocusScrub, startFocusScrub, stepFocusScrub } from '../lib/sidebar-scrub.js';

const selectScrubEntry = (view, entry, cx) => {
  if (!entry?.target) return;
  view.selectItem(entry.target, false, cx);
  emitFeedPulse(entry.address, { focus: true });
};

export const renderSessionScrubRail = ({ view, t, entries = [], activeAddr = '' }) => {
  if (!Array.isArray(entries) || entries.length < 2) return null;
  const sem = semanticTokens(t);
  const active = Boolean(view?.focusScrub?.active);

  return v_flex()
    .id('sidebar-scrub-rail')
    .tooltip('드래그해 세션 포커스 이동 (스크롤과 독립)')
    .w(14)
    .flex_shrink(0)
    .h_full()
    .py(8)
    .gap(2)
    .items_center()
    .justify_center()
    .cursor_pointer()
    .border_l(1)
    .border_color(active ? alpha(t.accent, 0.45) : alpha(t.border, 0.5))
    .bg(active ? alpha(t.accent, 0.08) : '#00000000')
    .on_mouse_up('left', (_e, cx) => { if (endFocusScrub(view)) cx.notify(); })
    .children(entries.slice(0, 28).map((entry, idx) => {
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
        .w(14)
        .h(isSel ? 20 : 12)
        .items_center()
        .justify_center()
        .cursor_pointer()
        .on_mouse_down('left', (_e, cx) => {
          cx.stop_propagation();
          startFocusScrub(view, entry.address);
          selectScrubEntry(view, entry, cx);
        })
        .on_mouse_move((_e, cx) => {
          if (!stepFocusScrub(view, entry.address)) return;
          cx.stop_propagation();
          selectScrubEntry(view, entry, cx);
        })
        .on_mouse_up('left', (_e, cx) => {
          cx.stop_propagation();
          if (endFocusScrub(view)) cx.notify();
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
