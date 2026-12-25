import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { setShared } from 'herdr';
import { updateActiveDraft } from '../lib/draft-sync.js';
import { alpha, semanticTokens } from '../lib/format.js';
import { insertPersonaMention } from '../lib/room-actions.js';
import { personaAccentColor, personaAvatar, personaRolePill } from './persona-avatar.js';
import { badge, uiIcon } from './primitives.js';

const MAX_ROWS = 8;
const mapGet = (m, k) => (m && typeof m.get === 'function' ? m.get(k) : m?.[k]);

export const renderPersonaMentionMenu = (ctx) => {
  const { view, t, personaMentionItems = [], personaMentionDet } = ctx;
  const n = personaMentionItems.length;
  const sel = n > 0 ? Math.max(0, Math.min(view.personaMentionSel || 0, n - 1)) : 0;
  const maxTop = Math.max(0, n - MAX_ROWS);
  let top = Math.max(0, Math.min(view.personaMentionTop || 0, maxTop));
  if (sel < top) top = sel;
  else if (sel >= top + MAX_ROWS) top = sel - MAX_ROWS + 1;
  view.personaMentionTop = top;
  const visible = personaMentionItems.slice(top, top + MAX_ROWS);

  return v_flex().id('persona-mention-menu').mx(18).mb(4).p(4).rounded(8)
    .bg(t.popover).border(1).border_color(t.border).shadow_md()
    .child(h_flex().px(8).pt(2).pb(5).mb(2).gap(6).items_center().border_b(1).border_color(alpha(t.border, 0.5))
      .child(div().text_size(11).font_semibold().text_color(t.accent).child('@ 페르소나 멘션'))
      .child(badge(n > MAX_ROWS ? `${top + 1}–${top + visible.length}/${n}` : String(n), t, true))
      .child(div().flex_1())
      .child(div().text_size(10).text_color(t.dim).child('↑↓ · Tab/Enter · Esc')))
    .when(n === 0, (e) => e.child(
      div().px(10).py(7).text_size(11).text_color(t.dim).child('일치하는 페르소나가 없습니다.')
    ))
    .when(visible.length > 0, (e) => e.child(
      v_flex().gap(1).children(visible.map((item, k) => {
        const idx = top + k;
        const on = idx === sel;
        const col = personaAccentColor(item.colorIdx, t);
        return h_flex().id(`persona-mention-row-${idx}`).h(30).px(8).gap(6).items_center().rounded(6).cursor_pointer()
          .bg(on ? t.selected : '#00000000')
          .hover((st) => st.bg(on ? t.selected : t.hover))
          .on_click((_e, cx) => {
            cx.stop_propagation();
            insertPersonaMention(view, personaMentionDet, item, cx, { updateActiveDraft, setShared });
          })
          .child(personaAvatar(item, item.status, t, { size: 22, showPresence: !item.isAll, bgCutout: t.popover }))
          .child(div().flex_shrink(0).text_size(11.5).font_semibold().text_color(item.isAll ? t.accent : col).child(item.displayName || item.handle))
          .when(Boolean(item.role) && !(item.duty && item.duty.length > item.role.replace(/…$/, '').length && item.duty.startsWith(item.role.replace(/…$/, '').trim())), (el) => el.child(personaRolePill(item.role, col, t)))
          .child(badge(`@${item.handle}`, t, Boolean(item.isAll)))
          .when(Boolean(item.duty && item.duty !== item.role), (el) => el.child(div().flex_1().min_w(0).truncate().text_size(10).text_color(t.muted).child(item.duty)))
          .when(!item.duty || item.duty === item.role, (el) => el.child(div().flex_1()))
          .when(!item.isAll && Boolean(item.shortAddr), (el) => el.child(badge(item.shortAddr, t, false)));
      }))
    ));
};

export const renderRoomComposerBar = (ctx) => {
  const { view, t, target, personaMap = null } = ctx;
  if (!target?.isRoom) return null;
  const sem = semanticTokens(t);
  const rt = view.roomReplyTarget;
  const needHint = Boolean(view.roomNeedRecipientHint);
  if (!rt?.address && !needHint) return null;
  const rtPersona = rt?.address ? mapGet(personaMap, rt.address) : null;
  const rtHandle = rt?.handle || rtPersona?.handle || 'agent';
  const rtName = rt?.displayName || rtPersona?.displayName || rtHandle;
  const rtColor = personaAccentColor(rt?.colorIdx ?? rtPersona?.colorIdx ?? 0, t);

  return v_flex().w_full().min_w(0).gap(4).mb(4)
    .when(Boolean(rt?.address), (e) => e.child(
      h_flex().id('room-reply-banner').mx(18).px(10).py(5).gap(6).items_center().rounded(8)
        .bg(alpha(rtColor, 0.12)).border(1).border_color(alpha(rtColor, 0.5))
        .child(uiIcon('corner-up-right', 11, rtColor))
        .child(div().flex_shrink(0).text_size(10.5).font_semibold().text_color(rtColor).child(`@${rtHandle} (${rtName})에게 답장`))
        .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.muted).child(rt.preview || rt.text || ''))
        .child(h_flex().id('room-reply-clear').size(20).rounded(5).cursor_pointer().flex_shrink(0).items_center().justify_center()
          .hover((st) => st.bg(alpha(sem.blocked, 0.18)))
          .on_click((_e, cx) => { cx.stop_propagation(); view.roomReplyTarget = null; cx.notify(); })
          .child(uiIcon('x', 10.5, t.muted)))
    ))
    .when(needHint, (e) => e.child(
      h_flex().id('room-recipient-hint').mx(18).px(10).py(4).gap(6).items_center().rounded(7)
        .bg(alpha(sem.blocked, 0.08)).border(1).border_color(sem.blocked)
        .child(div().flex_1().min_w(0).truncate().text_size(10.5).font_medium().text_color(sem.blocked).child('상단에서 에이전트 탭을 선택하거나 @이름 / @all을 입력하세요.'))
        .child(h_flex().id('room-hint-clear').size(18).rounded(4).cursor_pointer().flex_shrink(0).items_center().justify_center()
          .hover((st) => st.bg(alpha(sem.blocked, 0.18)))
          .on_click((_e, cx) => { cx.stop_propagation(); view.roomNeedRecipientHint = false; cx.notify(); })
          .child(uiIcon('x', 10, t.muted)))
    ));
};
