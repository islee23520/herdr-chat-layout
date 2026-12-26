import { isBridgeAgent, normalizeAgentBusMessages, normalizeAgentRegistry } from './agent-room.js';

const SYNTHETIC_ROOM_RE = /^\[AgentRoom\s*\|\s*[^\]]+\]\s*\(from\s+@/i;
const MAX_CTX_TURNS = 6;
const MAX_CTX_CHARS = 1400;

const normLow = (s) => String(s || '').trim().toLowerCase();
const normMsgKey = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 140);
const makeThreadId = () => `herdr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

export const isSyntheticRoomInbound = (rec) => {
  if (!rec || typeof rec !== 'object') return false;
  if (String(rec.id || '').startsWith('rm_')) return true;
  return SYNTHETIC_ROOM_RE.test(String(rec.text || '').trim());
};

export const isSyntheticRoomOutbox = (rec) => {
  if (!rec || typeof rec !== 'object') return false;
  return String(rec.replyTo || '').startsWith('rm_');
};

export const buildAgentBusTurns = (agentRoom = null, outboxRecords = [], botLabel = 'Dori', inboundRecords = []) => {
  if (!agentRoom || typeof agentRoom !== 'object') return [];
  const reg = normalizeAgentRegistry(agentRoom, botLabel);
  const msgs = normalizeAgentBusMessages(agentRoom.messages || [], reg.maxHops);
  if (msgs.length === 0) return [];
  const byId = new Map(reg.agents.map((a) => [normLow(a.id), a]));
  const bridgeIds = new Set(reg.agents.filter((a) => a.isBridge).map((a) => normLow(a.id)));
  const botLow = normLow(botLabel);
  const leadSet = new Set(['dori', 'lead', botLow].filter(Boolean));
  const outboxKeys = new Set(
    (Array.isArray(outboxRecords) ? outboxRecords : []).map((r) => normMsgKey(r?.text)).filter(Boolean),
  );
  const inboundList = Array.isArray(inboundRecords) ? inboundRecords : [];
  const inboundIds = new Set(inboundList.map((r) => String(r?.id || '').trim()).filter(Boolean));
  const echoKeys = new Set();
  for (const ib of inboundList) {
    const k = normMsgKey(ib?.text);
    if (k) echoKeys.add(`${String(ib?.id || '')}|${k}`);
  }
  for (const ob of Array.isArray(outboxRecords) ? outboxRecords : []) {
    const k = normMsgKey(ob?.text);
    if (k) echoKeys.add(`${String(ob?.replyTo || '')}|${k}`);
  }
  const seenIds = new Set();
  const seenKeys = new Set();
  const out = [];

  for (const m of msgs.slice(-100)) {
    const rawFrom = String(m.fromAgent || '').trim();
    const fromLow = normLow(rawFrom);
    if (!fromLow) continue;
    if (m.id && seenIds.has(m.id)) continue;
    const msgKey = normMsgKey(m.text);

    const fromIsBridge = bridgeIds.has(fromLow) || isBridgeAgent(byId.get(fromLow) || { id: fromLow }, botLabel);
    const originLow = normLow(m.originAgent);
    const originIsBridge = originLow ? (bridgeIds.has(originLow) || isBridgeAgent(byId.get(originLow) || { id: originLow }, botLabel)) : false;
    const isOwnerOrigin = originLow === 'owner' || originLow === 'user' || originLow === 'you';

    if (fromLow === 'owner' || fromLow === 'user' || fromLow === 'you') {
      if (m.viaBridge) continue;
      if (msgKey) echoKeys.add(`${m.threadId || ''}|${msgKey}`);
      const dedupKey = `owner|${m.threadId || ''}|${msgKey}`;
      if (seenKeys.has(dedupKey)) continue;
      if (m.id) seenIds.add(m.id);
      seenKeys.add(dedupKey);
      const mMs = m.at ? Date.parse(m.at) : Number.NaN;
      const alreadyInInbound = (m.threadId && inboundIds.has(m.threadId))
        || inboundList.some((ib) => {
          if (normMsgKey(ib?.text) !== msgKey) return false;
          const ibMs = ib?.at ? Date.parse(ib.at) : Number.NaN;
          const delta = Number.isFinite(mMs) && Number.isFinite(ibMs) ? Math.abs(mMs - ibMs) : 0;
          return delta <= 5000 || (/@/.test(String(ib?.text || '')) && delta <= 120_000);
        });
      if (alreadyInInbound) continue;
      out.push({
        role: 'user', text: m.text, model: 'owner', at: m.at || '', source: 'direct',
        boundThreadKey: '', threadId: m.threadId || '', busId: m.id || '',
        roomMentions: (m.mentions || []).filter((id) => !bridgeIds.has(normLow(id)) && !isBridgeAgent({ id }, botLabel)),
        work: [], media: [],
      });
      continue;
    }

    if (fromIsBridge && (isOwnerOrigin || (originLow && leadSet.has(originLow)))) continue;
    const effLow = (originLow && !originIsBridge && !isOwnerOrigin) ? originLow : fromLow;
    const effIsBridge = !originLow ? fromIsBridge : originIsBridge;
    const viaBridge = m.viaBridge || (fromIsBridge && effLow !== fromLow ? rawFrom : '');

    if (leadSet.has(effLow)) {
      if (msgKey) echoKeys.add(`${m.threadId || ''}|${msgKey}`);
      if (outboxKeys.has(msgKey) || !byId.get(effLow) || effIsBridge) continue;
    }
    if (effIsBridge && (echoKeys.has(`${m.threadId || ''}|${msgKey}`) || outboxKeys.has(msgKey))) continue;

    const dedupKey = `${effLow}|${m.threadId || ''}|${msgKey}`;
    if (seenKeys.has(dedupKey)) continue;
    if (m.id) seenIds.add(m.id);
    seenKeys.add(dedupKey);

    const ag = byId.get(effLow) || null;
    const dispName = ag?.name || (effLow === originLow ? m.originName : '') || (effLow === originLow ? m.originAgent : rawFrom);
    out.push({
      role: 'agent', text: m.text, model: dispName, at: m.at || '', source: 'direct',
      boundThreadKey: '', threadId: m.threadId || '', busId: m.id || '',
      roomAgent: {
        id: ag?.id || effLow, name: dispName, icon: ag?.icon || effLow,
        transport: m.transport || ag?.transport || 'mcp', roomId: m.roomId || 'agent-hub',
        threadId: m.threadId || '', mentions: m.mentions || [], hop: m.hop, maxHops: m.maxHops,
        hopGuarded: Boolean(m.hopGuarded), isBridge: Boolean(effIsBridge), viaBridge,
      },
      work: [], media: [],
    });
  }
  return out;
};

export const buildAgentThreadContext = (turns = [], targetIds = [], boundThreadId = '') => {
  const list = Array.isArray(turns) ? turns : [];
  const tSet = new Set((Array.isArray(targetIds) ? targetIds : []).map(normLow).filter(Boolean));
  let threadId = String(boundThreadId || '').trim();

  if (!threadId && tSet.size === 1) {
    const [onlyId] = [...tSet];
    const groupThreads = new Set();
    const agentsByTh = new Map();
    for (const tn of list) {
      const th = String(tn?.threadId || tn?.roomAgent?.threadId || '').trim();
      if (!th || tn?.roomAgent?.isBridge) continue;
      if (tn?.role === 'user' && Array.isArray(tn.roomMentions) && tn.roomMentions.length > 1) groupThreads.add(th);
      if (tn?.roomAgent?.id) {
        if (!agentsByTh.has(th)) agentsByTh.set(th, new Set());
        agentsByTh.get(th).add(normLow(tn.roomAgent.id));
        if (agentsByTh.get(th).size > 1) groupThreads.add(th);
      }
    }
    for (let i = list.length - 1; i >= Math.max(0, list.length - 24); i -= 1) {
      const tn = list[i];
      const th = String(tn?.threadId || tn?.roomAgent?.threadId || '').trim();
      if (!th || groupThreads.has(th) || tn?.roomAgent?.isBridge) continue;
      if (normLow(tn?.roomAgent?.id) === onlyId) { threadId = th; break; }
      if (tn?.role === 'user' && Array.isArray(tn.roomMentions) && tn.roomMentions.map(normLow).includes(onlyId)) {
        threadId = th; break;
      }
    }
  }
  if (!threadId) return { threadId: makeThreadId(), contextText: '' };

  const scoped = [];
  for (const tn of list) {
    const th = String(tn?.threadId || tn?.roomAgent?.threadId || '').trim();
    if (th !== threadId || tn?.roomAgent?.isBridge) continue;
    const text = String(tn?.text || '').trim();
    if (!text) continue;
    if (tn.role === 'user') scoped.push({ who: 'owner', text });
    else if (tn.roomAgent?.id) {
      const agId = normLow(tn.roomAgent.id);
      if (tSet.size === 0 || tSet.size > 1 || tSet.has(agId)) scoped.push({ who: tn.roomAgent.id, text });
    }
  }
  const picked = scoped.slice(-MAX_CTX_TURNS);
  let buf = '';
  for (const item of picked) {
    const line = `- ${item.who}: ${item.text.replace(/\s+/g, ' ').slice(0, 260)}`;
    if (buf.length + line.length + 1 > MAX_CTX_CHARS) break;
    buf = buf ? `${buf}\n${line}` : line;
  }
  return { threadId, contextText: buf };
};

export const resolveDoriPendingAgents = (pending, turns = [], nowMs = Date.now()) => {
  if (!pending?.threadId || !Array.isArray(pending.targets) || pending.targets.length === 0) return null;
  if (pending.expiresAt && nowMs >= pending.expiresAt) return null;
  const replied = new Set();
  for (const tn of Array.isArray(turns) ? turns : []) {
    const th = String(tn?.threadId || tn?.roomAgent?.threadId || '').trim();
    if (th !== pending.threadId || tn?.roomAgent?.isBridge) continue;
    const agId = normLow(tn?.roomAgent?.id);
    if (!agId) continue;
    const tnMs = tn.at ? Date.parse(tn.at) : Number.NaN;
    if (!pending.startedAt || !Number.isFinite(tnMs) || tnMs >= pending.startedAt - 2000) replied.add(agId);
  }
  const remaining = pending.targets.filter((id) => !replied.has(normLow(id)));
  if (remaining.length === 0) return null;
  return { ...pending, remaining, replied: [...replied] };
};
