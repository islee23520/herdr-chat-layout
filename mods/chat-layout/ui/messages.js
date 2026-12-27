import { addVideoRows } from './inline-video.js';
import { previewLinks } from '../lib/preview.js';
import { canPreview, openPreview } from './preview.js';
import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { openOverlay, setShared, shared } from 'herdr';
import { filterDoriChannelView } from '../lib/dori-threads.js';
import { getDoriSummonTurns } from '../lib/dori-summon.js';
import { TURN_WINDOW_STEP, expandTurnLimit, isMsgExpanded, resolveDoriFeedTurns, resolveTurnLimit, sliceVisibleTurns } from '../lib/feed-window.js';
import { alpha, semanticTokens } from '../lib/format.js';
import { computeUserBubbleMaxWidth } from '../lib/markdown-blocks.js';
import { PERSONAS_KEY, resolveSessionPersona } from '../lib/personas.js';
import { classifyRoomMessage } from '../lib/project-room.js';
import { openPersonaEditor } from '../lib/room-actions.js';
import { SESSION_DUTIES_KEY } from '../lib/session-duty.js';
import { resolveTeammateForSession } from '../lib/teammate-avatars.js';
import { SUB_VIEW_KEY, getMainSubordinatesMemo, mergeMainChatTimeline, resolveSubViewState } from '../lib/subagent-feed.js';
import { isSentEntryReflected } from '../lib/transcript.js';
import { prepareTurnRenderModel } from '../lib/turn-render-cache.js';
import { renderDoriTurnHeaderMeta } from './dori-bar.js';
import { renderDoriRoomAgentTurn } from './dori-mention-menu.js';
import { renderDoriSummonTurn } from './dori-summon-card.js';
import { classifySystemNoticeTurn, compactModelFooterLabel } from '../lib/system-notice.js';
import { copyBtn, onRightCopy, renderArtStrip, renderFoldToggle, renderImageStrip, renderLiveStatusCard, renderSystemNoticeCard, renderWorkBlock } from './message-parts.js';
import { personaAccentColor, personaAvatar } from './persona-avatar.js';
import { badge, botAvatar, icon, uiIcon, userAvatar } from './primitives.js';
import { USER_AVATAR_KEY, resolveUserAvatarRel } from '../lib/user-avatar.js';
import { buildProjectRoomChildren } from './project-room-feed.js';
import { quoteBtn } from './quote-banner.js';
import { renderMessageMagicStrip, renderRainbowInlineBody } from './rainbow-text.js';
import { renderSubordinateReportCard } from './subagent-feed-cards.js';
import { renderMarkdownBlocks, renderSelectableText } from './table-view.js';
const renderPreviewCards = (previews, msgKey, view, t) => previews
  .filter((a) => a.type !== 'Video')
  .map(({ path, type }, i) =>
    h_flex().id(`${msgKey}-preview-${i}`).max_w_full().min_w(0).gap(8).px(11).py(7)
      .bg(t.surface).rounded(7).border(1).border_color(alpha(t.border, 0.6)).cursor_pointer().hover((s) => s.border_color(alpha(t.foreground, 0.3)))
      .on_mouse_down('left', (_ev, cx) => { cx.stop_propagation(); openPreview(view, cx, path); })
      .child(div().text_size(11).font_medium().text_color(t.foreground).child(`▣ ${type}`))
      .child(div().min_w(0).truncate().text_size(11).text_color(t.muted).child(path)));
export const buildFeedChildren = (ctx) => {
  if (ctx.target?.isRoom) return buildProjectRoomChildren(ctx);
  const { view, t, target, transcript, turns, targetMachine } = ctx;
  const sem = semanticTokens(t);
  const addr = target?.address || 'x';
  const persona = (!target?.isDori && !target?.isRoom)
    ? (ctx.activePersona || (target?.address ? resolveSessionPersona(target, shared(PERSONAS_KEY), null, null, shared(SESSION_DUTIES_KEY)) : null))
    : null;
  const accent = persona ? personaAccentColor(persona.colorIdx, t) : t.foreground;
  const openEdit = persona ? (_e, cx) => { cx?.stop_propagation?.(); openPersonaEditor(target, persona, { openOverlay }); } : null;
  const userAvatarRel = resolveUserAvatarRel(shared(USER_AVATAR_KEY));
  const openUserProfile = (_e, cx) => { cx?.stop_propagation?.(); openOverlay({ mod: 'chat-layout', props: { role: 'switcher', tab: 'alerts' }, kind: 'popup', width: 340, height: 480 }); };
  const userMaxW = computeUserBubbleMaxWidth(view.feedWidth);
  const availW = Math.max(260, (view.feedWidth || 640) - 92);
  const userAvailW = Math.max(220, userMaxW - 28);
  const pendingSent = (target?.address ? (view.sent.get(target.address) || []) : [])
    .filter((m) => !isSentEntryReflected(m, turns, transcript?.raw || ''));
  const children = [];
  if (view.inlineVideo) view.inlineVideo.present = false;
  if (transcript?.loading && turns.length === 0) {
    children.push(div().w_full().min_w(0).overflow_hidden().px(14).py(12).rounded(8).bg(alpha(t.foreground, 0.03)).text_size(12).text_color(t.muted).child('대화 내용을 불러오는 중…'));
  }
  if (transcript?.error) {
    children.push(h_flex().w_full().min_w(0).overflow_hidden().rounded(7).bg(t.surface).border(1).border_color(alpha(t.border, 0.55))
      .child(div().w(2).flex_shrink(0).bg(sem.blocked))
      .child(div().flex_1().min_w(0).px(12).py(10).text_size(11.5).text_color(sem.blocked).child(`응답 읽기 오류: ${transcript.error}`)));
  }
  if (!transcript?.loading && turns.length === 0 && !transcript?.error) {
    children.push(div().w_full().min_w(0).overflow_hidden().px(14).py(12).rounded(8).bg(alpha(t.foreground, 0.03)).text_size(12).text_color(t.muted).child(target ? `${persona?.displayName || target.name}의 출력이 아직 없습니다.` : '표시할 에이전트가 없습니다.'));
  }
  const subordinates = (!target?.isDori && !target?.isRoom)
    ? getMainSubordinatesMemo({ ...ctx, activePersona: persona }, { personaStore: shared(PERSONAS_KEY), dutyMap: shared(SESSION_DUTIES_KEY) })
    : null;
  const baseTurns = target?.isDori ? resolveDoriFeedTurns(view, turns, filterDoriChannelView) : turns;
  const subView = resolveSubViewState(shared(SUB_VIEW_KEY), target?.address || '');
  const merged = subordinates
    ? mergeMainChatTimeline({ turns: baseTurns, subordinates, showReports: subView.showReports, filterSubId: subView.filterSubId })
    : { items: baseTurns, totalSubReports: 0 };
  const feedTurns = merged.items;
  if (subView.filterSubId) {
    const fltSub = subordinates?.byId?.get?.(subView.filterSubId);
    const fltLabel = fltSub ? `${fltSub.displayName} (${fltSub.role}) 보고만 표시 중` : `서브 · 스웜 · DAG 보고만 표시 중 (${feedTurns.length}건)`;
    children.push(
      h_flex().id('sub-flt-banner').w_full().min_w(0).overflow_hidden().rounded(7)
        .bg(t.surface).border(1).border_color(alpha(t.border, 0.55))
        .child(div().w(2).flex_shrink(0).bg(t.accent))
        .child(h_flex().flex_1().min_w(0).px(10).py(6).gap(8).items_center()
          .child(uiIcon('bot', 12, t.muted))
          .child(div().flex_1().min_w(0).truncate().text_size(11).font_medium().text_color(t.foreground).child(fltLabel))
          .child(h_flex().id('sub-flt-reset').h(22).px(8).gap(4).rounded(5).cursor_pointer().flex_shrink(0).items_center()
            .bg(alpha(t.foreground, 0.07)).text_size(10).font_medium().text_color(t.foreground)
            .hover((st) => st.bg(alpha(t.foreground, 0.13)))
            .on_click((_e, cx) => { cx.stop_propagation(); setShared(SUB_VIEW_KEY, { showReports: true, filterSubId: '', targetAddr: target?.address || '' }); cx.notify(); })
            .child('전체 대화 보기')))
    );
  }
  const { visible, startIndex, hiddenCount } = sliceVisibleTurns(feedTurns, resolveTurnLimit(view, addr));
  if (hiddenCount > 0) {
    children.push(
      h_flex().id('feed-load-more').w_full().min_w(0).px(10).py(6).gap(5).justify_center().items_center().rounded(6).cursor_pointer()
        .bg(alpha(t.foreground, 0.03)).border(1).border_color(alpha(t.border, 0.5)).hover((st) => st.bg(t.hover))
        .on_click((_e, cx) => { expandTurnLimit(view, addr, feedTurns.length); cx.notify(); })
        .child(uiIcon('arrow-up', 11, t.muted))
        .child(div().text_size(11).font_medium().text_color(t.muted).child(`이전 대화 ${Math.min(TURN_WINDOW_STEP, hiddenCount)}개 더 보기 (${hiddenCount}개 숨김)`))
    );
  }
  visible.forEach((turn, localIdx) => {
    const idx = startIndex + localIdx;
    if (turn?.isSubReport || turn?.role === 'subagent') {
      children.push(renderSubordinateReportCard(turn, { view, t, mainPersona: persona, target, availW, targetMachine, idx }));
      return;
    }
    const msgKey = `turn-${addr}-${idx}`;
    if (target?.isDori && turn?.roomAgent) {
      children.push(renderDoriRoomAgentTurn(turn, msgKey, idx, ctx, availW));
      return;
    }
    const expanded = isMsgExpanded(view, msgKey);
    const model = prepareTurnRenderModel(turn, { isDori: Boolean(target?.isDori), expanded, targetMachine });
    const { work, text, turnTime, rp, showText, disp, showFold } = model;
    const imgStrip = renderImageStrip(view, turn.images, msgKey, t);
    const previews = canPreview() ? previewLinks(text, targetMachine, target?.cwd) : [];
    const cards = renderPreviewCards(previews, msgKey, view, t);
    const extMeta = target?.isDori ? renderDoriTurnHeaderMeta(turn, idx, view, t) : null;
    if (turn.role === 'user') {
      const sysNotice = !target?.isDori ? classifySystemNoticeTurn(showText) : null;
      if (sysNotice) {
        children.push(renderSystemNoticeCard(sysNotice, msgKey, view, t));
        return;
      }
      children.push(
        h_flex().w_full().min_w(0).max_w(840).gap(10).items_start()
          .child(userAvatar(userAvatarRel, 30, t, { onClick: openUserProfile }))
          .child(v_flex().flex_1().min_w(0).overflow_hidden().gap(5)
            .child(h_flex().w_full().min_w(0).gap(6).items_center().flex_wrap()
              .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child('You'))
              .when(Boolean(turnTime), (e) => e.child(div().text_size(11).text_color(t.muted).child(turnTime)))
              .when(Boolean(rp), (e) => e.child(badge(rp.label, t, rp.mode === 'external')))
              .when(Boolean(extMeta), (e) => e.child(extMeta)))
            .when(Boolean(showText), (e) => {
              const rainbowEl = renderRainbowInlineBody(msgKey, showText, t);
              const magicBar = rainbowEl ? null : renderMessageMagicStrip(msgKey, showText, t);
              return e.child(v_flex().w_full().min_w(0).overflow_hidden().text_size(13).text_color(t.foreground)
                .on_mouse_down('right', onRightCopy(msgKey, showText, view))
                .when(Boolean(magicBar), (x) => x.child(magicBar))
                .child(rainbowEl || renderSelectableText(msgKey, showText, t, { view, msgKey, machine: targetMachine, availW })));
            })
            .children(cards)
            .when(Boolean(imgStrip), (e) => e.child(imgStrip))
            .when(Boolean(text), (e) => e.child(h_flex().w_full().min_w(0).h(20).gap(8).items_center().child(copyBtn(msgKey, showText, view, t)))))
      );
      addVideoRows(children, previews, msgKey, view);
      return;
    }
    const isLastTurn = idx === feedTurns.length - 1, isLastLive = isLastTurn && target?.status === 'working';
    const workEl = renderWorkBlock(view, `${addr}-${idx}`, work, isLastLive, Boolean(text), isLastTurn, t);
    const artStrip = renderArtStrip(view, text, idx, targetMachine, t, turn.artifacts, target?.address || '');
    const agentSelCtx = { view, msgKey, machine: targetMachine, availW };
    const bodyEl = text ? v_flex().w_full().min_w(0).overflow_hidden().text_size(13).text_color(t.foreground)
      .on_mouse_down('right', onRightCopy(msgKey, text, view))
      .child(renderMarkdownBlocks(msgKey, disp.text, t, agentSelCtx))
      .when(showFold, (el) => el.child(renderFoldToggle(view, msgKey, disp, expanded, t))) : null;
    const tm = persona ? resolveTeammateForSession(persona) : null;
    const senderLabel = persona?.isCustom ? (persona.displayName || target?.name || 'Agent') : (tm?.name || persona?.displayName || target?.name || 'Agent');
    const roleLabel = persona?.role && persona.role !== senderLabel ? persona.role : (tm?.role || '');
    const footerModel = compactModelFooterLabel(turn.model);
    const headerMeta = [roleLabel, turnTime].filter(Boolean).join(' · ');
    children.push(
      h_flex().w_full().min_w(0).max_w(840).gap(10).items_start()
        .child(target?.avatarRel ? botAvatar(target.avatarRel, 30, null, t) : (persona ? personaAvatar(persona, target?.status, t, { size: 30, onClick: openEdit }) : icon(target?.program, t, 30)))
        .child(v_flex().flex_1().min_w(0).overflow_hidden().gap(6)
          .child(h_flex().w_full().min_w(0).gap(6).items_center().flex_wrap()
            .child(persona
              ? div().cursor_pointer().rounded(4).text_size(12.5).font_semibold().text_color(t.foreground)
                  .hover((st) => st.text_color(accent)).on_click(openEdit)
                  .child(senderLabel)
              : div().text_size(12.5).font_semibold().text_color(t.foreground).child(senderLabel))
            .when(Boolean(headerMeta), (e) => e.child(div().text_size(11).text_color(t.muted).child(headerMeta)))
            .when(Boolean(extMeta), (e) => e.child(extMeta))
            .when(turn.role === 'output', (e) => e.child(div().text_size(9.5).text_color(sem.working).child('● live'))))
          .when(Boolean(workEl), (x) => x.child(workEl))
          .when(Boolean(bodyEl), (x) => x.child(bodyEl))
          .children(cards)
          .when(Boolean(artStrip), (x) => x.child(artStrip))
          .when(Boolean(imgStrip), (x) => x.child(imgStrip))
          .when(Boolean(footerModel || text), (x) => x.child(
            h_flex().w_full().min_w(0).h(20).gap(8).items_center()
              .when(Boolean(footerModel), (e) => e.child(div().text_size(10).text_color(t.dim).child(footerModel)))
              .when(Boolean(text), (e) => e.child(quoteBtn(msgKey, { sender: senderLabel, role: roleLabel, text }, view, addr, t)))
              .when(Boolean(text), (e) => e.child(copyBtn(msgKey, text, view, t)))
          )))
    );
    addVideoRows(children, previews, msgKey, view);
  });
  const summonTurns = !target?.isDori ? getDoriSummonTurns(view, addr, { shared }) : [];
  for (let si = 0; si < summonTurns.length; si += 1) {
    children.push(renderDoriSummonTurn(summonTurns[si], si, { view, t, target, targetMachine, availW, userMaxW, userAvailW }));
  }
  for (const m of pendingSent) {
    const attImgs = (m.attachments || []).filter((a) => a.isImage && a.cacheKey)
      .map((a) => ({ key: a.cacheKey, src: a.path, label: a.name, kind: 'local', explicit: true }));
    const attFiles = (m.attachments || []).filter((a) => !a.isImage), sentKey = `sent-${m.id}`;
    const sentImgStrip = renderImageStrip(view, attImgs, sentKey, t);
    const statusTone = m.status === 'error' ? sem.blocked : (m.status === 'sending' ? sem.working : sem.done);
    children.push(
      h_flex().w_full().min_w(0).max_w(840).gap(10).items_start()
        .child(userAvatar(userAvatarRel, 30, t, { onClick: openUserProfile }))
        .child(v_flex().flex_1().min_w(0).overflow_hidden().gap(5)
          .child(h_flex().w_full().min_w(0).gap(6).items_center()
            .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child('You'))
            .child(div().text_size(11).text_color(t.muted).child(m.time))
            .child(div().text_size(10).text_color(statusTone).child(m.status === 'error' ? 'Failed' : m.status === 'sending' ? 'Sending…' : 'Sent')))
          .when(Boolean(m.text), (e) => {
            const rainbowEl = renderRainbowInlineBody(sentKey, m.text, t);
            const magicBar = rainbowEl ? null : renderMessageMagicStrip(sentKey, m.text, t);
            return e.child(
              v_flex().w_full().min_w(0).overflow_hidden().text_size(13).text_color(t.foreground)
                .on_mouse_down('right', onRightCopy(sentKey, m.text, view))
                .when(Boolean(magicBar), (x) => x.child(magicBar))
                .child(rainbowEl || renderSelectableText(sentKey, m.text, t, { view, msgKey: sentKey, machine: targetMachine, availW }))
            );
          })
          .when(attFiles.length > 0, (e) => e.child(
            h_flex().w_full().min_w(0).gap(6).flex_wrap().justify_start().children(attFiles.map((f) =>
              h_flex().max_w_full().min_w(0).px(8).py(3).gap(4).items_center().rounded(6).border(1).border_color(alpha(t.border, 0.55)).bg(t.surface)
                .child(uiIcon('file-plus', 11, t.muted))
                .child(div().min_w(0).truncate().text_size(11).text_color(t.muted).child(f.name))
            ))
          ))
          .when(Boolean(sentImgStrip), (e) => e.child(sentImgStrip))
          .when(Boolean(m.error), (e) => e.child(div().max_w_full().min_w(0).text_size(10.5).text_color(sem.blocked).child(m.error)))
          .when(Boolean(m.text), (e) => e.child(h_flex().w_full().min_w(0).h(20).gap(8).items_center().child(copyBtn(sentKey, m.text, view, t)))))
    );
  }
  const liveCard = renderLiveStatusCard(ctx, addr, targetMachine, availW);
  if (liveCard) children.push(liveCard);
  children.push(div().id('feed-bottom').h(6).flex_shrink(0));
  view.bottomIndex = children.length - 1;
  return children;
};
