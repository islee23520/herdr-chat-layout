import { bareAddr } from './format.js';
import { PERSONA_COLOR_COUNT, hashString, makeMonogram, resolveSessionPersona, slugifyHandle } from './personas.js';
import { extractReportTitle } from './project-room.js';

export const SUB_VIEW_KEY = 'chat-layout.sub-view';
export const MAX_SUB_FEED_ITEMS = 24;
export const MAX_SUB_ROSTER = 16;

const mapGet = (m, k) => (m && typeof m.get === 'function' ? m.get(k) : m?.[k]);
const normKey = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 100);
const parseIsoMs = (at) => {
  if (typeof at === 'number' && Number.isFinite(at) && at > 0) return at < 1e12 ? at * 1000 : at;
  const s = String(at || '').trim();
  if (!s) return 0;
  const n = /^\d+(?:\.\d+)?$/.test(s) ? Number(s) : Date.parse(s);
  return Number.isFinite(n) && n > 0 ? (/^\d/.test(s) && n < 1e12 ? n * 1000 : n) : 0;
};

export const normalizeSubStatus = (raw) => {
  const s = String(raw || '').trim().toLowerCase();
  if (['working', 'running', 'in_progress', 'delegated', 'active'].includes(s)) return 'working';
  if (['blocked', 'waiting_input', 'approval', 'paused'].includes(s)) return 'blocked';
  if (['failed', 'error', 'rejected', 'cancelled', 'canceled'].includes(s)) return 'failed';
  if (['done', 'completed', 'reported', 'approved', 'killed'].includes(s)) return 'done';
  return 'idle';
};

const pickUniqueSubName = (rawName, role, usedNames) => {
  const base = String(rawName || role || 'Subagent').trim().slice(0, 32) || 'Subagent';
  if (!usedNames.has(base.toLowerCase())) { usedNames.add(base.toLowerCase()); return base; }
  for (let k = 2; ; k += 1) {
    const cand = `${base} #${k}`.slice(0, 36);
    if (!usedNames.has(cand.toLowerCase())) { usedNames.add(cand.toLowerCase()); return cand; }
  }
};

const inferSubProvider = (model = '', source = '') => {
  const m = String(model || '').toLowerCase();
  if (/codex|gpt-|astra|sol|luna/.test(m)) return 'codex';
  if (/claude|opus|sonnet|haiku/.test(m)) return 'claude';
  if (/omo|senpi|omp/.test(m)) return 'omo';
  return source === 'hc' ? 'shell' : 'agy';
};

const makeSubPersona = ({ id, seed, rawName, role, duty, model = '', status = 'idle', source = 'subagent', sourceLabel = '서브', wave = 0, hcAddress = '', orderIdx = 0, usedNames }) => {
  const displayName = pickUniqueSubName(rawName, role, usedNames);
  return {
    id: String(id || seed || rawName), displayName, handle: slugifyHandle(displayName, 'sub'),
    monogram: makeMonogram(displayName), colorIdx: hashString(`sub-col:${seed || id || rawName}`) % PERSONA_COLOR_COUNT,
    avatarIcon: 'monogram', provider: inferSubProvider(model, source), program: null,
    rawName: String(rawName || '').trim(), role: String(role || rawName || 'Subagent').trim(),
    duty: String(duty || '').trim(), model: String(model || '').trim(), status: normalizeSubStatus(status),
    source, sourceLabel, wave: Number.isInteger(wave) && wave > 0 ? wave : 0, hcAddress: String(hcAddress || ''), orderIdx,
  };
};

const classifySubBadge = (source, text, status, wave = 0) => {
  const up = String(text || '');
  if (status === 'failed' || /\bVERDICT:\s*REJECT\b/i.test(up)) return { badgeLabel: source === 'dag' ? `DAG W${wave || 1} 실패` : '검증 반려', tone: 'blocked' };
  if (/\bVERDICT:\s*APPROVE\b/i.test(up)) return { badgeLabel: '검증 승인', tone: 'done' };
  if (source === 'swarm') return { badgeLabel: 'Swarm 보고', tone: 'persona' };
  if (source === 'dag') return { badgeLabel: wave > 0 ? `DAG W${wave} 보고` : 'DAG 보고', tone: status === 'working' ? 'working' : 'persona' };
  if (source === 'hc') return { badgeLabel: 'HC 서브 보고', tone: status === 'working' ? 'working' : 'persona' };
  return { badgeLabel: '서브 보고', tone: 'persona' };
};

export const collectMainSubordinates = ({
  target = null, mainPersona = null, nativeState = null, hcChildren = [],
  transcriptsMap = null, nativeDataMap = null, personaStore = null, dutyMap = null,
} = {}) => {
  const usedNames = new Set(mainPersona?.displayName ? [mainPersona.displayName.toLowerCase()] : []);
  const byId = new Map(), roster = [], extraReports = [];
  const addRoster = (entry) => {
    if (!entry?.id || byId.has(entry.id)) return byId.get(entry?.id) || null;
    entry.orderIdx = roster.length;
    byId.set(entry.id, entry); roster.push(entry); return entry;
  };

  for (const s of Array.isArray(nativeState?.recentSubagents) ? nativeState.recentSubagents : []) {
    const id = String(s?.conversationId || `native:${s?.name || roster.length}`);
    addRoster(makeSubPersona({ id, seed: id, rawName: s?.name || s?.role || 'Subagent', role: s?.name || s?.role || 'Subagent', duty: s?.duty || s?.detail || '', model: s?.model || '', status: s?.status || 'done', source: 'subagent', sourceLabel: '서브', usedNames }));
  }
  for (const tn of Array.isArray(nativeState?.turns) ? nativeState.turns : []) {
    if (tn?.role !== 'subagent' || !tn.subagent) continue;
    const sa = tn.subagent, id = String(sa.id || `native:${sa.name || roster.length}`);
    if (!byId.has(id)) addRoster(makeSubPersona({ id, seed: id, rawName: sa.name || sa.role || 'Subagent', role: sa.name || sa.role || 'Subagent', duty: sa.duty || '', model: sa.model || '', status: sa.status || 'done', source: 'subagent', sourceLabel: '서브', usedNames }));
  }

  const swarm = nativeState?.swarm;
  if (swarm && typeof swarm === 'object') {
    const swMap = new Map();
    for (const m of Array.isArray(swarm.members) ? swarm.members : []) {
      if (!m?.name || m.name === 'coordinator') continue;
      const id = `swarm:${m.name}`;
      const entry = addRoster(makeSubPersona({ id, seed: id, rawName: m.name, role: m.role && m.role !== 'worker' ? `${m.name} · ${m.role}` : m.name, duty: m.task || swarm.title || '', model: m.model || '', status: m.phase || 'waiting', source: 'swarm', sourceLabel: 'Swarm', usedNames }));
      if (entry) swMap.set(m.name, entry);
    }
    for (const post of (Array.isArray(swarm.recentBoard) ? swarm.recentBoard : []).slice(-16)) {
      const ag = String(post?.agent || '').trim(), body = String(post?.text || post?.preview || '').trim();
      if (!ag || ag === 'coordinator' || !body) continue;
      const id = `swarm:${ag}`;
      const sub = swMap.get(ag) || addRoster(makeSubPersona({ id, seed: id, rawName: ag, role: ag, duty: swarm.title || '', status: 'done', source: 'swarm', sourceLabel: 'Swarm', usedNames }));
      extraReports.push({ id: `sw-${post.seq || extraReports.length}-${ag}`, role: 'subagent', source: 'swarm', at: String(post.time || ''), text: body, title: extractReportTitle(body) || `${sub.role} 보드 보고`, subagent: sub, ...classifySubBadge('swarm', body, sub.status), mentions: Array.isArray(post.mentions) ? post.mentions : [] });
    }
  }

  for (const dn of Array.isArray(nativeState?.dagReports) ? nativeState.dagReports : []) {
    if (!dn?.id) continue;
    const id = `dag:${dn.runKey || 'run'}:${dn.id}`, wave = Number.isInteger(dn.wave) && dn.wave > 0 ? dn.wave : 1;
    const sub = addRoster(makeSubPersona({ id, seed: id, rawName: dn.id, role: dn.route ? `${dn.id} · ${dn.route}` : dn.id, duty: dn.runName || '', model: dn.model || '', status: dn.status || 'pending', source: 'dag', sourceLabel: `DAG W${wave}`, wave, hcAddress: dn.laneAddress || '', usedNames }));
    const body = dn.error ? `오류: ${dn.error}${dn.preview ? `\n\n${dn.preview}` : ''}` : String(dn.preview || '').trim();
    if (body) extraReports.push({ id: `dag-${id}`, role: 'subagent', source: 'dag', at: String(dn.at || ''), text: body, title: extractReportTitle(body) || `${dn.runName || 'DAG'} · ${dn.id}`, subagent: sub, hcAddress: dn.laneAddress || '', ...classifySubBadge('dag', body, sub.status, wave) });
  }

  const hcSeen = new Set();
  for (const ch of [...(Array.isArray(hcChildren) ? hcChildren : []), ...(Array.isArray(nativeState?.hcLanes) ? nativeState.hcLanes : [])]) {
    const addr = String(ch?.address || '').trim();
    if (!addr || addr === target?.address || hcSeen.has(addr)) continue;
    hcSeen.add(addr);
    const p = resolveSessionPersona(ch, personaStore, usedNames, null, dutyMap);
    const sub = addRoster({ id: `hc:${addr}`, displayName: p.displayName, handle: p.handle, monogram: p.monogram, colorIdx: p.colorIdx, avatarIcon: p.avatarIcon || 'monogram', provider: p.provider || 'generic', program: p.program || null, rawName: ch.name || bareAddr(addr), role: p.role || ch.category || ch.name || bareAddr(addr), duty: p.duty || ch.detail || ch.title || '', model: ch.model || ch.program?.name || '', status: normalizeSubStatus(ch.status), source: 'hc', sourceLabel: 'HC 서브', wave: 0, hcAddress: addr });
    const nat = mapGet(nativeDataMap, addr), tr = mapGet(transcriptsMap, addr);
    const turns = Array.isArray(nat?.turns) && nat.turns.length ? nat.turns : (tr?.turns || []);
    const lastAgent = [...turns].reverse().find((x) => x && x.role !== 'user' && String(x.text || '').trim());
    const body = String(lastAgent?.text || ch.detail || '').trim();
    if (body) extraReports.push({ id: `hc-${addr}`, role: 'subagent', source: 'hc', at: String(lastAgent?.at || ''), text: body, title: extractReportTitle(body) || `${sub.role} 실행 보고`, subagent: sub, hcAddress: addr, ...classifySubBadge('hc', body, sub.status) });
  }

  const rank = (s) => (s.status === 'blocked' ? 0 : s.status === 'failed' ? 1 : s.status === 'working' ? 2 : 3);
  roster.sort((a, b) => (rank(a) - rank(b)) || ((b.orderIdx || 0) - (a.orderIdx || 0)));
  const counts = { total: roster.length, working: roster.filter((x) => x.status === 'working').length, done: roster.filter((x) => x.status === 'done').length, failed: roster.filter((x) => x.status === 'failed' || x.status === 'blocked').length };
  return { roster: roster.slice(0, MAX_SUB_ROSTER), byId, extraReports, counts };
};

export const mergeMainChatTimeline = ({ turns = [], subordinates = null, showReports = true, filterSubId = '' } = {}) => {
  const byId = subordinates?.byId || new Map(), list = [], seenSubKeys = new Set();
  let seq = 0, lastTs = 0, subCount = 0;

  const onlySub = Boolean(filterSubId);
  const matchSub = (id) => (!filterSubId || filterSubId === '__all_sub__' || id === filterSubId);

  for (const tn of Array.isArray(turns) ? turns : []) {
    if (!tn) continue;
    const ts = parseIsoMs(tn.at), sortTs = ts > 0 ? ts : (lastTs > 0 ? lastTs + 1 : seq + 1);
    lastTs = sortTs;
    if (tn.role === 'subagent') {
      subCount += 1;
      if (!showReports && !onlySub) continue;
      const rawSub = tn.subagent || {}, subId = String(rawSub.id || `native:${rawSub.name || seq}`);
      if (!matchSub(subId)) continue;
      const sub = byId.get(subId) || { id: subId, displayName: rawSub.name || 'Subagent', handle: slugifyHandle(rawSub.name || 'sub', 'sub'), monogram: makeMonogram(rawSub.name || 'Sub'), colorIdx: hashString(subId) % PERSONA_COLOR_COUNT, avatarIcon: 'monogram', provider: inferSubProvider(rawSub.model, tn.source), role: rawSub.role || rawSub.name || 'Subagent', duty: rawSub.duty || '', model: rawSub.model || '', status: normalizeSubStatus(rawSub.status || 'done'), source: tn.source || 'subagent', sourceLabel: '서브', hcAddress: '' };
      const k = `${sub.id}|${normKey(tn.text)}`;
      if (seenSubKeys.has(k)) continue;
      seenSubKeys.add(k);
      list.push({ ...tn, isSubReport: true, id: `sub-turn-${seq}`, subagent: sub, title: extractReportTitle(tn.text) || `${sub.role} 보고`, ...classifySubBadge(sub.source, tn.text, sub.status, sub.wave), sortTs, orderSeq: seq++ });
      continue;
    }
    if (!onlySub) list.push({ ...tn, isSubReport: false, sortTs, orderSeq: seq++ });
  }

  for (const rep of Array.isArray(subordinates?.extraReports) ? subordinates.extraReports : []) {
    subCount += 1;
    if ((!showReports && !onlySub) || !rep?.text) continue;
    const subId = String(rep.subagent?.id || '');
    if (!matchSub(subId)) continue;
    const k = `${subId}|${normKey(rep.text)}`;
    if (seenSubKeys.has(k)) continue;
    seenSubKeys.add(k);
    const ts = parseIsoMs(rep.at), sortTs = ts > 0 ? ts : (lastTs > 0 ? lastTs + 1 : seq + 1);
    lastTs = Math.max(lastTs, sortTs);
    list.push({ ...rep, isSubReport: true, sortTs, orderSeq: seq++ });
  }

  list.sort((a, b) => (a.sortTs - b.sortTs) || (a.orderSeq - b.orderSeq));
  const subIdx = list.map((it, idx) => (it.isSubReport ? idx : -1)).filter((i) => i >= 0);
  const dropSet = subIdx.length > MAX_SUB_FEED_ITEMS ? new Set(subIdx.slice(0, subIdx.length - MAX_SUB_FEED_ITEMS)) : null;
  return { items: dropSet ? list.filter((_, idx) => !dropSet.has(idx)) : list, totalSubReports: subCount };
};

export const resolveSubViewState = (raw, targetAddr = '') => {
  const s = raw && typeof raw === 'object' ? raw : {};
  const showReports = s.showReports !== false;
  const filterSubId = (!s.targetAddr || !targetAddr || s.targetAddr === targetAddr) ? String(s.filterSubId || '') : '';
  return { showReports, filterSubId };
};

export const formatSubordinateFeedbackPrefix = (item) => {
  const sub = item?.subagent || {}, name = sub.displayName || 'Subagent';
  const role = sub.role && sub.role !== name ? ` (${sub.role})` : '';
  return `[서브 보고 참조 · ${name}${role}] `;
};

const lastTurnSig = (turns) => {
  const n = Array.isArray(turns) ? turns.length : 0;
  if (!n) return '0';
  const last = turns[n - 1];
  return `${n}:${last?.role || ''}:${last?.at || ''}:${String(last?.text || '').length}`;
};

export const getMainSubordinatesMemo = (ctx, { personaStore = null, dutyMap = null, cacheKey = '_subMemo' } = {}) => {
  const { view, target, nativeState, subItems = [], activePersona } = ctx || {};
  if (!target?.address || target.isRoom || target.isDori) return null;
  const hcChildren = (subItems || []).filter((s) => s?.parentAddress === target.address);
  const subSig = (nativeState?.recentSubagents || []).map((s) => `${s?.conversationId || s?.name || ''}:${s?.status || ''}`).join(',');
  const swMemSig = (nativeState?.swarm?.members || []).map((m) => `${m?.name || ''}:${m?.phase || ''}:${String(m?.task || '').length}`).join(',');
  const swBoard = nativeState?.swarm?.recentBoard || [];
  const swBoardSig = swBoard.length ? `${swBoard.length}:${swBoard[swBoard.length - 1]?.seq || ''}:${String(swBoard[swBoard.length - 1]?.text || '').length}` : '0';
  const dagSig = (nativeState?.dagReports || []).map((d) => `${d?.id || ''}:${d?.status || ''}:${d?.at || ''}:${String(d?.preview || '').length}:${String(d?.error || '').length}`).join(',');
  const hcSig = hcChildren.map((c) => `${c.address}:${c.status || ''}:${lastTurnSig(view?.nativeData?.get?.(c.address)?.turns)}:${lastTurnSig(view?.transcripts?.get?.(c.address)?.turns)}`).join(',');
  const storeRev = Object.values(personaStore?.byAddress || {}).reduce((a, v) => a + (v?.updatedAt || 1), 0);
  const dutyRev = Object.values(dutyMap || {}).reduce((a, v) => a + (v?.updatedAt || 1), 0);
  const sig = [target.address, activePersona?.displayName || '', subSig, lastTurnSig(nativeState?.turns), swMemSig, swBoardSig, dagSig, hcSig, storeRev, dutyRev].join('|');
  if (view?.[cacheKey]?.sig === sig) return view[cacheKey].val;
  const val = collectMainSubordinates({
    target, mainPersona: activePersona, nativeState, hcChildren,
    transcriptsMap: view?.transcripts, nativeDataMap: view?.nativeData, personaStore, dutyMap,
  });
  if (view) view[cacheKey] = { sig, val };
  return val;
};
