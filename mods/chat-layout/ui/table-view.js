import { canPreview, openPreview } from './preview.js';
import { div } from 'gpui-kit';
import { Scrollbar, TextView, h_flex, v_flex } from 'gpui-base';
import { settings } from 'herdr';
import { alpha, baseName, semanticTokens } from '../lib/format.js';
import { IMG_EXT_RE, normalizeFilePath } from '../lib/media.js';
import { fitColumnWidths, parseRenderedBlocks } from '../lib/markdown-blocks.js';
import { copyTextToClipboard, handleTextSelectionChange, selectionHighlightColor, stripSoftBreaks } from '../lib/message-copy.js';
import { uiIcon } from './primitives.js';

const monoFont = () => settings()?.font_family || settings()?.font || 'JetBrains Mono';

const handleMdLink = (url, cx, selCtx) => {
  const raw = String(url || '').trim();
  if (!raw) return;
  if (/^https?:\/\//i.test(raw)) { cx?.open_url?.(raw); return; }
  const view = selCtx?.view;
  if (!view) return;
  const cleaned = normalizeFilePath(raw.replace(/#.*$/, ''));
  if (!cleaned) return;
  const machine = selCtx?.machine || null;
  if (!machine && canPreview() && /^[a-z]:[\\/].*\.(md|markdown|mp4|webm|m4v|mov|html?|gltf|glb|fbx)$/i.test(cleaned)) {
    openPreview(view, cx, cleaned);
    return;
  }
  if (IMG_EXT_RE.test(cleaned)) {
    const kind = machine ? 'remote' : 'local';
    const key = `${kind}|${machine || ''}|${cleaned}`;
    const entry = view.imgCache?.get?.(key);
    if (entry?.status === 'ready' && entry.rel) {
      view.openImageViewer(entry, { label: baseName(cleaned), src: cleaned, machine });
      return;
    }
    view.imgCache?.ensure?.(cx, { key, src: cleaned, label: baseName(cleaned), kind, machine, explicit: true });
    view.openImageViewer({ src: cleaned, label: baseName(cleaned) }, { src: cleaned, label: baseName(cleaned), machine });
    return;
  }
  view.openArtifactViewer({ path: cleaned, name: baseName(cleaned), machine });
};

const attachInteractive = (el, blockId, t, selCtx) => {
  let out = el.raw_html(false).selectable(true)
    .on_link_click((url, cx) => handleMdLink(url, cx, selCtx));
  if (selCtx?.view) {
    out = out.on_selection_change((sel, cx) =>
      handleTextSelectionChange(selCtx.view, selCtx.msgKey, blockId, sel, cx));
    const active = selCtx.view.activeSel;
    if (active?.blockId === blockId && active.range && active.range.end > active.range.start) {
      out = out.highlight_range(active.range.start, active.range.end, selectionHighlightColor(t));
    }
  }
  return out;
};

const buildFallbackTableMd = (headers, aligns, rows) => {
  const esc = (v) => stripSoftBreaks(String(v ?? '')).replace(/\|/g, '\\|');
  const sep = (a) => (a === 'center' ? ':---:' : (a === 'right' ? '---:' : '---'));
  return [
    `| ${headers.map(esc).join(' | ')} |`,
    `| ${headers.map((_, i) => sep(aligns[i])).join(' | ')} |`,
    ...rows.map((r) => `| ${headers.map((_, i) => esc(r[i] ?? '')).join(' | ')} |`),
  ].join('\n');
};

const renderCellToken = (tok, id, t, mono, selCtx) => {
  if (tok.kind === 'bold') return div().min_w(0).max_w_full().font_semibold().text_color(t.foreground).child(tok.text);
  if (tok.kind === 'italic') return div().min_w(0).max_w_full().italic().child(tok.text);
  if (tok.kind === 'strike') return div().min_w(0).max_w_full().line_through().text_color(t.muted).child(tok.text);
  if (tok.kind === 'code') {
    return div().min_w(0).max_w_full().px(4).py(1).rounded(3).bg(alpha(t.raised, 0.9))
      .border(1).border_color(alpha(t.border, 0.65)).font_family(mono).text_size(10.5).text_color(t.accent).child(tok.text);
  }
  if (tok.kind === 'link') {
    return div().id(id).min_w(0).max_w_full().cursor_pointer().underline().text_color(t.accent)
      .hover((st) => st.opacity(0.85))
      .on_click((_e, cx) => { cx.stop_propagation(); handleMdLink(tok.url, cx, selCtx); })
      .child(tok.text);
  }
  return div().min_w(0).max_w_full().child(tok.text);
};

const renderCellContent = (lines, fallback, align, isHeader, ri, ci, idPrefix, t, mono, selCtx) => {
  const isPlain = !Array.isArray(lines) || lines.length === 0
    || (lines.length === 1 && lines[0].length === 1 && lines[0][0].kind === 'text');
  if (isPlain) {
    const text = lines?.[0]?.[0]?.text ?? fallback ?? '';
    return div().w_full().min_w(0).overflow_hidden().text_size(11.5)
      .when(isHeader, (x) => x.font_semibold().text_color(t.foreground))
      .when(!isHeader, (x) => x.text_color(ri % 2 === 1 ? t.foreground : alpha(t.foreground, 0.92)))
      .when(align === 'center', (x) => x.text_center())
      .when(align === 'right', (x) => x.text_right())
      .child(text);
  }
  const tag = isHeader ? 'h' : ri;
  return v_flex().w_full().min_w(0).overflow_hidden().gap(2).text_size(11.5)
    .when(isHeader, (x) => x.font_semibold().text_color(t.foreground))
    .when(!isHeader, (x) => x.text_color(ri % 2 === 1 ? t.foreground : alpha(t.foreground, 0.92)))
    .children(lines.map((toks, li) => (
      toks.length === 1 && toks[0].kind === 'text'
        ? div().w_full().min_w(0).overflow_hidden()
          .when(align === 'center', (x) => x.text_center())
          .when(align === 'right', (x) => x.text_right())
          .child(toks[0].text || ' ')
        : h_flex().w_full().min_w(0).flex_wrap().items_center().gap_y(1)
          .when(align === 'center', (x) => x.justify_center())
          .when(align === 'right', (x) => x.justify_end())
          .children(toks.map((tok, ti) => renderCellToken(tok, `${idPrefix}-l-${tag}-${ci}-${li}-${ti}`, t, mono, selCtx)))
    )));
};

export const renderSelectableText = (id, text, t, selCtx = null) =>
  renderMarkdownBlocks(id, text, t, selCtx);

export const renderCodeBlock = (idPrefix, block, t, selCtx = null) => {
  const sem = semanticTokens(t);
  const mono = monoFont();
  const isStruct = block?.type === 'structure';
  const code = String(block?.code || '');
  const lang = String(block?.lang || (isStruct ? 'diagram' : 'code'));
  const shown = block?.shown || code.split('\n');
  const omitted = block?.omittedLines || 0;
  const codeW = block?.codeW || 240;
  const scrollId = `${idPrefix}-csc`;
  const copied = Boolean(selCtx?.view && selCtx.view.copiedId === idPrefix);

  return v_flex().id(idPrefix).relative().w_full().min_w(0).overflow_hidden().rounded(6)
    .border(1).border_color(t.border).bg(t.background)
    .child(h_flex().w_full().min_w(0).px(10).py(4).gap(6).items_center().bg(t.raised).border_b(1).border_color(t.border)
      .child(div().flex_1().min_w(0).truncate().text_size(10).font_semibold().text_color(t.muted).child(lang))
      .child(h_flex().id(`${idPrefix}-cp`).px(6).py(2).gap(4).rounded(4).cursor_pointer().flex_shrink(0).items_center()
        .text_size(9.5).text_color(copied ? sem.done : t.muted)
        .hover((st) => st.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => { cx.stop_propagation(); copyTextToClipboard(selCtx?.view || null, idPrefix, code, cx); })
        .child(uiIcon(copied ? 'check' : 'copy', 10, copied ? sem.done : t.muted))
        .child(copied ? '복사됨' : '복사')))
    .child(v_flex().id(scrollId).w_full().min_w(0).items_start().overflow_x_scroll().px(10).pt(7).pb(14)
      .child(v_flex().w(codeW).min_w_full().flex_shrink(0).gap(isStruct ? 0 : 1).font_family(mono).line_height(isStruct ? 1.28 : 1.4)
        .children(shown.map((line) => div().whitespace_nowrap().text_size(11.5).text_color(t.foreground).child(line || ' ')))
        .when(omitted > 0, (e) => e.child(div().pt(4).text_size(10).text_color(t.dim).child(`+${omitted}줄 생략 · 복사로 전체 확인`)))))
    .child(div().absolute().left(0).right(0).bottom(0).h(10).bg(t.raised).border_t(1).border_color(alpha(t.border, 0.5))
      .child(Scrollbar.horizontal(scrollId).mode('always')));
};

export const renderGfmTable = (idPrefix, block, t, selCtx = null) => {
  const sem = semanticTokens(t);
  const mono = monoFont();
  const headerCells = block?.headerCells || block?.headers || [];
  const headerTokens = block?.headerTokens || [];
  const aligns = block?.aligns || [];
  const bodyRows = block?.bodyRows || block?.rows || [];
  const bodyTokens = block?.bodyTokens || [];
  const rawWidths = block?.widths || [];
  const omitted = block?.omittedRows || 0;
  const scrollId = `${idPrefix}-sc`;
  const rawAvail = Number(selCtx?.availW) || 0;
  const fit = rawAvail > 0
    ? fitColumnWidths(rawWidths, Math.max(220, rawAvail - 18))
    : { widths: rawWidths, totalW: block?.totalW || 240, scrollable: (block?.totalW || 240) > 380 };
  const widths = fit.widths;
  const totalW = fit.totalW || 240;
  const scrollable = Boolean(fit.scrollable);
  const showHeader = omitted > 0 || scrollable;
  const copied = Boolean(selCtx?.view && selCtx.view.copiedId === idPrefix);
  const copyMd = block?.rawMarkdown || buildFallbackTableMd(headerCells, aligns, bodyRows);
  const captionText = scrollable && omitted > 0
    ? `가로 스크롤 · ${headerCells.length}열 · +${omitted}행 생략`
    : (scrollable ? `가로 스크롤 · ${headerCells.length}열` : `${headerCells.length}열 · +${omitted}행 생략`);

  const cell = (fallback, tokLines, ci, isHeader, ri) => {
    const align = aligns[ci] || 'left';
    const base = !scrollable && ci === headerCells.length - 1
      ? h_flex().flex_1().min_w(0)
      : h_flex().w(widths[ci] || 96).min_w(0).flex_shrink(0);
    return base.overflow_hidden().px(9).py(isHeader ? 7 : 6).items_start()
      .when(ci > 0, (x) => x.border_l(1).border_color(alpha(t.border, 0.55)))
      .when(align === 'center', (x) => x.justify_center())
      .when(align === 'right', (x) => x.justify_end())
      .child(renderCellContent(tokLines, fallback, align, isHeader, ri, ci, idPrefix, t, mono, selCtx));
  };

  const rowShell = (isHeader, ri) =>
    (scrollable ? h_flex().w(totalW).min_w_full() : h_flex().w_full().min_w_full())
      .when(isHeader, (x) => x.bg(t.raised).border_b(1).border_color(t.border))
      .when(!isHeader, (x) => x.bg(ri % 2 === 1 ? alpha(t.raised, 0.6) : '#00000000')
        .when(ri > 0, (y) => y.border_t(1).border_color(alpha(t.border, 0.5))));

  const tableBody = (scrollable ? v_flex().w(totalW).min_w_full().flex_shrink(0) : v_flex().w_full().min_w_full())
    .child(rowShell(true, 0).children(headerCells.map((h, ci) => cell(h, headerTokens[ci], ci, true, 0))))
    .children(bodyRows.map((r, ri) => rowShell(false, ri).children(r.map((val, ci) => cell(val, bodyTokens[ri]?.[ci], ci, false, ri)))))
    .when(omitted > 0, (e) => e.child(
      div().w_full().px(9).py(5).border_t(1).border_color(alpha(t.border, 0.5)).text_size(10).text_color(t.dim)
        .child(`+${omitted}행 생략 · 상단 복사로 전체 확인`)
    ));

  return v_flex().id(idPrefix).relative().w_full().min_w(0).overflow_hidden().rounded(6)
    .border(1).border_color(t.border).bg(t.background)
    .when(showHeader, (e) => e.child(
      h_flex().w_full().min_w(0).px(9).py(4).gap(6).items_center().bg(t.raised).border_b(1).border_color(alpha(t.border, 0.75))
        .child(div().flex_1().min_w(0).truncate().text_size(10).text_color(t.muted).child(captionText))
        .child(h_flex().id(`${idPrefix}-cp`).px(6).py(2).gap(4).rounded(4).cursor_pointer().flex_shrink(0).items_center()
          .text_size(9.5).text_color(copied ? sem.done : t.muted)
          .hover((st) => st.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { cx.stop_propagation(); copyTextToClipboard(selCtx?.view || null, idPrefix, copyMd, cx); })
          .child(uiIcon(copied ? 'check' : 'copy', 10, copied ? sem.done : t.muted))
          .child(copied ? '복사됨' : '복사'))
    ))
    .child(scrollable
      ? v_flex().id(scrollId).w_full().min_w(0).items_start().overflow_x_scroll().pb(10).child(tableBody)
      : v_flex().w_full().min_w(0).child(tableBody))
    .when(scrollable, (e) => e.child(
      div().absolute().left(0).right(0).bottom(0).h(10).bg(t.raised).border_t(1).border_color(alpha(t.border, 0.5))
        .child(Scrollbar.horizontal(scrollId).mode('always'))
    ));
};

export const renderMarkdownBlocks = (idPrefix, text, t, selCtx = null) => {
  const blocks = parseRenderedBlocks(text);
  if (blocks.length === 0) return div();
  if (blocks.length === 1 && blocks[0].type === 'markdown') {
    return div().w_full().max_w_full().min_w(0).overflow_hidden()
      .child(attachInteractive(TextView.markdown(idPrefix, blocks[0].wrapped), idPrefix, t, selCtx));
  }
  return v_flex().w_full().min_w(0).overflow_hidden().gap(8)
    .children(blocks.map((blk, i) => {
      if (blk.type === 'table') return renderGfmTable(`${idPrefix}-tbl-${i}`, blk, t, selCtx);
      if (blk.type === 'code' || blk.type === 'structure') return renderCodeBlock(`${idPrefix}-${blk.type}-${i}`, blk, t, selCtx);
      return div().w_full().min_w(0).overflow_hidden()
        .child(attachInteractive(TextView.markdown(`${idPrefix}-md-${i}`, blk.wrapped), `${idPrefix}-md-${i}`, t, selCtx));
    }));
};
