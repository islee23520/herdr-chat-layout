import { checking, hc, notify, setShared } from 'herdr';
import { sendWithForceRetry } from './answer-dispatch.js';
import { isGuiConfigCommand } from './channels.js';
import { updateActiveDraft } from './draft-sync.js';
import { openConfigPanel } from './feed-sync.js';
import { detectProvider, probeSlashCommands } from '../providers/index.js';
import { applySlashInsert, detectSlashQuery, filterSlashCommands, resolveCursorOffset, slashCacheKey } from './slash.js';

export const runSlashRefresh = (view, cx, target, force = false) => {
  const provider = detectProvider(target);
  if (checking() || !target?.address || provider === 'generic') return;
  const nativeCwd = view?.nativeData?.get?.(target.address)?.resolvedCwd || '';
  const key = slashCacheKey(target, provider, nativeCwd);
  if (!force && view.slashCatalog.getFresh(key)) return;
  cx.spawn(async (cx) => {
    await view.slashCatalog.load(key, () => probeSlashCommands(target, provider, nativeCwd), force);
    cx.notify();
  });
};

export const runSlashInsert = (view, name, cx, targetAddr = '') => {
  const cursor = resolveCursorOffset(view.ta, view.draft);
  const det = detectSlashQuery(view.draft, view.slashManualOpen, view.slashDismissedAt, cursor);
  const { text, cursor: nextCur } = applySlashInsert(view.draft, det, name);
  view.slashManualOpen = false;
  view.slashDismissedAt = null;
  view.slashSel = 0;
  view.slashTop = 0;
  if (view.ta) {
    view.syncingDraft = true;
    try {
      view.ta.set_value(text);
      view.ta.set_selected_range?.({ start: nextCur, end: nextCur });
    } finally {
      view.syncingDraft = false;
    }
    updateActiveDraft(view, targetAddr || view.lastAddr, text, { setShared });
    view.focusComposer(cx);
  }
  cx.notify();
};

export const runSlashSend = (view, name, target, cx, trigger = '/') => {
  if (!target?.address) return;
  const pfx = trigger === '$' ? '$' : '/';
  const clean = String(name || '').replace(/^[/\$]+/, '').trim();
  if (!clean) return;
  const cmd = `${pfx}${clean}`;
  view.slashManualOpen = false;
  view.slashSel = 0;
  view.slashTop = 0;
  if (view.ta) {
    view.ta.set_value('');
    view.draft = '';
  }
  view.forceRefreshUntil = Date.now() + 8000;
  if (isGuiConfigCommand(cmd)) { openConfigPanel(cx); return; }
  cx.notify();
  cx.spawn(async (cx) => {
    const res = await sendWithForceRetry(hc, target.address, cmd, { status: target.status });
    if (res.code !== 0) {
      notify({ title: '슬래시 커맨드 실패', body: (res.stderr || res.stdout || '').trim(), level: 'error' });
      return;
    }
    cx.timer.after(400, (cx) => {
      view.refreshTranscript(cx, target.address, true);
      view.refreshNative(cx, target, true, true);
    });
  });
};

export const currentSlashList = (view, target) => {
  const provider = detectProvider(target);
  const cursor = resolveCursorOffset(view.ta, view.draft);
  const det = detectSlashQuery(view.draft, view.slashManualOpen, view.slashDismissedAt, cursor);
  if (!det.open || provider === 'generic') return [];
  const nativeCwd = view?.nativeData?.get?.(target?.address)?.resolvedCwd || '';
  return filterSlashCommands(view.slashCatalog.getAny(slashCacheKey(target, provider, nativeCwd), provider), det.query, det.trigger);
};

export const toggleSlashMenu = (view, target, cx) => {
  view.slashManualOpen = !view.slashManualOpen;
  view.slashDismissedAt = null;
  view.slashSel = 0;
  view.slashTop = 0;
  if (view.slashManualOpen) {
    view.fileManualOpen = false;
    view.mentionManualOpen = false;
    runSlashRefresh(view, cx, target, false);
    view.focusComposer(cx);
  }
  cx.notify();
};

export const moveSlashSel = (view, target, delta, cx) => {
  const n = currentSlashList(view, target).length;
  if (!n) return;
  view.slashSel = (view.slashSel + delta + n) % n;
  if (view.slashSel < view.slashTop) view.slashTop = view.slashSel;
  if (view.slashSel >= view.slashTop + 8) view.slashTop = view.slashSel - 7;
  cx.notify();
};

export const confirmSlashSel = (view, target, cx, runNow) => {
  const cmd = currentSlashList(view, target)[view.slashSel];
  if (!cmd) return;
  const cursor = resolveCursorOffset(view.ta, view.draft);
  const det = detectSlashQuery(view.draft, view.slashManualOpen, view.slashDismissedAt, cursor);
  if (runNow && det.isStandalone && det.trigger !== '$') runSlashSend(view, cmd.name, target, cx, det.trigger);
  else runSlashInsert(view, cmd.name, cx, target?.address || '');
};
