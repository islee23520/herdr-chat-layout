import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { closeOverlay, hc, layout, notify, openOverlay, run, setShared, settings, shared } from 'herdr';
import { sendLiveKey } from '../lib/answer-dispatch.js';
import { publishSessionArtifacts } from '../lib/artifact-sync.js';
import { INSPECTOR_DATA_KEY, SIDEBAR_PANEL_KEY } from '../lib/channels.js';
import { alpha, ctxColor, quotaColor, semanticTokens } from '../lib/format.js';
import { openRightPanel } from '../lib/right-drawer.js';
import { syncMeasuredWidth } from '../lib/sidebar-groups.js';
import {
  estimateChipWidth, filterStatuslineQuotas, fitStatusChips, resolveComplementaryStatuslinePrefs,
} from '../lib/statusline-prefs.js';
import { uiIcon } from './primitives.js';

const openRightTab = (target, st, tab, cx) => {
  publishSessionArtifacts(target, st, { loading: false, guardCurrent: true });
  openRightPanel(tab, { shared, setShared, run, openOverlay, closeOverlay, layout });
  cx.notify();
};

const statusChip = (t, { id = null, bg = null, clickable = false, onClick = null } = {}) => {
  let el = h_flex().h(20).px(5).gap(3).rounded(4).flex_shrink(0).items_center()
    .bg(bg || '#00000000');
  if (id) el = el.id(id);
  if (clickable && typeof onClick === 'function') {
    el = el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(onClick);
  }
  return el;
};

export const renderStatusInspector = (ctx) => {
  const { view, t, target, provider, nativeState, isTerminalBar = false } = ctx;
  const sem = semanticTokens(t);
  const onResize = (sz, nextCx) => syncMeasuredWidth(view, 'statusBarWidth', sz?.width, settings()?.zoom, nextCx);
  if (target?.isDori) return isTerminalBar ? div().size_full().bg(t.chrome).border_t(1).border_color(t.border).on_size_change(onResize) : null;
  if (target?.isRoom) {
    return v_flex().w_full().min_w(0).when(isTerminalBar, (e) => e.h_full()).when(!isTerminalBar, (e) => e.h(32))
      .justify_center().overflow_hidden().flex_shrink(0).border_t(1).border_color(t.border).bg(t.chrome).on_size_change(onResize)
      .child(h_flex().w_full().min_w(0).px(12).gap(6).items_center().overflow_hidden()
        .child(uiIcon('message', 11, t.accent))
        .child(div().text_size(10.5).font_semibold().text_color(t.foreground).flex_shrink(0).child(`# ${target.spaceName || ''} 채널`))
        .child(statusChip(t).child(div().text_size(9.5).text_color(t.muted).child(`${target.memberCount || 0}명 참여`)))
        .when((target.workingCount || 0) > 0, (e) => e.child(statusChip(t, { bg: alpha(sem.working, 0.16) }).child(div().text_size(9.5).font_semibold().text_color(sem.working).child(`응답 중 ${target.workingCount}`))))
        .when((target.blockedCount || 0) > 0, (e) => e.child(statusChip(t, { bg: alpha(sem.blocked, 0.16) }).child(div().text_size(9.5).font_semibold().text_color(sem.blocked).child(`대기 ${target.blockedCount}`))))
        .child(div().flex_1().min_w(0))
        .child(div().min_w(0).truncate().text_size(9.5).text_color(t.dim).child('@이름 또는 To 바로 개별 세션 통신')));
  }
  const sharedInsp = (!nativeState && target?.address)
    ? (shared(INSPECTOR_DATA_KEY)?.address === target.address ? shared(INSPECTOR_DATA_KEY) : null)
    : null;
  const effState = nativeState || sharedInsp;
  const effProvider = effState?.provider || provider;
  if (!target || (effProvider === 'generic' && !effState)) {
    return isTerminalBar
      ? h_flex().size_full().px(12).items_center().overflow_x_hidden().border_t(1).border_color(t.border).bg(t.chrome)
          .on_size_change(onResize)
          .child(div().truncate().text_size(10).text_color(sem.subtleText).child(target ? `${target.name || 'Terminal'} · ${target.address || ''}${target.folder ? ` · ${target.folder}` : ''}` : '활성 터미널 없음'))
      : null;
  }
  const st = effState || {
    provider: effProvider, model: '', cycleMode: '', ctxPct: null, quotas: [], statuslinePrefs: null,
    keywords: [], ulwArmed: false, mem: null, goal: null, plan: null, dags: [], todos: [],
    todoDone: 0, todoTotal: 0, liveSubagents: [], hcLanes: [], recentSubagents: [], artifacts: [], activeTodoPreview: '',
  };
  const prefs = resolveComplementaryStatuslinePrefs(st.statuslinePrefs, { isTerminalBar, model: st.model, overrideDedupe: view.statusDedupeOverride ?? null });
  const visibleQuotas = filterStatuslineQuotas(st.quotas || [], prefs);
  const interactive = Boolean(target.address && !target.isDori);
  const items = [];

  if (st.model) {
    items.push({
      id: 'model', priority: 1, width: estimateChipWidth(st.model, 16),
      render: () => statusChip(t, {
        id: 'insp-model-btn', clickable: interactive,
        onClick: (_e, cx) => { cx.stop_propagation(); openRightTab(target, st, 'config', cx); },
      }).child(div().text_size(10).font_medium().text_color(t.foreground).child(st.model)),
    });
  }
  if (st.cycleMode) {
    items.push({
      id: 'mode', priority: 1, width: estimateChipWidth(st.cycleMode, 16),
      render: () => statusChip(t, {
        id: 'insp-mode-btn', clickable: interactive,
        onClick: (_e, cx) => {
          cx.stop_propagation();
          sendLiveKey(target, ['shift-tab'], view, cx, { hc, notify });
          cx.timer.after(650, (nextCx) => view.refreshNative(nextCx, target, false, true));
        },
      }).child(div().text_size(9.5).font_medium().text_color(t.muted).child(st.cycleMode)),
    });
  }
  if (prefs.show_ctx && st.ctxPct != null) {
    const cc = ctxColor(st.ctxPct, t);
    items.push({
      id: 'ctx', priority: 1, width: estimateChipWidth(`Ctx ${st.ctxPct}%`, 18),
      render: () => statusChip(t, { bg: alpha(cc, 0.16) })
        .child(div().text_size(9.5).text_color(t.muted).child('Ctx'))
        .child(div().text_size(9.5).font_semibold().text_color(cc).child(`${st.ctxPct}%`)),
    });
  }
  for (const q of visibleQuotas.slice(0, 4)) {
    const baseTxt = `${q.label} ${q.pct}%`;
    const compactWidth = estimateChipWidth(baseTxt, 18);
    const fullWidth = q.reset ? estimateChipWidth(`${baseTxt} ${q.reset}`, 22) : compactWidth;
    items.push({
      id: `quota:${q.label}`, priority: 2, width: fullWidth, compactWidth,
      render: (compact) => statusChip(t)
        .child(div().text_size(9.5).text_color(t.muted).child(q.label))
        .child(div().text_size(9.5).font_semibold().text_color(quotaColor(q.pct, t)).child(`${q.pct}%`))
        .when(Boolean(q.reset && !compact), (e) => e.child(div().text_size(9).text_color(sem.subtleText).child(q.reset))),
    });
  }
  if (prefs.show_omo) {
    if (st.ulwArmed || (st.keywords || []).some((k) => /ULW/i.test(k))) {
      items.push({
        id: 'ulw', priority: 3, width: estimateChipWidth('ULW', 28),
        render: () => statusChip(t, { bg: alpha(sem.working, 0.16) })
          .child(uiIcon('sparkles', 10, sem.working))
          .child(div().text_size(9.5).font_semibold().text_color(sem.working).child('ULW')),
      });
    }
    if (st.swarm?.counts) {
      const working = (st.swarm.counts.working || 0) > 0;
      const txt = `swarm ${st.swarm.counts.working || 0}w/${st.swarm.counts.live || 0}a`;
      items.push({
        id: 'swarm', priority: 3, width: estimateChipWidth(txt, 16),
        render: () => statusChip(t, {
          id: 'insp-swarm-pill', bg: working ? alpha(t.accent, 0.18) : t.raised, clickable: true,
          onClick: (_e, cx) => { cx.stop_propagation(); openRightTab(target, st, 'dag', cx); },
        }).child(div().text_size(9.5).font_medium().text_color(working ? t.accent : t.muted).child(txt)),
      });
    }
    if (st.goal) {
      const txt = `goal ${st.goal.id} ${st.goal.done}/${st.goal.total}`;
      items.push({
        id: 'goal', priority: 3, width: estimateChipWidth(txt, 16),
        render: () => statusChip(t, {
          id: 'insp-goal-pill', bg: alpha(t.accent, 0.18), clickable: true,
          onClick: (_e, cx) => { cx.stop_propagation(); openRightTab(target, st, 'todos', cx); },
        }).child(div().text_size(9.5).font_medium().text_color(t.accent).child(txt)),
      });
    }
    if (st.plan) {
      const txt = `plan ${st.plan.done}/${st.plan.total}`;
      items.push({
        id: 'plan', priority: 3, width: estimateChipWidth(txt, 16),
        render: () => statusChip(t, {
          id: 'insp-plan-pill', clickable: true,
          onClick: (_e, cx) => { cx.stop_propagation(); openRightTab(target, st, 'todos', cx); },
        }).child(div().text_size(9.5).font_medium().text_color(t.muted).child(txt)),
      });
    }
    if (st.dags?.length) {
      const running = st.dags.some((d) => (d?.running || 0) > 0);
      const txt = `dag ${st.dags.length}`;
      items.push({
        id: 'dag', priority: 3, width: estimateChipWidth(txt, 16),
        render: () => statusChip(t, {
          id: 'insp-dag-pill', bg: running ? alpha(t.accent, 0.18) : t.raised, clickable: true,
          onClick: (_e, cx) => { cx.stop_propagation(); openRightTab(target, st, 'dag', cx); },
        }).child(div().text_size(9.5).font_medium().text_color(running ? t.accent : t.muted).child(txt)),
      });
    }
  }
  if (prefs.show_mem && st.mem) {
    const txt = `mem:${st.mem.name} ${st.mem.age}${st.mem.kibitz ? ` k:${st.mem.kibitz}` : ''}`;
    items.push({
      id: 'mem', priority: 4, width: estimateChipWidth(txt, 16),
      render: () => statusChip(t)
        .child(div().text_size(9.5).font_medium().text_color(t.muted).child(txt)),
    });
  }
  const hasTodo = Boolean(st.activeTodoPreview);
  const previewText = hasTodo ? st.activeTodoPreview : (st.swarm?.goal?.title || '');
  if (previewText) {
    items.push({
      id: 'preview', priority: 4, width: Math.min(180, Math.max(96, estimateChipWidth(previewText, 24))),
      render: () => h_flex().flex_1().min_w(60).overflow_hidden().items_center().gap(4).pl(4)
        .child(uiIcon(hasTodo ? 'list-checks' : 'sparkles', 10, hasTodo ? sem.working : t.accent))
        .child(div().min_w(0).truncate().text_size(10).text_color(t.muted).child(previewText)),
    });
  }
  const hasNativeOverlap = isTerminalBar && prefs.nativeUsageIndicators.length > 0;
  if (hasNativeOverlap) {
    const dedupeOn = view.statusDedupeOverride == null ? prefs.dedupe_native : Boolean(view.statusDedupeOverride);
    const lbl = dedupeOn ? '보완' : '전체';
    items.push({
      id: 'dedupe-toggle', priority: 2, width: estimateChipWidth(lbl, 22),
      render: () => statusChip(t, {
        id: 'insp-dedupe-toggle', bg: dedupeOn ? alpha(t.accent, 0.16) : t.raised, clickable: true,
        onClick: (_e, cx) => { cx.stop_propagation(); view.statusDedupeOverride = !dedupeOn; cx.notify(); },
      }).child(div().text_size(9.5).font_semibold().text_color(dedupeOn ? t.accent : t.muted).child(lbl)),
    });
  }
  if (items.length === 0) {
    return isTerminalBar ? div().size_full().bg(t.chrome).border_t(1).border_color(t.border).on_size_change(onResize) : null;
  }
  const measuredW = view?.statusBarWidth || view?.feedWidth || 540;
  const { visible, overflowCount } = fitStatusChips(items, Math.max(80, measuredW - 28));

  return v_flex().w_full().min_w(0).when(isTerminalBar, (e) => e.h_full()).when(!isTerminalBar, (e) => e.h(32))
    .justify_center().overflow_hidden().flex_shrink(0).border_t(1).border_color(t.border).bg(t.chrome)
    .on_size_change(onResize)
    .child(h_flex().w_full().min_w(0).px(12).gap(5).items_center().overflow_hidden()
      .children(visible.map((it) => it.render(Boolean(it.compact))))
      .when(overflowCount > 0, (e) => e.child(
        statusChip(t, {
          id: 'insp-overflow-pill', clickable: true,
          onClick: (_e, cx) => { cx.stop_propagation(); openRightTab(target, st, 'overview', cx); },
        }).child(div().text_size(9.5).font_semibold().text_color(t.muted).child(`+${overflowCount}`))
      )));
};
