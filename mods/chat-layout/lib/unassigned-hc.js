import { bareAddr, shortPath } from './format.js';
import { normalizeMachine } from './launcher.js';

const KNOWN_AGENT_RE = /^(?:antigravity|agy|claude(?:-code)?|codex|omo|pi|opencode|aider|gemini|cursor-agent)$/i;

export const isInternalHiddenTerminal = (tm) => {
  if (!tm || typeof tm !== 'object') return false;
  const labels = tm.labels && typeof tm.labels === 'object' ? tm.labels : null;
  if (!labels) return false;
  if (String(labels['herdr-chat.role'] || '').trim().toLowerCase() === 'host') return true;
  const isTrue = (v) => v === true || String(v || '').trim().toLowerCase() === 'true';
  return isTrue(labels['herdr-chat.hidden']) || isTrue(labels['dori.hidden']) || isTrue(labels['herdr.hidden']);
};

export const isUnassignedAgentTerminal = (tm) => {
  if (!tm || typeof tm !== 'object') return false;
  if (tm.program?.agent) return true;
  const app = String(tm.report?.app || tm.status?.app || '').trim();
  if (app && KNOWN_AGENT_RE.test(app)) return true;
  const ag = String(tm.agent || '').trim();
  if (ag && KNOWN_AGENT_RE.test(ag)) return true;
  const tpl = String(tm.template || '').trim();
  if (tpl && KNOWN_AGENT_RE.test(tpl.split('-')[0])) return true;
  const st = typeof tm.status === 'string' ? tm.status.trim() : String(tm.status?.state || '').trim();
  return Boolean(st && st !== 'exited' && st !== 'finished');
};

export const describeUnassignedTerminal = (tm) => {
  const addr = String(tm?.address || '').trim();
  const machine = addr.includes('/') ? normalizeMachine(addr.split('/')[0]) : null;
  const cwd = tm?.foreground?.cwd || tm?.cwd || null;
  const rawName = String(tm?.name || '').trim();
  const rawTitle = String(tm?.title || '').trim();
  const progName = String(tm?.program?.name || tm?.agent || tm?.template || '').trim();
  const displayName = rawName || (rawTitle && !/^[~/]|^[A-Za-z]:\\/.test(rawTitle) ? rawTitle : '') || progName || bareAddr(addr) || 'HC';
  const status = typeof tm?.status === 'string' ? tm.status : (tm?.status?.state || null);
  const isAgent = isUnassignedAgentTerminal(tm);
  return {
    address: addr,
    machine,
    cwd,
    fgPid: tm?.foreground?.pid || null,
    fgArgv: Array.isArray(tm?.foreground?.argv) ? tm.foreground.argv : (Array.isArray(tm?.argv) ? tm.argv : null),
    createdMs: tm?.created_ms || null,
    spaceId: '',
    tabId: null,
    paneId: null,
    parentAddress: null,
    name: displayName,
    tabLabel: `hc ${bareAddr(addr)}`,
    spaceName: displayName,
    folder: shortPath(cwd),
    branch: null,
    title: rawTitle || rawName || null,
    status: status || 'idle',
    seq: tm?.status_ms || 0,
    app: tm?.report?.app || tm?.status?.app || null,
    where: tm?.where || null,
    tmAgent: tm?.agent || null,
    tmTemplate: tm?.template || null,
    program: tm?.program || (progName ? { name: progName, agent: isAgent } : null),
    isAgent,
    isSubAgent: true,
    isUnassigned: true,
  };
};

export const collectUnassignedHcTerminals = ({
  liveTerminals = [],
  allPanes = [],
  allAgents = [],
  hiddenAddrs = new Set(),
} = {}) => {
  const paneTerms = new Set((allPanes || []).map((p) => p?.terminal).filter(Boolean));
  const placedAgents = new Set((allAgents || []).filter((a) => a?.address && (a.pane || a.space)).map((a) => a.address));
  const seen = new Set();
  const out = [];
  for (const tm of Array.isArray(liveTerminals) ? liveTerminals : []) {
    const addr = String(tm?.address || '').trim();
    if (!addr || seen.has(addr) || tm.state !== 'live') continue;
    if (tm.parent) continue;
    if (paneTerms.has(addr) || placedAgents.has(addr)) continue;
    if (hiddenAddrs?.has?.(addr) || isInternalHiddenTerminal(tm)) continue;
    seen.add(addr);
    const info = describeUnassignedTerminal(tm);
    const mach = info.machine;
    out.push({
      terminal: tm,
      info,
      address: addr,
      machine: mach,
      name: info.name,
      cwd: info.cwd || '',
      status: info.status,
      isAgent: info.isAgent,
      archiveKey: `${mach || 'local'}::unassigned::${addr}`,
    });
  }
  return out;
};

export const appendUnassignedSpaceRows = ({
  liveTerminals = [], allPanes = [], allAgents = [], hiddenAddrs = new Set(),
  archivedSet = new Set(), query = '', ensureMachine,
}) => {
  const q = String(query || '').trim().toLowerCase();
  let added = 0;
  for (const u of collectUnassignedHcTerminals({ liveTerminals, allPanes, allAgents, hiddenAddrs })) {
    if (archivedSet.has(u.archiveKey)) continue;
    const hay = `${u.name} ${u.address} ${u.cwd} ${u.terminal?.agent || ''} ${u.machine || 'local'}`.toLowerCase();
    if (q && !hay.includes(q)) continue;
    const grp = ensureMachine(u.machine);
    grp.spaces.push({
      space: null, id: `hc:${u.address}`, machine: u.machine, name: u.name, cwd: u.cwd, branch: '', gitTail: '',
      isWorktree: false, isUnassigned: true, isUnassignedAgent: u.isAgent, unassignedAddress: u.address,
      unassignedTerminal: u.terminal, active: false, status: u.status, agentCount: u.isAgent ? 1 : 0,
      agents: u.isAgent ? [u.info] : [], primaryAgent: u.info, panes: [], archiveKey: u.archiveKey,
    });
    added += 1;
  }
  return added;
};

export const mergeUnassignedAgents = ({ chatAgents = [], liveTerminals = [], paneMap = new Map(), hiddenAddrs = new Set() }) => {
  const listed = new Set(chatAgents.map((a) => a?.address).filter(Boolean));
  const extra = collectUnassignedHcTerminals({ liveTerminals, allPanes: [...paneMap.values()], allAgents: chatAgents, hiddenAddrs })
    .filter((u) => u.isAgent && !listed.has(u.address))
    .map((u) => ({ ...u.info, space: `hc:${u.address}`, space_name: u.name, pane: null, pinned: false }));
  return extra.length ? [...chatAgents, ...extra] : chatAgents;
};

export const appendUnassignedOrphanAgents = ({ liveTerminals = [], allPanes = [], allAgents = [], hiddenAddrs = new Set(), coveredAddrs = new Set(), ensureGroup }) => {
  for (const u of collectUnassignedHcTerminals({ liveTerminals, allPanes, allAgents, hiddenAddrs })) {
    if (!u.isAgent || coveredAddrs.has(u.address)) continue;
    coveredAddrs.add(u.address);
    const mg = ensureGroup(u.machine);
    mg.orphanAgents.push({ info: u.info, children: [] });
    mg.sessionCount += 1;
    if (u.info.status === 'blocked') mg.blockedCount += 1;
  }
};
