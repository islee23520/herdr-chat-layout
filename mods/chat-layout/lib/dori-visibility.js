import { bareAddr } from './format.js';

const REUSE_GRACE_MS = 60000;
const CREATED_DRIFT_MS = 5000;
const HEX_ID_RE = /^[0-9a-f]{16,}$/i;

const normMach = (addr) => (String(addr || '').includes('/') ? String(addr).split('/')[0] : '');

export const buildParentIndex = (liveTerminals = [], machineList = []) => {
  const knownAddrs = new Set();
  const bareIndex = new Map();
  const knownMachines = new Set();
  const machineIdToName = new Map();
  for (const m of Array.isArray(machineList) ? machineList : []) {
    const name = String(m?.name || '').trim();
    const id = String(m?.id || m?.machine_id || '').trim();
    if (name) knownMachines.add(name);
    if (id) machineIdToName.set(id, name);
  }
  for (const tm of Array.isArray(liveTerminals) ? liveTerminals : []) {
    const addr = String(tm?.address || '').trim();
    if (!addr) continue;
    knownAddrs.add(addr);
    const mach = normMach(addr);
    if (mach) knownMachines.add(mach);
    const b = bareAddr(addr);
    if (b) {
      if (!bareIndex.has(b)) bareIndex.set(b, []);
      bareIndex.get(b).push(addr);
    }
  }
  return { knownAddrs, bareIndex, knownMachines, machineIdToName };
};

export const resolveParentAddress = (rawParent, termAddr, index, doriMach = null) => {
  const pDirect = String(rawParent || '').trim();
  if (!pDirect || !index) return '';
  const { knownAddrs, bareIndex, knownMachines, machineIdToName } = index;
  if (knownAddrs.has(pDirect)) return pDirect;
  const pQual = qualifyAddr(pDirect, normMach(termAddr) || doriMach);
  if (pQual && knownAddrs.has(pQual)) return pQual;
  const slash = pDirect.indexOf('/');
  const prefix = slash > 0 ? pDirect.slice(0, slash) : '';
  const bare = bareAddr(pDirect);
  if (prefix && bare && machineIdToName.has(prefix)) {
    const mappedMach = machineIdToName.get(prefix);
    const mapped = mappedMach ? `${mappedMach}/${bare}` : bare;
    if (knownAddrs.has(mapped)) return mapped;
    if (knownAddrs.has(bare)) return bare;
  }
  const matches = bare ? (bareIndex.get(bare) || []) : [];
  if (matches.length === 1) {
    const only = matches[0];
    if (!prefix || HEX_ID_RE.test(prefix) || !knownMachines.has(prefix) || normMach(only) === prefix) {
      return only;
    }
  }
  return '';
};

const qualifyAddr = (rawRef, doriMachine) => {
  const s = String(rawRef || '').trim().replace(/^(?:hc|herdr|omo|tmux|kitty):/i, '').trim();
  if (!s) return '';
  if (s.includes('/')) return s;
  const m = String(doriMachine || '').trim();
  return m ? `${m}/${s}` : s;
};

const toEpochMs = (val) => {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) return val < 1e11 ? val * 1000 : val;
  const s = String(val || '').trim();
  if (!s) return 0;
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const n = Number(s);
    return Number.isFinite(n) && n > 0 ? (n < 1e11 ? n * 1000 : n) : 0;
  }
  const ms = Date.parse(s);
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
};

export const hasExplicitDoriManagedMetadata = (tm) => {
  if (!tm || typeof tm !== 'object') return false;
  const src = (tm.labels && typeof tm.labels === 'object') ? tm.labels
    : ((tm.meta && typeof tm.meta === 'object') ? tm.meta : null);
  if (!src) return false;
  const isTrue = (v) => v === true || String(v || '').trim().toLowerCase() === 'true';
  if (isTrue(src['dori.managed']) || isTrue(src['dori.internal'])) return true;
  if (typeof src['dori.managed_role'] === 'string' && src['dori.managed_role'].trim()) return true;
  const owner = String(src['dori.owner'] || src.ownership || '').trim().toLowerCase();
  if (owner === 'dori-managed' || owner === 'dori-internal') return true;
  const mgr = String(src.managed_by || src.managedBy || '').trim().toLowerCase();
  return mgr === 'dori' || mgr === 'dori-managed';
};

const passesGenerationGuard = (tm, { expectedCreatedMs = 0, recordedAtMs = 0, expectedAgent = '' } = {}) => {
  if (!tm) return true;
  const tmCreated = toEpochMs(tm.created_ms ?? tm.createdMs);
  if (expectedCreatedMs > 0 && tmCreated > 0 && Math.abs(tmCreated - expectedCreatedMs) > CREATED_DRIFT_MS) return false;
  if (recordedAtMs > 0 && tmCreated > 0 && tmCreated > recordedAtMs + REUSE_GRACE_MS) return false;
  if (expectedAgent && tm.agent && String(tm.agent).trim().toLowerCase() !== String(expectedAgent).trim().toLowerCase()) return false;
  return true;
};

const isExplicitlyOwnedLane = (ln) => {
  if (!ln || typeof ln !== 'object') return false;
  const st = String(ln.status || 'open').trim().toLowerCase();
  if (st === 'closed' || st === 'done') return false;
  const isTrue = (v) => v === true || String(v || '').trim().toLowerCase() === 'true';
  if (isTrue(ln.managed) || isTrue(ln.internal)) return true;
  const owner = String(ln.ownership || '').trim().toLowerCase();
  if (owner === 'dori-managed' || owner === 'dori-internal') return true;
  const mgr = String(ln.managedBy || ln.managed_by || '').trim().toLowerCase();
  return mgr === 'dori' || mgr === 'dori-managed';
};

const matchTermForRef = (addr, doriMach, liveByAddr, liveByBareOnMach) => {
  if (addr && liveByAddr.has(addr)) return liveByAddr.get(addr);
  const b = bareAddr(addr);
  if (b && doriMach && liveByBareOnMach.has(b)) return liveByBareOnMach.get(b);
  return null;
};

export const collectDoriManagedAddresses = ({ doriInfo = null, hcData = null, liveTerminals = [], machineList = [] } = {}) => {
  const hidden = new Set();
  const doriMach = String(doriInfo?.machine || '').trim() || null;
  const liveList = (Array.isArray(liveTerminals) ? liveTerminals : []).filter((tm) => tm?.address);
  const liveByAddr = new Map();
  const liveByBareOnMach = new Map();
  for (const tm of liveList) {
    liveByAddr.set(tm.address, tm);
    if ((normMach(tm.address) || null) === doriMach) liveByBareOnMach.set(bareAddr(tm.address), tm);
    if (hasExplicitDoriManagedMetadata(tm)) hidden.add(tm.address);
  }

  const roleSources = [
    { roles: doriInfo?.managedRoles, mtimeMs: toEpochMs(doriInfo?.rolesMtimeMs) },
    { roles: hcData?.roles, mtimeMs: toEpochMs(hcData?.rolesMtimeMs) },
  ];
  for (const src of roleSources) {
    for (const r of Array.isArray(src.roles) ? src.roles : []) {
      const addr = qualifyAddr(r?.rawId || r?.ref, doriMach);
      if (!addr) continue;
      const tm = matchTermForRef(addr, doriMach, liveByAddr, liveByBareOnMach);
      const effAddr = tm?.address || addr;
      const guard = {
        expectedCreatedMs: toEpochMs(r?.createdMs ?? r?.created_ms),
        recordedAtMs: toEpochMs(r?.mtimeMs ?? r?.updatedAt) || src.mtimeMs,
        expectedAgent: String(r?.agent || r?.expectedAgent || '').trim(),
      };
      if (passesGenerationGuard(tm, guard)) hidden.add(effAddr);
    }
  }

  for (const ln of Array.isArray(hcData?.lanes) ? hcData.lanes : []) {
    if (!isExplicitlyOwnedLane(ln)) continue;
    const addr = qualifyAddr(ln.rawId || ln.address, doriMach);
    if (!addr) continue;
    const tm = matchTermForRef(addr, doriMach, liveByAddr, liveByBareOnMach);
    const effAddr = tm?.address || addr;
    const guard = {
      expectedCreatedMs: toEpochMs(ln.createdMs ?? ln.created_ms),
      recordedAtMs: toEpochMs(ln.updatedAt || ln.openedAt),
      expectedAgent: String(ln.agent || '').trim(),
    };
    if (passesGenerationGuard(tm, guard)) hidden.add(effAddr);
  }

  if (hidden.size > 0 && liveList.length > 0) {
    const idx = buildParentIndex(liveList, machineList);
    for (const addr of hidden) {
      if (!idx.knownAddrs.has(addr)) {
        idx.knownAddrs.add(addr);
        const b = bareAddr(addr);
        if (b) {
          if (!idx.bareIndex.has(b)) idx.bareIndex.set(b, []);
          if (!idx.bareIndex.get(b).includes(addr)) idx.bareIndex.get(b).push(addr);
        }
      }
    }
    let changed = true;
    while (changed) {
      changed = false;
      for (const tm of liveList) {
        if (hidden.has(tm.address) || !tm.parent) continue;
        const pDirect = String(tm.parent).trim();
        const pQual = qualifyAddr(pDirect, normMach(tm.address) || doriMach);
        const pRes = resolveParentAddress(pDirect, tm.address, idx, doriMach);
        if (hidden.has(pDirect) || (pQual && hidden.has(pQual)) || (pRes && hidden.has(pRes))) {
          hidden.add(tm.address);
          changed = true;
        }
      }
    }
  }
  return hidden;
};

export const classifySpaceVisibility = ({ tabItems = [], subItems = [], hiddenAddrs = null } = {}) => {
  const tabs = Array.isArray(tabItems) ? tabItems : [];
  const subs = Array.isArray(subItems) ? subItems : [];
  if (!hiddenAddrs || hiddenAddrs.size === 0) {
    return { hidden: false, tabItems: tabs, subItems: subs, hiddenCount: 0 };
  }
  const visTabs = tabs.filter((it) => !it?.address || !hiddenAddrs.has(it.address));
  const visSubs = subs.filter((it) => !it?.address || !hiddenAddrs.has(it.address));
  const rawCount = tabs.length + subs.length;
  const visCount = visTabs.length + visSubs.length;
  return {
    hidden: rawCount > 0 && visCount === 0,
    tabItems: visTabs,
    subItems: visSubs,
    hiddenCount: rawCount - visCount,
  };
};
