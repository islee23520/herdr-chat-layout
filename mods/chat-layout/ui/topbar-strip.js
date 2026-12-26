import { div } from 'gpui-kit';
import { h_flex } from 'gpui-base';
import { agents, focused, machines, panes, run, setShared, shared, spaces, terminals } from 'herdr';
import { DORI_FEED_KEY, TARGET_KEY, buildChannelItems, resolveTargetItem } from '../lib/channels.js';
import { DORI_INFO_KEY, isDoriAddress, makeDoriTarget } from '../lib/dori-state.js';
import { alpha } from '../lib/format.js';
import { PINNED_KEY, buildTopQuickEntries, resolvePinnedRows } from '../lib/pins.js';
import { groupSessionsByMachine } from '../lib/sidebar-groups.js';
import { botAvatar, dot } from './primitives.js';

export const renderTopQuickStrip = ({ view, t, stopDrag }) => {
  const spaceList = spaces(), allPanes = panes(), allAgents = agents();
  const liveTerminals = terminals().filter((tm) => tm.state === 'live');
  const dori = shared(DORI_INFO_KEY);
  const doriTarget = dori?.detected ? makeDoriTarget(dori) : null;
  const savedTarget = shared(TARGET_KEY);
  const channel = spaceList.find((s) => s.active);
  const { allItems } = buildChannelItems(channel, allPanes, allAgents, liveTerminals);
  const activeTarget = isDoriAddress(savedTarget) && doriTarget
    ? doriTarget
    : resolveTargetItem(channel, allItems, savedTarget, focused()?.terminal);
  const doriSelected = Boolean(activeTarget?.isDori);
  const machineGroups = groupSessionsByMachine({
    machineList: machines(),
    spaceList,
    allPanes,
    allAgents,
    liveTerminals,
    doriInfo: dori,
    doriHcData: shared(DORI_FEED_KEY)?.hc || null,
  });
  const pinnedRows = resolvePinnedRows(shared(PINNED_KEY) || [], { machineGroups, doriTarget });
  const entries = buildTopQuickEntries({ doriTarget, pinnedRows, machineGroups, activeTarget, doriSelected });
  if (entries.length === 0) return null;

  return h_flex().id('top-quick-strip').flex_1().min_w(0).h(32).overflow_x_scroll().items_center().gap(6)
    .children(entries.map((e) => {
      const isDori = e.kind === 'dori';
      const baseBg = e.active ? t.selected : (isDori ? alpha(t.accent, 0.12) : t.surface);
      const baseBd = e.active ? t.accent : (isDori ? alpha(t.accent, 0.45) : t.border);
      const cleanLabel = isDori ? e.label : String(e.label || '').replace(/^#+\s*/, '');
      const onClick = (_ev, cx) => {
        if (isDori) { view?.selectItem?.(e.target, false, cx); return; }
        if (e.kind === 'space') {
          if (e.primaryItem) { view?.selectItem?.(e.primaryItem, false, cx); return; }
          setShared(TARGET_KEY, null);
          run('space.select', { id: e.live.id });
          run('chat-layout.refresh');
          return;
        }
        view?.selectItem?.(e.live, false, cx);
      };
      return h_flex().id(e.id).h(26).px(7).gap(5).items_center().rounded(6).max_w(148).flex_shrink(0)
        .overflow_hidden().cursor_pointer().bg(baseBg).border(1).border_color(baseBd)
        .hover((st) => st.bg(e.active ? t.selected : t.hover).border_color(t.accent))
        .on_mouse_down('left', stopDrag).on_mouse_down('right', stopDrag)
        .on_click(onClick)
        .when(isDori, (el) => el.child(botAvatar(e.avatarRel, 16, '', t)))
        .when(!isDori, (el) => el.child(dot(e.status, t)))
        .when(!isDori && e.kind === 'space', (el) => el.child(div().flex_shrink(0).text_size(11).font_semibold().text_color(e.active ? t.accent : t.dim).child('#')))
        .child(div().min_w(0).truncate().text_size(11).font_medium()
          .text_color(e.active || isDori ? t.foreground : t.muted).child(cleanLabel))
        .when(isDori && e.status === 'working', (el) => el.child(dot('working', t)));
    }));
};
