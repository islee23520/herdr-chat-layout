import { bareAddr, nowHHMM } from './format.js';

export const GONOW_ATTR_KEY = 'chat-layout.gonow-attributions';
export const MAX_ATTR_PER_SESSION = 32;

const VALID_KINDS = new Set(['user-call', 'gonow-reply', 'gonow-to-agent', 'agent-to-gonow']);
const PRIVATE_SOURCES = new Set(['slack-dm', 'discord-dm', 'dm', 'private', 'internal', 'system']);
const INTERNAL_LINE_RE = /^\s*(?:<SYSTEM_MESSAGE>|<thought>|<\/thought>|\[omo-native\b|Thought for \d+s|\[hc-relay\b|\[internal\b)/i;

export const canonicalSessionKey = (addr) => String(addr || '').trim();

export const sanitizePublicAttributionText = (raw) => {
  const src = String(raw || '').replace(/<thought>[\s\S]*?<\/thought>/gi, '').replace(/<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/gi, '');
  const lines = src.split(/\r?\n/).filter((ln) => !INTERNAL_LINE_RE.test(ln));
  return lines.join('\n').trim();
};

export const isPublicAttributionEvent = (ev, sessionAddress, knownInvocations = new Set()) => {
  if (!ev || typeof ev !== 'object') return false;
  const kind = String(ev.kind || '').trim();
  if (!VALID_KINDS.has(kind)) return false;
  if (ev.internal === true || ev.private === true || ev.isPrivateDm === true) return false;
  if (String(ev.visibility || 'public').trim().toLowerCase() === 'private') return false;
  if (PRIVATE_SOURCES.has(String(ev.originSource || '').trim().toLowerCase())) return false;
  if (PRIVATE_SOURCES.has(String(ev.sourceKind || '').trim().toLowerCase())) return false;

  const targetAddr = canonicalSessionKey(sessionAddress);
  const evAddr = canonicalSessionKey(ev.sessionAddress);
  if (!targetAddr || !evAddr || evAddr !== targetAddr) return false;

  const senderId = String(ev.senderId || '').trim();
  const recipientId = String(ev.recipientId || '').trim();
  const invocationId = String(ev.invocationId || '').trim();
  if (!senderId || !recipientId || !invocationId) return false;

  if (kind !== 'user-call' && knownInvocations instanceof Set && knownInvocations.size > 0 && !knownInvocations.has(invocationId)) {
    return false;
  }

  const text = sanitizePublicAttributionText(ev.text);
  return text.length > 0;
};

export const makeAttributionEvent = ({
  id = '',
  invocationId = '',
  sessionAddress = '',
  kind = 'user-call',
  fromRole = 'owner',
  toRole = 'gonow',
  senderId = '',
  recipientId = '',
  senderLabel = '',
  recipientLabel = '',
  replyToId = '',
  promptPreview = '',
  text = '',
  at = '',
  seq = 0,
  provisional = false,
} = {}) => {
  const cleanText = sanitizePublicAttributionText(text);
  const inv = String(invocationId || '').trim();
  const sess = canonicalSessionKey(sessionAddress);
  const k = VALID_KINDS.has(kind) ? kind : 'user-call';
  const msgId = String(id || '').trim() || `${inv || 'inv'}:${k}:${senderId || fromRole}:${seq || Date.now()}`;
  const iso = String(at || '').trim() || new Date().toISOString();
  return {
    id: msgId,
    invocationId: inv,
    sessionAddress: sess,
    kind: k,
    role: k === 'user-call' ? 'user' : 'agent',
    fromRole,
    toRole,
    senderId: String(senderId || '').trim(),
    recipientId: String(recipientId || '').trim(),
    senderLabel: String(senderLabel || '').trim(),
    recipientLabel: String(recipientLabel || '').trim(),
    sender: String(senderLabel || '').trim(),
    replyToId: String(replyToId || inv).trim(),
    promptPreview: String(promptPreview || '').replace(/\s+/g, ' ').trim().slice(0, 96),
    text: cleanText,
    at: iso,
    displayAt: /^\d{4}-\d{2}-\d{2}T/.test(iso) ? iso.slice(11, 16) : (iso || nowHHMM()),
    seq: Number.isFinite(Number(seq)) ? Number(seq) : 0,
    provisional: Boolean(provisional),
    source: 'dori-summon',
  };
};

const eventTimeMs = (ev) => {
  const ms = Date.parse(String(ev?.at || ''));
  return Number.isFinite(ms) ? ms : 0;
};

export const reconcileSessionAttributions = ({
  sessionAddress = '',
  existing = [],
  incoming = [],
} = {}) => {
  const targetAddr = canonicalSessionKey(sessionAddress);
  if (!targetAddr) return [];

  const knownInvocations = new Set();
  for (const ev of [...(Array.isArray(existing) ? existing : []), ...(Array.isArray(incoming) ? incoming : [])]) {
    if (ev && canonicalSessionKey(ev.sessionAddress) === targetAddr && ev.kind === 'user-call' && ev.invocationId) {
      knownInvocations.add(String(ev.invocationId).trim());
    }
  }
  if (knownInvocations.size === 0) return [];

  const promptByInv = new Map();
  const byId = new Map();
  const provisionalReplyKey = (ev) => `${ev.invocationId}::${ev.kind}`;
  const finalKindsByInv = new Set();

  const all = [...(Array.isArray(existing) ? existing : []), ...(Array.isArray(incoming) ? incoming : [])];
  for (const raw of all) {
    if (!isPublicAttributionEvent(raw, targetAddr, knownInvocations)) continue;
    const norm = makeAttributionEvent(raw);
    if (norm.kind === 'user-call' && !promptByInv.has(norm.invocationId)) {
      promptByInv.set(norm.invocationId, norm.promptPreview || norm.text.replace(/^@[^\s]+\s*/, '').slice(0, 96));
    }
    if (!norm.provisional) finalKindsByInv.add(provisionalReplyKey(norm));
    const prev = byId.get(norm.id);
    if (!prev || (prev.provisional && !norm.provisional)) byId.set(norm.id, norm);
  }

  const out = [];
  for (const ev of byId.values()) {
    if (ev.provisional && finalKindsByInv.has(provisionalReplyKey(ev))) continue;
    const linkedPreview = ev.promptPreview || promptByInv.get(ev.invocationId) || '';
    out.push(linkedPreview !== ev.promptPreview ? { ...ev, promptPreview: linkedPreview } : ev);
  }

const KIND_STAGE = { 'user-call': 0, 'gonow-reply': 1, 'gonow-to-agent': 2, 'agent-to-gonow': 3 };

  out.sort((a, b) => {
    if (a.invocationId === b.invocationId) {
      const sa = KIND_STAGE[a.kind] ?? 9;
      const sb = KIND_STAGE[b.kind] ?? 9;
      if (sa !== sb) return sa - sb;
    }
    const dt = eventTimeMs(a) - eventTimeMs(b);
    if (dt !== 0) return dt;
    if (a.seq !== b.seq) return a.seq - b.seq;
    return a.id.localeCompare(b.id);
  });
  return out.slice(-MAX_ATTR_PER_SESSION);
};

export const extractOutboxRepliesForSession = ({
  sessionAddress = '',
  existing = [],
  doriTurns = [],
  doriInfo = null,
} = {}) => {
  const targetAddr = canonicalSessionKey(sessionAddress);
  if (!targetAddr || !Array.isArray(doriTurns) || doriTurns.length === 0) return [];
  const callByInv = new Map();
  for (const ev of Array.isArray(existing) ? existing : []) {
    if (ev && canonicalSessionKey(ev.sessionAddress) === targetAddr && ev.kind === 'user-call' && ev.invocationId) {
      callByInv.set(ev.invocationId, ev);
    }
  }
  if (callByInv.size === 0) return [];
  const doriId = doriInfo?.machine ? `dori://${doriInfo.machine}` : 'dori://local';
  const doriLabel = String(doriInfo?.label || doriInfo?.name || 'Dori').trim();
  const matched = [];
  for (const tn of doriTurns) {
    if (!tn || tn.role !== 'agent' || tn.external === true) continue;
    const replyTo = String(tn.replyTo || tn.replyToId || '').trim();
    if (!replyTo || !callByInv.has(replyTo)) continue;
    const call = callByInv.get(replyTo);
    const clean = sanitizePublicAttributionText(tn.text);
    if (!clean) continue;
    matched.push(makeAttributionEvent({
      id: String(tn.id || `${replyTo}:gonow-reply:${doriId}`),
      invocationId: replyTo,
      sessionAddress: targetAddr,
      kind: 'gonow-reply',
      fromRole: 'gonow',
      toRole: 'owner',
      senderId: doriId,
      recipientId: 'owner',
      senderLabel: doriLabel,
      recipientLabel: 'You',
      replyToId: replyTo,
      promptPreview: call.promptPreview || call.text,
      text: clean,
      at: String(tn.at || ''),
      seq: (call.seq || 0) + 1,
      provisional: false,
    }));
  }
  return matched;
};

export const formatSessionAgentLabel = (target) =>
  String(target?.spaceName || target?.name || bareAddr(target?.address) || '담당 에이전트').trim();

export const persistAttributionStore = async (storeObj, { appHome, fs } = {}) => {
  if (!appHome || !fs) return;
  try {
    const dir = `${String(appHome()).replace(/[\\/]+$/, '')}/data/chat-layout`;
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(`${dir}/gonow-attributions.json`, JSON.stringify({ version: 1, bySession: storeObj }, null, 2), 'utf8');
  } catch {}
};

export const hydrateAttributionStore = async ({ appHome, readTextFile, setShared, checking } = {}) => {
  if (checking?.() || !appHome || !readTextFile) return {};
  try {
    const raw = await readTextFile(`${String(appHome()).replace(/[\\/]+$/, '')}/data/chat-layout/gonow-attributions.json`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    const bySession = parsed?.bySession && typeof parsed.bySession === 'object' ? parsed.bySession : {};
    setShared?.(GONOW_ATTR_KEY, bySession);
    return bySession;
  } catch {
    return {};
  }
};
