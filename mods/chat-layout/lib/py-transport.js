const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const bootCache = new Map();
const binCache = new Map();
const remoteStageCache = new Map();
const MAX_INLINE_BOOT = 24000;
const CHUNK_B64_LEN = 12000;
const CACHE_MISS_CODE = 79;

const fnvHashHex = (str) => {
  let h1 = 0x811c9dc5, h2 = 0x9e3779b1;
  for (let i = 0; i < str.length; i += 1) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ ((c + i) & 0xffff), 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}_${str.length.toString(16)}`;
};

const utf8Bytes = (str) => {
  const out = [];
  for (let i = 0; i < str.length; i += 1) {
    const cp = str.codePointAt(i);
    if (cp > 0xffff) i += 1;
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 63));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
  }
  return out;
};

const toBase64 = (u8) => {
  let s = '';
  for (let i = 0; i < u8.length; i += 3) {
    const a = u8[i];
    const b = i + 1 < u8.length ? u8[i + 1] : 0;
    const c = i + 2 < u8.length ? u8[i + 2] : 0;
    s += B64[a >> 2]
      + B64[((a & 3) << 4) | (b >> 4)]
      + (i + 1 < u8.length ? B64[((b & 15) << 2) | (c >> 6)] : '=')
      + (i + 2 < u8.length ? B64[c & 63] : '=');
  }
  return s;
};

const lzwEncode16 = (bytes) => {
  const dict = new Map();
  for (let i = 0; i < 256; i += 1) dict.set(String.fromCharCode(i), i);
  let next = 256;
  let w = '';
  const codes = [];
  for (let i = 0; i < bytes.length; i += 1) {
    const ch = String.fromCharCode(bytes[i]);
    const wc = w + ch;
    if (dict.has(wc)) {
      w = wc;
    } else {
      codes.push(dict.get(w));
      if (next < 65536) { dict.set(wc, next); next += 1; }
      w = ch;
    }
  }
  if (w) codes.push(dict.get(w));
  const out = new Uint8Array(codes.length * 2);
  for (let i = 0; i < codes.length; i += 1) {
    out[i * 2] = codes[i] >> 8;
    out[i * 2 + 1] = codes[i] & 255;
  }
  return out;
};

export const isWindowsTarget = (machine, appHomePath = '') =>
  machine ? /(?:^|[-_.])win(?:dows|\d*|$)/i.test(String(machine)) : /^[A-Za-z]:|^\\\\/.test(String(appHomePath || ''));

export const encodeRemotePyBootstrap = (source) => {
  const src = String(source || '');
  if (!src) return '';
  if (bootCache.has(src)) {
    const hit = bootCache.get(src);
    bootCache.delete(src);
    bootCache.set(src, hit);
    return hit;
  }
  const bytes = utf8Bytes(src);
  const rawB64 = toBase64(bytes);
  let boot;
  if (rawB64.length <= 12000) {
    boot = `import base64;exec(compile(base64.b64decode('${rawB64}').decode('utf-8'),'<probe>','exec'))`;
  } else {
    const lzwB64 = toBase64(lzwEncode16(bytes));
    boot = `import base64,struct;b=base64.b64decode('${lzwB64}');c=struct.unpack('>%dH'%(len(b)//2),b);d={i:bytes([i]) for i in range(256)};n=256;w=d[c[0]];o=[w]\nfor k in c[1:]:\n e=d[k] if k in d else w+w[:1]\n o.append(e)\n if n<65536:d[n]=w+e[:1];n+=1\n w=e\nexec(compile(b''.join(o).decode('utf-8'),'<probe>','exec'))`;
  }
  if (bootCache.size >= 48) bootCache.delete(bootCache.keys().next().value);
  bootCache.set(src, boot);
  return boot;
};

export const buildPythonCandidates = (machine, appHomePath = '', cachedKey = '') => {
  const base = isWindowsTarget(machine, appHomePath)
    ? [['python', []], ['py', ['-3']], ['python3', []]]
    : [['python3', []], ['python', []]];
  if (!cachedKey) return base;
  const hit = base.find(([cmd, pre]) => `${cmd}|${pre.join(',')}` === cachedKey);
  if (!hit) return base;
  return [hit, ...base.filter((x) => x !== hit)];
};

export const providerDir = (appHomePath) =>
  `${String(typeof appHomePath === 'function' ? appHomePath() : (appHomePath || '')).replace(/[\\/]+$/, '')}/mods/chat-layout/providers`;

export const parseProbeJson = (stdout) => {
  const raw = String(stdout || '').trim();
  if (!raw || raw === 'null') return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (err) {
    if (err instanceof SyntaxError) return null;
    throw err;
  }
};

const runCachedScriptCode = (tag) =>
  `import os,runpy,sys,tempfile;p=os.path.join(tempfile.gettempdir(),'hcl-p','${tag}.py');sys.exit(${CACHE_MISS_CODE}) if not os.path.isfile(p) else (sys.argv.__setitem__(0,p),runpy.run_path(p,run_name='__main__'))`;

const stageRemoteScript = async ({ exec, cmd, pre, machine, tag, source, deadline }) => {
  const key = `${machine}:${tag}`;
  if (remoteStageCache.has(key)) return remoteStageCache.get(key);
  const job = (async () => {
    const b64 = toBase64(utf8Bytes(source));
    const tmpTag = `${tag}_${Math.floor(Math.random() * 1e6).toString(36)}`;
    for (let i = 0; i < b64.length; i += CHUNK_B64_LEN) {
      const rem = deadline - Date.now();
      if (rem <= 0) return false;
      const chunk = b64.slice(i, i + CHUNK_B64_LEN);
      const isLast = i + CHUNK_B64_LEN >= b64.length;
      const mode = i === 0 ? 'wb' : 'ab';
      const fin = isLast ? `;os.replace(t,os.path.join(d,'${tag}.py'))` : '';
      const py = `import base64,os,tempfile;d=os.path.join(tempfile.gettempdir(),'hcl-p');os.makedirs(d,exist_ok=True);t=os.path.join(d,'${tmpTag}.tmp');open(t,'${mode}').write(base64.b64decode('${chunk}'))${fin}`;
      const r = await exec(cmd, [...pre, '-B', '-X', 'utf8', '-c', py], { on: machine, timeout: rem }).catch(() => null);
      if (r?.code !== 0) return false;
    }
    return true;
  })();
  remoteStageCache.set(key, job);
  const ok = await job;
  if (!ok) remoteStageCache.delete(key);
  return ok;
};

export const execPythonProbe = async ({ exec, scriptPath = '', source = '', args = [], machine = null, timeout = 10000, appHomePath = '' }) => {
  const mk = machine || '__local__';
  const useLocalFile = !machine && Boolean(scriptPath);
  if (!useLocalFile && !source) return null;
  const boot = useLocalFile ? '' : encodeRemotePyBootstrap(source);
  const useRemoteCache = Boolean(machine && !useLocalFile && (boot.length > MAX_INLINE_BOOT || isWindowsTarget(machine, appHomePath)));
  const tag = useRemoteCache ? fnvHashHex(source) : '';
  const tailArgs = useLocalFile ? [scriptPath, ...args] : ['-c', useRemoteCache ? runCachedScriptCode(tag) : boot, ...args];
  const deadline = Date.now() + timeout;
  const candidates = buildPythonCandidates(machine, appHomePath, binCache.get(mk) || '');
  for (const [cmd, pre] of candidates) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const opts = machine ? { on: machine, timeout: remaining } : { timeout: remaining };
    let res = await exec(cmd, [...pre, '-B', '-X', 'utf8', ...tailArgs], opts).catch(() => null);
    if (useRemoteCache && res?.code === CACHE_MISS_CODE) {
      const staged = await stageRemoteScript({ exec, cmd, pre, machine, tag, source, deadline });
      const rem2 = deadline - Date.now();
      if (staged && rem2 > 0) {
        res = await exec(cmd, [...pre, '-B', '-X', 'utf8', ...tailArgs], { on: machine, timeout: rem2 }).catch(() => null);
      }
    }
    if (res?.code === 0) {
      binCache.set(mk, `${cmd}|${pre.join(',')}`);
      return res;
    }
  }
  return null;
};
