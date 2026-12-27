import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { agents, openOverlay, panes, run, setShared, shared, spaces, terminals } from 'herdr';
import { DORI_FEED_KEY, TARGET_KEY } from '../lib/channels.js';
import { DORI_INFO_KEY } from '../lib/dori-state.js';
import { emitFeedPulse } from '../lib/feed-sync.js';
import { alpha, semanticTokens } from '../lib/format.js';
import { PERSONAS_KEY, resolveProjectPersonas } from '../lib/personas.js';
import { collectProjectSessions, isRoomAddress, makeRoomAddress } from '../lib/project-room.js';
import { openPersonaEditor, selectProjectRoom } from '../lib/room-actions.js';
import { SESSION_DUTIES_KEY } from '../lib/session-duty.js';
import { personaAccentColor, personaAvatar, personaRolePill } from './persona-avatar.js';
import { badge, quoteToChat, statusPill, uiIcon } from './primitives.js';
import { renderSidebarSubordinatesSection } from './subagent-feed-cards.js';

const MAX_RENDERED_MEMBERS = 30;

const matchesQuery = (s, persona, q) => {
  if (!q) return true;
  return [
    persona?.displayName, persona?.handle, persona?.role, persona?.duty, persona?.runtime, persona?.bio,
    persona?.shortAddr, persona?.rawName, s?.folder, s?.status,
  ].some((v) => String(v || '').toLowerCase().includes(q));
};

const actionBtn = (id, label, iconName, accent, t, onClick) =>
  h_flex().id(id).h(22).px(6).gap(3).min_w(0).overflow_hidden().items_center().justify_center()
    .rounded(5).cursor_pointer().flex_shrink(0)
    .bg(accent ? alpha(t.accent, 0.14) : t.raised)
    .border(1).border_color(accent ? alpha(t.accent, 0.45) : alpha(t.border, 0.8))
    .text_size(9.5).font_medium().text_color(accent ? t.accent : t.muted)
    .hover((st) => st.bg(t.hover).border_color(t.accent).text_color(accent ? t.accent : t.foreground))
    .on_click(onClick)
    .when(Boolean(iconName), (e) => e.child(uiIcon(iconName, 10, accent ? t.accent : t.muted)))
    .child(div().min_w(0).overflow_hidden().truncate().child(label));

const renderMemberCard = (s, persona, { view, insp, space, roomActive, activeTarget, personaMap, t }) => {
  const addr = s.address || '';
  const accent = personaAccentColor(persona.colorIdx, t);
  const isSel = activeTarget === addr;
  const isSub = Boolean(s.isSubAgent);
  const parentP = isSub && s.parentAddress ? personaMap?.get?.(s.parentAddress) : null;
  const rawTitle = String(s.title || '').trim();
  const cleanTitle = (rawTitle && rawTitle !== addr && rawTitle !== persona.shortAddr) ? rawTitle : '';
  const subText = persona.bio || persona.duty || cleanTitle || s.folder || persona.rawName;
  const showRuntime = Boolean(persona.runtime && persona.runtime !== persona.role);

  const openDirect = (targetAddr, spaceId, tabId) => (_e, nextCx) => {
    if (spaceId) run('space.select', { id: spaceId });
    if (tabId) run('tab.select', { id: tabId });
    setShared(TARGET_KEY, targetAddr);
    run('layout.hide', { id: 'thread' });
    run('layout.show', { id: 'feed' });
    emitFeedPulse(targetAddr, { focus: true });
    nextCx?.notify?.();
  };

  const openMention = (_e, nextCx) => {
    if (!roomActive && space) {
      selectProjectRoom(view, space, nextCx, { setShared, run, TARGET_KEY, emitFeedPulse, workspaceCwd: insp?.workspaceCwd || '' });
    }
    const roomAddr = shared(TARGET_KEY);
    quoteToChat(isRoomAddress(roomAddr) ? { address: roomAddr } : insp, `@${persona.handle} `);
    if (roomActive && roomAddr) emitFeedPulse(roomAddr, { focus: true });
    nextCx?.notify?.();
  };

  const openEditor = (_e, nextCx) => {
    nextCx?.stop_propagation?.();
    openPersonaEditor(s, persona, { openOverlay });
  };

  return v_flex().id(`mem-card-${addr}`).w_full().min_w(0).overflow_hidden().p(8).gap(6)
    .rounded(7).bg(isSel ? alpha(t.accent, 0.08) : t.surface)
    .border(1).border_color(isSel ? t.accent : t.border)
    .child(h_flex().w_full().min_w(0).overflow_hidden().gap(8).items_center()
      .child(personaAvatar(persona, s.status, t, {
        size: 30, bgCutout: t.surface, id: `mem-avatar-${addr}`, onClick: isSub ? null : openEditor,
      }))
      .child(v_flex().flex_1().min_w(0).overflow_hidden().gap(2)
        .child(h_flex().w_full().min_w(0).overflow_hidden().gap(4).items_center()
          .child(div().min_w(0).overflow_hidden().truncate().text_size(11.5).font_semibold().text_color(accent).child(persona.displayName))
          .when(Boolean(persona.role), (e) => e.child(personaRolePill(persona.role, accent, t)))
          .when(isSub && Boolean(parentP), (e) => e.child(badge(`@${parentP.handle} 소속`, t, false)))
          .when(!isSub && Boolean(s.subCount > 0), (e) => e.child(badge(`서브 ${s.subCount}`, t, true)))
          .when(showRuntime, (e) => e.child(badge(persona.runtime, t, false)))
          .when(!isSub, (e) => e.child(div().min_w(0).overflow_hidden().truncate().text_size(10).text_color(t.dim).child(`@${persona.handle}`)))
          .child(badge(persona.shortAddr, t, false)))
        .child(div().w_full().min_w(0).overflow_hidden().truncate().text_size(10.5).text_color(t.muted).child(subText))))
    .child(h_flex().w_full().min_w(0).overflow_hidden().gap(4).items_center().flex_wrap()
      .when(!isSub, (e) => e
        .child(actionBtn(`mem-dm-${addr}`, '1:1 대화', 'message', isSel, t, openDirect(addr, s.spaceId, s.tabId)))
        .child(actionBtn(`mem-mention-${addr}`, '@멘션', '', false, t, openMention))
        .child(actionBtn(`mem-edit-${addr}`, '프로필', 'pencil', false, t, openEditor)))
      .when(isSub && Boolean(s.parentAddress), (e) => e
        .child(actionBtn(`mem-parent-${addr}`, '메인 대화 보기', 'corner-up-right', false, t, openDirect(s.parentAddress, s.spaceId, s.tabId))))
      .child(actionBtn(`mem-peek-${addr}`, 'Peek', 'terminal', false, t, () => run('terminal.peek', { terminal: addr }))));
};

export const renderMembersPanel = (view, insp, t, query = '', _cx = null) => {
  const sem = semanticTokens(t);
  const allSpaces = spaces();
  const space = (insp?.spaceId && allSpaces.find((sp) => sp.id === insp.spaceId))
    || allSpaces.find((sp) => sp.active) || allSpaces[0] || null;
  const wsCwd = insp?.workspaceCwd || '';
  const sessions = collectProjectSessions({
    space,
    workspaceCwd: wsCwd,
    allSpaces,
    allPanes: panes(),
    allAgents: agents(),
    liveTerminals: terminals().filter((tm) => tm.state === 'live'),
    doriHcData: shared(DORI_FEED_KEY)?.hc || null,
    doriInfo: shared(DORI_INFO_KEY),
  });
  const personaMap = resolveProjectPersonas(sessions, shared(PERSONAS_KEY), shared(SESSION_DUTIES_KEY));
  const q = String(query || '').trim().toLowerCase();
  const filtered = sessions.filter((s) => matchesQuery(s, personaMap.get(s.address), q));

  const activeTarget = shared(TARGET_KEY);
  const targetRoomAddr = space ? makeRoomAddress(space.id, wsCwd) : '';
  const roomActive = Boolean(isRoomAddress(activeTarget) && (!targetRoomAddr || activeTarget === targetRoomAddr));
  const workingCount = sessions.filter((s) => s.status === 'working').length;
  const blockedCount = sessions.filter((s) => s.status === 'blocked').length;

  const mainList = filtered.filter((s) => !s.isSubAgent);
  const subList = filtered.filter((s) => s.isSubAgent);
  const groups = [
    { key: 'blocked', title: '승인 대기', color: sem.blocked, items: mainList.filter((s) => s.status === 'blocked') },
    { key: 'working', title: '응답 중', color: sem.working, items: mainList.filter((s) => s.status === 'working') },
    { key: 'online', title: '온라인 / 대기', color: t.muted, items: mainList.filter((s) => s.status !== 'blocked' && s.status !== 'working') },
    { key: 'subs', title: '소속 서브 에이전트 (메인 관리)', color: t.accent, items: subList },
  ].filter((g) => g.items.length > 0);

  let remaining = MAX_RENDERED_MEMBERS;
  const cappedGroups = groups.map((g) => {
    const sliced = remaining > 0 ? g.items.slice(0, remaining) : [];
    remaining = Math.max(0, remaining - sliced.length);
    return { ...g, shown: sliced };
  }).filter((g) => g.shown.length > 0);

  const headerCard = v_flex().w_full().min_w(0).overflow_hidden().p(10).gap(8)
    .rounded(8).bg(t.surface).border(1).border_color(roomActive ? alpha(t.accent, 0.55) : t.border)
    .child(h_flex().w_full().min_w(0).overflow_hidden().gap(6).items_center()
      .child(div().flex_1().min_w(0).overflow_hidden().truncate().text_size(12).font_semibold().text_color(t.foreground)
        .child(`# ${space?.name || 'Project'}`))
      .child(badge(`${sessions.length}`, t, false))
      .when(workingCount > 0, (e) => e.child(statusPill('working', t, `${workingCount}`)))
      .when(blockedCount > 0, (e) => e.child(statusPill('blocked', t, `${blockedCount}`))))
    .child(h_flex().id('mem-open-room').w_full().h(28).px(8).gap(5).min_w(0).overflow_hidden()
      .items_center().justify_center().rounded(6).cursor_pointer()
      .bg(roomActive ? alpha(t.accent, 0.2) : t.raised)
      .border(1).border_color(roomActive ? t.accent : t.border)
      .text_size(11).font_semibold().text_color(roomActive ? t.accent : t.foreground)
      .hover((st) => st.bg(t.hover).border_color(t.accent))
      .on_click((_e, nextCx) => {
        if (!space) return;
        selectProjectRoom(view, space, nextCx, { setShared, run, TARGET_KEY, emitFeedPulse, workspaceCwd: wsCwd });
      })
      .child(uiIcon(roomActive ? 'check' : 'message', 12, roomActive ? t.accent : t.muted))
      .child(div().min_w(0).overflow_hidden().truncate().child(roomActive ? '채널 룸 활성 중' : '# 채널 룸 열기')));

  const activeMainPersona = insp?.address ? personaMap.get(insp.address) : null;
  const activeHcKids = insp?.address ? sessions.filter((s) => s.isSubAgent && s.parentAddress === insp.address) : [];
  const sideSubsEl = renderSidebarSubordinatesSection({ view, insp, mainPersona: activeMainPersona, hcChildren: activeHcKids, t, query });

  return v_flex().w_full().min_w(0).overflow_hidden().p(10).gap(8)
    .child(headerCard)
    .when(Boolean(sideSubsEl), (e) => e.child(sideSubsEl))
    .when(filtered.length === 0, (e) => e.child(
      v_flex().w_full().min_w(0).overflow_hidden().p(12).gap(4).rounded(7).bg(t.surface).border(1).border_color(t.border)
        .child(div().min_w(0).overflow_hidden().truncate().text_size(11.5).font_medium().text_color(sem.subtleText)
          .child(q ? '검색 조건에 맞는 멤버가 없습니다.' : '표시할 라이브 세션 멤버가 없습니다.'))
        .child(div().min_w(0).overflow_hidden().truncate().text_size(10).text_color(t.dim)
          .child(q ? '검색어를 지우거나 다른 이름·역할을 입력해 보세요.' : '프로젝트 탭이나 서브에이전트를 실행하면 여기에 표시됩니다.'))
    ))
    .children(cappedGroups.map((g) =>
      v_flex().w_full().min_w(0).overflow_hidden().gap(5)
        .child(div().px(2).pt(2).min_w(0).overflow_hidden().truncate().text_size(10).font_semibold().text_color(g.color)
          .child(`${g.title} — ${g.items.length}`))
        .children(g.shown.map((s) => {
          const persona = personaMap.get(s.address) || {
            address: s.address, shortAddr: s.address, displayName: s.name || 'Session',
            handle: 'agent', role: 'Session', bio: '', colorIdx: 0, avatarIcon: 'monogram', monogram: '?', rawName: s.name || '',
          };
          return renderMemberCard(s, persona, { view, insp, space, roomActive, activeTarget, personaMap, t });
        }))
    ));
};
