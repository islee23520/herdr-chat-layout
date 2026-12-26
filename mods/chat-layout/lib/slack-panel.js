import { closeRightPanel, findLayoutBlock } from './right-drawer.js';

export const SLACK_PANE_ID = 'slack-pane';
export const SLACK_BG_ID = 'slack-bg';
export const SLACK_STATE_KEY = 'slack.state';
export const SLACK_UNREAD_KEY = 'slack.unread';
export const SLACK_PREF_KEY = 'chat-layout.slack-coview';

export const hasSlackPane = (tree) => Boolean(findLayoutBlock(tree, SLACK_PANE_ID));

export const isSlackPaneOpen = (tree) => {
  const block = findLayoutBlock(tree, SLACK_PANE_ID);
  return Boolean(block && !block.hidden);
};

export const readSlackSummary = ({ shared, layout } = {}) => {
  const tree = layout?.();
  const installed = hasSlackPane(tree);
  const open = isSlackPaneOpen(tree);
  const st = shared?.(SLACK_STATE_KEY) || null;
  const rawUnread = Number(shared?.(SLACK_UNREAD_KEY));
  const unread = Number.isFinite(rawUnread) && rawUnread > 0 ? Math.floor(rawUnread) : 0;
  const status = String(st?.status || (st?.needs ? 'setup' : '')).trim();
  const team = String(st?.team || '').trim();
  const error = String(st?.error || '').trim();
  const live = status === 'live';
  const reconnecting = status === 'reconnecting';
  const needsSetup = Boolean(st?.needs) || status === 'setup' || status === 'auth';
  return { installed, open, status, unread, team, error, live, reconnecting, needsSetup };
};

export const readSlackPref = (sharedFn) => {
  const raw = sharedFn?.(SLACK_PREF_KEY);
  return {
    autoOpenWithDori: raw?.autoOpenWithDori !== false,
    pinnedOutsideDori: Boolean(raw?.pinnedOutsideDori),
  };
};

export const openSlackPane = (deps = {}, { manual = true, isDori = false } = {}) => {
  const { shared, setShared, run, closeOverlay, layout } = deps;
  const tree = layout?.();
  if (!hasSlackPane(tree)) return false;
  closeRightPanel({ shared, setShared, run, closeOverlay, layout });
  if (!isSlackPaneOpen(tree)) run?.('layout.show', { id: SLACK_PANE_ID });
  if (manual && setShared) {
    const prev = readSlackPref(shared);
    setShared(SLACK_PREF_KEY, {
      autoOpenWithDori: isDori ? true : prev.autoOpenWithDori,
      pinnedOutsideDori: !isDori,
    });
  }
  return true;
};

export const closeSlackPane = (deps = {}, { manual = false, isDori = false } = {}) => {
  const { shared, setShared, run, layout } = deps;
  if (isSlackPaneOpen(layout?.())) run?.('layout.hide', { id: SLACK_PANE_ID });
  if (manual && setShared) {
    const prev = readSlackPref(shared);
    setShared(SLACK_PREF_KEY, {
      autoOpenWithDori: isDori ? false : prev.autoOpenWithDori,
      pinnedOutsideDori: isDori ? prev.pinnedOutsideDori : false,
    });
  }
  return true;
};

export const toggleSlackPane = (deps = {}, { isDori = false } = {}) => {
  if (!hasSlackPane(deps.layout?.())) return 'unavailable';
  if (isSlackPaneOpen(deps.layout?.())) {
    closeSlackPane(deps, { manual: true, isDori });
    return 'closed';
  }
  openSlackPane(deps, { manual: true, isDori });
  return 'opened';
};

export const syncSlackCoViewForTarget = (target, deps = {}) => {
  const { shared, setShared, run, closeOverlay, layout } = deps;
  const tree = layout?.();
  if (!hasSlackPane(tree)) return 'unavailable';
  const pref = readSlackPref(shared);
  if (target?.isDori) {
    if (!pref.autoOpenWithDori || !readSlackSummary({ shared, layout }).live) return 'kept-dori-pref';
    openSlackPane({ shared, setShared, run, closeOverlay, layout }, { manual: false, isDori: true });
    return 'opened-dori';
  }
  if (isSlackPaneOpen(tree) && !pref.pinnedOutsideDori) {
    run?.('layout.hide', { id: SLACK_PANE_ID });
    return 'auto-hidden';
  }
  return 'unchanged';
};
