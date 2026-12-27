import { slashed } from './format.js';

export const USER_AVATAR_KEY = 'chat-layout.user-avatar';
export const USER_DEFAULT_AVATAR_REL = 'mods/chat-layout/avatars/user-avatar.png';
export const USER_AVATAR_PRESETS = [
  { id: 'neutral', label: '기본', rel: USER_DEFAULT_AVATAR_REL },
  { id: 'haeun', label: 'F1', rel: 'mods/chat-layout/avatars/teammate-haeun.png' },
  { id: 'juno', label: 'M1', rel: 'mods/chat-layout/avatars/teammate-juno.png' },
  { id: 'mina', label: 'F2', rel: 'mods/chat-layout/avatars/teammate-mina.png' },
  { id: 'leo', label: 'M2', rel: 'mods/chat-layout/avatars/teammate-leo.png' },
  { id: 'sora', label: 'F3', rel: 'mods/chat-layout/avatars/teammate-sora.png' },
  { id: 'taemin', label: 'M3', rel: 'mods/chat-layout/avatars/teammate-taemin.png' },
  { id: 'yuna', label: 'F4', rel: 'mods/chat-layout/avatars/teammate-yuna.png' },
  { id: 'sion', label: 'M4', rel: 'mods/chat-layout/avatars/teammate-sion.png' },
];
const PRESET_REL_BY_ID = new Map(USER_AVATAR_PRESETS.map((p) => [p.id, p.rel]));
export const isValidUserAvatarPreset = (id) => PRESET_REL_BY_ID.has(String(id || '').trim());
export const isPresetUserAvatarRel = (rel) => USER_AVATAR_PRESETS.some((p) => p.rel === String(rel || '').trim());
export const isCustomUserAvatarRel = (rel) =>
  /^data\/chat-layout\/user-custom-avatar-[0-9a-f]{6,16}\.(?:png|jpg|webp)$/i.test(String(rel || '').trim());

export const resolveUserAvatarRel = (state) => {
  const custom = String(state?.rel || state?.customAvatarRel || '').trim();
  if (isCustomUserAvatarRel(custom)) return custom;
  const presetId = String(state?.preset || '').trim();
  if (PRESET_REL_BY_ID.has(presetId)) return PRESET_REL_BY_ID.get(presetId);
  return USER_DEFAULT_AVATAR_REL;
};

const VALID_PY = [
  'def valid_img(b):',
  ' if not b or len(b) < 12 or len(b) > 2097152: return None',
  ' if b[:4] == b"\\x89PNG": return (".png", "image/png")',
  ' if b[:3] == b"\\xff\\xd8\\xff": return (".jpg", "image/jpeg")',
  ' if b[:4] == b"RIFF" and b[8:12] == b"WEBP": return (".webp", "image/webp")',
  ' return None',
];

const READ_ASSET_PY = "import base64,hashlib,json,os,sys; d=os.path.expanduser('~/.gild/assets'); mp=os.path.join(d,'user-avatar.json'); meta=json.load(open(mp,encoding='utf-8')) if os.path.isfile(mp) else {}; preset=str((meta or {}).get('preset') or ''); ext=(meta or {}).get('ext',''); ap=os.path.join(d,'user-avatar'+ext) if ext in ('.png','.jpg','.webp') else ''; raw=open(ap,'rb').read(2097152) if ap and os.path.isfile(ap) else b''; sys.stdout.write(json.dumps({'ok':True,'preset':preset,'version':int((meta or {}).get('version',0)),'sha256':hashlib.sha256(raw).hexdigest() if raw else '','ext':ext,'b64':base64.b64encode(raw).decode('ascii') if raw else ''}) if (raw or preset) else json.dumps({'ok':False}))";

const SYNC_USER_PY = [
  'import base64, hashlib, json, os, shlex, subprocess, sys',
  'app_home, machine = sys.argv[1], sys.argv[2]',
  `code = ${JSON.stringify(READ_ASSET_PY)}`,
  'def fetch(m):',
  ' if not m: r = subprocess.run([sys.executable, "-B", "-c", code], capture_output=True, text=True, timeout=8)',
  ' else: r = subprocess.run(["hc", "exec", "--on", m, f"python3 -B -c {shlex.quote(code)}"], capture_output=True, text=True, timeout=12)',
  ' if r.returncode != 0 or not (r.stdout or "").strip(): return None',
  ' try: o = json.loads(r.stdout.strip()); return o if o.get("ok") else None',
  ' except Exception: return None',
  'obj = fetch(machine) if machine else None',
  'if not obj: obj = fetch("")',
  'if not obj: sys.stdout.write(json.dumps({"ok": False})); sys.exit(0)',
  'preset = str(obj.get("preset") or "")',
  'if obj.get("b64"):',
  ' raw = base64.b64decode(obj["b64"])',
  ' ext = obj.get("ext", ".png")',
  ' sha = str(obj.get("sha256") or hashlib.sha256(raw).hexdigest())',
  ' rel = f"data/chat-layout/user-custom-avatar-{sha[:10]}{ext}"',
  ' dst = os.path.join(app_home, rel)',
  ' os.makedirs(os.path.dirname(dst), exist_ok=True)',
  ' if not os.path.isfile(dst): open(dst, "wb").write(raw)',
  ' sys.stdout.write(json.dumps({"ok": True, "rel": rel, "preset": preset, "version": int(obj.get("version") or 0), "sha256": sha}))',
  'else:',
  ' sys.stdout.write(json.dumps({"ok": True, "rel": "", "preset": preset, "version": int(obj.get("version") or 0), "sha256": ""}))',
].join('\n');

const SET_PRESET_PY = [
  'import glob, json, os, shlex, subprocess, sys, time',
  'app_home, machine, preset = sys.argv[1], sys.argv[2], sys.argv[3]',
  'ver = int(time.time() * 1000)',
  'meta = json.dumps({"version": ver, "preset": preset})',
  'pcode = "import glob,os,sys; meta=sys.argv[1]; d=os.path.expanduser(\'~/.gild/assets\'); os.makedirs(d,exist_ok=True); [os.remove(p) for p in glob.glob(os.path.join(d,\'user-avatar.*\')) if os.path.isfile(p)]; open(os.path.join(d,\'user-avatar.json\'),\'w\',encoding=\'utf-8\').write(meta); sys.stdout.write(\'OK\')"',
  'subprocess.run([sys.executable, "-B", "-c", pcode, meta], capture_output=True, text=True, timeout=8)',
  'if machine: subprocess.run(["hc", "exec", "--on", machine, f"python3 -B -c {shlex.quote(pcode)} {shlex.quote(meta)}"], capture_output=True, text=True, timeout=12)',
  'for p in glob.glob(os.path.join(app_home, "data", "chat-layout", "user-custom-avatar-*")):',
  ' try: os.remove(p)',
  ' except Exception: pass',
  'sys.stdout.write(json.dumps({"ok": True, "preset": preset, "version": ver}))',
].join('\n');

const WRITE_ASSET_PY = "import glob,os,sys; ext,meta=sys.argv[1],sys.argv[2]; d=os.path.expanduser('~/.gild/assets'); os.makedirs(d,exist_ok=True); [os.remove(p) for p in glob.glob(os.path.join(d,'user-avatar.*')) if os.path.isfile(p)]; open(os.path.join(d,'user-avatar'+ext),'wb').write(sys.stdin.buffer.read()); open(os.path.join(d,'user-avatar.json'),'w',encoding='utf-8').write(meta); sys.stdout.write('OK')";

const UPLOAD_USER_PY = [
  'import hashlib, json, os, shlex, subprocess, sys, time',
  ...VALID_PY,
  'app_home, machine, src = sys.argv[1], sys.argv[2], os.path.expanduser(sys.argv[3])',
  'if not os.path.isfile(src): sys.stderr.write("파일을 찾을 수 없습니다."); sys.exit(2)',
  'raw = open(src, "rb").read(2097153)',
  'info = valid_img(raw)',
  'if not info: sys.stderr.write("2MB 이하 PNG/JPG/WEBP 이미지가 필요합니다."); sys.exit(3)',
  'ext, mime = info',
  'sha = hashlib.sha256(raw).hexdigest()',
  'ver = int(time.time() * 1000)',
  'meta = json.dumps({"version": ver, "sha256": sha, "ext": ext, "mime": mime})',
  `wcode = ${JSON.stringify(WRITE_ASSET_PY)}`,
  'r_loc = subprocess.run([sys.executable, "-B", "-c", wcode, ext, meta], input=raw, capture_output=True, timeout=10)',
  'if machine:',
  ' cmd = f"python3 -B -c {shlex.quote(wcode)} {shlex.quote(ext)} {shlex.quote(meta)}"',
  ' subprocess.run(["hc", "exec", "--on", machine, "-i", cmd], input=raw, capture_output=True, timeout=15)',
  'if r_loc.returncode != 0 or b"OK" not in (r_loc.stdout or b""): sys.stderr.write("upload failed"); sys.exit(1)',
  'rel = f"data/chat-layout/user-custom-avatar-{sha[:10]}{ext}"',
  'dst = os.path.join(app_home, rel)',
  'os.makedirs(os.path.dirname(dst), exist_ok=True)',
  'open(dst, "wb").write(raw)',
  'sys.stdout.write(json.dumps({"ok": True, "rel": rel, "version": ver, "sha256": sha}))',
].join('\n');

const RESET_USER_PY = [
  'import glob, json, os, shlex, subprocess, sys',
  'app_home, machine = sys.argv[1], sys.argv[2]',
  'dcode = "import glob,os,sys; d=os.path.expanduser(\'~/.gild/assets\'); [os.remove(p) for p in glob.glob(os.path.join(d,\'user-avatar.*\')) if os.path.isfile(p)]; sys.stdout.write(\'OK\')"',
  'subprocess.run([sys.executable, "-B", "-c", dcode], capture_output=True, text=True, timeout=8)',
  'if machine: subprocess.run(["hc", "exec", "--on", machine, f"python3 -B -c {shlex.quote(dcode)}"], capture_output=True, text=True, timeout=12)',
  'for p in glob.glob(os.path.join(app_home, "data", "chat-layout", "user-custom-avatar-*")):',
  ' try: os.remove(p)',
  ' except Exception: pass',
  'sys.stdout.write(json.dumps({"ok": True}))',
].join('\n');

const runLocalPy = async (exec, script, args = [], timeout = 15000) => {
  if (typeof exec !== 'function') return null;
  for (const py of ['python3', 'python']) {
    const res = await exec(py, ['-B', '-c', script, ...args], { timeout }).catch(() => null);
    if (res && res.code >= 0) return res;
  }
  return null;
};

export const syncCustomUserAvatar = async (doriInfo, { exec, appHome } = {}) => {
  const home = slashed(appHome?.() || '').replace(/\/+$/, '');
  if (!home) return { rel: '', preset: 'neutral', version: 0, sha256: '' };
  const res = await runLocalPy(exec, SYNC_USER_PY, [home, doriInfo?.machine || ''], 14000);
  if (res?.code !== 0 || !res.stdout) return { rel: '', preset: 'neutral', version: 0, sha256: '' };
  try {
    const parsed = JSON.parse(res.stdout.trim());
    if (parsed?.ok) {
      const rel = isCustomUserAvatarRel(parsed.rel) ? parsed.rel : '';
      const preset = isValidUserAvatarPreset(parsed.preset) ? parsed.preset : 'neutral';
      return { rel, preset, version: Number(parsed.version || 0), sha256: String(parsed.sha256 || '') };
    }
  } catch {}
  return { rel: '', preset: 'neutral', version: 0, sha256: '' };
};

export const setUserAvatarPreset = async (doriInfo, presetId, { exec, appHome } = {}) => {
  const home = slashed(appHome?.() || '').replace(/\/+$/, '');
  const id = isValidUserAvatarPreset(presetId) ? String(presetId).trim() : 'neutral';
  if (!home) return { ok: false, preset: id };
  const res = await runLocalPy(exec, SET_PRESET_PY, [home, doriInfo?.machine || '', id], 14000);
  return { ok: res?.code === 0, preset: id, version: Date.now() };
};

export const uploadCustomUserAvatar = async (doriInfo, localPath, { exec, appHome } = {}) => {
  const home = slashed(appHome?.() || '').replace(/\/+$/, '');
  const src = String(localPath || '').trim();
  if (!home || !src) return { ok: false, error: '유효한 이미지 경로가 아닙니다.' };
  const res = await runLocalPy(exec, UPLOAD_USER_PY, [home, doriInfo?.machine || '', src], 20000);
  if (res?.code === 0 && res.stdout) {
    try {
      const parsed = JSON.parse(res.stdout.trim());
      if (parsed?.ok && isCustomUserAvatarRel(parsed.rel)) {
        return { ok: true, rel: parsed.rel, version: Number(parsed.version || 0), sha256: String(parsed.sha256 || '') };
      }
    } catch {}
  }
  return { ok: false, error: String(res?.stderr || '프로필 사진 업로드 실패').trim() };
};

export const resetCustomUserAvatar = async (doriInfo, { exec, appHome } = {}) => {
  const home = slashed(appHome?.() || '').replace(/\/+$/, '');
  if (!home) return { ok: false };
  const res = await runLocalPy(exec, RESET_USER_PY, [home, doriInfo?.machine || ''], 14000);
  return { ok: res?.code === 0 };
};

export const hydrateUserAvatar = (cx, { exec, appHome, shared, setShared, checking, doriInfoKey = 'chat-layout.dori-info' } = {}) => {
  if (!cx || checking?.()) return;
  cx.spawn(async (ncx) => {
    try {
      const info = shared?.(doriInfoKey) || null;
      const synced = await syncCustomUserAvatar(info, { exec, appHome });
      if (synced?.rel || (synced?.preset && synced.preset !== 'neutral')) setShared?.(USER_AVATAR_KEY, synced);
    } catch {}
    ncx.notify();
  });
};
