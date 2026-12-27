import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { closeOverlay, layout, openOverlay, run, setShared, shared } from 'herdr';
import { publishSessionArtifacts } from '../lib/artifact-sync.js';
import { alpha, semanticTokens } from '../lib/format.js';
import { openRightPanel } from '../lib/right-drawer.js';
import { uiIcon } from './primitives.js';

export const renderPlanStrip = (ctx) => {
  const { view, t, target, nativeState } = ctx;
  if (!target || target.isDori || target.isRoom) return null;
  const todos = Array.isArray(nativeState?.todos) ? nativeState.todos : [];
  const total = nativeState?.todoTotal || todos.length;
  if (!total) return null;
  const done = nativeState?.todoDone ?? todos.filter((x) => x?.status === 'completed' || x?.done).length;
  const finished = done >= total;
  const current = todos.find((x) => x?.status === 'in_progress')
    || todos.find((x) => x?.status !== 'completed' && !x?.done)
    || null;
  const currentText = String(current?.title || current?.text || nativeState?.activeTodoPreview || '').trim();
  const sem = semanticTokens(t);
  const open = Boolean(view.planStripOpen);
  const barW = 54;
  const fillW = Math.max(done > 0 ? 4 : 0, Math.round((barW * Math.min(done, total)) / Math.max(1, total)));

  return v_flex().id('plan-strip-wrap').mx(18).mt(4).mb(2).rounded(9).overflow_hidden()
    .bg(t.surface).border(1).border_color(t.border)
    .when(open && todos.length > 0, (e) => e.child(
      v_flex().px(11).py(8).gap(4).border_b(1).border_color(alpha(t.border, 0.65))
        .children(todos.slice(0, 8).map((item, idx) => {
          const st = item?.status || (item?.done ? 'completed' : 'pending');
          const isDone = st === 'completed', isRun = st === 'in_progress';
          const ic = isDone ? 'circle-check' : (isRun ? 'circle-half' : 'circle');
          const col = isDone ? sem.done : (isRun ? t.accent : t.dim);
          return h_flex().id(`plan-step-${idx}`).gap(7).items_center().text_size(11.5)
            .child(uiIcon(ic, 11.5, col))
            .child(div().flex_1().min_w(0).truncate()
              .text_color(isDone ? t.dim : (isRun ? t.foreground : t.muted))
              .when(isRun, (x) => x.font_medium())
              .child(String(item?.title || item?.text || '')));
        }))
    ))
    .child(
      h_flex().id('plan-strip-head').h(28).px(10).gap(8).items_center().cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { cx.stop_propagation(); view.planStripOpen = !view.planStripOpen; cx.notify(); })
        .child(uiIcon(finished ? 'circle-check' : 'list-checks', 12, finished ? sem.done : t.accent))
        .child(div().flex_shrink(0).text_size(11).font_semibold().text_color(finished ? sem.done : t.muted)
          .child(finished ? `${total}/${total} 완료` : `${done}/${total}`))
        .child(div().flex_shrink(0).w(barW).h(4).rounded(2).bg(alpha(t.muted, 0.22)).overflow_hidden()
          .child(div().h_full().rounded(2).w(fillW).bg(finished ? sem.done : t.accent)))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.foreground)
          .child(finished ? '모든 작업 완료' : (currentText || '진행 중인 작업')))
        .child(h_flex().id('plan-strip-panel-btn').tooltip('우측 패널에서 전체 보기').h(20).px(5).rounded(4).items_center()
          .hover((s) => s.bg(t.raised))
          .on_click((_e, cx) => {
            cx.stop_propagation();
            publishSessionArtifacts(target, nativeState, { loading: false, guardCurrent: true });
            openRightPanel('todos', { shared, setShared, run, openOverlay, closeOverlay, layout });
            cx.notify();
          })
          .child(uiIcon('panel-right', 11, t.dim)))
        .child(uiIcon(open ? 'chevron-down' : 'chevron-up', 11, t.dim))
    );
};
