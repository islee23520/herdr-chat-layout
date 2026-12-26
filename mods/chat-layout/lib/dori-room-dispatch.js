import { isBridgeAgent, normalizeAgentRegistry } from './agent-room.js';
import { buildAgentThreadContext, isSyntheticRoomInbound, isSyntheticRoomOutbox, resolveDoriPendingAgents } from './dori-bus-turns.js';
import { execPythonProbe } from './py-transport.js';

export { buildAgentThreadContext, isSyntheticRoomInbound, isSyntheticRoomOutbox, resolveDoriPendingAgents };

const MENTION_TOKEN_RE = /(^|[\s(\[{,:])@([a-zA-Z0-9가-힣][a-zA-Z0-9가-힣_-]{0,48})(?=$|[\s.,!?;:\)\]}])/g;
const normLow = (s) => String(s || '').trim().toLowerCase();

const extractMentionTokens = (text) => {
  const s = String(text || '');
  const out = [];
  const seen = new Set();
  let m;
  MENTION_TOKEN_RE.lastIndex = 0;
  while ((m = MENTION_TOKEN_RE.exec(s)) !== null) {
    const startIdx = m.index + (m[1] ? m[1].length : 0);
    if ((s[startIdx + 1 + m[2].length] || '') === '/') continue;
    const raw = m[2];
    const key = normLow(raw);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ raw, key, atStart: s.slice(0, startIdx).trim().length === 0 });
  }
  return out;
};

const matchesAgentKey = (a, key) =>
  normLow(a.id) === key
  || normLow(a.name) === key
  || (Array.isArray(a.aliases) && a.aliases.some((al) => normLow(al) === key));

const resolveHandleToAgents = (key, enabled, disabled, bridges, botLabel) => {
  if (key === 'all') return { matched: enabled, disabledHit: null, bridgeHit: null, isGroup: true, isAll: true };
  if (key.endsWith('-all')) {
    const icon = key.slice(0, -4);
    const hits = enabled.filter((a) => normLow(a.icon) === icon);
    if (hits.length > 0) return { matched: hits, disabledHit: null, bridgeHit: null, isGroup: true, isAll: false };
    return { matched: [], disabledHit: disabled.find((a) => normLow(a.icon) === icon) || null, bridgeHit: null, isGroup: true, isAll: false };
  }
  const bHit = bridges.find((a) => matchesAgentKey(a, key))
    || (isBridgeAgent({ id: key }, botLabel) ? { id: key, name: key, isBridge: true } : null);
  if (bHit) return { matched: [], disabledHit: null, bridgeHit: bHit, isGroup: false, isAll: false };
  const exact = enabled.find((a) => matchesAgentKey(a, key));
  if (exact) return { matched: [exact], disabledHit: null, bridgeHit: null, isGroup: false, isAll: false };
  return { matched: [], disabledHit: disabled.find((a) => matchesAgentKey(a, key)) || null, bridgeHit: null, isGroup: false, isAll: false };
};

const formatRouteLabel = (targets, tokens, replyTarget) => {
  if (targets.length === 1) {
    const a = targets[0];
    return a.name && normLow(a.name) !== normLow(a.id) ? `@${a.id} (${a.name})` : `@${a.id}`;
  }
  const grpTok = tokens.find((tk) => tk.key === 'all' || tk.key.endsWith('-all'));
  if (grpTok) return `@${grpTok.key} (${targets.length}명)`;
  if (replyTarget?.isAll || replyTarget?.isGroup) return `@${replyTarget.handle || replyTarget.id} (${targets.length}명)`;
  return `${targets.map((a) => `@${a.id}`).slice(0, 3).join(', ')}${targets.length > 3 ? ` 외 ${targets.length - 3}` : ''}`;
};

const doriDefaultRoute = (botLabel, roomId) => ({
  mode: 'dori', targets: [], targetIds: [], mentionsLead: true, invalidHandles: [],
  error: '', label: botLabel || 'Dori', roomId, threadId: '', explicitReply: false,
});

export const parseDoriAgentMentions = (text, agentRoom = null, replyTarget = null, botLabel = 'Dori') => {
  const reg = normalizeAgentRegistry(agentRoom || {}, botLabel);
  const roomId = reg.rooms[0]?.id || 'agent-hub';
  const bridges = reg.agents.filter((a) => a.id && a.isBridge);
  const enabled = reg.agents.filter((a) => a.enabled !== false && a.id && !a.isBridge);
  const disabled = reg.agents.filter((a) => a.enabled === false && a.id && !a.isBridge);
  const leadSet = new Set(['dori', 'lead', normLow(botLabel)].filter(Boolean));
  const tokens = extractMentionTokens(text);

  if (tokens.length === 0) {
    if (!replyTarget?.id && !replyTarget?.handle) return doriDefaultRoute(botLabel, roomId);
    const rKey = normLow(replyTarget.handle || replyTarget.id);
    if (leadSet.has(rKey)) return doriDefaultRoute(botLabel, roomId);
    if (isBridgeAgent(replyTarget, botLabel)) {
      return {
        mode: 'invalid', targets: [], targetIds: [], mentionsLead: false, invalidHandles: [rKey],
        error: `전송 브릿지 전용 에이전트는 직접 발신 대상이 아닙니다: @${rKey} (기본 다이렉트 대화를 이용해 주세요.)`,
        label: `@${rKey}`, roomId, threadId: '', explicitReply: true,
      };
    }
    const res = resolveHandleToAgents(rKey, enabled, disabled, bridges, botLabel);
    if (res.matched.length === 0) {
      const reason = res.bridgeHit
        ? '전송 브릿지 전용 에이전트는 직접 발신 대상이 아닙니다'
        : (res.disabledHit ? '비활성/오프라인 상태인 에이전트입니다' : '미등록 에이전트입니다');
      const tail = res.bridgeHit ? '(기본 다이렉트 대화를 이용해 주세요.)' : '(기본 채널로 자동 대체하지 않았습니다.)';
      return {
        mode: 'invalid', targets: [], targetIds: [], mentionsLead: false, invalidHandles: [rKey],
        error: `${reason}: @${rKey} ${tail}`, label: `@${rKey}`, roomId, threadId: '', explicitReply: true,
      };
    }
    const label = formatRouteLabel(res.matched, [], replyTarget);
    if (reg.paused) {
      return {
        mode: 'invalid', targets: res.matched, targetIds: res.matched.map((a) => a.id), mentionsLead: false, invalidHandles: [],
        error: '공유 에이전트 룸이 일시정지(paused) 상태입니다.', label, roomId, threadId: replyTarget.threadId || '', explicitReply: true,
      };
    }
    return {
      mode: 'direct-agent', targets: res.matched, targetIds: res.matched.map((a) => a.id), mentionsLead: false,
      invalidHandles: [], error: '', label, roomId: replyTarget.roomId || roomId,
      threadId: String(replyTarget.threadId || '').trim(), explicitReply: true,
    };
  }

  let mentionsLead = false;
  const picked = new Map();
  const invalidHandles = [];
  const disabledHits = new Set();
  const bridgeHits = new Set();

  for (const tk of tokens) {
    if (leadSet.has(tk.key)) { mentionsLead = true; continue; }
    const res = resolveHandleToAgents(tk.key, enabled, disabled, bridges, botLabel);
    if (res.matched.length > 0) {
      for (const a of res.matched) picked.set(a.id, a);
    } else {
      invalidHandles.push(tk.raw);
      if (res.bridgeHit) bridgeHits.add(tk.raw);
      else if (res.disabledHit) disabledHits.add(tk.raw);
    }
  }

  const targets = [...picked.values()];
  const targetIds = targets.map((a) => a.id);
  if (invalidHandles.length > 0) {
    const tagList = invalidHandles.map((h) => `@${h}`).join(', ');
    const isBridgeOnlyErr = bridgeHits.size > 0 && bridgeHits.size === invalidHandles.length;
    const why = isBridgeOnlyErr
      ? '전송 브릿지 전용 에이전트는 직접 발신 대상이 아닙니다'
      : (disabledHits.size === invalidHandles.length ? '비활성/오프라인 에이전트입니다' : '미등록 또는 비활성 에이전트입니다');
    const tail = isBridgeOnlyErr ? '(기본 다이렉트 대화를 이용해 주세요.)' : '(기본 채널로 자동 대체하지 않았습니다.)';
    return {
      mode: 'invalid', targets, targetIds, mentionsLead, invalidHandles,
      error: `${why}: ${tagList} ${tail}`, label: tagList, roomId, threadId: '', explicitReply: false,
    };
  }
  if (targetIds.length === 0) return doriDefaultRoute(botLabel, roomId);
  const label = formatRouteLabel(targets, tokens, replyTarget);
  if (reg.paused) {
    return {
      mode: 'invalid', targets, targetIds, mentionsLead, invalidHandles: [],
      error: '공유 에이전트 룸이 일시정지(paused) 상태입니다.', label, roomId, threadId: '', explicitReply: false,
    };
  }
  const replyMatchesTarget = Boolean(
    replyTarget?.threadId && (
      targetIds.includes(normLow(replyTarget.id || replyTarget.handle))
      || replyTarget.isAll || replyTarget.isGroup
    ),
  );
  return {
    mode: mentionsLead ? 'mixed' : 'direct-agent', targets, targetIds, mentionsLead,
    invalidHandles: [], error: '', label: mentionsLead ? `${botLabel || 'Dori'} + ${label}` : label,
    roomId: replyMatchesTarget && replyTarget.roomId ? replyTarget.roomId : roomId,
    threadId: replyMatchesTarget ? String(replyTarget.threadId || '').trim() : '',
    explicitReply: replyMatchesTarget,
  };
};

const DISPATCH_AGENT_PY = [
  'import json,os,shutil,subprocess,sys',
  'to_csv,room_id,th_id,text,ctx,no_log=sys.argv[1:7]',
  'script=os.path.expanduser("~/.dori/bin/dori-agent-room.ts")',
  'if not os.path.isfile(script):',
  ' sys.stdout.write(json.dumps({"ok":False,"error":"dori-agent-room.ts를 찾을 수 없습니다."})); sys.exit(0)',
  'bun=next((p for p in (os.path.expanduser("~/.bun/bin/bun"),"/opt/homebrew/bin/bun","/usr/local/bin/bun",shutil.which("bun")) if p and os.path.isfile(p)),"")',
  'if not bun:',
  ' sys.stdout.write(json.dumps({"ok":False,"error":"bun 런타임을 찾을 수 없습니다."})); sys.exit(0)',
  'cmd=[bun,script,"ask","--to",to_csv,"--from","owner","--room",room_id,"--thread",th_id,"--fire","--text",text]',
  'if ctx: cmd+=["--context",ctx]',
  'if no_log=="1": cmd+=["--no-owner-log"]',
  'p=subprocess.run(cmd,capture_output=True,text=True,timeout=20)',
  'out=(p.stdout or "").strip()',
  'if out.startswith("{"): sys.stdout.write(out)',
  'else: sys.stdout.write(json.dumps({"ok":False,"error":(p.stderr or out or f"exit {p.returncode}")[:300]}))',
].join('\n');

export const sendDoriAgentMessage = async ({
  info, text, route, turns = [], replyTarget = null, exec, appHome,
  threadIdOverride = '', noOwnerLog = false,
}) => {
  if (!info?.detected) return { ok: false, restore: true, error: '채널이 감지되지 않았습니다.' };
  if (!route?.targetIds?.length) return { ok: false, restore: true, error: route?.error || '전송할 에이전트 대상이 없습니다.' };
  const boundTh = String(threadIdOverride || route.threadId || replyTarget?.threadId || '').trim();
  const { threadId, contextText } = buildAgentThreadContext(turns, route.targetIds, boundTh);
  const res = await execPythonProbe({
    exec, source: DISPATCH_AGENT_PY,
    args: [route.targetIds.join(','), route.roomId || 'agent-hub', threadId, text, contextText, noOwnerLog ? '1' : '0'],
    machine: info.machine || null, timeout: 22000,
    appHomePath: typeof appHome === 'function' ? appHome() : '',
  });
  if (!res?.stdout) return { ok: false, restore: true, error: '에이전트 발신 브리지 응답이 없습니다.' };
  try {
    const parsed = JSON.parse(res.stdout);
    if (parsed?.ok) {
      return {
        ok: true, threadId: parsed.threadId || threadId, roomId: parsed.roomId || route.roomId || 'agent-hub',
        dispatched: Array.isArray(parsed.dispatched) ? parsed.dispatched : route.targetIds,
        errors: Array.isArray(parsed.errors) ? parsed.errors : [],
      };
    }
    return { ok: false, restore: true, error: String(parsed?.error || parsed?.errors?.[0] || '에이전트 발신에 실패했습니다.') };
  } catch (err) {
    return { ok: false, restore: true, error: String(err?.message || err) };
  }
};
