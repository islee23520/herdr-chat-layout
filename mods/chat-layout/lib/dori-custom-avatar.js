import { slashed } from './format.js';

export const MAX_CUSTOM_AVATAR_BYTES = 2 * 1024 * 1024;
export const isCustomDoriAvatarRel = (rel) => /^data\/chat-layout\/dori-custom-avatar-[0-9a-f]{6,16}\.(?:png|jpg|webp)$/i.test(String(rel || '').trim());

const VALID_PY = [
  'def valid_img(b):',
  ' if not b or len(b) < 12 or len(b) > 2097152: return None',
  ' if b[:4] == b"\\x89PNG": return (".png", "image/png")',
  ' if b[:3] == b"\\xff\\xd8\\xff": return (".jpg", "image/jpeg")',
  ' if b[:4] == b"RIFF" and b[8:12] == b"WEBP": return (".webp", "image/webp")',
  ' return None',
];

const SYNC_CUSTOM_PY = [
  'import base64, hashlib, json, os, shlex, subprocess, sys',
  'app_home, machine = sys.argv[1], sys.argv[2]',
  'remote_code = "import base64,hashlib,json,os,sys; d=os.path.expanduser(\'~/.dori/assets\'); mp=os.path.join(d,\'custom-avatar.json\'); meta=json.load(open(mp,encoding=\'utf-8\')) if os.path.isfile(mp) else None; ext=(meta or {}).get(\'ext\',\'\'); ap=os.path.join(d,\'custom-avatar\'+ext) if ext in (\'.png\',\'.jpg\',\'.webp\') else \'\'; raw=open(ap,\'rb\').read(2097152) if ap and os.path.isfile(ap) else b\'\'; sys.stdout.write(json.dumps({\'ok\':True,\'version\':int((meta or {}).get(\'version\',0)),\'sha256\':hashlib.sha256(raw).hexdigest(),\'ext\':ext,\'b64\':base64.b64encode(raw).decode(\'ascii\')}) if raw else json.dumps({\'ok\':False}))"',
  'if not machine:',
  ' r = subprocess.run([sys.executable, "-B", "-c", remote_code], capture_output=True, text=True, timeout=8)',
  'else:',
  ' r = subprocess.run(["hc", "exec", "--on", machine, f"python3 -B -c {shlex.quote(remote_code)}"], capture_output=True, text=True, timeout=12)',
  'if r.returncode != 0 or not (r.stdout or "").strip(): sys.stdout.write(json.dumps({"ok": False})); sys.exit(0)',
  'obj = json.loads(r.stdout.strip())',
  'if not obj.get("ok") or not obj.get("b64"): sys.stdout.write(json.dumps({"ok": False})); sys.exit(0)',
  'raw = base64.b64decode(obj["b64"])',
  'ext = obj.get("ext", ".png")',
  'sha = str(obj.get("sha256") or hashlib.sha256(raw).hexdigest())',
  'rel = f"data/chat-layout/dori-custom-avatar-{sha[:10]}{ext}"',
  'dst = os.path.join(app_home, rel)',
  'os.makedirs(os.path.dirname(dst), exist_ok=True)',
  'if not os.path.isfile(dst): open(dst, "wb").write(raw)',
  'sys.stdout.write(json.dumps({"ok": True, "rel": rel, "version": int(obj.get("version") or 0), "sha256": sha}))',
].join('\n');

const UPLOAD_CUSTOM_PY = [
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
  'write_code = "import glob,os,sys; ext,meta=sys.argv[1],sys.argv[2]; d=os.path.expanduser(\'~/.dori/assets\'); os.makedirs(d,exist_ok=True); [os.remove(p) for p in glob.glob(os.path.join(d,\'custom-avatar.*\')) if os.path.isfile(p)]; open(os.path.join(d,\'custom-avatar\'+ext),\'wb\').write(sys.stdin.buffer.read()); open(os.path.join(d,\'custom-avatar.json\'),\'w\',encoding=\'utf-8\').write(meta); sys.stdout.write(\'OK\')"',
  'if not machine:',
  ' r = subprocess.run([sys.executable, "-B", "-c", write_code, ext, meta], input=raw, capture_output=True, timeout=10)',
  'else:',
  ' cmd = f"python3 -B -c {shlex.quote(write_code)} {shlex.quote(ext)} {shlex.quote(meta)}"',
  ' r = subprocess.run(["hc", "exec", "--on", machine, "-i", cmd], input=raw, capture_output=True, timeout=15)',
  'if r.returncode != 0 or b"OK" not in (r.stdout or b""): sys.stderr.write((r.stderr or b"upload failed").decode("utf-8","replace")[:200]); sys.exit(1)',
  'rel = f"data/chat-layout/dori-custom-avatar-{sha[:10]}{ext}"',
  'dst = os.path.join(app_home, rel)',
  'os.makedirs(os.path.dirname(dst), exist_ok=True)',
  'open(dst, "wb").write(raw)',
  'sys.stdout.write(json.dumps({"ok": True, "rel": rel, "version": ver, "sha256": sha}))',
].join('\n');

const RESET_CUSTOM_PY = [
  'import glob, json, os, shlex, subprocess, sys',
  'app_home, machine = sys.argv[1], sys.argv[2]',
  'del_code = "import glob,os,sys; d=os.path.expanduser(\'~/.dori/assets\'); [os.remove(p) for p in glob.glob(os.path.join(d,\'custom-avatar.*\')) if os.path.isfile(p)]; sys.stdout.write(\'OK\')"',
  'if not machine:',
  ' r = subprocess.run([sys.executable, "-B", "-c", del_code], capture_output=True, text=True, timeout=8)',
  'else:',
  ' r = subprocess.run(["hc", "exec", "--on", machine, f"python3 -B -c {shlex.quote(del_code)}"], capture_output=True, text=True, timeout=12)',
  'for p in glob.glob(os.path.join(app_home, "data", "chat-layout", "dori-custom-avatar-*")):',
  ' try: os.remove(p)',
  ' except Exception: pass',
  'sys.stdout.write(json.dumps({"ok": r.returncode == 0}))',
].join('\n');

const PICK_FILE_PY = [
  'import platform, shutil, subprocess, sys',
  'sysname = platform.system()',
  'out = ""',
  'if sysname == "Darwin":',
  ' r = subprocess.run(["osascript", "-e", "POSIX path of (choose file of type {\\"public.png\\",\\"public.jpeg\\",\\"public.webp\\"} with prompt \\"다이렉트 봇 아바타 이미지 선택\\")"], capture_output=True, text=True, timeout=60)',
  ' if r.returncode == 0: out = r.stdout.strip()',
  'elif sysname == "Windows":',
  ' ps = "Add-Type -AssemblyName System.Windows.Forms; $d=New-Object System.Windows.Forms.OpenFileDialog; $d.Filter=\'Image Files|*.png;*.jpg;*.jpeg;*.webp\'; if($d.ShowDialog() -eq \'OK\'){Write-Output $d.FileName}"',
  ' r = subprocess.run(["powershell", "-NoProfile", "-STA", "-Command", ps], capture_output=True, text=True, timeout=60)',
  ' if r.returncode == 0: out = r.stdout.strip()',
  'else:',
  ' if shutil.which("zenity"):',
  '  r = subprocess.run(["zenity", "--file-selection", "--title=다이렉트 봇 아바타 선택", "--file-filter=Images | *.png *.jpg *.jpeg *.webp"], capture_output=True, text=True, timeout=60)',
  '  if r.returncode == 0: out = r.stdout.strip()',
  ' elif shutil.which("kdialog"):',
  '  r = subprocess.run(["kdialog", "--getopenfilename", ".", "*.png *.jpg *.jpeg *.webp"], capture_output=True, text=True, timeout=60)',
  '  if r.returncode == 0: out = r.stdout.strip()',
  'sys.stdout.write(out)',
].join('\n');

const runLocalPy = async (exec, script, args = [], timeout = 15000) => {
  if (typeof exec !== 'function') return null;
  for (const py of ['python3', 'python']) {
    const res = await exec(py, ['-B', '-c', script, ...args], { timeout }).catch(() => null);
    if (res && res.code >= 0) return res;
  }
  return null;
};

export const syncCustomDoriAvatar = async (info, { exec, appHome } = {}) => {
  const home = slashed(appHome?.() || '').replace(/\/+$/, '');
  if (!home || !info?.detected) return { rel: '', version: 0, sha256: '' };
  const res = await runLocalPy(exec, SYNC_CUSTOM_PY, [home, info.machine || ''], 14000);
  if (res?.code !== 0 || !res.stdout) return { rel: '', version: 0, sha256: '' };
  try {
    const parsed = JSON.parse(res.stdout.trim());
    if (parsed?.ok && isCustomDoriAvatarRel(parsed.rel)) {
      return { rel: parsed.rel, version: Number(parsed.version || 0), sha256: String(parsed.sha256 || '') };
    }
  } catch {}
  return { rel: '', version: 0, sha256: '' };
};

export const pickLocalAvatarImage = async ({ exec } = {}) => {
  const res = await runLocalPy(exec, PICK_FILE_PY, [], 65000);
  return res?.code === 0 ? String(res.stdout || '').trim() : '';
};

export const uploadCustomDoriAvatar = async (info, localPath, { exec, appHome } = {}) => {
  const home = slashed(appHome?.() || '').replace(/\/+$/, '');
  const src = String(localPath || '').trim();
  if (!home || !src || !info?.detected) return { ok: false, error: '유효한 이미지 경로가 아닙니다.' };
  const res = await runLocalPy(exec, UPLOAD_CUSTOM_PY, [home, info.machine || '', src], 20000);
  if (res?.code === 0 && res.stdout) {
    try {
      const parsed = JSON.parse(res.stdout.trim());
      if (parsed?.ok && isCustomDoriAvatarRel(parsed.rel)) {
        return { ok: true, rel: parsed.rel, version: Number(parsed.version || 0), sha256: String(parsed.sha256 || '') };
      }
    } catch {}
  }
  return { ok: false, error: String(res?.stderr || '커스텀 아바타 업로드 실패').trim() };
};

export const resetCustomDoriAvatar = async (info, { exec, appHome } = {}) => {
  const home = slashed(appHome?.() || '').replace(/\/+$/, '');
  if (!home || !info?.detected) return { ok: false };
  const res = await runLocalPy(exec, RESET_CUSTOM_PY, [home, info.machine || ''], 14000);
  return { ok: res?.code === 0 };
};
