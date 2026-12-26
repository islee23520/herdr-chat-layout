import { PathBuilder, div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { settings } from 'herdr';
import { alpha, semanticTokens } from '../lib/format.js';
import { normalizeOrchestrationGraph } from '../lib/orchestration-graph.js';
import { badge, uiIcon } from './primitives.js';

const branchToneColor = (tone, t, sem) => {
  if (tone === 'carbon') return sem.laneColors?.[4] || '#c084fc';
  if (tone === 'codex') return sem.done;
  if (tone === 'neon') return t.accent;
  return sem.subtleText;
};

const renderTreeConnector = (canvasW, branchCount, t) => {
  if (!globalThis.window?.paint_path || branchCount <= 0) {
    return h_flex().w_full().justify_center().py(1).child(uiIcon('chevron-down', 11, t.accent));
  }
  const z = settings()?.zoom || 1;
  const h = 22;
  const midX = canvasW / 2;
  const cols = Math.min(2, branchCount);
  const targets = cols === 1 ? [midX] : [canvasW * 0.25, canvasW * 0.75];
  const paths = [];
  for (const tx of targets) {
    const pb = PathBuilder.stroke(1.5 * z).move_to(midX, 0).cubic_bezier_to(tx, h - 4, midX, h * 0.55, tx, h * 0.45).build();
    paths.push(globalThis.window.paint_path(pb, alpha(t.accent, 0.7)).absolute().top(0).left(0).size_full());
    const arr = PathBuilder.stroke(1.4 * z).move_to(tx - 3.5, h - 5).line_to(tx, h - 1).line_to(tx + 3.5, h - 5).build();
    paths.push(globalThis.window.paint_path(arr, alpha(t.accent, 0.7)).absolute().top(0).left(0).size_full());
  }
  return div().relative().w(canvasW).h(h).mx_auto().overflow_hidden().children(paths);
};

const renderBranchBox = (br, { t, sem }) => {
  const tone = br.disabled ? sem.blocked : branchToneColor(br.tone, t, sem);
  const hasAnyCap = br.tiers.some((tr) => tr.cap != null && tr.cap > 0);
  const fallbackNote = br.tiers.map((tr) => tr.fallback).find(Boolean);

  return v_flex().id(`orch-br-${br.id}`).flex_1().min_w(0).p(7).gap(5).rounded(8)
    .bg(t.raised).border(1).border_color(alpha(tone, br.disabled ? 0.55 : 0.45))
    .child(h_flex().w_full().min_w(0).gap(4).items_center()
      .child(div().size(6).rounded(99).flex_shrink(0).bg(tone))
      .child(div().flex_1().min_w(0).truncate().text_size(10).font_semibold().text_color(tone).child(br.label))
      .when(br.disabled, (e) => e.child(div().px(4).py(1).rounded(4).bg(alpha(sem.blocked, 0.18)).text_size(8.5).font_semibold().text_color(sem.blocked).child('OFF')))
      .when(!br.disabled && br.provider === 'codex' && !hasAnyCap, (e) => e.child(
        div().px(4).py(1).rounded(4).bg(alpha(sem.done, 0.14)).text_size(8.5).font_semibold().text_color(sem.done).child('∞')
      )))
    .children(br.tiers.map((tr) =>
      v_flex().id(`orch-tr-${tr.id}`).w_full().min_w(0).p(5).gap(3).rounded(6).bg(t.surface).border(1).border_color(alpha(t.border, 0.75))
        .child(h_flex().w_full().min_w(0).gap(4).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(9.5).font_semibold().text_color(t.foreground).child(tr.model))
          .when(tr.cap != null && tr.cap > 0, (e) => e.child(
            div().px(4).py(1).rounded(4).bg(alpha(sem.working, 0.18)).text_size(8.5).font_semibold().text_color(sem.working).child(`cap ${tr.cap}`)
          )))
        .child(h_flex().w_full().min_w(0).gap(3).flex_wrap().children(tr.roles.map((r) =>
          h_flex().px(5).py(1).rounded(4)
            .bg(r.active ? alpha(sem.done, 0.22) : t.raised)
            .border(1).border_color(r.active ? sem.done : alpha(t.border, 0.65))
            .text_size(8.5).font_medium().text_color(r.active ? sem.done : t.muted)
            .child(r.active ? `● ${r.name}` : r.name)
        )))
    ))
    .when(Boolean(fallbackNote?.model), (e) => e.child(
      h_flex().w_full().min_w(0).gap(4).items_center().pt(1)
        .child(div().text_size(8.5).text_color(sem.subtleText).child('┄┄'))
        .child(div().flex_1().min_w(0).truncate().text_size(8.5).text_color(sem.subtleText).child(`부재 시 → ${fallbackNote.model}`))
    ));
};

export const renderOrchestrationGraphCard = (view, configData, insp, t, { defaultOpen = true, idPrefix = 'orch' } = {}) => {
  const graph = normalizeOrchestrationGraph(configData?.orchestrationGraph, insp);
  if (!graph) return null;
  const sem = semanticTokens(t);
  const openKey = `orchOpen_${idPrefix}`;
  const isOpen = view[openKey] != null ? Boolean(view[openKey]) : defaultOpen;
  const canvasW = Math.min(520, Math.max(220, (view.rightSidebarWidth || 380) - 44));
  const twoCol = canvasW >= 320;
  const row1 = graph.branches.slice(0, 2);
  const row2 = graph.branches.slice(2, 4);

  const rootTitle = graph.root.mode === 'orchestrator' && graph.root.planner
    ? `${graph.root.planner} → ${graph.root.executor || 'Executor'}`
    : graph.root.model;

  return v_flex().id(`${idPrefix}-graph-card`).w_full().min_w(0).p(9).gap(6).rounded(8)
    .bg(t.surface).border(1).border_color(alpha(t.accent, 0.45))
    .child(h_flex().w_full().min_w(0).gap(5).items_center().cursor_pointer()
      .on_click((_ev, cx) => { view[openKey] = !isOpen; cx.notify(); })
      .child(uiIcon('sparkles', 12, t.accent))
      .child(div().flex_1().min_w(0).truncate().text_size(10.5).font_semibold().text_color(t.foreground).child('AGY + OmO 오케스트레이션 계층'))
      .when(graph.totalActive > 0, (e) => e.child(badge(`${graph.totalActive} live`, t, true)))
      .child(uiIcon(isOpen ? 'chevron-up' : 'chevron-down', 11, t.muted)))
    .child(h_flex().w_full().min_w(0).gap(4).items_center().flex_wrap()
      .child(badge(`mode: ${graph.policy.sessionMode}`, t, true))
      .child(badge(graph.policy.routingStrategy, t, false))
      .when(Boolean(graph.policy.reasoningFloor && graph.policy.reasoningFloor !== 'none'), (e) => e.child(badge(`floor: ${graph.policy.reasoningFloor}`, t, false)))
      .children(graph.policy.disabledHarnesses.map((dh) =>
        div().px(5).py(1).rounded(4).bg(alpha(sem.blocked, 0.16)).text_size(9).font_semibold().text_color(sem.blocked).child(`${dh} OFF`)
      )))
    .when(isOpen, (e) => e.child(
      v_flex().w_full().min_w(0).p(7).gap(2).rounded(8).bg(t.background).border(1).border_color(alpha(t.border, 0.75))
        .child(v_flex().w_full().min_w(0).px(8).py(6).gap(2).rounded(7)
          .bg(alpha(sem.done, 0.12)).border(1).border_color(alpha(sem.done, 0.55))
          .child(h_flex().gap(5).items_center()
            .child(div().size(6).rounded(99).bg(sem.done))
            .child(div().text_size(9).font_semibold().text_color(sem.done).child(`ROOT · ${graph.root.label}`)))
          .child(div().w_full().min_w(0).truncate().text_size(11).font_semibold().text_color(t.foreground).child(rootTitle)))
        .child(renderTreeConnector(canvasW, row1.length, t))
        .when(twoCol, (x) => x
          .child(h_flex().w_full().min_w(0).gap(6).items_stretch().children(row1.map((b) => renderBranchBox(b, { t, sem }))))
          .when(row2.length > 0, (y) => y
            .child(div().h(5))
            .child(h_flex().w_full().min_w(0).gap(6).items_stretch().children(row2.map((b) => renderBranchBox(b, { t, sem }))))))
        .when(!twoCol, (x) => x.child(
          v_flex().w_full().min_w(0).gap(6).children(graph.branches.map((b) => renderBranchBox(b, { t, sem })))
        ))
    ));
};
