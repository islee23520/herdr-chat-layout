import { SIDEBAR_PANEL_KEY } from './channels.js';

export const WINDOW_WIDTH_KEY = 'chat-layout.window-width';
export const SIDEBAR_WIDTH_KEY = 'chat-layout.sidebar-raw-width';
export const RIGHT_DRAWER_KEY = 'chat-layout.right-drawer-overlay';

export const MIN_MAIN_PANEL_WIDTH = 480;
export const MIN_RIGHT_PANEL_WIDTH = 340;
export const DRAWER_HYSTERESIS_PX = 32;

export const syncRawWindowWidth = (view, rawWidth, setSharedFn) => {
  const w = Math.round(Number(rawWidth) || 0);
  if (!view || !Number.isFinite(w) || w <= 0) return 0;
  if (Math.abs((view.rawWindowWidth || 0) - w) < 4) return 0;
  view.rawWindowWidth = w;
  setSharedFn?.(WINDOW_WIDTH_KEY, w);
  return w;
};

export const findLayoutBlock = (node, id) => {
  if (!node || typeof node !== 'object') return null;
  if (node.id === id) return node;
  if (Array.isArray(node.children)) {
    for (const ch of node.children) {
      const hit = findLayoutBlock(ch, id);
      if (hit) return hit;
    }
  }
  return null;
};

export const readSidebarGeometry = (tree, sharedFn = null) => {
  const sb = findLayoutBlock(tree, 'sidebar');
  const hidden = Boolean(sb?.hidden);
  const measured = Number(sharedFn?.(SIDEBAR_WIDTH_KEY));
  const px = Number.isFinite(measured) && measured > 0 ? measured : Number(sb?.size?.px);
  const width = hidden ? 0 : (Number.isFinite(px) && px > 0 ? Math.max(56, Math.min(360, px)) : 264);
  return { sidebarHidden: hidden, sidebarWidth: width };
};

export const computeMinDockedWindowWidth = ({ sidebarHidden = false, sidebarWidth = 264 } = {}) => {
  const sbW = sidebarHidden ? 0 : Math.max(56, Math.min(360, Number(sidebarWidth) || 264));
  return sbW + MIN_MAIN_PANEL_WIDTH + MIN_RIGHT_PANEL_WIDTH;
};

export const shouldUseSlideInRightDrawer = ({
  windowWidth,
  sidebarHidden = false,
  sidebarWidth = 264,
  currentlyOverlay = false,
} = {}) => {
  const w = Number(windowWidth);
  if (!Number.isFinite(w) || w <= 0) return false;
  const threshold = computeMinDockedWindowWidth({ sidebarHidden, sidebarWidth });
  return currentlyOverlay ? w < (threshold + DRAWER_HYSTERESIS_PX) : w < threshold;
};

export const computeSlideInDrawerWidth = (windowWidth) => {
  const w = Number(windowWidth);
  if (!Number.isFinite(w) || w <= 0) return 380;
  return Math.round(Math.max(300, Math.min(440, w - 72)));
};

export const isDockedArtifactHidden = (tree) => Boolean(findLayoutBlock(tree, 'artifact-pane')?.hidden);

export const getActiveDrawerOverlayId = (sharedFn) => {
  const cur = sharedFn?.(RIGHT_DRAWER_KEY);
  return typeof cur?.id === 'string' && cur.id ? cur.id : '';
};

export const isRightPanelOpen = ({ shared, layout } = {}) =>
  !isDockedArtifactHidden(layout?.()) || Boolean(getActiveDrawerOverlayId(shared));

export const clearRightDrawerIfMatches = (overlayId, { shared, setShared } = {}) => {
  if (!overlayId) return false;
  if (getActiveDrawerOverlayId(shared) !== overlayId) return false;
  setShared?.(RIGHT_DRAWER_KEY, null);
  return true;
};

export const closeRightPanel = ({ shared, setShared, run, closeOverlay, layout } = {}) => {
  const ovId = getActiveDrawerOverlayId(shared);
  if (ovId) {
    setShared?.(RIGHT_DRAWER_KEY, null);
    closeOverlay?.(ovId);
  }
  if (!isDockedArtifactHidden(layout?.())) {
    run?.('layout.hide', { id: 'artifact-pane' });
  }
};

export const openRightPanel = (tab, { shared, setShared, run, openOverlay, closeOverlay, layout, windowWidth } = {}) => {
  if (tab) setShared?.(SIDEBAR_PANEL_KEY, tab);
  const tree = layout?.();
  if (findLayoutBlock(tree, 'slack-pane') && !findLayoutBlock(tree, 'slack-pane')?.hidden) run?.('layout.hide', { id: 'slack-pane' });
  const { sidebarHidden, sidebarWidth } = readSidebarGeometry(tree, shared);
  const ovId = getActiveDrawerOverlayId(shared);
  const winW = Number(windowWidth || shared?.(WINDOW_WIDTH_KEY) || 0);
  const slideIn = shouldUseSlideInRightDrawer({
    windowWidth: winW,
    sidebarHidden,
    sidebarWidth,
    currentlyOverlay: Boolean(ovId),
  });

  if (slideIn) {
    if (!isDockedArtifactHidden(tree)) run?.('layout.hide', { id: 'artifact-pane' });
    if (!ovId && typeof openOverlay === 'function') {
      const nextId = openOverlay({
        mod: 'chat-layout',
        kind: 'dialog',
        frame: 'none',
        width: 1,
        height: 1,
        props: { role: 'right-drawer' },
      });
      if (nextId) setShared?.(RIGHT_DRAWER_KEY, { id: nextId, openedAt: Date.now() });
    }
    return 'drawer';
  }

  if (ovId) {
    setShared?.(RIGHT_DRAWER_KEY, null);
    closeOverlay?.(ovId);
  }
  run?.('layout.show', { id: 'artifact-pane' });
  return 'docked';
};

export const toggleRightPanel = (defaultTab, deps = {}) => {
  if (isRightPanelOpen(deps)) {
    closeRightPanel(deps);
    return 'closed';
  }
  return openRightPanel(defaultTab, deps);
};

export const reconcileRightPanelForResize = ({ windowWidth, sidebarHidden, sidebarWidth } = {}, deps = {}) => {
  const { shared, setShared, run, openOverlay, closeOverlay, layout } = deps;
  const tree = layout?.();
  const geom = (sidebarHidden === undefined || sidebarWidth === undefined) ? readSidebarGeometry(tree, shared) : { sidebarHidden, sidebarWidth };
  const dockedOpen = !isDockedArtifactHidden(tree);
  const ovId = getActiveDrawerOverlayId(shared);
  const slideIn = shouldUseSlideInRightDrawer({
    windowWidth,
    sidebarHidden: geom.sidebarHidden,
    sidebarWidth: geom.sidebarWidth,
    currentlyOverlay: Boolean(ovId),
  });

  if (slideIn && dockedOpen) {
    run?.('layout.hide', { id: 'artifact-pane' });
    if (!ovId && typeof openOverlay === 'function') {
      const nextId = openOverlay({
        mod: 'chat-layout',
        kind: 'dialog',
        frame: 'none',
        width: 1,
        height: 1,
        props: { role: 'right-drawer' },
      });
      if (nextId) setShared?.(RIGHT_DRAWER_KEY, { id: nextId, openedAt: Date.now() });
    }
    return 'moved-to-drawer';
  }

  if (!slideIn && ovId) {
    setShared?.(RIGHT_DRAWER_KEY, null);
    closeOverlay?.(ovId);
    run?.('layout.show', { id: 'artifact-pane' });
    return 'moved-to-docked';
  }

  return 'unchanged';
};
