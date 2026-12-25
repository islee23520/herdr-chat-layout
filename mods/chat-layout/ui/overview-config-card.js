import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { setShared } from 'herdr';
import { SIDEBAR_PANEL_KEY } from '../lib/channels.js';
import { alpha, ctxColor, quotaColor, semanticTokens } from '../lib/format.js';
import { isSectionCollapsed, toggleSectionCollapsed } from '../lib/overview-state.js';
import { applyAgentConfigPatch, ensureAgentConfigLoaded, openRawConfigPicker } from './config-panel.js';
import { badge, miniBtn, reloadBtn, uiIcon } from './primitives.js';

export const renderOverviewConfig = (view, insp, summary, t) => {
  const sem = semanticTokens(t);
  const provider = String(insp?.provider || 'generic');
  const st = view.configState || { loading: false, saving: '', data: null, error: null, notice: '' };
  const fields = summary.config.fields;
  const modelField = fields.find((f) => f.key === 'model') || null;
  const otherFields = fields.filter((f) => f.key !== 'model');
  const modelOpen = Boolean(view.overviewModelsOpen || summary.searching);
  const moreCfgOpen = Boolean(view.overviewCfgOpen || summary.searching);
  const summaryBadges = otherFields.filter((f) => f.value !== undefined && f.value !== null && f.value !== '').slice(0, 4)
    .map((f) => `${f.key === 'plannerModel' ? 'Plan' : (f.key === 'executorModel' ? 'Exec' : f.label)}: ${typeof f.value === 'boolean' ? (f.value ? 'ON' : 'OFF') : f.value}`);
  const collapsed = isSectionCollapsed(view, 'config', summary.searching);
  return v_flex().w_full().min_w(0).p(9).gap(6).rounded(8).bg(t.surface).border(1).border_color(t.border)
    .child(h_flex().id('ov-sec-config').w_full().min_w(0).gap(5).items_center().cursor_pointer()
      .on_click((_ev, nextCx) => { toggleSectionCollapsed(view, 'config'); nextCx.notify(); })
      .child(uiIcon(collapsed ? 'chevron-right' : 'chevron-down', 11, t.muted))
      .child(uiIcon('wrench', 12, t.accent))
      .child(div().text_size(10).font_semibold().text_color(t.muted).child('모델 & TUI 설정'))
      .child(badge(provider.toUpperCase(), t, true))
      .child(badge(insp?.machine || 'local', t, false))
      .child(div().flex_1())
      .when(Boolean(insp?.address), (e) => e.child(
        miniBtn('ov-cfg-tui', h_flex().gap(3).items_center().child(uiIcon('terminal', 10, t.muted)).child('TUI'), false, t, (_e, nextCx) => { nextCx.stop_propagation?.(); openRawConfigPicker(insp, nextCx); })
      ))
      .child(reloadBtn('ov-cfg-reload', st.loading, t, (_e, nextCx) => { nextCx.stop_propagation?.(); ensureAgentConfigLoaded(view, insp, nextCx, true); }))
      .child(miniBtn('ov-jump-cfg', h_flex().gap(3).items_center().child('설정').child(uiIcon('chevron-right', 10, t.accent)), true, t, (_e, nextCx) => { nextCx.stop_propagation?.(); setShared(SIDEBAR_PANEL_KEY, 'config'); nextCx.notify(); })))
    .when(!collapsed, (body) => body
    .when(Boolean(insp?.ctxPct != null || (insp?.quotas?.length || 0) > 0 || insp?.mem || insp?.approvalPolicy), (e) => e.child(
      h_flex().w_full().min_w(0).gap(4).items_center().flex_wrap()
        .when(insp?.ctxPct != null, (x) => x.child(
          h_flex().px(5).py(1).rounded(4).bg(alpha(ctxColor(insp.ctxPct, t), 0.16)).gap(3).items_center()
            .child(div().text_size(9.5).text_color(t.muted).child('Ctx'))
            .child(div().text_size(9.5).font_semibold().text_color(ctxColor(insp.ctxPct, t)).child(`${insp.ctxPct}%`))
        ))
        .children((insp?.quotas || []).slice(0, 6).map((q) =>
          h_flex().px(5).py(1).rounded(4).bg(t.raised).gap(3).items_center()
            .child(div().text_size(9.5).text_color(t.muted).child(q.label))
            .child(div().text_size(9.5).font_semibold().text_color(quotaColor(q.pct, t)).child(`${q.pct}%`))
            .when(Boolean(q.reset), (r) => r.child(div().text_size(9).text_color(sem.subtleText).child(q.reset)))
        ))
        .when(Boolean(insp?.approvalPolicy), (x) => x.child(badge(insp.approvalPolicy, t, false)))
        .when(Boolean(insp?.mem), (x) => x.child(badge(`mem:${insp.mem.name} ${insp.mem.age}`, t, false)))
    ))
    .when(Boolean(st.saving), (e) => e.child(div().px(7).py(4).rounded(5).bg(alpha(t.accent, 0.14)).text_size(10).text_color(t.accent).child(`저장 중: ${st.saving}…`)))
    .when(Boolean(st.notice && !st.saving), (e) => e.child(div().px(7).py(4).rounded(5).bg(alpha(sem.done, 0.15)).text_size(10).text_color(sem.done).child(st.notice)))
    .when(Boolean(st.error), (e) => e.child(div().px(7).py(4).rounded(5).bg(alpha(sem.blocked, 0.14)).text_size(10).text_color(sem.blocked).child(st.error)))
    .when(st.loading && !st.data, (e) => e.child(div().text_size(10.5).text_color(sem.subtleText).child('TUI 설정을 불러오는 중…')))
    .when(Boolean(modelField), (e) => e.child(
      v_flex().gap(4)
        .child(h_flex().id('ov-model-toggle').px(7).py(5).gap(6).items_center().rounded(6).cursor_pointer()
          .bg(t.raised).border(1).border_color(modelOpen ? t.accent : alpha(t.border, 0.8))
          .hover((s) => s.border_color(t.accent).bg(t.hover))
          .on_click((_ev, nextCx) => { view.overviewModelsOpen = !view.overviewModelsOpen; nextCx.notify(); })
          .child(div().text_size(10).text_color(t.muted).child(modelField.label || 'Model'))
          .child(div().flex_1().min_w(0).truncate().text_size(10.5).font_semibold().text_color(t.foreground).child(String(modelField.value || insp?.model || 'default')))
          .child(h_flex().gap(2).items_center().text_size(9.5).text_color(t.accent)
            .child(uiIcon(modelOpen ? 'chevron-up' : 'chevron-down', 11, t.accent))
            .child(modelOpen ? '접기' : '변경')))
        .when(modelOpen, (x) => x.child(
          h_flex().gap(4).flex_wrap().children((modelField.options || []).map((opt, oi) => {
            const sel = String(modelField.value) === String(opt);
            return miniBtn(`ov-mdl-${oi}`, String(opt), sel, t, (_ev, nextCx) => { if (!sel) applyAgentConfigPatch(view, insp, 'model', opt, nextCx); });
          }))
        ))
    ))
    .when(otherFields.length > 0, (e) => e
      .child(h_flex().w_full().min_w(0).gap(4).items_center().flex_wrap()
        .children(summaryBadges.map((lbl) => badge(lbl, t, false)))
        .child(div().flex_1())
        .child(miniBtn(
          'ov-cfg-more-toggle',
          h_flex().gap(3).items_center()
            .child(uiIcon(moreCfgOpen ? 'chevron-up' : 'chevron-down', 10, moreCfgOpen ? t.accent : t.muted))
            .child(moreCfgOpen ? '옵션 접기' : `세부 설정 (${otherFields.length})`),
          moreCfgOpen, t,
          (_ev, nextCx) => { view.overviewCfgOpen = !view.overviewCfgOpen; nextCx.notify(); }
        )))
      .when(moreCfgOpen, (x) => x.children(otherFields.map((f) => f.type === 'toggle'
        ? h_flex().id(`ov-tg-${f.key}`).px(6).py(3).gap(6).items_center().rounded(6).cursor_pointer()
            .border(1).border_color('#00000000').hover((s) => s.bg(t.hover).border_color(alpha(t.border, 0.8)))
            .on_click((_ev, nextCx) => applyAgentConfigPatch(view, insp, f.key, !f.value, nextCx))
            .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.muted).child(f.label))
            .child(h_flex().h(22).px(7).rounded(6).flex_shrink(0).items_center().justify_center()
              .bg(f.value ? alpha(t.accent, 0.18) : t.raised)
              .border(1).border_color(f.value ? t.accent : alpha(t.border, 0.8))
              .text_size(10).font_semibold().text_color(f.value ? t.accent : t.muted)
              .child(f.value ? 'ON' : 'OFF'))
        : v_flex().gap(3)
            .child(div().text_size(10).text_color(t.muted).child(f.label))
            .child(h_flex().gap(4).flex_wrap().children((f.options || []).map((opt, oi) => {
              const sel = String(f.value) === String(opt);
              return miniBtn(`ov-opt-${f.key}-${oi}`, String(opt), sel, t, (_ev, nextCx) => { if (!sel) applyAgentConfigPatch(view, insp, f.key, opt, nextCx); });
            }))))))));
};
