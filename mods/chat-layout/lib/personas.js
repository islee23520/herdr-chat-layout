import { bareAddr } from './format.js';
import { inferSessionDuty, isGenericLabel } from './session-duty.js';

export const PERSONAS_KEY = 'chat-layout.personas';
export const PERSONA_NAMES = [
  'Nova', 'Sora', 'Kairo', 'Mina', 'Theo', 'Lina', 'Vega', 'Riku',
  'Hana', 'Bora', 'Juni', 'Taro', 'Sera', 'Nori', 'Aira', 'Kodi',
  'Yuna', 'Orin', 'Milo', 'Cora', 'Sion', 'Rina', 'Toby', 'Zara',
];
export const PERSONA_ICONS = [
  'monogram', 'sparkles', 'bot', 'cpu', 'code', 'shield', 'wrench', 'book', 'globe', 'terminal', 'message',
];
export const PERSONA_COLOR_COUNT = 8;
const MAX_PERSONA_ENTRIES = 200;

export const hashString = (str) => {
  const s = String(str ?? '');
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h >>> 0;
};

const cleanHandleRaw = (name) => String(name ?? '')
  .trim().replace(/^@+/, '').toLowerCase()
  .replace(/[^a-z0-9가-힣_-]+/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '')
  .slice(0, 24).replace(/-+$/g, '');

export const slugifyHandle = (name, fallback = 'agent') =>
  cleanHandleRaw(name) || cleanHandleRaw(fallback) || 'agent';

export const makeMonogram = (name) => {
  const parts = String(name ?? '').trim().replace(/^[#@]+/, '')
    .replace(/[^a-zA-Z0-9가-힣\s\-_/]/g, '').split(/[\s\-_/]+/).filter(Boolean);
  if (!parts.length) return '?';
  const [first, second] = parts;
  if (/[가-힣]/.test(first)) return second && /[가-힣]/.test(second) ? `${first[0]}${second[0]}` : first.slice(0, 2);
  return second ? `${first[0]}${second[0]}`.toUpperCase() : first.slice(0, 2).toUpperCase();
};

export const inferSessionRole = (session) => {
  if (!session || typeof session !== 'object') return 'Session';
  const key = String(session.program?.key || '').toLowerCase();
  const prog = String(session.program?.name || '').toLowerCase();
  const hay = [key, session.app, session.tmAgent, session.tmTemplate, session.doriHcKind, prog, session.name]
    .filter(Boolean).join(' ').toLowerCase();
  if (/(\bagy\b|antigravity)/.test(hay) || String(session.tmTemplate || '').toLowerCase().startsWith('agy')) return 'AGY';
  if (hay.includes('codex')) return 'Codex';
  if (/\b(omo|omp|senpi)\b/.test(hay) || hay.includes('omo-ai')) return 'OmO';
  if (hay.includes('claude')) return 'Claude';
  if (/\b(worker|subagent)\b/.test(hay)) return 'Worker';
  if (session.isShell || /\b(zsh|bash|fish|sh|shell|nu|pwsh)\b/.test(`${key} ${prog}`)) return 'Shell';
  return String(session.program?.name || session.tmAgent || session.doriHcKind || '').trim().slice(0, 24) || 'Session';
};

export const inferProviderKey = (session, runtime = '') => {
  const rt = String(runtime || inferSessionRole(session)).toLowerCase();
  if (rt === 'agy' || rt.includes('antigravity')) return 'agy';
  if (rt.includes('codex')) return 'codex';
  if (rt.includes('claude')) return 'claude';
  if (rt === 'omo' || rt.includes('omp') || rt.includes('senpi')) return 'omo';
  if (rt === 'shell') return 'shell';
  return 'generic';
};

export const normalizePersonaOverride = (raw) => {
  const src = raw && typeof raw === 'object' ? raw : {};
  const upd = Number(src.updatedAt);
  return {
    displayName: typeof src.displayName === 'string' ? src.displayName.trim().slice(0, 36) : '',
    handle: typeof src.handle === 'string' ? cleanHandleRaw(src.handle) : '',
    role: typeof src.role === 'string' ? src.role.trim().slice(0, 32) : '',
    bio: typeof src.bio === 'string' ? src.bio.trim().slice(0, 120) : '',
    colorIdx: Number.isInteger(src.colorIdx) && src.colorIdx >= 0 && src.colorIdx < PERSONA_COLOR_COUNT ? src.colorIdx : null,
    avatarIcon: typeof src.avatarIcon === 'string' && PERSONA_ICONS.includes(src.avatarIcon) ? src.avatarIcon : '',
    teammateId: typeof src.teammateId === 'string' ? src.teammateId.trim().toLowerCase().slice(0, 16) : '',
    includeContext: Boolean(src.includeContext),
    seedOffset: Number.isInteger(src.seedOffset) && src.seedOffset >= 0 ? src.seedOffset : 0,
    deleted: Boolean(src.deleted),
    updatedAt: Number.isFinite(upd) && upd > 0 ? Math.floor(upd) : 0,
  };
};

export const normalizePersonaStore = (raw) => {
  const src = raw && typeof raw === 'object' && raw.byAddress && typeof raw.byAddress === 'object' ? raw.byAddress : {};
  const canSrc = raw && typeof raw === 'object' && raw.byCanonical && typeof raw.byCanonical === 'object' ? raw.byCanonical : {};
  const normMap = (obj) => {
    const entries = Object.entries(obj).filter(([k, v]) => String(k || '').trim() && v && typeof v === 'object').map(([k, v]) => [String(k).trim(), normalizePersonaOverride(v)]);
    if (entries.length > MAX_PERSONA_ENTRIES) { entries.sort((a, b) => (b[1].updatedAt - a[1].updatedAt) || a[0].localeCompare(b[0])); entries.length = MAX_PERSONA_ENTRIES; }
    return Object.fromEntries(entries);
  };
  const byAddress = normMap(src), byCanonical = normMap(canSrc);
  return Object.keys(byCanonical).length > 0 ? { version: 1, byAddress, byCanonical } : { version: 1, byAddress };
};

const pickUniqueHandle = (baseHandle, usedHandles) => {
  if (!(usedHandles instanceof Set) || !usedHandles.has(baseHandle)) return baseHandle;
  for (let k = 2; ; k += 1) {
    const suffix = `-${k}`;
    const cand = `${baseHandle.slice(0, Math.max(1, 24 - suffix.length))}${suffix}`;
    if (!usedHandles.has(cand)) return cand;
  }
};

const AUTO_TAB_RE = /^tab\s*#\d+$/i, SUB_TAB_RE = /^sub\s+of\b/i;
const RT_MONO = { AGY: 'AG', Claude: 'CL', Codex: 'CX', OmO: 'OM', Shell: 'SH', Worker: 'WK' };

const isSameAsWorkspace = (val, session) => {
  const s = String(val || '').trim().replace(/^#+\s*/, '').toLowerCase();
  if (!s) return false;
  const cwdBase = String(session?.cwd || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '';
  return [session?.spaceName, session?.workspace, session?.folder, cwdBase].some((w) => w && String(w).trim().replace(/^#+\s*/, '').toLowerCase() === s);
};

const extractRoleBase = (session, jobTitle, runtime, shortAddr) => {
  const clean = (v) => String(v || '').trim().replace(/^#+\s*/, '').trim();
  const pick = (v) => { const s = clean(v); return (!s || s === '~' || s === '/' || AUTO_TAB_RE.test(s) || SUB_TAB_RE.test(s) || isGenericLabel(s, shortAddr) || isSameAsWorkspace(s, session)) ? '' : s; };
  const roleCand = jobTitle && jobTitle.toLowerCase() !== String(runtime || '').toLowerCase() && !isGenericLabel(jobTitle, shortAddr) ? clean(jobTitle) : '';
  return (roleCand || pick(session?.hcLaneTitle) || pick(session?.tabLabel) || pick(session?.name) || String(runtime || 'Session').trim()).slice(0, 24);
};

const pickUniqueRoleName = (session, jobTitle, runtime, shortAddr, offset, usedNames) => {
  const rt = String(runtime || 'Session').trim(), base = extractRoleBase(session, jobTitle, rt, shortAddr), cands = [base];
  if (rt && rt.toLowerCase() !== base.toLowerCase()) cands.push(`${base} · ${rt}`.slice(0, 30));
  if (shortAddr && shortAddr.toLowerCase() !== base.toLowerCase()) cands.push(`${base} · ${shortAddr}`.slice(0, 30));
  const start = offset > 0 ? offset : 0;
  for (let i = start; i < cands.length; i += 1) if (!(usedNames instanceof Set) || !usedNames.has(cands[i].toLowerCase())) return cands[i];
  for (let k = Math.max(2, start - cands.length + 2); ; k += 1) { const cand = `${base} #${k}`.slice(0, 30); if (!(usedNames instanceof Set) || !usedNames.has(cand.toLowerCase())) return cand; }
};

export const resolveSessionPersona = (session, store = null, usedNames = null, usedHandles = null, dutyMap = null) => {
  const address = String(session?.address || session?.id || '').trim();
  const shortAddr = bareAddr(address) || address;
  const rawName = String(session?.name || session?.tabLabel || session?.program?.name || shortAddr || 'Session');
  const rawOv = address ? store?.byAddress?.[address] : null;
  const normOv = rawOv && typeof rawOv === 'object' ? normalizePersonaOverride(rawOv) : null;
  const ov = normOv && !normOv.deleted ? normOv : null;
  const seedOffset = ov?.seedOffset || 0;
  const seed = hashString(address || rawName);
  const runtime = inferSessionRole(session);
  const provider = inferProviderKey(session, runtime);
  const cachedDuty = address && dutyMap ? (typeof dutyMap.get === 'function' ? dutyMap.get(address) : dutyMap[address]) : null;
  const cachedClean = cachedDuty && (!isGenericLabel(cachedDuty.jobTitle || cachedDuty.role, address) || !isGenericLabel(cachedDuty.sessionTitle || cachedDuty.duty, address)) ? cachedDuty : null;
  const autoDuty = cachedClean || inferSessionDuty({ session });
  const rawJob = ov?.role || (cachedClean && !isGenericLabel(cachedClean.jobTitle || cachedClean.role, address) ? (cachedClean.jobTitle || cachedClean.role) : '') || autoDuty?.jobTitle || autoDuty?.role || runtime;
  const rawTitle = (cachedClean && !isGenericLabel(cachedClean.sessionTitle || cachedClean.duty, address) ? (cachedClean.sessionTitle || cachedClean.duty) : '') || autoDuty?.sessionTitle || autoDuty?.duty || '';
  const jobTitle = isGenericLabel(rawJob, address) ? runtime : rawJob;
  const sessionTitle = isGenericLabel(rawTitle, address) ? '' : rawTitle;
  const displayName = ov?.displayName || pickUniqueRoleName(session, jobTitle, runtime, shortAddr, seedOffset, usedNames);
  if (usedNames instanceof Set) usedNames.add(displayName.toLowerCase());
  const handle = pickUniqueHandle(slugifyHandle(ov?.handle || displayName, 'agent'), usedHandles);
  if (usedHandles instanceof Set) usedHandles.add(handle);
  const isCustomColor = ov?.colorIdx !== null && ov?.colorIdx !== undefined;
  const colorIdx = isCustomColor ? ov.colorIdx : (seed + seedOffset) % PERSONA_COLOR_COUNT;
  const includeContext = Boolean(ov?.includeContext);
  const isCustom = Boolean(ov && (ov.displayName || ov.handle || ov.role || ov.bio || isCustomColor || ov.avatarIcon || ov.teammateId || includeContext || seedOffset > 0));
  const monogram = displayName === runtime ? (RT_MONO[runtime] || makeMonogram(runtime)) : makeMonogram(displayName);
  return {
    address, shortAddr, displayName, handle, role: jobTitle, jobTitle, sessionTitle, duty: ov?.bio || sessionTitle,
    runtime, provider, program: session?.program || null, bio: ov?.bio || '', colorIdx, isCustomColor,
    teammateId: ov?.teammateId || '', avatarIcon: ov?.avatarIcon || 'monogram', monogram, includeContext, isCustom, seedOffset, rawName,
  };
};

export const resolveProjectPersonas = (sessions = [], store = null, dutyMap = null) => {
  const sorted = [...(Array.isArray(sessions) ? sessions : [])]
    .filter((s) => s && (s.address || s.id))
    .sort((a, b) => String(a.address || a.id).localeCompare(String(b.address || b.id)));
  const usedNames = new Set();
  const usedHandles = new Set();
  const resolved = new Map();
  const isCustomAddr = (s) => {
    const ov = store?.byAddress?.[String(s.address || s.id).trim()];
    return Boolean(ov && (ov.displayName || ov.handle));
  };
  for (const s of [...sorted.filter(isCustomAddr), ...sorted.filter((s) => !isCustomAddr(s))]) {
    const p = resolveSessionPersona(s, store, usedNames, usedHandles, dutyMap);
    if (p.address) resolved.set(p.address, p);
  }
  const ordered = new Map();
  for (const s of sorted) {
    const addr = String(s.address || s.id).trim();
    if (resolved.has(addr)) ordered.set(addr, resolved.get(addr));
  }
  return ordered;
};

export const upsertPersonaOverride = (store, address, patch) => {
  const addr = String(address || '').trim();
  const base = normalizePersonaStore(store);
  if (!addr) return base;
  const prev = base.byAddress[addr] || normalizePersonaOverride(null);
  const nextEntry = normalizePersonaOverride({ ...prev, ...(patch || {}), deleted: false, updatedAt: Date.now() });
  return normalizePersonaStore({ ...base, byAddress: { ...base.byAddress, [addr]: nextEntry } });
};

export const buildPersonaEditorSavePatch = ({
  existingOverride = null, name = '', handle = '', role = '', bio = '',
  colorIdx = 0, colorTouched = true, avatarIcon = 'monogram', teammateId = '', includeContext = false, seedOffset = 0, roleTouched = false,
} = {}) => ({
  displayName: String(name || '').trim(),
  handle: slugifyHandle(handle || name, 'agent'),
  role: roleTouched ? String(role || '').trim() : String(existingOverride?.role || '').trim(),
  bio: String(bio || '').trim(),
  colorIdx: colorTouched ? (Number.isInteger(colorIdx) ? colorIdx : 0) : (existingOverride?.colorIdx ?? null),
  avatarIcon: PERSONA_ICONS.includes(avatarIcon) ? avatarIcon : 'monogram',
  teammateId: String(teammateId || '').trim().toLowerCase(),
  includeContext: Boolean(includeContext),
  seedOffset: Number.isInteger(seedOffset) && seedOffset >= 0 ? seedOffset : 0,
});

export const rerollPersona = (store, session, usedNames = null) => {
  const addr = String(session?.address || session?.id || '').trim();
  const base = normalizePersonaStore(store);
  if (!addr) return base;
  const cur = resolveSessionPersona(session, base);
  const prev = base.byAddress[addr] || normalizePersonaOverride(null);
  const nextOffset = (prev.seedOffset || 0) + 1;
  const taken = new Set(usedNames instanceof Set ? [...usedNames].map((x) => String(x).toLowerCase()) : []);
  taken.add(cur.displayName.toLowerCase());
  const nextEntry = normalizePersonaOverride({
    ...prev, displayName: '', handle: '', seedOffset: nextOffset,
    colorIdx: (cur.colorIdx + 1) % PERSONA_COLOR_COUNT, updatedAt: Date.now(),
  });
  return normalizePersonaStore({ ...base, byAddress: { ...base.byAddress, [addr]: nextEntry } });
};

export const resetPersona = (store, address, canonicalKey = '') => {
  const addr = String(address || '').trim(), base = normalizePersonaStore(store);
  if (!addr) return base;
  const nextByAddress = { ...base.byAddress }; delete nextByAddress[addr];
  const nextByCan = { ...(base.byCanonical || {}) };
  if (canonicalKey || Object.keys(nextByCan).length > 0) {
    const tomb = normalizePersonaOverride({ deleted: true, updatedAt: Date.now() });
    if (canonicalKey) nextByCan[canonicalKey] = tomb;
    for (const ck of Object.keys(nextByCan)) if (ck === addr || (!addr.includes('/') && ck.endsWith(`/${addr}`))) nextByCan[ck] = tomb;
  }
  return normalizePersonaStore({ ...base, byAddress: nextByAddress, byCanonical: nextByCan });
};

export const formatPersonaOutboundText = (text, persona) => {
  const body = String(text ?? '');
  if (!persona?.includeContext || !body.trim()) return body;
  const rolePart = persona.role ? ` (${persona.role})` : '';
  const bioPart = persona.bio ? ` — ${persona.bio}` : '';
  return `[To: ${persona.displayName}${rolePart}${bioPart}]\n${body}`;
};

const personasFile = (appHome) => `${appHome().replace(/[\\/]+$/, '')}/data/chat-layout/personas.json`;

export const hydratePersonas = async ({ appHome, readTextFile, setShared, checking }) => {
  if (checking?.()) return normalizePersonaStore(null);
  try {
    const raw = await readTextFile(personasFile(appHome));
    if (!raw) return normalizePersonaStore(null);
    const next = normalizePersonaStore(JSON.parse(raw));
    setShared?.(PERSONAS_KEY, next);
    return next;
  } catch {
    return normalizePersonaStore(null);
  }
};

export const savePersonas = async (store, { appHome, fs, setShared }) => {
  const next = normalizePersonaStore(store);
  setShared?.(PERSONAS_KEY, next);
  const dir = `${appHome().replace(/[\\/]+$/, '')}/data/chat-layout`;
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(`${dir}/personas.json`, JSON.stringify(next, null, 2), 'utf8');
  return next;
};
