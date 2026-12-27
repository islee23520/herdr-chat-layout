import * as fs from 'fs/promises';
import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { appHome, hc, notify, setShared, shared } from 'herdr';
import { DORI_INFO_KEY, GILD_DEFAULT_AVATAR_REL } from '../lib/dori-state.js';
import { recordGonowAgentDelegation } from '../lib/dori-summon.js';
import { alpha, semanticTokens } from '../lib/format.js';
import { PERSONAS_KEY, resolveSessionPersona } from '../lib/personas.js';
import { uploadAndSend, makeSentEntry } from '../lib/composer-actions.js';
import { personaAvatar } from './persona-avatar.js';
import { badge, botAvatar, uiIcon } from './primitives.js';
import { renderMarkdownBlocks, renderSelectableText } from './table-view.js';

export const renderDoriSummonTurn = (turn, idx, { view, t, target, targetMachine, availW, userMaxW, userAvailW }) => {
  const sem = semanticTokens(t);
  const dori = shared(DORI_INFO_KEY);
  const doriName = String(dori?.label || dori?.name || turn.senderLabel || turn.sender || 'Direct Bot');
  const kind = turn.kind || (turn.role === 'user' ? 'user-call' : 'gonow-reply');
  const msgKey = `dori-summon-${target?.address || 'x'}-${turn.id || idx}`;
  const timeLabel = turn.displayAt || turn.at || '';

  if (kind === 'user-call') {
    return h_flex().w_full().min_w(0).gap(10).items_start().justify_end()
      .child(v_flex().max_w(userMaxW).min_w(0).gap(3).items_end()
        .child(h_flex().gap(6).items_center()
          .child(badge(`→ ${turn.recipientLabel || doriName} 호출`, t, true))
          .child(div().text_size(10.5).font_medium().text_color(t.muted).child('You'))
          .when(Boolean(timeLabel), (e) => e.child(div().text_size(9.5).text_color(t.dim).child(timeLabel))))
        .child(v_flex().max_w_full().min_w(0).overflow_hidden().px(14).py(9).rounded(12)
          .bg(alpha(sem.done, 0.14)).border(1).border_color(alpha(sem.done, 0.45))
          .text_size(12.5).text_color(t.foreground)
          .child(renderSelectableText(msgKey, turn.text || '', t, { view, msgKey, machine: targetMachine, availW: userAvailW }))));
  }

  const isDelegation = kind === 'gonow-to-agent';
  const isAgentResult = kind === 'agent-to-gonow';
  const agentPersona = isAgentResult && target ? resolveSessionPersona(target, shared(PERSONAS_KEY)) : null;
  const senderLabel = isAgentResult
    ? `${turn.senderLabel || target?.spaceName || '담당 에이전트'} → ${turn.recipientLabel || doriName}`
    : (isDelegation
      ? `${turn.senderLabel || doriName} → ${turn.recipientLabel || target?.spaceName || '담당 에이전트'}`
      : (turn.senderLabel || doriName));
  const pillText = isAgentResult ? '결과' : (isDelegation ? '작업 요청' : (turn.provisional ? '호출 전달됨' : '답변'));
  const tone = isAgentResult ? t.accent : (isDelegation ? sem.working : sem.done);

  const forwardTask = (_ev, cx) => {
    cx.stop_propagation();
    if (!target?.address || target.isDori || !turn.text) return;
    recordGonowAgentDelegation(view, {
      target,
      doriInfo: dori,
      invocationId: turn.invocationId || `inv_${Date.now().toString(36)}`,
      promptPreview: turn.promptPreview || '',
      text: turn.text,
    }, { shared, setShared, appHome, fs });
    const body = `[${doriName} → 작업 요청]\n${turn.text}`;
    const entry = makeSentEntry(view.nextMsgId++, target, body, []);
    cx.notify();
    cx.spawn(async (ncx) => {
      const res = await uploadAndSend(target, body, [], entry, { force: true, hcFn: hc, notifyFn: notify });
      if (res.ok) notify({ title: '작업 요청 전달됨', body: `${doriName}의 요청을 담당 에이전트에 전달했습니다.`, level: 'info' });
      ncx.notify();
    });
  };

  return h_flex().w_full().min_w(0).gap(10).items_start()
    .child(isAgentResult && agentPersona
      ? personaAvatar(agentPersona, null, t, { size: 28, showPresence: false, showTool: false })
      : botAvatar(dori?.customAvatarRel || GILD_DEFAULT_AVATAR_REL, 28, null, t))
    .child(v_flex().flex_1().min_w(0).overflow_hidden().gap(4)
      .child(h_flex().w_full().min_w(0).gap(6).items_center().flex_wrap()
        .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child(senderLabel))
        .child(h_flex().h(18).px(6).rounded(5).items_center().bg(alpha(tone, 0.16)).border(1).border_color(alpha(tone, 0.42))
          .text_size(9.5).font_semibold().text_color(tone).child(pillText))
        .when(Boolean(timeLabel), (e) => e.child(div().text_size(10).text_color(t.dim).child(timeLabel))))
      .when(Boolean(turn.promptPreview && !isDelegation), (e) => e.child(
        h_flex().w_full().min_w(0).px(8).py(3).gap(5).rounded(6).items_center()
          .bg(t.surface).border(1).border_color(alpha(t.border, 0.7))
          .child(div().text_size(10).text_color(t.dim).child('↩'))
          .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.muted).child(turn.promptPreview))
      ))
      .child(v_flex().w_full().min_w(0).overflow_hidden().px(12).py(9).gap(6).rounded(10)
        .bg(alpha(tone, 0.08)).border(1).border_color(alpha(tone, 0.4))
        .child(renderMarkdownBlocks(msgKey, turn.text || '', t, { view, msgKey, machine: targetMachine, availW }))
        .when(Boolean(kind === 'gonow-reply' && target?.address && !target.isDori && turn.text), (e) => e.child(
          h_flex().w_full().justify_end()
            .child(h_flex().id(`dori-fwd-${idx}`).h(22).px(8).gap(4).rounded(6).cursor_pointer().items_center()
              .bg(alpha(sem.working, 0.14)).border(1).border_color(alpha(sem.working, 0.42))
              .text_size(10).font_semibold().text_color(sem.working)
              .hover((s) => s.bg(alpha(sem.working, 0.24)))
              .on_click(forwardTask)
              .child(uiIcon('corner-up-right', 10, sem.working))
              .child('담당 에이전트에 작업 요청'))
        ))));
};
