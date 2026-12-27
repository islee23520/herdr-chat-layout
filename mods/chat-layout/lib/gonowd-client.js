import { applyGonowdThemeTokens } from './theme-tokens.js';

export const DEFAULT_GONOWD_URL = 'http://127.0.0.1:8790';
export const GONOWD_THEME_KEY = 'chat-layout.gonowd-theme';
export const GONOWD_STATUS_KEY = 'chat-layout.gonowd-status';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const BACKOFF_STEPS_MS = [5000, 10000, 30000, 60000];
const NOOP_WS = (reason) => ({ connected: false, fallback: true, reason, isConnected: () => false, done: Promise.resolve(), close: async () => {} });

const readEnv = (env) => (env && typeof env === 'object' ? env : (globalThis?.process?.env || {}));

export const isGonowdEnabled = (env) => {
  const raw = readEnv(env).GONOWD_ENABLED;
  if (raw == null || raw === '') return true;
  return !['0', 'false', 'off', 'no'].includes(String(raw).trim().toLowerCase());
};

export const resolveGonowdUrl = (baseUrl, env) => {
  const raw = String(baseUrl || readEnv(env).GONOWD_URL || DEFAULT_GONOWD_URL).trim();
  const m = /^(https?):\/\/(\[::1\]|[^/:?#]+)(?::(\d+))?(?:\/.*)?$/i.exec(raw);
  if (!m || !LOOPBACK_HOSTS.has(m[2].toLowerCase())) return null;
  return `${m[1].toLowerCase()}://${m[2].toLowerCase()}${m[3] ? `:${m[3]}` : ''}`;
};

export const toEventsWsUrl = (baseUrl, lastEventId = '') => {
  const clean = resolveGonowdUrl(baseUrl);
  if (!clean) return null;
  const wsBase = clean.replace(/^http/i, (s) => (s.toLowerCase() === 'https' ? 'wss' : 'ws'));
  return `${wsBase}/api/events/ws${lastEventId ? `?lastEventId=${encodeURIComponent(String(lastEventId))}` : ''}`;
};

const loadDefaultWsConnect = async () => {
  try {
    const mod = await import('websocket');
    if (typeof mod?.WebSocket?.connect === 'function') return (url, opts) => mod.WebSocket.connect(url, opts);
  } catch {}
  return null;
};

const decodeFrameText = (frame) => {
  if (typeof frame === 'string') return frame;
  if (!(frame instanceof Uint8Array)) return '';
  if (typeof TextDecoder === 'function') return new TextDecoder('utf-8').decode(frame);
  let out = '';
  for (let i = 0; i < frame.length; i += 1) out += String.fromCharCode(frame[i]);
  return out;
};

const fetchJson = async (url, fetchFn) => {
  const fn = fetchFn || (typeof globalThis.fetch === 'function' ? globalThis.fetch : null);
  if (typeof fn !== 'function') return { ok: false, status: 0, data: null, error: 'fetch_unavailable' };
  try {
    const res = await fn(url, { method: 'GET' });
    const status = Number(res?.status || 0);
    if (!res?.ok) return { ok: false, status, data: null, error: `http_${status || 'error'}` };
    const data = typeof res.json === 'function' ? await res.json() : JSON.parse(await res.text());
    return { ok: true, status, data, error: null };
  } catch (err) {
    return { ok: false, status: 0, data: null, error: String(err?.message || err || 'fetch_failed') };
  }
};

export const probeGonowdCapability = async ({ baseUrl, env, fetchFn } = {}) => {
  if (!isGonowdEnabled(env)) return { available: false, disabled: true, fallback: true, reason: 'disabled', baseUrl: null };
  const url = resolveGonowdUrl(baseUrl, env);
  if (!url) return { available: false, disabled: false, fallback: true, reason: 'non_loopback_url', baseUrl: null };
  const res = await fetchJson(`${url}/api/health`, fetchFn);
  if (!res.ok || !res.data || res.data.ok !== true) {
    return { available: false, disabled: false, fallback: true, reason: res.error || 'unhealthy', baseUrl: url };
  }
  const caps = Array.isArray(res.data.capabilities) ? res.data.capabilities.map(String) : [];
  if (caps.length > 0 && !caps.includes('events_ws_loopback') && !caps.includes('rpc_v2')) {
    return { available: false, disabled: false, fallback: true, reason: 'incompatible_capabilities', baseUrl: url };
  }
  return {
    available: true, disabled: false, fallback: false, reason: null, baseUrl: url,
    version: String(res.data.version || ''), coreId: String(res.data.coreId || ''),
    capabilities: caps, doriDetected: Boolean(res.data.doriDetected),
    hcConnected: Boolean(res.data.hcConnected), requireE2ee: Boolean(res.data.requireE2ee),
  };
};

export const fetchGonowdChat = async (address, { baseUrl, env, fetchFn } = {}) => {
  if (!isGonowdEnabled(env) || !address) return { ok: false, fallback: true, data: null, error: 'disabled_or_empty' };
  const url = resolveGonowdUrl(baseUrl, env);
  if (!url) return { ok: false, fallback: true, data: null, error: 'non_loopback_url' };
  const res = await fetchJson(`${url}/api/chat?address=${encodeURIComponent(String(address))}`, fetchFn);
  if (!res.ok || !res.data || typeof res.data !== 'object') return { ok: false, fallback: true, data: null, error: res.error || 'chat_failed' };
  return { ok: true, fallback: false, data: res.data, error: null };
};

export const fetchGonowdDori = async ({ baseUrl, env, fetchFn } = {}) => {
  if (!isGonowdEnabled(env)) return { ok: false, fallback: true, data: null, error: 'disabled' };
  const url = resolveGonowdUrl(baseUrl, env);
  if (!url) return { ok: false, fallback: true, data: null, error: 'non_loopback_url' };
  const res = await fetchJson(`${url}/api/dori`, fetchFn);
  if (!res.ok || !res.data || res.data.ok !== true) return { ok: false, fallback: true, data: null, error: res.error || 'dori_failed' };
  return { ok: true, fallback: false, data: res.data, error: null };
};

export const fetchGonowdTheme = async ({ baseUrl, env, fetchFn, apply = true } = {}) => {
  if (!isGonowdEnabled(env)) return { ok: false, fallback: true, tokens: null, error: 'disabled' };
  const url = resolveGonowdUrl(baseUrl, env);
  if (!url) return { ok: false, fallback: true, tokens: null, error: 'non_loopback_url' };
  const res = await fetchJson(`${url}/api/theme`, fetchFn);
  if (!res.ok || !res.data || typeof res.data !== 'object') return { ok: false, fallback: true, tokens: null, error: res.error || 'theme_failed' };
  const applied = apply ? applyGonowdThemeTokens(res.data) : { applied: false, tokens: res.data };
  return { ok: true, fallback: false, applied: applied.applied, tokens: applied.tokens || res.data, error: null };
};

export const connectGonowdEventsWs = async ({
  baseUrl, env, wsConnectFn, lastEventId = '', onEvent, onThemeChanged, onDisconnect, onResync, applyTheme = true,
} = {}) => {
  if (!isGonowdEnabled(env)) return NOOP_WS('disabled');
  const wsUrl = toEventsWsUrl(resolveGonowdUrl(baseUrl, env), lastEventId);
  if (!wsUrl) return NOOP_WS('non_loopback_url');
  const connect = typeof wsConnectFn === 'function' ? wsConnectFn : await loadDefaultWsConnect();
  if (typeof connect !== 'function') return NOOP_WS('ws_unavailable');
  let sock;
  try {
    sock = await connect(wsUrl, {});
  } catch (err) {
    const reason = String(err?.message || err || 'ws_connect_failed');
    try { onDisconnect?.({ reason, fallback: true }); } catch {}
    return NOOP_WS(reason);
  }
  let active = true;
  let closedByClient = false;
  const close = async () => { closedByClient = true; active = false; try { await sock?.close?.(); } catch {} };
  const done = (async () => {
    let reason = 'eof';
    try {
      while (active) {
        const frame = await sock.read();
        if (frame == null) { reason = 'eof'; break; }
        const raw = decodeFrameText(frame).trim();
        if (!raw) continue;
        let ev = null;
        try { ev = JSON.parse(raw); } catch { continue; }
        if (!ev || typeof ev !== 'object') continue;
        if (ev.type === 'theme.changed') {
          const res = applyTheme ? applyGonowdThemeTokens(ev) : { applied: false, tokens: ev.tokens || ev };
          try { onThemeChanged?.(ev, res); } catch {}
        } else if (ev.type === 'resync') {
          try { onResync?.(ev); } catch {}
        }
        try { onEvent?.(ev); } catch {}
      }
    } catch (err) {
      reason = String(err?.message || err || 'ws_read_error');
    } finally {
      active = false;
      try { await sock?.close?.(); } catch {}
      if (!closedByClient) { try { onDisconnect?.({ reason, fallback: true }); } catch {} }
    }
  })();
  return { connected: true, fallback: false, reason: null, isConnected: () => active, done, close };
};

export const createGonowdClient = ({ baseUrl, env, fetchFn, wsConnectFn, nowFn = () => Date.now() } = {}) => {
  let state = {
    available: false, disabled: !isGonowdEnabled(env), fallback: true,
    baseUrl: resolveGonowdUrl(baseUrl, env), version: '', coreId: '',
    lastEventId: '', failures: 0, nextRetryAt: 0, reason: null,
  };
  let wsHandle = null;
  const markFallback = (reason) => {
    const step = BACKOFF_STEPS_MS[Math.min(state.failures, BACKOFF_STEPS_MS.length - 1)];
    state = { ...state, available: false, fallback: true, failures: state.failures + 1, nextRetryAt: nowFn() + step, reason };
  };
  const probe = async (force = false) => {
    if (!isGonowdEnabled(env)) { state = { ...state, available: false, disabled: true, fallback: true, reason: 'disabled' }; return state; }
    if (!force && state.fallback && nowFn() < state.nextRetryAt) return state;
    const res = await probeGonowdCapability({ baseUrl: state.baseUrl || baseUrl, env, fetchFn });
    if (res.available) state = { ...state, ...res, failures: 0, nextRetryAt: 0 };
    else markFallback(res.reason || 'unavailable');
    return state;
  };
  const connectEvents = async (handlers = {}) => {
    await wsHandle?.close?.();
    if (!state.available) return NOOP_WS(state.reason || 'unavailable');
    wsHandle = await connectGonowdEventsWs({
      baseUrl: state.baseUrl, env, wsConnectFn, lastEventId: state.lastEventId,
      applyTheme: handlers.applyTheme !== false,
      onEvent: (ev) => { if (ev?.id) state = { ...state, lastEventId: String(ev.id) }; handlers.onEvent?.(ev); },
      onThemeChanged: handlers.onThemeChanged,
      onResync: handlers.onResync,
      onDisconnect: (info) => { markFallback(info?.reason || 'ws_disconnected'); handlers.onDisconnect?.(info); },
    });
    if (!wsHandle.connected) markFallback(wsHandle.reason || 'ws_connect_failed');
    return wsHandle;
  };
  const guarded = async (fn, fallbackRes) => {
    if (!state.available || state.fallback) return { ...fallbackRes, fallback: true, error: state.reason || 'fallback' };
    const res = await fn();
    if (!res.ok) markFallback(res.error || 'request_failed');
    return res;
  };
  return {
    probe,
    connectEvents,
    fetchChat: (address) => guarded(() => fetchGonowdChat(address, { baseUrl: state.baseUrl, env, fetchFn }), { ok: false, data: null }),
    fetchDori: () => guarded(() => fetchGonowdDori({ baseUrl: state.baseUrl, env, fetchFn }), { ok: false, data: null }),
    fetchTheme: (apply = true) => guarded(() => fetchGonowdTheme({ baseUrl: state.baseUrl, env, fetchFn, apply }), { ok: false, tokens: null }),
    close: async () => { await wsHandle?.close?.(); wsHandle = null; },
    isAvailable: () => state.available && !state.fallback,
    isFallback: () => state.fallback,
    getState: () => ({ ...state }),
  };
};
