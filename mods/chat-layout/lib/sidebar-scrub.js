export const collectVisibleSidebarAgentOrder = ({ activeTab = 'spaces', spacesModel = null, agentsModel = null } = {}) => {
  const seen = new Set();
  const out = [];
  const push = (addr) => {
    if (addr && !seen.has(addr)) { seen.add(addr); out.push(addr); }
  };
  if (activeTab === 'agents' && agentsModel?.groups) {
    for (const grp of agentsModel.groups) {
      for (const item of (grp.items || [])) push(item?.address);
    }
    return out;
  }
  if (spacesModel?.groups) {
    for (const grp of spacesModel.groups) {
      for (const sp of (grp.spaces || [])) {
        for (const a of (sp.agents || [])) push(a?.address);
        if (sp.primaryAgent?.address) push(sp.primaryAgent.address);
      }
    }
  }
  if (agentsModel?.groups) {
    for (const grp of agentsModel.groups) {
      for (const item of (grp.items || [])) push(item?.address);
    }
  }
  return out;
};

export const buildScrubTargets = ({ visibleOrder = [], doriTarget = null, chatAgents = [], paneMap = new Map() } = {}) => {
  const agentByAddr = new Map((Array.isArray(chatAgents) ? chatAgents : []).map((a) => [a?.address, a]));
  const out = [];
  if (doriTarget?.address) {
    out.push({
      address: doriTarget.address,
      label: doriTarget.name || 'Direct',
      status: doriTarget.status || 'idle',
      isDori: true,
      target: doriTarget,
    });
  }
  for (const addr of (Array.isArray(visibleOrder) ? visibleOrder : [])) {
    const a = agentByAddr.get(addr);
    if (!a) continue;
    const p = a.pane ? paneMap.get(a.pane) : null;
    const machine = addr.includes('/') ? addr.split('/')[0] : null;
    out.push({
      address: addr,
      label: a.space_name || a.title || a.program?.name || addr,
      status: a.status || 'idle',
      isDori: false,
      target: {
        address: addr,
        machine,
        cwd: p?.cwd || '',
        spaceId: a.space || '',
        tabId: a.tab || null,
        paneId: a.pane || null,
        name: a.pane_name || a.program?.name || addr,
        spaceName: a.space_name || '',
        program: a.program || null,
        status: a.status || 'idle',
        isAgent: true,
      },
    });
  }
  return out;
};

export const startFocusScrub = (view, address) => {
  if (!view || !address) return false;
  view.focusScrub = { active: true, lastAddr: address };
  return true;
};

export const stepFocusScrub = (view, address) => {
  const st = view?.focusScrub;
  if (!st?.active || !address || st.lastAddr === address) return false;
  st.lastAddr = address;
  return true;
};

export const endFocusScrub = (view) => {
  if (!view?.focusScrub?.active) return false;
  view.focusScrub = null;
  return true;
};
