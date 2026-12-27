import { div, image, svg } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { setShared } from 'herdr';
import { COMPOSER_INSERT_KEY } from '../lib/channels.js';
import { GILD_DEFAULT_AVATAR_REL } from '../lib/dori-state.js';
import { USER_DEFAULT_AVATAR_REL, isCustomUserAvatarRel, isPresetUserAvatarRel } from '../lib/user-avatar.js';
import { alpha, semanticTokens, statusColor } from '../lib/format.js';

export const statusDot = (color, size = 6) =>
  div().size(size).rounded(99).flex_shrink(0).bg(color);

export const withChild = (el, child) => (child ? el.child(child) : el);

export const dot = (status, t, size = 6) => {
  const el = statusDot(statusColor(status, t), size);
  return (status === 'working' || status === 'blocked')
    ? el.loop('opacity', { from: 0.35, to: 1, period: 1000 })
    : el;
};

export const statusPill = (status, t, label) => {
  const color = statusColor(status, t);
  return h_flex().px(6).py(2).gap(5).items_center().flex_shrink(0).rounded(5)
    .bg(alpha(color, 0.1))
    .child(dot(status, t, 6))
    .child(div().text_size(10).font_semibold().text_color(color).child(label));
};

export const miniStatusTag = (status, t) => {
  const sem = semanticTokens(t);
  if (status === 'working') {
    return h_flex().h(18).px(3).gap(4).flex_shrink(0).items_center().justify_center()
      .text_size(9.5).font_medium().text_color(sem.working).child(dot('working', t, 6)).child('응답 중');
  }
  if (status === 'blocked') {
    return h_flex().h(18).px(3).gap(4).flex_shrink(0).items_center().justify_center()
      .text_size(9.5).font_semibold().text_color(sem.blocked).child(dot('blocked', t, 6)).child('대기');
  }
  return null;
};

export const badge = (text, t, accent = false) =>
  h_flex().h(17).px(5).rounded(4).flex_shrink(0).items_center().justify_center()
    .text_size(9.5).font_medium()
    .bg(accent ? alpha(t.accent, 0.1) : alpha(t.foreground, 0.05))
    .text_color(accent ? t.accent : t.muted)
    .child(text);

export const icon = (p, t, size = 30) =>
  div().size(size).flex_shrink(0).rounded(7).bg(p?.tile || t.raised).flex().items_center().justify_center()
    .when(Boolean(p?.icon), (e) => e.child(
      p.tint
        ? svg(p.icon).size(size - 12).text_color(p.color || t.foreground)
        : image(p.icon).size(size - 12)
    ));

export const uiIcon = (name, size = 13, color = null) => {
  const el = svg(`mods/chat-layout/icons/${name}.svg`).size(size).flex_shrink(0);
  return color ? el.text_color(color) : el;
};

export const uiSpinner = (size = 12, color = null) => {
  const el = svg('mods/chat-layout/icons/spinner.svg').size(size).flex_shrink(0).spin(900);
  return color ? el.text_color(color) : el;
};

export const botAvatar = (avatarRel, size, fallbackChar, t) => {
  const r = size >= 24 ? 6 : 4;
  const raw = String(avatarRel || '').trim();
  const src = raw && !raw.startsWith('data/chat-layout/dori-avatar') ? raw : GILD_DEFAULT_AVATAR_REL;
  return image(src).size(size).rounded(r).flex_shrink(0);
};

export const userAvatar = (avatarRel, size = 30, t = null, { onClick = null, id = null } = {}) => {
  const raw = String(avatarRel || '').trim();
  const src = (isCustomUserAvatarRel(raw) || isPresetUserAvatarRel(raw)) ? raw : USER_DEFAULT_AVATAR_REL;
  const outer = size >= 24 ? size + 4 : size;
  let card = div().size(size).rounded(99).overflow_hidden().flex_shrink(0).flex().items_center().justify_center()
    .bg('#ECEBE6').border(1).border_color(t ? alpha(t.border, 0.8) : '#2a2e38')
    .child(image(src).size(size).rounded(99));
  let wrap = div().size(outer).flex_shrink(0).flex().items_start().justify_center().child(card);
  if (id) wrap = wrap.id(id);
  if (onClick) wrap = wrap.cursor_pointer().tooltip('내 프로필 사진 변경 (프리셋 · 업로드 · 전 머신 동기화)').on_click(onClick);
  return wrap;
};

export const reloadBtn = (id, loading, t, onClick, tip = '새로고침') =>
  h_flex().id(id).tooltip(tip).h(26).px(7).rounded(6).cursor_pointer().flex_shrink(0).items_center().justify_center()
    .hover((s) => s.bg(alpha(t.foreground, 0.08)))
    .on_click(onClick)
    .child(loading ? uiSpinner(11, t.accent) : uiIcon('rotate', 11.5, t.muted));

export const headerDivider = (t) =>
  div().w(1).h(14).mx(2).flex_shrink(0).bg(alpha(t.border, 0.75));

export const viewModeToggle = (idPrefix, modeOrIsTerminal, onSetMode, t) => {
  const cur = typeof modeOrIsTerminal === 'string' ? modeOrIsTerminal : (modeOrIsTerminal ? 'terminal' : 'chat');
  const thumbBg = t.raised && t.raised !== t.surface ? t.raised : alpha(t.foreground, 0.09);
  const seg = (id, label, iconName, mode, tip) => {
    const active = cur === mode || (mode === 'chat' && cur === 'split');
    return h_flex().id(`${idPrefix}-${id}`).tooltip(tip).flex_1().h_full().gap(3).items_center().justify_center().rounded(5).cursor_pointer()
      .bg(active ? thumbBg : '#00000000')
      .text_size(10.5).font_medium()
      .text_color(active ? t.foreground : t.muted)
      .when(!active, (e) => e.hover((st) => st.bg(alpha(t.foreground, 0.05)).text_color(t.foreground)))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        onSetMode(mode, cx);
      })
      .child(uiIcon(iconName, 11, active ? t.foreground : t.muted))
      .child(label);
  };

  return h_flex().id(`${idPrefix}-mode-seg`).w(118).h(26).flex_shrink(0).p(2).gap(2).items_center()
    .rounded(7).bg(t.surface).border(1).border_color(alpha(t.border, 0.75))
    .child(seg('chat', 'Chat', 'message', 'chat', '채팅 모드로 보기'))
    .child(seg('term', 'Term', 'terminal', 'terminal', '터미널 모드로 보기'));
};

export const chipBtn = (id, label, active, t, onClick) =>
  h_flex().id(id).h(25).px(8).gap(4).rounded(6).cursor_pointer().flex_shrink(0).items_center().justify_center()
    .bg(active ? alpha(t.foreground, 0.1) : alpha(t.foreground, 0.04))
    .text_size(10).font_semibold().text_color(active ? t.foreground : t.muted)
    .hover((s) => s.bg(alpha(t.foreground, 0.1)).text_color(t.foreground))
    .on_click(onClick).child(label);

export const miniBtn = (id, label, accent, t, onClick, tip = '') =>
  h_flex().id(id).when(Boolean(tip), (e) => e.tooltip(tip)).h(25).px(7).gap(4).rounded(6).cursor_pointer().flex_shrink(0).items_center().justify_center()
    .bg(accent ? alpha(t.accent, 0.12) : alpha(t.foreground, 0.05))
    .text_size(10).font_medium().text_color(accent ? t.accent : t.muted)
    .hover((s) => s.bg(alpha(t.foreground, 0.1)).text_color(accent ? t.accent : t.foreground))
    .on_click(onClick).child(label);

export const modalHeader = (t, { id = 'modal-hdr', iconName = null, title = '', subtitle = '', actions = [], closeId = 'modal-close', onClose = null } = {}) =>
  h_flex().id(id).h(44).px(14).gap(8).items_center().bg(t.chrome).border_b(1).border_color(t.border).flex_shrink(0)
    .when(Boolean(iconName), (e) => e.child(uiIcon(iconName, 14, t.accent)))
    .child(
      v_flex().flex_1().min_w(0).gap(1)
        .child(div().text_size(13).font_semibold().text_color(t.foreground).truncate().child(title))
        .when(Boolean(subtitle), (e) => e.child(div().text_size(10).text_color(t.dim).truncate().child(subtitle)))
    )
    .children(actions.filter(Boolean))
    .when(Boolean(onClose), (e) => e.child(
      h_flex().id(closeId).size(26).rounded(6).items_center().justify_center().cursor_pointer().flex_shrink(0)
        .hover((s) => s.bg(alpha(t.foreground, 0.08)))
        .on_click(onClose).child(uiIcon('x', 12, t.muted))
    ));

export const phaseDot = (phase) =>
  (phase === 'working' ? 'working' : (phase === 'waiting' || phase === 'delegated' ? 'done' : (phase === 'stopped' ? 'blocked' : 'idle')));

export const quoteToChat = (insp, text) => {
  setShared(COMPOSER_INSERT_KEY, { seq: Date.now() + Math.random(), addr: insp?.address || '', text });
};
