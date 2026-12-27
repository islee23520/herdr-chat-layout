import * as fs from 'fs/promises';
import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { appHome, checking, closeOverlay, exec, hc, notify, panes, props, readTextFile, run, setShared, shared, spaces, terminals } from 'herdr';
import { TARGET_KEY } from '../lib/channels.js';
import { alpha, semanticTokens, shortPath } from '../lib/format.js';
import {
  SPACE_FOLDERS_KEY, buildLaunchCommand, isUsableFolderPath,
  rememberSpaceFolder, resolveWorkspaceFolder,
} from '../lib/launcher.js';
import { execPythonProbe } from '../lib/py-transport.js';
import { buildResumeArgv } from '../lib/session-history.js';
import { badge, dot, uiIcon, uiSpinner } from './primitives.js';

const fmtTime = (ms) => {
  if (!ms || !Number.isFinite(ms)) return '';
  const d = new Date(ms), p = (n) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

export const loadResumeCandidates = (view, cx, cwd, machine, force = false, { notifyStart = true } = {}) => {
  if (checking() || !cx?.spawn) return;
  const scopeCwd = view.launcherResumeAllFolders ? '' : String(cwd || '').trim();
  const key = `${machine || 'local'}|${scopeCwd}`;
  if (!force && view.launcherResumeKey === key && (view.launcherResumeLoading || view.launcherResumeItems)) return;
  view.launcherResumeKey = key;
  view.launcherResumeLoading = true;
  view.launcherResumeError = '';
  if (notifyStart) cx.notify();
  cx.spawn(async (nextCx) => {
    try {
      const appHomePath = appHome();
      const scriptPath = `${appHomePath}/mods/chat-layout/providers/history_probe.py`;
      const scriptSource = machine ? await readTextFile(scriptPath).catch(() => '') : '';
      const res = await execPythonProbe({ exec, args: ['recent', scopeCwd], appHomePath, scriptPath, source: scriptSource, machine: machine || null, timeout: 12000 });
      if (view.launcherResumeKey !== key) return;
      const parsed = res?.stdout ? JSON.parse(res.stdout) : [];
      view.launcherResumeItems = Array.isArray(parsed) ? parsed : [];
    } catch (err) {
      if (view.launcherResumeKey !== key) return;
      view.launcherResumeItems = [];
      view.launcherResumeError = String(err?.message || err || '이전 세션 조회 실패');
    } finally {
      if (view.launcherResumeKey === key) view.launcherResumeLoading = false;
      nextCx.notify();
    }
  });
};

export const renderLauncherResumeTab = ({ view, t, selectedNorm, activeSpaceObj, folder, overlayId, cx }) => {
  const sem = semanticTokens(t);
  const effFolder = isUsableFolderPath(folder)
    ? String(folder).trim()
    : resolveWorkspaceFolder({
      machine: selectedNorm,
      spaceId: activeSpaceObj?.id || '',
      spaceName: activeSpaceObj?.name || '',
      panes: panes(),
      terminals: terminals(),
      spaces: spaces(),
      savedFolders: shared(SPACE_FOLDERS_KEY),
    });
  const activeAddress = String(props()?.activeAddress || '').trim();
  const activeProvider = String(props()?.activeProvider || '').trim().toLowerCase();
  if (cx && (!view.launcherResumeKey || view.launcherResumeKey === '')) {
    loadResumeCandidates(view, cx, effFolder, selectedNorm, false, { notifyStart: false });
  }

  const items = Array.isArray(view.launcherResumeItems) ? view.launcherResumeItems : [];
  const normCmp = (p) => String(p || '').trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const liveAll = terminals().filter((tm) => tm.state === 'live' && (!selectedNorm ? !tm.machine : tm.machine === selectedNorm));
  const liveRows = (!view.launcherResumeAllFolders && effFolder
    ? liveAll.filter((tm) => normCmp(tm.foreground?.cwd || tm.cwd) === normCmp(effFolder))
    : liveAll
  ).slice(0, 8);
  const provFilter = view.launcherResumeProvider || 'all';
  const filtered = provFilter === 'all' ? items : items.filter((it) => it.provider === provFilter);

  const launchResume = (it) => {
    const targetDir = it.cwd || effFolder;
    const argv = buildResumeArgv(it.provider, it.id, targetDir);
    if (!argv) { notify({ title: '이어가기 불가', body: '지원하지 않는 세션 ID입니다.', level: 'error' }); return; }
    if (targetDir) {
      rememberSpaceFolder(
        { machine: selectedNorm, spaceId: activeSpaceObj?.id || '', spaceName: activeSpaceObj?.name || '', folder: targetDir },
        { appHome, fs, shared, setShared, checking },
      );
    }
    const cmd = buildLaunchCommand({ machine: selectedNorm, spaceId: activeSpaceObj ? activeSpaceObj.id : '', folder: targetDir, argv });
    run(cmd.command, cmd.args);
    if (overlayId) closeOverlay(overlayId);
  };

  const sendInPlaceResume = (nextCx) => {
    if (!activeAddress) return;
    nextCx.spawn(async () => {
      const r = await hc(['send', '--force', activeAddress, '/resume']).catch((e) => ({ code: 1, stderr: String(e?.message || e) }));
      notify({ title: r.code === 0 ? '/resume 전송됨' : '전송 실패', body: r.code === 0 ? activeAddress : String(r.stderr || ''), level: r.code === 0 ? 'info' : 'error' });
    });
    if (overlayId) closeOverlay(overlayId);
  };

  const chip = (id, label, on, onClick) => h_flex().id(id).h(24).px(8).rounded(6).items_center().cursor_pointer()
    .bg(on ? alpha(t.accent, 0.2) : t.surface).border(1).border_color(on ? t.accent : t.border)
    .text_size(10.5).font_semibold().text_color(on ? t.accent : t.muted)
    .hover((st) => st.bg(t.hover).border_color(t.accent))
    .on_click(onClick).child(label);

  return v_flex().gap(8)
    .when(Boolean(activeAddress && ['agy', 'claude', 'codex'].includes(activeProvider)), (e) => e.child(
      h_flex().id('ln-res-inplace').px(10).py(7).gap(8).items_center().rounded(8).cursor_pointer()
        .bg(alpha(t.accent, 0.14)).border(1).border_color(t.accent).hover((st) => st.bg(alpha(t.accent, 0.22)))
        .on_click((_ev, nextCx) => sendInPlaceResume(nextCx))
        .child(uiIcon('rotate', 12, t.accent))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_semibold().text_color(t.foreground).child(`현재 세션(${activeAddress}) 안에서 /resume 바로 열기`))
        .child(badge('/resume', t, true))
    ))
    .child(h_flex().gap(5).items_center().flex_wrap()
      .child(chip('ln-res-p-all', '전체', provFilter === 'all', (_e, ncx) => { view.launcherResumeProvider = 'all'; ncx.notify(); }))
      .child(chip('ln-res-p-agy', 'AGY', provFilter === 'agy', (_e, ncx) => { view.launcherResumeProvider = 'agy'; ncx.notify(); }))
      .child(chip('ln-res-p-codex', 'Codex', provFilter === 'codex', (_e, ncx) => { view.launcherResumeProvider = 'codex'; ncx.notify(); }))
      .child(chip('ln-res-p-claude', 'Claude', provFilter === 'claude', (_e, ncx) => { view.launcherResumeProvider = 'claude'; ncx.notify(); }))
      .child(div().flex_1())
      .child(chip('ln-res-scope', view.launcherResumeAllFolders ? '전체 폴더' : (effFolder ? `폴더: ${shortPath(effFolder)}` : '현재 폴더만'), !view.launcherResumeAllFolders && Boolean(effFolder), (_e, ncx) => {
        view.launcherResumeAllFolders = !view.launcherResumeAllFolders;
        loadResumeCandidates(view, ncx, effFolder, selectedNorm, true);
      })))
    .when(liveRows.length > 0, (e) => e.child(
      v_flex().gap(4)
        .child(div().text_size(10).font_semibold().text_color(t.muted).child(`실행 중인 세션으로 이동 (${liveRows.length})`))
        .children(liveRows.map((tm, idx) => h_flex().id(`ln-live-${idx}`).px(9).py(5).gap(7).items_center().rounded(7).cursor_pointer()
          .bg(t.surface).border(1).border_color(t.border).hover((st) => st.bg(t.selected).border_color(t.accent))
          .on_click(() => {
            setShared(TARGET_KEY, tm.address);
            const attached = panes().some((pn) => pn.terminal === tm.address);
            run(attached ? 'agent.focus' : 'terminal.keep', { terminal: tm.address });
            if (overlayId) closeOverlay(overlayId);
          })
          .child(dot(tm.status || 'idle', t))
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_medium().text_color(t.foreground).child(tm.name || tm.address))
          .child(badge(tm.address, t, false))
          .child(badge('이동', t, true))))
    ))
    .child(div().pt(2).text_size(10).font_semibold().text_color(t.muted).child(`이전 세션 이어가기 · Resume (${filtered.length})`))
    .when(Boolean(view.launcherResumeError), (e) => e.child(div().text_size(11).text_color(sem.blocked).child(view.launcherResumeError)))
    .when(Boolean(view.launcherResumeLoading && filtered.length === 0), (e) => e.child(
      h_flex().px(6).py(8).gap(6).items_center().child(uiSpinner(12, t.accent)).child(div().text_size(11.5).text_color(t.muted).child('AGY · Codex · Claude 이전 세션 찾는 중…'))
    ))
    .when(!view.launcherResumeLoading && filtered.length === 0, (e) => e.child(
      div().p(10).rounded(7).bg(t.surface).border(1).border_color(t.border).text_size(11).text_color(sem.subtleText)
        .child(view.launcherResumeAllFolders ? '기록된 로컬 이전 세션이 없습니다.' : '이 폴더와 일치하는 이전 세션이 없습니다. 우측 "현재 폴더만"을 눌러 전체 폴더에서 찾을 수 있습니다.')
    ))
    .children(filtered.slice(0, 20).map((it, idx) =>
      h_flex().id(`ln-res-it-${idx}`).px(10).py(7).gap(8).items_center().rounded(8).cursor_pointer()
        .bg(t.surface).border(1).border_color(t.border).hover((st) => st.bg(t.selected).border_color(t.accent))
        .on_click(() => launchResume(it))
        .child(badge(String(it.provider || '').toUpperCase(), t, it.provider === 'agy'))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(div().text_size(11.5).font_semibold().text_color(t.foreground).truncate().child(it.title || `${it.provider} · ${String(it.id || '').slice(0, 8)}`))
          .child(div().text_size(9.5).text_color(sem.subtleText).truncate().child(`${fmtTime(it.time)}  ·  ${String(it.id || '').slice(0, 8)}  ·  ${it.cwd || effFolder}`)))
        .child(badge('이어가기', t, true))
    ));
};
