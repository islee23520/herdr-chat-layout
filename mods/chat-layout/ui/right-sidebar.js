import { div } from 'gpui-kit';
import { Input, h_flex, v_flex } from 'gpui-base';
import { run, setShared, settings, shared, terminals } from 'herdr';
import { DEFAULT_SIDEBAR_TAB, filterArtifactItems, filterSubagentItems, filterTodoItems } from '../lib/artifact-state.js';
import { ARTIFACT_LIST_KEY, DORI_FEED_KEY, INSPECTOR_DATA_KEY, SIDEBAR_PANEL_KEY, WORKSPACE_SYNC_KEY } from '../lib/channels.js';
import { sendDirectHcMessage } from '../lib/dori-hc-actions.js';
import { buildDoriHcSessionsState, formatDoriHcPillText } from '../lib/dori-hc-sessions.js';
import { formatDoriSourceLabel, isDoriAddress } from '../lib/dori-state.js';
import { buildDoriSlackPanelState } from '../lib/dori-threads.js';
import { alpha } from '../lib/format.js';
import { syncMeasuredWidth } from '../lib/sidebar-groups.js';
import { emitWorkspaceSync, markDagStale } from '../lib/workspace-sync.js';
import { invalidateWorkspaceDag, probeWorkspaceDags } from '../providers/tui-probes.js';
import { renderDoriAgentRoomPanel } from './agent-room-panel.js';
import { renderWebMessengerPanel } from './web-messenger-panel.js';
import { renderConfigPanel } from './config-panel.js';
import { renderDagPanel } from './dag-panel.js';
import { renderDoriHcPanel } from './dori-hc-panel.js';
import { renderDoriOverviewPanel, renderDoriSlackPanel } from './dori-sidebar-panel.js';
import { renderGitPanel } from './git-panel.js';
import { renderMembersPanel } from './members-panel.js';
import { renderOverviewPanel } from './overview-panel.js';
import { renderSubagentsPanel, renderTodoPanel } from './right-sidebar-panels.js';
import { renderSwarmWorkerView } from './swarm-worker-view.js';
import { renderArtifactViewer } from './viewers.js';
import { uiIcon } from './primitives.js';

const SEARCH_PLACEHOLDERS = {
  overview: '홈 검색… (설정 · Todo · 워커 · Git · 아티팩트)', members: '멤버 검색… (이름 · @핸들 · 역할 · 주소)',
  artifacts: '아티팩트 검색… (파일명 · 문서 · 이미지)', todos: 'Todo 검색… (제목 · 상태)',
  subagents: '서브에이전트 검색… (이름 · 모델 · 주소)', dag: 'DAG · 보드 · 라이브러리 검색…',
  git: 'Git · Diff 검색… (파일 · 커밋 · 브랜치 · PR · 이슈)',
  config: '설정 항목 검색…', slack: 'Slack 스레드 · 메시지 검색…',
  hc: 'HC 세션 검색… (레인 · 주소 · 모델 · 상태)', rooms: '룸 · 에이전트 검색…',
};

const getTabSearchInput = (view, tab) => {
  const inp = view._searchInputs?.get?.(tab) || view.artifactSearchInput || null;
  if (!inp) return null;
  if (view._lastSearchTab !== tab) {
    view._lastSearchTab = tab;
    const curVal = String(view.artifactQuery || '');
    if (inp.value?.() !== curVal) {
      view._syncingSearchInput = true;
      try { inp.set_value?.(curVal); } finally { view._syncingSearchInput = false; }
    }
  }
  view.artifactSearchInput = inp;
  return inp;
};

export const initArtifactSidebar = (view, cx, { InputState, ScrollHandle, checking }) => {
  view.artifactListScroll = ScrollHandle.new();
  view.artifactQuery = '';
  view.artifactKindFilter = 'all';
  view.sideSearchOpen = null;
  view._searchInputs = new Map();
  for (const [tab, placeholder] of Object.entries(SEARCH_PLACEHOLDERS)) {
    const inp = InputState.new({ placeholder });
    inp.on('change', (_e, nextCx) => {
      if (view._syncingSearchInput) return;
      view.artifactQuery = inp.value();
      nextCx.notify();
    });
    view._searchInputs.set(tab, inp);
  }
  view.doriHcReplyInput = InputState.new({ placeholder: '이 세션에 직접 메시지 입력 후 Enter…' });
  view.doriHcReplyInput.on('submit', (_ev, nextCx) => {
    const sess = view.doriHcActiveSession;
    const val = String(view.doriHcReplyInput?.value?.() || '').trim();
    if (!sess?.live || !sess.address || !val) return;
    sendDirectHcMessage(view, sess, val, nextCx, { onDone: (ok) => { if (ok) view.doriHcReplyInput?.set_value?.(''); } });
  });
  view.artifactSearchInput = getTabSearchInput(view, DEFAULT_SIDEBAR_TAB);
  if (!checking()) {
    if (!shared(SIDEBAR_PANEL_KEY)) setShared(SIDEBAR_PANEL_KEY, DEFAULT_SIDEBAR_TAB);
    view.startArtifactSync(cx);
  }
};

export const renderRightSidebar = (ctx) => {
  const { view, t, cx, isDrawerOverlay = false, onCloseDrawer = null } = ctx;
  const insp = shared(INSPECTOR_DATA_KEY) || {};
  const rawTab = shared(SIDEBAR_PANEL_KEY) || (insp.isRoom ? 'members' : DEFAULT_SIDEBAR_TAB);
  const isDori = Boolean(insp.isDori || isDoriAddress(insp.address));
  const isDoriTab = rawTab === 'slack' || rawTab === 'discord' || rawTab === 'telegram' || rawTab === 'hc' || rawTab === 'rooms';
  const activeTab = isDori
    ? (isDoriTab || rawTab === 'artifacts' ? rawTab : DEFAULT_SIDEBAR_TAB)
    : (isDoriTab ? DEFAULT_SIDEBAR_TAB : (rawTab === 'swarm' ? 'dag' : (rawTab === 'diff' ? 'git' : rawTab)));
  if (!isDori && rawTab === 'diff' && view.gitSubTab !== 'diff') view.gitSubTab = 'diff';
  if (view.rsLastAddr !== insp.address) {
    view.rsLastAddr = insp.address || ''; view.swarmSelectedWorker = null; view.subSelectedWorker = null;
    view.diffState = null; view.gitState = null; view.dagState = null; view.configState = null;
    view.overviewModelsOpen = false; view.overviewCfgOpen = false; view.doriSbThreadKey = ''; view.doriHcSelectedAddr = '';
  }
  const syncState = shared(WORKSPACE_SYNC_KEY) || null;
  if (activeTab === 'dag') markDagStale(view.dagState, insp, syncState);
  const artList = shared(ARTIFACT_LIST_KEY) || {};
  const artItems = Array.isArray(artList.items) ? artList.items : [];
  const artCount = artItems.length;
  const q = String(view.artifactQuery || '');
  const searching = Boolean(q.trim());
  const artFilter = view.artifactKindFilter || 'all';
  const artFiltered = filterArtifactItems(artItems, q, artFilter).length;
  const todoTotal = insp.todoTotal ?? (insp.todos?.length || 0);
  const todoDone = insp.todoDone ?? 0;
  const todoFiltered = filterTodoItems(insp.todos || [], q).length;
  const allSubs = [...(insp.liveSubagents || []), ...(insp.hcLanes || [])];
  const subTotal = allSubs.length;
  const subFiltered = filterSubagentItems(allSubs, q).length + filterSubagentItems(insp.recentSubagents || [], q).length;
  const swLive = insp.swarm?.counts?.live || 0;
  const dagActiveCount = view.dagState?.data?.activeCount || (insp.dags || []).filter((d) => d.running > 0).length;
  const cntTab = (label, n) => (n > 0 ? `${label} ${n}` : label);
  const TAB_TIPS = { overview: '세션 요약 홈', members: '프로젝트 세션 멤버', artifacts: '생성된 문서·이미지 아티팩트', todos: '진행 중인 체크리스트 (Todo)', subagents: '서브에이전트 · HC 워커', dag: 'DAG · 스웜 작업 보드', git: 'Git 변경(Diff) · 그래프 · 워크트리 · PR · 이슈', config: '에이전트 설정 · 모델', hc: 'Dori HC 레인 목록', slack: 'Dori Slack 스레드', rooms: '에이전트 룸 목록' };
  const workSubTabs = new Set(['overview', 'todos', 'subagents', 'dag', 'members']);
  const rsCompact = (view.rightSidebarWidth || 420) < 380;
  const tabBtn = (id, label, iconName = '') => {
    const on = activeTab === id || (id === 'overview' && !isDori && workSubTabs.has(activeTab));
    return h_flex().id(`rs-tab-${id}`).tooltip(TAB_TIPS[id] || label).h(26).px(rsCompact ? 5 : 7).gap(rsCompact ? 3 : 4).flex_shrink(0).items_center().justify_center().rounded(5).cursor_pointer()
      .bg(on ? t.selected : '#00000000')
      .border(1).border_color(on ? t.accent : '#00000000')
      .text_size(9.5).font_semibold().text_color(on ? t.foreground : t.muted)
      .hover((st) => st.bg(on ? t.selected : t.hover))
      .on_click((_e, nextCx) => {
        if (!searching) view.sideSearchOpen = null;
        setShared(SIDEBAR_PANEL_KEY, id);
        nextCx.notify();
      })
      .when(Boolean(iconName), (e) => e.child(uiIcon(iconName, 11, on ? t.accent : t.muted)))
      .when(Boolean(label), (e) => e.child(label));
  };

  const fPill = (id, label, val, iconName = '') => {
    const on = artFilter === val;
    return h_flex().id(id).h(24).px(6).gap(3).flex_shrink(0).items_center().justify_center().rounded(5).cursor_pointer()
      .bg(on ? t.selected : t.surface).border(1).border_color(on ? t.accent : t.border)
      .text_size(10).font_medium().text_color(on ? t.accent : t.muted)
      .hover((st) => st.bg(on ? t.selected : t.hover).border_color(t.accent))
      .on_click((_ev, nextCx) => { view.artifactKindFilter = val; nextCx.notify(); })
      .when(Boolean(iconName), (e) => e.child(uiIcon(iconName, 11, on ? t.accent : t.muted)))
      .when(Boolean(label), (e) => e.child(label));
  };

  const doriFeed = isDori ? (shared(DORI_FEED_KEY) || {}) : null;
  const doriState = isDori ? buildDoriSlackPanelState({ turns: doriFeed?.turns || [], query: q, labelFn: formatDoriSourceLabel }) : null;
  const doriHcState = isDori ? buildDoriHcSessionsState({ hcData: doriFeed?.hc || null, liveTerminals: terminals().filter((tm) => tm.state === 'live'), doriMachine: insp?.machine || null, query: q, filter: view.doriHcFilter || 'active' }) : null;
  const hcTabText = doriHcState ? (searching ? cntTab('HC', doriHcState.visible.length) : (formatDoriHcPillText(doriHcState.counts) ? `HC ${formatDoriHcPillText(doriHcState.counts)}` : 'HC')) : 'HC';
  const hasArtFilter = activeTab === 'artifacts';
  const defaultSearchOpen = activeTab === 'artifacts' || activeTab === 'slack';
  const searchOpen = Boolean(searching || (view.sideSearchOpen != null ? view.sideSearchOpen : defaultSearchOpen));
  const activeSearchInput = searchOpen ? getTabSearchInput(view, activeTab) : null;

  const workBadge = subTotal + dagActiveCount + (todoTotal > todoDone ? (todoTotal - todoDone) : 0);
  const tabsStrip = h_flex().id('rs-tabs-scroll').flex_1().min_w(0).overflow_x_scroll().gap(3).items_center()
    .when(isDori, (e) => e
      .child(tabBtn('overview', '홈', 'panel'))
      .child(tabBtn('hc', hcTabText, 'terminal'))
      .child(tabBtn('slack', cntTab('Slack', searching ? doriState.messages.length : doriState.allThreadCount), 'message'))
      .child(tabBtn('discord', 'Discord', 'globe')).child(tabBtn('telegram', 'Telegram', 'send'))
      .child(tabBtn('rooms', '룸', 'bot'))
      .child(tabBtn('artifacts', cntTab('아티팩트', searching || artFilter !== 'all' ? artFiltered : artCount), 'file-text')))
    .when(!isDori, (e) => e
      .child(tabBtn('overview', cntTab('작업', workBadge), 'sparkles'))
      .child(tabBtn('git', 'Git', 'git-branch'))
      .child(tabBtn('artifacts', cntTab(rsCompact ? '파일' : '아티팩트', searching || artFilter !== 'all' ? artFiltered : artCount), 'file-text'))
      .child(tabBtn('config', '설정', 'wrench')));

  const tabBar = h_flex().w_full().min_w(0).h(40).flex_shrink(0).px(6).gap(4).items_center().bg(t.chrome).border_b(1).border_color(t.border)
    .child(tabsStrip)
    .child(h_flex().id('rs-sync-now').tooltip('오른쪽 패널 지금 동기화').size(24).flex_shrink(0).rounded(5).items_center().justify_center().cursor_pointer().hover((st) => st.bg(t.hover))
      .on_click((_e, nextCx) => { emitWorkspaceSync({ cwd: insp.cwd || insp.folder || '', address: insp.address || '', reason: 'manual', setShared, shared }); nextCx.notify(); })
      .child(uiIcon('rotate', 12, t.muted)))
    .child(h_flex().id('rs-search-toggle').tooltip(searchOpen ? '패널 검색 닫기' : '패널 내 검색 열기').size(24).flex_shrink(0).rounded(5).items_center().justify_center().cursor_pointer()
      .bg(searchOpen ? t.selected : '#00000000')
      .border(1).border_color(searchOpen ? t.accent : '#00000000')
      .hover((st) => st.bg(searchOpen ? t.selected : t.hover))
      .on_click((_e, nextCx) => {
        if (searchOpen) {
          if (searching) {
            view.artifactQuery = '';
            view.artifactSearchInput?.set_value?.('');
          }
          view.sideSearchOpen = false;
        } else {
          view.sideSearchOpen = true;
          getTabSearchInput(view, activeTab)?.focus?.();
        }
        nextCx.notify();
      })
      .child(uiIcon('search', 12, searchOpen ? t.accent : t.muted)))
    .child(h_flex().id('rs-close').tooltip('오른쪽 패널 닫기').size(24).flex_shrink(0).rounded(5).items_center().justify_center().cursor_pointer()
      .text_color(t.muted).hover((st) => st.bg(t.hover).text_color(t.foreground))
      .on_click(() => (isDrawerOverlay && onCloseDrawer ? onCloseDrawer() : run('layout.hide', { id: 'artifact-pane' })))
      .child(uiIcon('x', 12, t.muted)));

  const searchBar = activeSearchInput
    ? h_flex().flex_shrink(0).px(10).py(6).gap(4).items_center().bg(t.chrome).border_b(1).border_color(alpha(t.border, 0.7))
        .child(h_flex().flex_1().min_w(0).h(26).px(7).gap(5).items_center().rounded(6)
          .bg(t.surface).border(1).border_color(searching || (hasArtFilter && artFilter !== 'all') ? t.accent : t.border)
          .child(uiIcon('search', 12, t.dim))
          .child(Input.new(activeSearchInput).flex_1().min_w(0).text_size(11).text_color(t.foreground).bg('#00000000'))
          .when(searching, (x) => x.child(
            h_flex().id('rs-search-clear').px(3).rounded(4).items_center().justify_center().cursor_pointer().text_color(t.muted)
              .hover((st) => st.bg(t.hover).text_color(t.foreground))
              .on_click((_ev, nextCx) => { view.artifactQuery = ''; activeSearchInput.set_value?.(''); nextCx.notify(); })
              .child(uiIcon('x', 11, t.muted))
          )))
        .when(hasArtFilter, (x) => x
          .child(fPill('av-flt-all', '전체', 'all'))
          .child(fPill('av-flt-doc', '문서', 'doc', 'file-text'))
          .child(fPill('av-flt-img', '이미지', 'image', 'image')))
    : null;

  const measureWidth = (sz, nextCx) => syncMeasuredWidth(view, 'rightSidebarWidth', sz?.width, settings()?.zoom, nextCx);

  if (activeTab === 'artifacts') {
    return v_flex().size_full().bg(t.popover).text_color(t.foreground).border_l(1).border_color(t.border).overflow_hidden().on_size_change(measureWidth)
      .child(tabBar)
      .when(Boolean(searchBar), (e) => e.child(searchBar))
      .child(div().flex_1().min_h(0).w_full().child(renderArtifactViewer(ctx, true)));
  }

  if (!isDori && activeTab === 'git') {
    return v_flex().size_full().bg(t.popover).text_color(t.foreground).border_l(1).border_color(t.border).overflow_hidden().on_size_change(measureWidth)
      .child(tabBar)
      .when(Boolean(searchBar), (e) => e.child(searchBar))
      .child(v_flex().flex_1().min_w(0).min_h(0).w_full().overflow_hidden().bg(t.background)
        .child(renderGitPanel(view, insp, t, q, cx)));
  }

  const scrollId = `sb-${activeTab}-scroll`;
  const body = isDori
    ? (activeTab === 'hc' ? renderDoriHcPanel(view, insp, doriHcState, t, q, cx)
      : activeTab === 'slack' ? renderDoriSlackPanel(view, insp, t, q, cx)
      : (activeTab === 'discord' || activeTab === 'telegram') ? renderWebMessengerPanel(view, activeTab, t, cx)
      : activeTab === 'rooms' ? renderDoriAgentRoomPanel(view, insp, t, q, cx)
      : renderDoriOverviewPanel(view, insp, artItems, t, q, cx, doriHcState))
    : activeTab === 'overview'
      ? (view.subSelectedWorker
        ? renderSwarmWorkerView({ view, worker: view.subSelectedWorker, insp, t, onBack: (nextCx) => { view.subSelectedWorker = null; nextCx.notify(); } })
        : renderOverviewPanel(view, insp, artItems, 'all', t, q, cx))
      : activeTab === 'members' ? renderMembersPanel(view, insp, t, q, cx)
      : activeTab === 'todos' ? renderTodoPanel(insp, t, q)
      : activeTab === 'subagents'
        ? (view.subSelectedWorker
          ? renderSwarmWorkerView({ view, worker: view.subSelectedWorker, insp, t, onBack: (nextCx) => { view.subSelectedWorker = null; nextCx.notify(); } })
          : renderSubagentsPanel(view, insp, t, q))
        : activeTab === 'dag' ? renderDagPanel(view, insp, t, q, cx, { probeDags: probeWorkspaceDags, invalidateDag: invalidateWorkspaceDag })
        : renderConfigPanel(view, insp, t, q, cx);

  const isWorkSubView = !isDori && activeTab !== 'overview' && workSubTabs.has(activeTab);
  return v_flex().size_full().bg(t.popover).text_color(t.foreground).border_l(1).border_color(t.border).overflow_hidden().on_size_change(measureWidth)
    .child(tabBar)
    .when(isWorkSubView, (e) => e.child(
      h_flex().id('rs-back-work').h(28).px(10).gap(5).flex_shrink(0).items_center().cursor_pointer()
        .bg(t.surface).border_b(1).border_color(alpha(t.border, 0.7)).hover((st) => st.bg(t.hover))
        .on_click((_ev, nextCx) => { setShared(SIDEBAR_PANEL_KEY, 'overview'); nextCx.notify(); })
        .child(uiIcon('chevron-right', 10, t.accent))
        .child(div().text_size(10.5).font_semibold().text_color(t.accent).child('작업 요약으로 돌아가기'))
    ))
    .when(Boolean(searchBar), (e) => e.child(searchBar))
    .child(v_flex().id(scrollId).track_scroll(view.sideScroll).flex_1().min_w(0).min_h(0).w_full().overflow_y_scrollbar().bg(t.background)
      .child(body));
};
