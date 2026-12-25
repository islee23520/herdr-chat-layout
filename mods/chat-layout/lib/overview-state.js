import {
  filterArtifactItems, filterSubagentItems, filterSwarmState, filterTodoItems,
} from './artifact-state.js';
import { summarizeDagOverview } from './dag-layout.js';
import { summarizeGitOverview } from './git-state.js';

export const isSectionCollapsed = (view, key, searching = false) =>
  !searching && Boolean(view?.rsCollapsed?.has?.(key));

export const toggleSectionCollapsed = (view, key) => {
  if (!view || !key) return false;
  const set = view.rsCollapsed || (view.rsCollapsed = new Set());
  if (set.has(key)) { set.delete(key); return false; }
  set.add(key);
  return true;
};

export const filterConfigFields = (fields = [], query = '') => {
  const list = Array.isArray(fields) ? fields : [];
  const q = String(query || '').trim().toLowerCase();
  if (!q) return list;
  return list.filter((f) =>
    [f?.section, f?.label, f?.key, f?.value, ...(Array.isArray(f?.options) ? f.options : [])]
      .filter((x) => x !== undefined && x !== null).join(' ').toLowerCase().includes(q)
  );
};

export const buildOverviewSummary = ({
  artItems = [], insp = {}, query = '', artFilter = 'all', configFields = [], gitData = null, dagData = null, limits = {},
} = {}) => {
  const q = String(query || '').trim();
  const qLow = q.toLowerCase();
  const searching = Boolean(q);
  const maxTodos = limits.todos ?? 8;
  const maxLiveSubs = limits.liveSubs ?? 6;
  const maxRecentSubs = limits.recentSubs ?? 4;
  const maxSwarmMembers = limits.swarmMembers ?? 8;
  const maxSwarmBoard = limits.swarmBoard ?? 4;
  const maxArtifacts = limits.artifacts ?? 10;

  const cfgFiltered = filterConfigFields(configFields, q);
  const goalMatch = Boolean(insp?.goal && (!searching || `${insp.goal.id || ''} ${insp.goal.title || ''}`.toLowerCase().includes(qLow)));
  const planMatch = Boolean(insp?.plan && (!searching || String(insp.plan.name || '').toLowerCase().includes(qLow)));
  const todosFiltered = filterTodoItems(insp?.todos || [], q);
  const allLiveSubs = [...(insp?.liveSubagents || []), ...(insp?.hcLanes || [])];
  const liveSubsFiltered = filterSubagentItems(allLiveSubs, q);
  const recentSubsFiltered = filterSubagentItems(insp?.recentSubagents || [], q);
  const showSwarm = insp?.provider === 'agy' || Boolean(insp?.swarm);
  const swFiltered = insp?.swarm ? filterSwarmState(insp.swarm, q) : null;
  const swBoardDesc = swFiltered ? [...(swFiltered.recentBoard || [])].reverse() : [];
  const artFiltered = filterArtifactItems(artItems, q, artFilter);
  const dagSummary = summarizeDagOverview(dagData, insp?.dags || [], q, insp?.swarm || null);
  const gitSummary = summarizeGitOverview(gitData, q);

  const hasConfigMatch = cfgFiltered.length > 0;
  const hasTodoMatch = goalMatch || planMatch || todosFiltered.length > 0;
  const hasSubMatch = liveSubsFiltered.length > 0 || recentSubsFiltered.length > 0;
  const hasSwarmMatch = Boolean(swFiltered && swFiltered.matchCount > 0);
  const hasDagMatch = Boolean(dagSummary.hasActivity && dagSummary.hasMatch);
  const hasArtMatch = artFiltered.length > 0;
  const hasGitMatch = Boolean(gitSummary.isRepo && gitSummary.hasMatch);

  return {
    searching,
    excludedTabs: ['diff'],
    hasAnyMatch: !searching || hasConfigMatch || hasTodoMatch || hasSubMatch || hasSwarmMatch || hasDagMatch || hasArtMatch || hasGitMatch,
    config: {
      visible: !searching ? insp?.provider !== 'generic' : hasConfigMatch,
      fields: cfgFiltered,
      total: cfgFiltered.length,
    },
    todos: {
      visible: !searching || hasTodoMatch,
      goal: (!searching || goalMatch) ? (insp?.goal || null) : null,
      plan: (!searching || planMatch) ? (insp?.plan || null) : null,
      items: todosFiltered.slice(0, maxTodos),
      total: todosFiltered.length,
      allTotal: insp?.todoTotal ?? (insp?.todos?.length || 0),
      done: insp?.todoDone ?? 0,
    },
    subagents: {
      visible: !searching || hasSubMatch,
      live: liveSubsFiltered.slice(0, maxLiveSubs),
      liveTotal: liveSubsFiltered.length,
      allLiveTotal: allLiveSubs.length,
      recent: recentSubsFiltered.slice(0, maxRecentSubs),
      recentTotal: recentSubsFiltered.length,
    },
    swarm: {
      visible: showSwarm && (!searching || hasSwarmMatch),
      state: swFiltered,
      members: (swFiltered?.members || []).slice(0, maxSwarmMembers),
      membersTotal: swFiltered?.members?.length || 0,
      board: swBoardDesc.slice(0, maxSwarmBoard),
      boardTotal: swFiltered?.boardTotal || swBoardDesc.length,
      matchCount: swFiltered?.matchCount || 0,
    },
    dag: {
      visible: !searching ? Boolean(insp?.cwd || insp?.folder || insp?.convId || dagSummary.hasActivity) : hasDagMatch,
      ...dagSummary,
    },
    git: {
      visible: !searching ? Boolean(insp?.cwd || insp?.folder) : hasGitMatch,
      ...gitSummary,
    },
    artifacts: {
      visible: !searching || hasArtMatch,
      items: artFiltered.slice(0, maxArtifacts),
      total: artFiltered.length,
      allTotal: Array.isArray(artItems) ? artItems.length : 0,
    },
  };
};

export const computeTopBarChrome = ({
  win = null, trafficLights = null, zoom = 1, basePad = 12,
} = {}) => {
  const platform = String(win?.platform || '');
  const isMac = platform === 'macos';
  const isWindows = platform === 'windows';
  const safeZoom = Number(zoom) > 0 && Number.isFinite(Number(zoom)) ? Number(zoom) : 1;
  const hasTrafficLights = Boolean(isMac && win?.titlebar === 'none' && !win?.fullscreen);
  const lightX = Array.isArray(trafficLights) && Number.isFinite(Number(trafficLights[0]))
    ? Number(trafficLights[0])
    : 12;
  const padLeft = hasTrafficLights
    ? Math.max(basePad, Math.ceil((lightX + 68) / safeZoom))
    : basePad;
  const showWindowButtons = Boolean(!isMac && win?.buttons);
  return {
    platform,
    isMac,
    isWindows,
    hasTrafficLights,
    padLeft,
    padRight: showWindowButtons ? 6 : basePad,
    showWindowButtons,
    maximized: Boolean(win?.maximized),
    paletteHint: isMac ? '⌘⇧P' : 'Ctrl+Shift+P',
  };
};
