import { div, image } from 'gpui-kit';
import { Input, InputState, h_flex, v_flex } from 'gpui-base';
import { appHome, checking, exec, hc, home, notify, readTextFile, setShared, settings, shared } from 'herdr';
import { submitArtifactReview } from '../lib/answer-dispatch.js';
import { resolveReviewSessionAddr } from '../lib/artifact-review.js';
import { resolveAdjacentArtifact, sortArtifactsNewestFirst } from '../lib/artifact-state.js';
import { ARTIFACT_KEY, ARTIFACT_LIST_KEY, COMPOSER_INSERT_KEY, FEED_ARTIFACT_KEY, TARGET_KEY } from '../lib/channels.js';
import { alpha, baseName, fnvHash, semanticTokens } from '../lib/format.js';
import { ensureHtmlPreview, formatArtifactBodyText, isHtmlArt, openHtmlInBrowser } from '../lib/html-preview.js';
import { ImageZoomController, ZOOM_STEP, eventLocalPoint, windowPointMinusOrigin } from '../lib/image-zoom.js';
import { isImgArt } from '../lib/media.js';
import { copyArtifactAddress } from '../lib/message-copy.js';
import { buildHtmlToolbarItems, ensureArtImgSize, renderHtmlPreviewBody, resolveHtmlArtContext } from './html-viewer-ui.js';
import { badge, reloadBtn, uiIcon, uiSpinner } from './primitives.js';
import { renderMarkdownBlocks } from './table-view.js';

const uiScale = () => { const z = Number(settings()?.zoom); return z > 0 && Number.isFinite(z) ? z : 1; };

const ensureDepthReviewInput = (view) => {
  if (view.artifactReviewInput) return view.artifactReviewInput;
  const inp = InputState.new({ placeholder: '수정 요청·리뷰 의견 입력 후 Enter…' });
  inp.on('submit', (_ev, nextCx) => {
    const ctx = view._artReviewCtx, comment = String(inp.value() || '').trim();
    if (!ctx?.session || !comment) return;
    submitArtifactReview(ctx.session, ctx.name, 'review', view, nextCx, {
      hc, notify, setShared, insertKey: COMPOSER_INSERT_KEY, comment, artPath: ctx.path, checkScreenMenu: true,
      onDone: (ok) => { if (ok) { inp.set_value(''); view.artReviewOpen = false; view.depthFocus?.focus?.(); } },
    });
  });
  return (view.artifactReviewInput = inp);
};

const depthBtn = (id, iconName, label, active, t, onClick, iconColor = null, tip = '') =>
  h_flex().id(id).when(Boolean(tip), (e) => e.tooltip(tip))
    .h(25).px(label ? 7 : 6).gap(4).flex_shrink(0).items_center().justify_center().rounded(6).cursor_pointer()
    .bg(active ? alpha(t.accent, 0.2) : t.raised).border(1).border_color(active ? t.accent : alpha(t.border, 0.8))
    .text_size(10).font_medium().text_color(active ? t.accent : t.muted)
    .hover((st) => st.bg(t.hover).border_color(t.accent).text_color(t.foreground)).on_click(onClick)
    .child(uiIcon(iconName, 11, iconColor || (active ? t.accent : t.muted))).when(Boolean(label), (e) => e.child(label));

export const closeFeedArtifactDepth = (view, cx) => {
  if (view) { view.artReviewOpen = false; view.depthZoomCtrl?.dragEnd?.(); }
  setShared(FEED_ARTIFACT_KEY, null);
  cx?.notify?.();
};

export const renderFeedArtifactDepth = (ctx) => {
  const { view, t, cx, target } = ctx;
  const art = shared(FEED_ARTIFACT_KEY);
  if (!art?.path || (art.ownerAddr && target?.address && art.ownerAddr !== target.address)) return null;

  const sem = semanticTokens(t), path = String(art.path || ''), name = String(art.name || baseName(path || 'artifact'));
  const imgMode = isImgArt(art), artMachine = art.machine ?? ctx.targetMachine ?? null;
  const loadKey = `${path}|${artMachine || ''}`, seqKey = art.seq || loadKey;
  if (view._depthArtSeq !== seqKey) {
    view._depthArtSeq = seqKey; view._depthImgRel = ''; view.viewerZoom = 1;
    view.depthZoomCtrl = new ImageZoomController({ wantW: Math.max(420, (view.feedWidth || 720) - 24), wantH: 580, uiScale: uiScale() });
    if (!checking() && cx && !art.openReview) cx.timer.after(20, (nextCx) => { view.depthFocus?.focus?.(); nextCx.notify(); });
  }
  if (!checking() && cx) {
    if (imgMode) {
      const k = artMachine ? 'remote' : 'local', imgKey = `${k}|${k === 'remote' ? artMachine : ''}|${path}`;
      if (!view.imgCache?.get?.(imgKey)) view.imgCache?.ensure?.(cx, { key: imgKey, src: path, label: name, kind: k, machine: artMachine, explicit: true });
    } else if (view.artifactLoadedKey !== loadKey && !view.artifactLoading) view.loadArtifact(cx, { ...art, machine: artMachine }, false);
  }

  const listBundle = shared(ARTIFACT_LIST_KEY) || {};
  const listItems = sortArtifactsNewestFirst(Array.isArray(listBundle.items) ? listBundle.items : []);
  const curArtIdx = listItems.findIndex((it) => it.path === path), hasMultiArts = listItems.length > 1;
  const reviewSession = resolveReviewSessionAddr(art.session ? art : (curArtIdx >= 0 ? listItems[curArtIdx] : null), listBundle, target?.address || shared(TARGET_KEY));
  const stepArtifact = (delta, nextCx) => {
    const { next } = resolveAdjacentArtifact(listItems, path, delta);
    if (!next?.path) return;
    const nextMach = next.machine ?? listBundle.machine ?? artMachine ?? null, nextImg = isImgArt(next);
    const k = nextMach ? 'remote' : 'local', imgKey = `${k}|${nextMach || ''}|${next.path}`;
    const nextCached = nextImg ? view.imgCache?.get?.(imgKey) : null;
    const nextRef = {
      path: next.path, name: next.name || baseName(next.path), kind: next.kind || (nextImg ? 'image' : ''),
      session: next.session || listBundle.address || reviewSession || '', machine: nextMach,
      rel: nextCached?.status === 'ready' ? nextCached.rel : '', ownerAddr: art.ownerAddr || target?.address || '', seq: Date.now(), pinned: true,
    };
    view.artReviewOpen = false;
    setShared(ARTIFACT_KEY, nextRef); setShared(FEED_ARTIFACT_KEY, nextRef);
    if (nextImg) view.imgCache?.ensure?.(nextCx, { key: imgKey, src: next.path, label: nextRef.name, kind: k, machine: nextMach, explicit: true });
    else view.loadArtifact?.(nextCx, nextRef, false);
    view.depthFocus?.focus?.(); nextCx?.notify?.();
  };

  const canApprove = !imgMode && Boolean(reviewSession);
  if (art.openReview && view._artReviewOpenedFor !== `${path}|${art.seq || 0}`) { view._artReviewOpenedFor = `${path}|${art.seq || 0}`; view.artReviewOpen = true; }
  view._artReviewCtx = canApprove ? { session: reviewSession, name, path } : null;
  const reviewInput = canApprove && view.artReviewOpen ? ensureDepthReviewInput(view) : null;
  const onReview = (mode) => (_ev, nextCx) => {
    if (mode === 'review-toggle') {
      view.artReviewOpen = !view.artReviewOpen;
      if (view.artReviewOpen) ensureDepthReviewInput(view).focus?.(); else view.depthFocus?.focus?.();
      nextCx.notify(); return;
    }
    const comment = mode === 'review' ? String(view.artifactReviewInput?.value?.() || '').trim() : '';
    if (mode === 'review' && !comment) { ensureDepthReviewInput(view).focus?.(); return; }
    submitArtifactReview(reviewSession, name, mode, view, nextCx, {
      hc, notify, setShared, insertKey: COMPOSER_INSERT_KEY, comment, artPath: path, checkScreenMenu: true,
      onDone: (ok) => { if (ok && mode === 'review') { view.artifactReviewInput?.set_value?.(''); view.artReviewOpen = false; view.depthFocus?.focus?.(); } },
    });
  };

  const imgKind = artMachine ? 'remote' : 'local';
  const imgCached = imgMode ? view.imgCache?.get?.(`${imgKind}|${imgKind === 'remote' ? artMachine : ''}|${path}`) : null;
  const rel = imgCached?.status === 'ready' ? imgCached.rel : (art.rel || '');
  const zoomCtrl = view.depthZoomCtrl || (view.depthZoomCtrl = new ImageZoomController({ wantW: Math.max(420, (view.feedWidth || 720) - 24), wantH: 580, uiScale: uiScale() }));
  zoomCtrl.syncUiScale(uiScale());
  if (imgMode && rel) {
    const nat = ensureArtImgSize(view, rel, cx, { appHome, exec, readTextFile, checking, onSize: (sz) => { if (view._depthImgRel === rel) view.depthZoomCtrl?.setNatural?.(sz.w, sz.h); } });
    if (view._depthImgRel !== rel) { view._depthImgRel = rel; if (nat) zoomCtrl.setNatural(nat.w, nat.h); zoomCtrl.refit(); }
    else if (nat && (zoomCtrl.natural.w !== nat.w || zoomCtrl.natural.h !== nat.h)) zoomCtrl.setNatural(nat.w, nat.h);
  }
  const { htmlMode, htmlRenderMode, htmlVp, homeDir, htmlEntry, showHtmlRender } = imgMode
    ? { htmlMode: false, htmlRenderMode: false, htmlVp: 'desktop', homeDir: '', htmlEntry: null, showHtmlRender: false }
    : resolveHtmlArtContext(view, art, artMachine, cx, { appHome, exec, checking, home });
  const rect = zoomCtrl.layoutRect(), cpId = 'feed-art-copy-path', copied = view.copiedId === cpId, htmlZoom = view.viewerZoom || 1;
  const bodyText = formatArtifactBodyText(name, view.artifactContent, htmlMode);
  const feedW = view.feedWidth || 720, compact = feedW < 620, availW = Math.max(260, Math.round(feedW - 44)), mdId = `feed-art-md-${fnvHash(loadKey)}`;
  const htmlTools = htmlMode ? buildHtmlToolbarItems({ idPrefix: 'feed-art', view, art, artMachine, htmlContent: view.artifactContent || '', t, compact, appHome, exec, homeDir, checking }) : [];
  const artIcon = imgMode ? 'image' : (htmlMode ? 'globe' : 'file-text');

  return v_flex().id('feed-artifact-depth').flex_1().w_full().min_w(0).min_h(0).bg(t.background).text_color(t.foreground).overflow_hidden()
    .when(Boolean(view.depthFocus), (e) => e.track_focus(view.depthFocus))
    .on_mouse_down('left', () => { if (!view.artReviewOpen) view.depthFocus?.focus?.(); })
    .on_key_down((ev, nextCx) => {
      const k = String(ev.key || '').toLowerCase(), ch = String(ev.key_char || ev.key || '').toLowerCase(), m = ev.modifiers || {};
      if (k === 'escape') {
        nextCx.stop_propagation();
        if (view.artReviewOpen) { view.artReviewOpen = false; view.depthFocus?.focus?.(); nextCx.notify(); return; }
        closeFeedArtifactDepth(view, nextCx); return;
      }
      if (view.artReviewOpen || m.platform || m.control || m.alt) return;
      if (hasMultiArts && (k === 'left' || k === 'arrowleft' || ch === '[')) { nextCx.stop_propagation(); stepArtifact(-1, nextCx); return; }
      if (hasMultiArts && (k === 'right' || k === 'arrowright' || ch === ']')) { nextCx.stop_propagation(); stepArtifact(1, nextCx); return; }
      if (imgMode && zoomCtrl.handleKey(ev.key_char ?? ev.key)) { nextCx.stop_propagation(); nextCx.notify(); }
    })
    .on_mouse_move((ev, nextCx) => {
      if (!imgMode || !zoomCtrl.drag || !zoomCtrl.dragOrigin) return;
      const pt = windowPointMinusOrigin(ev.position, zoomCtrl.dragOrigin, uiScale());
      if (zoomCtrl.dragMove(pt.x, pt.y)) nextCx.notify();
    })
    .on_mouse_up('left', (_ev, nextCx) => { if (zoomCtrl.dragEnd()) nextCx.notify(); })
    .on_hover((h, nextCx) => { if (!h && zoomCtrl.dragEnd()) nextCx.notify(); })
    .child(
      h_flex().id('feed-art-bar').w_full().min_w(0).overflow_hidden().min_h(40).flex_shrink(0).px(12).py(6).gap(6).items_center().bg(t.chrome).border_b(1).border_color(t.border)
        .child(depthBtn('feed-art-back', 'chevron-left', compact ? '' : '대화', false, t, (_e, nextCx) => closeFeedArtifactDepth(view, nextCx), t.foreground, '대화로 돌아가기 (Esc)'))
        .when(hasMultiArts, (e) => e
          .child(depthBtn('feed-art-prev', 'chevron-left', '', false, t, (_ev, nextCx) => stepArtifact(-1, nextCx), t.muted, '이전 아티팩트 (←)'))
          .child(div().flex_shrink(0).px(2).text_size(9.5).font_semibold().text_color(t.muted).child(`${curArtIdx >= 0 ? curArtIdx + 1 : 1}/${listItems.length}`))
          .child(depthBtn('feed-art-next', 'chevron-right', '', false, t, (_ev, nextCx) => stepArtifact(1, nextCx), t.muted, '다음 아티팩트 (→)')))
        .child(uiIcon(artIcon, 13, (imgMode || htmlMode) ? t.accent : t.muted))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(h_flex().w_full().min_w(0).gap(5).items_center()
            .child(div().min_w(0).truncate().text_size(12).font_semibold().text_color(t.foreground).child(name))
            .when(Boolean(artMachine && !compact), (e) => e.child(badge(artMachine, t, false))))
          .child(div().id('feed-art-path-sub').min_w(0).truncate().text_size(9.5).text_color(sem.subtleText).cursor_pointer()
            .hover((s) => s.text_color(t.accent)).on_click((_e, nextCx) => copyArtifactAddress(view, cpId, path, nextCx, notify)).child(path)))
        .children(htmlTools)
        .when(canApprove, (e) => e.child(depthBtn('feed-art-approve', 'check', compact ? '' : '승인', true, t, onReview('approve'), null, '승인')))
        .when(canApprove, (e) => e.child(depthBtn('feed-art-review', 'pencil', compact ? '' : '리뷰', Boolean(view.artReviewOpen), t, onReview('review-toggle'), null, '리뷰')))
        .when(canApprove, (e) => e.child(depthBtn('feed-art-reject', 'x', compact ? '' : '거절', false, t, onReview('reject'), sem.blocked, '거절')))
        .when(showHtmlRender && htmlEntry?.status === 'ready', (e) => e
          .child(depthBtn('feed-art-hzm', 'minus', '', false, t, (_ev, nextCx) => { view.viewerZoom = Math.max(0.25, Math.round((htmlZoom - 0.25) * 100) / 100); nextCx.notify(); }, t.muted, '축소'))
          .child(div().flex_shrink(0).px(3).text_size(9.5).font_semibold().text_color(t.muted).child(`${Math.round(htmlZoom * 100)}%`))
          .child(depthBtn('feed-art-hzp', 'plus', '', false, t, (_ev, nextCx) => { view.viewerZoom = Math.min(4, Math.round((htmlZoom + 0.25) * 100) / 100); nextCx.notify(); }, t.muted, '확대')))
        .when(imgMode && Boolean(rel), (e) => e
          .child(depthBtn('feed-art-zm', 'minus', '', false, t, (_ev, nextCx) => { zoomCtrl.zoomTo(zoomCtrl.z / ZOOM_STEP); nextCx.notify(); }, t.muted, '축소 (-)'))
          .child(h_flex().id('feed-art-zfit').tooltip('화면 맞춤 (0)').h(25).px(5).rounded(5).flex_shrink(0).items_center().cursor_pointer()
            .bg(zoomCtrl.fit ? alpha(t.accent, 0.16) : t.raised).border(1).border_color(zoomCtrl.fit ? t.accent : alpha(t.border, 0.7))
            .text_size(9.5).font_semibold().text_color(zoomCtrl.fit ? t.accent : t.muted)
            .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_ev, nextCx) => { zoomCtrl.refit(); nextCx.notify(); }).child(`${rect.pct}%`))
          .child(depthBtn('feed-art-zp', 'plus', '', false, t, (_ev, nextCx) => { zoomCtrl.zoomTo(zoomCtrl.z * ZOOM_STEP); nextCx.notify(); }, t.muted, '확대 (+)')))
        .child(depthBtn(cpId, copied ? 'check' : 'copy', compact ? '' : (copied ? '복사됨' : '주소'), copied, t, (_e, nextCx) => copyArtifactAddress(view, cpId, path, nextCx, notify), copied ? sem.done : t.muted, '파일 경로 복사'))
        .when(!imgMode, (e) => e.child(reloadBtn('feed-art-reload', Boolean(view.artifactLoading || htmlEntry?.status === 'loading'), t, (_e, nextCx) => {
          view.loadArtifact(nextCx, { ...art, machine: artMachine }, true);
          if (htmlRenderMode) ensureHtmlPreview(view, { ...art, machine: artMachine }, { appHome, exec, cx: nextCx, viewport: htmlVp, htmlContent: view.artifactContent || '', force: true, checking, homeDir });
        })))
        .child(depthBtn('feed-art-close', 'x', '', false, t, (_e, nextCx) => closeFeedArtifactDepth(view, nextCx), t.muted, '닫기 (Esc)'))
    )
    .when(Boolean(reviewInput), (e) => e.child(
      h_flex().w_full().min_w(0).px(14).py(7).gap(6).items_center().bg(alpha(t.accent, 0.08)).border_b(1).border_color(alpha(t.accent, 0.4))
        .child(h_flex().flex_1().min_w(0).h(28).px(8).items_center().rounded(6).bg(t.background).border(1).border_color(t.accent)
          .child(Input.new(reviewInput).w_full().min_w(0).text_size(11.5).text_color(t.foreground).bg('#00000000')))
        .child(depthBtn('feed-art-review-send', 'arrow-up', '리뷰 전송', true, t, onReview('review')))
    ))
    .when(imgMode && Boolean(rel), (e) => e
      .child(
        div().id('feed-art-img-stage').flex_1().w_full().min_w(0).min_h(0).relative().overflow_hidden().bg(t.background)
          .when(Boolean(zoomCtrl.drag), (x) => x.cursor_grabbing()).when(!zoomCtrl.drag, (x) => x.cursor_grab())
          .on_size_change((sz, nextCx) => { if (zoomCtrl.setFramePt(sz.width, sz.height)) nextCx.notify(); })
          .on_scroll_wheel((ev, nextCx) => { const k = uiScale(), pt = eventLocalPoint(ev, k); if (zoomCtrl.wheelZoom(ev.delta.y / k, pt.x, pt.y)) nextCx.notify(); nextCx.stop_propagation(); })
          .on_mouse_down('left', (ev, nextCx) => {
            view.depthFocus?.focus?.();
            const k = uiScale(), pt = eventLocalPoint(ev, k);
            if (ev.click_count >= 2) { zoomCtrl.toggleDoubleClick(pt.x, pt.y); nextCx.notify(); return; }
            zoomCtrl.dragStart(pt.x, pt.y, windowPointMinusOrigin(ev.position, pt, k)); nextCx.notify();
          })
          .child(div().absolute().left(rect.x).top(rect.y).w(rect.w).h(rect.h).child(image(rel).size_full()))
      )
      .child(h_flex().h(26).flex_shrink(0).px(12).gap(8).items_center().justify_center().bg(t.chrome).border_t(1).border_color(t.border)
        .child(div().text_size(9.5).text_color(sem.subtleText).child(`${zoomCtrl.natural.w}×${zoomCtrl.natural.h} · 휠 확대/축소 · 드래그 패닝 · 더블클릭 맞춤 · ←/→ 이동 · Esc 복귀`)))
    )
    .when(!(imgMode && Boolean(rel)), (e) => e.child(
      v_flex().id('feed-art-scroll').track_scroll(view.artifactScroll).flex_1().w_full().min_w(0).min_h(0)
        .overflow_y_scrollbar().px(18).pt(14).pb(24).bg(t.background)
        .when(imgMode && !rel, (x) => x.child(h_flex().gap(6).items_center()
          .when(imgCached?.status !== 'error', (s) => s.child(uiSpinner(12, t.accent)))
          .child(div().text_size(12).text_color(imgCached?.status === 'error' ? sem.blocked : t.muted)
            .child(imgCached?.status === 'error' ? '이미지를 불러오지 못했습니다.' : '이미지 로딩 중…'))))
        .when(showHtmlRender, (x) => x.child(renderHtmlPreviewBody({
          idPrefix: 'feed-art', view, entry: htmlEntry, viewport: htmlVp, bodyText, t, boxW: availW, maxH: 620, zoom: htmlZoom, isSidebar: false,
          onOpenBrowser: (nextCx) => openHtmlInBrowser(path, nextCx, { appHome, machine: artMachine, htmlContent: view.artifactContent || '', homeDir }),
          renderSource: () => v_flex().w_full().min_w(0).overflow_hidden().child(renderMarkdownBlocks(mdId, bodyText, t, { view, msgKey: mdId, machine: artMachine, availW })),
        })))
        .when(!imgMode && !showHtmlRender && view.artifactLoading, (x) => x.child(h_flex().gap(6).items_center()
          .child(uiSpinner(12, t.accent)).child(div().text_size(12).text_color(t.muted).child('아티팩트를 불러오는 중…'))))
        .when(!imgMode && !showHtmlRender && Boolean(view.artifactError), (x) => x.child(div().text_size(12).text_color(sem.blocked).child(view.artifactError)))
        .when(!imgMode && !showHtmlRender && !view.artifactLoading && !view.artifactError && Boolean(bodyText), (x) => x.child(
          v_flex().w_full().min_w(0).overflow_hidden().child(renderMarkdownBlocks(mdId, bodyText, t, { view, msgKey: mdId, machine: artMachine, availW }))))
        .when(!imgMode && !showHtmlRender && !view.artifactLoading && !view.artifactError && !bodyText, (x) => x.child(
          div().text_size(12).text_color(sem.subtleText).child('빈 파일입니다.')))
    ));
};
