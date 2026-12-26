import { agents, checking, exec, focused, hc, home, layout, panes, readTextFile, setShared, shared, spaces, terminals, watchFolder, window as appWindow } from 'herdr';
import { buildArtifactListBundle, buildInspectorBundle, reconcileSessionArtifact, resolveFocusedTarget, sameArtifactRef } from './artifact-state.js';
import { ARTIFACT_KEY, ARTIFACT_LIST_KEY, DORI_FEED_KEY, INSPECTOR_DATA_KEY, TARGET_KEY, WORKSPACE_SYNC_KEY, buildChannelItems, collectLiveChildren, describeSubTerminal, findNode, resolveTargetMachine } from './channels.js';
import { enrichDoriHcTarget } from './dori-hc-sessions.js';
import { DORI_INFO_KEY, isDoriAddress, makeDoriTarget } from './dori-state.js';
import { extractDoriMediaArtifacts } from './dori-threads.js';
import { baseName } from './format.js';
import { IMG_EXT_RE, normalizeFilePath } from './media.js';
import { collectProjectSessions, isRoomAddress, makeRoomTarget, parseRoomAddress } from './project-room.js';
import { sameArtifactBundle, sameInspectorBundle } from './perf-memo.js';
import { buildPythonCandidates } from './py-transport.js';
import { getActiveDrawerOverlayId } from './right-drawer.js';
import { needsPanelRefresh, startWorkspaceWatcher } from './workspace-sync.js';
import { detectProvider, probeProvider } from '../providers/index.js';

const getTerminalMode = () => Boolean(findNode(layout(), 'feed')?.hidden) && !Boolean(findNode(layout(), 'thread')?.hidden);

export const getFocusedSessionTarget = () => {
  const savedAddr = shared(TARGET_KEY), doriInfo = shared(DORI_INFO_KEY), terminalMode = getTerminalMode();
  if (!terminalMode && isDoriAddress(savedAddr) && doriInfo?.detected) return makeDoriTarget(doriInfo);
  const allSpaces = spaces(), allP = panes(), allA = agents(), live = terminals().filter((tm) => tm.state === 'live');
  if (!terminalMode && isRoomAddress(savedAddr)) {
    const { spaceId, workspaceCwd } = parseRoomAddress(savedAddr);
    const sp = allSpaces.find((s) => s.id === spaceId) || allSpaces.find((s) => s.active);
    if (sp) return makeRoomTarget(sp, collectProjectSessions({ space: sp, workspaceCwd, allSpaces, allPanes: allP, allAgents: allA, liveTerminals: live, doriHcData: shared(DORI_FEED_KEY)?.hc || null, doriInfo }), workspaceCwd);
  }
  const channel = allSpaces.find((s) => s.active);
  const { allItems } = buildChannelItems(channel, allP, allA, live);
  const resolved = resolveFocusedTarget({ channel, allItems, savedAddr, focusedTerm: focused()?.terminal, terminalMode });
  if (!terminalMode && savedAddr && resolved?.address !== savedAddr) {
    const headless = live.find((tm) => tm?.address === savedAddr);
    if (headless) return enrichDoriHcTarget(describeSubTerminal(headless, null), shared(DORI_FEED_KEY)?.hc, live, doriInfo?.machine || null);
  }
  return enrichDoriHcTarget(resolved, shared(DORI_FEED_KEY)?.hc, live, doriInfo?.machine || null);
};

export const publishSessionArtifacts = (
  target,
  nativeState,
  { loading = false, rememberedPath = null, guardCurrent = true } = {},
) => {
  if (!target?.address) {
    setShared(ARTIFACT_LIST_KEY, buildArtifactListBundle({ target: null }));
    setShared(INSPECTOR_DATA_KEY, buildInspectorBundle({ target: null }));
    if (shared(ARTIFACT_KEY) != null) setShared(ARTIFACT_KEY, null);
    return;
  }
  if (guardCurrent) {
    const cur = getFocusedSessionTarget();
    if (cur?.address && cur.address !== target.address) return;
  }
  const provider = detectProvider(target);
  const doriItems = target.isDori ? extractDoriMediaArtifacts(shared(DORI_FEED_KEY)?.turns || []) : [];
  const items = target.isDori ? doriItems : (nativeState?.artifacts || []);
  const nextBundle = buildArtifactListBundle({ target, items, loading, provider });
  if (!sameArtifactBundle(shared(ARTIFACT_LIST_KEY), nextBundle)) setShared(ARTIFACT_LIST_KEY, nextBundle);
  if (nativeState || loading || shared(INSPECTOR_DATA_KEY)?.address !== target.address) {
    const nextInsp = buildInspectorBundle({ target, nativeState, loading, provider });
    if (!sameInspectorBundle(shared(INSPECTOR_DATA_KEY), nextInsp)) setShared(INSPECTOR_DATA_KEY, nextInsp);
  }
  const bundle = shared(ARTIFACT_LIST_KEY) || nextBundle;
  const prevArt = shared(ARTIFACT_KEY);
  const nextArt = reconcileSessionArtifact({
    sessionAddr: target.address,
    machine: bundle.machine,
    items: bundle.items,
    currentArt: prevArt,
    rememberedPath,
  });
  if (!sameArtifactRef(prevArt, nextArt)) setShared(ARTIFACT_KEY, nextArt);
};

const READ_TEXT_PY = 'import os,sys; p=os.path.expanduser(sys.argv[1]); sys.stdout.write(open(p,"r",encoding="utf-8",errors="replace").read(524288)) if os.path.isfile(p) else sys.exit(1)';

export const runLoadArtifact = (view, cx, artOverride, propsObj, force = false, silent = false) => {
  const p = artOverride || propsObj || {};
  let fp = normalizeFilePath(p.path || '');
  const machine = p.machine || null;
  if (!machine && fp.startsWith('~/')) {
    const h = String(home() || '').replace(/[\\/]+$/, '');
    if (h) fp = `${h}/${fp.slice(2)}`;
  }
  const key = `${fp}|${machine || ''}`;
  if (!fp) {
    view.artifactError = '파일 경로가 없습니다.';
    return;
  }
  if (!force && key === view.artifactLoadedKey && !view.artifactLoading) return;
  const quiet = silent && key === view.artifactLoadedKey && !view.artifactError && !view.artifactLoading;
  view.artifactLoadedKey = key; view.artifactLoading = !quiet;
  view.artifactError = null;
  cx.spawn(async (cx) => {
    try {
      let text = await readTextFile(fp, machine ? { on: machine } : undefined).catch(() => null);
      if (text == null && machine) {
        const res = await hc(['file', 'read', '--on', machine, fp]).catch(() => null);
        if (res?.code === 0) text = res.stdout ?? '';
      }
      if (text == null) {
        const opts = machine ? { on: machine, timeout: 8000 } : { timeout: 6000 };
        for (const [py, pre] of buildPythonCandidates(machine)) {
          const res = await exec(py, [...pre, '-B', '-X', 'utf8', '-c', READ_TEXT_PY, fp], opts).catch(() => null);
          if (res?.code === 0) { text = res.stdout ?? ''; break; }
        }
      }
      if (view.artifactLoadedKey !== key || (quiet && text == null)) return;
      view.artifactContent = text ?? '';
      view.artifactError = text == null ? '파일을 찾을 수 없습니다.' : null;
    } catch (err) {
      if (view.artifactLoadedKey !== key) return;
      view.artifactError = String(err?.message || err || '아티팩트 읽기 실패');
    } finally {
      if (view.artifactLoadedKey === key) {
        view.artifactLoading = false;
        cx.notify();
      }
    }
  });
};

const clearLoadedPreview = (view) => { view.artifactContent = ''; view.artifactError = null; view.artifactLoadedKey = ''; view.artifactLoading = false; };

export const runStartArtifactSync = (view, cx) => {
  view.sidebarSessionAddr = null; view.selectedBySession = new Map();
  view.sidebarProbingAddr = null; view.sidebarLastProbeAt = new Map(); view.lastFocusedTerm = null;

  const probeSidebarSession = (target, force = false) => {
    if (checking() || !target?.address || detectProvider(target) === 'generic') return;
    if (view.sidebarProbingAddr === target.address) return;
    if (!force && (Date.now() - (view.sidebarLastProbeAt.get(target.address) || 0)) < 3500) return;
    view.sidebarProbingAddr = target.address;
    view.sidebarLastProbeAt.set(target.address, Date.now());
    cx.spawn(async (cx) => {
      try {
        const live = terminals().filter((tm) => tm.state === 'live');
        const kids = collectLiveChildren(target.address, live).map((tm) => describeSubTerminal(tm, target));
        const next = await probeProvider(target, '', kids);
        if (getFocusedSessionTarget()?.address !== target.address) return;
        const remembered = view.selectedBySession.get(target.address) || null;
        publishSessionArtifacts(target, next, { loading: false, rememberedPath: remembered, guardCurrent: true });
        const machine = resolveTargetMachine(target);
        for (const art of (next?.artifacts || []).filter((a) => a.kind === 'image').slice(0, 8)) {
          const kind = machine ? 'remote' : 'local';
          view.imgCache.ensure(cx, { key: `${kind}|${kind === 'remote' ? machine : ''}|${art.path}`, src: art.path, label: art.name, kind, machine, explicit: true });
        }
      } finally {
        if (view.sidebarProbingAddr === target.address) view.sidebarProbingAddr = null;
        cx.notify();
      }
    });
  };

  // The agent's resolved cwd (e.g. a worktree) wins over the pane cwd.
  const watchTarget = (cur = getFocusedSessionTarget(), insp = shared(INSPECTOR_DATA_KEY)) => (cur?.address && insp?.address === cur.address && insp.cwd ? { ...cur, cwd: insp.cwd } : cur);
  startWorkspaceWatcher(view, cx, { getTarget: watchTarget, watchFolder, setShared, shared, checking, isVisible: () => appWindow()?.visible !== false });

  cx.timer.every(1000, (cx) => {
    if (checking() || appWindow()?.visible === false) return;
    const tree = layout();
    const sidebarHidden = Boolean(findNode(tree, 'artifact-pane')?.hidden) && !getActiveDrawerOverlayId(shared);
    const terminalMode = Boolean(findNode(tree, 'feed')?.hidden) && !Boolean(findNode(tree, 'thread')?.hidden);
    const focusedTerm = focused()?.terminal || null;
    if (terminalMode && focusedTerm && focusedTerm !== view.lastFocusedTerm) {
      view.lastFocusedTerm = focusedTerm;
      const channel = spaces().find((s) => s.active);
      const live = terminals().filter((tm) => tm.state === 'live');
      const { allItems } = buildChannelItems(channel, panes(), agents(), live);
      if (allItems.some((it) => it.address === focusedTerm)) setShared(TARGET_KEY, focusedTerm);
    } else if (!terminalMode) {
      view.lastFocusedTerm = focusedTerm;
    }
    if (sidebarHidden) return;

    const cur = getFocusedSessionTarget();
    if (!cur?.address) {
      if (view.sidebarSessionAddr !== null) {
        view.sidebarSessionAddr = null;
        clearLoadedPreview(view);
        publishSessionArtifacts(null, null, { guardCurrent: false });
        cx.notify();
      }
      return;
    }

    const remembered = view.selectedBySession.get(cur.address) || null;
    if (cur.address !== view.sidebarSessionAddr) {
      view.sidebarSessionAddr = cur.address;
      clearLoadedPreview(view);
      view.viewerZoom = 1;
      const bundle = shared(ARTIFACT_LIST_KEY);
      if (bundle?.address === cur.address) {
        publishSessionArtifacts(cur, { artifacts: bundle.items || [] }, {
          loading: Boolean(bundle.loading),
          rememberedPath: remembered,
          guardCurrent: false,
        });
      } else {
        publishSessionArtifacts(cur, null, {
          loading: detectProvider(cur) !== 'generic',
          rememberedPath: remembered,
          guardCurrent: false,
        });
        probeSidebarSession(cur, true);
      }
      cx.notify();
    } else {
      const bundle = shared(ARTIFACT_LIST_KEY);
      if (bundle?.address !== cur.address) {
        publishSessionArtifacts(cur, null, {
          loading: detectProvider(cur) !== 'generic',
          rememberedPath: remembered,
          guardCurrent: false,
        });
        probeSidebarSession(cur, true);
        cx.notify();
      } else {
        if (terminalMode && detectProvider(cur) !== 'generic' && shared(INSPECTOR_DATA_KEY)?.address !== cur.address) probeSidebarSession(cur, false);
        const doriChanged = cur.isDori && extractDoriMediaArtifacts(shared(DORI_FEED_KEY)?.turns || []).length !== (bundle.items || []).length;
        const curArt = shared(ARTIFACT_KEY);
        if (doriChanged || (curArt?.session && curArt.session !== cur.address) || (!curArt && (bundle.items || []).length > 0)) {
          publishSessionArtifacts(cur, cur.isDori ? null : { artifacts: bundle.items || [] }, {
            loading: Boolean(bundle.loading),
            rememberedPath: remembered,
            guardCurrent: false,
          });
          cx.notify();
        }
      }
    }

    const sync = shared(WORKSPACE_SYNC_KEY);
    if (view.sidebarProbingAddr !== cur.address && needsPanelRefresh({ syncState: sync, lastRev: view.syncRev || 0, cwd: watchTarget()?.cwd, address: cur.address })) {
      view.syncRev = sync.rev;
      probeSidebarSession(cur, true);
      const open = shared(ARTIFACT_KEY);
      if (open?.path && open.kind !== 'image' && !IMG_EXT_RE.test(String(open.path))) runLoadArtifact(view, cx, open, null, true, true);
      cx.notify();
    }
    const art = shared(ARTIFACT_KEY);
    if (art?.path && (!art.session || art.session === cur.address)) {
      view.selectedBySession.set(cur.address, art.path);
      const isImg = art.kind === 'image' || IMG_EXT_RE.test(String(art.path));
      if (isImg) {
        const k = art.machine ? 'remote' : 'local';
        const key = `${k}|${k === 'remote' ? art.machine : ''}|${art.path}`;
        if (!view.imgCache.get(key)) {
          view.imgCache.ensure(cx, {
            key, src: art.path, label: art.name || baseName(art.path), kind: k, machine: art.machine || null, explicit: true,
          });
        }
      } else if (`${art.path}|${art.machine || ''}` !== view.artifactLoadedKey) {
        view.loadArtifact(cx, art, false);
      }
    } else if (view.artifactContent || view.artifactError || view.artifactLoadedKey) {
      clearLoadedPreview(view);
      cx.notify();
    }
  });
};
