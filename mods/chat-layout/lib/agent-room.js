import { execPythonProbe } from './py-transport.js';

const SET_ROOM_STATE_PY = [
  'import datetime,json,os,sys',
  'fp=os.path.expanduser("~/.dori/state/agent-room-state.json")',
  'os.makedirs(os.path.dirname(fp),exist_ok=True)',
  'cur={}',
  'if os.path.isfile(fp):',
  ' try: cur=json.load(open(fp,encoding="utf-8",errors="replace"))',
  ' except Exception: cur={}',
  'cur["paused"]=sys.argv[1]=="1"',
  'cur["updatedAt"]=datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00","Z")',
  'tmp=fp+".tmp"',
  'with open(tmp,"w",encoding="utf-8") as f: json.dump(cur,f,ensure_ascii=False,indent=2)',
  'os.replace(tmp,fp)',
  'sys.stdout.write("OK")',
].join('\n');

const BRIDGE_ROLES = new Set(['bridge', 'transport-bridge', 'relay-bridge']);
const normLow = (s) => String(s || '').trim().toLowerCase();
const normSlug = (s) => normLow(s).replace(/[^a-z0-9_-]/g, '');

export const isBridgeAgent = (agent, botLabel = '') => {
  if (!agent) return false;
  const obj = typeof agent === 'string' ? { id: agent } : agent;
  if (obj.isBridge === true || obj.bridgeOnly === true || obj.directTargetable === false) return true;
  if (BRIDGE_ROLES.has(normLow(obj.role)) || BRIDGE_ROLES.has(normLow(obj.kind))) return true;
  const id = normLow(obj.id || obj.handle || '');
  if (!id) return false;
  if (id === 'bridge' || id.endsWith('-bridge') || id.endsWith('_bridge')) return true;
  const leads = new Set(['dori', 'lead', normSlug(botLabel)].filter((x) => x && x.length >= 2));
  for (const l of leads) {
    if (id === `${l}-bot` || id === `${l}_bot` || id === `${l}bot`) return true;
  }
  return false;
};

export const toggleAgentRoomPaused = async (info, paused, { exec, appHome } = {}) => {
  if (!info?.detected) return { ok: false };
  const res = await execPythonProbe({
    exec,
    source: SET_ROOM_STATE_PY,
    args: [paused ? '1' : '0'],
    machine: info.machine || null,
    timeout: 6000,
    appHomePath: typeof appHome === 'function' ? appHome() : '',
  });
  return { ok: res?.stdout?.trim() === 'OK', paused: Boolean(paused) };
};

const ICON_MAP = {
  grok: 'icons/grok.svg',
  muse: 'icons/muse.svg',
  hermes: 'icons/hermes.svg',
  claude: 'icons/claude.svg',
  codex: 'icons/codex.svg',
  agy: 'icons/antigravity.svg',
  antigravity: 'icons/antigravity.svg',
  gemini: 'icons/gemini.svg',
  dots: 'mods/chat-layout/icons/sparkles.svg',
  pickle: 'mods/chat-layout/icons/bot.svg',
};

export const resolveAgentIconPath = (agent) => {
  const hint = String(agent?.icon || agent?.id || agent?.name || '').trim().toLowerCase();
  for (const [k, path] of Object.entries(ICON_MAP)) {
    if (hint === k || hint.includes(k)) return path;
  }
  return 'mods/chat-layout/icons/bot.svg';
};

export const normalizeAgentRegistry = (raw, botLabel = '') => {
  const obj = raw && typeof raw === 'object' ? raw : {};
  const maxHops = Number.isInteger(obj.maxHops) && obj.maxHops > 0 ? obj.maxHops : 4;
  const cooldownSec = Number.isInteger(obj.cooldownSec) && obj.cooldownSec >= 0 ? obj.cooldownSec : 15;
  const paused = Boolean(obj.paused);
  const agents = (Array.isArray(obj.agents) ? obj.agents : [])
    .filter((a) => a && typeof a === 'object' && String(a.id || a.name || '').trim())
    .map((a) => {
      const id = String(a.id || a.name).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-');
      const role = normLow(a.role);
      const bridgeOnly = Boolean(a.bridgeOnly);
      const directTargetable = a.directTargetable !== false;
      const aliases = Array.isArray(a.aliases) ? a.aliases.map((x) => String(x || '').trim()).filter(Boolean) : [];
      const webhookReady = Boolean(a.webhookReady);
      const entry = {
        id,
        name: String(a.name || a.displayName || id).trim(),
        transport: String(a.transport || 'mcp').trim().toLowerCase(),
        icon: String(a.icon || '').trim(),
        enabled: a.enabled !== false,
        role,
        bridgeOnly,
        directTargetable,
        aliases,
        webhookReady,
        ready: Boolean(a.ready || webhookReady),
        cooldownSec: Number.isInteger(a.cooldownSec) && a.cooldownSec >= 0 ? a.cooldownSec : cooldownSec,
        maxHops: Number.isInteger(a.maxHops) && a.maxHops > 0 ? a.maxHops : maxHops,
        room: String(a.room || '').trim(),
      };
      return { ...entry, isBridge: isBridgeAgent(entry, botLabel) };
    });
  const rooms = (Array.isArray(obj.rooms) ? obj.rooms : [])
    .filter((r) => r && typeof r === 'object' && String(r.id || r.name || '').trim())
    .map((r) => ({
      id: String(r.id || r.name).trim(),
      name: String(r.name || r.id).trim(),
      transport: String(r.transport || 'bus').trim().toLowerCase(),
      channel: String(r.channel || '').trim(),
    }));
  return { maxHops, cooldownSec, paused, agents, rooms, hasConfig: Boolean(obj.hasConfig || agents.length > 0 || rooms.length > 0) };
};

export const normalizeAgentBusMessages = (rawLines = [], defaultMaxHops = 4) => {
  const list = Array.isArray(rawLines) ? rawLines : String(rawLines || '').split(/\r?\n/);
  const out = [];
  for (const item of list) {
    let rec = item;
    if (typeof item === 'string') {
      const s = item.trim();
      if (!s.startsWith('{')) continue;
      try { rec = JSON.parse(s); } catch { continue; }
    }
    if (!rec || typeof rec !== 'object' || !String(rec.text || '').trim()) continue;
    const hop = Number.isFinite(Number(rec.hop)) ? Math.max(0, Math.trunc(Number(rec.hop))) : 0;
    const maxHops = Number.isFinite(Number(rec.maxHops)) && Number(rec.maxHops) > 0
      ? Math.trunc(Number(rec.maxHops))
      : defaultMaxHops;
    out.push({
      id: String(rec.id || `bus-${out.length}`),
      at: String(rec.at || ''),
      roomId: String(rec.roomId || rec.room || 'default').trim(),
      threadId: String(rec.threadId || rec.thread || '').trim(),
      fromAgent: String(rec.fromAgent || rec.sender || 'agent').trim(),
      originAgent: String(rec.originAgent || '').trim(),
      originName: String(rec.originName || '').trim(),
      viaBridge: String(rec.viaBridge || '').trim(),
      mentions: Array.isArray(rec.mentions) ? rec.mentions.map((m) => String(m).trim()).filter(Boolean) : [],
      transport: String(rec.transport || 'bus').trim().toLowerCase(),
      hop,
      maxHops,
      hopGuarded: hop >= maxHops,
      text: String(rec.text || '').trim(),
    });
  }
  return out;
};

export const buildAgentRoomSummary = (rawRoomData, query = '', botLabel = '') => {
  const reg = normalizeAgentRegistry(rawRoomData, botLabel);
  const allMsgs = normalizeAgentBusMessages(rawRoomData?.messages || [], reg.maxHops);
  const q = String(query || '').trim().toLowerCase();
  const agents = q
    ? reg.agents.filter((a) => `${a.id} ${a.name} ${a.transport} ${a.room} ${a.role} ${(a.aliases || []).join(' ')}`.toLowerCase().includes(q))
    : reg.agents;
  const messages = q
    ? allMsgs.filter((m) => `${m.fromAgent} ${m.originAgent} ${m.viaBridge} ${m.roomId} ${m.transport} ${m.text} ${m.mentions.join(' ')}`.toLowerCase().includes(q))
    : allMsgs;
  return {
    ...reg,
    agents,
    allAgentCount: reg.agents.length,
    enabledAgentCount: reg.agents.filter((a) => a.enabled && !a.isBridge).length,
    readyAgentCount: reg.agents.filter((a) => a.enabled && !a.isBridge && a.ready).length,
    messages,
    allMessageCount: allMsgs.length,
    recentMessages: [...messages].slice(-20).reverse(),
  };
};

export const buildRoomMentionChips = (agents = [], botLabel = '') => {
  const enabled = (Array.isArray(agents) ? agents : []).filter((a) => a?.enabled !== false && a?.id && !isBridgeAgent(a, botLabel));
  if (enabled.length === 0) return [];
  return [
    { id: 'all', label: '@all', insert: '@all ' },
    ...enabled.map((a) => ({ id: a.id, label: `@${a.id}`, name: a.name || a.id, insert: `@${a.id} ` })),
  ];
};

export const formatRoomMentionDraft = (roomId = 'default', mentionId = 'all') => {
  const cleanRoom = String(roomId || 'default').trim() || 'default';
  const cleanMention = String(mentionId || 'all').trim().replace(/^@+/, '') || 'all';
  return `[AgentRoom | ${cleanRoom}]\n@${cleanMention} `;
};

export const formatRoomPostPayload = ({ roomId = 'default', mentions = [], text = '' } = {}) => {
  const body = String(text || '').trim();
  if (!body) return '';
  const mTags = (Array.isArray(mentions) ? mentions : [])
    .map((m) => String(m || '').trim().replace(/^@+/, ''))
    .filter(Boolean)
    .map((m) => `@${m}`);
  const prefix = mTags.length > 0 ? `${mTags.join(' ')} ` : '';
  return `[AgentRoom | ${String(roomId || 'default').trim()}]\n${prefix}${body}`;
};
