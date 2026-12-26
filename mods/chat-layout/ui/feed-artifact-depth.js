import { div, image } from 'gpui-kit';
import { Input, InputState, h_flex, v_flex } from 'gpui-base';
import { appHome, checking, exec, hc, notify, readTextFile, run, setShared, shared } from 'herdr';
import { submitArtifactReview } from '../lib/answer-dispatch.js';
import { resolveReviewSessionAddr } from '../lib/artifact-review.js';
import { resolveAdjacentArtifact, sortArtifactsNewestFirst } from '../lib/artifact-state.js';
import {
  ARTIFACT_KEY, ARTIFACT_LIST_KEY, COMPOSER_INSERT_KEY, FEED_ARTIFACT_KEY, SIDEBAR_PANEL_KEY, TARGET_KEY,
} from '../lib/channels.js';
import { alpha, baseName, fnvHash, semanticTokens } from '../lib/format.js';
import { parseSizeLine, parseSvgSize } from '../lib/image-zoom.js';
import { isImgArt } from '../lib/media.js';
import { copyArtifactAddress } from '../lib/message-copy.js';
import { buildPythonCandidates } from '../lib/py-transport.js';
import { badge, reloadBtn, uiIcon, uiSpinner } from './primitives.js';
import { renderMarkdownBlocks } from './table-view.js';

const DEPTH_DIM_PY = 'import struct,sys\ndef sz(f):\n h=f.read(32)\n if h.startswith(b"\\x89PNG\\r\\n\\x1a\\n") and len(h)>=24: return struct.unpack(">II",h[16:24])\n if h[:6] in (b"GIF87a",b"GIF89a") and len(h)>=10: return struct.unpack("<HH",h[6:10])\n if h[:4]==b"RIFF" and h[8:12]==b"WEBP" and len(h)>=30:\n  ck=h[12:16]\n  if ck==b"VP8X": return (1+int.from_bytes(h[24:27],"little"),1+int.from_bytes(h[27:30],"little"))\n  if ck==b"VP8L": b=int.from_bytes(h[21:25],"little"); return ((b&0x3fff)+1,((b>>14)&0x3fff)+1)\n  if ck==b"VP8 ": return (struct.unpack("<H",h[26:28])[0]&0x3fff,struct.unpack("<H",h[28:30])[0]&0x3fff)\n if h[:2]==b"\\xff\\xd8":\n  f.seek(2)\n  while True:\n   b=f.read(1)\n   while b and b!=b"\\xff": b=f.read(1)\n   while b==b"\\xff": b=f.read(1)\n   if not b: break\n   m=b[0]\n   if m in (0xD8,0xD9): continue\n   lb=f.read(2)\n   if len(lb)<2: break\n   ln=struct.unpack(">H",lb)[0]\n   if m in (0xC0,0xC1,0xC2,0xC3,0xC5,0xC6,0xC7,0xC9,0xCA,0xCB,0xCD,0xCE,0xCF):\n    d=f.read(5); return (struct.unpack(">HH",d[1:5])[1],struct.unpack(">HH",d[1:5])[0]) if len(d)==5 else None\n   f.seek(ln-2,1)\ntry:\n with open(sys.argv[1],"rb") as fp: r=sz(fp)\n if r and r[0]>0 and r[1]>0: sys.stdout.write("%d %d"%r)\nexcept Exception: pass';

const ensureDepthImgSize = (view, rel, cx) => {
  if (!rel) return null;
  const sizes = view.artImgSizes || (view.artImgSizes = new Map());
  if (sizes.has(rel)) return sizes.get(rel);
  if (!cx || checking()) return null;
  sizes.set(rel, null);
  const abs = `${appHome().replace(/[\\/]+$/, '')}/${rel}`;
  cx.spawn(async (nextCx) => {
    let sz = null;
    if (/\.svg$/i.test(rel)) sz = parseSvgSize(await readTextFile(abs).catch(() => null));
    else {
      for (const [py, pre] of buildPythonCandidates(null, appHome())) {
        const res = await exec(py, [...pre, '-B', '-c', DEPTH_DIM_PY, abs], { timeout: 4000 }).catch(() => null);
        if (res?.code === 0 && (sz = parseSizeLine(res.stdout))) break;
      }
    }
    if (sz) { sizes.set(rel, sz); nextCx.notify(); }
  });
  return null;
};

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
    .h(25).px(label ? 7 : 6).gap(4).flex_shrink(0).items_center().justify_center().rounded(6).cursor_pointer()
    .bg(active ? alpha(t.accent, 0.2) : t.raised)
    .border(1).border_color(active ? t.accent : alpha(t.border, 0.8))
    .text_size(10).font_medium().text_color(active ? t.accent : t.muted)
    .hover((st) => st.bg(t.hover).border_color(t.accent).text_color(t.foreground))
    .on_click(onClick)
    .child(uiIcon(iconName, 11, iconColor || (active ? t.accent : t.muted)))
    .when(Boolean(label), (e) => e.child(label));

export const closeFeedArtifactDepth = (view, cx) => {
  if (view) { view.artReviewOpen = false; view.depthZoom = 1; }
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
  if (view._depthArtSeq !== (art.seq || loadKey)) { view._depthArtSeq = art.seq || loadKey; view.depthZoom = 1; }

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
  const listItems = sortArtifactsNewestFirst(Array.isArray(listBundle.items) ? listBundle.items : []);
  const curArtIdx = listItems.findIndex((it) => it.path === path);
  const hasMultiArts = listItems.length > 1;
  const matched = curArtIdx >= 0 ? listItems[curArtIdx] : null;
  const stepArtifact = (delta, nextCx) => {
    const { next } = resolveAdjacentArtifact(listItems, path, delta);
    if (!next?.path) return;
    const nextMach = next.machine ?? listBundle.machine ?? artMachine ?? null;
    const nextImg = isImgArt(next);
    const nextCached = nextImg ? view.imgCache?.get?.(`${nextMach ? 'remote' : 'local'}|${nextMach || ''}|${next.path}`) : null;
    const nextRef = {
      path: next.path, name: next.name || baseName(next.path), kind: next.kind || (nextImg ? 'image' : ''),
      session: next.session || listBundle.address || reviewSession || '', machine: nextMach,
      rel: nextCached?.status === 'ready' ? nextCached.rel : '', ownerAddr: art.ownerAddr || target?.address || '', seq: Date.now(), pinned: true,
    };
    view.depthZoom = 1; view.artReviewOpen = false;
    setShared(ARTIFACT_KEY, nextRef); setShared(FEED_ARTIFACT_KEY, nextRef);
    if (nextImg) {
      const k = nextMach ? 'remote' : 'local';
      view.imgCache?.ensure?.(nextCx, { key: `${k}|${nextMach || ''}|${next.path}`, src: next.path, label: nextRef.name, kind: k, machine: nextMach, explicit: true });
    } else view.loadArtifact?.(nextCx, nextRef, false);
    nextCx?.notify?.();
  };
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
  const feedW = view.feedWidth || 720, compact = feedW < 620;
  const availW = Math.max(260, Math.round(feedW - 44));
  const nat = imgMode && rel ? (ensureDepthImgSize(view, rel, cx) || { w: 1200, h: 800 }) : { w: 1200, h: 800 };
  const zoom = view.depthZoom || 1;
  const fitScale = Math.min(availW / nat.w, 640 / nat.h, 1);
  const drawW = Math.max(80, Math.round(nat.w * fitScale * zoom));
  const drawH = Math.max(60, Math.round(nat.h * fitScale * zoom));
  const setZoom = (z, nextCx) => { view.depthZoom = Math.max(0.25, Math.min(4, Math.round(z * 100) / 100)); nextCx.notify(); };
  const mdId = `feed-art-md-${fnvHash(loadKey)}`;

  return v_flex().id('feed-artifact-depth').flex_1().w_full().min_w(0).min_h(0).bg(t.background).text_color(t.foreground).overflow_hidden()
    .on_key_down((ev, nextCx) => {
      const k = String(ev.key || '').toLowerCase();
      if (k === 'escape') {
        nextCx.stop_propagation();
        if (view.artReviewOpen) { view.artReviewOpen = false; nextCx.notify(); return; }
        closeFeedArtifactDepth(view, nextCx);
      } else if (!view.artReviewOpen && hasMultiArts && (k === 'left' || k === 'arrowleft' || k === '[')) { nextCx.stop_propagation(); stepArtifact(-1, nextCx); }
      else if (!view.artReviewOpen && hasMultiArts && (k === 'right' || k === 'arrowright' || k === ']')) { nextCx.stop_propagation(); stepArtifact(1, nextCx); }
      else if (imgMode && (k === '+' || k === '=')) { nextCx.stop_propagation(); setZoom(zoom + 0.25, nextCx); }
      else if (imgMode && (k === '-' || k === '_')) { nextCx.stop_propagation(); setZoom(zoom - 0.25, nextCx); }
      else if (imgMode && k === '0') { nextCx.stop_propagation(); setZoom(1, nextCx); }
    })
    .child(
      h_flex().id('feed-art-bar').w_full().min_w(0).overflow_hidden().min_h(40).flex_shrink(0).px(12).py(6).gap(6).items_center()
        .bg(t.chrome).border_b(1).border_color(t.border)
        .child(depthBtn('feed-art-back', 'chevron-left', compact ? '' : '대화', false, t, (_e, nextCx) => closeFeedArtifactDepth(view, nextCx), t.foreground, '대화로 돌아가기 (Esc)'))
        .when(hasMultiArts, (e) => e
          .child(depthBtn('feed-art-prev', 'chevron-left', '', false, t, (_ev, nextCx) => stepArtifact(-1, nextCx), t.muted, '이전 아티팩트 (←)'))
          .child(div().flex_shrink(0).px(2).text_size(9.5).font_semibold().text_color(t.muted).child(`${curArtIdx >= 0 ? curArtIdx + 1 : 1}/${listItems.length}`))
          .child(depthBtn('feed-art-next', 'chevron-right', '', false, t, (_ev, nextCx) => stepArtifact(1, nextCx), t.muted, '다음 아티팩트 (→)')))
        .child(uiIcon(imgMode ? 'image' : 'file-text', 13, imgMode ? t.accent : t.muted))
        .child(
          v_flex().flex_1().min_w(0).gap(1)
            .child(h_flex().w_full().min_w(0).gap(5).items_center()
              .child(div().min_w(0).truncate().text_size(12).font_semibold().text_color(t.foreground).child(name))
              .when(Boolean(artMachine && !compact), (e) => e.child(badge(artMachine, t, false))))
            .child(div().id('feed-art-path-sub').min_w(0).truncate().text_size(9.5).text_color(sem.subtleText).cursor_pointer()
              .hover((s) => s.text_color(t.accent))
              .on_click((_e, nextCx) => copyArtifactAddress(view, cpId, path, nextCx, notify))
              .child(path))
        )
        .when(canApprove, (e) => e.child(depthBtn('feed-art-approve', 'check', compact ? '' : '승인', true, t, onReview('approve'), null, '승인')))
        .when(canApprove, (e) => e.child(depthBtn('feed-art-review', 'pencil', compact ? '' : '리뷰', Boolean(view.artReviewOpen), t, onReview('review-toggle'), null, '리뷰')))
        .when(canApprove, (e) => e.child(depthBtn('feed-art-reject', 'x', compact ? '' : '거절', false, t, onReview('reject'), sem.blocked, '거절')))
        .when(imgMode && Boolean(rel), (e) => e
          .child(depthBtn('feed-art-zm', 'minus', '', false, t, (_ev, nextCx) => setZoom(zoom - 0.25, nextCx), t.muted, '축소 (-)'))
          .child(h_flex().id('feed-art-zfit').tooltip('화면 맞춤 (0)').h(25).px(5).rounded(5).flex_shrink(0).items_center().cursor_pointer()
            .bg(t.raised).border(1).border_color(alpha(t.border, 0.7)).text_size(9.5).font_semibold().text_color(t.muted)
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click((_ev, nextCx) => setZoom(1, nextCx)).child(`${Math.round(zoom * 100)}%`))
          .child(depthBtn('feed-art-zp', 'plus', '', false, t, (_ev, nextCx) => setZoom(zoom + 0.25, nextCx), t.muted, '확대 (+)')))
        .child(depthBtn(cpId, copied ? 'check' : 'copy', compact ? '' : (copied ? '복사됨' : '주소'), copied, t, (_e, nextCx) => copyArtifactAddress(view, cpId, path, nextCx, notify), copied ? sem.done : t.muted, '파일 경로 복사'))
        .when(!imgMode, (e) => e.child(reloadBtn('feed-art-reload', Boolean(view.artifactLoading), t, (_e, nextCx) => view.loadArtifact(nextCx, { ...art, machine: artMachine }, true))))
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
        .overflow_y_scrollbar().px(18).pt(14).pb(24).bg(t.background)
        .when(imgMode && Boolean(rel), (e) => e.child(
          v_flex().w_full().min_w(0).gap(8).p(10).rounded(10).bg(t.surface).border(1).border_color(t.border)
            .child(div().id('feed-art-img-scroll').w_full().min_w(0).overflow_x_scroll().flex().items_center().justify_center().cursor_pointer()
              .on_click((_ev, nextCx) => setZoom(zoom > 1.1 ? 1 : 1.75, nextCx))
              .child(image(rel).w(drawW).h(drawH).rounded(6)))
            .child(div().text_size(10).text_color(sem.subtleText).text_center().child(`${nat.w}×${nat.h} · 클릭 또는 +/- 로 확대 · 0으로 맞춤 · Esc로 대화 복귀`))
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
