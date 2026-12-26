import { div, svg } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { setShared } from 'herdr';
import { resolveAgentIconPath } from '../lib/agent-room.js';
import { insertDoriAgentMention, selectDoriRecipient, startDoriAgentReply, toggleDoriAgentMenu } from '../lib/dori-mentions.js';
import { parseDoriAgentMentions, resolveDoriPendingAgents } from '../lib/dori-room-dispatch.js';
import { updateActiveDraft } from '../lib/draft-sync.js';
import { MEGA_MSG_CHARS, isMsgExpanded, prepareMessageDisplay } from '../lib/feed-window.js';
import { alpha, semanticTokens, shortTimeHHMM, statusColor } from '../lib/format.js';
import { copyBtn, onRightCopy, renderArtStrip, renderFoldToggle, renderImageStrip } from './message-parts.js';
import { badge, botAvatar, dot, uiIcon, uiSpinner } from './primitives.js';
import { renderMarkdownBlocks } from './table-view.js';

const MAX_ROWS = 8;

const transportLabel = (tr) => {
  const s = String(tr || '').trim().toLowerCase();
  if (s === 'broadcast') return 'ALL';
  if (s === 'group') return 'GROUP';
  return (s || 'mcp').toUpperCase();
};

export const renderDoriAgentMentionMenu = (ctx) => {
  const { view, t, target, doriMentionItems = [], doriMentionDet, doriPickerOpen } = ctx;
  const sem = semanticTokens(t);
  const n = doriMentionItems.length;
  const sel = n > 0 ? Math.max(0, Math.min(view.doriMentionSel || 0, n - 1)) : 0;
  const maxTop = Math.max(0, n - MAX_ROWS);
  let top = Math.max(0, Math.min(view.doriMentionTop || 0, maxTop));
  if (sel < top) top = sel;
  else if (sel >= top + MAX_ROWS) top = sel - MAX_ROWS + 1;
  view.doriMentionTop = top;
  const visible = doriMentionItems.slice(top, top + MAX_ROWS);

  return v_flex().id('dori-mention-menu').mx(18).mb(4).p(4).rounded(8)
    .bg(t.popover).border(1).border_color(t.border).shadow_md()
    .child(h_flex().px(8).pt(2).pb(5).mb(2).gap(6).items_center().border_b(1).border_color(alpha(t.border, 0.5))
      .child(uiIcon('bot', 11.5, t.accent))
      .child(div().text_size(11).font_semibold().text_color(t.accent).child(doriPickerOpen ? '발신 대상 선택' : '@ 에이전트 호출'))
      .child(badge(String(n), t, true))
      .child(div().flex_1())
      .child(div().text_size(10).text_color(t.dim).child('↑↓ · Tab/Enter · Esc')))
    .when(Boolean(doriPickerOpen), (e) => e.child(
      h_flex().id('dori-ag-row-default').h(30).px(8).mb(2).gap(6).items_center().rounded(6).cursor_pointer()
        .bg(!view.doriAgentReplyTarget ? t.selected : '#00000000')
        .hover((st) => st.bg(!view.doriAgentReplyTarget ? t.selected : t.hover))
        .on_click((_ev, cx) => { cx.stop_propagation(); selectDoriRecipient(view, null, cx); })
        .child(botAvatar(target?.avatarRel, 16, null, t))
        .child(div().flex_shrink(0).text_size(11.5).font_semibold().text_color(t.foreground).child(target?.name || 'Dori'))
        .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.muted).child('기본값 · 다이렉트 채널'))
        .child(badge('DEFAULT', t, !view.doriAgentReplyTarget))
    ))
    .when(n === 0, (e) => e.child(
      div().px(10).py(7).text_size(11).text_color(t.dim).child('연결된 에이전트가 없습니다. (~/.dori/agents.json)')
    ))
    .when(visible.length > 0, (e) => e.child(
      v_flex().gap(1).children(visible.map((item, k) => {
        const idx = top + k;
        const on = idx === sel;
        const col = item.isAll ? t.accent : (item.isGroup ? sem.working : (sem.info || t.accent));
        return h_flex().id(`dori-ag-row-${idx}`).h(30).px(8).gap(6).items_center().rounded(6).cursor_pointer()
          .bg(on ? t.selected : '#00000000')
          .hover((st) => st.bg(on ? t.selected : t.hover))
          .on_click((_e, cx) => {
            cx.stop_propagation();
            if (doriPickerOpen) selectDoriRecipient(view, item, cx);
            else insertDoriAgentMention(view, doriMentionDet, item, cx, { updateActiveDraft, setShared });
          })
          .child(svg(resolveAgentIconPath(item)).size(14).flex_shrink(0).text_color(col))
          .when(!item.isAll && !item.isGroup, (el) => el.child(dot(item.ready ? 'done' : 'idle', t)))
          .child(div().flex_shrink(0).text_size(11.5).font_semibold().text_color(on ? t.foreground : col).child(`@${item.handle}`))
          .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.muted).child(item.name || item.handle))
          .child(badge(item.webhookReady ? 'WEBHOOK' : transportLabel(item.transport), t, Boolean(item.isAll || item.webhookReady)));
      }))
    ));
};

export const renderDoriAgentReplyBanner = (ctx) => {
  const { view, t, turns = [] } = ctx;
  const sem = semanticTokens(t);
  const rt = view.doriAgentReplyTarget || null;
  const pending = resolveDoriPendingAgents(view.doriAgentPending, turns);
  if (!rt && !pending) return null;
  const accent = sem.info || t.accent;
  return v_flex().mx(18).mt(4).mb(2).gap(4)
    .when(Boolean(pending), (e) => e.child(
      h_flex().id('dori-agent-pending-bar').px(10).py(5).gap(6).items_center().rounded(8)
        .bg(alpha(t.accent, 0.1)).border(1).border_color(alpha(t.accent, 0.35))
        .child(uiSpinner(11, t.accent))
        .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.foreground)
          .child(`에이전트 응답 대기 중: ${pending.remaining.map((id) => `@${id}`).join(', ')}`))
        .when(pending.replied.length > 0, (x) => x.child(badge(`${pending.replied.length}/${pending.targets.length} 수신`, t, true)))
    ))
    .when(Boolean(rt), (e) => e.child(
      h_flex().id('dori-agent-reply-banner').px(10).py(6).gap(6).items_center().rounded(8)
        .bg(alpha(accent, 0.12)).border(1).border_color(alpha(accent, 0.45))
        .child(svg(resolveAgentIconPath(rt)).size(13).flex_shrink(0).text_color(accent))
        .child(div().flex_shrink(0).text_size(10.5).font_semibold().text_color(accent).child(`@${rt.handle || rt.id}`))
        .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.muted)
          .child(rt.preview ? `${rt.name} · ${rt.preview}` : `${rt.name}에게 직접 발신`))
        .when(Boolean(rt.threadId), (x) => x.child(badge('문맥 유지', t, true)))
        .when(Boolean(rt.threadId), (x) => x.child(
          h_flex().id('dori-agent-new-thread').h(22).px(7).rounded(5).cursor_pointer().flex_shrink(0).items_center()
            .bg(t.raised).border(1).border_color(t.border).text_size(9.5).text_color(t.muted)
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click((_ev, cx) => { cx.stop_propagation(); view.doriAgentReplyTarget = { ...rt, threadId: '', preview: '' }; cx.notify(); })
            .child('새 대화')
        ))
        .child(h_flex().id('dori-agent-reply-clear').size(22).rounded(5).cursor_pointer().flex_shrink(0).items_center().justify_center()
          .bg(t.raised).border(1).border_color(t.border)
          .hover((s) => s.bg(alpha(sem.blocked, 0.18)).border_color(sem.blocked))
          .on_click((_ev, cx) => { cx.stop_propagation(); selectDoriRecipient(view, null, cx); })
          .child(uiIcon('x', 10, t.muted)))
    ));
};

export const renderDoriComposerToBar = (ctx) => {
  const { view, t, target, doriRoom } = ctx;
  const sem = semanticTokens(t);
  const route = parseDoriAgentMentions(view.draft, doriRoom, view.doriAgentReplyTarget, target?.name || 'Dori');
  const isInvalid = route.mode === 'invalid';
  const isDirect = route.mode === 'direct-agent' || route.mode === 'mixed';
  const accent = isInvalid ? sem.blocked : (isDirect ? (sem.info || t.accent) : t.foreground);
  const firstAg = route.targets[0] || null;
  const destNote = isInvalid
    ? route.error
    : (route.mode === 'direct-agent'
      ? (route.threadId ? '직접 발신 · 문맥 유지' : '직접 발신 (룸 웹훅)')
      : (route.mode === 'mixed' ? '다이렉트 + 에이전트 동시 발신' : '다이렉트 채널 (기본값)'));

  return h_flex().w_full().min_w(0).h(26).overflow_hidden().px(12).gap(6).items_center()
    .border_b(1).border_color(isInvalid ? alpha(sem.blocked, 0.55) : alpha(t.border, 0.5))
    .bg(isInvalid ? alpha(sem.blocked, 0.08) : (isDirect ? alpha(accent, 0.07) : '#00000000'))
    .child(div().flex_shrink(0).text_size(10.5).font_semibold().text_color(isInvalid ? sem.blocked : t.muted).child('To'))
    .when(!isDirect && !isInvalid, (e) => e.child(botAvatar(target?.avatarRel, 16, null, t)))
    .when(Boolean(isDirect && firstAg), (e) => e.child(svg(resolveAgentIconPath(firstAg)).size(14).flex_shrink(0).text_color(accent)))
    .when(isInvalid, (e) => e.child(uiIcon('alert', 12, sem.blocked)))
    .child(div().min_w(0).max_w(190).text_size(11).font_semibold().text_color(accent).truncate().child(route.label))
    .when(isDirect, (e) => e.child(badge(route.mode === 'mixed' ? 'MIXED' : '직접', t, true)))
    .child(div().flex_1().min_w(0).text_size(10).text_color(isInvalid ? sem.blocked : t.muted).truncate().child(destNote))
    .child(h_flex().id('dori-recipient-picker-btn').h(20).px(7).gap(3).rounded(5).cursor_pointer().flex_shrink(0).items_center()
      .bg(view.doriRecipientPickerOpen ? t.selected : t.raised)
      .border(1).border_color(view.doriRecipientPickerOpen ? t.accent : t.border)
      .text_size(9.5).font_semibold().text_color(view.doriRecipientPickerOpen ? t.accent : t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_ev, cx) => { cx.stop_propagation(); toggleDoriAgentMenu(view, cx, true); })
      .child('수신자')
      .child(uiIcon('chevron-down', 9.5, view.doriRecipientPickerOpen ? t.accent : t.muted)))
    .when(!isInvalid && !isDirect, (e) => e
      .child(dot(target?.status, t))
      .child(div().flex_shrink(0).text_size(10).text_color(statusColor(target?.status, t)).child(target?.status || 'idle')));
};

export const renderDoriRoomAgentTurn = (turn, msgKey, idx, ctx, availW) => {
  const { view, t, targetMachine } = ctx;
  const sem = semanticTokens(t);
  const ra = turn.roomAgent || {};
  const accent = ra.hopGuarded ? sem.blocked : (sem.info || t.accent);
  const text = String(turn.text || '');
  const expanded = isMsgExpanded(view, msgKey);
  const disp = prepareMessageDisplay(text, expanded);
  const showFold = Boolean(text && (disp.truncated || (text.length > MEGA_MSG_CHARS && expanded)));
  const turnTime = shortTimeHHMM(turn.at);
  const imgStrip = renderImageStrip(view, turn.images, msgKey, t);
  const artStrip = renderArtStrip(view, text, `ra-${idx}`, targetMachine, t);
  const selCtx = { view, msgKey, machine: targetMachine, availW: Math.max(220, availW - 22) };
  const handle = String(ra.id || '').trim();
  const isBridge = Boolean(ra.isBridge);
  const replyPayload = handle && !isBridge ? {
    id: handle,
    handle,
    name: ra.name || handle,
    icon: ra.icon || handle,
    transport: ra.transport || 'mcp',
    roomId: ra.roomId || 'agent-hub',
    threadId: ra.threadId || turn.threadId || '',
    preview: text.replace(/\s+/g, ' ').trim().slice(0, 72),
  } : null;

  return h_flex().w_full().min_w(0).pl(8).gap(0).items_stretch()
    .child(div().w(2.5).flex_shrink(0).rounded(2).bg(alpha(accent, 0.78)).mr(10).my(2))
    .child(v_flex().flex_1().min_w(0).overflow_hidden().gap(4)
      .child(h_flex().w_full().min_w(0).gap(6).items_center().flex_wrap()
        .child(h_flex().size(24).rounded(7).flex_shrink(0).items_center().justify_center()
          .bg(alpha(accent, 0.16)).border(1).border_color(alpha(accent, 0.38))
          .child(svg(resolveAgentIconPath(ra)).size(13).text_color(accent)))
        .child(div().max_w(190).truncate().text_size(12.5).font_semibold().text_color(t.foreground).child(ra.name || handle || 'Agent'))
        .when(Boolean(replyPayload), (el) => el.child(
          h_flex().id(`dori-ra-hdl-${idx}`).h(18).px(5).rounded(4).flex_shrink(0).items_center().cursor_pointer()
            .bg(t.raised).border(1).border_color(alpha(t.border, 0.75))
            .text_size(9.5).font_semibold().text_color(accent)
            .hover((s) => s.bg(t.hover).border_color(accent))
            .on_click((_e, cx) => { cx.stop_propagation(); startDoriAgentReply(view, replyPayload, cx, ctx.target?.name || ''); })
            .child(`@${handle}`)
        ))
        .when(isBridge, (el) => el.child(badge('BRIDGE', t, false)))
        .when(Boolean(!isBridge && ra.viaBridge), (el) => el.child(badge('via bridge', t, false)))
        .child(badge(transportLabel(ra.transport), t, ra.transport === 'mcp'))
        .when(Number.isFinite(Number(ra.hop)) && Number(ra.hop) > 0, (el) => el.child(badge(`hop ${ra.hop}/${ra.maxHops || 4}`, t, Boolean(ra.hopGuarded))))
        .when(Boolean(turnTime), (el) => el.child(div().text_size(9.5).text_color(t.dim).child(turnTime)))
        .child(div().flex_1())
        .when(Boolean(replyPayload), (el) => el.child(
          h_flex().id(`dori-ra-reply-${idx}`).h(20).px(6).gap(3).rounded(4).cursor_pointer().flex_shrink(0).items_center()
            .bg(alpha(accent, 0.12)).border(1).border_color(alpha(accent, 0.38))
            .text_size(9.5).font_semibold().text_color(accent)
            .hover((s) => s.bg(alpha(accent, 0.22)))
            .on_click((_e, cx) => { cx.stop_propagation(); startDoriAgentReply(view, replyPayload, cx, ctx.target?.name || ''); })
            .child(uiIcon('corner-up-right', 9.5, accent))
            .child('@답장')
        ))
        .when(Boolean(text), (el) => el.child(copyBtn(msgKey, text, view, t))))
      .when(Boolean(text), (el) => el.child(
        v_flex().w_full().min_w(0).overflow_hidden().px(13).py(9).rounded(9)
          .bg(t.surface).border(1).border_color(alpha(accent, 0.35))
          .text_size(12.5).text_color(t.foreground)
          .on_mouse_down('right', onRightCopy(msgKey, text, view))
          .child(renderMarkdownBlocks(msgKey, disp.text, t, selCtx))
          .when(showFold, (f) => f.child(renderFoldToggle(view, msgKey, disp, expanded, t)))
      ))
      .when(Boolean(artStrip), (el) => el.child(artStrip))
      .when(Boolean(imgStrip), (el) => el.child(imgStrip)));
};
