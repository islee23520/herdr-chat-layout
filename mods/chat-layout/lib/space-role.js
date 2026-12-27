import { resolveParentAddress } from './dori-visibility.js';

const machineFromAddr = (addr) => {
  const s = String(addr || '').trim();
  const idx = s.indexOf('/');
  return idx > 0 ? s.slice(0, idx) : null;
};

const cleanName = (raw) => String(raw || '').trim().replace(/^#+\s*/, '');

export const classifySpaceRole = ({
  space = null,
  spacePanes = [],
  spaceAgents = [],
  allAgentAddrs = new Set(),
  termByAddr = new Map(),
  parentIdx = null,
  spaceById = new Map(),
  paneByTerminal = new Map(),
  hiddenAddrs = new Set(),
} = {}) => {
  const agents = Array.isArray(spaceAgents) ? spaceAgents : [];
  const panes = Array.isArray(spacePanes) ? spacePanes : [];
  const agentAddrs = new Set(agents.map((a) => a?.address).filter(Boolean));
  const ownTermAddrs = new Set(panes.map((p) => p?.terminal).filter(Boolean));
  for (const a of agentAddrs) ownTermAddrs.add(a);

  const agentCount = agents.length;
  const workingCount = agents.filter((a) => a?.status === 'working').length;
  const blockedCount = agents.filter((a) => a?.status === 'blocked').length;
  const doneCount = agents.filter((a) => a?.status === 'done').length;

  let shellCount = 0;
  let childShellCount = 0;
  const seenParentAddrs = new Set();
  const parentLinks = [];

  for (const p of panes) {
    const addr = String(p?.terminal || '').trim();
    if (!addr || hiddenAddrs.has(addr) || agentAddrs.has(addr) || allAgentAddrs.has(addr)) continue;
    const tm = termByAddr.get(addr);
    if (tm && tm.state && tm.state !== 'live') continue;
    shellCount += 1;
    if (!tm?.parent) continue;
    const resolved = resolveParentAddress(tm.parent, addr, parentIdx);
    if (!resolved || ownTermAddrs.has(resolved)) continue;
    childShellCount += 1;
    if (!seenParentAddrs.has(resolved)) {
      seenParentAddrs.add(resolved);
      const pPane = paneByTerminal.get(resolved) || null;
      const pSpace = pPane?.space ? spaceById.get(pPane.space) : null;
      const pMach = machineFromAddr(resolved);
      parentLinks.push({
        address: resolved,
        machine: pMach,
        machineLabel: pMach || 'This computer',
        spaceId: pSpace?.id || pPane?.space || '',
        spaceName: cleanName(pSpace?.name || ''),
      });
    }
  }

  let roleKind = 'empty';
  if (agentCount > 0 && shellCount > 0) roleKind = 'mixed';
  else if (agentCount > 0) roleKind = 'agent';
  else if (shellCount > 0 && childShellCount === shellCount) roleKind = 'child-shell';
  else if (shellCount > 0) roleKind = 'shell';

  const activityStatus = (roleKind === 'agent' || roleKind === 'mixed')
    ? (blockedCount > 0 ? 'blocked' : (workingCount > 0 ? 'working' : (doneCount > 0 ? 'done' : null)))
    : null;

  const uniqueParentMachines = [...new Set(parentLinks.map((l) => l.machineLabel).filter(Boolean))];
  const primaryParent = parentLinks.length === 1 ? parentLinks[0] : (uniqueParentMachines.length === 1 ? parentLinks[0] : null);
  const spaceMachLabel = String(space?.machine || '').trim() || 'This computer';
  const parentDiffMachine = Boolean(primaryParent && primaryParent.machineLabel !== spaceMachLabel);

  return {
    roleKind,
    agentCount,
    workingCount,
    blockedCount,
    doneCount,
    shellCount,
    childShellCount,
    activityStatus,
    parentLinks,
    primaryParent,
    parentDiffMachine,
  };
};

export const formatSpaceRoleMeta = (role, { compact = false, veryCompact = false } = {}) => {
  if (!role || role.roleKind === 'empty') return null;
  if (role.roleKind === 'agent' || role.roleKind === 'mixed') {
    if (role.blockedCount > 0) {
      return {
        label: veryCompact ? `${role.agentCount}` : (compact ? `에이전트 ${role.agentCount}` : `에이전트 ${role.agentCount} · 대기`),
        tone: 'blocked',
        parentHint: '',
      };
    }
    if (role.workingCount > 0) {
      return {
        label: veryCompact ? `${role.agentCount}` : (compact ? `에이전트 ${role.agentCount}` : `에이전트 ${role.agentCount} · 작업 중`),
        tone: 'working',
        parentHint: '',
      };
    }
    return {
      label: (compact || veryCompact) ? `${role.agentCount}` : `에이전트 ${role.agentCount}`,
      tone: role.doneCount > 0 ? 'done' : 'idle',
      parentHint: '',
    };
  }
  if (role.roleKind === 'child-shell') {
    const parentHint = role.primaryParent
      ? (role.parentDiffMachine
        ? `← ${role.primaryParent.machineLabel}`
        : (role.primaryParent.spaceName ? `← ${role.primaryParent.spaceName}` : ''))
      : '';
    return {
      label: veryCompact ? `셸${role.shellCount}` : (compact ? `보조 ${role.shellCount}` : `보조 셸 ${role.shellCount}`),
      tone: 'subshell',
      parentHint,
    };
  }
  return {
    label: veryCompact ? `셸${role.shellCount}` : `셸 ${role.shellCount}`,
    tone: 'shell',
    parentHint: '',
  };
};

export const formatSpaceRoleTooltip = (sp) => {
  const role = sp?.role;
  if (!role || role.roleKind === 'empty') return '클릭해 열기 · 드래그해 순서 변경';
  if (role.roleKind === 'child-shell') {
    const p = role.primaryParent;
    const pDesc = p ? [p.machineLabel, p.spaceName].filter(Boolean).join(' · ') : '';
    return pDesc
      ? `원격 보조 셸 ${role.shellCount}개 (부모: ${pDesc}) · 클릭해 열기`
      : `보조 셸 ${role.shellCount}개 · 클릭해 열기`;
  }
  if (role.roleKind === 'shell') return `독립 셸 ${role.shellCount}개 · 클릭해 열기`;
  const parts = [`에이전트 ${role.agentCount}`];
  if (role.workingCount > 0) parts.push(`작업 중 ${role.workingCount}`);
  if (role.blockedCount > 0) parts.push(`대기 ${role.blockedCount}`);
  if (role.shellCount > 0) parts.push(`셸 ${role.shellCount}`);
  return `${parts.join(' · ')} · 클릭해 열기 · 드래그해 순서 변경`;
};
