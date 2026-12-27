import * as fs from 'fs/promises';
import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { appHome, hc, notify, setShared, shared } from 'herdr';
import { DORI_INFO_KEY, GILD_DEFAULT_AVATAR_REL } from '../lib/dori-state.js';
import { USER_AVATAR_KEY, resolveUserAvatarRel } from '../lib/user-avatar.js';
import { recordGonowAgentDelegation } from '../lib/dori-summon.js';
import { alpha, semanticTokens } from '../lib/format.js';
import { PERSONAS_KEY, resolveSessionPersona } from '../lib/personas.js';
import { uploadAndSend, makeSentEntry } from '../lib/composer-actions.js';
import { personaAvatar } from './persona-avatar.js';
import { botAvatar, uiIcon, userAvatar } from './primitives.js';
import { renderMarkdownBlocks, renderSelectableText } from './table-view.js';

export const renderDoriSummonTurn = (turn, idx, { view, t, target, targetMachine, availW, userMaxW, userAvailW }) => {
  const sem = semanticTokens(t);
  const dori = shared(DORI_INFO_KEY);
  const doriName = String(dori?.label || dori?.name || turn.senderLabel || turn.sender || 'Direct Bot');
  const kind = turn.kind || (turn.role === 'user' ? 'user-call' : 'gonow-reply');
  const msgKey = `dori-summon-${target?.address || 'x'}-${turn.id || idx}`;
  const timeLabel = turn.displayAt || turn.at || '';

  if (kind === 'user-call') {
    return h_flex().w_full().min_w(0).max_w(840).gap(10).items_start()
      .child(userAvatar(resolveUserAvatarRel(shared(USER_AVATAR_KEY)), 28, t))
      .child(v_flex().flex_1().min_w(0).overflow_hidden().gap(4)
        .child(h_flex().w_full().min_w(0).gap(6).items_center().flex_wrap()
          .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child('You'))
          .child(div().text_size(11).text_color(t.muted).child(`→ ${turn.recipientLabel || doriName} 호출`))
          .when(Boolean(timeLabel), (e) => e.child(div().text_size(10.5).text_color(t.dim).child(timeLabel))))
        .child(v_flex().w_full().min_w(0).overflow_hidden().text_size(13).text_color(t.foreground)
          .child(renderSelectableText(msgKey, turn.text || '', t, { view, msgKey, machine: targetMachine, availW: Math.max(220, availW || userAvailW || 560) }))));
  }

  const isDelegation = kind === 'gonow-to-agent';
  const isAgentResult = kind === 'agent-to-gonow';
  const agentPersona = isAgentResult && target ? resolveSessionPersona(target, shared(PERSONAS_KEY)) : null;
  const senderLabel = isAgentResult
    ? (turn.senderLabel || target?.spaceName || '담당 에이전트')
    : (turn.senderLabel || doriName);
  const routeNote = isAgentResult
    ? `→ ${turn.recipientLabel || doriName} 결과 보고`
    : (isDelegation ? `→ ${turn.recipientLabel || target?.spaceName || '담당 에이전트'} 작업 요청` : '');
  const roleWord = isAgentResult ? '결과' : (isDelegation ? '작업 요청' : (turn.provisional ? '호출 전달됨' : '답변'));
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

  return h_flex().w_full().min_w(0).max_w(840).gap(10).items_start()
    .child(isAgentResult && agentPersona
      ? personaAvatar(agentPersona, null, t, { size: 28, showPresence: false, showTool: false })
      : botAvatar(dori?.customAvatarRel || GILD_DEFAULT_AVATAR_REL, 28, null, t))
    .child(v_flex().flex_1().min_w(0).overflow_hidden().gap(4)
      .child(h_flex().w_full().min_w(0).gap(6).items_center().flex_wrap()
        .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child(senderLabel))
        .child(div().text_size(11).text_color(t.muted).child(roleWord))
        .when(Boolean(timeLabel), (e) => e.child(div().text_size(10.5).text_color(t.dim).child(timeLabel))))
      .when(Boolean(routeNote), (e) => e.child(div().w_full().min_w(0).truncate().text_size(10.5).text_color(t.dim).child(routeNote)))
      .when(Boolean(turn.promptPreview && !isDelegation), (e) => e.child(
        h_flex().w_full().min_w(0).gap(5).items_center()
          .child(div().text_size(10).text_color(t.dim).child('↩'))
          .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.muted).child(turn.promptPreview))
      ))
      .child(h_flex().w_full().min_w(0).overflow_hidden().gap(10).items_stretch()
        .child(div().w(2).rounded(2).flex_shrink(0).bg(alpha(tone, 0.7)))
        .child(v_flex().flex_1().min_w(0).overflow_hidden().py(2).gap(6)
          .child(renderMarkdownBlocks(msgKey, turn.text || '', t, { view, msgKey, machine: targetMachine, availW: Math.max(220, (availW || 560) - 20) }))
          .when(Boolean(kind === 'gonow-reply' && target?.address && !target.isDori && turn.text), (e) => e.child(
            h_flex().w_full().justify_start()
              .child(h_flex().id(`dori-fwd-${idx}`).h(24).px(8).gap(4).rounded(5).cursor_pointer().items_center()
                .bg(alpha(t.foreground, 0.07)).text_size(10).font_medium().text_color(t.foreground)
                .hover((s) => s.bg(alpha(t.foreground, 0.13)))
                .on_click(forwardTask)
                .child(uiIcon('corner-up-right', 10, t.muted))
                .child('담당 에이전트에 작업 요청'))
          )))));
};
