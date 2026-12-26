import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SIDEBAR_PANEL_KEY } from '../mods/chat-layout/lib/channels.js';
import {
  DRAWER_HYSTERESIS_PX,
  MIN_MAIN_PANEL_WIDTH,
  MIN_RIGHT_PANEL_WIDTH,
  RIGHT_DRAWER_KEY,
  SIDEBAR_WIDTH_KEY,
  WINDOW_WIDTH_KEY,
  clearRightDrawerIfMatches,
  closeRightPanel,
  computeMinDockedWindowWidth,
  computeSlideInDrawerWidth,
  isRightPanelOpen,
  openRightPanel,
  reconcileRightPanelForResize,
  shouldUseSlideInRightDrawer,
  syncRawWindowWidth,
  toggleRightPanel,
} from '../mods/chat-layout/lib/right-drawer.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const makeMockEnv = ({ windowWidth = 900, sidebarHidden = false, sidebarPx = 264, artifactHidden = true } = {}) => {
  const store = new Map([[WINDOW_WIDTH_KEY, windowWidth]]);
  const tree = {
    id: 'root',
    children: [
      { id: 'sidebar', hidden: sidebarHidden, size: { px: sidebarPx } },
      { id: 'feed', hidden: false, min: 420 },
      { id: 'artifact-pane', hidden: artifactHidden, size: { px: 400 } },
    ],
  };
  const opened = [];
  const closed = [];
  const runs = [];
  let seq = 0;
  return {
    store,
    tree,
    opened,
    closed,
    runs,
    deps: {
      shared: (k) => store.get(k),
      setShared: (k, v) => { if (v === null || v === undefined) store.delete(k); else store.set(k, v); },
      layout: () => tree,
      run: (cmd, args) => {
        runs.push([cmd, args]);
        if (cmd === 'layout.show' && args?.id === 'artifact-pane') tree.children[2].hidden = false;
        if (cmd === 'layout.hide' && args?.id === 'artifact-pane') tree.children[2].hidden = true;
      },
      openOverlay: (spec) => { const id = `ov-${++seq}`; opened.push({ id, spec }); return id; },
      closeOverlay: (id) => { closed.push(id); },
    },
  };
};

test('computeMinDockedWindowWidth preserves minimum main panel + right panel + sidebar widths', () => {
  assert.equal(computeMinDockedWindowWidth({ sidebarHidden: false, sidebarWidth: 264 }), 264 + MIN_MAIN_PANEL_WIDTH + MIN_RIGHT_PANEL_WIDTH);
  assert.equal(computeMinDockedWindowWidth({ sidebarHidden: false, sidebarWidth: 56 }), 56 + MIN_MAIN_PANEL_WIDTH + MIN_RIGHT_PANEL_WIDTH);
  assert.equal(computeMinDockedWindowWidth({ sidebarHidden: true, sidebarWidth: 264 }), MIN_MAIN_PANEL_WIDTH + MIN_RIGHT_PANEL_WIDTH);

  assert.equal(shouldUseSlideInRightDrawer({ windowWidth: 1000, sidebarHidden: false, sidebarWidth: 264 }), true);
  assert.equal(shouldUseSlideInRightDrawer({ windowWidth: 1280, sidebarHidden: false, sidebarWidth: 264 }), false);
  // Hysteresis avoids flicker at boundary when overlay is already open
  const threshold = computeMinDockedWindowWidth({ sidebarHidden: false, sidebarWidth: 264 });
  assert.equal(shouldUseSlideInRightDrawer({ windowWidth: threshold + 10, sidebarHidden: false, sidebarWidth: 264, currentlyOverlay: true }), true);
  assert.equal(shouldUseSlideInRightDrawer({ windowWidth: threshold + DRAWER_HYSTERESIS_PX + 1, sidebarHidden: false, sidebarWidth: 264, currentlyOverlay: true }), false);

  assert.equal(computeSlideInDrawerWidth(900), 440);
  assert.equal(computeSlideInDrawerWidth(460), 388);
  assert.equal(computeSlideInDrawerWidth(340), 300);
});

test('openRightPanel uses slide-in drawer overlay on narrow windows and docks on wide windows', () => {
  const narrow = makeMockEnv({ windowWidth: 960, sidebarHidden: false, sidebarPx: 264, artifactHidden: true });
  const mode1 = openRightPanel('git', narrow.deps);
  assert.equal(mode1, 'drawer');
  assert.equal(narrow.store.get(SIDEBAR_PANEL_KEY), 'git');
  assert.equal(narrow.opened.length, 1);
  assert.equal(narrow.opened[0].spec.props.role, 'right-drawer');
  assert.equal(narrow.tree.children[2].hidden, true);
  assert.equal(isRightPanelOpen(narrow.deps), true);

  // Opening another tab reuses the active slide-in drawer instead of stacking overlays
  openRightPanel('dag', narrow.deps);
  assert.equal(narrow.store.get(SIDEBAR_PANEL_KEY), 'dag');
  assert.equal(narrow.opened.length, 1);

  // Toggle closes the open slide-in drawer cleanly
  assert.equal(toggleRightPanel('overview', narrow.deps), 'closed');
  assert.deepEqual(narrow.closed, ['ov-1']);
  assert.equal(isRightPanelOpen(narrow.deps), false);

  // Wide window docks artifact-pane directly
  const wide = makeMockEnv({ windowWidth: 1440, sidebarHidden: false, sidebarPx: 264, artifactHidden: true });
  assert.equal(openRightPanel('overview', wide.deps), 'docked');
  assert.equal(wide.opened.length, 0);
  assert.equal(wide.tree.children[2].hidden, false);
});

test('reconcileRightPanelForResize transitions docked panel to slide-in drawer and back seamlessly', () => {
  const env = makeMockEnv({ windowWidth: 1440, sidebarHidden: false, sidebarPx: 264, artifactHidden: false });
  // Window shrinks below threshold -> docked panel moves to slide-in overlay without squeezing main feed
  assert.equal(reconcileRightPanelForResize({ windowWidth: 920 }, env.deps), 'moved-to-drawer');
  assert.equal(env.tree.children[2].hidden, true);
  assert.equal(env.opened.length, 1);
  assert.equal(env.store.get(RIGHT_DRAWER_KEY)?.id, 'ov-1');

  // Window widens past threshold + hysteresis -> drawer closes and docks back
  assert.equal(reconcileRightPanelForResize({ windowWidth: 1320 }, env.deps), 'moved-to-docked');
  assert.deepEqual(env.closed, ['ov-1']);
  assert.equal(env.tree.children[2].hidden, false);
  assert.equal(env.store.get(RIGHT_DRAWER_KEY), undefined);

  // Closing via Esc / external close clears RIGHT_DRAWER_KEY cleanly
  openRightPanel('overview', { ...env.deps, windowWidth: 900 });
  const ovId = env.store.get(RIGHT_DRAWER_KEY)?.id;
  assert.equal(clearRightDrawerIfMatches(ovId, env.deps), true);
  assert.equal(env.store.get(RIGHT_DRAWER_KEY), undefined);
  closeRightPanel(env.deps);
});

test('zoomed wide windows stay docked using raw logical width and compact sidebar lowers threshold', () => {
  const view = {};
  const sharedMap = new Map();
  const setShared = (k, v) => sharedMap.set(k, v);
  // Real desktop window: 1253px GPUI logical width at zoom=1.4 -> raw width stays 1253 (NOT 1253/1.4=895)
  assert.equal(syncRawWindowWidth(view, 1253, setShared), 1253);
  assert.equal(sharedMap.get(WINDOW_WIDTH_KEY), 1253);
  assert.equal(shouldUseSlideInRightDrawer({ windowWidth: 1253, sidebarHidden: false, sidebarWidth: 264 }), false);
  // Half-screen narrow window (692px or 960px) uses slide-in drawer
  assert.equal(shouldUseSlideInRightDrawer({ windowWidth: 692, sidebarHidden: false, sidebarWidth: 264 }), true);
  assert.equal(shouldUseSlideInRightDrawer({ windowWidth: 960, sidebarHidden: false, sidebarWidth: 264 }), true);
  // Collapsing left sidebar to 64px icon rail drops threshold to 64 + 480 + 340 = 884px -> 960px docks!
  const compactEnv = makeMockEnv({ windowWidth: 960, sidebarHidden: false, sidebarPx: 264, artifactHidden: true });
  compactEnv.store.set(SIDEBAR_WIDTH_KEY, 64);
  assert.equal(openRightPanel('overview', compactEnv.deps), 'docked');
  // Unmeasured window width (0) never forces slide-in
  const unmeasured = makeMockEnv({ windowWidth: 0, sidebarHidden: false, sidebarPx: 264, artifactHidden: true });
  assert.equal(openRightPanel('overview', unmeasured.deps), 'docked');
  // Static guard: topbar.js must store unzoomed raw width (via syncRawWindowWidth), never zoomed view.topWidth
  const topbarSrc = fs.readFileSync(path.join(ROOT, 'mods', 'chat-layout', 'ui', 'topbar.js'), 'utf8');
  assert.equal(topbarSrc.includes('setShared(WINDOW_WIDTH_KEY, view.topWidth)'), false);
  assert.equal(topbarSrc.includes('syncRawWindowWidth'), true);
});

test('GPUI UI modules never pass invalid CSS "transparent" color strings to .bg()', () => {
  const uiDir = path.join(ROOT, 'mods', 'chat-layout', 'ui');
  for (const name of fs.readdirSync(uiDir)) {
    if (!name.endsWith('.js')) continue;
    const src = fs.readFileSync(path.join(uiDir, name), 'utf8');
    assert.equal(/\.bg\([^)]*['"]transparent['"]/.test(src), false, `${name} must not pass 'transparent' to GPUI .bg()`);
  }
});
