import { TARGET_KEY, buildChannelItems, describeAgent, describeSubTerminal, isRealAgent } from './channels.js';
import { shortPath } from './format.js';
import { PRIMARY_FEED_ID, SPLIT_ACTIVE_PANE_KEY, getPaneTarget, hasFeedSplits, isSplitPaneTerminal, listFeedBlockIds } from './split-layout.js';

export const buildSplitPaneBadges = (tree, { shared, allAgents = [], allPanes = [] } = {}) => {
  const ids = listFeedBlockIds(tree);
  const splitCount = Math.max(1, ids.length);
  const activePaneId = shared?.(SPLIT_ACTIVE_PANE_KEY) || PRIMARY_FEED_ID;
  const byPaneId = new Map();
  const byAddress = new Map();
  const bySpaceId = new Map();
  if (splitCount <= 1) return { splitCount: 1, activePaneId, panes: [], byPaneId, byAddress, bySpaceId };

  const spaceByAddr = new Map();
  for (const a of Array.isArray(allAgents) ? allAgents : []) {
    if (a?.address && a.space) spaceByAddr.set(a.address, a.space);
  }
  for (const p of Array.isArray(allPanes) ? allPanes : []) {
    if (p?.terminal && p.space && !spaceByAddr.has(p.terminal)) spaceByAddr.set(p.terminal, p.space);
  }

  const panes = [];
  for (let i = 0; i < ids.length; i += 1) {
    const paneId = ids[i];
    const address = String(getPaneTarget(paneId, { shared }) || (paneId === PRIMARY_FEED_ID ? shared?.(TARGET_KEY) : '') || '');
    const active = paneId === activePaneId;
    const mode = isSplitPaneTerminal(tree, paneId) ? 'terminal' : 'chat';
    let spaceId = '';
    if (address.startsWith('room://')) spaceId = address.slice('room://'.length).split('?')[0].split('#')[0];
    else if (address) spaceId = spaceByAddr.get(address) || '';
    const entry = { index: i + 1, paneId, address, spaceId, active, mode };
    panes.push(entry);
    byPaneId.set(paneId, entry);
    if (address) {
      if (!byAddress.has(address)) byAddress.set(address, []);
      byAddress.get(address).push(entry);
    }
    if (spaceId) {
      if (!bySpaceId.has(spaceId)) bySpaceId.set(spaceId, []);
      bySpaceId.get(spaceId).push(entry);
    }
  }
  return { splitCount, activePaneId, panes, byPaneId, byAddress, bySpaceId };
};

export const resolveFeedPaneAddress = (paneId, { shared, isSplit = false }) => {
  const id = paneId || PRIMARY_FEED_ID;
  const pinned = getPaneTarget(id, { shared });
  if (isSplit && pinned) return pinned;
  if (id !== PRIMARY_FEED_ID) return pinned || shared(TARGET_KEY) || '';
  return shared(TARGET_KEY) || pinned || '';
};

export const resolvePaneSessionTarget = (savedAddr, {
  allSpaces = [], allPanes = [], allAgents = [], liveTerminals = [],
  doriInfo = null, makeDoriTarget = null, resolveRoomForAddr = null,
} = {}) => {
  const addr = String(savedAddr || '').trim();
  if (!addr) return null;
  if (addr.startsWith('dori://')) {
    return doriInfo?.detected && makeDoriTarget
      ? { target: makeDoriTarget(doriInfo), channel: null, tabItems: [], subItems: [] }
      : null;
  }
  if (addr.startsWith('room://') && typeof resolveRoomForAddr === 'function') {
    const rm = resolveRoomForAddr(addr);
    if (!rm) return null;
    const sp = (allSpaces || []).find((s) => s.id === rm.spaceId) || null;
    const built = sp ? buildChannelItems(sp, allPanes, allAgents, liveTerminals) : { tabItems: [], subItems: [] };
    return { target: rm, channel: sp, tabItems: built.tabItems, subItems: built.subItems };
  }
  for (const sp of allSpaces || []) {
    const built = buildChannelItems(sp, allPanes, allAgents, liveTerminals);
    const hit = built.allItems.find((it) => it.address === addr);
    if (hit) return { target: hit, channel: sp, tabItems: built.tabItems, subItems: built.subItems };
  }
  const paneMap = new Map((allPanes || []).map((p) => [p.pane, p]));
  const liveTm = (liveTerminals || []).find((tm) => tm?.address === addr && tm.state === 'live') || null;
  const orphan = (allAgents || []).filter(isRealAgent).find((a) => a.address === addr);
  if (orphan) {
    const base = describeAgent(orphan, paneMap);
    const cwd = liveTm?.foreground?.cwd || base.cwd || liveTm?.cwd || null;
    return {
      target: {
        ...base, paneId: paneMap.has(orphan.pane) ? base.paneId : null, cwd,
        folder: shortPath(cwd) || base.folder, fgPid: liveTm?.foreground?.pid || null,
        createdMs: liveTm?.created_ms || null, tmAgent: liveTm?.agent || null, tmTemplate: liveTm?.template || null,
      },
      channel: null, tabItems: [], subItems: [],
    };
  }
  return liveTm ? { target: describeSubTerminal(liveTm, null), channel: null, tabItems: [], subItems: [] } : null;
};

export const pickAlternateSessionAddress = (usedAddresses, {
  allSpaces = [], allPanes = [], allAgents = [], liveTerminals = [],
} = {}) => {
  const used = new Set((usedAddresses || []).filter(Boolean));
  const candidates = [];
  for (const sp of allSpaces || []) {
    const { tabItems } = buildChannelItems(sp, allPanes, allAgents, liveTerminals);
    for (const it of tabItems) {
      if (it?.address && !used.has(it.address)) candidates.push(it);
    }
  }
  const agentHit = candidates.find((it) => it.isAgent);
  if (agentHit) return agentHit.address;
  if (candidates[0]) return candidates[0].address;
  for (const a of (allAgents || []).filter(isRealAgent)) {
    if (a?.address && !used.has(a.address)) return a.address;
  }
  for (const tm of liveTerminals || []) {
    if (tm?.state === 'live' && tm.address && !used.has(tm.address)) return tm.address;
  }
  return '';
};

export const resolveOwnFeedContext = ({
  role, paneId, layoutTree, shared, allSpaces, allPanes, allAgents, liveTerminals,
  doriInfo, doriHc, makeDoriTarget, resolveRoomForAddr, enrichDoriHcTarget, fallbackTarget,
}) => {
  if (role && role !== 'feed') return null;
  const id = paneId || PRIMARY_FEED_ID;
  const isSplit = hasFeedSplits(layoutTree);
  const saved = resolveFeedPaneAddress(id, { shared, isSplit });
  if (!isSplit || !saved) return null;
  const hit = resolvePaneSessionTarget(saved, { allSpaces, allPanes, allAgents, liveTerminals, doriInfo, makeDoriTarget, resolveRoomForAddr });
  if (!hit?.target) return null;
  return { ...hit, target: enrichDoriHcTarget(hit.target, doriHc, liveTerminals, doriInfo?.machine || null) || fallbackTarget?.() || null };
};
