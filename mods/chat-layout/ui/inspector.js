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
  compactModelLabel, estimateChipWidth, filterStatuslineQuotas, fitStatusChips,
  formatQuotaLabel, resolveComplementaryStatuslinePrefs, sanitizeStatusText,
} from '../lib/statusline-prefs.js';
import { dot, uiIcon } from './primitives.js';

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
  const cleanModel = sanitizeStatusText(st.model);
  const cleanMode = sanitizeStatusText(st.cycleMode);
  const items = [];

  if (cleanModel) {
    const shortModel = compactModelLabel(cleanModel);
    items.push({
      id: 'model', label: cleanModel, priority: 1,
      width: estimateChipWidth(cleanModel, 22),
      compactWidth: shortModel !== cleanModel ? estimateChipWidth(shortModel, 22) : undefined,
      render: (compact) => statusChip(t, {
        id: 'insp-model-btn', clickable: interactive,
        onClick: (_e, cx) => { cx.stop_propagation(); openRightTab(target, st, 'config', cx); },
      })
        .child(dot(target?.status || 'idle', t))
        .child(div().text_size(10).font_semibold().text_color(t.foreground).child(compact ? shortModel : cleanModel)),
    });
  }
  if (cleanMode) {
    items.push({
      id: 'mode', label: cleanMode, priority: 1, width: estimateChipWidth(cleanMode, 14),
      render: () => statusChip(t, {
        id: 'insp-mode-btn', bg: alpha(t.raised, 0.85), clickable: interactive,
        onClick: (_e, cx) => {
          cx.stop_propagation();
          sendLiveKey(target, ['shift-tab'], view, cx, { hc, notify });
          cx.timer.after(650, (nextCx) => view.refreshNative(nextCx, target, false, true));
        },
      }).child(div().text_size(9.5).font_medium().text_color(t.muted).child(cleanMode)),
    });
  }
  if (prefs.show_ctx && st.ctxPct != null) {
    const pct = Math.max(0, Math.min(100, Math.round(Number(st.ctxPct) || 0)));
    const cc = ctxColor(pct, t);
    const fillW = Math.max(2, Math.round((pct / 100) * 20));
    items.push({
      id: 'ctx', label: `Ctx ${pct}%`, priority: 1, width: estimateChipWidth(`Ctx ${pct}%`, 36),
      compactWidth: estimateChipWidth(`Ctx ${pct}%`, 14),
      render: (compact) => statusChip(t, { bg: alpha(cc, 0.16) })
        .child(div().text_size(9.5).text_color(t.muted).child('Ctx'))
        .child(div().text_size(9.5).font_semibold().text_color(cc).child(`${pct}%`))
        .when(!compact, (e) => e.child(
          div().w(20).h(4).rounded(2).bg(alpha(t.border, 0.7)).overflow_hidden().flex_shrink(0)
            .child(div().w(fillW).h(4).rounded(2).bg(cc))
        )),
    });
  }
  for (const q of visibleQuotas.slice(0, 4)) {
    const qLabel = formatQuotaLabel(q.label);
    const baseTxt = `${qLabel} ${q.pct}%`;
    const compactWidth = estimateChipWidth(baseTxt, 12);
    const fullWidth = q.reset ? estimateChipWidth(`${baseTxt} ${q.reset}`, 16) : compactWidth;
    items.push({
      id: `quota:${qLabel}`, label: q.reset ? `${baseTxt} ${q.reset}` : baseTxt, priority: 2, width: fullWidth, compactWidth,
      render: (compact) => statusChip(t)
        .child(div().text_size(9.5).text_color(t.muted).child(qLabel))
        .child(div().text_size(9.5).font_semibold().text_color(quotaColor(q.pct, t)).child(`${q.pct}%`))
        .when(Boolean(q.reset && !compact), (e) => e.child(div().text_size(9).text_color(sem.subtleText).child(q.reset))),
    });
  }
  const showRightOpsInline = isTerminalBar || Boolean(ctx.artifactHidden);
  if (prefs.show_omo && showRightOpsInline) {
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
  if (prefs.show_mem && st.mem && showRightOpsInline) {
    const txt = `mem:${st.mem.name} ${st.mem.age}${st.mem.kibitz ? ` k:${st.mem.kibitz}` : ''}`;
    const shortTxt = `mem:${st.mem.age}`;
    items.push({
      id: 'mem', label: txt, priority: 4,
      width: estimateChipWidth(txt, 12),
      compactWidth: estimateChipWidth(shortTxt, 12),
      render: (compact) => statusChip(t)
        .child(div().text_size(9.5).font_medium().text_color(t.dim).child(compact ? shortTxt : txt)),
    });
  }
  if (!isTerminalBar && target?.branch) {
    items.push({
      id: 'branch', label: target.branch, priority: 2, width: estimateChipWidth(target.branch, 20),
      render: () => statusChip(t, {
        id: 'insp-branch-pill', clickable: true,
        onClick: (_e, cx) => { cx.stop_propagation(); openRightTab(target, st, 'git', cx); },
      })
        .child(uiIcon('git-branch', 10, t.dim))
        .child(div().text_size(9.5).text_color(t.muted).child(target.branch)),
    });
  }
  const hasTodo = Boolean(st.activeTodoPreview);
  const previewText = isTerminalBar ? sanitizeStatusText(hasTodo ? st.activeTodoPreview : (st.swarm?.goal?.title || '')) : '';
  if (previewText) {
    items.push({
      id: 'preview', label: previewText, priority: 4,
      width: Math.min(150, Math.max(76, estimateChipWidth(previewText, 18))),
      compactWidth: 76,
      render: () => h_flex().flex_1().min_w(54).overflow_hidden().items_center().gap(4).pl(4)
        .child(uiIcon(hasTodo ? 'list-checks' : 'sparkles', 10, hasTodo ? sem.working : t.accent))
        .child(div().min_w(0).truncate().text_size(9.5).text_color(t.muted).child(previewText)),
    });
  }
  const hasNativeOverlap = isTerminalBar && prefs.nativeUsageIndicators.length > 0;
  if (hasNativeOverlap) {
    const dedupeOn = view.statusDedupeOverride == null ? prefs.dedupe_native : Boolean(view.statusDedupeOverride);
    const lbl = dedupeOn ? '보완' : '전체';
    items.push({
      id: 'dedupe-toggle', label: lbl, priority: 2, width: estimateChipWidth(lbl, 16),
      render: () => statusChip(t, {
        id: 'insp-dedupe-toggle', bg: dedupeOn ? alpha(t.accent, 0.16) : t.raised, clickable: true,
        onClick: (_e, cx) => { cx.stop_propagation(); view.statusDedupeOverride = !dedupeOn; cx.notify(); },
      }).child(div().text_size(9.5).font_semibold().text_color(dedupeOn ? t.accent : t.muted).child(lbl)),
    });
  }
  if (items.length === 0) {
    return isTerminalBar ? div().size_full().bg(t.chrome).border_t(1).border_color(t.border).on_size_change(onResize) : null;
  }
  if (!isTerminalBar) {
    return v_flex().w_full().min_w(0).py(5).px(10).flex_shrink(0).border_t(1).border_color(t.border).bg(t.chrome)
      .on_size_change(onResize)
      .child(h_flex().w_full().min_w(0).flex_wrap().gap(5).items_center()
        .children(items.map((it) => it.render(false))));
  }
  const measuredW = view?.statusBarWidth || view?.feedWidth || 540;
  const { visible, overflowCount } = fitStatusChips(items, Math.max(80, measuredW - 24));
  const visIds = new Set(visible.map((v) => v.id));
  const hiddenTip = overflowCount > 0
    ? `추가 항목: ${items.filter((it) => !visIds.has(it.id)).map((it) => it.label || it.id).join(' · ')} (클릭해 개요 열기)`
    : '';

  return v_flex().w_full().min_w(0).h_full()
    .justify_center().overflow_hidden().flex_shrink(0).border_t(1).border_color(t.border).bg(t.chrome)
    .on_size_change(onResize)
    .child(h_flex().w_full().min_w(0).px(10).gap(5).items_center().overflow_hidden()
      .children(visible.map((it) => it.render(Boolean(it.compact))))
      .when(overflowCount > 0, (e) => e.child(
        statusChip(t, {
          id: 'insp-overflow-pill', bg: t.raised, clickable: true,
          onClick: (_e, cx) => { cx.stop_propagation(); openRightTab(target, st, 'overview', cx); },
        }).tooltip(hiddenTip).child(div().text_size(9.5).font_semibold().text_color(t.muted).child(`+${overflowCount}`))
      )));
};
