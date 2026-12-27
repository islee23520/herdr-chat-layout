import { GONOWD_STATUS_KEY, GONOWD_THEME_KEY, createGonowdClient, isGonowdEnabled } from './gonowd-client.js';
import { getGonowdThemeTokens } from './theme-tokens.js';

let singletonClient = null;
let bridgeOwner = null;

const readOptionalConfig = async ({ appHome, readTextFile }) => {
  if (typeof appHome !== 'function' || typeof readTextFile !== 'function') return {};
  try {
    const raw = await readTextFile(`${appHome().replace(/[\\/]+$/, '')}/data/chat-layout/gonowd.json`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

export const getGonowdClient = () => singletonClient;

export const isGonowdLive = () => Boolean(singletonClient?.isAvailable?.());

export const tryGonowdChatRead = async (address) => {
  if (!address || !isGonowdLive()) return { ok: false, data: null };
  const res = await singletonClient.fetchChat(address).catch(() => ({ ok: false, data: null }));
  if (!res?.ok || !res.data || typeof res.data !== 'object') return { ok: false, data: null };
  return { ok: true, data: res.data };
};

export const tryGonowdDoriRead = async () => {
  if (!isGonowdLive()) return { ok: false, data: null };
  const res = await singletonClient.fetchDori().catch(() => ({ ok: false, data: null }));
  if (!res?.ok || !res.data) return { ok: false, data: null };
  return { ok: true, data: res.data };
};

export const startGonowdBridge = (view, cx, deps = {}) => {
  if (!view || !cx || deps.checking?.() || view._gonowdStarted) return;
  view._gonowdStarted = true;
  bridgeOwner = view;

  const publishStatus = (extra = {}) => {
    const st = singletonClient?.getState?.() || { available: false, fallback: true };
    try { deps.setShared?.(GONOWD_STATUS_KEY, { ...st, ...extra, updatedAt: Date.now() }); } catch {}
  };

  const syncOnce = async (force = false) => {
    if (deps.checking?.() || bridgeOwner !== view) return;
    if (!singletonClient) {
      const cfg = await readOptionalConfig(deps);
      const env = { ...(globalThis?.process?.env || {}), ...(deps.env || {}) };
      if (cfg.enabled === false && env.GONOWD_ENABLED == null) env.GONOWD_ENABLED = '0';
      const baseUrl = cfg.url || deps.baseUrl || env.GONOWD_URL;
      if (!isGonowdEnabled(env)) {
        singletonClient = createGonowdClient({ baseUrl, env, fetchFn: deps.fetchFn, wsConnectFn: deps.wsConnectFn });
        publishStatus({ disabled: true, fallback: true, reason: 'disabled' });
        return;
      }
      singletonClient = createGonowdClient({ baseUrl, env, fetchFn: deps.fetchFn, wsConnectFn: deps.wsConnectFn });
    }
    const st = await singletonClient.probe(force);
    publishStatus();
    if (!st.available) return;
    const th = await singletonClient.fetchTheme(true);
    if (th.ok && getGonowdThemeTokens()) {
      deps.setShared?.(GONOWD_THEME_KEY, getGonowdThemeTokens());
      cx.notify();
    }
    await singletonClient.connectEvents({
      onThemeChanged: (_ev, applied) => {
        if (applied?.applied && applied.tokens) {
          deps.setShared?.(GONOWD_THEME_KEY, applied.tokens);
          cx.notify();
        }
      },
      onEvent: (ev) => {
        if (ev?.type === 'state' || ev?.type === 'resync') {
          publishStatus({ lastEventType: ev.type, lastEventTs: Date.now() });
          deps.onEvent?.(ev);
        }
      },
      onDisconnect: (info) => {
        publishStatus({ available: false, fallback: true, reason: info?.reason || 'ws_disconnected' });
      },
    });
  };

  cx.spawn(async () => { await syncOnce(true); });
  cx.timer.every(15000, () => {
    if (deps.checking?.() || deps.visible?.() === false || bridgeOwner !== view) return;
    if (singletonClient?.isAvailable?.()) return;
    cx.spawn(async () => { await syncOnce(false); });
  });
};

export const stopGonowdBridge = (view) => {
  if (!view || bridgeOwner !== view) return;
  bridgeOwner = null;
  view._gonowdStarted = false;
  singletonClient?.close?.().catch?.(() => {});
};
