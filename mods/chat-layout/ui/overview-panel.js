import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { notify, run, setShared } from 'herdr';
import { buildOverviewSummary, isSectionCollapsed, toggleSectionCollapsed } from '../lib/overview-state.js';
import { ARTIFACT_KEY, SIDEBAR_PANEL_KEY } from '../lib/channels.js';
import { alpha, baseName, semanticTokens, todoGlyph } from '../lib/format.js';
import { isImgArt } from '../lib/media.js';
import { copyArtifactAddress } from '../lib/message-copy.js';
import { probeWorkspaceDags } from '../providers/tui-probes.js';
import { ensureAgentConfigLoaded } from './config-panel.js';
import { ensureWorkspaceDagsLoaded, renderOverviewDagCard } from './dag-panel.js';
import { ensureWorkspaceGitLoaded, renderOverviewGitCard } from './git-panel.js';
import { renderOrchestrationGraphCard } from './orchestration-graph.js';
import { personaAvatar } from './persona-avatar.js';
import { badge, dot, miniBtn, uiIcon } from './primitives.js';
import { ensureWorkerLoaded } from './swarm-worker-view.js';

const jumpBtn = (id, label, tab, t) =>
  miniBtn(id, h_flex().gap(3).items_center().child(label).child(uiIcon('chevron-right', 10, t.accent)), true, t, (_ev, nextCx) => {
    nextCx.stop_propagation?.();
    setShared(SIDEBAR_PANEL_KEY, tab);
    nextCx.notify();
  });

const secHeader = (view, secKey, collapsed, id, title, countLabel, jumpTab, jumpLabel, t, iconName = '') =>
  h_flex().id(`ov-sec-${secKey}`).w_full().min_w(0).gap(5).items_center().cursor_pointer()
    .on_click((_ev, nextCx) => { toggleSectionCollapsed(view, secKey); nextCx.notify(); })
    .child(uiIcon(collapsed ? 'chevron-right' : 'chevron-down', 11, t.muted))
    .when(Boolean(iconName), (e) => e.child(uiIcon(iconName, 12, t.accent)))
    .child(div().text_size(10).font_semibold().text_color(t.muted).child(title))
    .when(Boolean(countLabel), (e) => e.child(badge(countLabel, t, false)))
    .child(div().flex_1())
    .when(Boolean(jumpTab), (e) => e.child(jumpBtn(id, jumpLabel || '전체', jumpTab, t)));

const slimEmptyRow = (id, title, hint, jumpTab, jumpLabel, iconName, t, sem) =>
  h_flex().w_full().min_w(0).px(9).py(6).gap(6).items_center().rounded(8).bg(t.surface).border(1).border_color(t.border)
    .when(Boolean(iconName), (e) => e.child(uiIcon(iconName, 12, sem.subtleText)))
    .child(div().text_size(10).font_semibold().text_color(t.muted).child(title))
    .child(div().flex_1().min_w(0).truncate().text_size(10).text_color(sem.subtleText).child(hint))
    .when(Boolean(jumpTab), (e) => e.child(jumpBtn(id, jumpLabel, jumpTab, t)));

export const renderOverviewPanel = (view, insp, artItems, artFilter, t, query = '', cx = null) => {
  const sem = semanticTokens(t);
  const provider = String(insp?.provider || 'generic');
  const cfgKey = `${insp?.machine || 'local'}|${provider}|${insp?.address || ''}`;
  if (cx && provider !== 'generic' && (!view.configState || view.configState.key !== cfgKey)) {
    ensureAgentConfigLoaded(view, insp, cx, false);
  }
  if (cx && (insp?.cwd || insp?.folder)) {
    ensureWorkspaceGitLoaded(view, insp, cx, false);
  }
  if (cx && (insp?.cwd || insp?.folder || insp?.convId)) {
    ensureWorkspaceDagsLoaded(view, insp, probeWorkspaceDags, cx, false);
  }
  const summary = buildOverviewSummary({
    artItems, insp, query, artFilter,
    configFields: view.configState?.data?.fields || [],
    gitData: view.gitState?.data || null,
    dagData: view.dagState?.data || null,
  });
  const openWorkerInOverview = (w, nextCx) => {
    if (!w?.conversationId) return;
    view.subSelectedWorker = { ...w, _from: 'overview' };
    ensureWorkerLoaded(view, w, insp?.machine || null, nextCx, false);
    nextCx.notify();
  };

  const todosActive = Boolean(summary.todos.goal || summary.todos.plan || summary.todos.items.length > 0);
  const subsActive = summary.subagents.live.length > 0 || summary.subagents.recent.length > 0;
  const dagActive = Boolean(summary.dag.hasActivity || summary.swarm.state);
  const gitActive = Boolean(summary.git.isRepo);
  const artsActive = summary.artifacts.items.length > 0;

  const todosCollapsed = isSectionCollapsed(view, 'todos', summary.searching);
  const subsCollapsed = isSectionCollapsed(view, 'subs', summary.searching);
  const artsCollapsed = isSectionCollapsed(view, 'arts', summary.searching);

  const todosCard = summary.todos.visible
    ? (todosActive
      ? v_flex().w_full().min_w(0).overflow_hidden().p(9).gap(5).rounded(8).bg(t.surface).border(1).border_color(t.border)
          .child(secHeader(view, 'todos', todosCollapsed, 'ov-jump-todos', '목표 · 플랜 · TODO', summary.todos.allTotal > 0 ? `${summary.todos.done}/${summary.todos.allTotal}` : '', 'todos', 'Todo', t, 'list-checks'))
          .when(!todosCollapsed && Boolean(summary.todos.goal), (x) => x.child(
            h_flex().px(7).py(5).rounded(6).bg(alpha(t.accent, 0.12)).border(1).border_color(alpha(t.accent, 0.35)).gap(6).items_center()
              .child(badge(`GOAL ${summary.todos.goal.id}`, t, true))
              .child(div().flex_1().min_w(0).truncate().text_size(11).font_medium().text_color(t.foreground).child(summary.todos.goal.title))
              .child(div().text_size(9.5).text_color(t.muted).child(`${summary.todos.goal.done}/${summary.todos.goal.total}`))
          ))
          .when(!todosCollapsed && Boolean(summary.todos.plan), (x) => x.child(
            h_flex().px(7).py(4).rounded(6).bg(t.raised).border(1).border_color(alpha(t.border, 0.7)).gap(6).items_center()
              .child(badge('PLAN', t, false))
              .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.foreground).child(summary.todos.plan.name))
              .child(div().text_size(9.5).text_color(t.muted).child(`${summary.todos.plan.done}/${summary.todos.plan.total}`))
          ))
          .when(!todosCollapsed, (x) => x.children(summary.todos.items.map((it) => {
            const norm = it.status === 'completed' ? 'done' : it.status;
            const g = todoGlyph(norm, t);
            return h_flex().gap(7).items_start().px(7).py(4).rounded(5)
              .bg(norm === 'in_progress' ? alpha(sem.working, 0.12) : t.raised)
              .child(div().pt(1).flex_shrink(0).child(uiIcon(g.icon, 11, g.color)))
              .child(div().flex_1().min_w(0).text_size(10.5).text_color(norm === 'done' ? t.muted : t.foreground).child(it.title));
          })))
          .when(!todosCollapsed && summary.todos.total > summary.todos.items.length, (x) => x.child(
            jumpBtn('ov-more-todos', `+${summary.todos.total - summary.todos.items.length}개 더 보기`, 'todos', t).self_start()
          ))
      : slimEmptyRow('ov-jump-todos', '목표 · 플랜 · TODO', insp?.loading ? '불러오는 중…' : '항목 없음', 'todos', 'Todo', 'list-checks', t, sem))
    : null;

  const subsCard = summary.subagents.visible
    ? (subsActive
      ? v_flex().w_full().min_w(0).overflow_hidden().p(9).gap(5).rounded(8).bg(t.surface).border(1).border_color(t.border)
          .child(secHeader(view, 'subs', subsCollapsed, 'ov-jump-subs', '서브에이전트 & HC 레인', summary.subagents.allLiveTotal > 0 ? `${summary.subagents.allLiveTotal} live` : '', 'subagents', 'Sub', t, 'cpu'))
          .when(!subsCollapsed, (x) => x
            .children(summary.subagents.live.map((sub, i) => {
              const killKey = sub.address ? `ov-sub-${sub.address}` : '';
              const killing = killKey ? view.isConfirming(killKey) : false;
              const stDot = sub.status === 'working' ? 'working' : (sub.status === 'blocked' ? 'blocked' : (sub.status === 'done' ? 'done' : 'idle'));
              return h_flex().id(`ov-sub-${i}`).px(7).py(5).gap(6).items_center().rounded(6).bg(t.raised)
                .child(personaAvatar({ address: sub.address || sub.name, name: sub.name, colorIdx: i }, stDot, t, { size: 22, showTool: false, bgCutout: t.raised }))
                .child(badge(sub.kind === 'swarm' ? 'SWARM' : (sub.kind === 'hc' ? 'HC' : 'AGENT'), t, sub.kind === 'swarm'))
                .child(div().flex_1().min_w(0).truncate().text_size(10.5).font_medium().text_color(t.foreground).child(sub.name))
                .when(Boolean(sub.address), (el) => el
                  .child(badge(sub.address, t, false))
                  .child(h_flex().id(`ov-peek-${sub.address}`).size(20).rounded(4).cursor_pointer().items_center().justify_center()
                    .hover((s) => s.bg(t.hover)).on_click(() => run('terminal.peek', { terminal: sub.address }))
                    .child(uiIcon('corner-up-right', 11, t.muted)))
                  .child(h_flex().id(`ov-kill-${sub.address}`).h(20).px(4).rounded(4).cursor_pointer().items_center().justify_center().text_size(9.5)
                    .text_color(killing ? sem.blocked : t.muted).hover((s) => s.bg(alpha(sem.blocked, 0.2)).text_color(sem.blocked))
                    .on_click((_ev, nextCx) => { nextCx.stop_propagation(); view.requestClose(killKey, () => run('terminal.kill', { terminal: sub.address }), nextCx); })
                    .child(killing ? '종료?' : uiIcon('x', 11, t.muted))));
            }))
            .children(summary.subagents.recent.map((h, i) =>
              h_flex().id(`ov-hist-${i}`).px(7).py(4).gap(5).items_center().rounded(5).bg(alpha(t.raised, 0.7))
                .when(Boolean(h.conversationId), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_ev, nextCx) => openWorkerInOverview(h, nextCx)))
                .child(badge(h.role || 'sub', t, false))
                .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.muted).child(h.name))
                .when(Boolean(h.conversationId), (el) => el.child(
                  h_flex().gap(2).items_center().text_size(9.5).text_color(t.accent).child(uiIcon('corner-up-right', 10, t.accent)).child('기록')
                ))
            ))
            .when(summary.subagents.liveTotal > summary.subagents.live.length || summary.subagents.recentTotal > summary.subagents.recent.length, (el) => el.child(
              jumpBtn('ov-more-subs', '전체 서브에이전트 보기', 'subagents', t).self_start()
            )))
      : slimEmptyRow('ov-jump-subs', '서브에이전트 & HC 레인', '활성 없음', 'subagents', 'Sub', 'cpu', t, sem))
    : null;

  const dagCard = (summary.dag.visible || summary.swarm.visible)
    ? (dagActive
      ? renderOverviewDagCard(view, summary.dag, summary.swarm, insp, t, openWorkerInOverview, summary.searching)
      : slimEmptyRow('ov-jump-dag', 'SWARM × DAG', '활성 없음', 'dag', 'DAG', 'sparkles', t, sem))
    : null;

  const gitCard = summary.git.visible
    ? (gitActive
      ? renderOverviewGitCard(view, summary.git, t, summary.searching)
      : slimEmptyRow('ov-jump-git', 'GIT', view.gitState?.loading ? '불러오는 중…' : '저장소 아님', 'git', 'Git', 'git-branch', t, sem))
    : null;

  const artsCard = summary.artifacts.visible
    ? (artsActive
      ? v_flex().w_full().min_w(0).overflow_hidden().p(9).gap(4).rounded(8).bg(t.surface).border(1).border_color(t.border)
          .child(secHeader(view, 'arts', artsCollapsed, 'ov-jump-arts', '아티팩트 & 이미지', `${summary.artifacts.total}`, 'artifacts', 'Art', t, 'file-text'))
          .when(!artsCollapsed, (x) => x
            .children(summary.artifacts.items.map((item, idx) => {
              const img = isImgArt(item);
              const copied = view.copiedId === `ov-art-cp-${idx}`;
              return h_flex().id(`ov-art-${idx}`).px(7).py(5).gap(6).items_center().rounded(6).cursor_pointer()
                .bg(t.raised).border(1).border_color('#00000000')
                .hover((s) => s.bg(t.hover).border_color(t.accent))
                .on_click((_ev, nextCx) => {
                  view.viewerZoom = 1;
                  if (insp?.address) view.selectedBySession?.set(insp.address, item.path);
                  const cached = img ? view.imgCache?.get?.(`${insp?.machine ? 'remote' : 'local'}|${insp?.machine || ''}|${item.path}`) : null;
                  view.openArtifactViewer({
                    path: item.path, name: item.name, kind: item.kind || (img ? 'image' : ''),
                    session: insp?.address || '', machine: insp?.machine || null,
                    rel: cached?.status === 'ready' ? cached.rel : '',
                  });
                  nextCx.notify();
                })
                .child(uiIcon(img ? 'image' : 'file-text', 12, img ? t.accent : t.muted))
                .child(div().flex_1().min_w(0).truncate().text_size(10.5).font_medium().text_color(t.foreground).child(item.name || baseName(item.path)))
                .child(h_flex().id(`ov-art-cp-${idx}`).size(20).rounded(4).items_center().justify_center()
                  .hover((s) => s.bg(t.selected))
                  .on_click((_ev, nextCx) => { nextCx.stop_propagation(); copyArtifactAddress(view, `ov-art-cp-${idx}`, item.path, nextCx, notify); })
                  .child(uiIcon(copied ? 'check' : 'copy', 11, copied ? sem.done : t.muted)))
                .child(h_flex().id(`ov-art-pop-${idx}`).size(20).rounded(4).items_center().justify_center()
                  .hover((s) => s.bg(t.selected))
                  .on_click((_ev, nextCx) => {
                    nextCx.stop_propagation();
                    const cached = img ? view.imgCache?.get?.(`${insp?.machine ? 'remote' : 'local'}|${insp?.machine || ''}|${item.path}`) : null;
                    view.openArtifactViewer({
                      path: item.path, name: item.name, kind: item.kind || (img ? 'image' : ''),
                      session: insp?.address || '', machine: insp?.machine || null,
                      rel: cached?.status === 'ready' ? cached.rel : '',
                    });
                    nextCx.notify();
                  }).child(uiIcon('maximize', 11, t.muted)));
            }))
            .when(summary.artifacts.total > summary.artifacts.items.length, (el) => el.child(
              jumpBtn('ov-more-arts', `전체 아티팩트 ${summary.artifacts.total}개 보기`, 'artifacts', t).self_start()
            )))
      : slimEmptyRow('ov-jump-arts', '아티팩트 & 이미지', '항목 없음', 'artifacts', 'Art', 'file-text', t, sem))
    : null;

  const sections = [
    { active: subsActive, el: subsCard },
    { active: dagActive, el: dagCard },
    { active: todosActive, el: todosCard },
    { active: gitActive, el: gitCard },
    { active: artsActive, el: artsCard },
  ].filter((s) => Boolean(s.el));
  const ordered = [...sections.filter((s) => s.active), ...sections.filter((s) => !s.active)].map((s) => s.el);

  const orchCard = (provider === 'agy' || provider === 'omo' || view.configState?.data?.orchestrationGraph)
    ? renderOrchestrationGraphCard(view, view.configState?.data, insp, t, { defaultOpen: true, idPrefix: 'ov-orch' })
    : null;
  return v_flex().w_full().min_w(0).p(10).gap(8)
    .when(Boolean(orchCard), (e) => e.child(orchCard))
    .when(!summary.hasAnyMatch, (e) => e.child(
      div().p(10).rounded(7).bg(t.surface).border(1).border_color(t.border).text_size(11).text_color(sem.subtleText)
        .child('검색 결과가 없습니다. (Diff는 Git 탭, 모델·권한은 설정 탭에서 확인하세요)')
    ))
    .children(ordered);
};
