import * as fs from 'fs/promises';
import { div } from 'gpui-kit';
import { Input, h_flex, v_flex } from 'gpui-base';
import {
  appHome, checking, closeOverlay, knownAgents, machines, notify,
  pickFolder, props, run, setShared, shared, spaces,
} from 'herdr';
import { DEFAULT_AGENT_KEY } from '../lib/channels.js';
import { alpha, semanticTokens } from '../lib/format.js';
import {
  buildLaunchCommand, buildMachineOptions, isUsableFolderPath,
  loadLauncherAgents, machineKey, resolveDefaultAgentArgv, saveDefaultAgent, spacesForMachine,
} from '../lib/launcher.js';
import {
  openLauncherOverlay as _openLauncherOverlay,
  persistLauncherFolder,
  quickLaunchDefault as _quickLaunchDefault,
  resolveEffectiveLauncherFolder,
} from '../lib/launcher-actions.js';
import { badge, dot, icon, modalHeader, reloadBtn, uiIcon, uiSpinner } from './primitives.js';
import { openMachinesOverlay } from './machines-page.js';
import { loadResumeCandidates, renderLauncherResumeTab } from './launcher-resume.js';

export const openLauncherOverlay = (target, opts) => _openLauncherOverlay(target, opts);
export const quickLaunchDefault = (target) => _quickLaunchDefault(target);

const stepHeader = (num, title, t) =>
  h_flex().gap(6).items_center().pt(4).pb(2)
    .child(div().px(5).py(1).rounded(99).bg(alpha(t.accent, 0.2)).text_size(9.5).font_semibold().text_color(t.accent).child(num))
    .child(div().text_size(10.5).font_semibold().text_color(t.muted).child(title));

export const renderLauncherOverlay = (ctx) => {
  const { view, t } = ctx;
  const sem = semanticTokens(t);
  const overlayId = props()?.overlay;
  const deps = { knownAgents, checking };
  const machineOpts = buildMachineOptions(machines());
  const selectedNorm = view.launcherMachine;
  const selectedKey = machineKey(selectedNorm);
  const selectedOpt = machineOpts.find((m) => m.id === selectedKey) || machineOpts[0];
  const machineSpaces = spacesForMachine(spaces(), selectedNorm);
  const activeSpaceObj = machineSpaces.find((s) => s.id === view.launcherSpaceId) || null;
  const tabMode = view.launcherTab === 'resume' ? 'resume' : 'new';
  const agentList = view.launcherAgentsByMachine.get(selectedKey) || [];
  const installed = agentList.filter((a) => a.installed);
  const missing = agentList.filter((a) => !a.installed);
  const savedDef = shared(DEFAULT_AGENT_KEY) || null;
  const defArgv = resolveDefaultAgentArgv(savedDef, installed);

  const isSameDefault = (a) => Boolean(savedDef && (
    (savedDef.key && a.key && String(savedDef.key).toLowerCase() === String(a.key).toLowerCase())
    || (savedDef.name && a.name && String(savedDef.name).toLowerCase() === String(a.name).toLowerCase())
  ));

  const effectiveFolder = () => resolveEffectiveLauncherFolder({
    folder: view.launcherFolder, machine: selectedNorm, spaceObj: activeSpaceObj, allowMachineFallback: !activeSpaceObj,
  });

  const applyFolder = (nextFolder, cx, reloadResume = true) => {
    const clean = String(nextFolder || '').trim();
    view.launcherFolder = clean;
    view.launcherFolderInput?.set_value?.(clean);
    view.launcherResumeAllFolders = !isUsableFolderPath(clean);
    view.launcherResumeKey = '';
    if (reloadResume && tabMode === 'resume') loadResumeCandidates(view, cx, clean, view.launcherMachine, true);
    cx.notify();
  };

  const launch = (argv) => {
    const folder = effectiveFolder();
    persistLauncherFolder({ machine: selectedNorm, spaceObj: activeSpaceObj, folder });
    const cmd = buildLaunchCommand({ machine: selectedNorm, spaceId: activeSpaceObj ? activeSpaceObj.id : '', folder, argv });
    run(cmd.command, cmd.args);
    if (overlayId) closeOverlay(overlayId);
  };

  const toggleDefault = (agent, cx) => {
    const next = isSameDefault(agent) ? null : agent;
    cx.spawn(async (cx) => {
      try {
        await saveDefaultAgent(next, { appHome, fs, setShared });
        notify({ title: next ? '기본 에이전트 저장' : '기본 에이전트 해제', body: next ? `${next.name || next.key} (으)로 저장했습니다.` : '해제했습니다.', level: 'info' });
      } catch (err) {
        notify({ title: '저장 실패', body: String(err?.message || err), level: 'error' });
      } finally { cx.notify(); }
    });
  };

  const selectMachine = (m, cx) => {
    if (!m.ready && m.status === 'unavailable') return;
    view.launcherMachine = m.name;
    view.launcherSpaceId = '';
    const nextFolder = resolveEffectiveLauncherFolder({ machine: m.name, allowMachineFallback: true });
    loadLauncherAgents(view, cx, m.name, deps, false);
    applyFolder(nextFolder, cx, true);
  };

  const selectSpace = (s, cx) => {
    view.launcherSpaceId = s ? s.id : '';
    const nextFolder = s ? resolveEffectiveLauncherFolder({ machine: selectedNorm, spaceObj: s }) : view.launcherFolder;
    applyFolder(nextFolder, cx, true);
  };

  const browseLocalFolder = (cx) => {
    if (checking()) return;
    cx.spawn(async (cx) => {
      try {
        const picked = await pickFolder({ prompt: 'Select Folder' });
        if (picked) {
          persistLauncherFolder({ machine: selectedNorm, spaceObj: activeSpaceObj, folder: picked });
          applyFolder(picked, cx, true);
        }
      } catch (err) { notify({ title: '폴더 선택 실패', body: String(err?.message || err), level: 'error' }); }
    });
  };

  const pillBtn = (id, label, active, onClick, status, disabled = false, iconName = null) =>
    h_flex().id(id).px(9).py(5).gap(6).items_center().rounded(7)
      .bg(active ? t.selected : t.surface).border(1).border_color(active ? t.accent : t.border)
      .when(!disabled, (e) => e.cursor_pointer().hover((st) => st.bg(active ? t.selected : t.hover)).on_click(onClick))
      .when(disabled, (e) => e.opacity(0.45))
      .when(Boolean(status), (e) => e.child(dot(status, t)))
      .when(Boolean(iconName), (e) => e.child(uiIcon(iconName, 11, active ? t.accent : t.muted)))
      .child(div().text_size(11.5).font_medium().text_color(active ? t.foreground : t.muted).child(label));

  const agentRow = (id, agentObj, prog, title, cmdText, isReady, onClick) => {
    const starred = isReady && agentObj && isSameDefault(agentObj);
    return h_flex().id(id).px(10).py(7).gap(9).items_center().rounded(8)
      .bg(starred ? alpha(t.selected, 0.7) : t.surface).border(1).border_color(starred ? t.accent : t.border)
      .when(isReady, (e) => e.cursor_pointer().hover((st) => st.bg(t.selected).border_color(t.accent)).on_click(onClick))
      .when(!isReady, (e) => e.opacity(0.5))
      .child(icon(prog, t, 26))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().text_size(12).font_semibold().text_color(t.foreground).truncate().child(title))
        .child(div().text_size(10).text_color(sem.subtleText).truncate().child(cmdText)))
      .when(Boolean(isReady && agentObj), (e) => e.child(
        h_flex().id(`${id}-def`).px(7).py(3).gap(4).items_center().rounded(5).cursor_pointer()
          .bg(starred ? alpha(t.accent, 0.22) : t.raised).border(1).border_color(starred ? t.accent : t.border)
          .text_size(10).font_semibold().text_color(starred ? t.accent : t.muted)
          .hover((st) => st.border_color(t.accent).text_color(t.accent))
          .on_click((_e, cx) => { cx.stop_propagation(); toggleDefault(agentObj, cx); })
          .child(uiIcon('pin', 10.5, starred ? t.accent : t.muted))
          .child('기본')
      ))
      .when(!isReady, (e) => e.child(badge('미설치', t, false)))
      .when(isReady, (e) => e.child(badge('실행', t, true)));
  };

  return v_flex().id('ln-root').size_full().bg(t.popover).text_color(t.foreground)
    .border(1).border_color(t.border).overflow_hidden()
    .on_key_down((e, cx) => {
      const k = String(e.key || '').toLowerCase();
      if (k === 'escape') { if (overlayId) closeOverlay(overlayId); cx.stop_propagation(); }
      else if (k === 'enter' && tabMode === 'resume') {
        const eff = effectiveFolder();
        view.launcherResumeAllFolders = !isUsableFolderPath(eff);
        loadResumeCandidates(view, cx, eff, selectedNorm, true);
        cx.stop_propagation();
      }
    })
    .child(modalHeader(t, {
      id: 'ln-hdr',
      iconName: 'terminal',
      title: tabMode === 'resume' ? '이전 세션 이어가기 · 이동' : '에이전트 · 터미널 실행',
      actions: [reloadBtn('ln-reload', Boolean(tabMode === 'resume' ? view.launcherResumeLoading : view.launcherLoading), t, (_e, cx) => {
        if (tabMode === 'resume') loadResumeCandidates(view, cx, effectiveFolder(), selectedNorm, true);
        else loadLauncherAgents(view, cx, selectedNorm, deps, true);
      })],
      closeId: 'ln-close',
      onClose: () => { if (overlayId) closeOverlay(overlayId); },
    }))
    .child(h_flex().px(14).py(7).gap(6).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .child(pillBtn('ln-tab-new', '새 세션 시작', tabMode === 'new', (_e, cx) => { view.launcherTab = 'new'; cx.notify(); }, null, false, 'plus'))
      .child(pillBtn('ln-tab-resume', '이전 세션 이어가기 (Resume)', tabMode === 'resume', (_e, cx) => {
        view.launcherTab = 'resume';
        const eff = effectiveFolder();
        if (isUsableFolderPath(eff) && !view.launcherFolder) {
          view.launcherFolder = eff;
          view.launcherFolderInput?.set_value?.(eff);
        }
        loadResumeCandidates(view, cx, eff, selectedNorm, false);
        cx.notify();
      }, null, false, 'rotate')))
    .child(v_flex().id('launcher-scroll').flex_1().min_h(0).overflow_y_scrollbar().p(14).gap(10)
      .child(v_flex().gap(6)
        .child(h_flex().items_center().justify_between()
          .child(stepHeader('1', '실행 머신', t))
          .child(h_flex().id('ln-machines-status').h(22).px(7).gap(4).rounded(5).items_center().cursor_pointer()
            .bg(t.raised).border(1).border_color(t.border).text_size(10).font_medium().text_color(t.muted)
            .hover((st) => st.bg(t.hover).border_color(t.accent).text_color(t.foreground))
            .on_click(() => { if (overlayId) closeOverlay(overlayId); openMachinesOverlay(); })
            .child(uiIcon('globe', 10, t.accent)).child('연결 상태 보기')))
        .child(h_flex().flex_wrap().gap(6).children(machineOpts.map((m) => {
          const unavailable = !m.ready && m.status === 'unavailable';
          return pillBtn(
            `ln-m-${m.id}`,
            m.label,
            m.id === selectedKey,
            (_e, cx) => selectMachine(m, cx),
            m.ready ? 'done' : m.status === 'loading' ? 'working' : 'blocked',
            unavailable
          );
        }))))
      .child(v_flex().gap(6).child(stepHeader('2', '스페이스 · 작업 폴더', t))
        .child(h_flex().flex_wrap().gap(6)
          .child(pillBtn('ln-sp-new', '새 스페이스', !activeSpaceObj, (_e, cx) => selectSpace(null, cx), null, false, 'plus'))
          .children(machineSpaces.map((s) => pillBtn(`ln-sp-${s.id}`, `# ${s.name}`, activeSpaceObj?.id === s.id, (_e, cx) => selectSpace(s, cx)))))
        .child(h_flex().gap(6).items_center()
          .when(Boolean(view.launcherFolderInput), (e) => e.child(Input.new(view.launcherFolderInput).flex_1().h(30).px(8).rounded(6).bg(t.surface).border(1).border_color(t.input).text_size(11.5).text_color(t.foreground)))
          .when(tabMode === 'resume', (e) => e.child(
            h_flex().id('ln-apply-folder').h(30).px(9).gap(4).flex_shrink(0).items_center().justify_center().rounded(6).cursor_pointer()
              .bg(alpha(t.accent, 0.16)).border(1).border_color(t.accent).text_size(11).font_semibold().text_color(t.accent)
              .hover((st) => st.bg(alpha(t.accent, 0.26)))
              .on_click((_e, cx) => {
                const eff = effectiveFolder();
                view.launcherResumeAllFolders = !isUsableFolderPath(eff);
                loadResumeCandidates(view, cx, eff, selectedNorm, true);
              })
              .child(uiIcon('search', 11, t.accent))
              .child('조회')
          ))
          .when(selectedNorm === null, (e) => e.child(
            h_flex().id('ln-pick-folder').h(30).px(10).gap(5).flex_shrink(0).items_center().justify_center().rounded(6).cursor_pointer()
              .bg(t.surface).border(1).border_color(t.border).text_size(11).text_color(t.muted)
              .hover((st) => st.bg(t.hover).text_color(t.foreground))
              .on_click((_e, cx) => browseLocalFolder(cx))
              .child(uiIcon('folder', 11.5, t.muted))
              .child('폴더 선택')
          ))))
      .when(tabMode === 'resume', (e) => e.child(renderLauncherResumeTab({ view, t, selectedNorm, activeSpaceObj, folder: effectiveFolder(), overlayId, cx: ctx.cx })))
      .when(tabMode === 'new', (e) => e.child(v_flex().gap(6).child(stepHeader('3', '에이전트 · 셸', t))
        .when(Boolean(savedDef && defArgv), (e) => e.child(
          h_flex().id('ln-run-default').w_full().min_w(0).px(10).py(7).gap(8).items_center().rounded(8).cursor_pointer()
            .bg(alpha(t.accent, 0.16)).border(1).border_color(t.accent)
            .hover((st) => st.bg(alpha(t.accent, 0.25)))
            .on_click(() => launch(defArgv))
            .child(uiIcon('sparkles', 13, t.accent))
            .child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(t.foreground).child(`기본 에이전트로 바로 실행: ${savedDef.name || savedDef.key}`))
            .child(badge(defArgv.join(' '), t, true))
        ))
        .when(Boolean(view.launcherError), (e) => e.child(div().text_size(11).text_color(sem.blocked).child(view.launcherError)))
        .when(view.launcherLoading && agentList.length === 0, (e) => e.child(
          h_flex().px(6).py(8).gap(6).items_center()
            .child(uiSpinner(12, t.accent))
            .child(div().text_size(11.5).text_color(t.muted).child('설치된 에이전트 확인 중…'))
        ))
        .child(agentRow('ln-plain-term', null, { icon: 'icons/shell.svg', tint: true }, 'Plain Terminal (shell)', '기본 셸 열기', true, () => launch(null)))
        .children(installed.map((a, i) => agentRow(`ln-ag-${i}`, a, a, a.name || a.key, (a.run || []).join(' '), true, () => launch(a.run))))
        .when(missing.length > 0, (e) => e.child(div().pt(4).text_size(10).text_color(sem.subtleText).child('미설치')))
        .children(missing.map((a, i) => agentRow(`ln-ms-${i}`, a, a, a.name || a.key, (a.run || []).join(' '), false, null))))))
    .child(h_flex().h(32).flex_shrink(0).px(14).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(10).text_color(sem.subtleText)
      .child(`${selectedOpt?.label || 'This machine (local)'} · ${activeSpaceObj ? `# ${activeSpaceObj.name}` : '새 스페이스'} · 기본 지정 후 즉시 실행 · [Esc] 닫기`));
};
