export const resolveOrderedSpaces = (spaceList = [], spaceOrder = []) => {
  const list = Array.isArray(spaceList) ? spaceList : [];
  const order = Array.isArray(spaceOrder) ? spaceOrder : [];
  if (list.length <= 1 || order.length === 0) return [...list];
  const rank = new Map();
  for (let i = 0; i < order.length; i += 1) {
    const id = String(order[i] || '').trim();
    if (id && !rank.has(id)) rank.set(id, i);
  }
  return list
    .map((sp, idx) => ({ sp, idx, pos: sp?.id && rank.has(sp.id) ? rank.get(sp.id) : Number.MAX_SAFE_INTEGER }))
    .sort((a, b) => (a.pos !== b.pos ? a.pos - b.pos : a.idx - b.idx))
    .map((x) => x.sp);
};

export const reorderSpaceIds = (orderedIds = [], fromId = '', targetId = '') => {
  const list = [...new Set((Array.isArray(orderedIds) ? orderedIds : []).map((x) => String(x || '').trim()).filter(Boolean))];
  const fromIdx = list.indexOf(fromId);
  const toIdx = list.indexOf(targetId);
  if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return null;
  const next = list.slice();
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
};

export const collectFlatSpaceEntries = (machineGroups = [], spaceList = [], spaceOrder = []) => {
  const bySpaceId = new Map();
  const orphans = [];
  for (const mg of (Array.isArray(machineGroups) ? machineGroups : [])) {
    for (const sp of (mg?.spaces || [])) {
      if (sp?.space?.id) bySpaceId.set(sp.space.id, sp);
    }
    for (const orph of (mg?.orphanAgents || [])) orphans.push(orph);
  }
  const spacesOrdered = [];
  const used = new Set();
  for (const rawSp of resolveOrderedSpaces(spaceList, spaceOrder)) {
    const hit = rawSp?.id ? bySpaceId.get(rawSp.id) : null;
    if (hit && !used.has(rawSp.id)) {
      used.add(rawSp.id);
      spacesOrdered.push(hit);
    }
  }
  for (const [id, sp] of bySpaceId.entries()) {
    if (!used.has(id)) spacesOrdered.push(sp);
  }
  return { spaces: spacesOrdered, orphanAgents: orphans };
};

export const orderItemsBySpaceOrder = (flatItems = [], spaceList = [], spaceOrder = []) => {
  const items = Array.isArray(flatItems) ? flatItems : [];
  if (items.length <= 1) return [...items];
  const rank = new Map();
  const ordered = resolveOrderedSpaces(spaceList, spaceOrder);
  for (let i = 0; i < ordered.length; i += 1) {
    if (ordered[i]?.id) rank.set(ordered[i].id, i);
  }
  return items
    .map((entry, idx) => {
      const sid = entry?.item?.space?.id || entry?.space?.id || '';
      return { entry, idx, pos: sid && rank.has(sid) ? rank.get(sid) : Number.MAX_SAFE_INTEGER };
    })
    .sort((a, b) => (a.pos !== b.pos ? a.pos - b.pos : a.idx - b.idx))
    .map((x) => x.entry);
};

export const orderAgentsBySpaceOrder = (agentItems = [], spaceList = [], allPanes = [], spaceOrder = []) => {
  const items = Array.isArray(agentItems) ? agentItems : [];
  if (items.length <= 1) return [...items];
  const paneList = Array.isArray(allPanes) ? allPanes : [];
  const bySpaceTab = new Map();
  for (const p of paneList) {
    if (!p?.space || !p?.terminal) continue;
    const key = `${p.space}|${p.tab || ''}`;
    if (!bySpaceTab.has(key)) bySpaceTab.set(key, []);
    bySpaceTab.get(key).push(p.terminal);
  }
  const rank = new Map();
  let seq = 0;
  const mark = (addr) => {
    if (addr && !rank.has(addr)) { rank.set(addr, seq); seq += 1; }
  };
  for (const sp of resolveOrderedSpaces(spaceList, spaceOrder)) {
    if (!sp?.id) continue;
    for (const tb of (sp.tabs || [])) {
      for (const addr of (bySpaceTab.get(`${sp.id}|${tb?.id || ''}`) || [])) mark(addr);
    }
    for (const p of paneList) {
      if (p?.space === sp.id) mark(p.terminal);
    }
  }
  return items
    .map((item, idx) => ({ item, idx, pos: rank.has(item?.address) ? rank.get(item.address) : Number.MAX_SAFE_INTEGER }))
    .sort((a, b) => (a.pos !== b.pos ? a.pos - b.pos : a.idx - b.idx))
    .map((x) => x.item);
};
