import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { closeOverlay, exec, layout, layouts, notify, openOverlay, props, run, setShared, settings, shared, terminals, themes, window as appWindow } from 'herdr';
import { UPDATE_STATE_KEY, applyDesktopUpdate } from '../lib/auto-update.js';
import { DEFAULT_SIDEBAR_TAB } from '../lib/artifact-state.js';
import { APPEARANCE_KEY, DORI_FEED_KEY, INSPECTOR_DATA_KEY, SIDEBAR_PANEL_KEY } from '../lib/channels.js';
import { buildDoriHcSessionsState } from '../lib/dori-hc-sessions.js';
import { semanticTokens } from '../lib/format.js';
import { computeTopBarChrome } from '../lib/overview-state.js';
import { WINDOW_WIDTH_KEY, isRightPanelOpen, reconcileRightPanelForResize, syncRawWindowWidth, toggleRightPanel } from '../lib/right-drawer.js';
import { PERSONAS_KEY } from '../lib/personas.js';
import { deriveSessionTitle, getSessionTitle } from '../lib/session-title.js';
import { SHORTCUTS_KEY, formatKeystroke } from '../lib/shortcuts.js';
import { syncMeasuredWidth } from '../lib/sidebar-groups.js';
import { renderAlertsSettings, renderTopAlertsBtn } from './alerts-settings.js';
import { renderKeysSettings } from './keys-settings.js';
import { badge, dot, uiIcon } from './primitives.js';
import { openLauncherOverlay } from './launcher.js';
import { renderTopSlackBtn } from './slack-controls.js';
import { renderTopQuickStrip } from './topbar-strip.js';

export const renderTopBar = (ctx) => {
  const { view, t, sidebarHidden, artifactHidden } = ctx;
  const sem = semanticTokens(t);
  const currentTheme = String(settings()?.theme || 'theme'), currentLayout = String(shared('layout') || 'chat'), apMode = shared(APPEARANCE_KEY), insp = shared(INSPECTOR_DATA_KEY);
  const doriHcCounts = insp?.isDori
    ? buildDoriHcSessionsState({ hcData: shared(DORI_FEED_KEY)?.hc || null, liveTerminals: terminals().filter((tm) => tm.state === 'live'), doriMachine: insp?.machine || null }).counts
    : null;
  const sideDotColor = doriHcCounts?.blockedCount > 0
    ? sem.blocked
    : (((insp?.swarm?.counts?.working || 0) > 0 || (doriHcCounts?.workingCount || 0) > 0) ? sem.working : '');
  const stopDrag = (_e, cx) => cx.stop_propagation();
  const own = (el) => el.on_mouse_down('left', stopDrag).on_mouse_down('right', stopDrag);
  const chrome = computeTopBarChrome({ win: appWindow(), trafficLights: layout()?.traffic_lights, zoom: settings()?.zoom, basePad: 12 });
  const winBtn = (id, iconName, cmd, tip, isClose = false) =>
    own(h_flex().id(id).tooltip(tip).w(chrome.isWindows ? 32 : 26).h(26).flex_shrink(0).items_center().justify_center()
      .rounded(chrome.isWindows ? 5 : 99).cursor_pointer()
      .bg(chrome.isWindows ? '#00000000' : t.surface)
      .text_color(t.muted)
      .hover((st) => isClose
        ? st.bg(sem.dangerBg).text_color('#ffffff')
        : st.bg(t.hover).text_color(t.foreground))
      .on_click(() => run(cmd))
      .child(uiIcon(iconName, 11, t.muted)));
  const quickStrip = sidebarHidden ? renderTopQuickStrip({ view, t, stopDrag }) : null;
  const customTitle = String(shared(PERSONAS_KEY)?.byAddress?.[insp?.address]?.bio || '').trim();
  const sessionTitle = customTitle || getSessionTitle(insp?.address, { shared }) || deriveSessionTitle({ target: insp }) || insp?.name || '';
  const topW = view.topWidth || 900, compactTop = topW < 920, tightTop = topW < 760;
  const sessionMeta = !compactTop ? [insp?.spaceName ? `#${insp.spaceName}` : '', insp?.branch || ''].filter(Boolean).join(' · ') : '';
  const panelOpen = isRightPanelOpen({ shared, layout });
  const upd = shared(UPDATE_STATE_KEY);
  const rawWinW = Number(view.rawWindowWidth || shared(WINDOW_WIDTH_KEY) || 0);
  const panelDeps = { shared, setShared, run, openOverlay, closeOverlay, layout, windowWidth: rawWinW };
  return h_flex().size_full().min_w(0).overflow_hidden().items_center().bg(t.canvas).text_color(t.foreground)
    .on_size_change((sz, cx) => {
      syncMeasuredWidth(view, 'topWidth', sz?.width, settings()?.zoom, cx);
      const nextRawW = syncRawWindowWidth(view, sz?.width, setShared);
      if (nextRawW > 0) reconcileRightPanelForResize({ windowWidth: nextRawW }, { ...panelDeps, windowWidth: nextRawW });
    })
    .pl(chrome.padLeft).pr(chrome.padRight).gap(compactTop ? 5 : 8)
    .border_b(1).border_color(t.border)
    .child(own(h_flex().id('top-sidebar-btn').tooltip(sidebarHidden ? '사이드바 열기' : '사이드바 숨기기').h(26).px(7).flex_shrink(0).items_center().justify_center().rounded(6).cursor_pointer()
      .bg(sidebarHidden ? t.selected : '#00000000')
      .text_size(12).text_color(sidebarHidden ? t.foreground : t.muted)
      .hover((st) => st.bg(t.hover).text_color(t.foreground))
      .on_click(() => {
        run('layout.toggle', { id: 'sidebar' });
        const curRawW = Number(view.rawWindowWidth || shared(WINDOW_WIDTH_KEY) || 0);
        reconcileRightPanelForResize({ windowWidth: curRawW, sidebarHidden: !sidebarHidden }, { ...panelDeps, windowWidth: curRawW });
      })
      .child(uiIcon('panel', 13, sidebarHidden ? t.foreground : t.muted))))
    .when(Boolean(quickStrip), (el) => el
      .child(quickStrip)
      .child(own(h_flex().id('top-palette-mini').tooltip(`명령 팔레트 열기 (${chrome.paletteHint})`).h(26).px(compactTop ? 7 : 8).gap(4).flex_shrink(0).items_center().rounded(6).bg(t.raised).border(1).border_color(t.border).text_size(11).text_color(t.muted).cursor_pointer()
        .hover((st) => st.bg(t.hover).text_color(t.foreground))
        .on_click(() => run('app.palette'))
        .child(uiIcon('search', 12, t.muted))
        .when(!compactTop, (x) => x.child(chrome.paletteHint)))))
    .when(!quickStrip, (el) => el
      .child(h_flex().flex_shrink(0).gap(6).items_center()
        .child(uiIcon('message', 13, t.accent))
        .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child('Gild')))
      .when(Boolean(sessionMeta), (x) => x.child(
        h_flex().id('top-session-title').tooltip([sessionTitle, sessionMeta].filter(Boolean).join(' · ')).flex_1().min_w(0).overflow_hidden().gap(6).items_center().px(6)
          .child(dot(insp?.status || 'idle', t))
          .child(badge(sessionMeta, t, false).max_w(220).truncate())
      ))
      .when(!sessionMeta, (x) => x.child(div().flex_1().min_w(4)))
      .child(own(h_flex().id('top-palette-bar').tooltip(`명령 팔레트 열기 (${chrome.paletteHint})`).flex_shrink(0).h(26).px(compactTop ? 7 : 8).gap(5).items_center().rounded(6).bg(t.raised).border(1).border_color(t.border).text_size(11).text_color(t.muted).cursor_pointer()
        .hover((st) => st.bg(t.hover).text_color(t.foreground))
        .on_click(() => run('app.palette'))
        .child(uiIcon('search', 11.5, t.dim))
        .when(!compactTop, (x) => x.child(chrome.paletteHint)))))
    .when(Boolean(upd?.available || upd?.updating), (el) => el.child(own(
      h_flex().id('top-update-btn').tooltip(upd?.updating ? '업데이트 적용 중…' : `새 버전 v${upd?.latestVersion} 설치 및 리로드`).h(24).px(7).gap(4).flex_shrink(0).items_center().rounded(6).cursor_pointer()
        .bg(sem.okBg).border(1).border_color(sem.okText).text_size(10.5).font_semibold().text_color(sem.okText)
        .on_click((_e, cx) => { cx.spawn(async () => { await applyDesktopUpdate({ exec, shared, setShared, run, notify, isWin: chrome.isWindows }); cx.notify(); }); })
        .child(upd?.updating ? '업데이트 중…' : `↑ v${upd?.latestVersion}`)
    )))
    .child(renderTopAlertsBtn({ t, compact: compactTop, tight: tightTop, own }))
    .child(own(h_flex().id('top-theme-btn').tooltip(`테마 변경 (${currentTheme})`).h(26).px(compactTop ? 6 : 8).gap(5).flex_shrink(0).items_center().rounded(6).cursor_pointer()
      .hover((st) => st.bg(t.hover))
      .on_click(() => openOverlay({ mod: 'chat-layout', props: { role: 'switcher', tab: 'theme' }, kind: 'popup', width: 320, height: 480 }))
      .child(div().size(8).flex_shrink(0).rounded(99).bg(t.muted))
      .when(!tightTop, (e) => e.child(div().max_w(compactTop ? 68 : 110).truncate().text_size(11.5).font_medium().text_color(t.muted).child(currentTheme)))
      .when(!compactTop && apMode === 'system', (e) => e.child(div().text_size(9.5).text_color(t.dim).child('auto')))))
    .child(own(h_flex().id('top-keys-btn').tooltip('단축키 설정').h(26).px(compactTop ? 6 : 8).gap(4).flex_shrink(0).items_center().rounded(6).cursor_pointer()
      .hover((st) => st.bg(t.hover))
      .on_click(() => openOverlay({ mod: 'chat-layout', props: { role: 'switcher', tab: 'keys' }, kind: 'popup', width: 440, height: 540 }))
      .child(uiIcon('code', 12, t.muted))
      .when(!tightTop, (e) => e.child(div().text_size(11.5).font_medium().text_color(t.muted).child('Keys')))))
    .child(own(h_flex().id('top-mode-btn').tooltip(`레이아웃 전환 (${currentLayout})`).h(26).px(compactTop ? 6 : 8).gap(4).flex_shrink(0).items_center().rounded(6).cursor_pointer()
      .hover((st) => st.bg(t.hover))
      .on_click(() => openOverlay({ mod: 'chat-layout', props: { role: 'switcher', tab: 'mode' }, kind: 'popup', width: 320, height: 440 }))
      .child(uiIcon('panel', 12, t.muted))
      .when(!tightTop, (e) => e.child(div().text_size(11.5).font_medium().text_color(t.muted).child(currentLayout)))))
    .when(Boolean(renderTopSlackBtn({ t, compact: compactTop, deps: panelDeps, isDori: Boolean(insp?.isDori), own })), (el) => el.child(renderTopSlackBtn({ t, compact: compactTop, deps: panelDeps, isDori: Boolean(insp?.isDori), own })))
    .child(own(h_flex().id('top-right-sidebar-btn').tooltip(panelOpen ? '오른쪽 패널 닫기' : '오른쪽 패널 열기 (Diff · Git · Todo · 아티팩트)').relative().h(26).px(compactTop ? 6 : 8).gap(4).flex_shrink(0).items_center().justify_center().rounded(6).cursor_pointer()
      .bg(panelOpen ? t.selected : '#00000000')
      .text_size(11.5).font_medium().text_color(panelOpen ? t.foreground : t.muted)
      .hover((st) => st.bg(t.hover).text_color(t.foreground))
      .on_click(() => toggleRightPanel(DEFAULT_SIDEBAR_TAB, panelDeps))
      .child(uiIcon('panel-right', 12, panelOpen ? t.foreground : t.muted))
      .when(!compactTop, (e) => e.child('패널'))
      .when(Boolean(sideDotColor), (e) => e.child(div().absolute().top(3).right(3).size(6).rounded(99).bg(sideDotColor)))))
    .when(chrome.showWindowButtons, (el) => el.child(
      h_flex().flex_shrink(0).pl(4).gap(chrome.isWindows ? 2 : 5).items_center()
        .child(winBtn('top-win-min', 'minus', 'window.minimize', '최소화'))
        .child(winBtn('top-win-max', chrome.maximized ? 'square' : 'maximize', 'window.maximize', chrome.maximized ? '이전 크기로 복원' : '최대화'))
        .child(winBtn('top-win-close', 'x', 'window.close', '창 닫기', true))
    ));
};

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
        if ((isDarkNow && th.light) || (!isDarkNow && !th.light)) {
          view.saveAppearance(th.light ? 'light' : 'dark', cx);
        }
      })
      .child(h_flex().gap(2).items_center()
        .child(div().size(11).rounded(3).bg(bgSwatch).border(1).border_color(t.border))
        .child(div().size(11).rounded(3).bg(accSwatch)))
      .child(div().flex_1().truncate().text_size(12).font_medium().text_color(selected ? t.foreground : t.muted).child(th.name))
      .when(selected, (e) => e.child(badge('선택됨', t, true)));
  };

  const actionRow = (id, label, kbd, onClick) =>
    h_flex().id(id).h(34).px(10).gap(8).items_center().rounded(7).cursor_pointer()
      .bg(t.surface).border(1).border_color(t.border).hover((st) => st.bg(t.hover))
      .on_click(() => { if (overlayId) closeOverlay(overlayId); onClick(); })
      .child(div().flex_1().text_size(12).text_color(t.foreground).child(label))
      .child(badge(kbd, t, false));

  const toggleKey = formatKeystroke(shared(SHORTCUTS_KEY)?.map?.['chat-layout.toggle-thread']?.[0] || 'ctrl-shift-\\');
  const moveKey = formatKeystroke(shared(SHORTCUTS_KEY)?.map?.['chat-layout.move-to']?.[0] || 'alt-m');
  const body = view.switcherTab === 'keys'
    ? renderKeysSettings({ view, t })
    : view.switcherTab === 'alerts'
    ? renderAlertsSettings({ t })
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
            .when(selected, (e) => e.child(badge('활성', t, true)));
        }))
        .child(div().px(6).pt(10).pb(2).text_size(10.5).font_semibold().text_color(t.muted).child('QUICK MODS & TOOLS'))
        .child(actionRow('sw-launch', 'Launch agent (멀티 머신)', '+', () => openLauncherOverlay(null)))
        .child(actionRow('sw-toggle-view', feedHidden ? '채팅 화면으로 전환' : '터미널 화면으로 전환', toggleKey, () => view.toggleChatTerminal()))
        .child(actionRow('sw-move-to', 'Move tab / pane (이동)', moveKey, () => run('chat-layout.move-to')))
        .child(actionRow('sw-new-chat', 'New Chat (herdr-chat)', 'mod', () => run('mod.open', { name: 'new-chat' })))
        .child(actionRow('sw-settings', 'Herdr Settings (Look)', 'Ctrl+,', () => run('app.settings', { section: 'look' })))
        .child(actionRow('sw-palette', 'Command Palette', 'Ctrl+Shift+P', () => run('app.palette')));

  return v_flex().size_full().bg(t.popover).text_color(t.foreground).border(1).border_color(t.border).overflow_hidden()
    .on_key_down((e, cx) => { if (String(e.key || '').toLowerCase() === 'escape' && !view.recordingAction) { if (overlayId) closeOverlay(overlayId); cx.stop_propagation(); } })
    .child(h_flex().px(10).py(8).gap(6).items_center().border_b(1).border_color(t.border)
      .child(tabBtn('theme', 'Theme'))
      .child(tabBtn('mode', 'Layout'))
      .child(tabBtn('keys', 'Keys'))
      .child(tabBtn('alerts', '알림'))
      .child(h_flex().id('sw-close').size(26).rounded(6).items_center().justify_center().cursor_pointer()
        .text_color(t.muted).hover((st) => st.bg(t.hover).text_color(t.foreground))
        .on_click(() => { if (overlayId) closeOverlay(overlayId); })
        .child(uiIcon('x', 12, t.muted))))
    .child(body);
};
