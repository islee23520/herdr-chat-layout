import { buildAgentBusTurns } from './dori-mentions.js';
import { isCustomDoriAvatarRel } from './dori-custom-avatar.js';
import { isSyntheticRoomInbound, isSyntheticRoomOutbox } from './dori-room-dispatch.js';
import { doriThreadKey, parseBoundThreadFromPrefix } from './dori-threads.js';

export const DORI_PREFIX = 'dori://';
export const DORI_INFO_KEY = 'chat-layout.dori';
export const GILD_DEFAULT_AVATAR_REL = 'mods/chat-layout/avatars/gild-default-avatar.png';

export const isDoriAddress = (addr) => typeof addr === 'string' && addr.startsWith(DORI_PREFIX);

export const makeDoriTarget = (info) => {
  const machine = info?.machine ? String(info.machine).trim() : null;
  const label = info?.label || 'Dori';
  const customRel = isCustomDoriAvatarRel(info?.customAvatarRel) ? info.customAvatarRel : '';
  return {
    address: machine ? `${DORI_PREFIX}${machine}` : `${DORI_PREFIX}local`,
    machine,
    name: label,
    avatarRel: customRel || GILD_DEFAULT_AVATAR_REL,
    tabLabel: machine ? `direct · ${machine}` : 'direct · local',
    spaceName: label,
    folder: '~/.dori',
    branch: null,
    title: null,
    isAgent: true,
    isDori: true,
    isSubAgent: false,
    status: info?.waiting ? 'working' : 'idle',
    seq: info?.updatedSeq || 0,
    program: { name: label, agent: true },
  };
};

export const parseHcMachineList = (stdout) => {
  const seen = new Set();
  const out = [];
  const add = (val) => {
    const nm = String(val || '').trim();
    if (nm && !seen.has(nm)) { seen.add(nm); out.push(nm); }
  };
  const trimmed = String(stdout || '').trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.machines) ? parsed.machines : []);
      for (const item of list) {
        const st = String(item?.state ?? item?.status ?? 'connected').toLowerCase();
        if (st === 'connected' || st === 'ready' || st === 'online') add(item?.name || item?.host || item?.id);
      }
      return out;
    } catch {}
  }
  for (const raw of trimmed.split(/\r?\n/)) {
    const m = /^\s*([^\s]+)\s+(?:connected|ready|online)\b/i.exec(raw);
    if (m) add(m[1]);
  }
  return out;
};

const parseJsonLines = (raw) => {
  const arr = Array.isArray(raw) ? raw : String(raw || '').split(/\r?\n/);
  const out = [];
  for (const line of arr) {
    if (line && typeof line === 'object') {
      out.push(line);
      continue;
    }
    const s = String(line || '').trim();
    if (!s.startsWith('{')) continue;
    try {
      const obj = JSON.parse(s);
      if (obj && typeof obj === 'object') out.push(obj);
    } catch {
      continue;
    }
  }
  return out;
};

export const formatDoriSourceLabel = (source, sourceKind = '') => {
  const s = String(source || '').trim().toLowerCase();
  if (!s || s === 'direct') return '다이렉트';
  const dm = String(sourceKind || '').toLowerCase() === 'dm';
  if (s === 'slack') return dm ? 'Slack DM' : 'Slack';
  if (s.startsWith('slack-')) {
    const rest = source.slice(6).trim();
    return `${dm ? 'Slack DM' : 'Slack'}${rest ? ` · ${rest}` : ''}`;
  }
  if (s === 'discord') return dm ? 'Discord DM' : 'Discord';
  const cap = s.charAt(0).toUpperCase() + s.slice(1);
  return dm ? `${cap} DM` : cap;
};

export const collectDoriSources = (turns = []) => {
  const counts = new Map();
  const lastSeen = new Map();
  let directCount = 0;
  for (let i = 0; i < (turns || []).length; i += 1) {
    const tn = turns[i];
    const src = String(tn?.source || 'direct').trim() || 'direct';
    if (src === 'direct') {
      if (!tn?.boundThreadKey) directCount += 1;
    } else {
      counts.set(src, (counts.get(src) || 0) + 1);
      lastSeen.set(src, i);
    }
  }
  const out = [
    { id: 'all', label: '전체', count: (turns || []).length },
    { id: 'direct', label: '다이렉트', count: directCount },
  ];
  const ext = [...counts.keys()].sort((a, b) => (lastSeen.get(b) || 0) - (lastSeen.get(a) || 0));
  for (const id of ext) out.push({ id, label: formatDoriSourceLabel(id), count: counts.get(id) });
  return out;
};

export const filterDoriTurns = (turns = [], filter = 'all') => {
  const list = Array.isArray(turns) ? turns : [];
  if (!filter || filter === 'all') return list;
  if (filter === 'direct') return list.filter((tn) => !tn?.source || tn.source === 'direct');
  return list.filter((tn) => tn?.source === filter);
};

export const buildDoriReplyPayload = (text, replyTarget) => {
  const body = String(text || '').trim();
  if (!replyTarget?.source || !replyTarget?.channel) return body;
  const isExt = replyTarget.mode === 'external';
  const hdr = isExt ? '외부메신저 회신요청' : '외부메신저 참고';
  const th = replyTarget.thread ? ` · ${replyTarget.thread}` : '';
  const tag = `[${hdr} | ${replyTarget.source} · ${replyTarget.channel}${th}]`;
  if (!isExt) return `${tag}\n${body}`;
  const chDisp = replyTarget.channelName ? `${replyTarget.channelName}(${replyTarget.channel})` : replyTarget.channel;
  const loc = `${chDisp}${replyTarget.thread ? ` / ${replyTarget.thread}` : ''}`;
  return `${tag}\n${body}\n(위 내용으로 해당 ${replyTarget.source} 스레드(${loc})에 회신하고 결과를 다이렉트에도 알려줘)`;
};

export const parseDoriReplyPrefix = (text) => {
  const m = /^\[(외부메신저 (참고|회신요청)) \| ([^\]]+)\]\n([\s\S]*)$/.exec(String(text || ''));
  if (!m) return null;
  const rawBody = m[4].replace(/\n\(위 내용으로 해당 [^\n]+ 회신하고 결과를 다이렉트에도 알려줘\)\s*$/, '').trim();
  return { mode: m[2] === '회신요청' ? 'external' : 'discuss', label: `${m[1]} · ${m[3]}`, body: rawBody };
};

const normalizeExternalTurn = (tn, botLabel) => {
  const text = String(tn?.text || '');
  const source = String(tn?.source || '').trim();
  if (!source || !text) return null;
  const sourceKind = String(tn?.sourceKind || '');
  const channel = String(tn?.channel || '');
  const channelName = String(tn?.channelName || channel);
  const thread = String(tn?.thread || '');
  const threadTime = String(tn?.threadTime || '');
  const threadRootText = String(tn?.threadRootText || '');
  const threadRootAuthor = String(tn?.threadRootAuthor || '');
  const sender = String(tn?.sender || '');
  const senderName = String(tn?.senderName || sender);
  return {
    role: tn?.role === 'agent' ? 'agent' : 'user',
    text,
    model: tn?.role === 'agent' ? botLabel : (senderName || source),
    at: String(tn?.at || ''),
    source,
    sourceKind,
    channel,
    channelName,
    thread,
    threadTime,
    threadRootText,
    threadRootAuthor,
    sender,
    senderName,
    external: true,
    replyRef: {
      source, sourceKind, channel, channelName, thread, threadTime, sender, senderName,
      preview: text.replace(/\s+/g, ' ').trim().slice(0, 72),
    },
    work: [],
    media: [],
  };
};

export const mergeDoriMessages = (inboundLines, outboxLines, botLabel = 'Dori', externalTurns = [], agentRoom = null) => {
  const inbound = parseJsonLines(inboundLines).filter((x) => x.id && x.text && !isSyntheticRoomInbound(x));
  const outbox = parseJsonLines(outboxLines).filter((x) => x.text && !isSyntheticRoomOutbox(x));
  const repliesById = new Map();
  const usedOut = new Set();

  for (let i = 0; i < outbox.length; i += 1) {
    const rep = outbox[i];
    if (!rep.replyTo) continue;
    const key = String(rep.replyTo);
    if (!repliesById.has(key)) repliesById.set(key, []);
    repliesById.get(key).push(rep);
    usedOut.add(i);
  }

  const directTurns = [];
  let pendingCount = 0;
  for (const msg of inbound) {
    const rc = msg.replyContext && typeof msg.replyContext === 'object'
      ? msg.replyContext
      : parseBoundThreadFromPrefix(msg.text);
    const bKey = rc ? doriThreadKey(rc) : '';
    directTurns.push({
      role: 'user', text: String(msg.text || ''), model: 'owner',
      at: String(msg.at || ''), source: 'direct', boundThreadKey: bKey, work: [], media: [],
    });
    const matched = repliesById.get(String(msg.id)) || [];
    if (matched.length === 0) pendingCount += 1;
    else {
      for (const rep of matched) {
        directTurns.push({
          id: String(rep.id || ''), replyTo: String(rep.replyTo || msg.id || ''),
          role: 'agent', text: String(rep.text || ''), model: botLabel,
          at: String(rep.at || ''), source: 'direct', boundThreadKey: bKey, work: [], media: [],
        });
      }
    }
  }

  for (let i = 0; i < outbox.length; i += 1) {
    if (usedOut.has(i)) continue;
    const rep = outbox[i];
    directTurns.push({
      role: 'agent', text: String(rep.text || ''), model: botLabel,
      at: String(rep.at || ''), source: 'direct', work: [], media: [],
    });
  }

  const lastIn = inbound.length > 0 ? inbound[inbound.length - 1] : null;
  const waiting = Boolean(lastIn && !(repliesById.get(String(lastIn.id))?.length));
  const keptDirect = directTurns.slice(-80);
  const busTurns = buildAgentBusTurns(agentRoom, outbox, botLabel, inbound);
  const extList = (Array.isArray(externalTurns) ? externalTurns : [])
    .map((tn) => normalizeExternalTurn(tn, botLabel)).filter(Boolean).slice(-40);
  if (extList.length === 0 && busTurns.length === 0) return { turns: keptDirect, waiting, pendingCount };
  const combined = [...keptDirect, ...busTurns, ...extList].map((tn, ord) => {
    const ms = tn.at ? Date.parse(tn.at) : Number.NaN;
    return { tn, ord, ms: Number.isFinite(ms) ? ms : null };
  });
  combined.sort((a, b) => {
    if (a.ms !== null && b.ms !== null && a.ms !== b.ms) return a.ms - b.ms;
    return a.ord - b.ord;
  });
  return { turns: combined.map((x) => x.tn), waiting, pendingCount };
};

export const pickNextAgentTarget = (agentItems = [], doriTarget = null, currentAddr = '', delta = 1) => {
  const list = doriTarget ? [doriTarget, ...(agentItems || [])] : [...(agentItems || [])];
  if (!list.length) return null;
  const idx = currentAddr ? list.findIndex((it) => it?.address === currentAddr) : -1;
  const nextIdx = idx === -1 ? (delta < 0 ? list.length - 1 : 0) : (idx + delta + list.length) % list.length;
  return list[nextIdx];
};
