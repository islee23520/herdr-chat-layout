import * as fs from 'fs/promises';
import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { appHome, run, setShared, shared } from 'herdr';
import { TARGET_KEY } from '../lib/channels.js';
import { emitFeedPulse } from '../lib/feed-sync.js';
import { alpha, semanticTokens } from '../lib/format.js';
import { PERSONAS_KEY, resolveSessionPersona } from '../lib/personas.js';
import { PINNED_KEY, makeItemPin, savePins } from '../lib/pins.js';
import { SESSION_DUTIES_KEY } from '../lib/session-duty.js';
import { getGlobalViewMode } from '../lib/settings-store.js';
import { isCollapsed, toggleCollapsed } from '../lib/sidebar-groups.js';
import { formatElapsedShort } from '../lib/sidebar-herdr-model.js';
import { endFocusScrub, startFocusScrub, stepFocusScrub } from '../lib/sidebar-scrub.js';
import { startSplitDrag } from '../lib/split-layout.js';
import { splitPaneNumberBadge } from './feed-split-overlay.js';
import { personaAvatar } from './persona-avatar.js';
import { uiIcon, uiSpinner } from './primitives.js';

const toggleAgentPin = (view, item, pinEntry, cx) => {
  const nextPinned = !item.pinned;
  const overrides = view.pinOverrides || (view.pinOverrides = {});
  overrides[item.address] = { pinned: nextPinned, at: Date.now() };
  run('terminal.pin', { terminal: item.address, pinned: nextPinned });
  const cur = Array.isArray(shared(PINNED_KEY)) ? shared(PINNED_KEY) : [];
  const addrKey = `item:${item.address}`;
  const cleaned = cur.filter((p) => p?.id !== item.address && p?.address !== item.address && p?.key !== addrKey && p?.key !== pinEntry?.key);
  const nextPins = nextPinned && pinEntry ? [pinEntry, ...cleaned] : cleaned;
  setShared(PINNED_KEY, nextPins);
  cx.notify();
  cx.spawn(async (nextCx) => {
    try { await savePins(nextPins, { appHome, fs, setShared }); }
    finally { nextCx.notify(); }
  });
};

const renderHerdrStatusGlyph = (status, t, sem, compactBlocked = false) => {
  if (status === 'working') return uiSpinner(11, sem.working);
  if (status === 'blocked') {
    return compactBlocked
      ? h_flex().size(15).flex_shrink(0).rounded(4).items_center().justify_center()
          .bg(alpha(sem.blocked, 0.2)).text_size(10).font_bold().text_color(sem.blocked).child('!')
      : h_flex().h(17).px(5).flex_shrink(0).rounded(4).items_center().justify_center()
          .bg(alpha(sem.blocked, 0.2)).text_size(9.5).font_semibold().text_color(sem.blocked).child('Needs you');
  }
  if (status === 'done') return div().size(7).mx(2).flex_shrink(0).rounded(99).bg(sem.done);
  return div().size(7).mx(2).flex_shrink(0).rounded(99).border(1.5).border_color(t.dim);
};

const renderSubRow = (sub, activeAddr, t, sem) => {
  const on = activeAddr === sub.address;
  return h_flex().id(`hag-sub-${sub.address}`).h(25).mx(6).pl(26 + sub.depth * 10).pr(7).gap(6).items_center().min_w(0).rounded(6).cursor_pointer()
    .bg(on ? t.raised : '#00000000')
    .hover((s) => s.bg(t.hover))
    .on_click(() => {
      setShared(TARGET_KEY, sub.address);
      if (sub.hasPane) run('pane.focus', { terminal: sub.address });
      else run('terminal.peek', { terminal: sub.address });
      emitFeedPulse(sub.address, { focus: true });
    })
    .child(div().w(9).h(15).mt(-5).flex_shrink(0).border_l(1.5).border_b(1.5).rounded_bl(5).border_color(alpha(t.border, 0.95)))
    .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(on ? t.foreground : t.muted).child(sub.name))
    .child(renderHerdrStatusGlyph(sub.status, t, sem, false));
};

export const renderHerdrAgentsSection = ({
  view, t, col, model, activeTarget, doriSelected, paneMap, splitBadges = null,
}) => {
  const sem = semanticTokens(t);
  const personaStore = shared(PERSONAS_KEY);
  const dutyMap = shared(SESSION_DUTIES_KEY);
  const now = Date.now();
  const isSplit = Boolean((splitBadges?.splitCount || 1) > 1);
  const activeAddr = !doriSelected && !activeTarget?.isRoom ? (activeTarget?.address || '') : '';
  const rows = [];

  if (model.totalAgents === 0) {
    rows.push(
      div().px(14).py(6).text_size(11).text_color(t.dim).child('실행 중인 에이전트가 없습니다.')
    );
    return v_flex().w_full().min_w(0).children(rows);
  }

  for (const grp of model.groups) {
    const gKey = `herdr-ag:${grp.id}`;
    const folded = isCollapsed(col, gKey, false);
    const hdrColor = grp.status === 'blocked' ? sem.blocked
      : (grp.status === 'working' ? sem.working
        : (grp.status === 'done' ? sem.done : t.dim));
    rows.push(
      h_flex().id(`hag-grp-${grp.id}`).h(25).mx(6).mt(4).px(6).gap(6).items_center().min_w(0).rounded(5).cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { toggleCollapsed(col, gKey, false); cx.notify(); })
        .child(div().truncate().text_size(10.5).font_semibold().text_color(hdrColor).child(grp.label))
        .child(div().text_size(10).text_color(t.dim).child(String(grp.items.length)))
        .child(div().flex_1())
        .when(folded, (e) => e.child(uiIcon('chevron-right', 10, t.dim)))
    );
    if (folded) continue;

    for (const item of grp.items) {
      const paneBadges = isSplit ? (splitBadges?.byAddress?.get?.(item.address) || []) : [];
      const on = isSplit ? paneBadges.some((b) => b.active) : (activeAddr === item.address);
      const idleDim = item.status === 'idle' && !on;
      const primary = item.spaceName;
      const secondary = item.detail && item.detail.toLowerCase() !== item.spaceName.toLowerCase()
        ? `· ${item.detail}`
        : '';
      const subKey = `herdr-sub:${item.address}`;
      const subsFolded = item.subs.length > 0 && isCollapsed(col, subKey, true);
      const elapsed = formatElapsedShort(item.sinceMs, now);
      const pane = item.paneId ? paneMap.get(item.paneId) : null;
      const persona = resolveSessionPersona(
        { address: item.address, spaceName: item.spaceName, name: item.detail, program: item.agent.program },
        personaStore, null, null, dutyMap,
      );
      const pin = makeItemPin({
        address: item.address, name: item.detail, spaceName: item.spaceName,
        machine: item.machine, paneId: item.paneId, spaceId: item.spaceId,
      });

      const selectThisRow = (cx) => {
        view.selectItem({
          address: item.address,
          machine: item.machine,
          cwd: pane?.cwd || '',
          spaceId: item.spaceId,
          tabId: item.agent.tab,
          paneId: item.paneId,
          name: item.detail,
          spaceName: item.spaceName,
          program: item.agent.program,
          status: item.status,
          isAgent: true,
        }, false, cx);
        emitFeedPulse(item.address, { focus: true });
      };

      rows.push(
        h_flex().id(`hag-row-${item.address}`).h(30).mx(6).px(7).gap(7).items_center().min_w(0).rounded(7).cursor_pointer()
          .bg(on ? t.selected : '#00000000')
          .hover((s) => s.bg(on ? t.selected : t.hover))
          .on_mouse_down('left', (_e, cx) => {
            cx.stop_propagation();
            startFocusScrub(view, item.address);
            selectThisRow(cx);
          })
          .on_mouse_move((ev, cx) => {
            const sbRight = Number(view.rawSidebarWidth || view.sidebarWidth || 220) - 6;
            if (view.focusScrub?.active && Number(ev?.position?.x) > sbRight) {
              endFocusScrub(view);
              startSplitDrag({
                kind: 'agent', address: item.address, spaceId: item.spaceId || '',
                label: `${item.spaceName} · ${item.detail}`, mode: getGlobalViewMode() === 'terminal' ? 'terminal' : 'chat',
              }, { setShared });
              cx.notify();
              return;
            }
            if (!stepFocusScrub(view, item.address)) return;
            cx.stop_propagation();
            selectThisRow(cx);
          })
          .on_mouse_up('left', (_e, cx) => {
            cx.stop_propagation();
            if (endFocusScrub(view)) cx.notify();
          })
          .child(personaAvatar(persona, null, t, { size: 18, showTool: false, bgCutout: on ? t.selected : t.chrome }))
          .child(h_flex().flex_1().min_w(0).gap(4).items_center().overflow_hidden()
            .child(div().min_w(0).max_w(secondary ? 105 : 175).truncate().text_size(12).font_medium().text_color(idleDim ? t.muted : t.foreground).child(primary))
            .when(Boolean(secondary), (e) => e.child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(secondary))))
          .when(Boolean(item.machine), (e) => e.child(div().flex_shrink(0).text_size(9.5).text_color(t.dim).child(item.machine)))
          .when(item.subs.length > 0, (e) => e.child(
            h_flex().id(`hag-fold-${item.address}`).h(18).px(4).gap(2).rounded(4).items_center().flex_shrink(0).cursor_pointer()
              .text_size(10).text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click((_ev, cx) => { cx.stop_propagation(); toggleCollapsed(col, subKey, true); cx.notify(); })
              .child(uiIcon(subsFolded ? 'chevron-right' : 'chevron-down', 10, t.dim))
              .when(subsFolded, (x) => x.child(String(item.subs.length)))
          ))
          .when(Boolean(elapsed), (e) => e.child(div().flex_shrink(0).text_size(10).text_color(t.dim).child(elapsed)))
          .when(paneBadges.length > 0, (e) => e.child(
            h_flex().gap(2).flex_shrink(0).items_center().children(paneBadges.map((b) => splitPaneNumberBadge(b.index, b.active, t, true)))
          ))
          .child(
            h_flex().id(`hag-pin-${item.address}`).tooltip(item.pinned ? '고정 해제' : '상단에 고정').size(18).rounded(4).flex_shrink(0).items_center().justify_center().cursor_pointer()
              .opacity(item.pinned ? 1 : 0.4)
              .hover((st) => st.opacity(1).bg(alpha(t.accent, 0.16)))
              .on_mouse_down('left', (_ev, cx) => cx.stop_propagation())
              .on_mouse_up('left', (_ev, cx) => cx.stop_propagation())
              .on_click((_ev, cx) => { cx.stop_propagation(); toggleAgentPin(view, item, pin, cx); })
              .child(uiIcon('pin', 10.5, item.pinned ? t.accent : t.dim))
          )
          .child(renderHerdrStatusGlyph(item.status, t, sem, false))
      );

      if (!subsFolded && item.subs.length > 0) {
        for (const sub of item.subs) rows.push(renderSubRow(sub, activeAddr, t, sem));
      }
    }
  }

  return v_flex().w_full().min_w(0).gap(1).children(rows);
};
