import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { closeOverlay, layout, layouts, openOverlay, props, run, setShared, settings, shared, themes, window as appWindow } from 'herdr';
import { DEFAULT_SIDEBAR_TAB } from '../lib/artifact-state.js';
import { APPEARANCE_KEY, INSPECTOR_DATA_KEY, SIDEBAR_PANEL_KEY } from '../lib/channels.js';
import { computeTopBarChrome } from '../lib/overview-state.js';
import { SHORTCUTS_KEY, formatKeystroke } from '../lib/shortcuts.js';
import { renderKeysSettings } from './keys-settings.js';
import { badge, dot } from './primitives.js';
import { openLauncherOverlay } from './launcher.js';
import { renderTopQuickStrip } from './topbar-strip.js';

export const renderTopBar = (ctx) => {
  const { view, t, sidebarHidden, artifactHidden } = ctx;
  const swarmWorking = (shared(INSPECTOR_DATA_KEY)?.swarm?.counts?.working || 0) > 0;
  const stopDrag = (_e, cx) => cx.stop_propagation();
  const own = (el) => el.on_mouse_down('left', stopDrag).on_mouse_down('right', stopDrag);
  const chrome = computeTopBarChrome({
    win: appWindow(),
    trafficLights: layout()?.traffic_lights,
    zoom: settings()?.zoom,
    basePad: 12,
  });
  const winBtn = (id, glyph, cmd, isClose = false) =>
    own(h_flex().id(id).w(chrome.isWindows ? 32 : 26).h(26).flex_shrink(0).items_center().justify_center()
      .rounded(chrome.isWindows ? 5 : 99).cursor_pointer()
      .bg(chrome.isWindows ? '#00000000' : t.surface)
      .text_size(11).text_color(t.muted)
      .hover((st) => isClose
        ? st.bg(alphaDanger(t)).text_color('#ffffff')
        : st.bg(t.hover).text_color(t.foreground))
      .on_click(() => run(cmd))
      .child(glyph));
  const quickStrip = sidebarHidden ? renderTopQuickStrip({ view, t, stopDrag }) : null;
  return h_flex().size_full().min_w(0).overflow_hidden().items_center().bg(t.canvas).text_color(t.foreground)
    .pl(chrome.padLeft).pr(chrome.padRight).gap(8)
    .border_b(1).border_color(t.border)
    .child(own(h_flex().id('top-sidebar-btn').h(26).px(8).flex_shrink(0).items_center().justify_center().rounded(6).cursor_pointer()
      .bg(sidebarHidden ? t.selected : t.surface).border(1).border_color(sidebarHidden ? t.accent : t.border)
      .text_size(12).text_color(sidebarHidden ? t.accent : t.muted)
      .hover((st) => st.bg(t.hover).text_color(t.foreground))
      .on_click(() => run('layout.toggle', { id: 'sidebar' }))
      .child('◧')))
    .when(Boolean(quickStrip), (el) => el
      .child(quickStrip)
      .child(own(h_flex().id('top-palette-mini').h(26).px(8).flex_shrink(0).items_center().rounded(6).bg(t.surface).border(1).border_color(t.border).text_size(11).text_color(t.muted).cursor_pointer()
        .hover((st) => st.bg(t.hover).text_color(t.foreground))
        .on_click(() => run('app.palette'))
        .child(chrome.isMac ? '⌘P' : 'Ctrl+P'))))
    .when(!quickStrip, (el) => el
      .child(div().flex_shrink(0).text_size(14).font_semibold().child('Herdr'))
      .child(div().flex_1().min_w(4))
      .child(own(h_flex().id('top-palette-bar').flex_shrink(1).w(320).min_w(110).h(26).px(10).items_center().rounded(9).bg(t.chrome).text_size(11.5).text_color(t.muted).cursor_pointer()
        .hover((st) => st.bg(t.hover).text_color(t.foreground))
        .on_click(() => run('app.palette'))
        .child(div().min_w(0).truncate().child(`Search commands     ${chrome.paletteHint}`))))
      .child(div().flex_1().min_w(4)))
    .child(own(h_flex().id('top-theme-btn').h(26).px(9).gap(6).flex_shrink(0).items_center().rounded(6).cursor_pointer()
      .bg('#00000000').hover((st) => st.bg(t.hover))
      .on_click(() => openOverlay({ mod: 'chat-layout', props: { role: 'switcher', tab: 'theme' }, kind: 'popup', width: 320, height: 480 }))
      .child(div().size(9).rounded(99).bg(t.accent))
      .child(div().text_size(11.5).font_medium().text_color(t.foreground).child('Theme'))
      ))
    .child(own(h_flex().id('top-keys-btn').h(26).px(9).gap(5).flex_shrink(0).items_center().rounded(6).cursor_pointer()
      .bg('#00000000').hover((st) => st.bg(t.hover))
      .on_click(() => openOverlay({ mod: 'chat-layout', props: { role: 'switcher', tab: 'keys' }, kind: 'popup', width: 440, height: 540 }))
      .child(div().text_size(11.5).font_medium().text_color(t.foreground).child('Shortcuts'))))
    .child(own(h_flex().id('top-mode-btn').h(26).px(9).gap(6).flex_shrink(0).items_center().rounded(6).cursor_pointer()
      .bg('#00000000').hover((st) => st.bg(t.hover))
      .on_click(() => openOverlay({ mod: 'chat-layout', props: { role: 'switcher', tab: 'mode' }, kind: 'popup', width: 320, height: 440 }))
      .child(div().text_size(11.5).font_medium().text_color(t.foreground).child('Layout'))))
    .child(own(h_flex().id('top-right-sidebar-btn').h(26).px(8).gap(4).flex_shrink(0).items_center().justify_center().rounded(6).cursor_pointer()
      .bg(!artifactHidden ? t.selected : t.surface).border(1).border_color(!artifactHidden ? t.accent : t.border)
      .text_size(12).text_color(!artifactHidden ? t.accent : t.muted)
      .hover((st) => st.bg(t.hover).text_color(t.foreground))
      .on_click(() => {
        if (artifactHidden) setShared(SIDEBAR_PANEL_KEY, DEFAULT_SIDEBAR_TAB);
        run('layout.toggle', { id: 'artifact-pane' });
      })
      .when(swarmWorking, (e) => e.child(div().size(6).rounded(99).bg(t.working || t.accent)))
      .child('◨')))
    .when(chrome.showWindowButtons, (el) => el.child(
      h_flex().flex_shrink(0).pl(4).gap(chrome.isWindows ? 2 : 5).items_center()
        .child(winBtn('top-win-min', '─', 'window.minimize'))
        .child(winBtn('top-win-max', chrome.maximized ? '❐' : '□', 'window.maximize'))
        .child(winBtn('top-win-close', '✕', 'window.close', true))
    ));
};

const alphaDanger = (t) => t.blocked || '#e05561';

export const renderSwitcher = (ctx) => {
  const { view, t, feedHidden } = ctx;
  const overlayId = props()?.overlay;
  const s = settings() || {};
  const currentLayout = String(shared('layout') || 'chat');
  const sharedAp = shared(APPEARANCE_KEY);
  const currentMode = view.personLoaded
    ? (view.person.appearance ?? null)
    : (sharedAp === 'light' || sharedAp === 'dark' ? sharedAp : null);
  const isDarkNow = Boolean(s.dark);
  const darkSel = String(s.theme_dark || (isDarkNow ? (s.theme || '') : ''));
  const lightSel = String(s.theme_light || (!isDarkNow ? (s.theme || '') : ''));
  const allLayouts = layouts();
  const visibleThemes = themes().filter((th) => th.name === currentLayout || !allLayouts.includes(th.name));
  const darkThemes = visibleThemes.filter((th) => !th.light);
  const lightThemes = visibleThemes.filter((th) => th.light);

  const tabBtn = (id, label) => {
    const on = view.switcherTab === id;
    return h_flex().id('sw-tab-' + id).flex_1().h(30).items_center().justify_center().rounded(6).cursor_pointer()
      .bg(on ? t.selected : '#00000000')
      .border(1).border_color(on ? t.accent : '#00000000')
      .text_size(12).font_semibold().text_color(on ? t.foreground : t.muted)
      .on_click((_e, cx) => { view.switcherTab = id; cx.notify(); })
      .child(label);
  };

  const apBtn = (val, label) => {
    const on = currentMode === val;
    return h_flex().id('sw-ap-' + (val || 'system')).flex_1().h(28).items_center().justify_center().rounded(6).cursor_pointer()
      .bg(on ? t.selected : t.surface)
      .border(1).border_color(on ? t.accent : t.border)
      .text_size(11.5).font_medium().text_color(on ? t.foreground : t.muted)
      .hover((st) => st.bg(on ? t.selected : t.hover))
      .on_click((_e, cx) => view.saveAppearance(val, cx))
      .child(label);
  };

  const themeRow = (th, selected) => {
    const bgSwatch = th.colors?.background || t.background;
    const accSwatch = th.colors?.accent || t.accent;
    return h_flex().id('pick-theme-' + th.name).h(32).px(10).gap(8).items_center().rounded(7).cursor_pointer()
      .bg(selected ? t.selected : '#00000000')
      .border(1).border_color(selected ? t.accent : '#00000000')
      .hover((st) => st.bg(selected ? t.selected : t.hover))
      .on_click((_e, cx) => {
        run('app.theme', { name: th.name });
        if (currentMode && ((currentMode === 'dark' && th.light) || (currentMode === 'light' && !th.light))) {
          view.saveAppearance(th.light ? 'light' : 'dark', cx);
        }
      })
      .child(h_flex().gap(2).items_center()
        .child(div().size(11).rounded(3).bg(bgSwatch).border(1).border_color(t.border))
        .child(div().size(11).rounded(3).bg(accSwatch)))
      .child(div().flex_1().truncate().text_size(12).font_medium().text_color(selected ? t.foreground : t.muted).child(th.name))
      .when(selected, (e) => e.child(badge('selected', t, true)));
  };

  const actionRow = (id, label, kbd, onClick) =>
    h_flex().id(id).h(34).px(10).gap(8).items_center().rounded(7).cursor_pointer()
      .bg('#00000000').hover((st) => st.bg(t.hover))
      .on_click(() => { if (overlayId) closeOverlay(overlayId); onClick(); })
      .child(div().flex_1().text_size(12).text_color(t.foreground).child(label))
      .child(badge(kbd, t, false));

  const toggleKey = formatKeystroke(shared(SHORTCUTS_KEY)?.map?.['chat-layout.toggle-thread']?.[0] || 'ctrl-shift-\\');
  const moveKey = formatKeystroke(shared(SHORTCUTS_KEY)?.map?.['chat-layout.move-to']?.[0] || 'alt-m');
  const body = view.switcherTab === 'keys'
    ? renderKeysSettings({ view, t })
    : view.switcherTab === 'theme'
    ? v_flex().id('sw-theme-scroll').flex_1().min_h(0).overflow_y_scrollbar().p(10).gap(4)
        .child(div().px(4).pt(2).pb(2).text_size(10).font_semibold().text_color(t.muted).child('APPEARANCE'))
        .child(h_flex().gap(4).px(2)
          .child(apBtn(null, 'System'))
          .child(apBtn('dark', 'Dark'))
          .child(apBtn('light', 'Light')))
        .child(div().px(4).pt(2).pb(6).text_size(10.5).text_color(t.dim)
          .child(currentMode === null
            ? `시스템 테마 따라감 (현재: ${isDarkNow ? 'Dark' : 'Light'})`
            : `고정 모드 (${currentMode === 'dark' ? 'Dark' : 'Light'})`))
        .child(div().px(4).pt(4).pb(2).text_size(10).font_semibold().text_color(t.muted).child('DARK THEMES'))
        .children(darkThemes.map((th) => themeRow(th, th.name === darkSel)))
        .child(div().px(4).pt(8).pb(2).text_size(10).font_semibold().text_color(t.muted).child('LIGHT THEMES'))
        .children(lightThemes.map((th) => themeRow(th, th.name === lightSel)))
    : v_flex().id('sw-mode-scroll').flex_1().min_h(0).overflow_y_scrollbar().p(10).gap(6)
        .child(div().px(6).pt(2).pb(2).text_size(10.5).font_semibold().text_color(t.muted).child('LAYOUTS'))
        .children(allLayouts.map((name) => {
          const selected = name === currentLayout;
          return h_flex().id('pick-layout-' + name).h(34).px(10).gap(8).items_center().rounded(7).cursor_pointer()
            .bg(selected ? t.selected : '#00000000')
            .border(1).border_color(selected ? t.accent : '#00000000')
            .hover((st) => st.bg(selected ? t.selected : t.hover))
            .on_click(() => { if (overlayId) closeOverlay(overlayId); run('layout.switch', { name }); })
            .child(dot(selected ? 'done' : 'idle', t))
            .child(div().flex_1().truncate().text_size(12.5).font_medium().text_color(selected ? t.foreground : t.muted).child(name))
            .when(selected, (e) => e.child(badge('active', t, true)));
        }))
        .child(div().px(6).pt(10).pb(2).text_size(10.5).font_semibold().text_color(t.muted).child('QUICK MODS & TOOLS'))
        .child(actionRow('sw-launch', 'Launch agent (멀티 머신)', '+', () => openLauncherOverlay(null)))
        .child(actionRow('sw-toggle-view', feedHidden ? '채팅 화면으로 전환' : '터미널 화면으로 전환', toggleKey, () => view.toggleChatTerminal()))
        .child(actionRow('sw-move-to', 'Move tab / pane (이동)', moveKey, () => run('chat-layout.move-to')))
        .child(actionRow('sw-new-chat', 'New Chat (herdr-chat)', 'mod', () => run('mod.open', { name: 'new-chat' })))
        .child(actionRow('sw-settings', 'Herdr Settings (Look)', 'Ctrl+,', () => run('app.settings', { section: 'look' })))
        .child(actionRow('sw-palette', 'Command Palette', 'Ctrl+Shift+P', () => run('app.palette')));

  return v_flex().size_full().bg(t.popover).text_color(t.foreground).overflow_hidden()
    .child(h_flex().px(10).py(8).gap(6).items_center().border_b(1).border_color(t.border)
      .child(tabBtn('theme', 'Theme'))
      .child(tabBtn('mode', 'Mode'))
      .child(tabBtn('keys', 'Keys'))
      .child(h_flex().id('sw-close').size(26).rounded(6).items_center().justify_center().cursor_pointer()
        .text_size(11).text_color(t.muted).hover((st) => st.bg(t.hover).text_color(t.foreground))
        .on_click(() => { if (overlayId) closeOverlay(overlayId); })
        .child('✕')))
    .child(body);
};
