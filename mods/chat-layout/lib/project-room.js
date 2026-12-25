import { buildChannelItems, describeSubTerminal } from './channels.js';
import { classifySpaceVisibility, collectDoriManagedAddresses } from './dori-visibility.js';
import { bareAddr, shortPath } from './format.js';
import {
  ROOM_PREFIX, collectForeignAddresses, filterSpaceItemsByWorkspace, isRoomAddress, makeRoomAddress, parseRoomAddress,
  resolveEffectiveSpaceRoots, roomSentKey, roomSpaceIdFromAddress, roomWorkspaceCwdFromAddress, shouldIncludeHeadlessTerminal,
} from './room-scope.js';
import { normWorkspacePath } from './sidebar-groups.js';
import { isSentEntryReflected } from './transcript.js';

export { ROOM_PREFIX, isRoomAddress, makeRoomAddress, parseRoomAddress, roomSentKey, roomSpaceIdFromAddress, roomWorkspaceCwdFromAddress };
export const ROOM_WINDOW_INIT = 40;
export const ROOM_WINDOW_STEP = 30;
export const MAX_ROOM_SESSIONS = 10;

const isLive = (s) => Boolean(s && s.isLive !== false && s.state !== 'dead' && s.state !== 'exited' && s.status !== 'dead' && s.status !== 'exited');
const mapGet = (m, k) => (m && typeof m.get === 'function' ? m.get(k) : m?.[k]);
const addrMach = (a) => (String(a || '').includes('/') ? String(a).split('/')[0] : null);
const normKey = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 120);
const stripContextPrefix = (s) => String(s || '').replace(/^\[To: [^\r\n]+\]\r?\n/, '');
const stripMentionTokens = (s) => String(s || '').replace(/(^|[\s(\[{<,:;"'`]|[^\x00-\x7F])@[A-Za-z0-9가-힣._-]+/g, '$1').replace(/\s+/g, ' ').trim();

export const makeRoomTarget = (space, sessions = [], workspaceCwd = '', workspaceLabel = '') => {
  const list = Array.isArray(sessions) ? sessions : [];
  const workingCount = list.filter((s) => s?.status === 'working').length;
  const blockedCount = list.filter((s) => s?.status === 'blocked').length;
  const aggStatus = (blockedCount > 0 || space?.status === 'blocked') ? 'blocked'
    : (workingCount > 0 ? 'working' : (list.some((s) => s?.status === 'done' || s?.isAgent) ? 'done' : 'idle'));
  const wsCwd = normWorkspacePath(workspaceCwd);
  const cwd = wsCwd || space?.folder || list[0]?.cwd || null;
  const label = String(workspaceLabel || (wsCwd ? shortPath(wsCwd) : '') || space?.name || 'project');
  return {
    address: makeRoomAddress(space?.id, wsCwd), isRoom: true, isDori: false, isAgent: true, isSubAgent: false,
    spaceId: space?.id || '', spaceName: space?.name || '', workspaceCwd: wsCwd, name: `# ${label}`, tabLabel: '채널 룸',
    machine: space?.machine || null, cwd, folder: shortPath(cwd || ''), status: aggStatus,
    memberCount: list.length, workingCount, blockedCount, liveCount: list.filter(isLive).length, program: null,
  };
};

const attachLane = (session, lanes) => {
  if (Array.isArray(lanes) && lanes.length && session?.address) {
    const sAddr = session.address, sBare = bareAddr(sAddr), sMach = session.machine ?? addrMach(sAddr);
    const lane = lanes.find((ln) => { const lAddr = String(ln?.address || ln?.addr || ln?.terminal || ln?.rawId || ''); return lAddr && (lAddr === sAddr || (bareAddr(lAddr) === sBare && (ln?.machine !== undefined ? (ln.machine || null) : addrMach(lAddr)) === (sMach ?? null))); });
    if (lane) return { ...session, hcLaneReports: Array.isArray(lane.reports) ? lane.reports : [], hcLaneCheckpoints: Array.isArray(lane.checkpoints) ? lane.checkpoints : [], hcClaimEvidence: Array.isArray(lane.claimEvidence) ? lane.claimEvidence : (lane.claimEvidence ? [lane.claimEvidence] : []), hcLaneDone: Boolean(lane.done), hcLaneTitle: lane.title || '' };
  }
  return session;
};

export const collectProjectSessions = ({ space, workspaceCwd = '', allSpaces = [], allPanes = [], allAgents = [], liveTerminals = [], doriHcData = null, doriInfo = null, hiddenAddrs = null } = {}) => {
  if (!space) return [];
  const hidden = hiddenAddrs || collectDoriManagedAddresses({ doriInfo, hcData: doriHcData, liveTerminals });
  const rawItems = buildChannelItems(space, allPanes, allAgents, liveTerminals);
  const vis = classifySpaceVisibility({ tabItems: rawItems.tabItems, subItems: rawItems.subItems, hiddenAddrs: hidden });
  const { tabItems, subItems } = filterSpaceItemsByWorkspace(vis.tabItems, vis.subItems, space, workspaceCwd);
  const ranked = [], seen = new Set(), spaceMach = space.machine ?? null;
  const push = (it, rank) => { if (it?.address && !seen.has(it.address) && !hidden.has(it.address)) { seen.add(it.address); ranked.push({ item: attachLane(it, doriHcData?.lanes), rank }); } };
  for (const it of tabItems) push(it, 0);
  for (const it of subItems) push(it, 1);
  const foreign = collectForeignAddresses({ space, allPanes, allAgents, liveTerminals });
  const { roots, exactRoot } = resolveEffectiveSpaceRoots({ space, tabItems, workspaceCwd });
  for (const tm of Array.isArray(liveTerminals) ? liveTerminals : []) {
    if (tm?.state !== 'live' || !tm?.address || seen.has(tm.address) || foreign.has(tm.address) || hidden.has(tm.address) || addrMach(tm.address) !== spaceMach) continue;
    if (shouldIncludeHeadlessTerminal({ tm, space, roots, exactRoot, workspaceCwd, allSpaces, spaceMach })) push({ ...describeSubTerminal(tm, null), spaceId: space.id, spaceName: space.name || '', isHeadless: true }, 2);
  }
  const tier = (e) => (e.item.status === 'blocked' ? 0 : e.item.status === 'working' ? 1 : 2) * 10 + e.rank;
  return ranked.sort((a, b) => tier(a) - tier(b)).slice(0, MAX_ROOM_SESSIONS).map((x) => x.item);
};

export const extractReportTitle = (text) => {
  const s = String(text || '').trim();
  if (!s) return '';
  const clip = (v) => (v.length > 64 ? `${v.slice(0, 61)}...` : v);
  const heading = s.match(/^#{1,6}\s+(.+)$/m);
  if (heading) { const clean = heading[1].replace(/\s*#+\s*$/, '').replace(/\s+/g, ' ').trim(); if (clean) return clip(clean); }
  for (const raw of s.split(/\r?\n/)) {
    const line = raw.trim();
    if (line && !/^```/.test(line) && !/^[-*_]{3,}$/.test(line)) return clip(line.replace(/\s+/g, ' ').trim());
  }
  return '';
};

export const classifyRoomMessage = ({ turn, session = null, pendingPrompt = null } = {}) => {
  if (pendingPrompt || turn?.kind === 'approval') return { kind: 'approval', badgeLabel: '승인 요청', title: String(pendingPrompt?.title || extractReportTitle(turn?.text) || '승인 대기'), tone: 'blocked' };
  if (turn?.kind === 'checkpoint' || turn?.kind === 'progress') return { kind: 'progress', badgeLabel: '진행 상황', title: String(turn?.step || extractReportTitle(turn?.text) || '진행 중'), tone: 'working' };
  if (turn?.reportKind === 'claim') return { kind: 'report', badgeLabel: '완료 보고', title: extractReportTitle(turn?.text) || '완료 보고', tone: 'done' };
  const text = String(turn?.text || ''), listCount = (text.match(/^\s*(?:[-*+]|\d+\.)\s+/gm) || []).length, nlCount = (text.match(/\n/g) || []).length;
  const structured = /^#{1,3}\s+/m.test(text) || /\n\|[-:\s|]+\|/.test(text) || listCount >= 3 || (text.length >= 220 && nlCount >= 3);
  if (turn?.reportKind || structured) return { kind: 'report', badgeLabel: '리포트', title: extractReportTitle(text) || '세션 리포트', tone: 'persona' };
  return { kind: 'chat', badgeLabel: '', title: '', tone: 'persona' };
};

const parseTurnTs = (at) => {
  if (typeof at === 'number' && Number.isFinite(at) && at > 0) return at < 1e12 ? at * 1000 : at;
  const s = typeof at === 'string' ? at.trim() : '';
  if (!s) return 0;
  const n = /^\d+(?:\.\d+)?$/.test(s) ? Number(s) : Date.parse(s);
  return Number.isFinite(n) && n > 0 ? (/^\d/.test(s) && n < 1e12 ? n * 1000 : n) : 0;
};

const toLaneTurn = (e, kind, reportKind) => {
  if (typeof e === 'string') return e.trim() ? { role: 'agent', kind, reportKind, text: e.trim(), at: '' } : null;
  const text = e && typeof e === 'object' ? String(e.text || e.summary || e.body || e.title || e.step || '').trim() : '';
  return text ? { role: 'agent', kind: e.kind || kind, reportKind: e.reportKind || reportKind, step: e.step || e.title || '', text, at: e.at || e.ts || '' } : null;
};

const makeUserItem = ({ id, address, text, recipients, status, error, tsMs, sortTs, orderSeq }) => ({
  id, address, role: 'user', senderKey: 'user', persona: null, session: null, text: String(text || ''),
  recipients, deliveryStatus: status || 'sent', error: error || '', tsMs, sortTs, orderSeq,
  kind: 'chat', badgeLabel: '', title: '', tone: 'user', compact: false,
});

export const buildProjectRoomFeed = ({
  sessions = [], personaMap = new Map(), nativeDataMap = new Map(), transcriptMap = new Map(),
  sentMap = new Map(), roomSent = [], firstSeenMap = null, filter = 'all', filterPersonaAddr = '',
} = {}) => {
  const all = [], seenSent = new Set();
  const sentMatchers = (Array.isArray(roomSent) ? roomSent : []).filter(Boolean).map((m) => {
    const recips = Array.isArray(m.recipients) ? m.recipients : (m.targetAddr ? [m.targetAddr] : []);
    const bodies = new Set([normKey(m.cleanText), normKey(m.text), normKey(stripMentionTokens(m.text))].filter(Boolean));
    return { recips: new Set(recips), bodies, tsMs: parseTurnTs(m.at || m.tsMs) };
  });
  const isEchoOfRoomSent = (addr, cleanBody, tsMs) => sentMatchers.some((sm) =>
    (sm.recips.has(addr) || sm.recips.has('__all__')) && sm.bodies.has(cleanBody)
    && (!(tsMs > 0 && sm.tsMs > 0) || Math.abs(tsMs - sm.tsMs) <= 300000));
  const echoedUsers = new Map();
  let seq = 0;
  for (const session of Array.isArray(sessions) ? sessions : []) {
    const addr = session?.address || '', persona = mapGet(personaMap, addr) || null;
    const nat = mapGet(nativeDataMap, addr) || null, tr = mapGet(transcriptMap, addr) || null;
    const rawTurns = (Array.isArray(nat?.turns) && nat.turns.length > 0 ? nat.turns : (tr?.turns || [])).slice(-20);
    const seenKeys = new Set();
    let lastTs = Number(session?.createdMs) > 0 ? Number(session.createdMs) : 0;
    const isSubSess = Boolean(session?.isSubAgent), parentAddr = isSubSess ? String(session?.parentAddress || '') : '';
    const parentPersona = parentAddr ? (mapGet(personaMap, parentAddr) || null) : null;
    const pushTurn = (turn, pendingPrompt = null) => {
      const rawText = String(turn?.text || ''), role = turn?.role || 'agent', tsMs = parseTurnTs(turn?.at);
      const isNativeSub = role === 'subagent', isSubReport = isNativeSub || (isSubSess && role !== 'user');
      const text = role === 'user' ? stripContextPrefix(rawText) : rawText, key = normKey(text);
      if (role === 'user' && key) {
        if (isEchoOfRoomSent(addr, key, tsMs)) return;
        const prevEcho = echoedUsers.get(key);
        if (prevEcho && (!(tsMs > 0 && prevEcho.tsMs > 0) || Math.abs(tsMs - prevEcho.tsMs) <= 15000)) { if (addr && !prevEcho.recipients.includes(addr)) prevEcho.recipients.push(addr); return; }
      }
      const seenTs = tsMs === 0 && key ? (Number(mapGet(firstSeenMap, `${addr}|${key}`)) || 0) : 0;
      const sortTs = tsMs > 0 ? tsMs : (seenTs > 0 ? seenTs : (lastTs > 0 ? lastTs + 1 : seq + 1));
      lastTs = sortTs;
      const subObj = isNativeSub ? (turn.subagent || { displayName: 'Subagent', role: 'Subagent' }) : (isSubSess ? persona : null);
      const cls = role === 'user' ? { kind: 'chat', badgeLabel: '', title: '', tone: 'user' }
        : (isSubReport ? { kind: 'report', badgeLabel: isNativeSub ? '서브 보고' : 'HC 하위 레인', title: extractReportTitle(text) || `${subObj?.displayName || subObj?.name || '하위 레인'} 보고`, tone: session?.status === 'working' ? 'working' : 'persona' }
          : classifyRoomMessage({ turn, session, pendingPrompt }));
      if (key) seenKeys.add(key);
      const entry = { id: `${addr || 'room'}:${seq}`, address: addr, role: isNativeSub ? 'agent' : role, isSubReport, parentAddress: isNativeSub ? addr : parentAddr, parentPersona: isNativeSub ? persona : parentPersona, subagent: subObj, senderKey: role === 'user' ? 'user' : (isSubReport ? `sub:${subObj?.id || addr}` : (persona?.id || addr || 'agent')), persona, session, text, recipients: role === 'user' && addr ? [addr] : [], at: turn?.at || '', model: turn?.model || subObj?.model || '', images: Array.isArray(turn?.images) ? turn.images : [], artifacts: Array.isArray(turn?.artifacts) ? turn.artifacts : [], artifact: pendingPrompt?.artifact || null, pendingPrompt: pendingPrompt || null, work: Array.isArray(turn?.work) ? turn.work : [], tools: Array.isArray(turn?.tools) ? turn.tools : [], tsMs, sortTs, orderSeq: seq++, ...cls, compact: false };
      if (role === 'user' && key) echoedUsers.set(key, entry);
      all.push(entry);
    };
    for (const tn of rawTurns) pushTurn(tn);
    const extras = [...(session?.hcLaneReports || []).map((e) => toLaneTurn(e, undefined, 'report')), ...(session?.hcLaneCheckpoints || []).map((e) => toLaneTurn(e, 'checkpoint', undefined)), ...(session?.hcClaimEvidence || []).map((e) => toLaneTurn(e, undefined, 'claim'))].filter(Boolean);
    for (let i = Math.max(0, extras.length - 8), added = 0; i < extras.length && added < 4; i += 1) { const k = normKey(extras[i].text); if (k && !seenKeys.has(k)) { added += 1; pushTurn(extras[i]); } }
    if (nat?.pendingPrompt && !all.some((it) => it.address === addr && it.kind === 'approval')) {
      const pp = nat.pendingPrompt, pTxt = String(pp.text || pp.body || pp.artifact?.summary || pp.artifact?.name || pp.title || '승인 대기');
      pushTurn({ role: 'agent', kind: 'approval', text: pTxt, artifacts: pp.artifact?.path ? [pp.artifact] : [] }, pp);
    }
    if (session?.status === 'working' && nat?.activeTodoPreview) {
      const p = nat.activeTodoPreview, step = typeof p === 'string' ? p : String(p.step || p.title || p.text || ''), text = typeof p === 'string' ? p : String(p.text || p.step || p.title || '');
      if (text) pushTurn({ role: 'agent', kind: 'progress', step, text });
    }
    for (const sm of Array.isArray(mapGet(sentMap, addr)) ? mapGet(sentMap, addr) : []) {
      if (!sm || isSentEntryReflected(sm, rawTurns, tr?.raw || '')) continue;
      const smKey = normKey(stripContextPrefix(sm.text)), tsMs = parseTurnTs(sm.at || sm.tsMs);
      if (smKey && isEchoOfRoomSent(addr, smKey, tsMs)) continue;
      seenSent.add(`${addr}|${smKey}`);
      all.push(makeUserItem({ id: sm.id || `sent-map:${seq}`, address: addr, text: sm.text, recipients: [addr], status: sm.status, error: sm.error, tsMs, sortTs: tsMs > 0 ? tsMs : (lastTs > 0 ? lastTs + 1 : seq + 1), orderSeq: seq++ }));
    }
  }
  for (const m of Array.isArray(roomSent) ? roomSent : []) {
    if (!m) continue;
    const recipients = Array.isArray(m.recipients) ? m.recipients : (m.targetAddr ? [m.targetAddr] : []), tsMs = parseTurnTs(m.at || m.tsMs);
    if (recipients.length === 1 && seenSent.has(`${recipients[0]}|${normKey(m.text)}`)) continue;
    all.push(makeUserItem({ id: m.id || `sent:${seq}`, address: m.targetAddr || recipients[0] || '', text: m.text, recipients, status: m.deliveryStatus || m.status, error: m.error, tsMs, sortTs: tsMs > 0 ? tsMs : seq + 1, orderSeq: seq++ }));
  }
  all.sort((a, b) => (a.sortTs - b.sortTs) || (a.orderSeq - b.orderSeq));
  const isRep = (it) => it.kind === 'report' || it.kind === 'approval' || it.kind === 'progress';
  const totalCount = all.length, reportCount = all.filter(isRep).length, approvalCount = all.filter((it) => it.kind === 'approval').length;
  let items = filter === 'reports' ? all.filter(isRep) : (filter === 'approvals' ? all.filter((it) => it.kind === 'approval') : all);
  if (filterPersonaAddr) items = items.filter((it) => (it.role !== 'user' && (it.address === filterPersonaAddr || it.parentAddress === filterPersonaAddr)) || (it.role === 'user' && (it.address === filterPersonaAddr || it.recipients?.includes(filterPersonaAddr))));
  items = items.map((it, idx) => { const prev = idx > 0 ? items[idx - 1] : null; return { ...it, compact: Boolean(prev && prev.senderKey === it.senderKey && prev.role === it.role && prev.kind === 'chat' && it.kind === 'chat' && (!(it.tsMs > 0 && prev.tsMs > 0) || Math.abs(it.tsMs - prev.tsMs) <= 180000)) }; });
  return { items, totalCount, reportCount, approvalCount };
};

const MENTION_BEFORE_RE = /[\s(\[{<,:;"'`]|[^\x00-\x7F]/;

export const detectPersonaMention = (draft, manualOpen = false, dismissedAt = null, cursor = null) => {
  const s = String(draft || '');
  const effCursor = typeof dismissedAt === 'number' && cursor === null ? dismissedAt : cursor;
  const effDismissed = typeof dismissedAt === 'string' ? dismissedAt : null;
  if (!manualOpen && effDismissed !== null && effDismissed === s) return { open: false, query: '', startIndex: -1, endIndex: -1 };
  const end = Number.isInteger(effCursor) && effCursor >= 0 && effCursor <= s.length ? effCursor : s.length;
  const prefix = s.slice(0, end), m = /@([^\s@]*)$/.exec(prefix);
  if (m) {
    const query = m[1] || '', startIndex = end - query.length - 1, before = startIndex > 0 ? prefix[startIndex - 1] : '';
    if (!before || MENTION_BEFORE_RE.test(before)) return { open: true, query, startIndex, endIndex: end };
  }
  return manualOpen ? { open: true, query: '', startIndex: end, endIndex: end } : { open: false, query: '', startIndex: -1, endIndex: -1 };
};

export const buildPersonaMentionCandidates = (sessions = [], personaMap = new Map()) => {
  const list = (Array.isArray(sessions) ? sessions : []).filter((s) => s?.address && !s.isSubAgent), live = list.filter(isLive);
  return [
    ...(live.length >= 2 ? [{ id: 'all', address: '__all__', shortAddr: 'all', handle: 'all', displayName: '모두', role: `${live.length}개 메인 세션`, colorIdx: 0, avatarIcon: 'sparkles', monogram: 'ALL', status: 'working', isAll: true }] : []),
    ...list.map((s) => {
      const p = mapGet(personaMap, s.address) || null, shortAddr = bareAddr(s.address), handle = String(p?.handle || shortAddr || s.name || 'agent'), displayName = String(p?.displayName || s.name || handle);
      return { id: p?.id || s.address, address: s.address, shortAddr, handle, displayName, role: String(p?.role || s.program?.name || s.tmAgent || ''), duty: String(p?.duty || ''), runtime: String(p?.runtime || ''), colorIdx: Number.isInteger(p?.colorIdx) ? p.colorIdx : 0, avatarIcon: String(p?.avatarIcon || 'bot'), monogram: String(p?.monogram || displayName.slice(0, 2).toUpperCase()), status: s.status || 'idle', isAll: false };
    }),
  ];
};

export const filterPersonaMentions = (candidates = [], query = '') => {
  const q = String(query || '').trim().replace(/^@+/, '').toLowerCase();
  if (!q) return Array.isArray(candidates) ? candidates : [];
  const scored = [];
  for (const c of Array.isArray(candidates) ? candidates : []) {
    const h = String(c.handle || '').toLowerCase(), d = String(c.displayName || '').toLowerCase(), r = `${c.role || ''} ${c.duty || ''}`.toLowerCase(), a = String(c.shortAddr || '').toLowerCase();
    const score = h === q ? 100 : (h.startsWith(q) ? 85 : (d.startsWith(q) ? 75 : ((h.includes(q) || d.includes(q) || r.includes(q) || a.includes(q)) ? 45 : 0)));
    if (score > 0) scored.push({ c, score });
  }
  return scored.sort((a, b) => (b.score - a.score) || String(a.c.handle).localeCompare(String(b.c.handle))).map((x) => x.c);
};

export const splicePersonaMention = (draft, det, candidate) => {
  const s = String(draft || ''), handle = String(candidate?.handle || '').trim();
  if (!handle) return { text: s, cursor: s.length };
  const token = `@${handle}`;
  if (det && det.startIndex >= 0 && det.endIndex >= det.startIndex && s[det.startIndex] === '@') {
    const before = s.slice(0, det.startIndex), after = s.slice(det.endIndex), trail = after.startsWith(' ') ? '' : ' ';
    return { text: `${before}${token}${trail}${after}`, cursor: before.length + token.length + 1 };
  }
  const at = det && det.startIndex >= 0 && det.startIndex <= s.length ? det.startIndex : s.length;
  const before = s.slice(0, at), after = s.slice(at), sep = before && !/[\s(\[{,:]$/.test(before) ? ' ' : '', trail = after.startsWith(' ') ? '' : ' ';
  return { text: `${before}${sep}${token}${trail}${after}`, cursor: before.length + sep.length + token.length + 1 };
};

export const resolveRoomRecipients = ({ text, sessions = [], personaMap = new Map(), replyTargetAddr = '', defaultTargetAddr = '' } = {}) => {
  const raw = String(text || ''), list = (Array.isArray(sessions) ? sessions : []).filter((s) => s && !s.isSubAgent), live = list.filter(isLive);
  const bcast = () => { const a = live.filter((s) => s?.isAgent); return a.length > 0 ? a : live; };
  const re = /(^|[\s(\[{<,:;"'`]|[^\x00-\x7F])@([A-Za-z0-9가-힣._-]+)/g, tokens = [];
  for (let m; (m = re.exec(raw)) !== null;) tokens.push({ token: m[2], start: m.index + m[1].length, end: m.index + m[0].length });
  const strip = (ranges) => { if (!ranges.length) return raw; let out = '', pos = 0; for (const r of ranges) { out += raw.slice(pos, r.start); pos = r.end; } return (out + raw.slice(pos)).replace(/[ \t]{2,}/g, ' ').trim(); };
  const bcastTokens = tokens.filter((t) => ['all', 'everyone', '모두'].includes(t.token.toLowerCase()));
  if (bcastTokens.length > 0) return { mode: 'broadcast', targets: bcast(), matchedHandles: ['all'], cleanText: strip(bcastTokens) };
  const targets = [], matchedHandles = [], matchedRanges = [], seen = new Set();
  for (const tk of tokens) {
    const q = tk.token.toLowerCase();
    const hit = list.find((s) => { const p = mapGet(personaMap, s?.address); return p?.handle?.toLowerCase() === q || p?.displayName?.toLowerCase() === q || bareAddr(s?.address).toLowerCase() === q || String(s?.address || '').toLowerCase() === q || String(s?.name || '').toLowerCase() === q; });
    if (!hit) continue;
    matchedRanges.push(tk);
    if (!seen.has(hit.address)) { seen.add(hit.address); targets.push(hit); matchedHandles.push(String(mapGet(personaMap, hit.address)?.handle || bareAddr(hit.address) || tk.token)); }
  }
  if (targets.length > 0) return { mode: 'mention', targets, matchedHandles, cleanText: strip(matchedRanges) };
  const handleOf = (s) => String(mapGet(personaMap, s?.address)?.handle || bareAddr(s?.address) || '');
  if (replyTargetAddr) { const hit = list.find((s) => s?.address === replyTargetAddr); if (hit) return { mode: 'reply', targets: [hit], matchedHandles: [handleOf(hit)].filter(Boolean), cleanText: raw }; }
  if (defaultTargetAddr === '__all__') return { mode: 'broadcast', targets: bcast(), matchedHandles: ['all'], cleanText: raw };
  if (defaultTargetAddr) { const hit = list.find((s) => s?.address === defaultTargetAddr); if (hit) return { mode: 'default', targets: [hit], matchedHandles: [handleOf(hit)].filter(Boolean), cleanText: raw }; }
  const liveAgents = live.filter((s) => s?.isAgent), solo = liveAgents.length === 1 ? liveAgents[0] : (live.length === 1 ? live[0] : null);
  if (solo) return { mode: 'single', targets: [solo], matchedHandles: [handleOf(solo)].filter(Boolean), cleanText: raw };
  return { mode: 'none', targets: [], matchedHandles: [], cleanText: raw };
};
