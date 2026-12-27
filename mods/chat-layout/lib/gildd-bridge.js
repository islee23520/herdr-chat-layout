import { GILDD_STATUS_KEY, GILDD_THEME_KEY, createGilddClient, isGilddEnabled } from './gildd-client.js';
import { getGilddThemeTokens } from './theme-tokens.js';

let singletonClient = null;
let bridgeOwner = null;

const readOptionalConfig = async ({ appHome, readTextFile }) => {
  if (typeof appHome !== 'function' || typeof readTextFile !== 'function') return {};
  try {
    const raw = await readTextFile(`${appHome().replace(/[\\/]+$/, '')}/data/chat-layout/gildd.json`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

export const getGilddClient = () => singletonClient;

export const isGilddLive = () => Boolean(singletonClient?.isAvailable?.());

export const tryGilddChatRead = async (address) => {
  if (!address || !isGilddLive()) return { ok: false, data: null };
  const res = await singletonClient.fetchChat(address).catch(() => ({ ok: false, data: null }));
  if (!res?.ok || !res.data || typeof res.data !== 'object') return { ok: false, data: null };
  return { ok: true, data: res.data };
};

export const tryGilddDoriRead = async () => {
  if (!isGilddLive()) return { ok: false, data: null };
  const res = await singletonClient.fetchDori().catch(() => ({ ok: false, data: null }));
  if (!res?.ok || !res.data) return { ok: false, data: null };
  return { ok: true, data: res.data };
};

export const startGilddBridge = (view, cx, deps = {}) => {
  if (!view || !cx || deps.checking?.() || view._gilddStarted) return;
  view._gilddStarted = true;
  bridgeOwner = view;

  const publishStatus = (extra = {}) => {
    const st = singletonClient?.getState?.() || { available: false, fallback: true };
    try { deps.setShared?.(GILDD_STATUS_KEY, { ...st, ...extra, updatedAt: Date.now() }); } catch {}
  };

  const syncOnce = async (force = false) => {
    if (deps.checking?.() || bridgeOwner !== view) return;
    if (!singletonClient) {
      const cfg = await readOptionalConfig(deps);
      const env = { ...(globalThis?.process?.env || {}), ...(deps.env || {}) };
      if (cfg.enabled === false && env.GILDD_ENABLED == null) env.GILDD_ENABLED = '0';
      const baseUrl = cfg.url || deps.baseUrl || env.GILDD_URL;
      if (!isGilddEnabled(env)) {
        singletonClient = createGilddClient({ baseUrl, env, fetchFn: deps.fetchFn, wsConnectFn: deps.wsConnectFn });
        publishStatus({ disabled: true, fallback: true, reason: 'disabled' });
        return;
      }
      singletonClient = createGilddClient({ baseUrl, env, fetchFn: deps.fetchFn, wsConnectFn: deps.wsConnectFn });
    }
    const st = await singletonClient.probe(force);
    publishStatus();
    if (!st.available) return;
    const th = await singletonClient.fetchTheme(true);
    if (th.ok && getGilddThemeTokens()) {
      deps.setShared?.(GILDD_THEME_KEY, getGilddThemeTokens());
      cx.notify();
    }
    await singletonClient.connectEvents({
      onThemeChanged: (_ev, applied) => {
        if (applied?.applied && applied.tokens) {
          deps.setShared?.(GILDD_THEME_KEY, applied.tokens);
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

export const stopGilddBridge = (view) => {
  if (!view || bridgeOwner !== view) return;
  bridgeOwner = null;
  view._gilddStarted = false;
  singletonClient?.close?.().catch?.(() => {});
};
