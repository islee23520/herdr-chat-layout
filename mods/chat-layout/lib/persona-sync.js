import { normalizePersonaOverride, normalizePersonaStore, savePersonas, PERSONAS_KEY } from './personas.js';
import { execPythonProbe, parseProbeJson } from './py-transport.js';

const MESH_ID_TTL_MS = 60000;
const REMOTE_PULL_GAP_MS = 45000;
let cachedId = { at: 0, value: null };

const MESH_ID_PY = [
  'import json,os,shutil,socket,subprocess,sys',
  'def jrun(cmd):',
  ' try:',
  '  p=subprocess.run(cmd,capture_output=True,text=True,timeout=4)',
  '  return json.loads(p.stdout) if p.returncode==0 and p.stdout.strip() else None',
  ' except Exception: return None',
  'self_m=""; l2m={}; m2l={}; peers=[]',
  'hb=shutil.which("doriface-host"); hc=shutil.which("hc")',
  'ms=jrun([hb,"mesh","status","--json"]) if hb else None',
  'if isinstance(ms,dict):',
  ' for mb in ms.get("members") or []:',
  '  if not isinstance(mb,dict): continue',
  '  mn=str(mb.get("name") or "").strip(); ln=str(mb.get("localName") or mn).strip()',
  '  if mb.get("line")=="self" and mn: self_m=mn',
  '  elif mn and ln: l2m[ln]=mn; m2l[mn]=ln',
  'ml=jrun([hc,"machine","ls","--json"]) if hc else None',
  'if isinstance(ml,dict):',
  ' for m in ml.get("machines") or []:',
  '  if not isinstance(m,dict) or m.get("temporary"): continue',
  '  nm=str(m.get("name") or "").strip(); hs=str(m.get("host") or "").strip()',
  '  if nm and str(m.get("state") or "").lower()=="connected": peers.append(nm)',
  '  if nm and nm not in l2m: l2m[nm]=nm; m2l.setdefault(nm,nm)',
  '  if hs and nm: l2m.setdefault(hs,l2m.get(nm,nm))',
  'if not self_m: self_m=socket.gethostname().split(".")[0].lower()',
  'sys.stdout.write(json.dumps({"selfMeshName":self_m,"localToMesh":l2m,"meshToLocal":m2l,"peers":peers}))',
].join('\n');

const REMOTE_SYNC_PY = [
  'import base64,json,os,shutil,socket,subprocess,sys',
  'mode=sys.argv[1]; b64=sys.argv[2] if len(sys.argv)>2 else ""',
  'app=os.path.expanduser(os.environ.get("HERDR_APP_HOME") or "~/.config/herdr-app")',
  'if not os.path.isdir(app): sys.stdout.write(json.dumps({"skipped":True})); sys.exit(0)',
  'fp=os.path.join(app,"data","chat-layout","personas.json")',
  'def jrun(cmd):',
  ' try:',
  '  p=subprocess.run(cmd,capture_output=True,text=True,timeout=4)',
  '  return json.loads(p.stdout) if p.returncode==0 and p.stdout.strip() else None',
  ' except Exception: return None',
  'self_m=""; l2m={}; m2l={}',
  'hb=shutil.which("doriface-host")',
  'ms=jrun([hb,"mesh","status","--json"]) if hb else None',
  'if isinstance(ms,dict):',
  ' for mb in ms.get("members") or []:',
  '  if not isinstance(mb,dict): continue',
  '  mn=str(mb.get("name") or "").strip(); ln=str(mb.get("localName") or mn).strip()',
  '  if mb.get("line")=="self" and mn: self_m=mn',
  '  elif mn and ln: l2m[ln]=mn; m2l[mn]=ln',
  'if not self_m: self_m=socket.gethostname().split(".")[0].lower()',
  'def to_can(a):',
  ' if "/" in a: p,b=a.split("/",1); return f"{l2m.get(p,p)}/{b}"',
  ' return f"{self_m}/{a}" if self_m else a',
  'def from_can(c):',
  ' if "/" not in c: return c',
  ' o,b=c.split("/",1)',
  ' return b if o==self_m else f"{m2l.get(o,o)}/{b}"',
  'cur={"version":2,"byAddress":{},"byCanonical":{}}',
  'if os.path.isfile(fp):',
  ' try: cur=json.load(open(fp,encoding="utf-8"))',
  ' except Exception: pass',
  'can=dict(cur.get("byCanonical") or {}) if isinstance(cur,dict) else {}',
  'for a,v in (cur.get("byAddress") or {}).items() if isinstance(cur,dict) else []:',
  ' if not isinstance(v,dict): continue',
  ' ck=to_can(str(a)); prev=can.get(ck)',
  ' if not prev or int(v.get("updatedAt") or 0)>=int(prev.get("updatedAt") or 0): can[ck]=v',
  'changed=False',
  'if mode=="push" and b64:',
  ' inc=json.loads(base64.b64decode(b64).decode("utf-8"))',
  ' for ck,v in (inc.get("byCanonical") or {}).items():',
  '  if not isinstance(v,dict): continue',
  '  prev=can.get(ck)',
  '  if not prev or int(v.get("updatedAt") or 0)>int(prev.get("updatedAt") or 0): can[ck]=v; changed=True',
  ' if changed:',
  '  by_a={from_can(ck):v for ck,v in can.items() if isinstance(v,dict) and not v.get("deleted")}',
  '  os.makedirs(os.path.dirname(fp),exist_ok=True)',
  '  tmp=fp+".tmp."+str(os.getpid())',
  '  with open(tmp,"w",encoding="utf-8") as fh: json.dump({"version":2,"byAddress":by_a,"byCanonical":can},fh,ensure_ascii=False,indent=2)',
  '  os.replace(tmp,fp)',
  'sys.stdout.write(json.dumps({"ok":True,"changed":changed,"byCanonical":can},ensure_ascii=False))',
].join('\n');

const toB64Utf8 = (str) => {
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const bytes = [];
  for (let i = 0; i < str.length; i += 1) {
    const cp = str.codePointAt(i);
    if (cp > 0xffff) i += 1;
    if (cp < 0x80) bytes.push(cp);
    else if (cp < 0x800) bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 63));
    else if (cp < 0x10000) bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
    else bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
  }
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0, c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)] + (i + 1 < bytes.length ? B64[((b & 15) << 2) | (c >> 6)] : '=') + (i + 2 < bytes.length ? B64[c & 63] : '=');
  }
  return out;
};

export const toCanonicalAddress = (addr, identity = null) => {
  const s = String(addr || '').trim();
  if (!s) return '';
  if (s.includes('/')) {
    const idx = s.indexOf('/');
    const mach = s.slice(0, idx), bare = s.slice(idx + 1);
    return `${identity?.localToMesh?.[mach] || mach}/${bare}`;
  }
  return identity?.selfMeshName ? `${identity.selfMeshName}/${s}` : s;
};

export const fromCanonicalAddress = (canonical, identity = null) => {
  const s = String(canonical || '').trim();
  if (!s || !s.includes('/')) return s;
  const idx = s.indexOf('/');
  const owner = s.slice(0, idx), bare = s.slice(idx + 1);
  if (identity?.selfMeshName && owner === identity.selfMeshName) return bare;
  return `${identity?.meshToLocal?.[owner] || owner}/${bare}`;
};

export const canonicalizePersonaStore = (store, identity = null) => {
  const norm = normalizePersonaStore(store);
  const can = { ...(norm.byCanonical || {}) };
  for (const [addr, ov] of Object.entries(norm.byAddress || {})) {
    const ck = toCanonicalAddress(addr, identity);
    if (!ck) continue;
    const prev = can[ck];
    if (!prev || (ov.updatedAt || 0) >= (prev.updatedAt || 0)) can[ck] = normalizePersonaOverride(ov);
  }
  const byAddress = {};
  for (const [ck, ov] of Object.entries(can)) {
    if (!ov || ov.deleted) continue;
    const localAddr = fromCanonicalAddress(ck, identity);
    if (localAddr) byAddress[localAddr] = ov;
  }
  return normalizePersonaStore({ version: 2, byAddress, byCanonical: can });
};

export const mergePersonaStores = (localStore, remoteCanonicalMap, identity = null) => {
  const base = canonicalizePersonaStore(localStore, identity);
  const can = { ...(base.byCanonical || {}) };
  let changed = false;
  for (const [ck, rawOv] of Object.entries(remoteCanonicalMap || {})) {
    if (!ck || !rawOv || typeof rawOv !== 'object') continue;
    const incoming = normalizePersonaOverride(rawOv);
    const prev = can[ck];
    if (!prev || incoming.updatedAt > (prev.updatedAt || 0)) {
      can[ck] = incoming;
      changed = true;
    }
  }
  if (!changed) return { store: base, changed: false };
  const byAddress = {};
  for (const [ck, ov] of Object.entries(can)) {
    if (!ov || ov.deleted) continue;
    const localAddr = fromCanonicalAddress(ck, identity);
    if (localAddr) byAddress[localAddr] = ov;
  }
  return { store: normalizePersonaStore({ version: 2, byAddress, byCanonical: can }), changed: true };
};

export const probeMeshIdentity = async ({ exec, appHomePath = '' } = {}) => {
  if (!exec) return null;
  if (cachedId.value && (Date.now() - cachedId.at) < MESH_ID_TTL_MS) return cachedId.value;
  const res = await execPythonProbe({ exec, source: MESH_ID_PY, args: [], machine: null, timeout: 5000, appHomePath });
  const parsed = res?.code === 0 ? parseProbeJson(res.stdout) : null;
  if (parsed?.selfMeshName) {
    cachedId = { at: Date.now(), value: parsed };
    return parsed;
  }
  return cachedId.value;
};

export const pushPersonasToFleet = async (store, { exec, appHome, fs, setShared, checking } = {}) => {
  if (checking?.() || !exec) return { ok: false, synced: 0 };
  const appHomePath = typeof appHome === 'function' ? appHome() : String(appHome || '');
  const id = await probeMeshIdentity({ exec, appHomePath });
  const canonicalStore = canonicalizePersonaStore(store, id);
  if (fs && appHome) await savePersonas(canonicalStore, { appHome, fs, setShared }).catch(() => {});
  const peers = Array.isArray(id?.peers) ? id.peers : [];
  if (!peers.length) return { ok: true, synced: 0 };
  const payload = toB64Utf8(JSON.stringify({ byCanonical: canonicalStore.byCanonical }));
  let synced = 0;
  await Promise.all(peers.map(async (peer) => {
    const r = await execPythonProbe({ exec, source: REMOTE_SYNC_PY, args: ['push', payload], machine: peer, timeout: 9000, appHomePath });
    if (r?.code === 0) synced += 1;
  }));
  return { ok: true, synced };
};

const readLocalStore = async (appHome, readTextFile) => {
  try {
    const raw = await readTextFile(`${appHome().replace(/[\\/]+$/, '')}/data/chat-layout/personas.json`);
    return raw ? normalizePersonaStore(JSON.parse(raw)) : normalizePersonaStore(null);
  } catch { return normalizePersonaStore(null); }
};

export const pullPersonasFromFleet = async ({ exec, appHome, fs, readTextFile, shared, setShared, checking } = {}) => {
  if (checking?.() || !exec || !appHome || !readTextFile) return false;
  const appHomePath = appHome();
  const id = await probeMeshIdentity({ exec, appHomePath });
  let cur = canonicalizePersonaStore(await readLocalStore(appHome, readTextFile), id);
  const peers = Array.isArray(id?.peers) ? id.peers : [];
  let anyChanged = false;
  await Promise.all(peers.map(async (peer) => {
    const r = await execPythonProbe({ exec, source: REMOTE_SYNC_PY, args: ['pull'], machine: peer, timeout: 7000, appHomePath });
    const parsed = r?.code === 0 ? parseProbeJson(r.stdout) : null;
    if (parsed?.ok && parsed.byCanonical) {
      const m = mergePersonaStores(cur, parsed.byCanonical, id);
      if (m.changed) { cur = m.store; anyChanged = true; }
    }
  }));
  const prevShared = JSON.stringify(shared?.(PERSONAS_KEY)?.byAddress || {});
  const nextAddrJson = JSON.stringify(cur.byAddress || {});
  if (anyChanged && fs) await savePersonas(cur, { appHome, fs, setShared }).catch(() => {});
  else if (prevShared !== nextAddrJson) setShared?.(PERSONAS_KEY, cur);
  return anyChanged || prevShared !== nextAddrJson;
};

export const startPersonaSyncLoop = (view, cx, deps) => {
  if (deps.checking?.() || view._personaSyncStarted) return;
  view._personaSyncStarted = true;
  let lastPullAt = 0;
  let busy = false;
  const runDiskCheck = async (nextCx, withFleet) => {
    if (busy || deps.checking?.()) return;
    busy = true;
    try {
      let updated = false;
      if (withFleet) {
        lastPullAt = Date.now();
        updated = await pullPersonasFromFleet(deps);
      } else {
        const local = await readLocalStore(deps.appHome, deps.readTextFile);
        const curJson = JSON.stringify(deps.shared?.(PERSONAS_KEY)?.byAddress || {});
        if (JSON.stringify(local.byAddress || {}) !== curJson) {
          deps.setShared?.(PERSONAS_KEY, local);
          updated = true;
        }
      }
      if (updated) nextCx?.notify?.();
    } finally { busy = false; }
  };
  cx.timer.after(1200, (c) => { c.spawn((sc) => runDiskCheck(sc, true)); });
  cx.timer.every(10000, (c) => {
    if (deps.visible?.() === false) return;
    const due = (Date.now() - lastPullAt) >= REMOTE_PULL_GAP_MS;
    c.spawn((sc) => runDiskCheck(sc, due));
  });
};
