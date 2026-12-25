import * as fs from 'fs/promises';
import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { appHome, run, setShared, shared } from 'herdr';
import { TARGET_KEY } from '../lib/channels.js';
import { dragDirection, finishDrag, hoverDrag, startDrag } from '../lib/drag-reorder.js';
import { alpha, bareAddr, semanticTokens } from '../lib/format.js';
import { PERSONAS_KEY, resolveSessionPersona } from '../lib/personas.js';
import { PINNED_KEY, isPinned, makeItemPin, pinKeyForItem, reorderPinList, resolvePinnedRows, savePins, togglePinList } from '../lib/pins.js';
import { openPersonaEditor } from '../lib/room-actions.js';
import { SESSION_DUTIES_KEY } from '../lib/session-duty.js';
import { formatSessionDisplayLabel, formatSessionMonogram } from '../lib/session-title.js';
import { isCollapsed, toggleCollapsed } from '../lib/sidebar-groups.js';
import { clearSplitDrag, startSplitDrag } from '../lib/split-layout.js';
import { personaAccentColor, personaAvatar } from './persona-avatar.js';
import { badge, botAvatar, dot, miniStatusTag, uiIcon } from './primitives.js';

export const closeBtn = (id, key, label, view, t, onConfirm) => {
  const sem = semanticTokens(t);
  const confirming = view.isConfirming(key);
  const stop = (_e, cx) => cx.stop_propagation();
  return h_flex().id(id).tooltip(confirming ? '한 번 더 클릭해 종료' : '세션 종료').h(20).px(4).rounded(4).flex_shrink(0).items_center().justify_center().cursor_pointer()
    .bg(confirming ? alpha(sem.blocked, 0.25) : '#00000000')
    .text_color(confirming ? sem.blocked : t.dim)
    .hover((st) => st.bg(alpha(sem.blocked, 0.2)).text_color(sem.blocked))
    .on_mouse_down('left', stop).on_mouse_up('left', stop)
    .on_click((_e, cx) => {
      cx.stop_propagation();
      view.requestClose(key, onConfirm, cx);
    })
    .child(confirming ? div().text_size(9.5).child(label) : uiIcon('x', 11, t.dim));
};

export const renderPersonaSidebarRow = (sess, persona, { activeTarget, doriSelected, view, t, openOverlay }) => {
  const isSel = !doriSelected && activeTarget?.address === sess.address;
  const p = persona || resolveSessionPersona(sess, shared(PERSONAS_KEY), null, null, shared(SESSION_DUTIES_KEY));
  const acc = personaAccentColor(p?.colorIdx, t);
  const tag = miniStatusTag(sess.status, t);
  const shortId = bareAddr(sess.address);
  const label = formatSessionDisplayLabel(sess, p);
  const avP = p ? { ...p, displayName: label, monogram: formatSessionMonogram(sess, p) } : p;
  const dutyLine = p?.duty || (p?.role && p.role !== p.runtime ? p.role : '') || '';
  const showRt = Boolean(p?.runtime && dutyLine && p.runtime !== dutyLine && p.runtime !== p.role);
  const dragPayload = { kind: 'item', address: sess.address, spaceId: sess.spaceId || '', label };
  return h_flex().id(`sp-persona-${sess.address}`).ml(16).mr(6).px(6).py(4).gap(7)
    .items_center().min_w(0).overflow_hidden().rounded(6).cursor_pointer()
    .bg(isSel ? t.selected : '#00000000').border_l(2).border_color(isSel ? t.accent : '#00000000')
    .hover((st) => st.bg(isSel ? t.selected : t.hover))
    .on_mouse_down('left', (e, cx) => { cx.stop_propagation(); view._pendingSplit = { payload: dragPayload, x: e?.position?.x ?? 0, y: e?.position?.y ?? 0 }; })
    .on_mouse_move((e, cx) => {
      const ps = view._pendingSplit;
      if (!ps || ps.payload.address !== sess.address) return;
      if (Math.hypot((e?.position?.x ?? 0) - ps.x, (e?.position?.y ?? 0) - ps.y) >= 6) { view._pendingSplit = null; startSplitDrag(ps.payload, { setShared }); cx.notify(); }
    })
    .on_click((_e, cx) => { cx.stop_propagation(); view._pendingSplit = null; clearSplitDrag({ setShared }); view.selectItem(sess, false, cx); })
    .child(personaAvatar(avP, sess.status, t, {
      size: 26, bgCutout: t.chrome, id: `sp-p-av-${sess.address}`,
      onClick: (_e, cx) => { cx?.stop_propagation?.(); openPersonaEditor(sess, p, { openOverlay }); },
    }))
    .child(v_flex().flex_1().min_w(0).overflow_hidden().gap(1)
      .child(h_flex().w_full().min_w(0).overflow_hidden().gap(4).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_semibold()
          .text_color(isSel ? t.foreground : acc).child(label))
        .when(Boolean(sess.subCount > 0), (e) => e.child(badge(`서브 ${sess.subCount}`, t, false)))
        .when(Boolean(tag), (e) => e.child(tag))
        .when(Boolean(shortId), (e) => e.child(div().flex_shrink(0).text_size(9).text_color(isSel ? t.accent : t.dim).child(shortId))))
      .when(Boolean(dutyLine), (e) => e.child(h_flex().w_full().min_w(0).overflow_hidden().gap(4).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(9.5).text_color(isSel ? t.foreground : t.muted).child(dutyLine))
        .when(showRt, (r) => r.child(div().flex_shrink(0).text_size(8.5).text_color(t.dim).child(p.runtime))))))
    .child(h_flex().id(`sp-split-${sess.address}`).tooltip('화면 분할로 열기 (또는 행을 드래그)').size(18).flex_shrink(0).rounded(4).items_center().justify_center().cursor_pointer()
      .hover((st) => st.bg(t.hover))
      .on_mouse_down('left', (_e, cx) => cx.stop_propagation()).on_mouse_up('left', (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); startSplitDrag(dragPayload, { setShared }); cx.notify(); })
      .child(uiIcon('panel-right', 10, t.dim)));
};

export const renderSubRow = (sub, activeTarget, prefix, view, t, pins) => {
  const isSel = activeTarget?.address === sub.address;
  const key = `${prefix}-sub-${sub.address}`;
  const tag = miniStatusTag(sub.status, t);
  const p = sub?.address ? resolveSessionPersona(sub, shared(PERSONAS_KEY), null, null, shared(SESSION_DUTIES_KEY)) : null;
  return h_flex().id(key).h(28).ml(24).mr(6).px(6).gap(4).items_center().min_w(0).overflow_hidden().rounded(6).cursor_pointer()
    .bg(isSel ? t.selected : '#00000000')
    .border_l(2).border_color(isSel ? t.accent : t.border)
    .hover((st) => st.bg(isSel ? t.selected : t.hover))
    .on_click((_e, cx) => view.selectItem(sub, false, cx))
    .child(uiIcon('corner-up-right', 10, t.dim))
    .child(dot(sub.status, t))
    .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(isSel ? t.foreground : t.muted).child(formatSessionDisplayLabel(sub, p)))
    .when(Boolean(tag), (e) => e.child(tag))
    .child(badge(sub.address, t, isSel).max_w(64).truncate())
    .child(pinBtn(`pin-${key}`, makeItemPin(sub), isPinned(pins, pinKeyForItem(sub)), t))
    .child(closeBtn(`kill-${key}`, key, '?', view, t, () => run('terminal.kill', { terminal: sub.address })));
};

export const triggerTogglePin = (entry, cx) => {
  const { next } = togglePinList(shared(PINNED_KEY), entry);
  setShared(PINNED_KEY, next);
  cx.spawn(async (cx) => {
    try {
      await savePins(next, { appHome, fs, setShared });
    } finally {
      cx.notify();
    }
  });
};

export const triggerReorderPins = (fromKey, toKey, cx) => {
  const next = reorderPinList(shared(PINNED_KEY), fromKey, toKey);
  if (!next) return;
  setShared(PINNED_KEY, next);
  cx.spawn(async (cx) => {
    try { await savePins(next, { appHome, fs, setShared }); }
    finally { cx.notify(); }
  });
};

export const pinBtn = (id, entry, pinned, t) => {
  const stop = (_e, cx) => cx.stop_propagation();
  return h_flex().id(id).tooltip(pinned ? '고정 해제' : '상단에 고정').size(20).rounded(4).flex_shrink(0).items_center().justify_center().cursor_pointer()
    .opacity(pinned ? 1 : 0.45)
    .hover((st) => st.opacity(1).bg(alpha(t.accent, 0.16)))
    .on_mouse_down('left', stop).on_mouse_up('left', stop)
    .on_click((_e, cx) => {
      cx.stop_propagation();
      triggerTogglePin(entry, cx);
    })
    .child(uiIcon('pin', 11, pinned ? t.accent : t.dim));
};

export const renderPinnedSection = ({ view, t, col, machineGroups, doriTarget, activeTarget, doriSelected }) => {
  const rows = resolvePinnedRows(shared(PINNED_KEY) || [], { machineGroups, doriTarget });
  if (rows.length === 0) return null;
  const pKey = 'sec:pinned';
  const hidden = isCollapsed(col, pKey);
  const orderedPinKeys = rows.map((r) => r.pin.key);
  const pinDrag = view.drag?.kind === 'pin' ? view.drag : null;
  const spaceEntryById = new Map();
  for (const mg of machineGroups || []) {
    for (const sp of [...(mg.spaces || []), ...(mg.shellSpaces || [])]) {
      if (sp?.space?.id) spaceEntryById.set(sp.space.id, sp);
    }
  }
  const dropLine = (dir) => div().absolute().left(0).right(0).h(2).bg(t.accent)
    .when(dir === 'before', (b) => b.top(0)).when(dir === 'after', (b) => b.bottom(0));

  return v_flex().w_full().min_w(0).gap(2)
    .child(
      h_flex().id('pinned-hdr').px(10).pt(10).pb(3).gap(5).items_center().min_w(0).overflow_hidden().cursor_pointer()
        .on_click((_e, cx) => { toggleCollapsed(col, pKey); cx.notify(); })
        .child(uiIcon(hidden ? 'chevron-right' : 'chevron-down', 10, t.muted))
        .child(div().flex_1().min_w(0).truncate().text_size(10).font_semibold().text_color(t.accent).child('PINNED'))
        .child(badge(String(rows.length), t, true))
    )
    .when(!hidden, (el) => el.children(rows.map(({ pin, kind, live }) => {
      const dir = pinDrag ? dragDirection(orderedPinKeys, pinDrag.fromId, pin.key) : null;
      const isDragged = Boolean(pinDrag && pinDrag.fromId === pin.key && pinDrag.overId && pinDrag.overId !== pin.key);
      const showLine = Boolean(pinDrag && pinDrag.overId === pin.key && pinDrag.fromId !== pin.key && dir);
      const spEntry = kind === 'space' ? spaceEntryById.get(live.id) : null;
      const onSelect = (cx) => {
        if (kind === 'space') {
          if (spEntry?.summary?.primaryItem) { view.selectItem(spEntry.summary.primaryItem, false, cx); return; }
          setShared(TARGET_KEY, null);
          run('space.select', { id: live.id });
          run('chat-layout.refresh');
        } else view.selectItem(live, false, cx);
      };
      const dragBind = (row) => row.relative()
        .when(isDragged, (e) => e.opacity(0.5))
        .when(showLine, (e) => e.child(dropLine(dir)))
        .on_mouse_down('left', (_e, cx) => { cx.stop_propagation(); startDrag(view, 'pin', pin.key); })
        .on_mouse_move((_e, cx) => hoverDrag(view, 'pin', pin.key, cx))
        .on_mouse_up('left', (_e, cx) => {
          cx.stop_propagation();
          const res = finishDrag(view, 'pin', pin.key, cx);
          if (res?.moved) triggerReorderPins(res.fromId, pin.key, cx);
          else onSelect(cx);
        });
      if (kind === 'space') {
        const active = Boolean(live.active && !doriSelected);
        const aggStatus = spEntry?.summary?.aggStatus || live.status || 'idle';
        return dragBind(h_flex().id(`pin-sp-${live.id}`).h(30).mx(8).px(7).gap(5).items_center().min_w(0).overflow_hidden().rounded(6).cursor_pointer()
          .bg(active ? t.selected : t.surface)
          .border(1).border_color(active ? t.accent : t.border)
          .hover((st) => st.bg(active ? t.selected : t.hover)))
          .child(dot(aggStatus, t))
          .child(div().text_size(12).text_color(active ? t.accent : t.dim).child('#'))
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_semibold().text_color(active ? t.foreground : t.muted).child(live.name))
          .when(Boolean(live.machine), (e) => e.child(badge(live.machine, t, false).max_w(64).truncate()))
          .child(pinBtn(`unpin-sp-${live.id}`, pin, true, t));
      }
      const isSel = live.isDori ? doriSelected : (!doriSelected && activeTarget?.address === live.address);
      const tag = live.isDori ? null : miniStatusTag(live.status, t);
      const shortAddr = live.isDori ? (live.machine || 'local') : (live.address.includes('/') ? live.address.split('/')[1] : live.address);
      const baseName = live.isDori ? (live.name || live.tabLabel) : (resolveSessionPersona(live, shared(PERSONAS_KEY), null, null, shared(SESSION_DUTIES_KEY)).displayName || live.name || live.tabLabel);
      const itemLabel = live.folder && live.folder !== '~' && live.folder.toLowerCase() !== String(live.name || '').toLowerCase()
        ? `${baseName} · ${live.folder}`
        : baseName;
      return dragBind(h_flex().id(`pin-it-${live.address}`).h(30).mx(8).px(7).gap(5).items_center().min_w(0).overflow_hidden().rounded(6).cursor_pointer()
        .bg(isSel ? t.selected : t.surface)
        .border(1).border_color(isSel ? t.accent : t.border)
        .hover((st) => st.bg(isSel ? t.selected : t.hover)))
        .child(live.isDori ? botAvatar(live.avatarRel, 16, '', t) : dot(live.status, t))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_medium().text_color(isSel ? t.foreground : t.muted).child(itemLabel))
        .when(Boolean(tag), (e) => e.child(tag))
        .child(badge(shortAddr, t, isSel).max_w(64).truncate())
        .child(pinBtn(`unpin-it-${live.address}`, pin, true, t));
    })));
};
