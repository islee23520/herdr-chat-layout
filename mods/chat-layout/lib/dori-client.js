import { DORI_FEED_KEY } from './channels.js';
import { syncCustomDoriAvatar } from './dori-custom-avatar.js';
import { uploadFileToDoriHost } from './dori-media.js';
import { DORI_INFO_KEY, GILD_DEFAULT_AVATAR_REL, buildDoriReplyPayload, collectDoriSources, mergeDoriMessages, parseHcMachineList } from './dori-state.js';
import { tryGonowdChatRead, tryGonowdDoriRead } from './gonowd-bridge.js';
import { fmtQuotedPath, nowHHMM } from './format.js';
import { normalizeMachine } from './launcher.js';
import { extractImages } from './media.js';
import { execPythonProbe, providerDir } from './py-transport.js';

const DEFAULT_INBOX = '~/.dori/state/gemini-mcp-inbound.jsonl';
const DEFAULT_OUTBOX = '~/.dori/state/gemini-mcp-outbox.jsonl';
export const DEFAULT_BOT_LABEL = 'Direct Bot';

export const DETECT_PY = [
  'import glob,json,os,re,sys',
  'def rj(p):',
  ' try:',
  '  with open(p,encoding="utf-8",errors="replace") as fh: return json.load(fh)',
  ' except Exception: return None',
  'h=os.path.expanduser("~/.dori")',
  'st,ib=os.path.join(h,"state"),os.path.join(h,"inbox")',
  'st_in,ib_in=os.path.join(st,"gemini-mcp-inbound.jsonl"),os.path.join(ib,"gemini-mcp-inbound.jsonl")',
  'if not (os.path.isdir(st) and (bool(glob.glob(os.path.join(h,"bin","*-mcp-inbound.*"))) or os.path.isfile(st_in) or os.path.isfile(ib_in))): sys.stdout.write("null"); sys.exit(0)',
  'in_f=""',
  'for mp in sorted(glob.glob(os.path.join(h,"bin","*-mcp-inbound.*"))):',
  ' try:',
  '  with open(mp,encoding="utf-8",errors="replace") as fh: s=fh.read()',
  '  if "state" in s and "gemini-mcp-inbound.jsonl" in s: in_f="~/.dori/state/gemini-mcp-inbound.jsonl"; break',
  '  if "inbox" in s and "gemini-mcp-inbound.jsonl" in s: in_f="~/.dori/inbox/gemini-mcp-inbound.jsonl"; break',
  ' except Exception: pass',
  'if not in_f: in_f="~/.dori/state/gemini-mcp-inbound.jsonl" if (os.path.isfile(st_in) or not os.path.isfile(ib_in)) else "~/.dori/inbox/gemini-mcp-inbound.jsonl"',
  'label=(os.environ.get("DORI_BOT_NAME") or "").strip() or (os.environ.get("BOT_NAME") or "").strip()',
  'ep=os.path.join(h,"env")',
  'if not label and os.path.isfile(ep):',
  ' try:',
  '  ev={}',
  '  with open(ep,encoding="utf-8",errors="replace") as fh:',
  '   for line in fh:',
  '    mm=re.match(r"^(?:export\\s+)?(DORI_BOT_NAME|BOT_NAME)\\s*=\\s*(.*)$",line.strip())',
  '    if mm:',
  '     v=mm.group(2).strip()',
  '     if len(v)>=2 and v[0]==v[-1] and v[0] in (chr(39),chr(34)): v=v[1:-1].strip()',
  '     if v: ev[mm.group(1)]=v',
  '  label=ev.get("DORI_BOT_NAME") or ev.get("BOT_NAME") or ""',
  ' except Exception: pass',
  'if not label:',
  ' cfg=rj(os.path.join(h,"config.json"))',
  ' if isinstance(cfg,dict): label=next((cfg[k].strip() for k in ("botName","displayName","name","label") if isinstance(cfg.get(k),str) and cfg[k].strip()),"")',
  'if not label:',
  ' for mp in sorted(glob.glob(os.path.join(h,"*manifest*.json"))):',
  '  m=rj(mp)',
  '  if not isinstance(m,dict): continue',
  '  ft=m.get("features") if isinstance(m.get("features"),dict) else {}',
  '  bu=ft.get("bot_user") if isinstance(ft.get("bot_user"),dict) else {}',
  '  di=m.get("display_information") if isinstance(m.get("display_information"),dict) else {}',
  '  cand=str(bu.get("display_name") or di.get("name") or "").strip()',
  '  if cand: label=cand; break',
  'roles,roles_mt,rp=[],0,os.path.join(h,"roles.json")',
  'if os.path.isfile(rp):',
  ' try: roles_mt=int(round(os.path.getmtime(rp)*1000))',
  ' except Exception: pass',
  ' rd=rj(rp)',
  ' if isinstance(rd,dict):',
  '  for rk,rv in rd.items():',
  '   ref=(str(rv.get("ref") or rv.get("id") or rv.get("address") or "") if isinstance(rv,dict) else str(rv or "")).strip()',
  '   if ref: roles.append({"role":str(rk).strip(),"ref":ref,"rawId":ref.split(":",1)[1].strip() if ":" in ref else ref,"createdMs":(rv.get("createdMs") or rv.get("created_ms") or 0) if isinstance(rv,dict) else 0})',
  'sys.stdout.write(json.dumps({"ok":True,"detected":True,"label":label or "Direct Bot","inbox":in_f,"outbox":"~/.dori/state/gemini-mcp-outbox.jsonl","avatarUrl":"","avatarPath":"","managedRoles":roles,"rolesMtimeMs":roles_mt},ensure_ascii=False))',
].join('\n');

const FETCH_PY = [
  'import json,os,sys',
  'def tail(p,n):',
  ' fp=os.path.expanduser(p)',
  ' if not os.path.isfile(fp): return []',
  ' with open(fp,"r",encoding="utf-8",errors="replace") as f: return [l.rstrip("\\r\\n") for l in f.readlines()[-n:]]',
  'sys.stdout.write(json.dumps({"inbound":tail(sys.argv[1],30),"outbox":tail(sys.argv[2],50)}))',
].join('\n');

let cachedProbePy = '';

const loadDoriProbe = async ({ appHome, readTextFile } = {}) => {
  if (cachedProbePy) return cachedProbePy;
  if (!appHome || !readTextFile) return '';
  const base = providerDir(appHome);
  const [namesSrc, roomsSrc, hcSrc, probeSrc] = await Promise.all([
    readTextFile(`${base}/dori_names.py`).catch(() => ''),
    readTextFile(`${base}/dori_rooms.py`).catch(() => ''),
    readTextFile(`${base}/dori_hc.py`).catch(() => ''),
    readTextFile(`${base}/dori_probe.py`).catch(() => ''),
  ]);
  const full = probeSrc ? `${namesSrc || ''}\n${roomsSrc || ''}\n${hcSrc || ''}\n${probeSrc}` : '';
  if (full) cachedProbePy = full;
  return full;
};

const APPEND_PY = [
  'import datetime,json,os,sys',
  'fp=os.path.expanduser(sys.argv[1])',
  'os.makedirs(os.path.dirname(fp),exist_ok=True)',
  'rec={"id":sys.argv[2],"at":datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00","Z"),"source":"gemini-mcp","user":"owner","text":sys.argv[3]}',
  'if len(sys.argv)>4 and sys.argv[4].strip():',
  ' try: rec["replyContext"]=json.loads(sys.argv[4])',
  ' except Exception: pass',
  'with open(fp,"a",encoding="utf-8") as f: f.write(json.dumps(rec,ensure_ascii=False)+"\\n")',
  'sys.stdout.write("OK")',
].join('\n');

const runPy = (exec, machine, script, args = [], timeout = 6000, appHomePath = '') =>
  execPythonProbe({ exec, source: script, args, machine, timeout, appHomePath });

export const parseDetectOutput = (stdout) => {
  const s = String(stdout || '').trim();
  if (!s || s === 'NO' || s === 'null') return null;
  if (s === 'YES') return { ok: true, label: DEFAULT_BOT_LABEL, avatarUrl: '', avatarPath: '' };
  try {
    const obj = JSON.parse(s);
    if (obj?.ok || obj?.detected) return { ok: true, label: String(obj.label || DEFAULT_BOT_LABEL).trim() || DEFAULT_BOT_LABEL, inbox: String(obj.inbox || '').trim(), outbox: String(obj.outbox || '').trim(), avatarUrl: String(obj.avatarUrl || '').trim(), avatarPath: String(obj.avatarPath || '').trim(), managedRoles: Array.isArray(obj.managedRoles) ? obj.managedRoles : [], rolesMtimeMs: Number(obj.rolesMtimeMs || 0) };
  } catch (err) { if (!(err instanceof SyntaxError)) return null; }
  return null;
};

const attachCustomAvatar = async (base, { exec, appHome }) => {
  const custom = await syncCustomDoriAvatar(base, { exec, appHome }).catch(() => ({ rel: '', version: 0 }));
  return { ...base, customAvatarRel: custom.rel || '', customAvatarVersion: custom.version || 0, avatarRel: custom.rel || GILD_DEFAULT_AVATAR_REL };
};

export const discoverDoriHost = async ({ machinesList, depsAddrList, appHome, readTextFile, exec, hc, checking }) => {
  if (checking?.()) return { detected: false };
  const cfgPath = `${appHome().replace(/[\\/]+$/, '')}/data/chat-layout/dori.json`;
  const rawCfg = await readTextFile(cfgPath).catch(() => null);
  if (rawCfg) {
    try {
      const cfg = JSON.parse(rawCfg);
      if (cfg && typeof cfg === 'object' && cfg.inbox && cfg.outbox) {
        return attachCustomAvatar({ detected: true, machine: normalizeMachine(cfg.machine), label: String(cfg.label || DEFAULT_BOT_LABEL).trim() || DEFAULT_BOT_LABEL, inbox: String(cfg.inbox), outbox: String(cfg.outbox), avatarUrl: '', avatarPath: '', customAvatarRel: '', customAvatarVersion: 0, avatarRel: GILD_DEFAULT_AVATAR_REL, waiting: false }, { exec, appHome });
      }
    } catch (err) { if (!(err instanceof SyntaxError)) return { detected: false }; }
  }
  const candidateSet = new Set();
  const candidates = [null];
  const pushCand = (raw) => { const norm = normalizeMachine(raw); if (norm && !candidateSet.has(norm)) { candidateSet.add(norm); candidates.push(norm); } };
  for (const m of Array.isArray(machinesList) ? machinesList : []) pushCand(m?.name || m?.host || m?.id);
  for (const addr of Array.isArray(depsAddrList) ? depsAddrList : []) { if (typeof addr === 'string' && addr.includes('/')) pushCand(addr.split('/')[0]); }
  const lsRes = await hc(['machine', 'ls', '--json']).catch(() => null) || await hc(['machine', 'ls']).catch(() => null);
  if (lsRes?.code === 0) for (const name of parseHcMachineList(lsRes.stdout)) pushCand(name);

  const appHomePath = typeof appHome === 'function' ? appHome() : '';
  const hits = await Promise.all(candidates.map(async (machine) => {
    const res = await runPy(exec, machine, DETECT_PY, [], 10000, appHomePath);
    const meta = parseDetectOutput(res?.stdout);
    return meta ? { machine, meta } : null;
  }));
  const found = hits.find(Boolean);
  if (!found) return { detected: false };
  const m = found.meta;
  return attachCustomAvatar({ detected: true, machine: found.machine, label: m.label || DEFAULT_BOT_LABEL, inbox: m.inbox || DEFAULT_INBOX, outbox: m.outbox || DEFAULT_OUTBOX, avatarUrl: '', avatarPath: '', managedRoles: Array.isArray(m.managedRoles) ? m.managedRoles : [], rolesMtimeMs: Number(m.rolesMtimeMs || 0), customAvatarRel: '', customAvatarVersion: 0, avatarRel: GILD_DEFAULT_AVATAR_REL, waiting: false }, { exec, appHome });
};

export const fetchDoriThread = async (info, { exec, appHome, readTextFile }) => {
  if (!info?.detected) return { raw: '', turns: [], sources: [], waiting: false, updatedAt: nowHHMM(), error: '채널 설정을 찾을 수 없습니다.', loading: false };
  const gnDori = await tryGonowdDoriRead(), gnChat = gnDori.ok ? await tryGonowdChatRead('dori://direct') : { ok: false };
  if (gnChat.ok && Array.isArray(gnChat.data?.turns) && gnChat.data.turns.length > 0) {
    const turns = gnChat.data.turns.map((tn) => ({ ...tn, images: extractImages(tn.text, '~/.dori', info.machine || null) }));
    return { raw: '', turns, sources: collectDoriSources(turns), agentRoom: gnDori.data?.agentRoom || null, hc: gnDori.data?.hcState || null, waiting: Boolean(gnChat.data.waiting), updatedAt: nowHHMM(), error: null, loading: false };
  }
  const probePy = await loadDoriProbe({ appHome, readTextFile });
  const script = probePy || FETCH_PY;
  const args = [info.inbox || DEFAULT_INBOX, info.outbox || DEFAULT_OUTBOX, info.label || DEFAULT_BOT_LABEL];
  const res = await runPy(exec, info.machine || null, script, args, 10000, typeof appHome === 'function' ? appHome() : '');
  if (!res?.stdout) return { raw: '', turns: [], sources: [], waiting: false, updatedAt: nowHHMM(), error: '메시지 로그를 읽지 못했습니다.', loading: false };
  try {
    const parsed = JSON.parse(res.stdout);
    const merged = mergeDoriMessages(parsed.inbound, parsed.outbox, info.label || DEFAULT_BOT_LABEL, parsed.external || [], parsed.agentRoom || null);
    const machine = info.machine || null;
    const turns = merged.turns.map((tn) => ({ ...tn, images: extractImages(tn.text, '~/.dori', machine) }));
    return { raw: '', turns, sources: collectDoriSources(turns), agentRoom: parsed.agentRoom || null, hc: parsed.hc || null, waiting: merged.waiting, updatedAt: nowHHMM(), error: null, loading: false };
  } catch (err) {
    return { raw: '', turns: [], sources: [], waiting: false, updatedAt: nowHHMM(), error: String(err?.message || err), loading: false };
  }
};

export const sendDoriMessage = async (info, text, files, { exec }, replyTarget = null, opts = {}) => {
  if (!info?.detected) return { ok: false, error: '채널이 감지되지 않았습니다.' };
  const landed = [];
  for (const f of Array.isArray(files) ? files : []) {
    if (!f?.path) continue;
    const up = await uploadFileToDoriHost(info, f.path, { exec });
    if (!up.ok) return { ok: false, restore: true, error: up.error || '파일 업로드에 실패했습니다.' };
    landed.push(fmtQuotedPath(up.path));
  }
  const parts = [];
  const wrapped = replyTarget ? buildDoriReplyPayload(text, replyTarget) : text;
  if (wrapped) parts.push(wrapped);
  if (landed.length > 0) parts.push(landed.join('\n'));
  const payload = parts.join('\n').trim();
  if (!payload) return { ok: false, error: '전송할 내용이 없습니다.' };
  const reqId = String(opts?.reqId || '').trim() || `herdr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const ctxObj = replyTarget?.source && replyTarget?.channel ? replyTarget : (opts?.summonContext || null);
  const ctxJson = ctxObj ? JSON.stringify(ctxObj) : '';
  const args = ctxJson ? [info.inbox || DEFAULT_INBOX, reqId, payload, ctxJson] : [info.inbox || DEFAULT_INBOX, reqId, payload];
  const res = await runPy(exec, info.machine || null, APPEND_PY, args, 8000);
  if (res?.stdout?.trim() === 'OK') return { ok: true, id: reqId };
  return { ok: false, error: '인박스 기록에 실패했습니다.' };
};

export const runInitDori = (cx, deps, view = null) => {
  if (deps.checking?.() || view?.doriProbing) return;
  if (view) { view.doriProbing = true; view.lastDoriDiscoverAt = Date.now(); }
  cx.spawn(async (cx) => {
    try {
      const info = await discoverDoriHost(deps).catch(() => ({ detected: false }));
      if (info?.detected || !deps.shared?.(DORI_INFO_KEY)?.detected) { deps.setShared(DORI_INFO_KEY, info); cx.notify(); }
    } finally { if (view) view.doriProbing = false; }
  });
};

export const buildDoriFeedSnapshot = (address, res = {}) => ({
  address: address || '', turns: res.turns || [], sources: res.sources || [],
  agentRoom: res.agentRoom || null, hc: res.hc || null,
  waiting: Boolean(res.waiting), updatedAt: res.updatedAt || '', error: res.error || null,
});

export const refreshDoriTranscript = (view, cx, address, forceScroll, { exec, appHome, readTextFile, shared, setShared }) => {
  view.readingAddr = address;
  const prev = view.transcripts.get(address);
  if (!prev) {
    view.transcripts.set(address, { raw: '', turns: [], sources: [], updatedAt: '', error: null, loading: true });
    cx.notify();
  }
  cx.spawn(async (cx) => {
    try {
      const info = shared(DORI_INFO_KEY);
      const res = await fetchDoriThread(info, { exec, appHome, readTextFile });
      view.transcripts.set(address, res);
      setShared(DORI_FEED_KEY, buildDoriFeedSnapshot(address, res));
      for (const tn of res.turns || []) {
        for (const ref of tn.images || []) view.imgCache?.ensure?.(cx, ref);
      }
      if (info?.detected) {
        const now = Date.now();
        let nextInfo = null;
        if (!view.lastCustomAvatarSyncAt || now - view.lastCustomAvatarSyncAt >= 20000) {
          view.lastCustomAvatarSyncAt = now;
          const custom = await syncCustomDoriAvatar(info, { exec, appHome }).catch(() => null);
          if (custom && (custom.rel !== (info.customAvatarRel || '') || custom.version !== (info.customAvatarVersion || 0))) {
            nextInfo = { ...info, customAvatarRel: custom.rel || '', customAvatarVersion: custom.version || 0, avatarRel: custom.rel || GILD_DEFAULT_AVATAR_REL, waiting: Boolean(res.waiting) };
          }
        }
        if (!nextInfo && Boolean(info.waiting) !== Boolean(res.waiting)) nextInfo = { ...info, waiting: Boolean(res.waiting) };
        if (nextInfo) setShared(DORI_INFO_KEY, nextInfo);
      }
      const changed = forceScroll || (res.turns?.length || 0) !== (prev?.turns?.length || 0);
      cx.notify();
      if (changed) view.scrollToBottom(cx, forceScroll);
    } finally {
      view.readingAddr = null;
      cx.notify();
    }
  });
};
