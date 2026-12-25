import { sendWithForceRetry } from './answer-dispatch.js';
import { DORI_INFO_KEY } from './dori-state.js';
import { slashed } from './format.js';
import { toggleVoiceInput } from './voice.js';
import {
  DEFAULT_MIC_SERVE_ADDR, DEFAULT_VOICE_CALL_STATE, VOICE_CALL_KEY,
  buildVoiceHandoffPlan, isRemoteAddress, normalizeVoiceCallState, parseVoiceCommand,
} from './voice-call.js';

const START_MIC_SERVE_PY = [
  'import os,shutil,socket,subprocess,sys',
  'addr,pidf=sys.argv[1],sys.argv[2]',
  'host,port=addr.rsplit(":",1); port=int(port)',
  's=socket.socket(); s.settimeout(0.3)',
  'if s.connect_ex((host,port))==0: s.close(); sys.stdout.write("ALREADY"); sys.exit(0)',
  's.close()',
  'agy=shutil.which("agy")',
  'if not agy: sys.exit(2)',
  'os.makedirs(os.path.dirname(pidf),exist_ok=True)',
  'kw={} if sys.platform=="win32" else {"start_new_session":True}',
  'p=subprocess.Popen([agy,"mic-serve","--addr",addr],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,**kw)',
  'open(pidf,"w").write(str(p.pid))',
  'sys.stdout.write(str(p.pid))',
].join('\n');

const STOP_MIC_SERVE_PY = [
  'import os,signal,sys',
  'pidf=sys.argv[1]',
  'if os.path.isfile(pidf):',
  ' try: os.kill(int(open(pidf).read().strip()),signal.SIGTERM)',
  ' except Exception: pass',
  ' try: os.unlink(pidf)',
  ' except Exception: pass',
  'sys.stdout.write("OK")',
].join('\n');

const runPy = async (exec, script, args = [], timeout = 6000) => {
  if (!exec) return null;
  for (const py of ['python3', 'python']) {
    const res = await exec(py, ['-B', '-X', 'utf8', '-c', script, ...args], { timeout }).catch(() => null);
    if (res?.code === 0) return res;
  }
  return null;
};

const micServePidPath = (appHome) => `${slashed(appHome?.() || '').replace(/\/+$/, '')}/data/chat-layout/voice/mic-serve.pid`;

const ensureMicServeRunning = async (addr, { exec, appHome }) => {
  const pidf = micServePidPath(appHome);
  const res = await runPy(exec, START_MIC_SERVE_PY, [addr || DEFAULT_MIC_SERVE_ADDR, pidf], 6000);
  if (!res || res.code !== 0) return { ok: false, pid: 0 };
  const out = String(res.stdout || '').trim();
  return { ok: true, pid: out === 'ALREADY' ? 0 : (Number(out) || 0) };
};

const stopMicServeProcess = async ({ exec, appHome }) => {
  const pidf = micServePidPath(appHome);
  if (!pidf.startsWith('/data/')) await runPy(exec, STOP_MIC_SERVE_PY, [pidf], 4000);
};

const parseSpawnedAddr = (stdout) => {
  const s = String(stdout || '').trim();
  if (!s) return '';
  try {
    const obj = JSON.parse(s);
    return String(obj?.address || obj?.terminal || obj?.id || '').trim();
  } catch {
    const m = s.match(/\b([a-z0-9._-]+\/t[a-z0-9]+|t[a-z0-9]+)\b/i);
    return m ? m[1] : '';
  }
};

const liveTermsOf = (deps) => {
  const list = typeof deps.terminals === 'function' ? deps.terminals() : deps.liveTerminals;
  return (Array.isArray(list) ? list : []).filter((tm) => !tm?.state || tm.state === 'live');
};

export const endVoiceCall = (view, cx, deps = {}) => {
  if (deps.checking?.()) return;
  const prev = normalizeVoiceCallState(deps.shared?.(VOICE_CALL_KEY));
  const plan = buildVoiceHandoffPlan(prev, null, 'generic', { action: 'end-call' });
  deps.setShared?.(VOICE_CALL_KEY, plan.nextState);
  cx?.notify?.();
  if (plan.op === 'noop') return;
  cx.spawn(async (ncx) => {
    if (plan.stopOwnerAddress && deps.hc) {
      await deps.hc(['keys', plan.stopOwnerAddress, 'f6']).catch(() => null);
    }
    if (plan.stopMicServe) await stopMicServeProcess(deps);
    deps.notify?.({ title: '음성 통화 종료', body: `${prev.targetName || prev.voiceOwnerAddress} 통화를 종료했습니다.`, level: 'info' });
    ncx.notify();
  });
};

const executeCallPlan = (plan, view, target, cx, deps) => {
  if (plan.op === 'noop') return;
  if (plan.op === 'hangup') {
    endVoiceCall(view, cx, deps);
    return;
  }
  deps.setShared?.(VOICE_CALL_KEY, plan.nextState);
  cx?.notify?.();
  cx.spawn(async (ncx) => {
    let ownerAddr = plan.startOwnerAddress || plan.nextState.voiceOwnerAddress;
    let micServePid = plan.nextState.micServePid || 0;
    try {
      if (plan.stopOwnerAddress && deps.hc) {
        await deps.hc(['keys', plan.stopOwnerAddress, 'f6']).catch(() => null);
        if (ncx.sleep) await ncx.sleep(180);
      }
      if (plan.stopMicServe) {
        await stopMicServeProcess(deps);
        micServePid = 0;
      }
      if (plan.ensureMicServe) {
        const ms = await ensureMicServeRunning(plan.nextState.micServeAddr, deps);
        if (!ms.ok) {
          deps.notify?.({ title: 'agy mic-serve 시작 실패', body: '로컬 agy CLI가 설치되어 있는지 확인하세요.', level: 'error' });
        } else {
          micServePid = ms.pid;
        }
      }
      if (plan.spawnBridge && deps.hc) {
        const sp = await deps.hc(['run', '--bg', '--name', 'voice-bridge', '--json', '--', 'agy']).catch(() => null);
        ownerAddr = parseSpawnedAddr(sp?.stdout);
        if (!ownerAddr) {
          deps.setShared?.(VOICE_CALL_KEY, { ...DEFAULT_VOICE_CALL_STATE, lastError: 'AGY 브리지 실행 실패' });
          deps.notify?.({ title: '음성 브리지 실행 실패', body: '로컬 AGY 세션을 시작하지 못했습니다.', level: 'error' });
          ncx.notify();
          return;
        }
        if (ncx.sleep) await ncx.sleep(900);
      }
      if (plan.bridgeDirective && ownerAddr && deps.hc) {
        await sendWithForceRetry(deps.hc, ownerAddr, plan.bridgeDirective, { force: true }).catch(() => null);
        if (ncx.sleep) await ncx.sleep(200);
      }
      if (plan.op !== 'retarget-bridge' && ownerAddr && deps.hc) {
        const keyRes = await deps.hc(['keys', ownerAddr, 'f6']).catch((err) => ({ code: 1, stderr: String(err?.message || err) }));
        if (keyRes?.code !== 0) {
          deps.setShared?.(VOICE_CALL_KEY, { ...DEFAULT_VOICE_CALL_STATE, lastError: (keyRes?.stderr || '').trim() });
          deps.notify?.({ title: '음성 통화 시작 실패', body: (keyRes?.stderr || keyRes?.stdout || 'F6 전송 실패').trim(), level: 'error' });
          ncx.notify();
          return;
        }
      }
      const latest = normalizeVoiceCallState(deps.shared?.(VOICE_CALL_KEY));
      deps.setShared?.(VOICE_CALL_KEY, {
        ...latest,
        active: true,
        voiceOwnerAddress: ownerAddr,
        bridgeAddress: plan.strategy?.needsBridge ? ownerAddr : latest.bridgeAddress,
        micServePid,
      });
      const modeDesc = plan.strategy?.needsBridge
        ? `제미나이 브리지(${ownerAddr})로 ${target.name || target.address} 통화 연결됨`
        : (plan.ensureMicServe ? `원격 Live(mic-serve) 연결됨 · ${target.name || target.address}` : `AGY Live(F6) 통화 연결됨 · ${target.name || target.address}`);
      if (plan.op !== 'retarget-bridge') {
        deps.notify?.({ title: '음성 통화 모드 활성', body: modeDesc, level: 'info' });
      }
    } finally {
      if (view && target?.address && !target.isDori && !target.isRoom) {
        view.forceRefreshUntil = Date.now() + 6000;
        view.refreshTranscript?.(ncx, target.address, false);
      }
      ncx.notify();
    }
  });
};

export const startOrToggleCallMode = (view, target, provider, cx, deps = {}) => {
  if (deps.checking?.()) return;
  const prev = normalizeVoiceCallState(deps.shared?.(VOICE_CALL_KEY));
  const recentTurns = target?.address ? (view?.transcripts?.get?.(target.address)?.turns || []) : [];
  const screenVoice = deps.screenVoice ?? (target?.address ? (view?.nativeData?.get?.(target.address)?.voiceState || null) : null);
  const plan = buildVoiceHandoffPlan(prev, target, provider, {
    action: 'toggle-call',
    liveTerminals: liveTermsOf(deps),
    doriInfo: deps.shared?.(DORI_INFO_KEY) || null,
    recentTurns,
    screenVoice,
    remoteMicServe: deps.remoteMicServe,
    forceRestart: Boolean(deps.forceRestart),
  });
  if (plan.op === 'hangup' && !prev.active && plan.stopOwnerAddress) {
    deps.setShared?.(VOICE_CALL_KEY, plan.nextState);
    cx?.notify?.();
    cx.spawn(async (ncx) => {
      if (deps.hc) await deps.hc(['keys', plan.stopOwnerAddress, 'f6']).catch(() => null);
      deps.notify?.({ title: '음성 통화 종료', body: `${target?.name || plan.stopOwnerAddress} 네이티브 Live 음성을 종료했습니다.`, level: 'info' });
      ncx.notify();
    });
    return;
  }
  executeCallPlan(plan, view, target, cx, deps);
};

export const syncVoiceCallOnTargetSwitch = (view, target, provider, cx, deps = {}) => {
  if (deps.checking?.() || !target?.address) return false;
  const prev = normalizeVoiceCallState(deps.shared?.(VOICE_CALL_KEY));
  if (!prev.active || !prev.autoFollow || prev.targetAddress === target.address) return false;
  const recentTurns = view?.transcripts?.get?.(target.address)?.turns || [];
  const plan = buildVoiceHandoffPlan(prev, target, provider, {
    action: 'switch',
    liveTerminals: liveTermsOf(deps),
    doriInfo: deps.shared?.(DORI_INFO_KEY) || null,
    recentTurns,
  });
  executeCallPlan(plan, view, target, cx, deps);
  return true;
};

export const toggleCallAutoFollow = (cx, deps = {}) => {
  const prev = normalizeVoiceCallState(deps.shared?.(VOICE_CALL_KEY));
  deps.setShared?.(VOICE_CALL_KEY, { ...prev, autoFollow: !prev.autoFollow });
  cx?.notify?.();
};

export const toggleRemoteMicServeMode = (view, target, provider, cx, deps = {}) => {
  const prev = normalizeVoiceCallState(deps.shared?.(VOICE_CALL_KEY));
  const nextVal = !prev.remoteMicServe;
  deps.setShared?.(VOICE_CALL_KEY, { ...prev, remoteMicServe: nextVal });
  if (prev.active && target?.address && provider === 'agy' && isRemoteAddress(target.address)) {
    startOrToggleCallMode(view, target, provider, cx, { ...deps, remoteMicServe: nextVal, forceRestart: true });
    return;
  }
  cx?.notify?.();
};

export const triggerSmartVoiceDictate = (view, target, provider, cx, deps = {}) => {
  if (deps.checking?.()) return;
  const isLocalAgy = Boolean(target?.address && provider === 'agy' && !isRemoteAddress(target.address) && !target.isDori && !target.isRoom);
  if (isLocalAgy && deps.hc) {
    view.forceRefreshUntil = Date.now() + 6000;
    cx.spawn(async (ncx) => {
      const res = await deps.hc(['keys', target.address, 'f5']).catch((err) => ({ code: 1, stderr: String(err?.message || err) }));
      if (res?.code !== 0) {
        toggleVoiceInput(view, ncx, deps);
        return;
      }
      deps.notify?.({ title: 'AGY 음성 받아쓰기 (F5)', body: `${target.name || target.address}에 F5 받아쓰기를 토글했습니다.`, level: 'info' });
      ncx.notify();
    });
    return;
  }
  toggleVoiceInput(view, cx, deps);
};

export const handleVoiceSlashCommand = (text, view, target, provider, cx, deps = {}) => {
  const parsed = parseVoiceCommand(text);
  if (!parsed) return false;
  if (parsed.action === 'end-call') endVoiceCall(view, cx, deps);
  else if (parsed.action === 'toggle-call') startOrToggleCallMode(view, target, provider, cx, deps);
  else if (parsed.action === 'dictate') triggerSmartVoiceDictate(view, target, provider, cx, deps);
  return true;
};
