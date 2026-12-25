import { div, image } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { hc, notify, setShared } from 'herdr';
import { sendLiveKey, submitArtifactReview } from '../lib/answer-dispatch.js';
import { mergeTurnArtifacts } from '../lib/artifact-review.js';
import { COMPOSER_INSERT_KEY } from '../lib/channels.js';
import { resolveLiveActivityMemo, toggleBoundedMap, toggleMsgExpanded } from '../lib/feed-window.js';
import { alpha, semanticTokens } from '../lib/format.js';
import { extractLiveActivity } from '../lib/live-stream.js';
import { extractArtifactLinks } from '../lib/media.js';
import { copyArtifactAddress, copyTextToClipboard, resolveRightClickCopyText } from '../lib/message-copy.js';
import { memoExtractArtifactLinks } from '../lib/perf-memo.js';
import { isVerboseOn } from '../lib/settings-store.js';
import { shouldStartWorkOpen, summarizeWorkBlock } from '../lib/transcript.js';
import { badge, dot, uiIcon, uiSpinner } from './primitives.js';
import { canPreview, openPreview } from './preview.js';
import { renderMarkdownBlocks } from './table-view.js';

const CAT_ICON = { read: 'eye', edit: 'pencil', command: 'terminal', other: 'wrench' };
const SCROLL_HINT_RE = /[↓↑]\s*\d+\s+lines?[^\n]*/gi;
const DUP_WORKING_RE = /(?:^|\s*[·•]\s*)working(?:\.\.\.|…)?\s*$/i;
const ONLY_WORKING_RE = /^working(?:\.\.\.|…)?$/i;

export const cleanLiveLine = (raw) => {
  const s = String(raw || '')
    .replace(SCROLL_HINT_RE, '')
    .replace(DUP_WORKING_RE, '')
    .replace(/\s*[·•]\s*$/, '')
    .trim();
  return (!s || ONLY_WORKING_RE.test(s)) ? '' : s;
};

const cleanLiveStream = (raw) => String(raw || '')
  .split('\n')
  .filter((ln) => {
    const t = ln.trim();
    return !(t && (/^[↓↑]\s*\d+\s+lines?/i.test(t) || ONLY_WORKING_RE.test(t)));
  })
  .join('\n')
  .trim();

export const copyBtn = (msgKey, text, view, t) => {
  const sem = semanticTokens(t);
  const copied = view.copiedId === msgKey;
  return h_flex().id(`cp-${msgKey}`).px(5).py(2).gap(3).rounded(4).cursor_pointer().flex_shrink(0).items_center()
    .text_size(9.5).text_color(copied ? sem.done : t.dim)
    .hover((st) => st.bg(t.hover).text_color(t.foreground))
    .on_click((_e, cx) => { cx.stop_propagation(); copyTextToClipboard(view, msgKey, text, cx); })
    .child(uiIcon(copied ? 'check' : 'copy', 10, copied ? sem.done : t.dim))
    .child(copied ? '복사됨' : '복사');
};

export const onRightCopy = (msgKey, text, view) => (_e, cx) => {
  cx.stop_propagation();
  const res = resolveRightClickCopyText(view, msgKey, text);
  copyTextToClipboard(view, msgKey, res.text, cx, { notify, toastTitle: res.partial ? '선택 텍스트 복사됨' : '메시지 복사됨' });
};

export const renderImageStrip = (view, refs, keyPrefix, t) => {
  if (!refs?.length) return null;
  const nodes = [];
  refs.forEach((ref, i) => {
    const entry = view.imgCache.get(ref.key);
    if (!entry) return;
    if (entry.status === 'ready' && entry.rel) {
      nodes.push(
        v_flex().id(`${keyPrefix}-img-${i}`).w(240).rounded(8).overflow_hidden().cursor_pointer()
          .border(1).border_color(t.border).bg(t.raised).hover((st) => st.border_color(t.accent))
          .on_click(() => view.openImageViewer(entry, ref))
          .child(image(entry.rel).w(240).h(150))
          .when(canPreview() && ref.kind === 'local', (e) => e.child(
            div().id(`${keyPrefix}-pen-${i}`).px(8).py(5).text_size(11).text_color(t.accent)
              .on_click((_ev, cx) => { cx.stop_propagation(); openPreview(view, cx, ref.src); })
              .child('✎ Mark up')))
          .child(div().px(8).py(4).border_t(1).border_color(t.border).text_size(10).text_color(t.muted).truncate().child(entry.label))
      );
    } else if (entry.status === 'loading') {
      nodes.push(
        h_flex().max_w_full().min_w(0).px(8).py(4).gap(5).items_center().rounded(6).border(1).border_color(t.border).bg(t.raised)
          .child(uiSpinner(11, t.accent))
          .child(div().min_w(0).truncate().text_size(10.5).text_color(t.muted).child(`이미지 로딩: ${entry.label}`))
      );
    } else if (entry.status === 'error' && ref.explicit) {
      nodes.push(
        h_flex().max_w_full().min_w(0).px(8).py(4).gap(5).items_center().rounded(6).border(1).border_color(t.border).bg(t.raised)
          .child(uiIcon('image', 11, t.dim))
          .child(div().min_w(0).truncate().text_size(10.5).text_color(t.dim).child(`이미지 없음: ${entry.label}`))
      );
    }
  });
  return nodes.length > 0 ? h_flex().w_full().min_w(0).flex_wrap().gap(8).mt(6).children(nodes) : null;
};

export const renderWorkBlock = (view, blockId, work, isLive, hasAnswer, isLastTurn, t) => {
  if (!work.length) return null;
  const verboseOn = isVerboseOn();
  const defaultOpen = isLastTurn ? (shouldStartWorkOpen(isLive, hasAnswer) || Boolean(verboseOn && isLive)) : false;
  const isOpen = view.workToggles.has(blockId) ? view.workToggles.get(blockId) : defaultOpen;
  const summary = summarizeWorkBlock(work);
  return v_flex().w_full().min_w(0).overflow_hidden().rounded(6).border(1).border_color(t.border).bg(t.raised)
    .child(h_flex().id('wb-' + blockId).w_full().min_w(0).px(10).py(5).gap(6).items_center().cursor_pointer()
      .hover((st) => st.bg(t.hover))
      .on_click((_e, cx) => { toggleBoundedMap(view.workToggles, blockId, !isOpen, 200); cx.notify(); })
      .child(uiIcon(isOpen ? 'chevron-down' : 'chevron-right', 11, t.muted))
      .when(isLive, (e) => e.child(dot('working', t)))
      .child(div().flex_1().min_w(0).truncate().text_size(10.5).font_medium().text_color(t.muted).child(summary || `${work.length} actions`)))
    .when(isOpen, (e) => e.child(
      v_flex().w_full().min_w(0).overflow_hidden().px(10).pb(7).pt(4).gap(3).border_t(1).border_color(alpha(t.border, 0.6))
        .children(work.slice(verboseOn ? -24 : -14).map((w) =>
          h_flex().w_full().min_w(0).overflow_hidden().gap(6).items_center()
            .child(uiIcon(CAT_ICON[w.category] || 'wrench', 10, t.accent))
            .child(div().flex_shrink(0).max_w(160).truncate().text_size(10.5).font_medium().text_color(t.foreground).child(w.name))
            .when(Boolean(w.summary), (el) => el.child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.muted).child(w.summary)))
        ))
    ));
};

export const renderArtStrip = (view, text, idx, targetMachine, t, extraArtifacts = null, sessionAddr = '') => {
  const links = mergeTurnArtifacts(extraArtifacts, memoExtractArtifactLinks(text, targetMachine, extractArtifactLinks), sessionAddr, targetMachine)
    .filter((a) => !canPreview() || targetMachine || !/^[a-z]:[\\/].*\.md$/i.test(a.path));
  if (!links.length) return null;
  const sem = semanticTokens(t);
  return h_flex().w_full().min_w(0).flex_wrap().gap(6).mt(4).children(links.map((a, ai) => {
    const cpId = `turn-art-cp-${idx}-${ai}`, copied = view.copiedId === cpId, reqFb = Boolean(a.requestFeedback && a.session);
    return h_flex().id(`turn-art-${idx}-${ai}`).max_w_full().min_w(0).px(7).py(3).gap(5).items_center().rounded(6).cursor_pointer()
      .bg(reqFb ? alpha(t.accent, 0.12) : t.raised).border(1).border_color(reqFb ? alpha(t.accent, 0.55) : t.border)
      .hover((s) => s.border_color(t.accent).bg(t.hover)).on_click(() => view.openArtifactViewer(a))
      .child(uiIcon('file-text', 11, reqFb ? t.accent : t.muted))
      .child(div().min_w(0).truncate().text_size(10.5).font_medium().text_color(t.foreground).child(a.name))
      .when(reqFb, (e) => e
        .child(h_flex().id(`turn-art-app-${idx}-${ai}`).h(20).px(6).gap(3).rounded(4).flex_shrink(0).items_center()
          .bg(alpha(t.accent, 0.22)).border(1).border_color(t.accent).text_size(9.5).font_semibold().text_color(t.accent)
          .hover((s) => s.bg(alpha(t.accent, 0.34)))
          .on_click((_e, cx) => { cx.stop_propagation(); submitArtifactReview(a.session, a.name, 'approve', view, cx, { hc, notify, setShared, insertKey: COMPOSER_INSERT_KEY, artPath: a.path, checkScreenMenu: true }); })
          .child(uiIcon('check', 9.5, t.accent)).child('승인'))
        .child(h_flex().id(`turn-art-rev-${idx}-${ai}`).h(20).px(6).gap(3).rounded(4).flex_shrink(0).items_center()
          .bg(t.raised).border(1).border_color(t.border).text_size(9.5).font_medium().text_color(t.muted)
          .hover((s) => s.bg(t.hover).border_color(t.accent).text_color(t.foreground))
          .on_click((_e, cx) => { cx.stop_propagation(); view.openArtifactViewer({ ...a, openReview: true }); })
          .child(uiIcon('pencil', 9.5, t.muted)).child('리뷰')))
      .child(h_flex().id(cpId).flex_shrink(0).px(4).py(2).rounded(4).items_center().justify_center()
        .hover((s) => s.bg(t.selected))
        .on_click((_e, cx) => { cx.stop_propagation(); copyArtifactAddress(view, cpId, a.path, cx, notify); })
        .child(uiIcon(copied ? 'check' : 'copy', 10, copied ? sem.done : t.muted)));
  }));
};

export const renderFoldToggle = (view, msgKey, disp, expanded, t) =>
  h_flex().id(`fold-${msgKey}`).w_full().min_w(0).mt(6).pt(6).gap(8).items_center().cursor_pointer()
    .border_t(1).border_color(alpha(t.border, 0.55))
    .on_click((_e, cx) => { cx.stop_propagation(); toggleMsgExpanded(view, msgKey); cx.notify(); })
    .when(!expanded, (e) => e.child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.dim).child(`긴 응답 요약 (${disp.shownChars}/${disp.totalChars}자)`)))
    .child(h_flex().flex_shrink(0).h(24).px(8).rounded(6).items_center().justify_center()
      .bg(alpha(t.accent, 0.14)).border(1).border_color(alpha(t.accent, 0.45))
      .text_size(10.5).font_semibold().text_color(t.accent).child(expanded ? '요약으로 접기' : '전체 펼치기'));

export const renderLiveStatusCard = (ctx, addr, targetMachine, availW) => {
  const { view, t, target, transcript, nativeState, turns } = ctx;
  if (target?.isRoom) return null;
  const sem = semanticTokens(t);
  const dispName = ctx.activePersona?.displayName || target?.name;
  const liveAct = target?.isDori ? { hasActivity: false } : resolveLiveActivityMemo(view, turns, transcript?.raw || '', extractLiveActivity);
  const isWaitingAnswer = Boolean(target?.status === 'blocked' || ctx.pendingPrompt);
  const isWorking = Boolean(!isWaitingAnswer && (view.sending || target?.status === 'working' || (target?.isDori && transcript?.waiting)));
  if (isWorking) {
    const verbose = isVerboseOn();
    const label = target?.isDori ? `${dispName || '어시스턴트'} 응답을 기다리는 중…` : `${dispName || '에이전트'} 작업 진행 중…`;
    const todoLine = cleanLiveLine(nativeState?.activeTodoPreview);
    const thoughtLine = cleanLiveLine(liveAct.thought);
    const runningLine = cleanLiveLine(liveAct.running);
    const cleanActions = (liveAct.actions || []).map(cleanLiveLine).filter(Boolean).slice(-8);
    const streamText = cleanLiveStream(liveAct.streamingText);
    const compactLine = runningLine || thoughtLine;
    return v_flex().w_full().min_w(0).overflow_hidden().gap(6).px(12).py(9).rounded(8)
      .bg(alpha(sem.working, 0.09)).border(1).border_color(alpha(sem.working, 0.45))
      .child(h_flex().w_full().min_w(0).gap(8).items_center()
        .child(dot('working', t))
        .child(div().flex_1().min_w(0).text_size(11.5).font_semibold().text_color(t.foreground).truncate().child(label))
        .when(verbose, (e) => e.child(badge('VERBOSE', t, true)))
        .when(!target?.isDori && Boolean(target?.address), (e) => e.child(
          h_flex().id('live-esc-btn').h(24).px(8).gap(4).rounded(6).cursor_pointer().flex_shrink(0).items_center().justify_center()
            .bg(alpha(sem.blocked, 0.14)).border(1).border_color(alpha(sem.blocked, 0.55))
            .text_size(10).font_semibold().text_color(sem.blocked)
            .hover((st) => st.bg(alpha(sem.blocked, 0.24)).border_color(sem.blocked))
            .on_click((_e, cx) => { cx.stop_propagation(); sendLiveKey(target, ['esc'], view, cx, { hc, notify }); })
            .child(uiIcon('square', 10, sem.blocked))
            .child('중단')
        )))
      .when(Boolean(todoLine), (e) => e.child(
        h_flex().w_full().min_w(0).gap(5).items_center()
          .child(uiIcon('chevron-right', 11, t.muted))
          .child(div().flex_1().min_w(0).text_size(10.5).text_color(t.muted).truncate().child(todoLine))
      ))
      .when(verbose && Boolean(thoughtLine), (e) => e.child(
        h_flex().w_full().min_w(0).overflow_hidden().px(8).py(5).gap(6).items_start().rounded(6).bg(t.raised).border(1).border_color(t.border)
          .child(uiIcon('sparkles', 11, t.muted))
          .child(div().flex_1().min_w(0).text_size(10.5).italic().text_color(t.muted).child(thoughtLine))
      ))
      .when(verbose && Boolean(runningLine), (e) => e.child(
        h_flex().w_full().min_w(0).overflow_hidden().px(8).py(5).gap(6).items_center().rounded(6)
          .bg(alpha(sem.working, 0.14)).border(1).border_color(alpha(sem.working, 0.35))
          .child(uiIcon('wrench', 11, sem.working))
          .child(div().flex_1().min_w(0).text_size(10.5).font_medium().text_color(t.foreground).child(runningLine))
      ))
      .when(verbose && cleanActions.length > 0, (e) => e.child(
        v_flex().w_full().min_w(0).overflow_hidden().px(8).py(5).gap(3).rounded(6).bg(t.raised).border(1).border_color(t.border)
          .children(cleanActions.map((ln) =>
            h_flex().w_full().min_w(0).gap(5).items_center()
              .child(uiIcon('circle', 7, t.dim))
              .child(div().flex_1().min_w(0).text_size(10).text_color(sem.subtleText).truncate().child(ln))
          ))
      ))
      .when(verbose && Boolean(streamText), (e) => e.child(
        div().w_full().min_w(0).overflow_hidden().px(10).py(7).rounded(6).bg(t.surface).border(1).border_color(t.border)
          .text_size(12).text_color(t.foreground)
          .on_mouse_down('right', onRightCopy(`live-${addr}`, streamText, view))
          .child(renderMarkdownBlocks(`live-stream-${addr}`, streamText, t, { view, msgKey: `live-${addr}`, machine: targetMachine, availW }))
      ))
      .when(!verbose && Boolean(compactLine), (e) => e.child(
        div().w_full().min_w(0).text_size(10.5).text_color(t.muted).truncate().child(compactLine)
      ));
  }
  if (isWaitingAnswer) {
    const label = ctx.pendingPrompt?.kind === 'artifact-approval'
      ? '아티팩트 승인을 기다리는 중입니다'
      : `${dispName || '에이전트'}가 응답을 기다리고 있습니다`;
    return h_flex().w_full().min_w(0).overflow_hidden().gap(8).items_center().px(12).py(8).rounded(8)
      .bg(alpha(sem.blocked, 0.1)).border(1).border_color(alpha(sem.blocked, 0.5))
      .child(dot('blocked', t))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_medium().text_color(t.foreground).child(label));
  }
  return null;
};
