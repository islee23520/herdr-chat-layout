import { agents, focused, layout, machines, panes, run, setShared, shared, spaces, terminals } from 'herdr';
import { orderAgentsBySpaceOrder } from './agent-order.js';
import {
  DORI_FEED_KEY, SIDEBAR_STATE_KEY, TARGET_KEY, TARGET_SET_AT_KEY, buildChannelItems, describeAgent, filterNavigableAgents, isExplicitTargetFresh, markExplicitTarget, resolveTargetItem,
} from './channels.js';
import { DORI_INFO_KEY, makeDoriTarget, pickNextAgentTarget } from './dori-state.js';
import { collectDoriManagedAddresses } from './dori-visibility.js';
import { isRoomAddress, makeRoomAddress, roomSpaceIdFromAddress } from './project-room.js';
import { switchWorkspaceLayout } from './workspace-layout.js';

export const activeSpace = () => spaces().find((s) => s.active);

export const stepAgentTarget = (view, cx, delta, applyTargetView, getCurrentTarget) => {
  const allP = panes(), live = terminals().filter((tm) => tm.state === 'live');
  const paneMap = new Map(allP.map((p) => [p.pane, p]));
  const doriInfo = shared(DORI_INFO_KEY);
  const hidden = collectDoriManagedAddresses({ doriInfo, hcData: shared(DORI_FEED_KEY)?.hc || null, liveTerminals: live, machineList: machines() });
  const rawItems = filterNavigableAgents(agents(), allP, live).filter((a) => !hidden.has(a.address)).map((a) => describeAgent(a, paneMap));
  const savedOrder = shared(SIDEBAR_STATE_KEY)?.spaceOrder || [];
  const fallbackItems = orderAgentsBySpaceOrder(rawItems, spaces(), allP, savedOrder);
  const visibleOrder = shared('chat-layout.visible-agent-order');
  let agentItems = fallbackItems;
  if (Array.isArray(visibleOrder) && visibleOrder.length > 0) {
    const byAddr = new Map(fallbackItems.map((it) => [it.address, it]));
    const ordered = [];
    const used = new Set();
    for (const addr of visibleOrder) {
      const hit = byAddr.get(addr);
      if (hit && !used.has(addr)) { used.add(addr); ordered.push(hit); }
    }
    for (const it of fallbackItems) {
      if (!used.has(it.address)) ordered.push(it);
    }
    agentItems = ordered;
  }
  const doriTarget = doriInfo?.detected ? makeDoriTarget(doriInfo) : null;
  const item = pickNextAgentTarget(agentItems, doriTarget, getCurrentTarget()?.address, delta);
  if (!item) return;
  setShared(TARGET_KEY, item.address);
  markExplicitTarget(item.address, setShared);
  if (!item.isDori) {
    if (item.spaceId) run('space.select', { id: item.spaceId });
    if (item.tabId) run('tab.select', { id: item.tabId });
  }
  applyTargetView(view, item, cx);
  cx.notify();
};

export const stepSpaceTarget = (view, cx, delta, applyTargetView) => {
  const sp = spaces();
  if (!sp.length) return;
  const idx = sp.findIndex((s) => s.active);
  const nextSpace = sp[idx === -1 ? 0 : (idx + delta + sp.length) % sp.length];
  const { allItems } = buildChannelItems(nextSpace, panes(), agents(), terminals().filter((tm) => tm.state === 'live'));
  const fallback = allItems.find((it) => it.isAgent) || allItems[0] || null;
  switchWorkspaceLayout({
    spaceId: nextSpace.id, defaultRoomAddr: makeRoomAddress(nextSpace.id),
    fallbackAddr: fallback?.address || '', layout, run, shared, setShared, cx, view, spaceActive: false,
  });
  if (applyTargetView && fallback && !nextSpace.id) applyTargetView(view, fallback, cx);
  cx.notify();
};

export const stepTabTarget = (view, cx, delta, applyTargetView) => {
  const ch = activeSpace();
  const { allItems } = buildChannelItems(ch, panes(), agents(), terminals().filter((tm) => tm.state === 'live'));
  if (!allItems.length) return;
  const cur = resolveTargetItem(ch, allItems, shared(TARGET_KEY), focused()?.terminal);
  const idx = cur ? allItems.findIndex((it) => it.address === cur.address) : -1;
  const next = allItems[idx === -1 ? 0 : (idx + delta + allItems.length) % allItems.length];
  setShared(TARGET_KEY, next.address);
  markExplicitTarget(next.address, setShared);
  if (next.tabId) run('tab.select', { id: next.tabId });
  applyTargetView(view, next, cx);
  cx.notify();
};

export const selectTabByIndex = (view, cx, index1Based, applyTargetView) => {
  const n = Number(index1Based);
  if (!Number.isInteger(n) || n < 1) return;
  const ch = activeSpace();
  const { tabItems, allItems } = buildChannelItems(ch, panes(), agents(), terminals().filter((tm) => tm.state === 'live'));
  const list = tabItems.length > 0 ? tabItems : allItems;
  const targetTab = (ch?.tabs || [])[n - 1] || null;
  const item = list[n - 1] || (targetTab && allItems.find((it) => !it.isSubAgent && it.tabId === targetTab.id)) || null;
  if (!item) {
    if (targetTab?.id) run('tab.select', { id: targetTab.id });
    return;
  }
  setShared(TARGET_KEY, item.address);
  markExplicitTarget(item.address, setShared);
  if (item.tabId) run('tab.select', { id: item.tabId });
  if (item.paneId) run('pane.focus', { pane: item.paneId });
  applyTargetView(view, item, cx);
  cx.notify();
};

export const syncExternalSpaceTab = (view, cx, applyTargetView) => {
  const ch = activeSpace();
  const spaceId = ch?.id || '';
  const activeTabId = (ch?.tabs || []).find((tb) => tb.active)?.id || '';
  const key = `${spaceId}|${activeTabId}`;
  if (!view.lastSpaceTabKey) { view.lastSpaceTabKey = key; return; }
  if (view.lastSpaceTabKey === key) return;
  const curSaved = shared(TARGET_KEY);
  if (isExplicitTargetFresh(shared(TARGET_SET_AT_KEY), curSaved)) return;
  view.lastSpaceTabKey = key;
  if (isRoomAddress(curSaved) && roomSpaceIdFromAddress(curSaved) === spaceId) return;
  const { tabItems, allItems } = buildChannelItems(ch, panes(), agents(), terminals().filter((tm) => tm.state === 'live'));
  if (curSaved && activeTabId && allItems.some((it) => it.address === curSaved && (it.tabId === activeTabId || it.isSubAgent))) return;
  const focTerm = focused()?.terminal || '';
  const item = (activeTabId && focTerm && tabItems.find((it) => it.tabId === activeTabId && it.address === focTerm))
    || (activeTabId && tabItems.find((it) => it.tabId === activeTabId))
    || tabItems[0] || allItems[0];
  if (item && shared(TARGET_KEY) !== item.address) {
    setShared(TARGET_KEY, item.address);
    setShared(TARGET_SET_AT_KEY, null);
    applyTargetView(view, item, cx);
  }
};
