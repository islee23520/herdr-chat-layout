import { div, image, svg } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { alpha, semanticTokens, statusColor } from '../lib/format.js';
import { resolveTeammateForSession, resolveTeammateStudioBg } from '../lib/teammate-avatars.js';
import { uiIcon } from './primitives.js';

const TOOL_FALLBACK = {
  agy: { icon: 'sparkles', dark: '#60a5fa', light: '#2563eb' },
  codex: { icon: 'code', dark: '#34d399', light: '#059669' },
  claude: { icon: 'bot', dark: '#fbbf24', light: '#b45309' },
  omo: { icon: 'cpu', dark: '#c084fc', light: '#7c3aed' },
  shell: { icon: 'terminal', dark: null, light: null },
};

export const personaAccentColor = (colorIdx, t) => {
  const lanes = semanticTokens(t).laneColors;
  return lanes[Math.abs(Math.trunc(Number(colorIdx) || 0)) % lanes.length];
};

const renderToolEmblem = (persona, size, t, bgCutout) => {
  if (size < 24) return null;
  const prog = persona?.program;
  const prov = String(persona?.provider || '').toLowerCase();
  const fb = TOOL_FALLBACK[prov] || null;
  if (!prog?.icon && !fb) return null;
  const sem = semanticTokens(t);
  const bSize = size >= 34 ? 13 : 11;
  const icSz = Math.max(7, bSize - 3);
  const inner = prog?.icon
    ? (prog.tint ? svg(prog.icon).size(icSz).text_color(prog.color || t.foreground) : image(prog.icon).size(icSz))
    : uiIcon(fb.icon, icSz, (sem.dark ? fb.dark : fb.light) || t.muted);
  return div().absolute().left(0).bottom(0).size(bSize).rounded(3).flex().items_center().justify_center()
    .bg(prog?.tile || t.chrome).border(1).border_color(bgCutout || t.background)
    .child(inner);
};

export const personaAvatar = (
  persona,
  status,
  t,
  { size = 32, showPresence = true, showTool = true, onClick = null, id = null, bgCutout = null } = {}
) => {
  const sem = semanticTokens(t);
  const teammate = resolveTeammateForSession(persona);
  const accent = personaAccentColor(persona?.colorIdx, t);
  const iconName = !persona?.teammateId && persona?.avatarIcon && persona.avatarIcon !== 'monogram' ? persona.avatarIcon : '';
  const usePortrait = !iconName && Boolean(teammate?.avatarPath);
  const studioBg = usePortrait ? resolveTeammateStudioBg(teammate, persona?.colorIdx, Boolean(persona?.isCustomColor)) : null;
  const radius = usePortrait ? 99 : (size >= 28 ? 8 : 5);
  const dotSize = size >= 34 ? 8 : (size >= 24 ? 7 : 6);
  const isActive = status === 'working' || status === 'blocked';
  const toolEl = showTool ? renderToolEmblem(persona, size, t, bgCutout) : null;
  const hasDot = Boolean(showPresence && status);
  const hasBottomBadges = Boolean(toolEl || hasDot);
  const outerPad = hasBottomBadges && size >= 24 ? 4 : 0;

  let card = div().size(size).rounded(radius).overflow_hidden().flex().items_center().justify_center()
    .bg(usePortrait ? studioBg : alpha(accent, sem.dark ? 0.22 : 0.16))
    .border(1).border_color(alpha(accent, usePortrait ? 0.72 : 0.55));
  if (!usePortrait && hasBottomBadges && size >= 24) card = card.pb(size >= 32 ? 6 : 5);

  const inner = usePortrait
    ? image(teammate.avatarPath).size(size).rounded(99)
    : (iconName
      ? uiIcon(iconName, Math.max(10, Math.round(size * 0.44)), accent)
      : div().text_size(Math.max(8, Math.round(size * (hasBottomBadges && size >= 24 ? 0.32 : 0.38)))).font_bold().text_color(accent)
          .child(persona?.monogram || '?'));
  card = card.child(inner);

  if (onClick) card = card.hover((st) => st.border_color(accent));
  let wrap = div().relative().size(size + outerPad).flex_shrink(0).flex().items_start().justify_center().child(card);
  if (id) wrap = wrap.id(id);
  if (onClick) wrap = wrap.cursor_pointer().on_click(onClick);
  if (toolEl) wrap = wrap.child(toolEl);

  if (hasDot && size >= 24) {
    let dotEl = div().absolute().right(0).bottom(0).size(dotSize).rounded(99)
      .bg(statusColor(status, t)).border(1).border_color(bgCutout || t.background);
    if (isActive) dotEl = dotEl.loop('opacity', { from: 0.4, to: 1, period: 1000 });
    wrap = wrap.child(dotEl);
  }
  return wrap;
};

export const personaRolePill = (role, color, t) => {
  if (!role) return null;
  const tone = color || semanticTokens(t).info;
  return h_flex().h(18).px(5).rounded(4).flex_shrink(0).items_center().justify_center()
    .bg(alpha(tone, 0.16)).border(1).border_color(alpha(tone, 0.35))
    .text_size(9.5).font_semibold().text_color(tone)
    .child(role);
};

export const renderEmbedFrame = ({
  id = null,
  accentColor,
  badgeLabel = '',
  title = '',
  metaBadges = [],
  bodyEl = null,
  workEl = null,
  artEl = null,
  imgEl = null,
  footerEl = null,
  onRightClick = null,
  t,
}) => {
  const accent = accentColor || semanticTokens(t).info;
  const extras = Array.isArray(metaBadges) ? metaBadges.filter(Boolean) : [];
  const hasHdr = Boolean(badgeLabel || title || extras.length > 0);

  let col = v_flex().flex_1().min_w(0).overflow_hidden().px(11).py(8).gap(5);
  if (hasHdr) {
    col = col.child(
      h_flex().w_full().min_w(0).gap(6).items_center().flex_wrap()
        .when(Boolean(badgeLabel), (e) => e.child(
          h_flex().h(18).px(5).rounded(4).flex_shrink(0).items_center().justify_center()
            .bg(alpha(accent, 0.18)).text_size(9.5).font_semibold().text_color(accent)
            .child(badgeLabel)
        ))
        .when(Boolean(title), (e) => e.child(
          div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(t.foreground).child(title)
        ))
        .children(extras)
    );
  }
  if (workEl) col = col.child(workEl);
  if (bodyEl) col = col.child(bodyEl);
  if (artEl) col = col.child(artEl);
  if (imgEl) col = col.child(imgEl);
  if (footerEl) {
    col = col.child(
      h_flex().w_full().min_w(0).pt(5).mt(1).gap(6).items_center().flex_wrap()
        .border_t(1).border_color(alpha(t.border, 0.5))
        .child(footerEl)
    );
  }

  let frame = h_flex().w_full().min_w(0).overflow_hidden().items_stretch()
    .rounded(7).bg(t.surface).border(1).border_color(t.border);
  if (id) frame = frame.id(id);
  if (onRightClick) frame = frame.on_mouse_down('right', onRightClick);
  return frame.child(div().w(3).flex_shrink(0).bg(accent)).child(col);
};
