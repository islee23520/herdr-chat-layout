// Drop-zone overlay and pane controls for drag-to-split. The host element must be
// `.relative()` and should add the overlay as its last child.
import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { alpha } from '../lib/format.js';
import { uiIcon } from './primitives.js';

const ZONE_LABELS = {
  left: '← 왼쪽 분할',
  right: '→ 오른쪽 분할',
  top: '↑ 위쪽 분할',
  bottom: '↓ 아래쪽 분할',
  center: '이 화면에서 열기',
};

const fill = () => div().absolute().top(0).left(0).right(0).bottom(0);
const cell = (el) => el.flex_1().w_full().h_full().min_w(0).min_h(0);

const preview = (zone, label, t) => {
  const frame = cell(v_flex()).items_center().justify_center()
    .rounded(8).bg(alpha(t.accent, 0.18)).border(2).border_color(t.accent)
    .child(h_flex().max_w(260).px(12).py(5).gap(6).items_center().rounded(99)
      .bg(t.raised).border(1).border_color(t.accent)
      .child(div().flex_shrink(0).text_size(12).font_semibold().text_color(t.foreground).child(ZONE_LABELS[zone]))
      .when(Boolean(label), (e) => e.child(div().min_w(0).truncate().text_size(11).text_color(t.muted).child(label))));
  if (zone === 'center') return fill().flex().child(frame);
  const stacked = zone === 'top' || zone === 'bottom';
  const halves = [frame, cell(div())];
  if (zone === 'right' || zone === 'bottom') halves.reverse();
  return fill().child((stacked ? v_flex() : h_flex()).size_full().children(halves));
};

export const renderSplitDropOverlay = ({ view, paneId, drag, t, onDrop, onCancel }) => {
  if (!drag) return null;
  const cancel = (_e, cx) => {
    cx.stop_propagation();
    view._splitHoverZone = null;
    onCancel(cx);
  };
  const fireDrop = (zone) => (_e, cx) => {
    cx.stop_propagation();
    view._splitHoverZone = null;
    onDrop(zone, drag, cx);
  };
  const zoneCell = (zone, part = '') => cell(div()).id(`split-zone-${zone}${part}-${paneId}`).cursor_pointer()
    .on_mouse_move((_e, cx) => {
      if (view._splitHoverZone === zone) return;
      view._splitHoverZone = zone;
      cx.notify();
    })
    .on_mouse_down('left', fireDrop(zone))
    .on_mouse_up('left', fireDrop(zone));
  const middleRow = (part) => cell(h_flex())
    .child(cell(h_flex()).child(zoneCell('left', part)).child(zoneCell('center', `${part}a`)))
    .child(cell(h_flex()).child(zoneCell('center', `${part}b`)).child(zoneCell('right', part)));
  // Equal flex halves give 25% / 50% / 25% strips without pixel or percent math.
  const zones = fill().child(v_flex().size_full()
    .child(cell(v_flex()).child(zoneCell('top')).child(middleRow('u')))
    .child(cell(v_flex()).child(middleRow('l')).child(zoneCell('bottom'))));
  const hovered = Boolean(ZONE_LABELS[view._splitHoverZone]);

  return fill().id(`split-overlay-${paneId}`)
    .bg(alpha(t.background || '#000000', 0.25))
    .on_mouse_down('right', cancel)
    .when(hovered, (e) => e.child(preview(view._splitHoverZone, drag.label, t)))
    .when(!hovered, (e) => e.child(fill().flex().items_center().justify_center().child(
      h_flex().px(14).py(7).gap(6).items_center().rounded(99).bg(t.raised).border(1).border_color(t.accent)
        .child(uiIcon('panel-right', 12, t.accent))
        .child(div().text_size(11.5).font_semibold().text_color(t.foreground).child(`${drag.label || '세션'} — 좌 · 우 · 상 · 하 클릭/드롭해 분할`)))))
    .child(zones)
    .child(h_flex().id(`split-cancel-${paneId}`).tooltip('화면 분할 취소').absolute().top(6).right(6).size(22).rounded(6)
      .items_center().justify_center().cursor_pointer()
      .bg(t.raised).border(1).border_color(t.border)
      .hover((s) => s.bg(t.hover).border_color(t.accent))
      .on_mouse_down('left', cancel)
      .on_mouse_up('left', cancel)
      .child(uiIcon('x', 11, t.muted)));
};

export const splitPaneNumberBadge = (index, active, t, compact = false) => {
  if (!index) return null;
  const sz = compact ? 16 : 18;
  return h_flex().size(sz).flex_shrink(0).rounded(5).items_center().justify_center()
    .bg(active ? t.accent : alpha(t.accent, 0.14))
    .border(1).border_color(active ? t.accent : alpha(t.accent, 0.55))
    .text_size(compact ? 9.5 : 10).font_bold()
    .text_color(active ? (t.solid_foreground || '#ffffff') : t.accent)
    .child(String(index));
};

export const renderSplitHeaderDropBar = ({ paneId, drag, t, onDrop, onCancel }) => {
  if (!drag || drag.sourcePaneId === paneId) return null;
  const isMove = Boolean(drag.sourcePaneId);
  const fire = (zone) => (_e, cx) => { cx.stop_propagation(); onDrop(zone, drag, cx); };
  const cancel = (_e, cx) => { cx.stop_propagation(); onCancel(cx); };
  const pill = (zone, label) => h_flex().id(`slot-drop-${zone}-${paneId}`).h(21).px(6).flex_shrink(0).items_center().justify_center().rounded(5).cursor_pointer()
    .bg(alpha(t.accent, 0.16)).border(1).border_color(alpha(t.accent, 0.65)).text_size(9.5).font_semibold().text_color(t.foreground)
    .hover((st) => st.bg(t.accent).text_color(t.solid_foreground || '#ffffff'))
    .on_mouse_down('left', fire(zone))
    .on_mouse_up('left', fire(zone))
    .child(label);
  return h_flex().id(`slot-drop-bar-${paneId}`).flex_1().min_w(0).gap(4).items_center().overflow_x_scroll()
    .child(div().max_w(100).truncate().text_size(10).font_semibold().text_color(t.accent).child(drag.label || '세션'))
    .child(pill('left', '← 좌'))
    .child(pill('right', '→ 우'))
    .child(pill('top', '↑ 상'))
    .child(pill('bottom', '↓ 하'))
    .child(pill('center', isMove ? '교환' : '교체'))
    .child(h_flex().id(`slot-drop-cancel-${paneId}`).tooltip('배치 취소').size(20).flex_shrink(0).rounded(4).items_center().justify_center().cursor_pointer()
      .bg(t.raised).border(1).border_color(t.border).hover((st) => st.bg(t.hover))
      .on_mouse_down('left', cancel).on_mouse_up('left', cancel)
      .child(uiIcon('x', 10, t.muted)));
};

export const renderSplitPaneControls = ({ paneId, splitCount, isActivePane, t, onSplitRight, onSplitDown, onClosePane }) => {
  const stop = (_e, cx) => cx.stop_propagation();
  const btn = (id, iconName, label, tip, onPress) => h_flex().id(id).tooltip(tip).h(24).px(6).gap(3).rounded(5).flex_shrink(0)
    .items_center().justify_center().cursor_pointer().bg(t.surface).border(1).border_color(alpha(t.border, 0.75))
    .text_size(10).font_medium().text_color(isActivePane ? t.muted : t.dim)
    .hover((s) => s.bg(t.hover).border_color(t.accent).text_color(t.foreground))
    .on_mouse_down('left', stop).on_mouse_up('left', stop)
    .on_click((_e, cx) => { cx.stop_propagation(); onPress(cx); })
    .child(uiIcon(iconName, 11, isActivePane ? t.muted : t.dim)).child(label);

  return h_flex().id(`split-controls-${paneId}`).gap(3).flex_shrink(0).items_center()
    .child(btn(`split-r-${paneId}`, 'panel-right', '좌우', '오른쪽으로 화면 분할 (다른 세션 나란히 보기)', onSplitRight))
    .child(btn(`split-d-${paneId}`, 'panel', '상하', '아래쪽으로 화면 분할 (위아래로 보기)', onSplitDown))
    .when(splitCount > 1, (e) => e.child(btn(`split-x-${paneId}`, 'x', '닫기', '현재 분할 창 닫기', onClosePane)));
};
