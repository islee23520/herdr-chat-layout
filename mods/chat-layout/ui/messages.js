import { previewLinks } from '../lib/preview.js';
import { canPreview, openPreview } from './preview.js';
import { div, image } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { hc, notify } from 'herdr';
import { sendLiveKey } from '../lib/answer-dispatch.js';
import { parseDoriReplyPrefix } from '../lib/dori-state.js';
import { filterDoriChannelView } from '../lib/dori-threads.js';
import { MEGA_MSG_CHARS, TURN_WINDOW_STEP, expandTurnLimit, isMsgExpanded, prepareMessageDisplay, resolveTurnLimit, sliceVisibleTurns, toggleMsgExpanded } from '../lib/feed-window.js';
import { alpha, shortTimeHHMM } from '../lib/format.js';
import { extractLiveActivity } from '../lib/live-stream.js';
import { computeUserBubbleMaxWidth } from '../lib/markdown-blocks.js';
import { extractArtifactLinks } from '../lib/media.js';
import { copyTextToClipboard, resolveRightClickCopyText } from '../lib/message-copy.js';
import { isVerboseOn } from '../lib/settings-store.js';
import { groupTurnParts, isSentEntryReflected, shouldStartWorkOpen, summarizeWorkBlock } from '../lib/transcript.js';
import { badge, botAvatar, dot, icon } from './primitives.js';
import { renderDoriTurnHeaderMeta } from './dori-bar.js';
import { renderMarkdownBlocks, renderSelectableText } from './table-view.js';

const CAT_ICON = { read: '○', edit: '✎', command: '$', other: '·' };

const copyBtn = (msgKey, text, view, t) => {
  const copied = view.copiedId === msgKey;
  return h_flex().id(`cp-${msgKey}`).px(5).py(1).rounded(4).cursor_pointer().flex_shrink(0)
    .text_size(9.5).text_color(copied ? (t.done || t.accent) : t.dim)
    .hover((st) => st.bg(t.hover).text_color(t.foreground))
    .on_click((_e, cx) => { cx.stop_propagation(); copyTextToClipboard(view, msgKey, text, cx); })
    .child(copied ? '✓ 복사됨' : '복사');
};

const onRightCopy = (msgKey, text, view) => (_e, cx) => {
  cx.stop_propagation();
  const res = resolveRightClickCopyText(view, msgKey, text);
  copyTextToClipboard(view, msgKey, res.text, cx, { notify, toastTitle: res.partial ? '선택 텍스트 복사됨' : '메시지 복사됨' });
};

const renderImageStrip = (view, refs, keyPrefix, t) => {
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
          .when(canPreview() && ref.kind === 'local', e => e.child(
            div().id(keyPrefix + '-pen-' + i).px(8).py(5).text_size(11).text_color(t.accent)
              .on_click((_, cx) => { cx.stop_propagation(); openPreview(view, cx, ref.src); })
              .child('✎ Mark up')))
          .child(div().px(8).py(4).border_t(1).border_color(t.border).text_size(10).text_color(t.muted).truncate().child(entry.label))
      );
    } else if (entry.status === 'loading') {
      nodes.push(div().max_w_full().min_w(0).truncate().px(8).py(4).rounded(6).border(1).border_color(t.border).bg(t.raised).text_size(10.5).text_color(t.muted).child(`이미지 로딩: ${entry.label}`));
    } else if (entry.status === 'error' && ref.explicit) {
      nodes.push(div().max_w_full().min_w(0).truncate().px(8).py(4).rounded(6).border(1).border_color(t.border).bg(t.raised).text_size(10.5).text_color(t.dim).child(`이미지 없음: ${entry.label}`));
    }
  });
  return nodes.length > 0 ? h_flex().w_full().min_w(0).flex_wrap().gap(8).mt(6).children(nodes) : null;
};

const renderWorkBlock = (view, blockId, work, isLive, hasAnswer, isLastTurn, t) => {
  if (!work.length) return null;
  const verboseOn = isVerboseOn();
  const defaultOpen = isLastTurn ? (shouldStartWorkOpen(isLive, hasAnswer) || Boolean(verboseOn && isLive)) : false;
  const isOpen = view.workToggles.has(blockId) ? view.workToggles.get(blockId) : defaultOpen;
  const summary = summarizeWorkBlock(work);
  return v_flex().w_full().min_w(0).overflow_hidden().rounded(7).border(1).border_color(alpha(t.border, 0.7)).bg(alpha(t.raised, 0.5))
    .child(h_flex().id('wb-' + blockId).w_full().min_w(0).px(10).py(5).gap(6).items_center().cursor_pointer()
      .hover((st) => st.bg(alpha(t.hover, 0.7)))
      .on_click((_e, cx) => { view.workToggles.set(blockId, !isOpen); cx.notify(); })
      .child(div().text_size(10).text_color(t.muted).child(isOpen ? '▾' : '▸'))
      .when(isLive, (e) => e.child(dot('working', t)))
      .child(div().flex_1().min_w(0).truncate().text_size(10.5).font_medium().text_color(t.muted).child(summary || `${work.length} actions`)))
    .when(isOpen, (e) => e.child(
      v_flex().w_full().min_w(0).overflow_hidden().px(10).pb(7).pt(2).gap(3).border_t(1).border_color(alpha(t.border, 0.5))
        .children(work.slice(verboseOn ? -24 : -14).map((w) =>
          h_flex().w_full().min_w(0).overflow_hidden().gap(6).items_center()
            .child(div().w(12).flex_shrink(0).text_size(10).text_color(t.accent).child(CAT_ICON[w.category] || '·'))
            .child(div().flex_shrink(0).max_w(160).truncate().text_size(10.5).font_medium().text_color(t.foreground).child(w.name))
            .when(Boolean(w.summary), (el) => el.child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.muted).child(w.summary)))
        ))
    ));
};

const renderArtStrip = (view, text, idx, targetMachine, t) => {
  const links = extractArtifactLinks(text, targetMachine);
  if (!links.length) return null;
  return h_flex().w_full().min_w(0).flex_wrap().gap(6).mt(4).children(links.map((a, ai) =>
    h_flex().id(`turn-art-${idx}-${ai}`).max_w_full().min_w(0).px(7).py(3).gap(4).items_center().rounded(6).cursor_pointer()
      .bg(t.raised).border(1).border_color(t.border).hover((s) => s.border_color(t.accent).bg(t.hover))
      .on_click(() => view.openArtifactViewer(a))
      .child(div().flex_shrink(0).text_size(10.5).child('📄'))
      .child(div().min_w(0).truncate().text_size(10.5).text_color(t.foreground).child(a.name))
  ));
};

const renderFoldToggle = (view, msgKey, disp, expanded, t) =>
  h_flex().id(`fold-${msgKey}`).w_full().min_w(0).mt(6).pt(6).gap(8).items_center().cursor_pointer()
    .border_t(1).border_color(alpha(t.border, 0.55))
    .on_click((_e, cx) => { cx.stop_propagation(); toggleMsgExpanded(view, msgKey); cx.notify(); })
    .when(!expanded, (e) => e.child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.dim).child(`긴 응답 요약 (${disp.shownChars}/${disp.totalChars}자)`)))
    .child(div().flex_shrink(0).px(7).py(2).rounded(5).bg(alpha(t.accent, 0.14)).border(1).border_color(alpha(t.accent, 0.45))
      .text_size(10.5).font_semibold().text_color(t.accent).child(expanded ? '요약으로 접기' : '전체 펼치기'));

export const buildFeedChildren = (ctx) => {
  const { view, t, target, transcript, nativeState, turns, targetMachine } = ctx;
  const addr = target?.address || 'x', userMaxW = computeUserBubbleMaxWidth(view.feedWidth);
  const pendingSent = (target?.address ? (view.sent.get(target.address) || []) : []).filter((m) => !isSentEntryReflected(m, turns, transcript?.raw || ''));
  const children = [];

  if (transcript?.loading && turns.length === 0) {
    children.push(div().w_full().min_w(0).overflow_hidden().p(14).rounded(8).bg(t.surface).border(1).border_color(t.border).text_size(12).text_color(t.muted).child('대화 내용을 불러오는 중…'));
  }
  if (transcript?.error) {
    children.push(div().w_full().min_w(0).overflow_hidden().p(12).rounded(8).bg(alpha(t.blocked, 0.14)).border(1).border_color(t.blocked).text_size(11.5).text_color(t.blocked).child(`응답 읽기 오류: ${transcript.error}`));
  }
  if (!transcript?.loading && turns.length === 0 && !transcript?.error) {
    children.push(div().w_full().min_w(0).overflow_hidden().p(14).rounded(8).bg(t.surface).border(1).border_color(t.border).text_size(12).text_color(t.muted).child(target ? `${target.name} (${target.address})의 출력이 아직 없습니다.` : '표시할 에이전트가 없습니다.'));
  }

  const feedTurns = target?.isDori ? filterDoriChannelView(turns, view) : turns;
  const { visible, startIndex, hiddenCount } = sliceVisibleTurns(feedTurns, resolveTurnLimit(view, addr));
  if (hiddenCount > 0) {
    children.push(
      h_flex().id('feed-load-more').w_full().min_w(0).px(10).py(6).justify_center().items_center().rounded(7).cursor_pointer()
        .bg(alpha(t.surface, 0.85)).border(1).border_color(t.border).hover((st) => st.bg(t.hover).border_color(t.accent))
        .on_click((_e, cx) => { expandTurnLimit(view, addr, feedTurns.length); cx.notify(); })
        .child(div().text_size(11).font_medium().text_color(t.accent).child(`↑ 이전 대화 ${Math.min(TURN_WINDOW_STEP, hiddenCount)}개 더 보기 (${hiddenCount}개 숨김)`))
    );
  }

  visible.forEach((turn, localIdx) => {
    const idx = startIndex + localIdx;
    const { work, text } = groupTurnParts(turn);
    const msgKey = `turn-${addr}-${idx}`, turnTime = shortTimeHHMM(turn.at);
    const imgStrip = renderImageStrip(view, turn.images, msgKey, t);
    const previews = canPreview() ? previewLinks(text, targetMachine, target?.cwd) : [];
    const cards = previews.map(({ path, type }, i) =>
      h_flex().id(msgKey + '-preview-' + i).max_w_full().min_w(0).gap(8).px(12).py(9)
        .bg(t.raised).rounded(8).border(1).border_color(t.border).cursor_pointer()
        .hover(s => s.border_color(t.accent))
        .on_mouse_down('left', (event, cx) => {
          cx.stop_propagation();
          openPreview(view, cx, path, type === 'Video' ? event.bounds : null);
        })
        .child(div().text_color(t.accent).child(type === 'Video' ? '▶ Video' : '▣ ' + type))
        .child(div().min_w(0).truncate().text_size(11).text_color(t.muted).child(path)));
    const selCtx = { view, msgKey, machine: targetMachine };
    const extMeta = target?.isDori ? renderDoriTurnHeaderMeta(turn, idx, view, t) : null;
    if (turn.role === 'user') {
      const rp = target?.isDori ? parseDoriReplyPrefix(text) : null, showText = rp ? rp.body : text;
      children.push(
        h_flex().w_full().min_w(0).gap(10).items_start().justify_end()
          .child(v_flex().max_w(userMaxW).max_w_full().min_w(0).gap(3).items_end()
            .child(h_flex().gap(6).items_center()
              .when(Boolean(extMeta), (e) => e.child(extMeta))
              .when(Boolean(text), (e) => e.child(copyBtn(msgKey, showText, view, t)))
              .child(div().text_size(10.5).font_semibold().text_color(t.accent).child('You'))
              .when(Boolean(turnTime), (e) => e.child(div().text_size(9.5).text_color(t.dim).child(turnTime))))
            .when(Boolean(rp), (e) => e.child(badge(rp.label, t, rp.mode === 'external')))
            .when(Boolean(showText), (e) => e.child(
              div().max_w_full().min_w(0).overflow_hidden().px(12).py(8).rounded(10).bg(alpha(t.accent, 0.16)).border(1).border_color(alpha(t.accent, 0.45))
                .text_size(12.5).text_color(t.foreground).on_mouse_down('right', onRightCopy(msgKey, showText, view))
                .child(renderSelectableText(msgKey, showText, t, selCtx))
            ))
            .children(cards)
            .when(Boolean(imgStrip), (e) => e.child(imgStrip)))
      );
      return;
    }
    const isLastTurn = idx === feedTurns.length - 1, isLastLive = isLastTurn && target?.status === 'working';
    const workEl = renderWorkBlock(view, `${addr}-${idx}`, work, isLastLive, Boolean(text), isLastTurn, t);
    const artStrip = renderArtStrip(view, text, idx, targetMachine, t);
    const expanded = isMsgExpanded(view, msgKey), disp = prepareMessageDisplay(text, expanded);
    const showFold = Boolean(text && (disp.truncated || (text.length > MEGA_MSG_CHARS && expanded)));
    children.push(
      h_flex().w_full().min_w(0).gap(10).items_start()
        .child(target?.avatarRel ? botAvatar(target.avatarRel, 30, '✦', t) : icon(target?.program, t, 30))
        .child(v_flex().flex_1().min_w(0).overflow_hidden().gap(4)
          .child(h_flex().w_full().min_w(0).gap(6).items_center().flex_wrap()
            .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child(target?.name || 'Agent'))
            .when(Boolean(extMeta), (e) => e.child(extMeta))
            .when(Boolean(target?.address), (e) => e.child(badge(target.address, t, false)))
            .when(Boolean(target?.tabLabel), (e) => e.child(badge(target.tabLabel, t, false)))
            .when(Boolean(turn.model), (e) => e.child(badge(turn.model, t, false)))
            .when(Boolean(turnTime), (e) => e.child(div().text_size(9.5).text_color(t.dim).child(turnTime)))
            .when(turn.role === 'output', (e) => e.child(badge('LIVE SCREEN', t, false)))
            .when(Boolean(text), (e) => e.child(copyBtn(msgKey, text, view, t))))
          .when(Boolean(workEl), (e) => e.child(workEl))
          .when(Boolean(text), (e) => e.child(
            v_flex().w_full().min_w(0).overflow_hidden().px(12).py(9).rounded(9).bg(t.surface).border(1).border_color(t.border).text_size(12.5).text_color(t.foreground)
              .on_mouse_down('right', onRightCopy(msgKey, text, view))
              .child(renderMarkdownBlocks(msgKey, disp.text, t, selCtx))
              .when(showFold, (el) => el.child(renderFoldToggle(view, msgKey, disp, expanded, t)))
          ))
          .children(cards)
          .when(Boolean(artStrip), (e) => e.child(artStrip))
          .when(Boolean(imgStrip), (e) => e.child(imgStrip)))
    );
  });

  for (const m of pendingSent) {
    const attImgs = (m.attachments || []).filter((a) => a.isImage && a.cacheKey).map((a) => ({ key: a.cacheKey, src: a.path, label: a.name, kind: 'local', explicit: true }));
    const attFiles = (m.attachments || []).filter((a) => !a.isImage), sentKey = `sent-${m.id}`;
    const sentImgStrip = renderImageStrip(view, attImgs, sentKey, t);
    children.push(
      h_flex().w_full().min_w(0).gap(10).items_start().justify_end()
        .child(v_flex().max_w(userMaxW).max_w_full().min_w(0).gap(3).items_end()
          .child(h_flex().gap(6).items_center()
            .when(Boolean(m.text), (e) => e.child(copyBtn(sentKey, m.text, view, t)))
            .child(div().text_size(10.5).font_semibold().text_color(t.accent).child('You'))
            .child(div().text_size(9.5).text_color(t.dim).child(m.time))
            .child(div().text_size(9.5).text_color(m.status === 'error' ? t.blocked : m.status === 'sending' ? t.working : t.done).child(m.status === 'error' ? 'Failed' : m.status === 'sending' ? 'Sending…' : 'Sent')))
          .when(Boolean(m.text), (e) => e.child(
            div().max_w_full().min_w(0).overflow_hidden().px(12).py(8).rounded(10).bg(alpha(t.accent, 0.16)).border(1).border_color(m.status === 'error' ? t.blocked : alpha(t.accent, 0.45)).text_size(12.5).text_color(t.foreground)
              .on_mouse_down('right', onRightCopy(sentKey, m.text, view))
              .child(renderSelectableText(sentKey, m.text, t, { view, msgKey: sentKey, machine: targetMachine }))
          ))
          .when(attFiles.length > 0, (e) => e.child(
            h_flex().w_full().min_w(0).gap(6).flex_wrap().justify_end().children(attFiles.map((f) =>
              div().max_w_full().min_w(0).truncate().px(8).py(3).rounded(6).border(1).border_color(t.border).bg(t.raised).text_size(11).text_color(t.muted).child(`📎 ${f.name}`)
            ))
          ))
          .when(Boolean(sentImgStrip), (e) => e.child(sentImgStrip))
          .when(Boolean(m.error), (e) => e.child(div().max_w_full().min_w(0).text_size(10.5).text_color(t.blocked).child(m.error))))
    );
  }

  const lastAgentTurn = [...turns].reverse().find((tn) => tn.role === 'agent');
  const liveAct = target?.isDori ? { hasActivity: false } : extractLiveActivity(transcript?.raw || '', lastAgentTurn?.text || '');
  const isWaitingAnswer = Boolean(target?.status === 'blocked' || ctx.pendingPrompt);
  const isWorking = Boolean(!isWaitingAnswer && (view.sending || target?.status === 'working' || (target?.isDori && transcript?.waiting)));
  if (isWorking) {
    const wc = t.working || t.accent, verbose = isVerboseOn();
    const label = target?.isDori ? `${target?.name || 'Dori'} 응답을 기다리는 중…` : `${target?.name || '에이전트'} (${target?.address || ''}) 작업 진행 중…`;
    children.push(
      v_flex().w_full().min_w(0).overflow_hidden().gap(6).px(12).py(9).rounded(9).bg(alpha(wc, 0.09)).border(1).border_color(alpha(wc, 0.45))
        .child(h_flex().w_full().min_w(0).gap(8).items_center()
          .child(dot('working', t))
          .child(div().flex_1().min_w(0).text_size(11.5).font_semibold().text_color(t.foreground).truncate().child(label))
          .when(verbose, (e) => e.child(badge('VERBOSE', t, true)))
          .when(!target?.isDori && Boolean(target?.address), (e) => e.child(
            h_flex().id('live-esc-btn').px(7).py(2).rounded(5).cursor_pointer().flex_shrink(0)
              .bg(alpha(t.blocked, 0.14)).border(1).border_color(alpha(t.blocked, 0.55)).text_size(10).font_semibold().text_color(t.blocked)
              .hover((st) => st.bg(alpha(t.blocked, 0.24)).border_color(t.blocked))
              .on_click((_e, cx) => { cx.stop_propagation(); sendLiveKey(target, ['esc'], view, cx, { hc, notify }); }).child('Esc 중단')
          )))
        .when(Boolean(nativeState?.activeTodoPreview), (e) => e.child(div().w_full().min_w(0).text_size(10.5).text_color(t.muted).truncate().child(`▸ ${nativeState.activeTodoPreview}`)))
        .when(verbose && Boolean(liveAct.thought), (e) => e.child(div().w_full().min_w(0).overflow_hidden().px(8).py(4).rounded(6).bg(alpha(t.background, 0.6)).border(1).border_color(alpha(t.border, 0.5)).text_size(10.5).italic().text_color(t.muted).child(`💭 ${liveAct.thought}`)))
        .when(verbose && Boolean(liveAct.running), (e) => e.child(div().w_full().min_w(0).overflow_hidden().px(8).py(4).rounded(6).bg(alpha(wc, 0.14)).border(1).border_color(alpha(wc, 0.35)).text_size(10.5).font_medium().text_color(t.foreground).child(`⚙ ${liveAct.running}`)))
        .when(verbose && Boolean(liveAct.actions?.length), (e) => e.child(
          v_flex().w_full().min_w(0).overflow_hidden().px(8).py(5).gap(2).rounded(6).bg(alpha(t.background, 0.5)).border(1).border_color(alpha(t.border, 0.45))
            .children(liveAct.actions.slice(-8).map((ln) => div().w_full().min_w(0).text_size(10).text_color(t.dim).truncate().child(`• ${ln}`)))
        ))
        .when(verbose && Boolean(liveAct.streamingText), (e) => e.child(
          div().w_full().min_w(0).overflow_hidden().px(10).py(7).rounded(7).bg(t.surface).border(1).border_color(t.border).text_size(12).text_color(t.foreground)
            .on_mouse_down('right', onRightCopy(`live-${addr}`, liveAct.streamingText, view))
            .child(renderMarkdownBlocks(`live-stream-${addr}`, liveAct.streamingText, t, { view, msgKey: `live-${addr}`, machine: targetMachine }))
        ))
        .when(!verbose && Boolean(liveAct.running || liveAct.thought), (e) => e.child(div().w_full().min_w(0).text_size(10.5).text_color(t.muted).truncate().child(liveAct.running || liveAct.thought)))
    );
  } else if (isWaitingAnswer) {
    const label = ctx.pendingPrompt?.kind === 'artifact-approval' ? '아티팩트 승인을 기다리는 중입니다' : `${target?.name || '에이전트'}가 응답을 기다리고 있습니다`;
    children.push(
      h_flex().w_full().min_w(0).overflow_hidden().gap(8).items_center().px(12).py(8).rounded(8).bg(alpha(t.blocked, 0.1)).border(1).border_color(alpha(t.blocked, 0.5))
        .child(dot('blocked', t)).child(div().flex_1().min_w(0).truncate().text_size(11.5).font_medium().text_color(t.foreground).child(label))
    );
  }
  children.push(div().id('feed-bottom').h(6).flex_shrink(0));
  view.bottomIndex = children.length - 1;
  return children;
};
