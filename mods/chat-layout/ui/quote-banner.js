import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { alpha } from '../lib/format.js';
import { clearComposerQuote, getComposerQuote, makeQuotePayload, setComposerQuote } from '../lib/quote-reply.js';
import { uiIcon } from './primitives.js';

export const quoteBtn = (msgKey, { sender = '', role = '', text = '' }, view, addr, t) => {
  if (!text || !addr) return null;
  const active = getComposerQuote(view, addr)?.msgKey === msgKey;
  return h_flex().id(`qt-${msgKey}`).tooltip('이 응답 인용하여 답장').px(5).py(2).gap(3).rounded(4).cursor_pointer().flex_shrink(0).items_center()
    .bg(active ? alpha(t.accent, 0.16) : '#00000000')
    .text_size(9.5).text_color(active ? t.accent : t.dim)
    .hover((st) => st.bg(t.hover).text_color(t.foreground))
    .on_click((_e, cx) => {
      cx.stop_propagation();
      const payload = makeQuotePayload({ sender, role, text, address: addr, msgKey });
      if (payload) setComposerQuote(view, addr, payload, cx);
    })
    .child(uiIcon('corner-up-right', 10, active ? t.accent : t.dim))
    .child('인용');
};

export const renderQuoteReplyBanner = ({ view, target, t }) => {
  const addr = target?.address || '';
  const quote = getComposerQuote(view, addr);
  if (!quote) return null;
  return h_flex().id('composer-quote-banner').w_full().min_w(0).px(12).py(6).gap(8).items_center()
    .bg(alpha(t.accent, 0.1)).border_b(1).border_color(alpha(t.border, 0.6))
    .child(div().w(2.5).h(26).rounded(2).flex_shrink(0).bg(t.accent))
    .child(v_flex().flex_1().min_w(0).gap(1)
      .child(h_flex().w_full().min_w(0).gap(5).items_center()
        .child(uiIcon('corner-up-right', 10, t.accent))
        .child(div().text_size(10).font_semibold().text_color(t.accent).child(`${quote.sender}에게 인용 답장`))
        .when(Boolean(quote.role && quote.role !== quote.sender), (e) =>
          e.child(div().text_size(9.5).text_color(t.dim).truncate().child(`· ${quote.role}`))))
      .child(div().w_full().min_w(0).truncate().text_size(10.5).text_color(t.muted).child(quote.preview)))
    .child(h_flex().id('composer-quote-clear').tooltip('인용 취소').size(20).rounded(5).cursor_pointer().flex_shrink(0).items_center().justify_center()
      .hover((st) => st.bg(t.hover))
      .on_click((_e, cx) => { cx.stop_propagation(); clearComposerQuote(view, addr, cx); })
      .child(uiIcon('x', 11, t.muted)));
};
