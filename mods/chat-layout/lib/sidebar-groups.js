import {
  buildChannelItems, collectLiveChildren, describeAgent, describeSubTerminal, hasLiveAnchoredParent, isRealAgent,
} from './channels.js';
import { classifySpaceVisibility, collectDoriManagedAddresses } from './dori-visibility.js';
import { appendUnassignedOrphanAgents } from './unassigned-hc.js';
import { shortPath } from './format.js';
import { buildMachineOptions, machineKey, normalizeMachine } from './launcher.js';

export const COMPACT_SIDEBAR_PX = 155;
export const effectiveSidebarWidth = (rawWidth, zoom = 1) => {
  const w = Number(rawWidth) || 0;
  const k = Number(zoom);
  return w > 0 ? Math.round(w / (k > 0 && Number.isFinite(k) ? k : 1)) : 0;
};
export const isCompactSidebar = (width, zoom = 1) => {
  const w = effectiveSidebarWidth(width, zoom);
  return Boolean(w > 0 && w < COMPACT_SIDEBAR_PX);
};

export const syncMeasuredWidth = (view, key, rawWidth, zoom = 1, cx = null) => {
  const w = effectiveSidebarWidth(rawWidth, zoom);
  if (!view || w <= 0) return false;
  if (Math.abs((view[key] || 0) - w) < 4) return false;
  view[key] = w;
  cx?.notify?.();
  return true;
};

export const agentMachine = (address) => {
  const s = String(address || '');
  return s.includes('/') ? s.split('/')[0] : null;
};

export const summarizeSpaceStatus = (space, tabItems = [], subItems = []) => {
  const all = [...tabItems, ...subItems];
  const workingCount = all.filter((it) => it.status === 'working').length;
  const blockedCount = all.filter((it) => it.status === 'blocked').length;
  const agentCount = all.filter((it) => it.isAgent).length;
  const aggStatus = (blockedCount > 0 || space?.status === 'blocked')
    ? 'blocked'
    : (workingCount > 0 ? 'working' : (agentCount > 0 ? 'done' : 'idle'));
  const activeTab = (space?.tabs || []).find((tb) => tb.active);
  const primaryItem = all.find((it) => it.status === 'blocked')
    || (activeTab && tabItems.find((it) => it.tabId === activeTab.id))
    || tabItems.find((it) => it.isAgent)
    || tabItems[0]
    || null;
  return { workingCount, blockedCount, agentCount, aggStatus, primaryItem };
};

export const normWorkspacePath = (raw) => {
  let s = String(raw || '').trim().replace(/\\/g, '/');
  if (!s) return '';
  if (s.length > 1 && !/^[A-Za-z]:\/$/.test(s)) s = s.replace(/\/+$/, '');
  if (/^[A-Za-z]:\//.test(s)) s = `${s[0].toLowerCase()}${s.slice(1)}`;
  return s;
};

const wsBaseLabel = (rawCwd, fallback) => {
  const sp = shortPath(rawCwd);
  if (sp) return sp;
  const n = normWorkspacePath(rawCwd);
  if (!n) return String(fallback || 'workspace');
  const parts = n.split('/').filter(Boolean);
  return parts[parts.length - 1] || n;
};

const wsParentTail = (rawCwd, fallback) => {
  const n = normWorkspacePath(rawCwd).replace(/\/+$/, '');
  const parts = n.split('/').filter(Boolean);
  return parts.length >= 2 ? `${parts[parts.length - 2]}/${parts[parts.length - 1]}` : wsBaseLabel(rawCwd, fallback);
};

export const splitSpaceWorkspaces = (space, tabItems = [], subItems = []) => {
  const tabs = Array.isArray(tabItems) ? tabItems : [], subs = Array.isArray(subItems) ? subItems : [];
  const agentTabs = tabs.filter((it) => it?.isAgent);
  const distinct = new Set();
  for (const it of agentTabs) { const k = normWorkspacePath(it?.cwd); if (k) distinct.add(k); }
  if (distinct.size <= 1) {
    return [{ key: space?.id || 'ws', isSingle: true, label: String(space?.name || ''), cwd: agentTabs[0]?.cwd || tabs[0]?.cwd || space?.folder || '', space, tabItems: tabs, subItems: subs, summary: summarizeSpaceStatus(space, tabs, subs) }];
  }
  const fbKey = normWorkspacePath(space?.folder) || '__default__', byKey = new Map(), { byParent, ungrouped } = partitionSubItems(agentTabs, subs);
  for (const it of agentTabs) {
    const rawCwd = String(it?.cwd || space?.folder || '').trim(), key = normWorkspacePath(it?.cwd) || fbKey;
    if (!byKey.has(key)) byKey.set(key, { key, rawCwd, tabItems: [], subItems: [] });
    const g = byKey.get(key);
    g.tabItems.push(it);
    for (const ch of (byParent.get(it.address) || [])) g.subItems.push(ch);
  }
  const groups = [...byKey.values()];
  if (ungrouped.length > 0 && groups.length > 0) groups[0].subItems.push(...ungrouped);
  const counts = new Map();
  for (const g of groups) { g.label = wsBaseLabel(g.rawCwd, space?.name); counts.set(g.label, (counts.get(g.label) || 0) + 1); }
  return groups.map((g) => ({
    key: `${space?.id || 'sp'}::${g.key}`, isSingle: false,
    label: (counts.get(g.label) || 0) > 1 ? wsParentTail(g.rawCwd, space?.name) : g.label,
    cwd: g.rawCwd, space, tabItems: g.tabItems, subItems: g.subItems,
    summary: summarizeSpaceStatus(space, g.tabItems, g.subItems),
  }));
};

export const groupSessionsByMachine = ({
  machineList = [], spaceList = [], allPanes = [], allAgents = [], liveTerminals = [],
  doriInfo = null, doriHcData = null, hiddenAddrs = null,
} = {}) => {
  const hidden = hiddenAddrs || collectDoriManagedAddresses({ doriInfo, hcData: doriHcData, liveTerminals, machineList });
  const baseMachines = buildMachineOptions(machineList);
  const byId = new Map();
  for (const m of baseMachines) {
    byId.set(m.id, {
      id: m.id,
      name: m.name,
      label: m.name === null ? 'This machine' : m.name,
      ready: m.ready,
      status: m.status,
      spaces: [],
      shellSpaces: [],
      orphanAgents: [],
      sessionCount: 0,
      blockedCount: 0,
    });
  }

  const ensureGroup = (rawName) => {
    const norm = normalizeMachine(rawName);
    const id = machineKey(norm);
    if (!byId.has(id)) {
      byId.set(id, {
        id,
        name: norm,
        label: norm === null ? 'This machine' : norm,
        ready: true,
        status: 'ready',
        spaces: [],
        shellSpaces: [],
        orphanAgents: [],
        sessionCount: 0,
        blockedCount: 0,
      });
    }
    return byId.get(id);
  };

  const coveredAddrs = new Set();
  const spaces = Array.isArray(spaceList) ? spaceList : [];
  for (const sp of spaces) {
    const mg = ensureGroup(sp?.machine);
    const rawItems = buildChannelItems(sp, allPanes, allAgents, liveTerminals);
    for (const it of [...rawItems.tabItems, ...rawItems.subItems]) coveredAddrs.add(it.address);
    const vis = classifySpaceVisibility({ tabItems: rawItems.tabItems, subItems: rawItems.subItems, hiddenAddrs: hidden });
    if (vis.hidden) continue;
    const { tabItems, subItems } = vis;
    for (const it of tabItems) {
      if (it.isAgent) mg.sessionCount += 1;
      if (it.status === 'blocked') mg.blockedCount += 1;
    }
    for (const sub of subItems) {
      if (sub.status === 'blocked') mg.blockedCount += 1;
    }
    const summary = summarizeSpaceStatus(sp, tabItems, subItems);
    if (summary.agentCount > 0) {
      const workspaces = splitSpaceWorkspaces(sp, tabItems, subItems);
      mg.spaces.push({ space: sp, tabItems, subItems, workspaces, summary });
    } else {
      mg.shellSpaces.push({ space: sp, tabItems, subItems, workspaces: [], summary });
    }
  }

  const paneMap = new Map((allPanes || []).map((p) => [p.pane, p])), termByAddr = new Map((liveTerminals || []).map((tm) => [tm.address, tm]));
  const paneTermSet = new Set((allPanes || []).map((p) => p?.terminal).filter(Boolean)), agentAddrSet = new Set((allAgents || []).filter(isRealAgent).map((a) => a?.address).filter(Boolean));
  const seenOrphanSub = new Set();
  for (const a of (allAgents || []).filter(isRealAgent)) {
    if (!a?.address || coveredAddrs.has(a.address) || hidden.has(a.address) || hasLiveAnchoredParent(a.address, termByAddr, paneTermSet, agentAddrSet)) continue;
    coveredAddrs.add(a.address);
    const mg = ensureGroup(agentMachine(a.address));
    const info = describeAgent(a, paneMap);
    const children = collectLiveChildren(a.address, liveTerminals || [], seenOrphanSub)
      .filter((tm) => !hidden.has(tm.address))
      .map((tm) => describeSubTerminal(tm, info));
    mg.orphanAgents.push({ info, children });
    mg.sessionCount += 1;
    if (info.status === 'blocked') mg.blockedCount += 1;
    for (const ch of children) {
      if (ch.status === 'blocked') mg.blockedCount += 1;
    }
  }

  appendUnassignedOrphanAgents({ liveTerminals, allPanes, allAgents, hiddenAddrs: hidden, coveredAddrs, ensureGroup });

  return [...byId.values()].sort((a, b) => {
    if (a.name === null && b.name !== null) return -1;
    if (b.name === null && a.name !== null) return 1;
    const aHas = a.sessionCount > 0 || a.spaces.length > 0;
    const bHas = b.sessionCount > 0 || b.spaces.length > 0;
    if (aHas !== bHas) return aHas ? -1 : 1;
    if (a.ready !== b.ready) return a.ready ? -1 : 1;
    return a.label.localeCompare(b.label);
  });
};

export const isCollapsed = (map, key, defaultCollapsed = false) =>
  (map?.has?.(key) ? Boolean(map.get(key)) : Boolean(defaultCollapsed));

export const toggleCollapsed = (map, key, defaultCollapsed = false) => {
  const next = !isCollapsed(map, key, defaultCollapsed);
  if (map?.set) map.set(key, next);
  return next;
};

export const partitionSubItems = (tabItems = [], subItems = []) => {
  const tabAddrs = new Set((tabItems || []).map((t) => t?.address).filter(Boolean));
  const subByAddr = new Map();
  for (const s of subItems || []) {
    if (s?.address) subByAddr.set(s.address, s);
  }
  const byParent = new Map();
  const ungrouped = [];
  for (const s of subItems || []) {
    let root = s?.parentAddress || null;
    const seen = new Set();
    while (root && !tabAddrs.has(root) && subByAddr.has(root) && !seen.has(root)) {
      seen.add(root);
      root = subByAddr.get(root)?.parentAddress || null;
    }
    if (root && tabAddrs.has(root)) {
      if (!byParent.has(root)) byParent.set(root, []);
      byParent.get(root).push(s);
    } else {
      ungrouped.push(s);
    }
  }
  return { byParent, ungrouped };
};

const normQ = (q) => String(q || '').trim().toLowerCase();
const hitAny = (q, vals) => vals.some((v) => v && String(v).toLowerCase().includes(q));

export const matchesDoriSearch = (doriTarget, query) => {
  const q = normQ(query);
  if (!q) return Boolean(doriTarget);
  if (!doriTarget) return false;
  return hitAny(q, ['dori', '도리', doriTarget.name, doriTarget.machine, doriTarget.address]);
};

export const filterSidebarGroups = (machineGroups = [], query = '') => {
  const q = normQ(query);
  if (!q) return { groups: machineGroups, active: false };
  const out = [];
  for (const mg of machineGroups) {
    const machineHit = hitAny(q, [mg.label, mg.name]);
    if (machineHit) {
      out.push(mg);
      continue;
    }
    const spaces = (mg.spaces || []).filter(({ space, tabItems, subItems }) =>
      hitAny(q, [space?.name, space?.folder])
      || (tabItems || []).some((it) => hitAny(q, [it.name, it.address, it.folder, it.branch, it.tabLabel, it.program?.name]))
      || (subItems || []).some((it) => hitAny(q, [it.name, it.address, it.title]))
    );
    const orphanAgents = (mg.orphanAgents || []).filter(({ info, children }) =>
      hitAny(q, [info?.name, info?.address, info?.folder, info?.branch, info?.program?.name])
      || (children || []).some((ch) => hitAny(q, [ch.name, ch.address, ch.title]))
    );
    if (spaces.length > 0 || orphanAgents.length > 0) {
      out.push({ ...mg, spaces, orphanAgents });
    }
  }
  return { groups: out, active: true };
};

export { groupSessionsByProject } from './sidebar-archive.js';
