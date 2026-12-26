import { execPythonProbe } from './py-transport.js';

export const REMOTE_IMAGE_MAX_BYTES = 16777216;
export const QUICKJS_SAFE_B64_MAX = 900000;

export const REMOTE_TO_FILE_PY = [
  'import base64,os,re,shutil,subprocess,sys',
  'mach,src,dst=sys.argv[1],sys.argv[2],sys.argv[3]',
  'hc=shutil.which("hc")',
  'if not hc: sys.exit(2)',
  'is_win=bool(re.search(r"(?:^|[-_.])win(?:dows|\\d*|$)",mach,re.I))',
  'cands=([["python"],["py","-3"],["python3"]] if is_win else [["python3"],["python"]])',
  'r_sz="import os,sys;p=os.path.expanduser(sys.argv[1]);print(os.path.getsize(p) if os.path.isfile(p) else -1)"',
  'r_ck="import base64,os,sys;f=open(os.path.expanduser(sys.argv[1]),\'rb\');f.seek(int(sys.argv[2]));sys.stdout.write(base64.b64encode(f.read(int(sys.argv[3]))).decode())"',
  'py=None;sz=-1',
  'for c in cands:',
  ' pr=subprocess.run([hc,"exec","--on",mach,"--",*c,"-B","-X","utf8","-c",r_sz,src],capture_output=True,text=True,timeout=12)',
  ' if pr.returncode==0:',
  '  out=(pr.stdout or "").strip()',
  '  if out.lstrip("-").isdigit(): py=c; sz=int(out); break',
  'if not py or sz<=0 or sz>16777216: sys.exit(1)',
  'os.makedirs(os.path.dirname(os.path.abspath(dst)),exist_ok=True)',
  'tmp=dst+".tmp."+str(os.getpid())',
  'try:',
  ' off=0; chunk=3145728',
  ' with open(tmp,"wb") as out:',
  '  while off<sz:',
  '   pr=subprocess.run([hc,"exec","--on",mach,"--",*py,"-B","-X","utf8","-c",r_ck,src,str(off),str(chunk)],capture_output=True,text=True,timeout=18)',
  '   if pr.returncode!=0 or not pr.stdout: raise RuntimeError("chunk")',
  '   raw=base64.b64decode(pr.stdout)',
  '   if not raw: break',
  '   out.write(raw); off+=len(raw)',
  ' if off<=0: raise RuntimeError("empty")',
  ' os.replace(tmp,dst)',
  'except Exception:',
  ' try: os.remove(tmp)',
  ' except OSError: pass',
  ' sys.exit(1)',
].join('\n');

export const fetchRemoteImageToDisk = async ({ exec, machine, remotePath, absDst, appHomePath = '', timeout = 25000 }) => {
  if (!exec || !machine || !remotePath || !absDst) return { ok: false, noHc: true };
  const res = await execPythonProbe({
    exec,
    source: REMOTE_TO_FILE_PY,
    args: [machine, remotePath, absDst],
    machine: null,
    timeout,
    appHomePath,
  });
  if (res?.code === 0) return { ok: true, noHc: false };
  return { ok: false, noHc: res?.code === 2 };
};
