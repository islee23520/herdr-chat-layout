import { div, image } from 'gpui-kit';
import { Input, InputState, h_flex, v_flex } from 'gpui-base';
import { checking, hc, notify, run, setShared, shared } from 'herdr';
import { submitArtifactReview } from '../lib/answer-dispatch.js';
import { resolveReviewSessionAddr } from '../lib/artifact-review.js';
import {
  ARTIFACT_KEY, ARTIFACT_LIST_KEY, COMPOSER_INSERT_KEY, FEED_ARTIFACT_KEY, SIDEBAR_PANEL_KEY, TARGET_KEY,
} from '../lib/channels.js';
import { alpha, baseName, fnvHash, semanticTokens } from '../lib/format.js';
import { isImgArt } from '../lib/media.js';
import { copyArtifactAddress } from '../lib/message-copy.js';
import { openImageModal } from './image-viewer.js';
import { badge, reloadBtn, uiIcon, uiSpinner } from './primitives.js';
import { renderMarkdownBlocks } from './table-view.js';

const ensureDepthReviewInput = (view) => {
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

const depthBtn = (id, iconName, label, active, t, onClick, iconColor = null, tip = '') =>
  h_flex().id(id).when(Boolean(tip), (e) => e.tooltip(tip))
    .h(26).px(label ? 8 : 6).gap(4).flex_shrink(0).items_center().justify_center().rounded(6).cursor_pointer()
    .bg(active ? alpha(t.accent, 0.2) : t.raised)
    .border(1).border_color(active ? t.accent : alpha(t.border, 0.8))
    .text_size(10.5).font_medium().text_color(active ? t.accent : t.muted)
    .hover((st) => st.bg(t.hover).border_color(t.accent).text_color(t.foreground))
    .on_click(onClick)
    .child(uiIcon(iconName, 11.5, iconColor || (active ? t.accent : t.muted)))
    .when(Boolean(label), (e) => e.child(label));

export const closeFeedArtifactDepth = (view, cx) => {
  if (view) view.artReviewOpen = false;
  setShared(FEED_ARTIFACT_KEY, null);
  cx?.notify?.();
};

export const renderFeedArtifactDepth = (ctx) => {
  const { view, t, cx, target } = ctx;
  const art = shared(FEED_ARTIFACT_KEY);
  if (!art?.path) return null;
  if (art.ownerAddr && target?.address && art.ownerAddr !== target.address) return null;

  const sem = semanticTokens(t);
  const path = String(art.path || '');
  const name = String(art.name || baseName(path || 'artifact'));
  const imgMode = isImgArt(art);
  const artMachine = art.machine ?? ctx.targetMachine ?? null;
  const loadKey = `${path}|${artMachine || ''}`;

  if (!checking() && cx) {
    if (imgMode) {
      const k = artMachine ? 'remote' : 'local';
      const imgKey = `${k}|${k === 'remote' ? artMachine : ''}|${path}`;
      if (!view.imgCache?.get?.(imgKey)) {
        view.imgCache?.ensure?.(cx, { key: imgKey, src: path, label: name, kind: k, machine: artMachine, explicit: true });
      }
    } else if (view.artifactLoadedKey !== loadKey && !view.artifactLoading) {
      view.loadArtifact(cx, { ...art, machine: artMachine }, false);
    }
  }

  const listBundle = shared(ARTIFACT_LIST_KEY) || {};
  const listItems = Array.isArray(listBundle.items) ? listBundle.items : [];
  const matched = listItems.find((it) => it.path === path);
  const reviewSession = resolveReviewSessionAddr(art.session ? art : matched, listBundle, target?.address || shared(TARGET_KEY));
  const canApprove = !imgMode && Boolean(reviewSession);
  if (art.openReview && view._artReviewOpenedFor !== `${path}|${art.seq || 0}`) {
    view._artReviewOpenedFor = `${path}|${art.seq || 0}`;
    view.artReviewOpen = true;
  }
  view._artReviewCtx = canApprove ? { session: reviewSession, name, path } : null;
  const reviewInput = canApprove && view.artReviewOpen ? ensureDepthReviewInput(view) : null;

  const onReview = (mode) => (_ev, nextCx) => {
    if (mode === 'review-toggle') {
      view.artReviewOpen = !view.artReviewOpen;
      if (view.artReviewOpen) ensureDepthReviewInput(view).focus?.();
      nextCx.notify();
      return;
    }
    const comment = mode === 'review' ? String(view.artifactReviewInput?.value?.() || '').trim() : '';
    if (mode === 'review' && !comment) { ensureDepthReviewInput(view).focus?.(); return; }
    submitArtifactReview(reviewSession, name, mode, view, nextCx, {
      hc, notify, setShared, insertKey: COMPOSER_INSERT_KEY, comment, artPath: path, checkScreenMenu: true,
      onDone: (ok) => { if (ok && mode === 'review') { view.artifactReviewInput?.set_value?.(''); view.artReviewOpen = false; } },
    });
  };

  const imgKind = artMachine ? 'remote' : 'local';
  const imgCached = imgMode ? view.imgCache?.get?.(`${imgKind}|${imgKind === 'remote' ? artMachine : ''}|${path}`) : null;
  const rel = imgCached?.status === 'ready' ? imgCached.rel : (art.rel || '');
  const cpId = 'feed-art-copy-path';
  const copied = view.copiedId === cpId;
  const bodyText = /\.json$/i.test(name) && view.artifactContent ? `\`\`\`json\n${view.artifactContent}\n\`\`\`` : view.artifactContent;
  const availW = Math.max(420, Math.round((view.feedWidth || 860) - 56));
  const mdId = `feed-art-md-${fnvHash(loadKey)}`;

  return v_flex().id('feed-artifact-depth').flex_1().w_full().min_w(0).min_h(0).bg(t.background).text_color(t.foreground).overflow_hidden()
    .on_key_down((ev, nextCx) => {
      if (String(ev.key || '').toLowerCase() !== 'escape') return;
      nextCx.stop_propagation();
      if (view.artReviewOpen) { view.artReviewOpen = false; nextCx.notify(); return; }
      closeFeedArtifactDepth(view, nextCx);
    })
    .child(
      h_flex().id('feed-art-bar').w_full().min_w(0).min_h(40).flex_shrink(0).px(14).py(6).gap(8).items_center()
        .bg(t.chrome).border_b(1).border_color(t.border)
        .child(depthBtn('feed-art-back', 'chevron-left', '대화', false, t, (_e, nextCx) => closeFeedArtifactDepth(view, nextCx), t.foreground, '대화로 돌아가기 (Esc)'))
        .child(div().w(1).h(16).flex_shrink(0).bg(t.border))
        .child(uiIcon(imgMode ? 'image' : 'file-text', 13, imgMode ? t.accent : t.muted))
        .child(
          v_flex().flex_1().min_w(0).gap(1)
            .child(h_flex().w_full().min_w(0).gap(6).items_center()
              .child(div().min_w(0).truncate().text_size(12.5).font_semibold().text_color(t.foreground).child(name))
              .when(Boolean(artMachine), (e) => e.child(badge(artMachine, t, false))))
            .child(div().id('feed-art-path-sub').min_w(0).truncate().text_size(9.5).text_color(sem.subtleText).cursor_pointer()
              .hover((s) => s.text_color(t.accent))
              .on_click((_e, nextCx) => copyArtifactAddress(view, cpId, path, nextCx, notify))
              .child(path))
        )
        .when(canApprove, (e) => e.child(depthBtn('feed-art-approve', 'check', '승인', true, t, onReview('approve'))))
        .when(canApprove, (e) => e.child(depthBtn('feed-art-review', 'pencil', '리뷰', Boolean(view.artReviewOpen), t, onReview('review-toggle'))))
        .when(canApprove, (e) => e.child(depthBtn('feed-art-reject', 'x', '거절', false, t, onReview('reject'), sem.blocked)))
        .child(depthBtn(cpId, copied ? 'check' : 'copy', copied ? '복사됨' : '주소', copied, t, (_e, nextCx) => copyArtifactAddress(view, cpId, path, nextCx, notify), copied ? sem.done : t.muted, '파일 경로 복사'))
        .when(imgMode && Boolean(rel), (e) => e.child(depthBtn('feed-art-img-zoom', 'maximize', '확대', false, t, () => openImageModal({ rel, label: name, src: path, machine: artMachine }), t.muted, '이미지 확대 라이트박스 열기')))
        .when(!imgMode, (e) => e.child(reloadBtn('feed-art-reload', Boolean(view.artifactLoading), t, (_e, nextCx) => view.loadArtifact(nextCx, { ...art, machine: artMachine }, true))))
        .child(depthBtn('feed-art-pin-side', 'panel-right', '', false, t, (_e, nextCx) => {
          setShared(ARTIFACT_KEY, { path, name, kind: art.kind || '', session: reviewSession, machine: artMachine, rel: rel || '', pinned: true });
          setShared(SIDEBAR_PANEL_KEY, 'artifacts');
          run('layout.show', { id: 'artifact-pane' });
          closeFeedArtifactDepth(view, nextCx);
        }, t.muted, '우측 사이드바에서 보기'))
        .child(depthBtn('feed-art-close', 'x', '', false, t, (_e, nextCx) => closeFeedArtifactDepth(view, nextCx), t.muted, '닫기 (Esc)'))
    )
    .when(Boolean(reviewInput), (e) => e.child(
      h_flex().w_full().min_w(0).px(14).py(7).gap(6).items_center().bg(alpha(t.accent, 0.08)).border_b(1).border_color(alpha(t.accent, 0.4))
        .child(h_flex().flex_1().min_w(0).h(28).px(8).items_center().rounded(6).bg(t.background).border(1).border_color(t.accent)
          .child(Input.new(reviewInput).w_full().min_w(0).text_size(11.5).text_color(t.foreground).bg('#00000000')))
        .child(depthBtn('feed-art-review-send', 'arrow-up', '리뷰 전송', true, t, onReview('review')))
    ))
    .child(
      v_flex().id('feed-art-scroll').track_scroll(view.artifactScroll).flex_1().w_full().min_w(0).min_h(0)
        .overflow_y_scrollbar().px(22).pt(16).pb(28).bg(t.background)
        .when(imgMode && Boolean(rel), (e) => e.child(
          v_flex().w_full().min_w(0).gap(8).p(10).rounded(10).cursor_pointer().bg(t.surface).border(1).border_color(t.border)
            .hover((s) => s.border_color(t.accent))
            .on_click(() => openImageModal({ rel, label: name, src: path, machine: artMachine }))
            .child(div().w_full().flex().items_center().justify_center().child(image(rel).max_w(Math.min(availW, 920)).rounded(6)))
            .child(div().text_size(10.5).text_color(sem.subtleText).text_center().child('클릭하여 확대/패닝 뷰어 열기'))
        ))
        .when(imgMode && !rel, (e) => e.child(h_flex().gap(6).items_center()
          .when(imgCached?.status !== 'error', (x) => x.child(uiSpinner(12, t.accent)))
          .child(div().text_size(12).text_color(imgCached?.status === 'error' ? sem.blocked : t.muted)
            .child(imgCached?.status === 'error' ? '이미지를 불러오지 못했습니다.' : '이미지 로딩 중…'))))
        .when(!imgMode && view.artifactLoading, (e) => e.child(h_flex().gap(6).items_center()
          .child(uiSpinner(12, t.accent))
          .child(div().text_size(12).text_color(t.muted).child('아티팩트를 불러오는 중…'))))
        .when(!imgMode && Boolean(view.artifactError), (e) => e.child(div().text_size(12).text_color(sem.blocked).child(view.artifactError)))
        .when(!imgMode && !view.artifactLoading && !view.artifactError && Boolean(bodyText), (e) => e.child(
          v_flex().w_full().min_w(0).overflow_hidden().child(renderMarkdownBlocks(mdId, bodyText, t, { view, msgKey: mdId, machine: artMachine, availW }))
        ))
        .when(!imgMode && !view.artifactLoading && !view.artifactError && !bodyText, (e) => e.child(
          div().text_size(12).text_color(sem.subtleText).child('빈 파일입니다.')
        ))
    );
};
