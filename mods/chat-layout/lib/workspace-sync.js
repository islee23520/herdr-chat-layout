// Right-sidebar workspace sync. Pure JS: every herdr capability is injected.
import { SIDEBAR_STATE_KEY, WORKSPACE_SYNC_KEY, resolveTargetMachine } from './channels.js';
import { normWorkspacePath } from './sidebar-groups.js';

const DEBOUNCE_MS = 700;
const MAX_DEBOUNCE_MS = 3000;
const MIN_EMIT_GAP_MS = 2000;
const PULSE_MS = 6000;
const NOISE_RE = /(^|\/)(node_modules|__pycache__|\.git\/objects)(\/|$)|(^|\/)\.git\/.*\.lock$/;

export const normPath = normWorkspacePath;

const isSameOrUnder = (child, parent) => Boolean(child && parent && parent !== '/' && parent !== '~'
  && (child === parent || child.startsWith(parent.endsWith('/') ? parent : `${parent}/`)));

export const emitWorkspaceSync = ({ cwd = '', address = '', reason = 'change', setShared, shared } = {}) => {
  const next = {
    rev: (Number(shared?.(WORKSPACE_SYNC_KEY)?.rev) || 0) + 1,
    at: Date.now(),
    cwd: normPath(cwd),
    address: String(address || ''),
    reason: String(reason || 'change'),
  };
  setShared?.(WORKSPACE_SYNC_KEY, next);
  return next;
};

export const needsPanelRefresh = ({ syncState, lastRev = 0, cwd = '', address = '' } = {}) => {
  if (!(Number(syncState?.rev) > lastRev)) return false;
  if (!syncState.cwd && !syncState.address) return true;
  if (address && syncState.address === address) return true;
  const a = normPath(syncState.cwd), b = normPath(cwd);
  return isSameOrUnder(a, b) || isSameOrUnder(b, a);
};

// Claims a pending sync for a panel state: true = refresh now, number = retry after N ms, false = nothing to do.
// Remote pulses carry no evidence of a change, so costly panels pass a longer pulseGapMs.
export const claimSync = (st, syncState, insp, minGapMs = 0, pulseGapMs = minGapMs) => {
  if (!st || st.loading || st.refreshing || st.saving) return false;
  const cwd = insp?.cwd || insp?.folder || '';
  if (!needsPanelRefresh({ syncState, lastRev: st.syncRev || 0, cwd, address: insp?.address || '' })) return false;
  const wait = syncState.reason === 'manual' ? 0 : (syncState.reason === 'pulse' ? pulseGapMs : minGapMs) - (Date.now() - (st.loadedAt || 0));
  if (wait > 0) return wait;
  st.syncRev = syncState.rev;
  return true;
};

// DAG panel keeps its own cache clock: marking it stale makes the next render re-probe without clearing data.
export const markDagStale = (st, insp, syncState) => {
  if (!st?.data || st.data.activeCount > 0) return false;
  if (claimSync(st, syncState, insp) !== true) return false;
  st.lastAt = 0;
  return true;
};

export const stopWorkspaceWatcher = (view) => {
  const w = view?._wsWatcher;
  if (!w) return;
  w.stopped = true;
  w.watch?.cancel?.();
  w.watch = null;
};

export const startWorkspaceWatcher = (view, cx, deps = {}) => {
  if (view._wsWatcher && !view._wsWatcher.stopped) return view._wsWatcher;
  const now = deps.now || Date.now;
  const w = view._wsWatcher = {
    key: '', cwd: '', address: '', gen: 0, watch: null, watching: false, seq: 0, firstAt: 0, lastEmit: 0, dirty: false, pulseAt: 0, stopped: false,
  };
  const visible = () => deps.isVisible?.() !== false;

  const flush = (reason) => {
    if (!visible() || now() - w.lastEmit < MIN_EMIT_GAP_MS) { w.dirty = true; return; }
    w.dirty = false; w.firstAt = 0; w.lastEmit = now();
    emitWorkspaceSync({ cwd: w.cwd, address: w.address, reason, setShared: deps.setShared, shared: deps.shared });
  };

  const debounce = (loopCx, gen) => {
    const seq = ++w.seq;
    if (!w.firstAt) w.firstAt = now();
    const fire = () => {
      if (w.stopped || w.gen !== gen) return;
      if (seq !== w.seq && now() - w.firstAt < MAX_DEBOUNCE_MS) return;
      w.firstAt = 0;
      flush('change');
    };
    loopCx.timer.after(DEBOUNCE_MS, fire);
  };

  const arm = (spawnCx, gen) => {
    w.watching = true;
    spawnCx.spawn(async (loopCx) => {
      while (!w.stopped && w.gen === gen) {
        let changed;
        try {
          // Keep the raw promise: only it carries cancel().
          const pending = deps.watchFolder(w.cwd);
          w.watch = pending;
          changed = await pending;
        } catch {
          changed = null;
        }
        if (w.stopped || w.gen !== gen) return;
        if (!Array.isArray(changed)) { w.watching = false; return; } // fall back to the timer pulse
        if (changed.some((p) => !NOISE_RE.test(String(p || '').replace(/\\/g, '/')))) debounce(loopCx, gen);
      }
    });
  };

  cx.timer.every(1000, (tickCx) => {
    if (w.stopped || deps.checking?.()) return;
    const target = deps.getTarget?.() || null;
    const local = target && !target.isDori && !target.isRoom;
    const cwd = local ? String(target.cwd || '') : '';
    const machine = local ? resolveTargetMachine(target) : null;
    const key = cwd ? `${machine || ''}|${cwd}` : '';
    w.address = target?.address || '';
    if (key !== w.key) {
      w.watch?.cancel?.();
      Object.assign(w, { key, cwd, gen: w.gen + 1, watch: null, watching: false, dirty: false, firstAt: 0, pulseAt: now() });
      if (key && !machine && deps.watchFolder && /^([A-Za-z]:[\\/]|\/)/.test(cwd)) arm(tickCx, w.gen);
    }
    if (!w.key) return;
    if (!w.watching && now() - w.pulseAt >= PULSE_MS) {
      w.pulseAt = now();
      if (visible()) flush('pulse'); else w.dirty = true;
    } else if (w.dirty && visible()) flush('change');
  });
  return w;
};

export const worktreeArchiveKey = (wt, machine = null) =>
  `workspace:${machine ? `${machine}/` : ''}${normPath(wt?.path)}`;

const worktreeSpaceKey = (live, machine = null) =>
  (live?.spaceId ? `space:${machine ? `${machine}/` : ''}${live.spaceId}` : '');

export const isWorktreeArchived = (state, wt, machine = null, live = null) => {
  const list = Array.isArray(state?.archived) ? state.archived : [];
  const key = worktreeArchiveKey(wt, machine);
  const spKey = worktreeSpaceKey(live, machine);
  return list.some((e) => e?.key === key || (spKey && e?.key === spKey));
};

export const toggleWorktreeArchive = (wt, { shared, setShared, machine = null, live = null }) => {
  const prev = shared(SIDEBAR_STATE_KEY) || {};
  const list = Array.isArray(prev.archived) ? prev.archived : [];
  const key = worktreeArchiveKey(wt, machine);
  const spKey = worktreeSpaceKey(live, machine);
  const label = wt.branch || normPath(wt.path).split('/').pop() || wt.path;
  const archived = isWorktreeArchived(prev, wt, machine, live)
    ? list.filter((e) => e?.key !== key && (!spKey || e?.key !== spKey))
    : [...list, { kind: 'workspace', id: wt.path, key, label }];
  const next = { ...prev, archived };
  setShared(SIDEBAR_STATE_KEY, next);
  return next;
};

// Longest worktree path containing `path`, so nested worktrees do not claim their parent's sessions.
const ownerPath = (path, worktrees) => {
  const p = normPath(path);
  return (worktrees || []).map((w) => normPath(w.path)).filter((root) => isSameOrUnder(p, root))
    .sort((a, b) => b.length - a.length)[0] || '';
};

export const findWorktreeLive = (wt, worktrees, machine, { spaces = [], panes = [], agents = [] } = {}) => {
  const root = normPath(wt?.path);
  if (!root) return null;
  const onMachine = (address) => (resolveTargetMachine({ address }) || null) === (machine || null);
  const hits = panes.filter((p) => p?.terminal && onMachine(p.terminal) && ownerPath(p.cwd, worktrees) === root);
  const agentAddrs = new Set(agents.map((a) => a?.address));
  const pane = hits.find((p) => agentAddrs.has(p.terminal)) || hits[0];
  if (pane) {
    const space = spaces.find((s) => (s.tabs || []).some((tb) => tb.id === pane.tab));
    if (space) return { spaceId: space.id, tabId: pane.tab, address: pane.terminal };
  }
  const space = spaces.find((s) => (s.machine || null) === (machine || null) && s.folder && normPath(s.folder) === root);
  return space ? { spaceId: space.id, tabId: null, address: null } : null;
};

const stats = (add, del) => [add > 0 ? `+${add}` : '', del > 0 ? `-${del}` : ''].filter(Boolean).join(' ');

export const quoteDiffFileText = (f) => `diff ${f.path} (${[f.status, stats(f.additions, f.deletions)].filter(Boolean).join(' ')})`;

export const quoteDiffSummaryText = (data, summary, selected = '') =>
  [`현재 diff${data?.branch ? ` (${data.branch})` : ''}: ${summary.count} files ${stats(summary.additions, summary.deletions)}`.trim(), selected]
    .filter(Boolean).join(' · ');
