import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { agents, panes, run, setShared, shared, spaces } from 'herdr';
import { SIDEBAR_PANEL_KEY, SIDEBAR_STATE_KEY, TARGET_KEY, WORKSPACE_SYNC_KEY } from '../lib/channels.js';
import { alpha, semanticTokens } from '../lib/format.js';
import { formatAheadBehind } from '../lib/git-graph-labels.js';
import {
  filterGitCommits, filterGitIssues, filterGitPullRequests, filterGitWorktrees,
} from '../lib/git-state.js';
import { copyTextToClipboard } from '../lib/message-copy.js';
import { claimSync, findWorktreeLive, isWorktreeArchived, toggleWorktreeArchive } from '../lib/workspace-sync.js';
import { isSectionCollapsed, toggleSectionCollapsed } from '../lib/overview-state.js';
import { persistSidebarState } from '../lib/sidebar-archive.js';
import { saveSidebarState } from './sidebar-projects.js';
import { probeWorkspaceGit } from '../providers/tui-probes.js';
import { renderDiffPanel } from './diff-panel.js';
import { ensureGitGraphPrefs, renderVectorGitGraphView } from './git-graph-table.js';
import { badge, chipBtn, miniBtn, quoteToChat, reloadBtn, uiIcon } from './primitives.js';

export const ensureWorkspaceGitLoaded = (view, insp, cx, force = false) => {
  const cwd = String(insp?.cwd || insp?.folder || '').trim();
  const machine = insp?.machine || null;
  const prefs = ensureGitGraphPrefs(view);
  const baseKey = `${machine || 'local'}|${cwd}`;
  const st = view.gitState || (view.gitState = {
    key: '', baseKey: '', openedSubRepo: '', targetCwd: '', loading: false, data: null, error: null,
    commitSha: '', selectedCommit: null, fileDiff: null, commitDetail: null, commitLoading: false,
  });
  if (st.baseKey && st.baseKey !== baseKey) {
    st.openedSubRepo = '';
    st.commitSha = ''; st.selectedCommit = null; st.fileDiff = null; st.commitDetail = null;
  }
  st.baseKey = baseKey;
  const openedSubRepo = st.openedSubRepo || '';
  const targetCwd = openedSubRepo || cwd;
  const key = `${baseKey}|${openedSubRepo}|${prefs.allBranches ? 1 : 0}|${prefs.showRemotes ? 1 : 0}|${prefs.scanDepth}|${prefs.showTags ? 1 : 0}`;
  if (!targetCwd) {
    st.key = key; st.loading = false; st.data = null; st.error = '작업 디렉터리 정보가 없습니다.';
    return st;
  }
  const sync = shared(WORKSPACE_SYNC_KEY);
  let silent = false;
  if (!force && st.key === key && (st.loading || st.data || st.error)) {
    // The overview probe calls GitHub, so automatic refreshes are spaced out.
    const claim = claimSync(st, sync, insp, 15000, 180000);
    if (claim !== true) {
      if (claim > 0 && !st.deferred) {
        st.deferred = true;
        cx.timer?.after?.(claim, (ncx) => { st.deferred = false; ncx.notify(); });
      } return st;
    }
    silent = true;
  }
  const repoChanged = Boolean(st.targetCwd && st.targetCwd !== targetCwd);
  const seq = st.seq = (st.seq || 0) + 1;
  st.key = key; st.targetCwd = targetCwd; st.refreshing = silent; st.loading = !silent;
  if (!silent) { st.error = null; st.syncRev = sync?.rev || 0; }
  if (force || repoChanged) {
    st.commitSha = ''; st.selectedCommit = null; st.fileDiff = null; st.commitDetail = null;
  }
  const probeOpts = {
    scope: prefs.allBranches ? 'all' : 'current',
    remotes: prefs.showRemotes ? '1' : '0',
    depth: prefs.scanDepth,
    tags: prefs.showTags ? '1' : '0',
  };
  cx.spawn(async (nextCx) => {
    try {
      const data = await probeWorkspaceGit(targetCwd, machine, probeOpts);
      if (view.gitState?.key !== key || st.seq !== seq) return;
      st.loading = false; st.refreshing = false; st.loadedAt = Date.now();
      if (silent && !data) return;
      st.data = data; st.error = data ? null : 'Git 정보를 불러오지 못했습니다.';
    } catch (err) {
      if (view.gitState?.key !== key || st.seq !== seq) return;
      st.loading = false; st.refreshing = false; st.loadedAt = Date.now();
      if (!silent) st.error = String(err?.message || err);
    } finally {
      nextCx.notify();
    }
  });
  return st;
};

const stateTone = (state, isDraft, sem) => {
  if (isDraft) return sem.subtleText;
  if (state === 'OPEN') return sem.done;
  if (state === 'MERGED') return sem.info;
  return sem.blocked;
};

const gitStatPill = (id, label, count, t, onClick) =>
  h_flex().id(id).h(24).px(7).gap(4).rounded(6).cursor_pointer().flex_shrink(0).items_center()
    .bg(t.raised).border(1).border_color(alpha(t.border, 0.8))
    .hover((s) => s.bg(t.hover).border_color(t.accent))
    .on_click(onClick)
    .child(div().text_size(10).font_medium().text_color(t.muted).child(label))
    .when(count > 0, (e) => e.child(
      div().px(4).rounded(4).bg(alpha(t.accent, 0.14)).text_size(9.5).font_semibold().text_color(t.accent).child(`${count}`)
    ));

export const renderOverviewGitCard = (view, git, t, searching = false) => {
  const sem = semanticTokens(t), ab = formatAheadBehind(git.ahead, git.behind), collapsed = isSectionCollapsed(view, 'git', searching);
  const jump = (sub) => (_ev, nextCx) => { nextCx.stop_propagation?.(); view.gitSubTab = sub; setShared(SIDEBAR_PANEL_KEY, 'git'); nextCx.notify(); };
  return v_flex().w_full().min_w(0).p(9).gap(5).rounded(8).bg(t.surface).border(1).border_color(t.border)
    .child(h_flex().id('ov-sec-git').w_full().min_w(0).gap(5).items_center().flex_wrap().cursor_pointer()
      .on_click((_ev, nextCx) => { toggleSectionCollapsed(view, 'git'); nextCx.notify(); })
      .child(uiIcon(collapsed ? 'chevron-right' : 'chevron-down', 11, t.muted))
      .child(uiIcon('git-branch', 12, t.accent))
      .child(div().text_size(10).font_semibold().text_color(t.muted).child('GIT · 변경 · 워크트리 · PR'))
      .when(Boolean(git.branch), (e) => e.child(badge(git.branch, t, true)))
      .when(Boolean(ab), (e) => e.child(badge(ab, t, false)))
      .child(div().flex_1())
      .child(miniBtn('ov-jump-git', h_flex().gap(3).items_center().child('Git').child(uiIcon('chevron-right', 10, t.accent)), true, t, jump('diff'))))
    .when(!collapsed && !git.isRepo, (e) => e.child(
      div().text_size(10.5).text_color(sem.subtleText).child(view.gitState?.loading ? 'Git 저장소 정보를 불러오는 중…' : 'Git 저장소가 아닙니다.')
    ))
    .when(!collapsed && git.isRepo, (e) => e
      .child(h_flex().gap(4).flex_wrap().items_center()
        .child(gitStatPill('ov-git-df', '변경(Diff)', view.diffState?.data?.files?.length || 0, t, jump('diff')))
        .child(gitStatPill('ov-git-gr', '그래프', git.commitTotal, t, jump('graph')))
        .child(gitStatPill('ov-git-wt', '워크트리', git.worktreeTotal, t, jump('worktrees')))
        .child(gitStatPill('ov-git-pr', 'PR', git.openPrCount, t, jump('prs')))
        .child(gitStatPill('ov-git-is', '이슈', git.openIssueCount, t, jump('issues'))))
      .children(git.recentCommits.map((c, idx) =>
        h_flex().id(`ov-git-c-${idx}`).px(7).py(4).gap(5).items_center().rounded(5).bg(t.raised).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(jump('graph'))
          .child(uiIcon('git-commit', 11, t.accent)).child(div().flex_shrink(0).text_size(9.5).font_semibold().text_color(t.muted).child(c.hash)).child(div().flex_1().min_w(0).truncate().text_size(10).text_color(t.foreground).child(c.subject))
      )));
};

const openWorktreeLive = (live, nextCx) => { setShared(TARGET_KEY, live.address); run('space.select', { id: live.spaceId }); if (live.tabId) run('tab.select', { id: live.tabId }); run('chat-layout.refresh'); nextCx.notify(); };

export const renderGitPanel = (view, insp, t, query = '', cx = null) => {
  const sem = semanticTokens(t);
  const machine = insp?.machine || null;
  if (cx) ensureWorkspaceGitLoaded(view, insp, cx, false);
  const st = view.gitState || { loading: false, data: null, error: null, openedSubRepo: '', commitSha: '', commitDetail: null, commitLoading: false };
  const data = st.data;
  const subTab = view.gitSubTab || 'diff';
  const diffCount = Array.isArray(view.diffState?.data?.files) ? view.diffState.data.files.length : 0;
  const stateFlt = view.gitStateFilter || 'open';
  const commits = filterGitCommits(data?.commits || [], query);
  const commitCount = commits.filter((c) => !c.graphOnly).length;
  const worktrees = filterGitWorktrees(data?.worktrees || [], query);
  const prs = filterGitPullRequests(data?.prs || [], query, stateFlt);
  const issues = filterGitIssues(data?.issues || [], query, stateFlt);
  const hasManygit = Boolean(data && !data.isRepo && Array.isArray(data.subRepos) && data.subRepos.length > 0);
  const effInsp = st.openedSubRepo ? { ...insp, cwd: st.openedSubRepo } : insp;
  const ab = data ? formatAheadBehind(data.ahead, data.behind) : '';
  const cnt = (label, n) => (n > 0 ? `${label} ${n}` : label);
  const iconLabel = (iconName, label, color) => h_flex().gap(3).items_center().child(uiIcon(iconName, 10, color)).when(Boolean(label), (e) => e.child(label));

  return v_flex().size_full().min_w(0).min_h(0).p(10).gap(7)
    .child(h_flex().w_full().min_w(0).flex_shrink(0).gap(5).items_center().flex_wrap()
      .when(Boolean(data?.branch), (e) => e.child(
        h_flex().h(18).px(5).gap(3).rounded(4).flex_shrink(0).items_center().bg(alpha(t.accent, 0.18))
          .child(uiIcon('git-branch', 10, t.accent))
          .child(div().text_size(9.5).font_medium().text_color(t.accent).child(data.branch))
      ))
      .when(Boolean(ab), (e) => e.child(badge(ab, t, false)))
      .when(Boolean(data?.repoSlug || data?.repoName), (e) => e.child(badge(data.repoSlug || data.repoName, t, false)))
      .child(div().flex_1())
      .child(reloadBtn('git-reload', st.loading, t, (_e, nextCx) => ensureWorkspaceGitLoaded(view, insp, nextCx, true))))
    .child(h_flex().w_full().min_w(0).flex_shrink(0).gap(4).items_center().flex_wrap()
      .child(chipBtn('git-st-diff', cnt('변경', diffCount), subTab === 'diff', t, (_e, nextCx) => { view.gitSubTab = 'diff'; nextCx.notify(); }))
      .child(chipBtn('git-st-graph', cnt('그래프', commitCount), subTab === 'graph', t, (_e, nextCx) => { view.gitSubTab = 'graph'; nextCx.notify(); }))
      .child(chipBtn('git-st-wt', cnt('워크트리', worktrees.length), subTab === 'worktrees', t, (_e, nextCx) => { view.gitSubTab = 'worktrees'; nextCx.notify(); }))
      .child(chipBtn('git-st-pr', cnt('PR', (data?.prs || []).length), subTab === 'prs', t, (_e, nextCx) => { view.gitSubTab = 'prs'; nextCx.notify(); }))
      .child(chipBtn('git-st-iss', cnt('이슈', (data?.issues || []).length), subTab === 'issues', t, (_e, nextCx) => { view.gitSubTab = 'issues'; nextCx.notify(); })))
    .when(subTab === 'diff', (e) => e.child(
      v_flex().id('git-diff-scroll').flex_1().min_w(0).min_h(0).overflow_y_scrollbar().child(renderDiffPanel(view, effInsp, t, query, cx))
    ))
    .when(subTab !== 'diff' && st.loading && !data, (e) => e.child(div().p(10).rounded(7).bg(t.surface).border(1).border_color(t.border).text_size(11).text_color(t.muted).child('Git 히스토리 · 워크트리 · PR · 이슈를 불러오는 중…')))
    .when(subTab !== 'diff' && Boolean(st.error), (e) => e.child(div().p(10).rounded(7).bg(alpha(sem.blocked, 0.12)).border(1).border_color(sem.blocked).text_size(11).text_color(sem.blocked).child(st.error)))
    .when(subTab !== 'diff' && Boolean(data && !data.isRepo && !(hasManygit && subTab === 'graph')), (e) => e.child(div().p(10).rounded(7).bg(t.surface).border(1).border_color(t.border).text_size(11).text_color(sem.subtleText).child('이 세션의 작업 폴더는 Git 저장소가 아닙니다.')))
    .when(Boolean(data?.isRepo && (subTab === 'prs' || subTab === 'issues')), (e) => e.child(
      h_flex().flex_shrink(0).gap(4).items_center()
        .child(chipBtn('git-flt-open', '열림', stateFlt === 'open', t, (_ev, nextCx) => { view.gitStateFilter = 'open'; nextCx.notify(); }))
        .child(chipBtn('git-flt-closed', subTab === 'prs' ? '병합 · 닫힘' : '닫힘', stateFlt === 'closed', t, (_ev, nextCx) => { view.gitStateFilter = 'closed'; nextCx.notify(); }))
        .child(chipBtn('git-flt-all', '전체', stateFlt === 'all', t, (_ev, nextCx) => { view.gitStateFilter = 'all'; nextCx.notify(); }))
    ))
    .when(Boolean(subTab === 'graph' && (data?.isRepo || hasManygit)), (e) => e.child(
      renderVectorGitGraphView(view, effInsp, data, query, t, (ncx) => ensureWorkspaceGitLoaded(view, insp, ncx, true))
    ))
    .when(Boolean(data?.isRepo && subTab === 'worktrees'), (e) => e.child(
      v_flex().id('git-wt-scroll').flex_1().min_w(0).min_h(0).overflow_y_scrollbar().gap(6).pb(8)
        .when(worktrees.length === 0, (x) => x.child(div().p(10).rounded(7).bg(t.surface).border(1).border_color(t.border).text_size(11).text_color(sem.subtleText).child('등록된 워크트리가 없습니다.')))
        .children(worktrees.map((wt, idx) => {
          const cpKey = `git-wt-${idx}`;
          const copied = view.copiedId === cpKey;
          const live = findWorktreeLive(wt, data.worktrees, machine, { spaces: spaces(), panes: panes(), agents: agents() });
          const archived = isWorktreeArchived(shared(SIDEBAR_STATE_KEY), wt, machine, live);
          return v_flex().id(`git-wt-row-${idx}`).w_full().min_w(0).p(8).gap(5).rounded(7)
            .bg(wt.isCurrent ? alpha(t.accent, 0.1) : t.surface).border(1).border_color(wt.isCurrent ? t.accent : t.border).when(archived, (x) => x.opacity(0.6))
            .child(h_flex().w_full().min_w(0).gap(5).items_center().flex_wrap()
              .when(wt.isCurrent, (x) => x.child(badge('현재', t, true)))
              .child(badge(wt.branch || (wt.detached ? 'detached' : (wt.bare ? 'bare' : 'HEAD')), t, !wt.isCurrent))
              .when(Boolean(wt.head), (x) => x.child(badge(wt.head, t, false)))
              .when(wt.locked, (x) => x.child(badge('locked', t, false)))
              .child(div().flex_1())
              .when(Boolean(live) && !wt.isCurrent, (x) => x.child(miniBtn(`git-wt-focus-${idx}`, iconLabel('corner-up-right', '열기', t.accent), true, t, (_ev, nextCx) => openWorktreeLive(live, nextCx))))
              .when(!wt.bare, (x) => x.child(miniBtn(`git-wt-open-${idx}`, iconLabel('corner-up-right', '탭 열기', t.accent), true, t, () => run(machine ? 'space.new' : 'tab.new', machine ? { folder: wt.path, machine } : { folder: wt.path }))))
              .when(!wt.bare, (x) => x.child(miniBtn(`git-wt-arch-${idx}`, iconLabel(archived ? 'eye' : 'eye-off', archived ? '복원' : '아카이브', t.muted), false, t, (_ev, nextCx) => { const next = toggleWorktreeArchive(wt, { shared, setShared, machine, live }); saveSidebarState(nextCx, (d) => persistSidebarState(next, d)); })))
              .child(miniBtn(`git-wt-cp-${idx}`, iconLabel(copied ? 'check' : 'copy', copied ? '복사됨' : '경로 복사', copied ? sem.done : t.muted), false, t, (_ev, nextCx) => copyTextToClipboard(view, cpKey, wt.path, nextCx))))
            .child(div().w_full().min_w(0).truncate().text_size(10).text_color(t.muted).child(wt.path));
        }))
    ))
    .when(Boolean(data?.isRepo && subTab === 'prs'), (e) => e.child(
      v_flex().id('git-prs-scroll').flex_1().min_w(0).min_h(0).overflow_y_scrollbar().gap(6).pb(8)
        .when(prs.length === 0, (x) => x.child(div().p(10).rounded(7).bg(t.surface).border(1).border_color(t.border).text_size(11).text_color(sem.subtleText)
          .child(data.repoSlug ? '조건에 맞는 Pull Request가 없습니다.' : 'GitHub 원격 저장소(origin)가 없거나 PR이 없습니다.')))
        .children(prs.map((pr, idx) => {
          const cpKey = `git-pr-${pr.number}`;
          const copied = view.copiedId === cpKey;
          const tone = stateTone(pr.state, pr.isDraft, sem);
          return v_flex().id(`git-pr-row-${idx}`).w_full().min_w(0).p(8).gap(5).rounded(7).bg(t.surface).border(1).border_color(t.border)
            .child(h_flex().w_full().min_w(0).gap(5).items_center().flex_wrap()
              .child(badge(`#${pr.number}`, t, true))
              .child(div().px(6).py(1).rounded(4).bg(alpha(tone, 0.16)).text_size(9).font_semibold().text_color(tone).child(pr.isDraft ? 'DRAFT' : pr.state))
              .when(Boolean(pr.headRef), (x) => x.child(div().min_w(0).truncate().text_size(9.5).text_color(t.muted).child(`${pr.headRef} → ${pr.baseRef || 'main'}`)))
              .child(div().flex_1())
              .when(Boolean(pr.updatedAt), (x) => x.child(div().text_size(9).text_color(sem.subtleText).child(pr.updatedAt))))
            .child(div().w_full().min_w(0).text_size(11).font_medium().text_color(t.foreground).child(pr.title))
            .child(h_flex().gap(5).items_center()
              .child(div().flex_1().min_w(0).truncate().text_size(9.5).text_color(sem.subtleText).child(pr.author ? `@${pr.author}` : ''))
              .child(miniBtn(`git-pr-q-${idx}`, iconLabel('corner-up-right', '채팅 인용', t.accent), true, t, (_ev, nextCx) => { quoteToChat(insp, `PR #${pr.number} (${pr.title})`); nextCx.notify(); }))
              .when(Boolean(pr.url), (x) => x.child(miniBtn(`git-pr-u-${idx}`, iconLabel(copied ? 'check' : 'copy', copied ? '' : 'URL', copied ? sem.done : t.muted), false, t, (_ev, nextCx) => copyTextToClipboard(view, cpKey, pr.url, nextCx)))));
        }))
    ))
    .when(Boolean(data?.isRepo && subTab === 'issues'), (e) => e.child(
      v_flex().id('git-iss-scroll').flex_1().min_w(0).min_h(0).overflow_y_scrollbar().gap(6).pb(8)
        .when(issues.length === 0, (x) => x.child(div().p(10).rounded(7).bg(t.surface).border(1).border_color(t.border).text_size(11).text_color(sem.subtleText)
          .child(data.repoSlug ? '조건에 맞는 이슈가 없습니다.' : 'GitHub 원격 저장소(origin)가 없거나 이슈가 없습니다.')))
        .children(issues.map((iss, idx) => {
          const cpKey = `git-iss-${iss.number}`;
          const copied = view.copiedId === cpKey;
          const tone = stateTone(iss.state, false, sem);
          return v_flex().id(`git-iss-row-${idx}`).w_full().min_w(0).p(8).gap(5).rounded(7).bg(t.surface).border(1).border_color(t.border)
            .child(h_flex().w_full().min_w(0).gap(5).items_center().flex_wrap()
              .child(badge(`#${iss.number}`, t, true))
              .child(div().px(6).py(1).rounded(4).bg(alpha(tone, 0.16)).text_size(9).font_semibold().text_color(tone).child(iss.state))
              .children((iss.labels || []).map((lb) => badge(lb, t, false)))
              .child(div().flex_1())
              .when(Boolean(iss.updatedAt), (x) => x.child(div().text_size(9).text_color(sem.subtleText).child(iss.updatedAt))))
            .child(div().w_full().min_w(0).text_size(11).font_medium().text_color(t.foreground).child(iss.title))
            .child(h_flex().gap(5).items_center()
              .child(div().flex_1().min_w(0).truncate().text_size(9.5).text_color(sem.subtleText).child(iss.author ? `@${iss.author}` : ''))
              .child(miniBtn(`git-iss-q-${idx}`, iconLabel('corner-up-right', '채팅 인용', t.accent), true, t, (_ev, nextCx) => { quoteToChat(insp, `Issue #${iss.number} (${iss.title})`); nextCx.notify(); }))
              .when(Boolean(iss.url), (x) => x.child(miniBtn(`git-iss-u-${idx}`, iconLabel(copied ? 'check' : 'copy', copied ? '' : 'URL', copied ? sem.done : t.muted), false, t, (_ev, nextCx) => copyTextToClipboard(view, cpKey, iss.url, nextCx)))));
        }))
    ));
};
