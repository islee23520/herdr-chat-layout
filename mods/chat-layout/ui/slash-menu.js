import { div } from 'gpui-kit';
import { Input, h_flex, v_flex } from 'gpui-base';
import { closeOverlay, hc, notify, props } from 'herdr';
import { sendWithForceRetry } from '../lib/answer-dispatch.js';
import { isGuiConfigCommand, openConfigPanel } from './config-panel.js';
import { alpha } from '../lib/format.js';
import { filterSlashCommands } from '../lib/slash.js';
import { badge, modalHeader, reloadBtn, uiIcon, uiSpinner } from './primitives.js';

const MAX_ROWS = 8;

const sourceTag = (src) => {
  if (src === 'builtin') return '';
  if (src === 'project') return 'proj';
  if (src === 'prompt') return 'prompt';
  if (src === 'command') return 'cmd';
  return 'skill';
};

export const renderSlashMenu = (ctx) => {
  const { view, t, target, slashItems, slashOpen, slashLoading, slashTrigger = '/' } = ctx;
  const pfx = slashTrigger === '$' ? '$' : '/';
  if (!slashOpen) return null;
  if (slashLoading && slashItems.length === 0) {
    return h_flex().mx(18).mb(4).px(12).py(8).gap(6).items_center().rounded(8)
      .bg(t.popover).border(1).border_color(t.border).shadow_md()
      .child(uiSpinner(11, t.accent))
      .child(div().text_size(11.5).text_color(t.muted).child(pfx === '$' ? '스킬 목록 불러오는 중…' : '슬래시 커맨드 불러오는 중…'));
  }
  const n = slashItems.length;
  const sel = n > 0 ? Math.max(0, Math.min(view.slashSel, n - 1)) : 0;
  const maxTop = Math.max(0, n - MAX_ROWS);
  const top = Math.max(0, Math.min(view.slashTop, maxTop));
  const visible = slashItems.slice(top, top + MAX_ROWS);

  return v_flex().id('slash-menu-card').mx(18).mb(4).p(4).rounded(8)
    .bg(t.popover).border(1).border_color(t.border).shadow_md()
    .child(
      n === 0
        ? div().px(10).py(7).text_size(11.5).text_color(t.dim).child(pfx === '$' ? '일치하는 스킬이 없습니다.' : '일치하는 슬래시 커맨드가 없습니다.')
        : v_flex().gap(1).children(visible.map((cmd, k) => {
            const idx = top + k;
            const active = idx === sel;
            const tag = sourceTag(cmd.source);
            return h_flex().id(`slash-row-${idx}`).h(28).px(8).gap(8).items_center().rounded(6).cursor_pointer()
              .bg(active ? t.selected : '#00000000')
              .hover((st) => st.bg(active ? t.selected : t.hover))
              .on_click((_e, cx) => {
                cx.stop_propagation();
                view.insertSlashCommand(cmd.name, cx);
              })
              .child(div().flex_shrink(0).text_size(12).font_semibold().text_color(active ? t.foreground : t.accent).child(`${pfx}${cmd.name}`))
              .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(cmd.description || ''))
              .when(Boolean(tag), (e) => e.child(badge(tag, t, cmd.source === 'project')))
              .child(h_flex().id(`slash-run-${idx}`).size(20).rounded(4).items_center().justify_center().flex_shrink(0)
                .hover((st) => st.bg(t.raised))
                .on_click((_e, cx) => {
                  cx.stop_propagation();
                  view.sendSlashCommand(cmd.name, cx, pfx);
                })
                .child(uiIcon('corner-up-right', 11, t.muted)));
          }))
    )
    .child(
      h_flex().px(8).pt(4).pb(2).gap(8).items_center().border_t(1).border_color(alpha(t.border, 0.5))
        .child(div().flex_1().text_size(10).text_color(t.dim)
          .child(n > MAX_ROWS ? `${top + 1}–${top + visible.length} / ${n}` : `${n} commands`))
        .child(div().text_size(10).text_color(t.dim).child('↑↓ · Tab · Enter · Esc'))
        .when(Boolean(target?.address), (e) => e.child(
          h_flex().id('slash-reload-btn').size(20).rounded(4).cursor_pointer().items_center().justify_center().flex_shrink(0)
            .hover((st) => st.bg(t.hover))
            .on_click((_e, cx) => { cx.stop_propagation(); view.refreshSlash(cx, target, true); })
            .child(uiIcon('rotate', 11, t.muted))
        ))
    );
};

export const renderSlashOverlay = (ctx) => {
  const { view, t } = ctx;
  const p = props() || {};
  const overlayId = p.overlay;
  const address = String(p.address || '');
  const provider = String(p.provider || 'generic');
  const filtered = filterSlashCommands(view.slashOverlayList, view.slashFilter);

  const sendToTerm = (name, cx) => {
    if (!address) return;
    const cmd = `/${String(name || '').replace(/^\/+/, '').trim()}`;
    if (isGuiConfigCommand(cmd)) {
      openConfigPanel(cx);
      if (overlayId) closeOverlay(overlayId);
      return;
    }
    cx.spawn(async () => {
      const res = await sendWithForceRetry(hc, address, cmd);
      if (res.code !== 0) {
        notify({ title: '커맨드 전송 실패', body: (res.stderr || res.stdout || '').trim(), level: 'error' });
        return;
      }
      if (overlayId) closeOverlay(overlayId);
    });
  };

  const hdrActions = [
    provider && provider !== 'generic' ? badge(provider.toUpperCase(), t, true) : null,
    reloadBtn('sp-reload', view.slashOverlayLoading, t, (_e, cx) => view.loadSlashOverlay(cx, true)),
  ];

  return v_flex().size_full().bg(t.popover).text_color(t.foreground).border(1).border_color(t.border).overflow_hidden()
    .on_key_down((e, cx) => {
      if (String(e.key || '').toLowerCase() === 'escape') {
        if (overlayId) closeOverlay(overlayId);
        cx.stop_propagation();
      }
    })
    .child(modalHeader(t, {
      id: 'sp-hdr',
      iconName: 'terminal',
      title: 'Slash commands',
      subtitle: address,
      actions: hdrActions,
      closeId: 'sp-close',
      onClose: () => { if (overlayId) closeOverlay(overlayId); },
    }))
    .child(div().px(14).py(8).border_b(1).border_color(alpha(t.border, 0.5))
      .when(Boolean(view.slashFilterInput), (e) => e.child(
        Input.new(view.slashFilterInput).w_full().h(30).px(8).rounded(6)
          .bg(t.surface).border(1).border_color(t.input).text_size(12).text_color(t.foreground)
      )))
    .child(
      v_flex().id('sp-scroll').flex_1().min_h(0).overflow_y_scrollbar().p(8).gap(2)
        .when(view.slashOverlayLoading && filtered.length === 0, (e) =>
          e.child(h_flex().p(12).gap(6).items_center().child(uiSpinner(12, t.accent)).child(div().text_size(12).text_color(t.muted).child('불러오는 중…'))))
        .when(!view.slashOverlayLoading && filtered.length === 0, (e) =>
          e.child(div().p(12).text_size(12).text_color(t.dim).child('사용 가능한 슬래시 커맨드가 없습니다.')))
        .children(filtered.map((cmd, idx) => {
          const tag = sourceTag(cmd.source);
          return h_flex().id(`sp-item-${idx}`).h(28).px(10).gap(8).items_center().rounded(6).cursor_pointer()
            .hover((st) => st.bg(t.selected))
            .on_click((_e, cx) => sendToTerm(cmd.name, cx))
            .child(div().flex_shrink(0).text_size(12).font_semibold().text_color(t.accent).child(`/${cmd.name}`))
            .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(cmd.description || ''))
            .when(Boolean(tag), (e) => e.child(badge(tag, t, cmd.source === 'project')));
        }))
    )
    .child(h_flex().px(14).py(6).border_t(1).border_color(t.border).text_size(10.5).text_color(t.dim)
      .child(`${filtered.length} commands · 클릭 시 터미널(${address || '-'})로 전송`));
};
