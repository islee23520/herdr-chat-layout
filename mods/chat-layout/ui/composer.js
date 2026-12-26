import { canPreview, openPreview } from './preview.js';
import * as fs from 'fs/promises';
import { div, image } from 'gpui-kit';
import { Textarea, h_flex, v_flex } from 'gpui-base';
import { appHome, checking, exec, hc, notify, readTextFile, setShared, shared } from 'herdr';
import { handlePasteAction, pasteClipboardImage } from '../lib/clipboard.js';
import { appendAttachments, pickAndAttachFiles } from '../lib/composer-actions.js';
import { openLauncherOverlay } from './launcher.js';
import { formatDoriSourceLabel } from '../lib/dori-state.js';
import { resolveEffectiveDoriReplyTarget } from '../lib/dori-threads.js';
import { extractTerminalDraft, updateActiveAttachments, updateActiveDraft } from '../lib/draft-sync.js';
import { insertFileMention, moveFileSel, toggleFileMenu } from '../lib/file-mention-actions.js';
import { alpha, semanticTokens, statusColor } from '../lib/format.js';
import { insertMention, moveMentionSel } from '../lib/mentions.js';
import { copyTextToClipboard } from '../lib/message-copy.js';
import { startOrToggleCallMode, triggerSmartVoiceDictate } from '../lib/voice-call-actions.js';
import { renderVoiceCallControls, voiceCallDeps } from './voice-call-bar.js';
import { insertPersonaMention, movePersonaMentionSel } from '../lib/room-actions.js';
import { renderDoriReplyBanner } from './dori-bar.js';
import { renderDoriHcTargetBanner } from './dori-hc-header.js';
import { renderFileMentionMenu } from './file-mention-menu.js';
import { renderMentionMenu } from './mention-menu.js';
import { personaAccentColor, personaAvatar } from './persona-avatar.js';
import { renderPersonaMentionMenu, renderRoomComposerBar } from './persona-mention-menu.js';
import { badge, botAvatar, dot, icon, uiIcon, uiSpinner } from './primitives.js';
import { SHORTCUTS_KEY, composerContextName, formatKeystroke } from '../lib/shortcuts.js';
import { renderSlashMenu } from './slash-menu.js';

const pasteDeps = (target) => ({
  appHome, checking, exec, fs, notify, shared, appendAttachments, getTargetAddress: () => target?.address || '',
});

export const renderComposer = (ctx) => {
  const {
    view, t, target, channel, canSend, provider, slashOpen,
    mentionOpen, mentionItems = [], mentionDet,
    personaMentionOpen, personaMentionItems = [], personaMentionDet, activePersona,
    fileOpen, fileItems = [], fileDet,
  } = ctx;
  const sem = semanticTokens(t);
  const anyMenu = Boolean(slashOpen || mentionOpen || personaMentionOpen || fileOpen);
  const hasMenuItems = Boolean((personaMentionOpen && personaMentionItems.length > 0) || (fileOpen && fileItems.length > 0) || (mentionOpen && mentionItems.length > 0) || (slashOpen && Array.isArray(ctx.slashItems) && ctx.slashItems.length > 0));
  const sendChords = shared(SHORTCUTS_KEY)?.map?.['chat-layout.send'] ?? ['enter'];
  const sendTooltip = sendChords.length ? `메시지 전송 (${sendChords.map(formatKeystroke).join(' / ')})` : '메시지 전송 (버튼 클릭)';
  const showTargetBar = !target || Boolean(!target.isRoom && target.isSubAgent);
  const pCol = activePersona ? personaAccentColor(activePersona.colorIdx, t) : t.foreground;
  let lastUserText = '';
  const turnList = ctx.turns || [];
  for (let i = turnList.length - 1; i >= 0; i -= 1) {
    if (turnList[i]?.role === 'user') { lastUserText = turnList[i].text || ''; break; }
  }
  const rawScr = ctx.transcript?.raw || '';
  let termDraft = '';
  if (!target?.isDori && !view.draft.trim() && rawScr) {
    const m = view._termDraftMemo;
    if (m && m.raw === rawScr && m.lastUserText === lastUserText) termDraft = m.val;
    else {
      termDraft = extractTerminalDraft(rawScr, lastUserText);
      view._termDraftMemo = { raw: rawScr, lastUserText, val: termDraft };
    }
  }
  const attachmentChips = view.attachments.length > 0
    ? h_flex().px(12).pt(8).pb(6).gap(8).flex_wrap().items_end().border_b(1).border_color(alpha(t.border, 0.45))
        .children(view.attachments.map((att) => {
          const cached = att.cacheKey ? view.imgCache.get(att.cacheKey) : null;
          const thumbReady = att.isImage && !att.pending && cached?.status === 'ready' && cached.rel;
          const removeBtn = h_flex().id('att-rm-' + att.id).tooltip('첨부 제거').size(18).rounded(4).cursor_pointer().items_center().justify_center().flex_shrink(0)
            .hover((st) => st.bg(alpha(sem.blocked, 0.2)))
            .on_click((_e, cx) => {
              view.attachments = view.attachments.filter((x) => x.id !== att.id);
              updateActiveAttachments(view, target?.address);
              cx.notify();
            })
            .child(uiIcon('x', 10, t.muted));
          if (att.isImage) {
            return v_flex().id('att-chip-' + att.id).w(88).rounded(6).overflow_hidden()
              .bg(t.raised).border(1).border_color(att.pending ? alpha(t.accent, 0.6) : t.border)
              .child(thumbReady
                ? div().id('att-thumb-' + att.id).w(88).h(60).overflow_hidden().cursor_pointer()
                    .on_click(() => view.openImageViewer(cached, { label: att.name, src: att.path }))
                    .child(image(cached.rel).w(88).h(60))
                : h_flex().w(88).h(60).items_center().justify_center().bg(t.raised)
                    .child(att.pending ? uiSpinner(14, t.accent) : uiIcon('image', 15, t.muted)))
              .child(h_flex().px(5).py(3).gap(3).items_center().border_t(1).border_color(alpha(t.border, 0.6))
                .child(div().flex_1().min_w(0).truncate().text_size(9.5).text_color(t.foreground).child(att.pending ? '저장 중…' : att.name))
                .child(removeBtn));
          }
          return h_flex().id('att-chip-' + att.id).px(7).py(4).gap(5).items_center().rounded(6)
            .bg(t.raised).border(1).border_color(t.border)
            .child(uiIcon('file-plus', 11, t.muted))
            .child(div().max_w(160).truncate().text_size(11).text_color(t.foreground).child(att.name))
            .child(removeBtn);
        }))
    : null;

  return v_flex().w_full().min_w(0)
    .when(Boolean(view.activeSel?.text), (e) => e.child(
      h_flex().id('selection-copy-bar').mx(18).mt(4).mb(2).px(10).py(5).gap(8).items_center().rounded(8)
        .bg(alpha(t.accent, 0.14)).border(1).border_color(alpha(t.accent, 0.55))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.foreground).child(`선택됨 (${view.activeSel.text.length}자)`))
        .child(h_flex().id('sel-copy-btn').h(26).px(8).gap(4).rounded(6).cursor_pointer().flex_shrink(0).items_center().justify_center()
          .bg(alpha(t.accent, 0.24)).border(1).border_color(t.accent).text_size(10.5).font_semibold().text_color(t.foreground)
          .hover((st) => st.bg(alpha(t.accent, 0.36)))
          .on_click((_e, cx) => {
            const txt = view.activeSel?.text || '';
            copyTextToClipboard(view, view.activeSel?.msgKey || 'sel', txt, cx, { notify, toastTitle: '선택 텍스트 복사됨' });
            view.activeSel = null;
          })
          .child(uiIcon('copy', 11, t.foreground))
          .child('선택 복사'))
        .child(h_flex().id('sel-clear-btn').h(26).px(7).gap(4).rounded(6).cursor_pointer().flex_shrink(0).items_center().justify_center()
          .bg(t.raised).border(1).border_color(t.border).text_size(10.5).text_color(t.muted)
          .hover((st) => st.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { view.activeSel = null; cx.notify(); })
          .child(uiIcon('x', 10, t.muted))
          .child('해제'))
    ))
    .when(slashOpen, (e) => e.child(renderSlashMenu(ctx)))
    .when(Boolean(mentionOpen), (e) => e.child(renderMentionMenu(ctx)))
    .when(Boolean(personaMentionOpen), (e) => e.child(renderPersonaMentionMenu(ctx)))
    .when(Boolean(fileOpen), (e) => e.child(renderFileMentionMenu(ctx)))
    .when(Boolean(termDraft), (e) => e.child(
      h_flex().id('term-draft-bar').mx(18).mt(4).mb(2).px(10).py(5).gap(8).items_center().rounded(8)
        .bg(alpha(t.accent, 0.12)).border(1).border_color(alpha(t.accent, 0.45))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.foreground).child(`터미널 입력 감지: ${termDraft.slice(0, 60)}`))
        .child(h_flex().id('term-draft-pull').h(24).px(8).rounded(6).cursor_pointer().flex_shrink(0).items_center().justify_center()
          .bg(alpha(t.accent, 0.24)).border(1).border_color(t.accent).text_size(10.5).font_semibold().text_color(t.foreground)
          .hover((st) => st.bg(alpha(t.accent, 0.36)))
          .on_click((_e, cx) => {
            cx.stop_propagation(); view.syncingDraft = true;
            try { view.ta?.set_value?.(termDraft); } finally { view.syncingDraft = false; }
            updateActiveDraft(view, target?.address, termDraft, { setShared }); view.ta?.focus?.(); cx.notify();
          }).child('가져오기'))
    ))
    .when(Boolean(target?.isDori && view.doriHcTarget?.address), (e) => e.child(renderDoriHcTargetBanner(ctx)))
    .when(Boolean(target?.isDori && !view.doriHcTarget?.address && resolveEffectiveDoriReplyTarget(view, ctx.turns, formatDoriSourceLabel)), (e) => e.child(renderDoriReplyBanner(ctx)))
    .when(Boolean(target?.isRoom), (e) => e.child(renderRoomComposerBar(ctx)))
    .child(
      v_flex().id('composer-drop').min_w(0).overflow_hidden().mx(18).mb(14).mt(anyMenu ? 0 : 6).rounded(8)
        .border(1).border_color(view.inputFocused ? t.accent : t.input).bg(t.surface)
        .on_drop((e, cx) => { if (e?.paths?.length) { cx.stop_propagation(); appendAttachments(view, e.paths, cx); } })
        .when(showTargetBar, (el) => el.child(
          h_flex().w_full().min_w(0).h(24).overflow_hidden().px(12).gap(6).items_center().border_b(1).border_color(alpha(t.border, 0.5))
            .child(div().flex_shrink(0).text_size(10.5).font_semibold().text_color(t.muted).child('To'))
            .when(Boolean(target), (e) => e
              .child(target.avatarRel ? botAvatar(target.avatarRel, 16, null, t) : (activePersona ? personaAvatar(activePersona, target.status, t, { size: 16, showPresence: false }) : icon(target.program, t, 16)))
              .child(div().min_w(0).max_w(140).text_size(11).font_semibold().text_color(activePersona && !target.isDori ? pCol : t.foreground).truncate().child(target.isDori && view.doriHcTarget?.address ? (view.doriHcTarget.title || view.doriHcTarget.key || view.doriHcTarget.address) : ((!target.isDori && activePersona?.displayName) || target.name)))
              .when(Boolean(!target.isDori && activePersona?.handle), (s) => s.child(div().flex_shrink(0).text_size(10).text_color(t.dim).child(`@${activePersona.handle}`)))
              .when(Boolean(target.isDori && view.doriHcTarget?.address), (s) => s.child(badge(view.doriHcTarget.address, t, true)).child(badge('HC 직접', t, true)))
              .when(!target.isDori && target.isSubAgent, (s) => s.child(badge(target.address, t, true)).child(badge(target.isDoriHc ? 'HC' : 'SUB', t, Boolean(target.isDoriHc))))
              .child(div().flex_1().min_w(0).text_size(10.5).text_color(t.muted).truncate().child(target.isDori ? (view.doriHcTarget?.address ? '직접 전송 (HC 세션)' : '다이렉트 채널') : (target.isDoriHc ? (target.folder || 'Dori HC 세션') : (activePersona?.runtime ? `${activePersona.runtime} · ${activePersona.shortAddr || target.address}` : (target.address || '')))))
              .child(dot(target.status, t))
              .child(div().flex_shrink(0).text_size(10).text_color(statusColor(target.status, t)).child(target.status || 'shell')))
            .when(!target, (e) => e.child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.dim).child('현재 채널에 활성 터미널 없음')))
        ))
        .when(Boolean(attachmentChips), (e) => e.child(attachmentChips))
        .child(
          div().id('composer-box').w_full().min_w(0).overflow_hidden()
            .key_context(composerContextName(view, hasMenuItems))
            .on_action('chat_layout_send', (_e, cx) => view.send(cx))
            .on_action('chat_layout_blur', () => view.ta?.blur())
            .on_action('chat_layout_paste', (_e, cx) => handlePasteAction(view, cx, pasteDeps(target)))
            .on_action('chat_layout_voice_toggle', (_e, cx) => triggerSmartVoiceDictate(view, target, provider, cx, voiceCallDeps()))
            .on_action('chat_layout_voice_call', (_e, cx) => startOrToggleCallMode(view, target, provider, cx, voiceCallDeps()))
            .on_action('chat_layout_move_to', (_e, cx) => view.openMoveTo(cx))
            .on_action('chat_layout_slash_up', (_e, cx) => personaMentionOpen ? movePersonaMentionSel(view, personaMentionItems, -1, cx) : (fileOpen ? moveFileSel(view, fileItems, -1, cx) : (mentionOpen ? moveMentionSel(view, mentionItems, -1, cx) : view.moveSlashSel(-1, cx))))
            .on_action('chat_layout_slash_down', (_e, cx) => personaMentionOpen ? movePersonaMentionSel(view, personaMentionItems, 1, cx) : (fileOpen ? moveFileSel(view, fileItems, 1, cx) : (mentionOpen ? moveMentionSel(view, mentionItems, 1, cx) : view.moveSlashSel(1, cx))))
            .on_action('chat_layout_slash_tab', (_e, cx) => personaMentionOpen ? insertPersonaMention(view, personaMentionDet, personaMentionItems[view.personaMentionSel || 0], cx, { updateActiveDraft, setShared }) : (fileOpen ? insertFileMention(view, fileDet, fileItems[view.fileSel || 0], cx) : (mentionOpen ? insertMention(view, mentionDet, mentionItems[view.mentionSel || 0], cx) : view.confirmSlashSel(cx, false))))
            .on_action('chat_layout_slash_enter', (_e, cx) => {
              if (personaMentionOpen && personaMentionItems.length) { insertPersonaMention(view, personaMentionDet, personaMentionItems[view.personaMentionSel || 0], cx, { updateActiveDraft, setShared }); return; }
              if (fileOpen && fileItems.length) { insertFileMention(view, fileDet, fileItems[view.fileSel || 0], cx); return; }
              if (mentionOpen && mentionItems.length) { insertMention(view, mentionDet, mentionItems[view.mentionSel || 0], cx); return; }
              if (slashOpen) view.confirmSlashSel(cx, true);
            })
            .on_action('chat_layout_slash_esc', (_e, cx) => {
              if (personaMentionOpen) { view.personaMentionManualOpen = false; view.personaMentionDismissedAt = view.draft; cx.notify(); }
              else if (fileOpen) { view.fileManualOpen = false; view.fileDismissedAt = view.draft; cx.notify(); }
              else if (mentionOpen) { view.mentionManualOpen = false; cx.notify(); }
              else view.closeSlashMenu(cx);
            })
            .on_action('chat_layout_agent_prev', (_e, cx) => view.stepAgent(cx, -1))
            .on_action('chat_layout_agent_next', (_e, cx) => view.stepAgent(cx, 1))
            .on_action('chat_layout_tab_prev', (_e, cx) => view.stepTab(cx, -1))
            .on_action('chat_layout_tab_next', (_e, cx) => view.stepTab(cx, 1))
            .on_action('chat_layout_tab_1', (_e, cx) => view.selectTabNum(cx, 1))
            .on_action('chat_layout_tab_2', (_e, cx) => view.selectTabNum(cx, 2))
            .on_action('chat_layout_tab_3', (_e, cx) => view.selectTabNum(cx, 3))
            .on_action('chat_layout_tab_4', (_e, cx) => view.selectTabNum(cx, 4))
            .on_action('chat_layout_tab_5', (_e, cx) => view.selectTabNum(cx, 5))
            .on_action('chat_layout_tab_6', (_e, cx) => view.selectTabNum(cx, 6))
            .on_action('chat_layout_tab_7', (_e, cx) => view.selectTabNum(cx, 7))
            .on_action('chat_layout_tab_8', (_e, cx) => view.selectTabNum(cx, 8))
            .on_action('chat_layout_tab_9', (_e, cx) => view.selectTabNum(cx, 9))
            .on_action('chat_layout_space_prev', (_e, cx) => view.stepSpace(cx, -1))
            .on_action('chat_layout_space_next', (_e, cx) => view.stepSpace(cx, 1))
            .on_action('chat_layout_toggle_thread', (_e, cx) => view.toggleChatTerminal(cx))
            .on_action('chat_layout_cycle_mode', (_e, cx) => { if (target?.address && !target.isDori && !target.isRoom) { hc(['keys', target.address, 'shift-tab']).catch(() => {}); cx.notify(); } })
            .on_action('chat_layout_resume', () => openLauncherOverlay(target && !target.isRoom ? target : channel, { mode: 'resume', activeAddress: target && !target.isRoom ? (target.address || '') : '', activeProvider: provider || '' }))
            .on_action('chat_layout_latest', (_e, cx) => { view.scrollToBottom(cx, true); cx.notify(); })
            .on_action('chat_layout_new_chat', () => openLauncherOverlay(channel))
            .child(Textarea.new(view.ta).w_full().min_w(0).px(15).pt(13).pb(10).text_size(13.5).text_color(t.foreground).bg('#00000000'))
        )
        .child(
          h_flex().w_full().min_w(0).overflow_hidden().px(10).py(6).items_center().gap(4)
            .child(h_flex().id('attach-btn').tooltip('파일 첨부').h(26).px(7).gap(4).flex_shrink(0).rounded(6).items_center().justify_center().cursor_pointer()
              .text_size(11).font_medium().text_color(t.muted)
              .hover((st) => st.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => pickAndAttachFiles(view, cx))
              .child(uiIcon('file-plus', 12, t.muted)).child('파일'))
            .child(h_flex().id('paste-img-btn').tooltip('클립보드 이미지 붙여넣기 (Ctrl+V)').h(26).px(7).gap(4).flex_shrink(0).rounded(6).items_center().justify_center().cursor_pointer()
              .text_size(11).font_medium().text_color(t.muted)
              .hover((st) => st.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => pasteClipboardImage(view, cx, pasteDeps(target)))
              .child(uiIcon('image', 12, t.muted)).child('이미지'))
            .child(renderVoiceCallControls(ctx))
            .child(h_flex().id('file-mention-btn').tooltip(target?.isRoom ? '세션 @멘션' : '파일 경로 @첨부').h(26).px(7).flex_shrink(0).rounded(6).items_center().justify_center().cursor_pointer()
              .bg((target?.isRoom ? personaMentionOpen : fileOpen) ? t.selected : '#00000000')
              .text_size(11).font_medium().text_color((target?.isRoom ? personaMentionOpen : fileOpen) ? t.foreground : t.muted)
              .hover((st) => st.bg(t.hover).text_color(t.foreground))
              .on_click((_e, cx) => {
                if (!target?.isRoom) { toggleFileMenu(view, target, channel?.folder || '', cx); return; }
                if ((view.personaMentionManualOpen = !view.personaMentionManualOpen)) {
                  view.personaMentionDismissedAt = null; view.slashManualOpen = false; view.mentionManualOpen = false; view.personaMentionSel = 0; view.personaMentionTop = 0; view.focusComposer?.(cx);
                }
                cx.notify();
              }).child(target?.isRoom ? '@ 멘션' : '@ 파일'))
            .when(canPreview(), (e) => e.child(
              h_flex().id('open-preview').tooltip('Windows 미디어/문서 미리보기').h(26).px(7).gap(4).flex_shrink(0).rounded(6).items_center().justify_center().cursor_pointer()
                .text_size(11).font_medium().text_color(t.muted).hover((st) => st.bg(t.hover).text_color(t.foreground))
                .on_click((_e, cx) => openPreview(view, cx)).child(uiIcon('eye', 12, t.muted)).child('Preview')
            ))
            .when(provider !== 'generic', (e) => e.child(
              h_flex().id('slash-btn').tooltip('슬래시 커맨드 (/) 열기').h(26).px(7).flex_shrink(0).rounded(6).items_center().justify_center().cursor_pointer()
                .bg(slashOpen ? t.selected : '#00000000')
                .text_size(11).font_medium().text_color(slashOpen ? t.foreground : t.muted)
                .hover((st) => st.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => view.toggleSlashMenu(cx)).child('/ 명령')
            ))
            .when(Boolean(target?.isDori), (e) => e.child(
              h_flex().id('mention-btn').tooltip('대상 #멘션').h(26).px(7).flex_shrink(0).rounded(6).items_center().justify_center().cursor_pointer()
                .bg(mentionOpen ? t.selected : '#00000000')
                .text_size(11.5).font_medium().text_color(mentionOpen ? t.foreground : t.muted)
                .hover((st) => st.bg(t.hover).text_color(t.foreground))
                .on_click((_e, cx) => { view.mentionManualOpen = !view.mentionManualOpen; view.mentionSel = 0; view.mentionTop = 0; cx.notify(); }).child('#')
            ))
            .child(div().flex_1())
            .child(h_flex().id('send-btn').tooltip(sendTooltip).size(28).flex_shrink(0).rounded(14).items_center().justify_center().cursor_pointer()
              .bg(canSend ? t.solid : t.raised)
              .when(canSend, (e) => e.hover((st) => st.opacity(0.86)))
              .on_mouse_down('left', (_e, cx) => { cx.stop_propagation(); view.send(cx); })
              .on_click((_e, cx) => { cx.stop_propagation(); view.send(cx); })
              .child(view.sending ? uiSpinner(12, canSend ? t.solid_foreground : t.dim) : uiIcon('arrow-up', 13, canSend ? t.solid_foreground : t.dim)))
        )
    );
};
