import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { alpha } from '../lib/format.js';
import { extractMagicKeywords, rainbowCharPairs, rainbowPalette, tokenizeRainbowLines } from '../lib/keyword-highlight.js';

export const renderRainbowWord = (token, t, { size = 12, pill = true, seed = 0, label = '' } = {}) => {
  const pal = rainbowPalette(t);
  const pairs = rainbowCharPairs(token, pal, seed);
  const lead = pal[seed % pal.length];
  const letters = h_flex().items_center().flex_shrink(0)
    .children(pairs.map(({ ch, color }) =>
      div().text_size(size).font_semibold().text_color(color).child(ch)
    ));
  if (!pill) return letters;
  return h_flex().px(6).py(1).gap(4).items_center().flex_shrink(0).rounded(6)
    .bg(alpha(lead, 0.14)).border(1).border_color(alpha(lead, 0.5))
    .child(letters)
    .when(Boolean(label), (e) => e.child(div().text_size(Math.max(8.5, size - 3)).font_semibold().text_color(t.muted).child(label)));
};

export const renderComposerMagicStrip = (draft, t) => {
  const hits = extractMagicKeywords(draft);
  if (!hits.length) return null;
  return h_flex().id('composer-magic-strip').w_full().min_w(0).px(12).pt(6).pb(5).gap(6).items_center().flex_wrap()
    .bg(alpha(t.accent, 0.05)).border_b(1).border_color(alpha(t.border, 0.5))
    .children(hits.map((h, i) => renderRainbowWord(h.token, t, { size: 11, pill: true, seed: i * 2, label: h.label })));
};

export const renderMessageMagicStrip = (msgKey, text, t) => {
  const hits = extractMagicKeywords(text);
  if (!hits.length) return null;
  return h_flex().id(`magic-strip-${msgKey}`).w_full().min_w(0).mb(4).gap(5).items_center().flex_wrap()
    .children(hits.map((h, i) => renderRainbowWord(h.token, t, { size: 10.5, pill: true, seed: i * 2, label: h.label })));
};

const splitPlainWords = (str) => String(str || '').split(/(\s+)/).filter((part) => part.length > 0);

export const renderRainbowInlineBody = (msgKey, text, t) => {
  const lines = tokenizeRainbowLines(text);
  if (!lines) return null;
  let magicIdx = 0;
  return v_flex().id(`rainbow-body-${msgKey}`).w_full().min_w(0).gap(3)
    .children(lines.map((segs) => {
      if (!segs.length) return div().h(6);
      const chunks = [];
      for (const seg of segs) {
        if (seg.type === 'magic') {
          chunks.push(renderRainbowWord(seg.text, t, { size: 12.5, pill: true, seed: (magicIdx++) * 2 }));
        } else {
          for (const part of splitPlainWords(seg.text)) {
            if (/^\s+$/.test(part)) continue;
            chunks.push(div().min_w(0).text_size(12.5).text_color(t.foreground).child(part));
          }
        }
      }
      return h_flex().w_full().min_w(0).flex_wrap().items_center().gap(4).children(chunks);
    }));
};
