import { shortPath } from './format.js';
import { describeUnassignedTerminal } from './unassigned-hc.js';

export const TARGET_KEY = 'chat-layout.target';
export const TARGET_SET_AT_KEY = 'chat-layout.target-set-at';
export const markExplicitTarget = (addr, setSharedFn) => {
  if (addr && typeof setSharedFn === 'function') setSharedFn(TARGET_SET_AT_KEY, { addr: String(addr), at: Date.now() });
};
export const isExplicitTargetFresh = (meta, addr, now = Date.now()) =>
  Boolean(addr && meta?.addr === addr && (now - (Number(meta.at) || 0)) < 2500);
export const APPEARANCE_KEY = 'chat-layout.appearance';
export const VIEW_MODE_KEY = 'chat-layout.view-mode';
export const ARTIFACT_KEY = 'chat-layout.artifact';
export const FEED_ARTIFACT_KEY = 'chat-layout:feed-artifact';
export const ARTIFACT_LIST_KEY = 'chat-layout.artifact-list';
export const SIDEBAR_PANEL_KEY = 'chat-layout:side-panel';
export const INSPECTOR_DATA_KEY = 'chat-layout:inspector-data';
export const REFRESH_PULSE_KEY = 'chat-layout:refresh-pulse';
export const DEFAULT_AGENT_KEY = 'chat-layout.default-agent', VERBOSE_KEY = 'chat-layout.verbose', NOTIFICATIONS_KEY = 'chat-layout.notifications', SOUNDS_KEY = 'chat-layout.sounds';
export const DORI_FEED_KEY = 'chat-layout.dori-feed', DORI_ACTION_KEY = 'chat-layout.dori-action', DORI_HC_SENT_KEY = 'chat-layout.dori-hc-sent';
export const COMPOSER_INSERT_KEY = 'chat-layout.composer-insert', SIDEBAR_STATE_KEY = 'chat-layout.sidebar-state', WORKSPACE_SYNC_KEY = 'chat-layout:workspace-sync';

const GUI_CONFIG_CMD_RE = /^\/(?:model|models|config|settings|approvals|permissions|effort|thinking)$/i;

export const isGuiConfigCommand = (rawCmd) => GUI_CONFIG_CMD_RE.test(String(rawCmd || '').trim());

export const resolveVerboseMode = (val) => (typeof val === 'boolean' ? val : true);

export const resolveViewMode = (val) => (val === 'terminal' ? 'terminal' : (val === 'split' ? 'split' : 'chat'));

export const resolveTargetMachine = (target) => {
  if (!target) return null;
  if (target.machine) return target.machine;
  const addr = String(target.address || '');
  if (addr.startsWith('dori://') || addr.startsWith('room://')) return null;
  return addr.includes('/') ? addr.split('/')[0] : null;
};

export const shouldTriggerTargetSync = ({ activeAddr, lastRenderedAddr, pulse, lastPulseSeq }) => {
  const switched = Boolean(activeAddr && activeAddr !== lastRenderedAddr);
  const pulsed = Boolean(pulse?.seq && pulse.seq !== lastPulseSeq && (!pulse.addr || pulse.addr === activeAddr));
  return {
    switched,
    pulsed,
    focus: Boolean(pulsed && pulse?.focus),
    nextPulseSeq: pulsed ? pulse.seq : (lastPulseSeq || 0),
  };
};

export const findNode = (node, id) => {
  if (!node || typeof node !== 'object') return null;
  if (node.id === id) return node;
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      const hit = findNode(child, id);
      if (hit) return hit;
    }
  }
  return null;
};

export const isRealAgent = (a) => Boolean(a?.program?.agent);

export const wantsTerminalView = (item, viewMode = 'chat') => {
  if (!item || item.isDori || item.isRoom || item.isSubAgent || item.paneId === null) return false;
  return resolveViewMode(viewMode) === 'terminal';
};

export const wantsSplitChatTerminal = (item, viewMode = 'chat') => {
  if (!item || item.isDori || item.isRoom || item.isSubAgent || item.paneId === null) return false;
  return resolveViewMode(viewMode) === 'split';
};

export const describeAgent = (a, paneMap) => {
  const p = paneMap.get(a.pane);
  const name = a.pane_name || a.program?.name || 'Agent';
  const sameTab = a.tab_name && a.program?.name && a.tab_name.toLowerCase() === a.program.name.toLowerCase();
  const tabLabel = a.tab_name && !sameTab ? a.tab_name : `tab #${a.tab_index}`;
  const rawTitle = (a.title || '').trim();
  const title = rawTitle
    && rawTitle.toLowerCase() !== (a.program?.name || '').toLowerCase()
    && rawTitle.toLowerCase() !== (a.tab_name || '').toLowerCase()
    ? rawTitle
    : null;
  return {
    address: a.address,
    machine: a.address?.includes('/') ? a.address.split('/')[0] : null,
    cwd: p?.cwd || null,
    spaceId: a.space,
    tabId: a.tab,
    paneId: a.pane,
    name,
    tabLabel,
    spaceName: a.space_name || '',
    folder: shortPath(p?.cwd),
    branch: p?.branch || null,
    title,
    status: a.status,
    seq: a.seq,
    app: a.app || null,
    program: a.program,
    isAgent: Boolean(a.program?.agent),
    isSubAgent: false,
  };
};

export const describePane = (p, channel, tb, agentByTerm) => {
  const a = p.terminal ? agentByTerm.get(p.terminal) : null;
  if (a) return describeAgent(a, new Map([[p.pane, p]]));
  const name = p.name || p.program?.name || 'Terminal';
  const sameTab = tb?.name && p.program?.name && tb.name.toLowerCase() === p.program.name.toLowerCase();
  const tabLabel = tb?.name && !sameTab ? shortPath(tb.name) : `tab #${tb?.index ?? 1}`;
  const rawTitle = (p.title || '').trim();
  const title = rawTitle && rawTitle.toLowerCase() !== name.toLowerCase() ? rawTitle : null;
  return {
    address: p.terminal,
    machine: p.terminal?.includes('/') ? p.terminal.split('/')[0] : null,
    cwd: p.cwd || null,
    spaceId: channel?.id || '',
    tabId: tb?.id || p.tab,
    paneId: p.pane,
    name,
    tabLabel,
    spaceName: channel?.name || '',
    folder: shortPath(p.cwd),
    branch: p.branch || null,
    title,
    status: p.status,
    seq: 0,
    program: p.program,
    isAgent: Boolean(p.program?.agent),
    isSubAgent: false,
  };
};

export const describeSubTerminal = (tm, parentItem) => {
  const cwd = tm.foreground?.cwd || tm.cwd || parentItem?.cwd || null;
  return {
    address: tm.address,
    machine: tm.address?.includes('/') ? tm.address.split('/')[0] : null,
    cwd,
    fgPid: tm.foreground?.pid || null,
    fgArgv: Array.isArray(tm.foreground?.argv) ? tm.foreground.argv : (Array.isArray(tm.argv) ? tm.argv : null),
    createdMs: tm.created_ms || null,
    spaceId: parentItem?.spaceId || '',
    tabId: parentItem?.tabId || null,
    paneId: null,
    parentAddress: tm.parent || parentItem?.address || null,
    name: tm.name || tm.program?.name || 'Sub-agent',
    tabLabel: `sub of ${parentItem?.address || tm.parent || ''}`,
    spaceName: parentItem?.spaceName || '',
    folder: shortPath(cwd),
    branch: null,
    title: (tm.title || '').trim() || null,
    status: typeof tm.status === 'string' ? tm.status : (tm.status?.state || null),
    seq: tm.status_ms || 0,
    app: tm.report?.app || tm.status?.app || null,
    where: tm.where || null,
    tmAgent: tm.agent || null,
    tmTemplate: tm.template || null,
    program: tm.program || null,
    isAgent: Boolean(tm.program?.agent || tm.status || tm.agent),
    isSubAgent: true,
  };
};

export const hasLiveAnchoredParent = (address, termByAddr, paneTermSet, agentAddrSet) => {
  if (!address || !termByAddr) return false;
  const seen = new Set([address]);
  let cur = termByAddr.get(address)?.parent || null;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    if (!termByAddr.has(cur)) return false;
    if (paneTermSet?.has(cur) || agentAddrSet?.has(cur)) return true;
    cur = termByAddr.get(cur)?.parent || null;
  }
  return false;
};

export const filterNavigableAgents = (allAgents = [], allPanes = [], liveTerminals = []) => {
  const termByAddr = new Map((liveTerminals || []).map((tm) => [tm.address, tm]));
  const real = (allAgents || []).filter((a) => isRealAgent(a) && (termByAddr.size === 0 || termByAddr.has(a?.address)));
  const paneTermSet = new Set((allPanes || []).map((p) => p?.terminal).filter(Boolean));
  const agentAddrSet = new Set(real.map((a) => a?.address).filter(Boolean));
  return real.filter((a) => !hasLiveAnchoredParent(a?.address, termByAddr, paneTermSet, agentAddrSet));
};

export const collectLiveChildren = (parentAddr, liveTerminals, seen = new Set()) => {
  const out = [];
  for (const tm of liveTerminals) {
    if (!tm?.address || seen.has(tm.address)) continue;
    if (tm.parent === parentAddr) {
      seen.add(tm.address);
      out.push(tm);
      for (const g of collectLiveChildren(tm.address, liveTerminals, seen)) out.push(g);
    }
  }
  return out;
};

export const buildChannelItems = (channel, allPanes, allAgents, liveTerminals) => {
  if (!channel) return { tabItems: [], subItems: [], allItems: [] };
  const agentByTerm = new Map(allAgents.map((a) => [a.address, a]));
  const termByAddr = new Map(liveTerminals.map((tm) => [tm.address, tm]));
  const paneTermSet = new Set(allPanes.map((p) => p?.terminal).filter(Boolean));
  const agentAddrSet = new Set(allAgents.filter(isRealAgent).map((a) => a?.address).filter(Boolean));
  const tabItems = [];
  const subItems = [];
  const seenSub = new Set();

  for (const tb of channel.tabs || []) {
    const tPanes = allPanes.filter((p) => p.tab === tb.id && p.terminal);
    for (const p of tPanes) {
      if (hasLiveAnchoredParent(p.terminal, termByAddr, paneTermSet, agentAddrSet)) continue;
      const item = describePane(p, channel, tb, agentByTerm);
      const tm = termByAddr.get(item.address);
      const liveCwd = tm?.foreground?.cwd || item.cwd || tm?.cwd || null;
      item.cwd = liveCwd;
      item.folder = shortPath(liveCwd);
      item.fgPid = tm?.foreground?.pid || null;
      item.fgArgv = Array.isArray(tm?.foreground?.argv) ? tm.foreground.argv : (Array.isArray(tm?.argv) ? tm.argv : null);
      item.createdMs = tm?.created_ms || null;
      item.tmAgent = tm?.agent || null;
      item.tmTemplate = tm?.template || null;
      item.statusApp = tm?.status?.app || item.statusApp || null;
      item.where = tm?.where || item.where || null;
      const children = collectLiveChildren(item.address, liveTerminals, seenSub);
      item.subCount = children.length;
      tabItems.push(item);
      for (const ch of children) subItems.push(describeSubTerminal(ch, item));
    }
  }
  return { tabItems, subItems, allItems: [...tabItems, ...subItems] };
};

export const resolveTargetItem = (channel, allItems, savedAddr, focusedTerm, opts = {}) => {
  if (!channel || allItems.length === 0) return null;
  const activeTab = (channel.tabs || []).find((tb) => tb.active);
  if (typeof savedAddr === 'string') {
    const picked = allItems.find((it) => it.address === savedAddr);
    if (picked && (opts?.preferSaved || picked.isSubAgent || !activeTab || picked.tabId === activeTab.id)) return picked;
  }
  if (focusedTerm) {
    const focusedItem = allItems.find((it) => it.address === focusedTerm);
    if (focusedItem && (!activeTab || focusedItem.isSubAgent || focusedItem.tabId === activeTab.id)) return focusedItem;
  }
  if (activeTab) {
    const tabItem = allItems.find((it) => !it.isSubAgent && it.tabId === activeTab.id);
    if (tabItem) return tabItem;
  }
  return allItems.find((it) => it.status === 'blocked')
    || allItems.find((it) => it.isAgent)
    || allItems[0];
};

export const resolveActiveTarget = (channel, allItems, allAgents, paneMap, savedAddr, doriInfo, focusedTerm, makeDoriFn, liveTerminals = [], roomResolver = null, opts = {}) => {
  if (typeof savedAddr === 'string' && savedAddr.startsWith('dori://') && doriInfo?.detected && makeDoriFn) return makeDoriFn(doriInfo);
  if (typeof savedAddr === 'string' && savedAddr.startsWith('room://') && typeof roomResolver === 'function') { const rm = roomResolver(savedAddr); if (rm) return rm; }
  if (typeof savedAddr === 'string' && savedAddr && !allItems.some((it) => it.address === savedAddr)) {
    const liveTm = (liveTerminals || []).find((tm) => tm?.address === savedAddr && tm.state === 'live') || null;
    const matchedAgent = (allAgents || []).filter(isRealAgent).find((a) => a.address === savedAddr);
    if (matchedAgent && (opts?.preferSaved || (!matchedAgent.space && (!matchedAgent.pane || !paneMap?.has(matchedAgent.pane))))) {
      const base = describeAgent(matchedAgent, paneMap || new Map()), cwd = liveTm?.foreground?.cwd || base.cwd || liveTm?.cwd || null;
      return { ...base, paneId: paneMap?.has(matchedAgent.pane) ? base.paneId : null, cwd, folder: shortPath(cwd) || base.folder, fgPid: liveTm?.foreground?.pid || null, fgArgv: Array.isArray(liveTm?.foreground?.argv) ? liveTm.foreground.argv : (Array.isArray(liveTm?.argv) ? liveTm.argv : null), createdMs: liveTm?.created_ms || null, tmAgent: liveTm?.agent || null, tmTemplate: liveTm?.template || null };
    }
    if (liveTm) return liveTm.parent ? describeSubTerminal(liveTm, null) : describeUnassignedTerminal(liveTm);
  }
  return resolveTargetItem(channel, allItems, savedAddr, focusedTerm, opts);
};
