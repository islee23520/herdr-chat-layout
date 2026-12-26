import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { hc, notify, shared } from 'herdr';
import { DORI_INFO_KEY } from '../lib/dori-state.js';
import { alpha, semanticTokens } from '../lib/format.js';
import { uploadAndSend, makeSentEntry } from '../lib/composer-actions.js';
import { badge, botAvatar, uiIcon } from './primitives.js';
import { renderMarkdownBlocks, renderSelectableText } from './table-view.js';

export const renderDoriSummonTurn = (turn, idx, { view, t, target, targetMachine, availW, userMaxW, userAvailW }) => {
  const sem = semanticTokens(t);
  const dori = shared(DORI_INFO_KEY);
  const doriName = String(turn.sender || dori?.name || 'Direct Bot');
  const msgKey = `dori-summon-${target?.address || 'x'}-${idx}`;
  if (turn.role === 'user') {
    return h_flex().w_full().min_w(0).gap(10).items_start().justify_end()
      .child(v_flex().max_w(userMaxW).min_w(0).gap(3).items_end()
        .child(h_flex().gap(6).items_center()
          .child(badge(`→ ${doriName}`, t, true))
          .child(div().text_size(10.5).font_medium().text_color(t.muted).child('You'))
          .when(Boolean(turn.at), (e) => e.child(div().text_size(9.5).text_color(t.dim).child(turn.at))))
        .child(v_flex().max_w_full().min_w(0).overflow_hidden().px(14).py(9).rounded(12)
          .bg(alpha(sem.done, 0.14)).border(1).border_color(alpha(sem.done, 0.45))
          .text_size(12.5).text_color(t.foreground)
          .child(renderSelectableText(msgKey, turn.text || '', t, { view, msgKey, machine: targetMachine, availW: userAvailW }))));
  }

  const forwardInsight = (_ev, cx) => {
    cx.stop_propagation();
    if (!target?.address || target.isDori || !turn.text) return;
    const body = `[${doriName} 의견 전달]\n${turn.text}`;
    const entry = makeSentEntry(view.nextMsgId++, target, body, []);
    view.sent.set(target.address, [...(view.sent.get(target.address) || []).slice(-9), entry]);
    cx.notify();
    cx.spawn(async (ncx) => {
      const res = await uploadAndSend(target, body, [], entry, { force: true, hcFn: hc, notifyFn: notify });
      if (res.ok) notify({ title: '세션에 전달됨', body: `${doriName} 응답을 현재 에이전트에게 전달했습니다.`, level: 'info' });
      ncx.notify();
    });
  };

  return h_flex().w_full().min_w(0).gap(10).items_start()
    .child(botAvatar(dori?.avatarRel || '', 28, null, t))
    .child(v_flex().flex_1().min_w(0).overflow_hidden().gap(4)
      .child(h_flex().w_full().min_w(0).gap(6).items_center().flex_wrap()
        .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child(doriName))
        .child(h_flex().h(18).px(6).rounded(5).items_center().bg(alpha(sem.done, 0.16)).border(1).border_color(alpha(sem.done, 0.4))
          .text_size(9.5).font_semibold().text_color(sem.done).child('Direct 합류'))
        .when(Boolean(turn.at), (e) => e.child(div().text_size(10).text_color(t.dim).child(turn.at))))
      .child(v_flex().w_full().min_w(0).overflow_hidden().px(12).py(9).gap(6).rounded(10)
        .bg(alpha(sem.done, 0.08)).border(1).border_color(alpha(sem.done, 0.4))
        .child(renderMarkdownBlocks(msgKey, turn.text || '', t, { view, msgKey, machine: targetMachine, availW }))
        .when(Boolean(target?.address && !target.isDori && turn.text), (e) => e.child(
          h_flex().w_full().justify_end()
            .child(h_flex().id(`dori-fwd-${idx}`).h(22).px(8).gap(4).rounded(6).cursor_pointer().items_center()
              .bg(alpha(sem.done, 0.16)).border(1).border_color(alpha(sem.done, 0.45))
              .text_size(10).font_semibold().text_color(sem.done)
              .hover((s) => s.bg(alpha(sem.done, 0.25)))
              .on_click(forwardInsight)
              .child(uiIcon('corner-up-right', 10, sem.done))
              .child('이 세션에 전달'))
        ))));
};
