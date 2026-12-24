import { canPreview, openPreview } from './preview.js';
import * as fs from 'fs/promises';
import { div, image } from 'gpui-kit';
import { Textarea, h_flex, v_flex } from 'gpui-base';
import { appHome, checking, exec, notify, readTextFile, setShared, shared } from 'herdr';
import { handlePasteAction } from '../lib/clipboard.js';
import { appendAttachments, pickAndAttachFiles } from '../lib/composer-actions.js';
import { formatDoriSourceLabel } from '../lib/dori-state.js';
import { resolveEffectiveDoriReplyTarget } from '../lib/dori-threads.js';
import { extractTerminalDraft, updateActiveAttachments, updateActiveDraft } from '../lib/draft-sync.js';
import { insertFileMention, moveFileSel, toggleFileMenu } from '../lib/file-mention-actions.js';
import { alpha, statusColor } from '../lib/format.js';
import { insertMention, moveMentionSel } from '../lib/mentions.js';
import { copyTextToClipboard } from '../lib/message-copy.js';
import { SHORTCUTS_KEY, formatKeystroke } from '../lib/shortcuts.js';
import { toggleVoiceInput } from '../lib/voice.js';
import { renderDoriReplyBanner } from './dori-bar.js';
import { renderFileMentionMenu } from './file-mention-menu.js';
import { renderMentionMenu } from './mention-menu.js';
import { badge, botAvatar, dot, icon } from './primitives.js';
import { renderSlashMenu } from './slash-menu.js';

const pasteDeps = () => ({ appHome, checking, exec, fs, notify });
const voiceDeps = () => ({ appHome, checking, exec, readTextFile, notify });

export const renderComposer = (ctx) => {
  const {
    view, t, target, channel, canSend, provider, slashOpen,
    mentionOpen, mentionItems = [], mentionDet,
    fileOpen, fileItems = [], fileDet,
  } = ctx;
  const anyMenu = Boolean(slashOpen || mentionOpen || fileOpen);
  const lastUserText = [...(ctx.turns || [])].reverse().find((tn) => tn.role === 'user')?.text || '';
  const termDraft = (!target?.isDori && !view.draft.trim()) ? extractTerminalDraft(ctx.transcript?.raw || '', lastUserText) : '';
  const toggleRaw = shared(SHORTCUTS_KEY)?.map?.['chat-layout.toggle-thread']?.[0] || 'ctrl-shift-\\';
  const toggleHint = formatKeystroke(toggleRaw);
  const attachmentChips = view.attachments.length > 0
    ? h_flex().px(12).pt(8).pb(6).gap(8).flex_wrap().items_end().border_b(1).border_color(alpha(t.border, 0.4))
        .children(view.attachments.map((att) => {
          const cached = att.cacheKey ? view.imgCache.get(att.cacheKey) : null;
          const thumbReady = att.isImage && !att.pending && cached?.status === 'ready' && cached.rel;
          const removeBtn = div().id('att-rm-' + att.id).px(4).py(1).rounded(4).cursor_pointer().text_size(9.5).text_color(t.muted)
            .hover((st) => st.bg(alpha(t.blocked, 0.2)).text_color(t.blocked))
            .on_click((_e, cx) => {
              view.attachments = view.attachments.filter((x) => x.id !== att.id);
              updateActiveAttachments(view, target?.address);
              cx.notify();
            })
            .child('✕');
          if (att.isImage) {
            return v_flex().id('att-chip-' + att.id).w(88).rounded(8).overflow_hidden()
              .bg(t.raised).border(1).border_color(att.pending ? alpha(t.accent, 0.6) : t.border)
              .child(thumbReady
                ? div().id('att-thumb-' + att.id).w(88).h(60).overflow_hidden().cursor_pointer()
                    .on_click(() => view.openImageViewer(cached, { label: att.name, src: att.path }))
                    .child(image(cached.rel).w(88).h(60))
                : h_flex().w(88).h(60).items_center().justify_center().bg(alpha(t.background, 0.65))
                    .child(div().text_size(14).text_color(t.muted).child(att.pending ? '⏳' : '🖼')))
              .child(h_flex().px(5).py(3).gap(3).items_center().border_t(1).border_color(alpha(t.border, 0.6))
                .child(div().flex_1().min_w(0).truncate().text_size(9.5).text_color(t.foreground).child(att.pending ? '저장 중…' : att.name))
                .child(removeBtn));
          }
          return h_flex().id('att-chip-' + att.id).px(7).py(4).gap(5).items_center().rounded(7)
            .bg(t.raised).border(1).border_color(t.border)
            .child(div().text_size(11).text_color(t.muted).child('📎'))
            .child(div().max_w(160).truncate().text_size(11).text_color(t.foreground).child(att.name))
            .child(removeBtn);
        }))
    : null;

  return v_flex().w_full().min_w(0)
    .when(Boolean(view.activeSel?.text), (e) => e.child(
      h_flex().id('selection-copy-bar').mx(18).mt(4).mb(2).px(10).py(5).gap(8).items_center().rounded(8)
        .bg(alpha(t.accent, 0.14)).border(1).border_color(alpha(t.accent, 0.55))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.foreground).child(`선택됨 (${view.activeSel.text.length}자)`))
        .child(h_flex().id('sel-copy-btn').px(8).py(3).rounded(6).cursor_pointer().flex_shrink(0)
          .bg(alpha(t.accent, 0.24)).border(1).border_color(t.accent).text_size(10.5).font_semibold().text_color(t.foreground)
          .hover((st) => st.bg(alpha(t.accent, 0.36)))
          .on_click((_e, cx) => {
            const txt = view.activeSel?.text || '';
            copyTextToClipboard(view, view.activeSel?.msgKey || 'sel', txt, cx, { notify, toastTitle: '선택 텍스트 복사됨' });
            view.activeSel = null;
          })
          .child('📋 선택 복사'))
        .child(h_flex().id('sel-clear-btn').px(6).py(3).rounded(6).cursor_pointer().flex_shrink(0)
          .bg(t.surface).border(1).border_color(t.border).text_size(10.5).text_color(t.muted)
          .hover((st) => st.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { view.activeSel = null; cx.notify(); })
          .child('✕ 해제'))
    ))
    .when(slashOpen, (e) => e.child(renderSlashMenu(ctx)))
    .when(Boolean(mentionOpen), (e) => e.child(renderMentionMenu(ctx)))
    .when(Boolean(fileOpen), (e) => e.child(renderFileMentionMenu(ctx)))
    .when(Boolean(termDraft), (e) => e.child(
      h_flex().id('term-draft-bar').mx(18).mt(4).mb(2).px(10).py(5).gap(8).items_center().rounded(8)
        .bg(alpha(t.accent, 0.12)).border(1).border_color(alpha(t.accent, 0.45))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.foreground).child(`터미널 입력 감지: ${termDraft.slice(0, 60)}`))
        .child(h_flex().id('term-draft-pull').px(8).py(2).rounded(5).cursor_pointer().flex_shrink(0)
          .bg(alpha(t.accent, 0.24)).border(1).border_color(t.accent).text_size(10.5).font_semibold().text_color(t.foreground)
          .hover((st) => st.bg(alpha(t.accent, 0.36)))
          .on_click((_e, cx) => {
            cx.stop_propagation();
            view.syncingDraft = true;
            try { view.ta?.set_value?.(termDraft); } finally { view.syncingDraft = false; }
            updateActiveDraft(view, target?.address, termDraft, { setShared });
            view.ta?.focus?.();
            cx.notify();
          })
          .child('가져오기'))
    ))
    .when(Boolean(target?.isDori && resolveEffectiveDoriReplyTarget(view, ctx.turns, formatDoriSourceLabel)), (e) => e.child(renderDoriReplyBanner(ctx)))
    .child(
      v_flex().id('composer-drop').min_w(0).overflow_hidden().mx(18).mb(14).mt(anyMenu ? 0 : 6).rounded(10)
        .border(1).border_color(view.inputFocused ? t.accent : t.input)
        .bg(t.surface)
        .on_drop((e, cx) => {
          if (e?.paths?.length) {
            cx.stop_propagation();
            appendAttachments(view, e.paths, cx);
          }
        })
        .child(
          h_flex().w_full().min_w(0).overflow_hidden().px(12).pt(8).pb(6).gap(7).items_center().border_b(1).border_color(alpha(t.border, 0.5))
            .child(div().flex_shrink(0).text_size(11).font_semibold().text_color(t.muted).child('To'))
            .when(Boolean(target), (e) => e
              .child(target.avatarRel ? botAvatar(target.avatarRel, 18, '✦', t) : icon(target.program, t, 18))
              .child(div().min_w(0).max_w(140).text_size(12).font_semibold().text_color(t.foreground).truncate().child(target.name))
              .child(badge(target.address, t, true))
              .when(target.isSubAgent, (el) => el.child(badge('SUB', t, false)))
              .child(div().flex_1().min_w(0).text_size(11).text_color(t.muted).truncate().child(`#${target.spaceName} · ${target.tabLabel}${target.branch ? ` · ${target.branch}` : ''}`))
              .child(dot(target.status, t))
              .child(div().flex_shrink(0).text_size(10).text_color(statusColor(target.status, t)).child(target.status || 'shell')))
            .when(!target, (e) => e.child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child('현재 채널에 활성 터미널 없음')))
        )
        .when(Boolean(attachmentChips), (e) => e.child(attachmentChips))
        .child(
          div().id('composer-box').w_full().min_w(0).overflow_hidden()
            .key_context(anyMenu ? 'ChatLayoutSlashMenu' : 'ChatLayoutComposer')
            .on_action('chat_layout_send', (_e, cx) => view.send(cx))
            .on_action('chat_layout_blur', () => view.ta?.blur())
            .on_action('chat_layout_paste', (_e, cx) => handlePasteAction(view, cx, pasteDeps()))
            .on_action('chat_layout_voice_toggle', (_e, cx) => toggleVoiceInput(view, cx, voiceDeps()))
            .on_action('chat_layout_move_to', (_e, cx) => view.openMoveTo(cx))
            .on_action('chat_layout_slash_up', (_e, cx) => fileOpen ? moveFileSel(view, fileItems, -1, cx) : (mentionOpen ? moveMentionSel(view, mentionItems, -1, cx) : view.moveSlashSel(-1, cx)))
            .on_action('chat_layout_slash_down', (_e, cx) => fileOpen ? moveFileSel(view, fileItems, 1, cx) : (mentionOpen ? moveMentionSel(view, mentionItems, 1, cx) : view.moveSlashSel(1, cx)))
            .on_action('chat_layout_slash_tab', (_e, cx) => fileOpen ? insertFileMention(view, fileDet, fileItems[view.fileSel || 0], cx) : (mentionOpen ? insertMention(view, mentionDet, mentionItems[view.mentionSel || 0], cx) : view.confirmSlashSel(cx, false)))
            .on_action('chat_layout_slash_enter', (_e, cx) => {
              if (fileOpen) { if (fileItems.length) insertFileMention(view, fileDet, fileItems[view.fileSel || 0], cx); else view.send(cx); return; }
              if (mentionOpen) { if (mentionItems.length) insertMention(view, mentionDet, mentionItems[view.mentionSel || 0], cx); else view.send(cx); return; }
              view.confirmSlashSel(cx, true);
            })
            .on_action('chat_layout_slash_esc', (_e, cx) => {
              if (fileOpen) { view.fileManualOpen = false; view.fileDismissedAt = view.draft; cx.notify(); }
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
            .child(Textarea.new(view.ta).w_full().min_w(0).px(12).pt(8).pb(6).text_size(13).text_color(t.foreground).bg('#00000000'))
        )
        .child(
          h_flex().w_full().min_w(0).overflow_hidden().px(12).pb(8).pt(4).items_center().gap(6).border_t(1).border_color(alpha(t.border, 0.5))
            .child(h_flex().id('attach-btn').flex_shrink(0).px(8).py(3).rounded(6).items_center().justify_center().cursor_pointer()
              .bg(t.raised).border(1).border_color(t.border)
              .text_size(11).font_medium().text_color(t.muted)
              .hover((st) => st.bg(t.hover).text_color(t.foreground))
              .on_click((_e, cx) => pickAndAttachFiles(view, cx))
              .child('+ Attach'))
            .when(canPreview(), e => e.child(
              h_flex().id('open-preview').flex_shrink(0).px(8).py(3).rounded(6).cursor_pointer()
                .bg(t.raised).border(1).border_color(t.border).text_size(11).text_color(t.accent)
                .hover(st => st.bg(t.hover).border_color(t.accent))
                .on_click((_, cx) => openPreview(view, cx)).child('Preview')))
            .child(h_flex().id('voice-btn').flex_shrink(0).px(8).py(3).rounded(6).items_center().justify_center().cursor_pointer()
              .bg(view.voiceState === 'recording' ? alpha(t.blocked, 0.22) : (view.voiceState === 'transcribing' ? alpha(t.accent, 0.16) : t.raised))
              .border(1).border_color(view.voiceState === 'recording' ? t.blocked : (view.voiceState === 'transcribing' ? t.accent : t.border))
              .text_size(11).font_medium()
              .text_color(view.voiceState === 'recording' ? t.blocked : (view.voiceState === 'transcribing' ? t.accent : t.muted))
              .hover((st) => st.bg(t.hover).text_color(t.foreground))
              .on_click((_e, cx) => toggleVoiceInput(view, cx, voiceDeps()))
              .child(view.voiceState === 'recording' ? '● 녹음 중' : (view.voiceState === 'transcribing' ? '변환 중…' : '🎤')))
            .child(h_flex().id('file-mention-btn').flex_shrink(0).px(8).py(3).rounded(6).items_center().justify_center().cursor_pointer()
              .bg(fileOpen ? t.selected : t.raised)
              .border(1).border_color(fileOpen ? t.accent : t.border)
              .text_size(11).font_semibold().text_color(fileOpen ? t.accent : t.muted)
              .hover((st) => st.bg(t.hover).text_color(t.foreground))
              .on_click((_e, cx) => toggleFileMenu(view, target, channel?.folder || '', cx))
              .child('@'))
            .when(provider !== 'generic', (e) => e.child(
              h_flex().id('slash-btn').flex_shrink(0).px(8).py(3).rounded(6).items_center().justify_center().cursor_pointer()
                .bg(slashOpen ? t.selected : t.raised)
                .border(1).border_color(slashOpen ? t.accent : t.border)
                .text_size(11).font_semibold().text_color(slashOpen ? t.accent : t.muted)
                .hover((st) => st.bg(t.hover).text_color(t.foreground))
                .on_click((_e, cx) => view.toggleSlashMenu(cx))
                .child('/')
            ))
            .when(Boolean(target?.isDori), (e) => e.child(
              h_flex().id('mention-btn').flex_shrink(0).px(8).py(3).rounded(6).items_center().justify_center().cursor_pointer()
                .bg(mentionOpen ? t.selected : t.raised)
                .border(1).border_color(mentionOpen ? t.accent : t.border)
                .text_size(11).font_semibold().text_color(mentionOpen ? t.accent : t.muted)
                .hover((st) => st.bg(t.hover).text_color(t.foreground))
                .on_click((_e, cx) => { view.mentionManualOpen = !view.mentionManualOpen; view.mentionSel = 0; cx.notify(); })
                .child('#')
            ))
            .child(div().flex_1().min_w(0).text_size(10.5).text_color(t.dim).truncate().child(target?.isDori ? 'Enter 전송 · Shift+Enter 줄바꿈 · Ctrl+V 이미지 · @ 파일 · # 채널' : `Enter 전송 · Shift+Enter 줄바꿈 · @ 파일 · / 커맨드 · ${toggleHint} 전환`))
            .child(h_flex().id('send-btn').flex_shrink(0).px(12).py(4).rounded(6).items_center().justify_center().cursor_pointer()
              .bg(canSend ? t.solid : t.raised)
              .text_color(canSend ? t.solid_foreground : t.dim)
              .text_size(12).font_semibold()
              .when(canSend, (e) => e.hover((st) => st.opacity(0.88)))
              .on_mouse_down('left', (_e, cx) => { cx.stop_propagation(); view.send(cx); })
              .on_click((_e, cx) => { cx.stop_propagation(); view.send(cx); })
              .child(view.sending ? 'Sending…' : 'Send'))
        )
    );
};
