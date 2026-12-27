import { div, image } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { alpha, semanticTokens } from '../lib/format.js';
import { ensureHtmlPreview, isHtmlArt, openHtmlInBrowser, resolveHtmlViewport } from '../lib/html-preview.js';
import { IMG_SIZE_PY, parseSizeLine, parseSvgSize } from '../lib/image-zoom.js';
import { buildPythonCandidates } from '../lib/py-transport.js';
import { uiIcon, uiSpinner } from './primitives.js';

export const ensureArtImgSize = (view, rel, cx, { appHome, exec, readTextFile, checking, onSize = null }) => {
  if (!rel) return null;
  const sizes = view.artImgSizes || (view.artImgSizes = new Map());
  if (sizes.has(rel)) return sizes.get(rel);
  if (!cx || checking()) return null;
  sizes.set(rel, null);
  const abs = `${appHome().replace(/[\\/]+$/, '')}/${rel}`;
  cx.spawn(async (nextCx) => {
    let sz = /\.svg$/i.test(rel) ? parseSvgSize(await readTextFile(abs).catch(() => null)) : null;
    if (!sz && !/\.svg$/i.test(rel)) {
      for (const [py, pre] of buildPythonCandidates(null, appHome())) {
        const res = await exec(py, [...pre, '-B', '-c', IMG_SIZE_PY, abs], { timeout: 4000 }).catch(() => null);
        if (res?.code === 0 && (sz = parseSizeLine(res.stdout))) break;
      }
    }
    if (sz) { sizes.set(rel, sz); onSize?.(sz); nextCx.notify(); }
  });
  return null;
};

export const resolveHtmlArtContext = (view, art, artMachine, cx, { appHome, exec, checking, home }) => {
  const htmlMode = Boolean(art?.path) && isHtmlArt(art);
  if (!htmlMode) return { htmlMode: false, htmlRenderMode: false, htmlVp: 'desktop', homeDir: '', htmlEntry: null, showHtmlRender: false };
  const htmlRenderMode = view.htmlViewMode !== 'source';
  const htmlVp = view.htmlViewport === 'mobile' ? 'mobile' : 'desktop';
  const homeDir = String(home?.() || '');
  const remoteBlocked = Boolean(artMachine && (view.artifactError || (!view.artifactLoading && !view.artifactContent)));
  const htmlEntry = (htmlRenderMode && !remoteBlocked)
    ? ensureHtmlPreview(view, { ...art, machine: artMachine }, { appHome, exec, cx, viewport: htmlVp, htmlContent: view.artifactContent || '', checking, homeDir })
    : null;
  return { htmlMode, htmlRenderMode, htmlVp, homeDir, htmlEntry, showHtmlRender: htmlRenderMode && !remoteBlocked };
};

const htmlSegToggle = (idPrefix, items, activeVal, onSelect, t) => {
  const thumbBg = t.raised && t.raised !== t.surface ? t.raised : alpha(t.foreground, 0.09);
  return h_flex().id(idPrefix).h(25).flex_shrink(0).p(2).gap(2).items_center()
    .rounded(7).bg(t.surface).border(1).border_color(alpha(t.border, 0.75))
    .children(items.map((opt) => {
      const active = activeVal === opt.value;
      return h_flex().id(`${idPrefix}-${opt.id}`).when(Boolean(opt.tip), (e) => e.tooltip(opt.tip))
        .h_full().px(opt.icon ? 6 : 7).gap(3).flex_shrink(0).items_center().justify_center().rounded(5).cursor_pointer()
        .bg(active ? thumbBg : '#00000000')
        .text_size(10).font_medium()
        .text_color(active ? t.foreground : t.muted)
        .when(!active, (e) => e.hover((st) => st.bg(alpha(t.foreground, 0.05)).text_color(t.foreground)))
        .on_click((_e, nextCx) => {
          nextCx.stop_propagation();
          onSelect(opt.value, nextCx);
        })
        .when(Boolean(opt.icon), (e) => e.child(uiIcon(opt.icon, 10.5, active ? t.accent : t.muted)))
        .child(opt.label);
    }));
};

export const buildHtmlToolbarItems = ({
  idPrefix, view, art, artMachine, htmlContent = '', t, compact = false, appHome, exec, homeDir = '', checking = null,
}) => {
  const mode = view.htmlViewMode === 'source' ? 'source' : 'render';
  const viewport = view.htmlViewport === 'mobile' ? 'mobile' : 'desktop';
  const triggerRender = (nextCx, vp, force = false) => {
    ensureHtmlPreview(view, { ...art, machine: artMachine }, {
      appHome, exec, cx: nextCx, viewport: vp, htmlContent, force, checking, homeDir,
    });
  };
  const modeSeg = htmlSegToggle(`${idPrefix}-hmode`, [
    { id: 'render', value: 'render', label: '렌더', icon: 'eye', tip: 'HTML 페이지 렌더링 보기' },
    { id: 'source', value: 'source', label: '소스', icon: 'code', tip: 'HTML 소스 코드 보기' },
  ], mode, (val, nextCx) => {
    view.htmlViewMode = val;
    if (val === 'render') triggerRender(nextCx, viewport, false);
    nextCx.notify();
  }, t);

  const vpSeg = mode === 'render'
    ? htmlSegToggle(`${idPrefix}-hvp`, [
      { id: 'desktop', value: 'desktop', label: '1280', tip: '데스크톱 뷰포트 (1280×900)' },
      { id: 'mobile', value: 'mobile', label: '390', tip: '모바일 뷰포트 (390×844)' },
    ], viewport, (val, nextCx) => {
      view.htmlViewport = val;
      view.viewerZoom = 1;
      triggerRender(nextCx, val, false);
      nextCx.notify();
    }, t)
    : null;

  const browserBtn = h_flex().id(`${idPrefix}-hbrowser`).tooltip('시스템 브라우저에서 열기')
    .h(25).px(compact ? 6 : 7).gap(4).flex_shrink(0).items_center().justify_center().rounded(6).cursor_pointer()
    .bg(t.raised).border(1).border_color(alpha(t.border, 0.8))
    .text_size(10).font_medium().text_color(t.muted)
    .hover((st) => st.bg(t.hover).border_color(t.accent).text_color(t.foreground))
    .on_click((_e, nextCx) => {
      nextCx.stop_propagation();
      openHtmlInBrowser(art.path, nextCx, { appHome, machine: artMachine, htmlContent, homeDir });
    })
    .child(uiIcon('globe', 11, t.accent))
    .when(!compact, (e) => e.child('브라우저'));

  return [modeSeg, vpSeg, browserBtn].filter(Boolean);
};

export const renderHtmlPreviewBody = ({
  idPrefix, view, entry, viewport = 'desktop', bodyText = '', t, boxW = 720, maxH = 540, zoom = 1,
  isSidebar = false, onOpenFull = null, onOpenBrowser = null, renderSource = null,
}) => {
  const sem = semanticTokens(t);
  const vp = resolveHtmlViewport(viewport);
  if (entry?.status === 'ready' && entry.rel) {
    const natW = entry.w || vp.width;
    const natH = entry.h || vp.height;
    const fitScale = Math.min(boxW / natW, maxH / natH, 1);
    const drawW = Math.max(120, Math.round(natW * fitScale * zoom));
    const drawH = Math.max(80, Math.round(natH * fitScale * zoom));
    const hint = isSidebar ? '클릭하여 메인 패널 뎁스로 크게 보기' : '클릭하여 시스템 브라우저에서 열기';
    return v_flex().id(`${idPrefix}-html-card`).w_full().min_w(0).gap(6).p(8).rounded(8).cursor_pointer()
      .bg(t.surface).border(1).border_color(t.border).hover((st) => st.border_color(t.accent))
      .on_click((_e, nextCx) => {
        if (isSidebar && onOpenFull) onOpenFull(nextCx);
        else if (onOpenBrowser) onOpenBrowser(nextCx);
      })
      .child(div().id(`${idPrefix}-html-img-wrap`).w_full().min_w(0).overflow_x_scroll()
        .flex().items_center().justify_center()
        .child(image(entry.rel).w(drawW).h(drawH).rounded(4)))
      .child(div().text_size(10).text_color(sem.subtleText).text_center().child(`${natW}×${natH} · ${hint}`));
  }

  if (entry?.status === 'error') {
    return v_flex().w_full().min_w(0).gap(10)
      .child(h_flex().w_full().min_w(0).px(10).py(8).gap(8).items_center().rounded(7)
        .bg(alpha(sem.blocked, 0.1)).border(1).border_color(alpha(sem.blocked, 0.35))
        .child(uiIcon('alert', 12, sem.blocked))
        .child(div().flex_1().min_w(0).text_size(11).text_color(t.foreground).child(entry.error || 'HTML 렌더링 실패'))
        .child(h_flex().id(`${idPrefix}-html-err-src`).h(23).px(7).gap(3).rounded(5).flex_shrink(0).items_center().cursor_pointer()
          .bg(t.raised).border(1).border_color(alpha(t.border, 0.8))
          .text_size(10).font_medium().text_color(t.muted)
          .hover((st) => st.bg(t.hover).text_color(t.foreground))
          .on_click((_e, nextCx) => { view.htmlViewMode = 'source'; nextCx.notify(); })
          .child(uiIcon('code', 10, t.muted)).child('소스'))
        .when(Boolean(onOpenBrowser), (e) => e.child(
          h_flex().id(`${idPrefix}-html-err-br`).h(23).px(7).gap(3).rounded(5).flex_shrink(0).items_center().cursor_pointer()
            .bg(t.raised).border(1).border_color(alpha(t.border, 0.8))
            .text_size(10).font_medium().text_color(t.muted)
            .hover((st) => st.bg(t.hover).text_color(t.foreground))
            .on_click((_e, nextCx) => onOpenBrowser(nextCx))
            .child(uiIcon('globe', 10, t.accent)).child('브라우저')
        )))
      .when(Boolean(bodyText && renderSource), (e) => e.child(renderSource()));
  }

  return h_flex().gap(6).items_center()
    .child(uiSpinner(12, t.accent))
    .child(div().text_size(12).text_color(t.muted).child('HTML 페이지 렌더링 중…'));
};
