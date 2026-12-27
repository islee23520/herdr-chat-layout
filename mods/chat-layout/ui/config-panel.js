import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { hc, notify, run, setShared, shared } from 'herdr';
import { WORKSPACE_SYNC_KEY, isGuiConfigCommand } from '../lib/channels.js';
import { emitFeedPulse, openConfigPanel } from '../lib/feed-sync.js';
import { alpha, semanticTokens } from '../lib/format.js';
import { isNotificationsOn, isSoundsOn, isVerboseOn, toggleNotificationsMode, toggleSoundsCAS, toggleVerboseMode } from '../lib/settings-store.js';
import { claimSync, emitWorkspaceSync } from '../lib/workspace-sync.js';
import { probeAgentConfig, updateAgentConfig } from '../providers/tui-probes.js';
import { renderOrchestrationGraphCard } from './orchestration-graph.js';
import { badge, reloadBtn, uiIcon, uiSpinner } from './primitives.js';

export { isGuiConfigCommand, openConfigPanel };

export const ensureAgentConfigLoaded = (view, insp, cx, force = false) => {
  const provider = String(insp?.provider || 'generic');
  const machine = insp?.machine || null;
  const cwd = String(insp?.cwd || insp?.folder || '');
  const key = `${machine || 'local'}|${provider}|${insp?.address || ''}`;
  const st = view.configState || (view.configState = { key: '', loading: false, saving: '', data: null, error: null, notice: '' });
  if (provider === 'generic') {
    st.key = key; st.loading = false; st.data = null; st.error = null; st.notice = '';
    return st;
  }
  let silent = false;
  if (!force && st.key === key && (st.loading || st.data)) {
    if (claimSync(st, shared(WORKSPACE_SYNC_KEY), insp, 0, 60000) !== true) return st;
    silent = true;
  }
  const seq = st.seq = (st.seq || 0) + 1;
  st.key = key; st.loading = !silent; st.refreshing = silent;
  if (!silent) { st.error = null; st.notice = ''; st.syncRev = shared(WORKSPACE_SYNC_KEY)?.rev || 0; }
  cx.spawn(async (nextCx) => {
    try {
      const data = await probeAgentConfig(provider, cwd, machine);
      if (view.configState?.key !== key || st.seq !== seq) return;
      st.loading = false; st.refreshing = false; st.loadedAt = Date.now();
      if (silent && !data) return;
      st.data = data;
      st.error = data ? null : '설정 파일을 읽지 못했습니다.';
    } catch (err) {
      if (view.configState?.key !== key || st.seq !== seq) return;
      st.loading = false; st.refreshing = false;
      if (!silent) st.error = String(err?.message || err);
    } finally {
      nextCx.notify();
    }
  });
  return st;
};

export const applyAgentConfigPatch = (view, insp, fieldKey, nextVal, cx) => {
  const st = view.configState;
  if (!st || st.saving) return;
  const key = st.key;
  const provider = String(insp?.provider || 'generic');
  const machine = insp?.machine || null;
  const cwd = String(insp?.cwd || insp?.folder || '');
  st.saving = fieldKey; st.error = null; st.notice = '';
  st.seq = (st.seq || 0) + 1; st.refreshing = false; st.loading = false; // drop an in-flight read
  cx.notify();
  cx.spawn(async (nextCx) => {
    try {
      const updated = await updateAgentConfig(provider, { [fieldKey]: nextVal }, cwd, machine);
      if (view.configState?.key !== key) return;
      if (updated) {
        view.configState.data = updated;
        view.configState.notice = '저장됨 — 다음 턴/핫리로더에 반영됩니다';
        view.configState.syncRev = emitWorkspaceSync({ cwd, address: insp?.address || '', reason: 'config-update', setShared, shared }).rev;
        if (insp?.address) emitFeedPulse(insp.address, { focus: false });
      } else {
        view.configState.error = '설정 저장에 실패했습니다.';
        notify({ title: '설정 저장 실패', body: `${fieldKey} 값을 적용하지 못했습니다.`, level: 'error' });
      }
    } catch (err) {
      if (view.configState?.key !== key) return;
      const msg = String(err?.message || err);
      view.configState.error = msg;
      notify({ title: '설정 저장 실패', body: msg, level: 'error' });
    } finally {
      if (view.configState?.key === key) view.configState.saving = '';
      nextCx.notify();
    }
  });
};

export const openRawConfigPicker = (insp, cx) => {
  if (!insp?.address) return;
  run('layout.hide', { id: 'feed' });
  run('layout.show', { id: 'thread' });
  run('pane.focus', { terminal: insp.address });
  cx.spawn(async () => {
    const cmd = insp.provider === 'omo' ? '/models' : '/model';
    const res = await hc(['send', '--force', insp.address, cmd]).catch(() => ({ code: 1 }));
    if (res.code !== 0) notify({ title: 'TUI 피커 열기 실패', body: '터미널에서 직접 실행해 주세요.', level: 'warning' });
  });
};

export const renderConfigPanel = (view, insp, t, query = '', cx = null) => {
  const sem = semanticTokens(t);
  const provider = String(insp?.provider || 'generic');
  const machine = insp?.machine || null;
  const key = `${machine || 'local'}|${provider}|${insp?.address || ''}`;
  if (cx && (!view.configState || view.configState.key !== key || view.configState.data)) ensureAgentConfigLoaded(view, insp, cx, false);
  const st = view.configState || { loading: false, saving: '', data: null, error: null, notice: '' };
  const openFields = view.configOpenFields || (view.configOpenFields = new Set());
  const q = String(query || '').trim().toLowerCase();
  const fields = (st.data?.fields || []).filter((f) => {
    if (!q) return true;
    const hay = `${f.section} ${f.label} ${f.key} ${f.value} ${(f.options || []).join(' ')}`.toLowerCase();
    return hay.includes(q);
  });
  const sections = new Map();
  for (const f of fields) {
    const sec = f.section || 'Config';
    if (!sections.has(sec)) sections.set(sec, []);
    sections.get(sec).push(f);
  }

  const header = v_flex().gap(5).pb(6).border_b(1).border_color(alpha(t.border, 0.7))
    .child(h_flex().gap(5).items_center().flex_wrap()
      .child(uiIcon('wrench', 13, t.accent))
      .child(div().text_size(11).font_semibold().text_color(t.foreground).child('모델 · 에이전트 설정'))
      .child(badge(provider.toUpperCase(), t, provider !== 'generic'))
      .child(badge(machine || 'local', t, false))
      .child(div().flex_1())
      .when(Boolean(insp?.address && provider !== 'generic'), (e) => e.child(
        h_flex().id('cfg-tui-picker').h(26).px(7).gap(4).rounded(6).cursor_pointer().items_center()
          .bg(t.raised).border(1).border_color(alpha(t.border, 0.8)).text_size(9.5).font_medium().text_color(t.muted)
          .hover((s) => s.bg(t.hover).border_color(t.accent).text_color(t.foreground))
          .on_click((_e, nextCx) => openRawConfigPicker(insp, nextCx))
          .child(uiIcon('terminal', 11, t.muted))
          .child('TUI 피커')
      ))
      .child(reloadBtn('cfg-reload', Boolean(st.loading), t, (_e, nextCx) => ensureAgentConfigLoaded(view, insp, nextCx, true))))
    .when(Boolean(st.data?.configPath), (e) => e.child(div().text_size(9.5).text_color(sem.subtleText).truncate().child(st.data.configPath)))
    .when(Array.isArray(st.data?.extraPaths) && st.data.extraPaths.length > 0, (e) => e.child(
      div().text_size(9).text_color(sem.subtleText).truncate().child(`+ ${st.data.extraPaths.join('  ·  ')}`)
    ));

  const orchCard = (provider === 'agy' || provider === 'omo' || st.data?.orchestrationGraph)
    ? renderOrchestrationGraphCard(view, st.data, insp, t, { defaultOpen: true, idPrefix: 'cfg-orch' })
    : null;
  return v_flex().w_full().min_w(0).p(10).gap(8)
    .child(header)
    .when(Boolean(orchCard), (e) => e.child(orchCard))
    .when(Boolean(st.saving), (e) => e.child(
      h_flex().px(8).py(5).gap(6).items_center().rounded(6).bg(alpha(t.accent, 0.14))
        .child(uiSpinner(11, t.accent))
        .child(div().text_size(10.5).text_color(t.accent).child(`저장 중: ${st.saving}…`))
    ))
    .when(Boolean(st.notice && !st.saving), (e) => e.child(
      h_flex().px(8).py(5).gap(6).items_center().rounded(6).bg(alpha(sem.done, 0.15)).border(1).border_color(alpha(sem.done, 0.45))
        .child(uiIcon('check', 11, sem.done))
        .child(div().flex_1().min_w(0).text_size(10.5).text_color(sem.done).child(st.notice))
    ))
    .when(Boolean(st.error), (e) => e.child(
      h_flex().px(8).py(5).gap(6).items_center().rounded(6).bg(alpha(sem.blocked, 0.14)).border(1).border_color(sem.blocked)
        .child(uiIcon('alert', 11, sem.blocked))
        .child(div().flex_1().min_w(0).text_size(10.5).text_color(sem.blocked).child(st.error))
    ))
    .when(provider === 'generic', (e) => e.child(div().p(10).rounded(7).bg(t.surface).border(1).border_color(t.border).text_size(11).text_color(sem.subtleText).child('이 세션은 지원되는 AI 에이전트 설정이 없습니다.')))
    .when(provider !== 'generic' && st.loading && !st.data, (e) => e.child(
      h_flex().p(10).gap(6).items_center().rounded(7).bg(t.surface).border(1).border_color(t.border)
        .child(uiSpinner(12, t.accent))
        .child(div().text_size(11).text_color(t.muted).child('원격/로컬 TUI 설정을 불러오는 중…'))
    ))
    .children([...sections.entries()].map(([secName, list]) =>
      v_flex().gap(6).p(8).rounded(7).bg(t.surface).border(1).border_color(t.border)
        .child(div().text_size(9.5).font_semibold().text_color(sem.subtleText).child(secName))
        .children(list.map((f) => {
          if (f.type === 'toggle') {
            const on = Boolean(f.value);
            return h_flex().id(`cfg-tg-${f.key}`).gap(6).items_center().cursor_pointer().py(2)
              .on_click((_e, nextCx) => applyAgentConfigPatch(view, insp, f.key, !on, nextCx))
              .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.foreground).child(f.label))
              .child(h_flex().h(24).px(8).rounded(6).items_center().justify_center().text_size(9.5).font_semibold()
                .bg(on ? alpha(t.accent, 0.22) : t.raised).border(1).border_color(on ? t.accent : t.border)
                .text_color(on ? t.accent : t.muted).child(on ? 'ON' : 'OFF'));
          }
          const opts = Array.isArray(f.options) ? f.options : [];
          const isLongList = f.key === 'model' || opts.length > 6;
          if (isLongList) {
            const expanded = Boolean(q) || openFields.has(f.key);
            return v_flex().gap(4)
              .child(h_flex().id(`cfg-exp-${f.key}`).px(8).py(6).gap(6).items_center().rounded(6).cursor_pointer()
                .bg(t.raised).border(1).border_color(expanded ? t.accent : alpha(t.border, 0.8))
                .hover((s) => s.bg(t.hover).border_color(t.accent))
                .on_click((_e, nextCx) => {
                  if (openFields.has(f.key)) openFields.delete(f.key);
                  else openFields.add(f.key);
                  nextCx.notify();
                })
                .child(div().text_size(10).font_semibold().text_color(t.muted).child(f.label))
                .child(div().flex_1().min_w(0).truncate().text_size(10.5).font_semibold().text_color(t.foreground).child(String(f.value || '기본값')))
                .child(badge(`${opts.length}`, t, false))
                .child(uiIcon(expanded ? 'chevron-up' : 'chevron-down', 11, t.accent)))
              .when(expanded, (e) => e.child(
                v_flex().id(`cfg-list-${f.key}`).max_h(210).overflow_y_scrollbar().gap(3).p(4).rounded(6)
                  .bg(t.background).border(1).border_color(alpha(t.border, 0.7))
                  .children(opts.map((opt, oi) => {
                    const sel = String(f.value) === String(opt);
                    return h_flex().id(`cfg-${f.key}-${oi}`).px(7).py(4).gap(6).items_center().rounded(5).cursor_pointer()
                      .bg(sel ? alpha(t.accent, 0.2) : t.raised)
                      .border(1).border_color(sel ? t.accent : alpha(t.border, 0.6))
                      .hover((s) => s.bg(sel ? alpha(t.accent, 0.26) : t.hover).border_color(t.accent))
                      .on_click((_e, nextCx) => { if (!sel) applyAgentConfigPatch(view, insp, f.key, opt, nextCx); })
                      .child(sel ? uiIcon('check', 11, t.accent) : div().size(11).flex_shrink(0))
                      .child(div().flex_1().min_w(0).truncate().text_size(10.5).font_medium().text_color(sel ? t.foreground : t.muted).child(String(opt)));
                  }))
              ));
          }
          return v_flex().gap(4)
            .child(h_flex().gap(6).items_center()
              .child(div().flex_1().min_w(0).truncate().text_size(10.5).font_semibold().text_color(t.muted).child(f.label))
              .when(Boolean(f.value), (e) => e.child(div().max_w(160).truncate().text_size(9.5).text_color(t.accent).child(String(f.value)))))
            .child(h_flex().gap(4).flex_wrap().children(opts.map((opt, oi) => {
              const sel = String(f.value) === String(opt);
              return h_flex().id(`cfg-${f.key}-${oi}`).h(24).px(7).items_center().rounded(6).cursor_pointer()
                .bg(sel ? alpha(t.accent, 0.22) : t.raised)
                .border(1).border_color(sel ? t.accent : alpha(t.border, 0.7))
                .text_size(10).font_medium().text_color(sel ? t.accent : t.muted)
                .hover((s) => s.bg(t.hover).border_color(t.accent).text_color(t.foreground))
                .on_click((_e, nextCx) => { if (!sel) applyAgentConfigPatch(view, insp, f.key, opt, nextCx); })
                .child(String(opt));
            })));
        }))
    ))
    .child(
      v_flex().gap(6).p(8).rounded(7).bg(t.surface).border(1).border_color(t.border)
        .child(h_flex().items_center().justify_between()
          .child(div().text_size(9.5).font_semibold().text_color(sem.subtleText).child('채팅 레이아웃 · 알림'))
          .child(div().text_size(9.5).text_color(t.dim).child('상단 알림 버튼과 동기화')))
        .child(h_flex().id('cfg-tg-notif').gap(6).items_center().cursor_pointer().py(2)
          .on_click((_e, nextCx) => toggleNotificationsMode(nextCx))
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.foreground).child('허더 토스트 알림 팝업'))
          .child(h_flex().h(24).px(8).rounded(6).items_center().justify_center().text_size(9.5).font_semibold()
            .bg(isNotificationsOn() ? alpha(t.accent, 0.22) : t.raised).border(1).border_color(isNotificationsOn() ? t.accent : t.border)
            .text_color(isNotificationsOn() ? t.accent : t.muted).child(isNotificationsOn() ? 'ON' : 'OFF')))
        .child(h_flex().id('cfg-tg-sounds').gap(6).items_center().cursor_pointer().py(2)
          .on_click((_e, nextCx) => toggleSoundsCAS(nextCx))
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.foreground).child('허더 알림 소리'))
          .child(h_flex().h(24).px(8).rounded(6).items_center().justify_center().text_size(9.5).font_semibold()
            .bg(isSoundsOn() ? alpha(t.accent, 0.22) : t.raised).border(1).border_color(isSoundsOn() ? t.accent : t.border)
            .text_color(isSoundsOn() ? t.accent : t.muted).child(isSoundsOn() ? 'ON' : 'OFF')))
        .child(h_flex().id('cfg-tg-verbose').gap(6).items_center().cursor_pointer().py(2)
          .on_click((_e, nextCx) => toggleVerboseMode(nextCx))
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.foreground).child('도구 호출 상세 (Verbose)'))
          .child(h_flex().h(24).px(8).rounded(6).items_center().justify_center().text_size(9.5).font_semibold()
            .bg(isVerboseOn() ? alpha(t.accent, 0.22) : t.raised).border(1).border_color(isVerboseOn() ? t.accent : t.border)
            .text_color(isVerboseOn() ? t.accent : t.muted).child(isVerboseOn() ? 'ON' : 'OFF')))
    );
};
