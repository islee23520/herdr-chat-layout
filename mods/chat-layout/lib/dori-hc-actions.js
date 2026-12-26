import { checking, closeOverlay, hc, layout, notify, openOverlay, run, setShared, shared } from 'herdr';
import { sendWithForceRetry } from './answer-dispatch.js';
import { SIDEBAR_PANEL_KEY, TARGET_KEY } from './channels.js';
import { cleanHcScreenTail } from './dori-hc-sessions.js';
import { emitFeedPulse } from './feed-sync.js';
import { openRightPanel } from './right-drawer.js';
import { nowHHMM } from './format.js';

const SCREEN_TTL_MS = 3000;

export const DORI_HC_QUICK_KEYS = [
  ['Enter', ['enter']],
  ['y', ['y', 'enter']],
  ['n', ['n', 'enter']],
  ['Esc', ['esc']],
  ['Shift+Tab', ['shift+tab']],
  ['Ctrl+C', ['ctrl+c']],
];

export const ensureDoriHcScreenLoaded = (view, addr, cx, force = false) => {
  if (!cx || checking() || !addr) return null;
  if (!view.doriHcScreens) view.doriHcScreens = new Map();
  const cur = view.doriHcScreens.get(addr);
  if (cur?.loading) return cur;
  if (!force && cur?.loaded && (Date.now() - (cur.fetchedAt || 0)) < SCREEN_TTL_MS) return cur;
  const entry = {
    loading: true,
    loaded: Boolean(cur?.loaded),
    lines: cur?.lines || [],
    raw: cur?.raw || '',
    updatedAt: cur?.updatedAt || '',
    fetchedAt: cur?.fetchedAt || 0,
    error: null,
  };
  view.doriHcScreens.set(addr, entry);
  cx.spawn(async (nextCx) => {
    try {
      const res = await hc(['read', '--lines', '90', addr]).catch((err) => ({ code: 1, stderr: String(err?.message || err) }));
      const raw = res?.stdout || '';
      const lines = res?.code === 0 ? cleanHcScreenTail(raw, { maxLines: 32, maxCols: 150 }) : (cur?.lines || []);
      view.doriHcScreens.set(addr, {
        loading: false,
        loaded: true,
        lines,
        raw,
        updatedAt: nowHHMM(),
        fetchedAt: Date.now(),
        error: res?.code === 0 ? null : String(res?.stderr || '화면을 읽지 못했습니다.').trim(),
      });
    } finally {
      nextCx.notify();
    }
  });
  return entry;
};

export const openHcSessionInChat = (address) => {
  if (!address) return;
  setShared(TARGET_KEY, address);
  run('layout.hide', { id: 'thread' });
  run('layout.show', { id: 'feed' });
  emitFeedPulse(address, { focus: true });
};

export const openDoriHcSidebarDetail = (view, session, cx) => {
  if (!session) return;
  view.doriHcSelectedAddr = session.address || session.id;
  openRightPanel('hc', { shared, setShared, run, openOverlay, closeOverlay, layout });
  if (session.live && session.address) ensureDoriHcScreenLoaded(view, session.address, cx, false);
  cx?.notify?.();
};

export const sendDirectHcMessage = (view, session, text, cx, { onDone = null } = {}) => {
  const payload = String(text || '').trim();
  const addr = String(session?.address || '');
  if (!addr || !payload || view.doriHcSending) return false;
  view.doriHcSending = true;
  view.doriHcLastError = '';
  cx?.notify?.();
  cx.spawn(async (nextCx) => {
    try {
      const res = await sendWithForceRetry(hc, addr, payload, { force: true, status: session?.effectiveStatus || '' });
      if (res?.code === 0) {
        view.doriHcLastSent = { addr, text: payload, at: nowHHMM() };
        onDone?.(true, nextCx);
        nextCx.timer?.after?.(350, (rCx) => ensureDoriHcScreenLoaded(view, addr, rCx, true));
        nextCx.timer?.after?.(1500, (rCx) => ensureDoriHcScreenLoaded(view, addr, rCx, true));
      } else {
        const err = String(res?.stderr || res?.stdout || `hc send exited with ${res?.code}`).trim();
        view.doriHcLastError = err;
        notify({ title: 'HC 직접 전송 실패', body: err, level: 'error' });
        onDone?.(false, nextCx);
      }
    } finally {
      view.doriHcSending = false;
      nextCx.notify();
    }
  });
  return true;
};

export const sendDirectHcKeys = (view, addr, keys, cx) => {
  if (!addr || !Array.isArray(keys) || !keys.length) return false;
  cx.spawn(async (nextCx) => {
    const res = await hc(['keys', addr, ...keys]).catch((err) => ({ code: 1, stderr: String(err?.message || err) }));
    if (res?.code !== 0) {
      notify({ title: 'HC 키 전송 실패', body: String(res?.stderr || res?.stdout || '').trim(), level: 'error' });
      return;
    }
    nextCx.timer?.after?.(200, (rCx) => ensureDoriHcScreenLoaded(view, addr, rCx, true));
    nextCx.timer?.after?.(1000, (rCx) => ensureDoriHcScreenLoaded(view, addr, rCx, true));
  });
  return true;
};
