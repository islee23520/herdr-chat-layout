import { stripAnsi } from './format.js';

export const VOICE_CALL_KEY = 'chat-layout.voice-call';
export const DEFAULT_MIC_SERVE_ADDR = '127.0.0.1:4713';

export const DEFAULT_VOICE_CALL_STATE = Object.freeze({
  active: false,
  mode: 'idle',
  targetAddress: '',
  targetName: '',
  targetMachine: null,
  voiceOwnerAddress: '',
  bridgeAddress: '',
  autoFollow: true,
  remoteMicServe: false,
  micServePid: 0,
  micServeAddr: DEFAULT_MIC_SERVE_ADDR,
  startedAt: 0,
  lastError: '',
});

export const normalizeVoiceCallState = (raw) => {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_VOICE_CALL_STATE };
  return {
    ...DEFAULT_VOICE_CALL_STATE,
    ...raw,
    active: Boolean(raw.active),
    mode: String(raw.mode || 'idle'),
    targetAddress: String(raw.targetAddress || ''),
    targetName: String(raw.targetName || ''),
    targetMachine: raw.targetMachine ? String(raw.targetMachine) : null,
    voiceOwnerAddress: String(raw.voiceOwnerAddress || ''),
    bridgeAddress: String(raw.bridgeAddress || ''),
    autoFollow: raw.autoFollow !== false,
    remoteMicServe: Boolean(raw.remoteMicServe),
    micServePid: Number(raw.micServePid) || 0,
    micServeAddr: String(raw.micServeAddr || DEFAULT_MIC_SERVE_ADDR),
    startedAt: Number(raw.startedAt) || 0,
    lastError: String(raw.lastError || ''),
  };
};

export const parseVoiceCommand = (rawText) => {
  const s = String(rawText || '').trim();
  if (!s.startsWith('/')) return null;
  const parts = s.slice(1).split(/\s+/);
  const cmd = (parts[0] || '').toLowerCase();
  const sub = (parts[1] || '').toLowerCase();
  if (cmd === 'hangup') return { action: 'end-call' };
  if (cmd === 'call') {
    if (sub === 'stop' || sub === 'end' || sub === 'off') return { action: 'end-call' };
    return { action: 'toggle-call' };
  }
  if (cmd === 'record' && !sub) return { action: 'dictate' };
  if (cmd === 'voice') {
    if (!sub || sub === 'dictate' || sub === 'record') return { action: 'dictate' };
    if (sub === 'live' || sub === 'call' || sub === 'on') return { action: 'toggle-call' };
    if (sub === 'stop' || sub === 'end' || sub === 'off') return { action: 'end-call' };
  }
  return null;
};

const AGY_LIVE_VOICE_RE = /\b(?:voice\s+live|live\s+voice|gemini\s+live|f6\s+to\s+(?:stop|end|mute))\b|(?:🎙|🎤)\s*(?:live|listening|speaking)/i;
const AGY_DICTATE_RE = /\b(?:dictating|voice\s+dictat\w*|f5\s+to\s+stop|recording\s+prompt)\b/i;

export const parseAgyVoiceState = (rawScreen) => {
  if (!rawScreen) return null;
  const tail = stripAnsi(rawScreen).replace(/\r\n/g, '\n').split('\n').slice(-20).join('\n');
  if (AGY_LIVE_VOICE_RE.test(tail)) return 'live';
  if (AGY_DICTATE_RE.test(tail)) return 'dictating';
  return null;
};

export const isRemoteAddress = (address) => {
  const s = String(address || '').trim();
  return Boolean(s && !s.startsWith('dori://') && !s.startsWith('room://') && s.includes('/'));
};

export const isLocalAgyTerminal = (tm) => {
  if (!tm?.address || isRemoteAddress(tm.address)) return false;
  if (tm.state && tm.state !== 'live') return false;
  const hay = [
    tm.agent, tm.template, tm.program?.key, tm.program?.name, tm.foreground?.name,
    Array.isArray(tm.foreground?.argv) ? tm.foreground.argv.join(' ') : '',
  ].filter(Boolean).join(' ').toLowerCase();
  return /\bagy\b|antigravity/.test(hay);
};

export const pickLocalAgyBridge = (liveTerminals = [], preferredAddr = '') => {
  const locals = (Array.isArray(liveTerminals) ? liveTerminals : []).filter(isLocalAgyTerminal);
  if (!locals.length) return '';
  if (preferredAddr && locals.some((tm) => tm.address === preferredAddr)) return preferredAddr;
  const named = locals.find((tm) => /voice[-_ ]?bridge/i.test(String(tm.name || '')));
  if (named) return named.address;
  return locals[0].address;
};

export const resolveVoiceCallStrategy = (target, provider, opts = {}) => {
  if (!target?.address) return { kind: 'none', voiceOwnerAddress: '', needsBridge: false, needsMicServe: false, spawnBridge: false };
  const remote = isRemoteAddress(target.address);
  const isLocalAgy = provider === 'agy' && !remote && !target.isDori && !target.isRoom;
  if (isLocalAgy) {
    return { kind: 'agy-live', voiceOwnerAddress: target.address, needsBridge: false, needsMicServe: false, spawnBridge: false };
  }
  if (provider === 'agy' && remote && !target.isDori && !target.isRoom && opts.remoteMicServe) {
    return { kind: 'remote-live', voiceOwnerAddress: target.address, needsBridge: false, needsMicServe: true, spawnBridge: false };
  }
  const bridgeAddr = pickLocalAgyBridge(opts.liveTerminals, opts.bridgeAddress);
  return {
    kind: 'bridge-live',
    voiceOwnerAddress: bridgeAddr,
    needsBridge: true,
    needsMicServe: false,
    spawnBridge: !bridgeAddr,
  };
};

export const buildVoiceBridgeDirective = (target, { doriInfo = null, recentTurns = [], isSwitch = false } = {}) => {
  const label = String(target?.name || target?.spaceName || target?.address || 'session').trim();
  const lines = [
    isSwitch
      ? `[Herdr Voice Call Target Switched]`
      : `[Herdr Voice Call Bridge Active]`,
  ];
  if (target?.isDori) {
    const host = target.machine || doriInfo?.machine || 'local';
    const inbox = doriInfo?.inbox || '~/.dori/state/gemini-mcp-inbound.jsonl';
    const outbox = doriInfo?.outbox || '~/.dori/state/gemini-mcp-outbox.jsonl';
    lines.push(`Target: Direct Bot (${label}) on ${host}`);
    lines.push(`Channel: inbox=${inbox}, outbox=${outbox}`);
    lines.push('Relay user spoken requests to this Direct Bot channel and summarize new replies concisely aloud.');
  } else if (target?.isRoom) {
    lines.push(`Target: Project Room (${label})`);
    lines.push('Relay user spoken requests to the appropriate session in this room via hc send/read and summarize results concisely aloud.');
  } else {
    lines.push(`Target: ${label} (hc address: ${target?.address || ''}${target?.spaceName ? `, space: #${target.spaceName}` : ''})`);
    lines.push(`Relay spoken requests to "${target?.address || ''}" via \`hc send\` / \`hc read\` and speak concise status updates aloud.`);
  }
  lines.push('Keep replies brief for live voice and ask confirmation before destructive or external-send actions.');
  const snippet = (Array.isArray(recentTurns) ? recentTurns : [])
    .slice(-2)
    .map((tn) => {
      const role = tn?.role === 'user' ? 'User' : (tn?.model || label);
      const txt = String(tn?.text || '').replace(/\s+/g, ' ').trim().slice(0, 120);
      return txt ? `- ${role}: ${txt}` : '';
    })
    .filter(Boolean);
  if (snippet.length) {
    lines.push('Recent context:');
    lines.push(...snippet);
  }
  return lines.join('\n');
};

export const buildVoiceHandoffPlan = (prevRaw, target, provider, opts = {}) => {
  const prev = normalizeVoiceCallState(prevRaw);
  const mode = opts.action || 'toggle-call';
  if (mode === 'end-call') {
    return {
      op: prev.active ? 'hangup' : 'noop',
      stopOwnerAddress: prev.active ? prev.voiceOwnerAddress : '',
      stopMicServe: prev.micServePid > 0,
      nextState: { ...DEFAULT_VOICE_CALL_STATE, autoFollow: prev.autoFollow, remoteMicServe: prev.remoteMicServe },
    };
  }
  if (!target?.address) {
    return { op: 'noop', stopOwnerAddress: '', stopMicServe: false, nextState: prev };
  }
  if (mode === 'toggle-call' && !prev.active && opts.screenVoice === 'live' && provider === 'agy') {
    return {
      op: 'hangup',
      stopOwnerAddress: target.address,
      stopMicServe: false,
      nextState: { ...DEFAULT_VOICE_CALL_STATE, autoFollow: prev.autoFollow, remoteMicServe: prev.remoteMicServe },
    };
  }
  if (mode === 'toggle-call' && prev.active && prev.targetAddress === target.address && !opts.forceRestart) {
    return {
      op: 'hangup',
      stopOwnerAddress: prev.voiceOwnerAddress,
      stopMicServe: prev.micServePid > 0,
      nextState: { ...DEFAULT_VOICE_CALL_STATE, autoFollow: prev.autoFollow, remoteMicServe: prev.remoteMicServe },
    };
  }
  const strat = resolveVoiceCallStrategy(target, provider, {
    liveTerminals: opts.liveTerminals,
    bridgeAddress: prev.bridgeAddress || opts.bridgeAddress,
    remoteMicServe: opts.remoteMicServe ?? prev.remoteMicServe,
  });
  if (strat.kind === 'none') {
    return { op: 'noop', stopOwnerAddress: '', stopMicServe: false, nextState: prev };
  }
  const keepLiveCall = Boolean(prev.active && strat.voiceOwnerAddress && prev.voiceOwnerAddress === strat.voiceOwnerAddress);
  const stopOwnerAddress = prev.active && !keepLiveCall ? prev.voiceOwnerAddress : '';
  const directive = strat.needsBridge
    ? buildVoiceBridgeDirective(target, { doriInfo: opts.doriInfo, recentTurns: opts.recentTurns, isSwitch: keepLiveCall })
    : '';
  const nextState = {
    ...prev,
    active: true,
    mode: strat.kind,
    targetAddress: target.address,
    targetName: String(target.name || target.spaceName || target.address),
    targetMachine: target.machine || (isRemoteAddress(target.address) ? target.address.split('/')[0] : null),
    voiceOwnerAddress: strat.voiceOwnerAddress,
    bridgeAddress: strat.needsBridge ? (strat.voiceOwnerAddress || prev.bridgeAddress) : prev.bridgeAddress,
    remoteMicServe: Boolean(opts.remoteMicServe ?? prev.remoteMicServe),
    startedAt: keepLiveCall && prev.startedAt ? prev.startedAt : (opts.now || Date.now()),
    lastError: '',
  };
  return {
    op: keepLiveCall ? 'retarget-bridge' : (prev.active ? 'handoff' : 'start'),
    strategy: strat,
    stopOwnerAddress,
    startOwnerAddress: keepLiveCall ? '' : strat.voiceOwnerAddress,
    spawnBridge: strat.spawnBridge,
    ensureMicServe: strat.needsMicServe,
    stopMicServe: Boolean(prev.micServePid > 0 && !strat.needsMicServe),
    bridgeDirective: directive,
    nextState,
  };
};

export const formatCallDuration = (startedAt, now = Date.now()) => {
  const sec = Math.max(0, Math.floor((Number(now) - Number(startedAt || 0)) / 1000));
  const mm = String(Math.floor(sec / 60)).padStart(2, '0');
  const ss = String(sec % 60).padStart(2, '0');
  return `${mm}:${ss}`;
};

export const callModeLabel = (mode) => {
  if (mode === 'agy-live') return 'AGY Live (F6)';
  if (mode === 'remote-live') return '원격 Live (mic-serve)';
  if (mode === 'bridge-live') return '제미나이 브리지';
  return '통화';
};
