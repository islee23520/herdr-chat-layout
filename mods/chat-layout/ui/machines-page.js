import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { agents, checking, closeOverlay, exec, machines, openOverlay, props, spaces } from 'herdr';
import { alpha, semanticTokens } from '../lib/format.js';
import { formatBytes, mergeMachineStatus } from '../lib/machines-status.js';
import { openLauncherOverlay } from './launcher.js';
import { badge, dot, modalHeader, reloadBtn, uiIcon, uiSpinner } from './primitives.js';

const PROBE_PATH = 'mods/chat-layout/providers/machines_probe.py';

export const openMachinesOverlay = () => {
  openOverlay({
    mod: 'chat-layout',
    props: { role: 'machines' },
    kind: 'dialog',
    width: 720,
    height: 620,
  });
};

export const loadMachinesStatus = (view, cx, { exec: execFn = exec, checking: chk = checking, readTextFile } = {}, force = false) => {
  if (chk?.() || (view.machinesLoading && !force)) return;
  view.machinesLoading = true;
  view.machinesError = '';
  cx?.notify?.();
  cx.spawn(async (nextCx) => {
    try {
      let script = view._machinesProbeSrc || '';
      if (!script && readTextFile) {
        script = await readTextFile(PROBE_PATH).catch(() => '');
        if (script) view._machinesProbeSrc = script;
      }
      const cmd = script
        ? execFn('python3', ['-B', '-c', script])
        : execFn('python3', ['-B', PROBE_PATH]);
      const res = await cmd;
      const out = String(res?.stdout || '').trim();
      const parsed = out ? JSON.parse(out) : null;
      if (parsed && parsed.ok) {
        view.machinesProbe = parsed;
        view.machinesError = '';
      } else {
        view.machinesError = String(res?.stderr || '머신 상태 프로브 응답이 비어 있습니다.').trim().slice(0, 180);
      }
    } catch (err) {
      view.machinesError = String(err?.message || err).slice(0, 180);
    } finally {
      view.machinesLoading = false;
      nextCx.notify();
    }
  });
};

export const initMachinesPage = (view, cx, deps) => {
  view.machinesRevokedOpen = false;
  view.machinesDevicesOpen = true;
  loadMachinesStatus(view, cx, deps, false);
};

const statCard = (id, title, main, sub, toneDot, t) =>
  v_flex().id(id).flex_1().min_w(0).p(10).gap(3).rounded(8).bg(t.surface).border(1).border_color(t.border)
    .child(h_flex().gap(5).items_center()
      .when(Boolean(toneDot), (e) => e.child(dot(toneDot, t)))
      .child(div().text_size(10).font_semibold().text_color(t.muted).truncate().child(title)))
    .child(div().text_size(15).font_semibold().text_color(t.foreground).truncate().child(main))
    .child(div().text_size(10).text_color(t.dim).truncate().child(sub));

export const renderMachinesOverlay = ({ view, t, readTextFile }) => {
  const sem = semanticTokens(t);
  const overlayId = props()?.overlay;
  const merged = mergeMachineStatus({
    probe: view.machinesProbe,
    herdrMachines: machines(),
    spaces: spaces(),
    agents: agents(),
  });
  const s = merged.summary;
  const uplinkDot = s.uplinkState === 'up' ? 'done' : (s.uplinkState === 'local-only' ? 'idle' : 'working');
  const uplinkLabel = s.uplinkState === 'up' ? '릴레이 연결됨' : (s.uplinkState === 'local-only' ? '로컬 전용' : s.uplinkState);
  const uplinkSub = s.relayHost
    ? `${s.relayHost}${s.uplinkSince ? ` · ${s.uplinkSince}` : ''}`
    : (s.hostAvailable ? (s.meshError || '메시 상태 확인 중') : 'doriface-host 미설치 · hc 기준');

  const launchOnMachine = (row) => {
    if (overlayId) closeOverlay(overlayId);
    openLauncherOverlay({ machine: row.name, spaceId: '', folder: '' });
  };

  const renderMachineCard = (row) => {
    const healthy = row.lineInfo.healthy;
    const toneColor = row.lineInfo.dot === 'blocked' ? sem.blocked : (row.lineInfo.dot === 'working' ? sem.working : (healthy ? t.accent : t.muted));
    const trafficText = (row.received > 0 || row.sent > 0) ? `↓ ${formatBytes(row.received)}  ↑ ${formatBytes(row.sent)}` : '';
    const metaBits = [
      row.host && row.host !== row.label ? row.host : '',
      row.hcVersion ? `hc ${row.hcVersion}` : '',
      row.lastSync ? `동기화 ${row.lastSync}` : '',
      row.fingerprintShort ? `FP ${row.fingerprintShort}` : '',
    ].filter(Boolean).join(' · ');

    return v_flex().id(`mc-card-${row.key}`).p(10).gap(6).rounded(8).bg(t.surface)
      .border(1).border_color(row.lineInfo.dot === 'blocked' ? alpha(sem.blocked, 0.55) : (row.isSelf ? alpha(t.accent, 0.45) : t.border))
      .child(h_flex().w_full().min_w(0).gap(7).items_center()
        .child(dot(row.lineInfo.dot, t))
        .child(div().text_size(12.5).font_semibold().text_color(t.foreground).truncate().child(row.label))
        .child(h_flex().h(18).px(6).rounded(99).items_center().bg(alpha(toneColor, 0.14)).border(1).border_color(alpha(toneColor, 0.4))
          .text_size(9.5).font_semibold().text_color(toneColor).child(row.lineInfo.label))
        .child(badge(row.transport, t, row.viaMesh))
        .when(row.presence && !row.isSelf, (e) => e.child(badge('활성', t, true)))
        .child(div().flex_1())
        .when(row.agents.total > 0, (e) => e.child(badge(`에이전트 ${row.agents.total}`, t, row.agents.working > 0)))
        .when(healthy, (e) => e.child(
          h_flex().id(`mc-new-${row.key}`).tooltip('이 머신에서 새 세션 실행').h(22).px(7).gap(3).rounded(5).cursor_pointer().items_center()
            .bg(t.raised).border(1).border_color(t.border).text_size(10).font_semibold().text_color(t.foreground)
            .hover((st) => st.bg(t.hover).border_color(t.accent))
            .on_click(() => launchOnMachine(row))
            .child(uiIcon('plus', 10, t.accent)).child('새 세션')
        )))
      .when(Boolean(metaBits || trafficText), (e) => e.child(
        h_flex().w_full().min_w(0).gap(8).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(10).text_color(t.muted).child(metaBits || '메시 멤버'))
          .when(Boolean(trafficText), (x) => x.child(div().flex_shrink(0).text_size(10).text_color(t.dim).child(trafficText)))
      ))
      .when(row.spaces.length > 0, (e) => e.child(
        h_flex().flex_wrap().gap(4).children(row.spaces.slice(0, 8).map((sp, i) => badge(`# ${sp}`, t, false)))
      ))
      .when(Boolean(row.lineReason), (e) => e.child(
        div().px(8).py(4).rounded(5).bg(alpha(sem.blocked, 0.12)).border(1).border_color(alpha(sem.blocked, 0.4))
          .text_size(10.5).text_color(sem.blocked).child(`진단: ${row.lineReason}`)
      ));
  };

  return v_flex().id('mc-root').size_full().bg(t.popover).text_color(t.foreground).border(1).border_color(t.border).overflow_hidden()
    .on_key_down((e, cx) => {
      if (String(e.key || '').toLowerCase() === 'escape') { if (overlayId) closeOverlay(overlayId); cx.stop_propagation(); }
    })
    .child(modalHeader(t, {
      id: 'mc-hdr',
      iconName: 'globe',
      title: '머신 · 메시 연결 상태',
      actions: [
        ...(s.hostVersion ? [badge(s.hostVersion, t, false)] : []),
        ...(s.hcVersion ? [badge(s.hcVersion, t, false)] : []),
        reloadBtn('mc-reload', Boolean(view.machinesLoading), t, (_e, cx) => loadMachinesStatus(view, cx, { exec, checking, readTextFile }, true), '연결 상태 새로고침'),
      ],
      closeId: 'mc-close',
      onClose: () => { if (overlayId) closeOverlay(overlayId); },
    }))
    .child(v_flex().id('mc-scroll').flex_1().min_h(0).overflow_y_scrollbar().p(14).gap(10)
      .child(h_flex().w_full().gap(8)
        .child(statCard('mc-stat-uplink', 'RELAY UPLINK', uplinkLabel, uplinkSub, uplinkDot, t))
        .child(statCard('mc-stat-mesh', 'MESH MACHINES', `${s.connected} / ${s.total} 연결됨`, `활성 워크스페이스 ${s.activeSpaces} · 에이전트 ${s.activeAgents}`, s.issues > 0 ? 'blocked' : 'done', t))
        .child(statCard('mc-stat-traffic', 'TODAY RELAY', `↓ ${formatBytes(s.todayRx)}`, `↑ ${formatBytes(s.todayTx)} · 피어 ${s.peersOnline} · 기기 ${merged.devices.length}`, '', t)))
      .when(Boolean(view.machinesError), (e) => e.child(
        div().px(10).py(6).rounded(6).bg(alpha(sem.blocked, 0.12)).border(1).border_color(alpha(sem.blocked, 0.4))
          .text_size(11).text_color(sem.blocked).child(view.machinesError)
      ))
      .when(view.machinesLoading && !view.machinesProbe, (e) => e.child(
        h_flex().py(8).gap(6).items_center().child(uiSpinner(12, t.accent)).child(div().text_size(11.5).text_color(t.muted).child('doriface-host · hc 메시 상태 조회 중…'))
      ))
      .child(h_flex().pt(2).gap(6).items_center()
        .child(div().text_size(10.5).font_semibold().text_color(t.muted).child(`연결된 머신 (${merged.rows.length})`))
        .child(div().flex_1())
        .child(div().text_size(10).text_color(t.dim).child('새 세션은 각 머신 카드 또는 + 새 세션에서 머신 선택')))
      .children(merged.rows.map(renderMachineCard))
      .when(merged.devices.length > 0, (e) => e.child(
        v_flex().mt(4).gap(5)
          .child(h_flex().id('mc-dev-tog').h(24).gap(5).items_center().cursor_pointer()
            .on_click((_ev, cx) => { view.machinesDevicesOpen = !view.machinesDevicesOpen; cx.notify(); })
            .child(uiIcon(view.machinesDevicesOpen ? 'chevron-down' : 'chevron-right', 10, t.muted))
            .child(div().text_size(10.5).font_semibold().text_color(t.muted).child(`페어링된 기기 (${merged.devices.length})`)))
          .when(view.machinesDevicesOpen, (x) => x.children(merged.devices.map((d) =>
            h_flex().id(`mc-dev-${d.id}`).px(10).py(6).gap(8).items_center().rounded(6).bg(t.surface).border(1).border_color(t.border)
              .child(uiIcon('plug', 11, t.accent))
              .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_medium().text_color(t.foreground).child(d.name))
              .child(div().text_size(10).text_color(t.dim).child(String(d.pairedAt || '').slice(0, 10)))
              .child(badge(d.id, t, false))
          )))
      ))
      .when(merged.revoked.length > 0, (e) => e.child(
        v_flex().mt(2).gap(4)
          .child(h_flex().id('mc-rev-tog').h(24).gap(5).items_center().cursor_pointer()
            .on_click((_ev, cx) => { view.machinesRevokedOpen = !view.machinesRevokedOpen; cx.notify(); })
            .child(uiIcon(view.machinesRevokedOpen ? 'chevron-down' : 'chevron-right', 10, t.dim))
            .child(div().text_size(10).font_semibold().text_color(t.dim).child(`폐기된 멤버 (${merged.revoked.length})`)))
          .when(view.machinesRevokedOpen, (x) => x.children(merged.revoked.map((r, i) =>
            h_flex().id(`mc-rev-${i}`).px(10).py(5).gap(8).items_center().rounded(6).bg(t.raised)
              .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(r.name))
              .child(div().text_size(9.5).text_color(t.dim).child(String(r.at || '').slice(0, 10)))
              .child(badge(r.reason, t, false))
          )))
      )))
    .child(h_flex().h(30).flex_shrink(0).px(14).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(10).text_color(sem.subtleText)
      .child('doriface-host mesh status · hc machine ls · [Esc] 닫기'));
};
