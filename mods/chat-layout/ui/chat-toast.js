import { div, image } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { closeOverlay, props, run } from 'herdr';
import { alpha, semanticTokens } from '../lib/format.js';
import { isNotificationsOn } from '../lib/settings-store.js';

const LEVEL_COLORS = (sem, t) => ({
  error: sem.blocked,
  warning: sem.working,
  success: sem.done,
  info: t.accent,
});

export const isToastOverlayProps = (p) =>
  Boolean(p && p.overlay && !p.role && (p.title !== undefined || p.body !== undefined));

export const maybeSuppressToast = (p) => {
  if (!isToastOverlayProps(p)) return false;
  if (!isNotificationsOn()) {
    closeOverlay(p.overlay);
    return true;
  }
  return false;
};

export const renderChatToast = ({ t }) => {
  const p = props() || {};
  if (!isNotificationsOn()) {
    if (p.overlay) closeOverlay(p.overlay);
    return div();
  }
  const sem = semanticTokens(t);
  const dotColor = LEVEL_COLORS(sem, t)[p.level] || t.accent;
  const title = String(p.title ?? '');
  const body = String(p.body ?? '').split('\n', 1)[0];
  return h_flex().id('chat-layout-toast').size_full().px(14).py(10).gap(10).items_center()
    .bg(t.popover).border(1).border_color(alpha(t.border, 0.9)).rounded(8).cursor_pointer()
    .hover((s) => s.bg(t.hover).border_color(t.accent))
    .on_click(() => {
      if (p.action?.name) run(p.action.name, p.action.args ?? {});
      if (p.overlay) closeOverlay(p.overlay);
    })
    .child(p.icon ? image(p.icon).w(18).h(18).flex_shrink(0) : div().size(8).rounded(99).flex_shrink(0).bg(dotColor))
    .child(
      v_flex().flex_1().min_w(0).gap(2).overflow_hidden()
        .child(div().truncate().text_size(12.5).font_semibold().text_color(t.foreground).child(title))
        .when(Boolean(body), (e) => e.child(div().truncate().text_size(11).text_color(t.muted).child(body)))
    );
};
