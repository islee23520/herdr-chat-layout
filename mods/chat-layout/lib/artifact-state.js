import { resolveTargetItem, resolveTargetMachine } from './channels.js';

export const resolveFocusedTarget = ({ channel, allItems, savedAddr, focusedTerm, terminalMode }) => {
  if (!channel || !Array.isArray(allItems) || allItems.length === 0) return null;
  if (terminalMode && focusedTerm) {
    const activeTab = (channel.tabs || []).find((tb) => tb.active);
    const focusedItem = allItems.find((it) => it.address === focusedTerm);
    if (focusedItem && (focusedItem.isSubAgent || !activeTab || focusedItem.tabId === activeTab.id)) {
      return focusedItem;
    }
  }
  return resolveTargetItem(channel, allItems, savedAddr, focusedTerm);
};

export const artifactTimestampMs = (item) => {
  const raw = item?.mtime ?? item?.updatedAt ?? item?.ts ?? 0;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw < 1e12 ? Math.round(raw * 1000) : Math.round(raw);
  const s = String(raw || '').trim();
  if (!s) return 0;
  const n = /^\d+(?:\.\d+)?$/.test(s) ? Number(s) : Date.parse(s);
  return Number.isFinite(n) && n > 0 ? (n < 1e12 ? Math.round(n * 1000) : Math.round(n)) : 0;
};

export const sortArtifactsNewestFirst = (items = []) =>
  [...(Array.isArray(items) ? items : [])].sort((a, b) => artifactTimestampMs(b) - artifactTimestampMs(a));

export const resolveAdjacentArtifact = (items = [], currentPath = '', delta = 1) => {
  const list = sortArtifactsNewestFirst(items);
  if (list.length < 2 || !delta) return { list, index: list.findIndex((it) => it?.path === currentPath), next: null };
  const idx = list.findIndex((it) => it?.path === currentPath);
  const step = delta > 0 ? 1 : -1;
  const nextIdx = idx < 0 ? (step > 0 ? 0 : list.length - 1) : (idx + step + list.length) % list.length;
  return { list, index: idx, next: list[nextIdx], nextIndex: nextIdx };
};

export const formatArtifactTimestamp = (rawOrMs, nowMs = Date.now()) => {
  const ms = typeof rawOrMs === 'object' ? artifactTimestampMs(rawOrMs) : (Number(rawOrMs) > 0 && Number(rawOrMs) < 1e12 ? Math.round(Number(rawOrMs) * 1000) : Math.round(Number(rawOrMs) || 0));
  if (!ms) return '';
  const dt = new Date(ms), ref = new Date(nowMs), diffSec = Math.floor((nowMs - ms) / 1000);
  const pad = (v) => String(v).padStart(2, '0');
  if (diffSec >= 0 && diffSec < 60) return '방금';
  if (diffSec >= 0 && diffSec < 3600) return `${Math.floor(diffSec / 60)}분 전`;
  if (diffSec >= 0 && diffSec < 86400 && dt.getDate() === ref.getDate()) return `${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
  return `${pad(dt.getMonth() + 1)}/${pad(dt.getDate())} ${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
};

export const buildArtifactListBundle = ({ target, items = [], loading = false, provider = 'generic' }) => {
  if (!target?.address) {
    return { address: '', label: '', folder: '', machine: null, provider: 'generic', loading: false, items: [] };
  }
  const machine = resolveTargetMachine(target);
  return {
    address: target.address,
    label: target.name || target.address,
    folder: target.folder || '',
    machine,
    provider,
    loading: Boolean(loading),
    items: sortArtifactsNewestFirst(items),
  };
};

export const reconcileSessionArtifact = ({
  sessionAddr, machine = null, items = [], currentArt = null, rememberedPath = null,
}) => {
  if (!sessionAddr) return null;
  if (currentArt?.path && currentArt.session === sessionAddr) {
    if (currentArt.pinned || items.some((it) => it.path === currentArt.path)) return currentArt;
  }
  if (rememberedPath) {
    const match = items.find((it) => it.path === rememberedPath);
    if (match) {
      return { path: match.path, name: match.name, kind: match.kind || '', session: sessionAddr, machine };
    }
  }
  if (items.length > 0) {
    const first = items[0];
    return { path: first.path, name: first.name, kind: first.kind || '', session: sessionAddr, machine };
  }
  return null;
};

export const sameArtifactRef = (a, b) => {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (a.path || '') === (b.path || '')
    && (a.session || '') === (b.session || '')
    && (a.machine || '') === (b.machine || '')
    && (a.rel || '') === (b.rel || '')
    && Boolean(a.pinned) === Boolean(b.pinned);
};

export const buildInspectorBundle = ({ target, nativeState, loading = false, provider = 'generic' } = {}) => {
  if (!target?.address) {
    return {
      address: '', convId: '', label: '', folder: '', cwd: '', machine: null, provider: 'generic', isDori: false, isRoom: false, spaceId: '', spaceName: '', loading: false,
      model: '', cycleMode: '', approvalPolicy: '', ctxPct: null, quotas: [], statuslinePrefs: null, keywords: [], ulwArmed: false,
      mem: null, dags: [], dagReports: [], activeTodoPreview: '',
      todos: [], todoDone: 0, todoTotal: 0, goal: null, plan: null,
      liveSubagents: [], hcLanes: [], recentSubagents: [], swarm: null,
    };
  }
  const st = nativeState || {};
  const machine = resolveTargetMachine(target);
  const todos = Array.isArray(st.todos) ? st.todos : [];
  const activeTodo = st.activeTodoPreview || todos.find((x) => x?.status === 'in_progress')?.title || '';
  return {
    address: target.address,
    convId: st.convId || '',
    label: target.name || target.address,
    folder: target.folder || '',
    cwd: st.resolvedCwd || target.cwd || target.folder || '',
    model: st.model || '',
    cycleMode: st.cycleMode || '',
    approvalPolicy: st.approvalPolicy || '',
    ctxPct: st.ctxPct ?? null,
    quotas: Array.isArray(st.quotas) ? st.quotas : [],
    statuslinePrefs: st.statuslinePrefs || null,
    keywords: Array.isArray(st.keywords) ? st.keywords : [],
    ulwArmed: Boolean(st.ulwArmed),
    mem: st.mem || null,
    dags: Array.isArray(st.dags) ? st.dags : [],
    dagReports: Array.isArray(st.dagReports) ? st.dagReports : [],
    activeTodoPreview: activeTodo,
    machine,
    provider: st.provider || provider,
    isDori: Boolean(target.isDori),
    isRoom: Boolean(target.isRoom),
    spaceId: target.spaceId || '',
    spaceName: target.spaceName || '',
    loading: Boolean(loading),
    todos,
    todoDone: st.todoDone ?? todos.filter((x) => x?.status === 'done').length,
    todoTotal: st.todoTotal ?? todos.length,
    goal: st.goal || null,
    plan: st.plan || null,
    liveSubagents: Array.isArray(st.liveSubagents) ? st.liveSubagents : [],
    hcLanes: Array.isArray(st.hcLanes) ? st.hcLanes : [],
    recentSubagents: Array.isArray(st.recentSubagents) ? st.recentSubagents : [],
    swarm: st.swarm || null,
  };
};

export const DEFAULT_SIDEBAR_TAB = 'overview';

export const nextSidebarToggle = ({ hidden, currentTab, clickedTab }) => {
  const tab = clickedTab || DEFAULT_SIDEBAR_TAB;
  if (hidden) return { show: true, tab };
  if ((currentTab || DEFAULT_SIDEBAR_TAB) === tab) return { show: false, tab };
  return { show: true, tab };
};

const ART_IMG_RE = /\.(png|jpe?g|gif|webp|bmp|svg)(?:\?.*)?$/i;

export const filterArtifactItems = (items = [], query = '', kindFilter = 'all') => {
  const list = Array.isArray(items) ? items : [];
  const q = String(query || '').trim().toLowerCase();
  return list.filter((it) => {
    const isImg = it?.kind === 'image' || ART_IMG_RE.test(String(it?.path || it?.name || ''));
    if (kindFilter === 'image' && !isImg) return false;
    if (kindFilter === 'doc' && isImg) return false;
    if (!q) return true;
    const hay = [
      it?.name,
      it?.path,
      it?.kind,
      it?.source,
      isImg ? '이미지 사진 image img' : '문서 아티팩트 doc document artifact',
    ].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(q);
  });
};

export const filterTodoItems = (todos = [], query = '') => {
  const list = Array.isArray(todos) ? todos : [];
  const q = String(query || '').trim().toLowerCase();
  if (!q) return list;
  return list.filter((it) =>
    [it?.title, it?.status].filter(Boolean).join(' ').toLowerCase().includes(q)
  );
};

export const filterSubagentItems = (items = [], query = '') => {
  const list = Array.isArray(items) ? items : [];
  const q = String(query || '').trim().toLowerCase();
  if (!q) return list;
  return list.filter((it) =>
    [it?.name, it?.role, it?.category, it?.model, it?.address, it?.status, it?.detail, it?.kind]
      .filter(Boolean).join(' ').toLowerCase().includes(q)
  );
};

export const filterSwarmState = (swarm, query = '') => {
  if (!swarm) return null;
  const q = String(query || '').trim().toLowerCase();
  const threads = Array.isArray(swarm.threads) ? swarm.threads : [];
  const members = Array.isArray(swarm.members) ? swarm.members : [];
  const allMembers = Array.isArray(swarm.allMembers) ? swarm.allMembers : members;
  const board = Array.isArray(swarm.recentBoard) ? swarm.recentBoard : [];
  const screenshots = Array.isArray(swarm.screenshots) ? swarm.screenshots : [];
  if (!q) {
    return {
      ...swarm,
      threads,
      members,
      allMembers,
      recentBoard: board,
      screenshots,
      matchCount: threads.length + members.length + board.length,
    };
  }
  const fThreads = threads.filter((th) =>
    [th?.title, th?.goal, ...(Array.isArray(th?.tasks) ? th.tasks : [])].filter(Boolean).join(' ').toLowerCase().includes(q)
  );
  const fMembers = members.filter((m) =>
    [m?.name, m?.phase, m?.model, m?.task, m?.role].filter(Boolean).join(' ').toLowerCase().includes(q)
  );
  const fAllMembers = allMembers.filter((m) =>
    [m?.name, m?.phase, m?.model, m?.task, m?.role].filter(Boolean).join(' ').toLowerCase().includes(q)
  );
  const fBoard = board.filter((b) =>
    [b?.agent, b?.preview, b?.text, b?.seq != null ? `#${b.seq}` : ''].filter(Boolean).join(' ').toLowerCase().includes(q)
  );
  const fShots = screenshots.filter((s) =>
    [s?.agent, s?.caption, s?.path].filter(Boolean).join(' ').toLowerCase().includes(q)
  );
  return {
    ...swarm,
    threads: fThreads,
    members: fMembers,
    allMembers: fAllMembers,
    recentBoard: fBoard,
    screenshots: fShots,
    matchCount: fThreads.length + fMembers.length + fBoard.length,
  };
};
