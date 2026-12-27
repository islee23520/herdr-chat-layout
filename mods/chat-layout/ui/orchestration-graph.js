import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { alpha, semanticTokens } from '../lib/format.js';
import { normalizeOrchestrationGraph } from '../lib/orchestration-graph.js';
import { badge, uiIcon } from './primitives.js';

const branchToneColor = (tone, t, sem) => {
  if (tone === 'carbon') return sem.laneColors?.[4] || '#c084fc';
  if (tone === 'codex') return sem.done;
  if (tone === 'neon') return t.accent;
  return sem.subtleText;
};

const renderTreeRow = ({ isLast, spineColor, child }) =>
  h_flex().w_full().min_w(0).items_stretch()
    .child(v_flex().w(14).flex_shrink(0).items_center()
      .child(div().w(1.5).h(12).bg(spineColor))
      .child(div().w(1.5).flex_1().when(!isLast, (e) => e.bg(spineColor))))
    .child(v_flex().w(7).flex_shrink(0).pt(11)
      .child(div().w_full().h(1.5).bg(spineColor)))
    .child(div().flex_1().min_w(0).pb(isLast ? 0 : 6).child(child));

const renderTierBlock = (tr, { tone, t, sem }) =>
  v_flex().id(`orch-tr-${tr.id}`).w_full().min_w(0).px(8).py(6).gap(4).rounded(6)
    .bg(t.surface).border(1).border_color(alpha(t.border, 0.75))
    .child(h_flex().w_full().min_w(0).gap(6).items_center()
      .child(div().w(3).h(12).rounded(99).flex_shrink(0).bg(alpha(tone, 0.85)))
      .child(div().flex_1().min_w(0).truncate().text_size(10.5).font_semibold().text_color(t.foreground).child(tr.model))
      .when(tr.cap != null && tr.cap > 0, (e) => e.child(
        div().px(5).py(1).rounded(4).flex_shrink(0).bg(alpha(sem.working, 0.18))
          .text_size(9).font_semibold().text_color(sem.working).child(`cap ${tr.cap}`)
      )))
    .child(h_flex().w_full().min_w(0).gap(4).flex_wrap().children(tr.roles.map((r) =>
      h_flex().px(6).py(2).rounded(4)
        .bg(r.active ? alpha(sem.done, 0.22) : t.raised)
        .border(1).border_color(r.active ? sem.done : alpha(t.border, 0.65))
        .text_size(9).font_medium().text_color(r.active ? sem.done : t.muted)
        .child(r.active ? `● ${r.name}` : r.name)
    )))
    .when(Boolean(tr.fallback?.model), (e) => e.child(
      h_flex().w_full().min_w(0).gap(4).items_center().pt(1)
        .child(div().text_size(9).text_color(sem.subtleText).child('↳ 부재 시'))
        .child(div().flex_1().min_w(0).truncate().text_size(9).font_medium().text_color(t.muted).child(tr.fallback.model))
    ));

const renderBranchNode = (br, { view, idPrefix, compactMode, t, sem }) => {
  const tone = br.disabled ? sem.blocked : branchToneColor(br.tone, t, sem);
  const roleCount = br.tiers.reduce((acc, tr) => acc + tr.roles.length, 0);
  const hasAnyCap = br.tiers.some((tr) => tr.cap != null && tr.cap > 0);
  const brKey = `orchBr_${idPrefix}_${br.id}`;
  const expanded = view[brKey] != null ? Boolean(view[brKey]) : (!compactMode && !br.disabled);
  const modelSummary = br.tiers.map((tr) => tr.model).filter(Boolean).join(' · ');

  return v_flex().id(`orch-br-${br.id}`).w_full().min_w(0).rounded(7).overflow_hidden()
    .bg(t.raised).border(1).border_color(alpha(tone, br.disabled ? 0.5 : 0.42))
    .child(h_flex().w_full().min_w(0).px(8).py(6).gap(6).items_center().cursor_pointer()
      .hover((st) => st.bg(alpha(tone, 0.08)))
      .on_click((_ev, cx) => { view[brKey] = !expanded; cx.notify(); })
      .child(div().size(7).rounded(99).flex_shrink(0).bg(tone))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(h_flex().w_full().min_w(0).gap(5).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(10.5).font_semibold().text_color(tone).child(br.label))
          .when(br.activeCount > 0, (e) => e.child(
            div().px(5).py(1).rounded(99).flex_shrink(0).bg(alpha(sem.done, 0.2))
              .text_size(8.5).font_semibold().text_color(sem.done).child(`${br.activeCount} live`)
          ))
          .when(br.disabled, (e) => e.child(
            div().px(5).py(1).rounded(4).flex_shrink(0).bg(alpha(sem.blocked, 0.18))
              .text_size(8.5).font_semibold().text_color(sem.blocked).child('OFF')
          ))
          .when(!br.disabled && br.provider === 'codex' && !hasAnyCap, (e) => e.child(
            div().px(5).py(1).rounded(4).flex_shrink(0).bg(alpha(sem.done, 0.14))
              .text_size(8.5).font_semibold().text_color(sem.done).child('∞')
          )))
        .when(!expanded && Boolean(modelSummary), (e) => e.child(
          div().w_full().min_w(0).truncate().text_size(9.5).text_color(t.muted).child(`${modelSummary} (${roleCount})`)
        )))
      .child(uiIcon(expanded ? 'chevron-up' : 'chevron-down', 11, t.muted)))
    .when(expanded, (e) => e.child(
      v_flex().w_full().min_w(0).px(7).pb(7).gap(5)
        .children(br.tiers.map((tr) => renderTierBlock(tr, { tone, t, sem })))
    ));
};

export const renderOrchestrationGraphCard = (view, configData, insp, t, { defaultOpen = true, idPrefix = 'orch' } = {}) => {
  const graph = normalizeOrchestrationGraph(configData?.orchestrationGraph, insp);
  if (!graph) return null;
  const sem = semanticTokens(t);
  const openKey = `orchOpen_${idPrefix}`;
  const compactKey = `orchCompact_${idPrefix}`;
  const isOpen = view[openKey] != null ? Boolean(view[openKey]) : defaultOpen;
  const compactMode = Boolean(view[compactKey]);
  const spineColor = alpha(t.accent, 0.45);

  const rootTitle = graph.root.mode === 'orchestrator' && graph.root.planner
    ? `${graph.root.planner} → ${graph.root.executor || 'Executor'}`
    : graph.root.model;

  return v_flex().id(`${idPrefix}-graph-card`).w_full().min_w(0).p(9).gap(7).rounded(8)
    .bg(t.surface).border(1).border_color(alpha(t.accent, 0.45))
    .child(h_flex().w_full().min_w(0).gap(6).items_center()
      .child(h_flex().flex_1().min_w(0).gap(5).items_center().cursor_pointer()
        .on_click((_ev, cx) => { view[openKey] = !isOpen; cx.notify(); })
        .child(uiIcon('sparkles', 12, t.accent))
        .child(div().flex_1().min_w(0).truncate().text_size(11).font_semibold().text_color(t.foreground).child(
          insp?.provider === 'omo' ? 'OmO 오케스트레이션 (~/.omo)' : 'AGY + OmO 오케스트레이션'
        ))
        .when(graph.totalActive > 0, (e) => e.child(badge(`${graph.totalActive} live`, t, true))))
      .when(isOpen, (e) => e.child(
        h_flex().id(`${idPrefix}-compact-toggle`).px(6).py(2).rounded(5).cursor_pointer().flex_shrink(0)
          .bg(t.raised).border(1).border_color(t.border)
          .hover((st) => st.border_color(t.accent))
          .on_click((_ev, cx) => {
            const next = !compactMode;
            view[compactKey] = next;
            for (const br of graph.branches) delete view[`orchBr_${idPrefix}_${br.id}`];
            cx.notify();
          })
          .child(div().text_size(9).font_semibold().text_color(t.muted).child(compactMode ? '전체 펼침' : '요약 보기'))
      ))
      .child(h_flex().cursor_pointer().on_click((_ev, cx) => { view[openKey] = !isOpen; cx.notify(); })
        .child(uiIcon(isOpen ? 'chevron-up' : 'chevron-down', 11, t.muted))))
    .child(h_flex().w_full().min_w(0).gap(4).items_center().flex_wrap()
      .child(badge(`mode: ${graph.policy.sessionMode}`, t, true))
      .child(badge(graph.policy.routingStrategy, t, false))
      .when(Boolean(graph.policy.reasoningFloor && graph.policy.reasoningFloor !== 'none'), (e) => e.child(badge(`floor: ${graph.policy.reasoningFloor}`, t, false)))
      .children(graph.policy.disabledHarnesses.map((dh) =>
        div().px(5).py(1).rounded(4).bg(alpha(sem.blocked, 0.16)).text_size(9).font_semibold().text_color(sem.blocked).child(`${dh} OFF`)
      )))
    .when(isOpen, (e) => e.child(
      v_flex().w_full().min_w(0).p(8).rounded(8).bg(t.background).border(1).border_color(alpha(t.border, 0.75))
        .child(v_flex().w_full().min_w(0).px(9).py(7).gap(2).rounded(7)
          .bg(alpha(sem.done, 0.12)).border(1).border_color(alpha(sem.done, 0.55))
          .child(h_flex().gap(5).items_center()
            .child(div().size(7).rounded(99).bg(sem.done))
            .child(div().text_size(9).font_semibold().text_color(sem.done).child(`ROOT · ${graph.root.label}`)))
          .child(div().w_full().min_w(0).truncate().text_size(11.5).font_semibold().text_color(t.foreground).child(rootTitle)))
        .child(v_flex().w_full().min_w(0).pl(6).pt(2)
          .children(graph.branches.map((br, idx) => renderTreeRow({
            isLast: idx === graph.branches.length - 1,
            spineColor,
            child: renderBranchNode(br, { view, idPrefix, compactMode, t, sem }),
          }))))
    ));
};
