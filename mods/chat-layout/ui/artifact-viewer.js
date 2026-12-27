import { div, image } from 'gpui-kit';
import { Input, InputState, h_flex, v_flex } from 'gpui-base';
import { appHome, checking, closeOverlay, exec, hc, home, layout, notify, openOverlay, props, readTextFile, run, setShared, shared } from 'herdr';
import { submitArtifactReview } from '../lib/answer-dispatch.js';
import { resolveReviewSessionAddr } from '../lib/artifact-review.js';
import { filterArtifactItems, formatArtifactTimestamp, sortArtifactsNewestFirst } from '../lib/artifact-state.js';
import { ARTIFACT_KEY, ARTIFACT_LIST_KEY, COMPOSER_INSERT_KEY, FEED_ARTIFACT_KEY, TARGET_KEY } from '../lib/channels.js';
import { alpha, baseName, fnvHash, semanticTokens } from '../lib/format.js';
import { ensureHtmlPreview, formatArtifactBodyText, isHtmlArt, openHtmlInBrowser } from '../lib/html-preview.js';
import { isImgArt } from '../lib/media.js';
import { openRightPanel } from '../lib/right-drawer.js';
import { copyArtifactAddress } from '../lib/message-copy.js';
import { buildHtmlToolbarItems, ensureArtImgSize, renderHtmlPreviewBody, resolveHtmlArtContext } from './html-viewer-ui.js';
import { badge, modalHeader, reloadBtn, uiIcon, uiSpinner } from './primitives.js';
import { renderMarkdownBlocks } from './table-view.js';

const ensureReviewInput = (view) => {
  if (view.artifactReviewInput) return view.artifactReviewInput;
  const inp = InputState.new({ placeholder: '수정 요청·리뷰 의견 입력 후 Enter…' });
  inp.on('submit', (_ev, nextCx) => {
    const ctx = view._artReviewCtx;
    const comment = String(inp.value() || '').trim();
    if (!ctx?.session || !comment) return;
    submitArtifactReview(ctx.session, ctx.name, 'review', view, nextCx, {
      hc, notify, setShared, insertKey: COMPOSER_INSERT_KEY, comment, artPath: ctx.path, checkScreenMenu: true,
      onDone: (ok) => { if (ok) { inp.set_value(''); view.artReviewOpen = false; } },
    });
  });
  view.artifactReviewInput = inp;
  return inp;
};

const toolBtn = (id, iconName, label, active, t, onClick, iconColor = null) =>
  h_flex().id(id).h(26).px(label ? 7 : 6).gap(4).flex_shrink(0).items_center().justify_center().rounded(6).cursor_pointer()
    .bg(active ? alpha(t.accent, 0.2) : t.raised)
    .border(1).border_color(active ? t.accent : alpha(t.border, 0.8))
    .text_size(10).font_medium().text_color(active ? t.accent : t.muted)
    .hover((st) => st.bg(t.hover).border_color(t.accent).text_color(t.foreground))
    .on_click(onClick)
    .child(uiIcon(iconName, 11, iconColor || (active ? t.accent : t.muted)))
    .when(Boolean(label), (e) => e.child(label));

export const renderArtifactViewer = (ctx, isSidebar = false) => {
  const { view, t, cx } = ctx;
  const sem = semanticTokens(t);
  const p = props() || {};
  const overlayId = p.overlay;
  const listBundle = isSidebar ? (shared(ARTIFACT_LIST_KEY) || {}) : {};
  const listItems = Array.isArray(listBundle.items) ? listBundle.items : [];
  const listMachine = listBundle.machine || null;
  const stale = isSidebar && Boolean(ctx.art?.session) && Boolean(listBundle.address)
    && ctx.art.session !== listBundle.address && !listItems.some((it) => it.path === ctx.art.path);
  const art = stale
    ? { path: '', name: '', machine: null, kind: '' }
    : (ctx.art || { path: p.path || '', name: p.name || '', session: p.session || '', machine: p.machine || null, kind: p.kind || '' });
  const path = String(art.path || '');
  const name = String(art.name || baseName(path || 'artifact'));
  const imgMode = Boolean(path) && isImgArt(art);
  const artMachine = art.machine ?? listMachine ?? null;
  const { htmlMode, htmlRenderMode, htmlVp, homeDir, htmlEntry, showHtmlRender } = imgMode
    ? { htmlMode: false, htmlRenderMode: false, htmlVp: 'desktop', homeDir: '', htmlEntry: null, showHtmlRender: false }
    : resolveHtmlArtContext(view, art, artMachine, cx, { appHome, exec, checking, home });
  const imgKind = artMachine ? 'remote' : 'local';
  const imgKey = imgMode ? `${imgKind}|${imgKind === 'remote' ? artMachine : ''}|${path}` : '';
  const cached = imgMode ? view.imgCache.get(imgKey) : null;
  const rel = cached?.status === 'ready' ? cached.rel : (art.rel || '');
  const showZoom = imgMode || (showHtmlRender && htmlEntry?.status === 'ready' && Boolean(htmlEntry.rel));
  const zoom = view.viewerZoom || 1;
  const bodyText = formatArtifactBodyText(name, view.artifactContent, htmlMode);
  const artIcon = imgMode ? 'image' : (htmlMode ? 'globe' : 'file-text');
  const mdId = `artifact-md-${isSidebar ? 'sb' : 'md'}-${fnvHash(path || name)}`;
  const scrollId = isSidebar ? 'av-sb-scroll' : 'av-md-scroll';
  const emptyMsg = isSidebar && listBundle.loading
    ? '현재 세션의 아티팩트를 불러오는 중…'
    : (isSidebar && listBundle.address && listItems.length === 0
      ? '이 세션에 저장된 아티팩트나 이미지가 없습니다.'
      : '목록이나 채팅의 아티팩트/이미지를 클릭하면 여기서 바로 볼 수 있습니다.');

  const cpHdrId = isSidebar ? 'av-sb-copy-path' : 'av-md-copy-path';
  const copied = view.copiedId === cpHdrId;
  const matchedListItem = path ? listItems.find((it) => it.path === path) : null;
  const reviewSession = resolveReviewSessionAddr(art.session ? art : matchedListItem, listBundle, shared(TARGET_KEY));
  const canApprove = Boolean(path) && !imgMode && Boolean(reviewSession);
  if (art.openReview && !view._artReviewOpenedFor || (art.openReview && view._artReviewOpenedFor !== path)) {
    view._artReviewOpenedFor = path;
    view.artReviewOpen = true;
  }
  view._artReviewCtx = canApprove ? { session: reviewSession, name, path } : null;
  const reviewInput = canApprove && view.artReviewOpen ? ensureReviewInput(view) : null;
  const onReview = (mode) => (_ev, nextCx) => {
    if (mode === 'review-toggle') {
      view.artReviewOpen = !view.artReviewOpen;
      if (view.artReviewOpen) ensureReviewInput(view).focus?.();
      nextCx.notify();
      return;
    }
    const comment = mode === 'review' ? String(view.artifactReviewInput?.value?.() || '').trim() : '';
    if (mode === 'review' && !comment) { ensureReviewInput(view).focus?.(); return; }
    submitArtifactReview(reviewSession, name, mode, view, nextCx, {
      hc, notify, setShared, insertKey: COMPOSER_INSERT_KEY, comment, artPath: path, checkScreenMenu: true,
      onDone: (ok) => { if (ok && mode === 'review') { view.artifactReviewInput?.set_value?.(''); view.artReviewOpen = false; } },
    });
  };

  const htmlTools = htmlMode ? buildHtmlToolbarItems({
    idPrefix: isSidebar ? 'av-sb' : 'av-md', view, art, artMachine, htmlContent: view.artifactContent || '', t, compact: isSidebar, appHome, exec, homeDir, checking,
  }) : [];
  const actionEls = [
    ...htmlTools,
    canApprove ? toolBtn(isSidebar ? 'av-sb-approve' : 'av-md-approve', 'check', '승인', true, t, onReview('approve')) : null,
    canApprove ? toolBtn(isSidebar ? 'av-sb-review' : 'av-md-review', 'pencil', '리뷰', Boolean(view.artReviewOpen), t, onReview('review-toggle')) : null,
    canApprove ? toolBtn(isSidebar ? 'av-sb-reject' : 'av-md-reject', 'x', '거절', false, t, onReview('reject'), sem.blocked) : null,
    path ? toolBtn(cpHdrId, copied ? 'check' : 'copy', isSidebar ? '' : (copied ? '복사됨' : '주소 복사'), copied, t, (_e, nextCx) => copyArtifactAddress(view, cpHdrId, path, nextCx, notify), copied ? sem.done : t.muted) : null,
    showZoom ? toolBtn('av-zm', 'minus', '', false, t, (_e, nextCx) => { view.viewerZoom = Math.max(0.25, Math.round((zoom - 0.25) * 100) / 100); nextCx.notify(); }) : null,
    showZoom ? div().px(3).text_size(10).font_semibold().text_color(t.muted).child(`${Math.round(zoom * 100)}%`) : null,
    showZoom ? toolBtn('av-zp', 'plus', '', false, t, (_e, nextCx) => { view.viewerZoom = Math.min(4, Math.round((zoom + 0.25) * 100) / 100); nextCx.notify(); }) : null,
    isSidebar && path ? toolBtn('av-popout', 'maximize', '', false, t, () => {
      view.openArtifactViewer({ ...art, rel: rel || art.rel || '', session: reviewSession, machine: artMachine });
    }) : null,
    !isSidebar && path ? toolBtn('av-dock', 'panel-right', '사이드바', false, t, () => {
      setShared(ARTIFACT_KEY, { path, name, kind: art.kind || '', session: reviewSession, machine: artMachine, rel: rel || '', pinned: true });
      if (overlayId) closeOverlay(overlayId);
      openRightPanel('artifacts', { shared, setShared, run, openOverlay, closeOverlay, layout });
    }) : null,
    path && !imgMode ? reloadBtn('av-reload', Boolean(view.artifactLoading || htmlEntry?.status === 'loading'), t, (_e, nextCx) => {
      view.loadArtifact(nextCx, { ...art, machine: artMachine }, true);
      if (htmlRenderMode) ensureHtmlPreview(view, { ...art, machine: artMachine }, { appHome, exec, cx: nextCx, viewport: htmlVp, htmlContent: view.artifactContent || '', force: true, checking, homeDir });
    }) : null,
  ].filter(Boolean);

  const reviewBar = reviewInput
    ? h_flex().w_full().min_w(0).px(10).py(6).gap(6).items_center().bg(alpha(t.accent, 0.08)).border_b(1).border_color(alpha(t.accent, 0.4))
        .child(h_flex().flex_1().min_w(0).h(28).px(8).items_center().rounded(6).bg(t.background).border(1).border_color(t.accent)
          .child(Input.new(reviewInput).w_full().min_w(0).text_size(11).text_color(t.foreground).bg('#00000000')))
        .child(toolBtn('av-review-send', 'arrow-up', '리뷰 전송', true, t, onReview('review')))
    : null;

  const sidebarHeader = v_flex().w_full().min_w(0).flex_shrink(0).bg(t.chrome).border_b(1).border_color(t.border)
    .child(h_flex().w_full().min_w(0).px(10).py(6).gap(6).items_center()
      .child(uiIcon(artIcon, 13, (imgMode || htmlMode) ? t.accent : t.muted))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(h_flex().w_full().min_w(0).gap(5).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_semibold().text_color(t.foreground).child(name))
          .when(Boolean(matchedListItem?.ownerName || listBundle.address), (e) => e.child(badge(matchedListItem?.ownerName || listBundle.label || listBundle.address, t, true))))
        .child(div().id(`${cpHdrId}-sub`).text_size(9.5).text_color(sem.subtleText).truncate()
          .when(Boolean(path), (el) => el.cursor_pointer().hover((st) => st.text_color(t.accent))
            .on_click((_e, nextCx) => copyArtifactAddress(view, cpHdrId, path, nextCx, notify)))
          .child(path || (listBundle.folder || '사이드바 아티팩트')))))
    .when(actionEls.length > 0, (e) => e.child(
      h_flex().w_full().min_w(0).min_h(34).px(10).py(4).gap(4).items_center().flex_wrap()
        .bg(alpha(t.surface, 0.7)).border_t(1).border_color(alpha(t.border, 0.6))
        .children(actionEls)
    ));

  const nat = imgMode && rel ? (ensureArtImgSize(view, rel, cx, { appHome, exec, readTextFile, checking }) || { w: 1200, h: 800 }) : { w: 1200, h: 800 };
  const boxW = isSidebar ? Math.max(180, Math.round((view.rightSidebarWidth || 420) - 44)) : 780;
  const maxH = isSidebar ? Math.max(180, Math.round(boxW * 1.15)) : 520;
  const fitScale = Math.min(boxW / nat.w, maxH / nat.h, 1);
  const drawW = Math.max(64, Math.round(nat.w * fitScale * zoom));
  const drawH = Math.max(48, Math.round(nat.h * fitScale * zoom));
  const mdSelCtx = { view, msgKey: mdId, machine: artMachine, availW: boxW };

  return v_flex().size_full().bg(t.popover).text_color(t.foreground).overflow_hidden()
    .when(!isSidebar, (e) => e.border(1).border_color(t.border)
      .on_key_down((ev, nextCx) => {
        if (String(ev.key || '').toLowerCase() === 'escape') {
          if (overlayId) closeOverlay(overlayId);
          nextCx.stop_propagation();
        }
      }))
    .child(isSidebar
      ? sidebarHeader
      : modalHeader(t, { id: 'av-md-hdr', iconName: artIcon, title: name, subtitle: path, actions: actionEls, closeId: 'av-close', onClose: () => { if (overlayId) closeOverlay(overlayId); } }))
    .when(Boolean(reviewBar), (e) => e.child(reviewBar))
    .when(isSidebar && listItems.length > 0, (e) => {
      const filtered = sortArtifactsNewestFirst(filterArtifactItems(listItems, view.artifactQuery, view.artifactKindFilter || 'all'));
      const listH = filtered.length === 0 ? 44 : Math.min(188, filtered.length * 30 + 12);
      return e.child(v_flex().id('av-list-scroll')
        .when(Boolean(view.artifactListScroll), (x) => x.track_scroll(view.artifactListScroll))
        .h(listH).flex_shrink(0).overflow_y_scrollbar().px(10).py(6).gap(3)
        .border_b(1).border_color(alpha(t.border, 0.8)).bg(alpha(t.chrome, 0.7))
        .when(filtered.length === 0, (x) => x.child(div().px(6).py(6).text_size(11).text_color(sem.subtleText).child('일치하는 아티팩트가 없습니다.')))
        .children(filtered.map((item, idx) => {
          const active = item.path === path, img = isImgArt(item), html = !img && isHtmlArt(item), itemCopied = view.copiedId === `av-li-cp-${idx}`;
          const tsText = formatArtifactTimestamp(item);
          return h_flex().id(`av-li-${idx}`).h(27).flex_shrink(0).px(8).gap(6).items_center().rounded(6).cursor_pointer()
            .bg(active ? t.selected : '#00000000').border(1).border_color(active ? t.accent : '#00000000')
            .hover((st) => st.bg(active ? t.selected : t.hover))
            .on_click((_ev, nextCx) => {
              view.viewerZoom = 1;
              const nextMachine = item.machine ?? listMachine ?? null;
              const cachedImg = img ? view.imgCache?.get?.(`${nextMachine ? 'remote' : 'local'}|${nextMachine || ''}|${item.path}`) : null;
              const nextRef = { path: item.path, name: item.name, kind: item.kind || (img ? 'image' : (html ? 'html' : '')), session: item.session || listBundle.address || '', machine: nextMachine, rel: cachedImg?.status === 'ready' ? cachedImg.rel : '', pinned: true };
              if (listBundle.address) view.selectedBySession?.set(listBundle.address, item.path);
              setShared(ARTIFACT_KEY, nextRef);
              setShared(FEED_ARTIFACT_KEY, { ...nextRef, ownerAddr: listBundle.address || shared(TARGET_KEY) || '', seq: Date.now() });
              run('layout.show', { id: 'feed' });
              run('layout.hide', { id: 'thread' });
              if (img) {
                const k = nextMachine ? 'remote' : 'local';
                view.imgCache?.ensure?.(nextCx, { key: `${k}|${k === 'remote' ? nextMachine : ''}|${item.path}`, src: item.path, label: item.name, kind: k, machine: nextMachine, explicit: true });
              } else {
                view.loadArtifact?.(nextCx, nextRef, true);
              }
              nextCx?.notify?.();
            })
            .child(uiIcon(img ? 'image' : (html ? 'globe' : 'file-text'), 11.5, (img || html) ? t.accent : t.muted))
            .child(div().flex_1().min_w(0).truncate().text_size(11).font_medium().text_color(active ? t.foreground : t.muted).child(item.name))
            .when(Boolean(tsText), (x) => x.child(div().flex_shrink(0).text_size(9.5).text_color(sem.subtleText).child(tsText)))
            .when(Boolean(item.ownerName), (x) => x.child(badge(item.ownerName, t, false)))
            .child(h_flex().id(`av-li-cp-${idx}`).size(20).rounded(4).items_center().justify_center().cursor_pointer()
              .hover((st) => st.bg(t.selected))
              .on_click((_ev, nextCx) => { nextCx.stop_propagation(); copyArtifactAddress(view, `av-li-cp-${idx}`, item.path, nextCx, notify); })
              .child(uiIcon(itemCopied ? 'check' : 'copy', 10.5, itemCopied ? sem.done : sem.subtleText)))
            .child(badge(img ? 'img' : (html ? 'html' : 'doc'), t, active));
        })));
    })
    .child(v_flex().id(scrollId).track_scroll(view.artifactScroll).flex_1().min_w(0).min_h(0).w_full().overflow_y_scrollbar().p(14).bg(t.background)
      .when(!path, (e) => e.child(div().text_size(12).text_color(sem.subtleText).child(emptyMsg)))
      .when(imgMode && Boolean(rel), (e) => e.child(
        v_flex().id('av-img-open').w_full().min_w(0).gap(6).p(8).rounded(8).cursor_pointer()
          .bg(t.surface).border(1).border_color(t.border).hover((st) => st.border_color(t.accent))
          .on_click(() => view.openArtifactViewer({ ...art, rel, session: reviewSession, machine: artMachine }))
          .child(div().id('av-img-wrap').w_full().min_w(0).overflow_x_scroll().flex().items_center().justify_center().child(image(rel).w(drawW).h(drawH).rounded(4)))
          .child(div().text_size(10).text_color(sem.subtleText).text_center().child('클릭하여 메인 패널 뎁스로 크게 보기'))
      ))
      .when(imgMode && !rel, (e) => e.child(h_flex().gap(6).items_center()
        .when(cached?.status !== 'error', (x) => x.child(uiSpinner(12, t.accent)))
        .child(div().text_size(12).text_color(cached?.status === 'error' ? sem.blocked : t.muted)
          .child(cached?.status === 'error' ? '이미지를 불러오지 못했습니다.' : '이미지 로딩 중…'))))
      .when(showHtmlRender, (e) => e.child(renderHtmlPreviewBody({
        idPrefix: isSidebar ? 'av-sb' : 'av-md', view, entry: htmlEntry, viewport: htmlVp, bodyText, t, boxW, maxH, zoom, isSidebar,
        onOpenFull: () => view.openArtifactViewer({ ...art, rel: htmlEntry?.rel || '', session: reviewSession, machine: artMachine }),
        onOpenBrowser: (nextCx) => openHtmlInBrowser(path, nextCx, { appHome, machine: artMachine, htmlContent: view.artifactContent || '', homeDir }),
        renderSource: () => v_flex().w_full().min_w(0).overflow_hidden().child(renderMarkdownBlocks(mdId, bodyText, t, mdSelCtx)),
      })))
      .when(Boolean(path) && !imgMode && !showHtmlRender && view.artifactLoading, (e) => e.child(h_flex().gap(6).items_center()
        .child(uiSpinner(12, t.accent))
        .child(div().text_size(12).text_color(t.muted).child('아티팩트를 불러오는 중…'))))
      .when(Boolean(path) && !imgMode && !showHtmlRender && Boolean(view.artifactError), (e) => e.child(div().text_size(12).text_color(sem.blocked).child(view.artifactError)))
      .when(Boolean(path) && !imgMode && !showHtmlRender && !view.artifactLoading && !view.artifactError && Boolean(bodyText), (e) => e.child(
        v_flex().w_full().min_w(0).overflow_hidden().child(renderMarkdownBlocks(mdId, bodyText, t, mdSelCtx))
      ))
      .when(Boolean(path) && !imgMode && !showHtmlRender && !view.artifactLoading && !view.artifactError && !bodyText, (e) => e.child(
        div().text_size(12).text_color(sem.subtleText).child('빈 파일입니다.')
      )));
};
