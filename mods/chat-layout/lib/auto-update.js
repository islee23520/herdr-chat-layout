export const UPDATE_STATE_KEY = 'chat-layout.update-state';
const CHECK_DELAY_MS = 15_000;
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

export const parseSemver = (raw) => {
  const m = String(raw || '').trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
};

export const isNewerSemver = (remote, current) => {
  const a = parseSemver(remote), b = parseSemver(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
};

export const parseLatestTagFromLsRemote = (stdout) => {
  let best = '';
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const m = /refs\/tags\/(v?\d+\.\d+\.\d+)(?:\^\{\})?$/.exec(line.trim());
    if (m && (!best || isNewerSemver(m[1], best))) best = m[1].replace(/^v/i, '');
  }
  return best;
};

export const readUpdateConfig = async ({ appHome, readTextFile }) => {
  const base = { currentVersion: '', relayUrl: '', repoDir: '', autoApply: true, disabled: false };
  try {
    const modRaw = await readTextFile(`${appHome()}/mods/chat-layout/mod.json`);
    base.currentVersion = String(JSON.parse(modRaw || '{}')?.version || '').trim();
  } catch {}
  try {
    const cfgRaw = await readTextFile(`${appHome()}/chat-layout-update.json`);
    const cfg = JSON.parse(cfgRaw || '{}');
    if (cfg && typeof cfg === 'object') {
      if (typeof cfg.relayUrl === 'string') base.relayUrl = cfg.relayUrl.trim().replace(/\/+$/, '');
      if (typeof cfg.repoDir === 'string') base.repoDir = cfg.repoDir.trim();
      if (typeof cfg.autoApply === 'boolean') base.autoApply = cfg.autoApply;
      if (typeof cfg.disabled === 'boolean') base.disabled = cfg.disabled;
    }
  } catch {}
  return base;
};

export const checkDesktopUpdate = async (deps) => {
  const { exec, appHome, readTextFile, setShared, shared, run, isWin = false } = deps;
  const cfg = await readUpdateConfig({ appHome, readTextFile });
  if (cfg.disabled || !cfg.currentVersion) return { checked: false, available: false };
  let latest = '';
  if (cfg.relayUrl) {
    try {
      const r = await exec('curl', ['-fsSL', '--max-time', '6', `${cfg.relayUrl}/api/health`]);
      const h = JSON.parse(String(r?.stdout || '{}'));
      latest = String(h?.desktopVersion || '').trim().replace(/^v/i, '');
    } catch {}
  }
  if (!latest && cfg.repoDir) {
    try {
      const r = await exec('git', ['-C', cfg.repoDir, 'ls-remote', '--tags', 'origin']);
      latest = parseLatestTagFromLsRemote(r?.stdout || '');
    } catch {}
  }
  const available = Boolean(latest && isNewerSemver(latest, cfg.currentVersion));
  const next = {
    ...(shared?.(UPDATE_STATE_KEY) || {}),
    currentVersion: cfg.currentVersion,
    latestVersion: latest || cfg.currentVersion,
    available,
    relayUrl: cfg.relayUrl,
    repoDir: cfg.repoDir,
    checkedAt: Date.now(),
    updating: false,
  };
  setShared?.(UPDATE_STATE_KEY, next);
  if (available && cfg.autoApply) {
    await applyDesktopUpdate({ ...deps, state: next, isWin });
  }
  return { checked: true, available, currentVersion: cfg.currentVersion, latestVersion: latest };
};

export const applyDesktopUpdate = async ({ exec, shared, setShared, run, notify, state = null, isWin = false }) => {
  const cur = state || shared?.(UPDATE_STATE_KEY) || {};
  if (cur.updating) return { ok: false, reason: 'busy' };
  setShared?.(UPDATE_STATE_KEY, { ...cur, updating: true, error: '' });
  try {
    let r = null;
    if (cur.repoDir) {
      await exec('git', ['-C', cur.repoDir, 'pull', '--ff-only']);
      const py = isWin ? 'python' : 'python3';
      r = await exec(py, ['-B', `${cur.repoDir}/install.py`, '--json']);
    } else if (cur.relayUrl) {
      r = isWin
        ? await exec('powershell', ['-NoProfile', '-Command', `irm '${cur.relayUrl}/install.ps1' | iex`])
        : await exec('bash', ['-lc', `curl -fsSL '${cur.relayUrl}/install.sh' | bash -s -- --relay '${cur.relayUrl}' --no-login`]);
    } else {
      setShared?.(UPDATE_STATE_KEY, { ...cur, updating: false });
      return { ok: false, reason: 'no-source' };
    }
    const ok = r && (r.code === 0 || r.status === 0 || r.ok === true);
    setShared?.(UPDATE_STATE_KEY, {
      ...cur,
      updating: false,
      available: !ok,
      updated: Boolean(ok),
      currentVersion: ok ? (cur.latestVersion || cur.currentVersion) : cur.currentVersion,
      error: ok ? '' : String(r?.stderr || 'update_failed').slice(0, 120),
    });
    if (ok) {
      notify?.(`Gild 데스크톱 v${cur.latestVersion} 자동 업데이트 완료`);
      run?.('layout.switch', { name: 'chat' });
    }
    return { ok: Boolean(ok) };
  } catch (err) {
    setShared?.(UPDATE_STATE_KEY, { ...cur, updating: false, error: String(err?.message || err).slice(0, 120) });
    return { ok: false, error: String(err?.message || err) };
  }
};

export const startAutoUpdateLoop = (view, cx, deps) => {
  if (!view || !cx || deps.checking?.() || view._autoUpdateStarted) return;
  view._autoUpdateStarted = true;
  const tick = () => {
    if (deps.visible && !deps.visible()) return;
    cx.spawn(async () => { await checkDesktopUpdate(deps).catch(() => {}); });
  };
  cx.timer?.after?.(CHECK_DELAY_MS, tick);
  cx.timer?.every?.(CHECK_INTERVAL_MS, tick);
};
