import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { closeOverlay, hc, layout, notify, openOverlay, run, setShared, shared } from 'herdr';
import { submitArtifactReview } from '../lib/answer-dispatch.js';
import { COMPOSER_INSERT_KEY, resolveTargetMachine } from '../lib/channels.js';
import { MEGA_MSG_CHARS, expandTurnLimit, isMsgExpanded, prepareMessageDisplay, resolveTurnLimit, sliceVisibleTurns } from '../lib/feed-window.js';
import { alpha, bareAddr, semanticTokens, shortTimeHHMM } from '../lib/format.js';
import { ROOM_WINDOW_INIT, ROOM_WINDOW_STEP, buildProjectRoomFeed } from '../lib/project-room.js';
import { openPersonaEditor } from '../lib/room-actions.js';
import { openRightPanel } from '../lib/right-drawer.js';
import { copyBtn, onRightCopy, renderArtStrip, renderFoldToggle, renderImageStrip, renderWorkBlock } from './message-parts.js';
import { quoteBtn } from './quote-banner.js';
import { badge, dot, uiIcon } from './primitives.js';
import { renderMarkdownBlocks, renderSelectableText } from './table-view.js';
import { personaAccentColor, personaAvatar, personaRolePill, renderEmbedFrame } from './persona-avatar.js';
import { renderRoomSubCard } from './subagent-feed-cards.js';

export const getRoomFeedMemo = (ctx) => {
  const { view, target, roomSessions = [], roomSent = [] } = ctx;
  const personaMap = ctx.roomPersonas || ctx.personaMap || new Map();
  const addr = target?.address || '', filter = view?.roomFilter || 'all', filterPersonaAddr = view?.roomFilterPersonaAddr || '';
  const personaRev = ctx.personaRev ?? view?._personaRev ?? 0;
  const lastSentSt = roomSent.length ? `${roomSent[roomSent.length - 1]?.id || ''}:${roomSent[roomSent.length - 1]?.deliveryStatus || ''}` : '';
  const parts = [addr, filter, filterPersonaAddr, personaRev, roomSent.length, lastSentSt, roomSessions.length];
  for (const s of roomSessions) {
    const sa = s?.address || '', nat = view?.nativeData?.get?.(sa), tr = view?.transcripts?.get?.(sa);
    const turns = nat?.turns?.length ? nat.turns : (tr?.turns || []);
    const lastTxt = turns.length ? String(turns[turns.length - 1]?.text || '') : '';
    const todoSig = typeof nat?.activeTodoPreview === 'string' ? nat.activeTodoPreview.slice(0, 40) : String(nat?.activeTodoPreview?.text || '').slice(0, 40);
    parts.push(`${sa}:${s?.status || ''}:${turns.length}:${lastTxt.length}:${lastTxt.slice(-24)}:${todoSig}:${nat?.pendingPrompt ? 1 : 0}:${s?.hcLaneReports?.length || 0}:${s?.hcLaneCheckpoints?.length || 0}:${s?.hcClaimEvidence?.length || 0}:${view?.sent?.get?.(sa)?.length || 0}`);
  }
  const sig = parts.join('|');
  if (view?._roomFeedMemo?.sig === sig) return view._roomFeedMemo.val;
  const val = buildProjectRoomFeed({
    sessions: roomSessions, personaMap,
    nativeDataMap: view?.nativeData || new Map(), transcriptMap: view?.transcripts || new Map(),
    sentMap: view?.sent || new Map(), roomSent, firstSeenMap: view?._roomFirstSeen || view?.roomFirstSeen || null,
    filter, filterPersonaAddr,
  });
  if (view) view._roomFeedMemo = { sig, val };
  return val;
};

const ROOM_EMBED_MAX_CHARS = 460, ROOM_EMBED_MAX_LINES = 8;

const prepareRoomDisplay = (text, isEmbed, expanded) => {
  const raw = String(text || '');
  if (!isEmbed) return prepareMessageDisplay(raw, expanded);
  const lines = raw.split('\n'), needsFold = raw.length > ROOM_EMBED_MAX_CHARS || lines.length > ROOM_EMBED_MAX_LINES;
  if (!needsFold || expanded) return { text: raw, truncated: false, shownChars: raw.length, totalChars: raw.length, canCollapse: needsFold && expanded };
  let cut = lines.slice(0, ROOM_EMBED_MAX_LINES).join('\n');
  if (cut.length > ROOM_EMBED_MAX_CHARS) cut = cut.slice(0, ROOM_EMBED_MAX_CHARS).trimEnd();
  return { text: `${cut}\n…`, truncated: true, shownChars: cut.length, totalChars: raw.length, canCollapse: false };
};

const roomTimeStr = (item) => shortTimeHHMM(item?.at || (item?.tsMs > 0 ? new Date(item.tsMs).toISOString() : ''));

const tinyAct = (id, label, iconName, color, t, onClick) =>
  h_flex().id(id).h(20).px(6).gap(3).rounded(4).cursor_pointer().flex_shrink(0).items_center()
    .bg(t.raised).border(1).border_color(alpha(t.border, 0.7)).text_size(9.5).font_medium().text_color(color || t.muted)
    .hover((st) => st.bg(t.hover).border_color(t.accent).text_color(t.foreground)).on_click(onClick)
    .when(Boolean(iconName), (e) => e.child(uiIcon(iconName, 9.5, color || t.muted))).child(label);

export const renderRoomFilterBar = (ctx) => {
  const { view, t, roomSessions = [] } = ctx;
  const personaMap = ctx.roomPersonas || ctx.personaMap || new Map();
  const sem = semanticTokens(t), feed = getRoomFeedMemo(ctx), curFilter = view?.roomFilter || 'all';
  const filterPill = (key, label, alert = false) => {
    const active = curFilter === key, tone = alert ? sem.blocked : t.accent;
    return h_flex().id(`room-flt-${key}`).h(24).px(8).gap(4).rounded(6).cursor_pointer().flex_shrink(0).items_center()
      .bg(active ? alpha(tone, 0.2) : t.raised).border(1).border_color(active ? tone : alpha(t.border, 0.75))
      .text_size(10).font_semibold().text_color(active ? tone : (alert ? sem.blocked : t.muted))
      .hover((st) => st.bg(t.hover).border_color(tone).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); view.roomFilter = key; cx.notify(); })
      .when(alert, (e) => e.child(dot('blocked', t))).child(label);
  };
  return h_flex().id('room-filter-bar').w_full().min_w(0).overflow_hidden().h(34).flex_shrink(0)
    .px(10).gap(6).items_center().bg(t.chrome).border_b(1).border_color(t.border)
    .child(filterPill('all', '전체'))
    .child(filterPill('reports', feed.reportCount > 0 ? `리포트 ${feed.reportCount}` : '리포트'))
    .when(feed.approvalCount > 0, (e) => e.child(filterPill('approvals', `승인대기 ${feed.approvalCount}`, true)))
    .child(div().w(1).h(14).flex_shrink(0).bg(t.border))
    .child(h_flex().id('room-persona-strip').flex_1().min_w(0).h(26).pr(4).gap(4).items_center().overflow_x_scroll()
      .children(roomSessions.map((s) => {
        const p = personaMap.get(s.address), acc = personaAccentColor(p?.colorIdx, t), active = view?.roomFilterPersonaAddr === s.address;
        const label = p?.displayName || s.name || bareAddr(s.address);
        const roleSub = p?.role && p.role !== p?.runtime ? p.role : '';
        return h_flex().id(`room-pchip-${s.address}`).h(24).pl(3).pr(6).gap(4).flex_shrink(0).items_center().rounded(99).cursor_pointer()
          .bg(active ? alpha(acc, 0.2) : t.raised).border(1).border_color(active ? acc : alpha(t.border, 0.75))
          .hover((st) => st.bg(t.hover).border_color(acc))
          .on_click((_e, cx) => { cx.stop_propagation(); view.roomFilterPersonaAddr = active ? '' : s.address; cx.notify(); })
          .child(personaAvatar(p, s.status, t, { size: 18, showPresence: true, bgCutout: t.chrome }))
          .child(div().max_w(60).truncate().text_size(10.5).font_semibold().text_color(active ? acc : t.foreground).child(label))
          .when(Boolean(roleSub), (r) => r.child(div().max_w(54).truncate().text_size(9.5).text_color(t.muted).child(roleSub)));
      })))
    .child(h_flex().id('room-members-btn').h(24).px(8).gap(4).rounded(6).cursor_pointer().flex_shrink(0).items_center().bg(t.raised).border(1).border_color(alpha(t.border, 0.75)).text_size(10).font_semibold().text_color(t.muted).hover((st) => st.bg(t.hover).border_color(t.accent).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); openRightPanel('members', { shared, setShared, run, openOverlay, closeOverlay, layout }); cx.notify(); })
      .child(uiIcon('bot', 11, t.accent)).child(`멤버 ${roomSessions.length}`));
};

const renderUserRoomRow = (item, msgKey, timeStr, { view, t, sem, personaMap, targetMachine, availW }) => {
  const recChips = (item.recipients || []).map((rAddr) => {
    if (rAddr === '__all__') return badge('→ @all', t, true);
    const rp = personaMap.get(rAddr);
    return badge(`→ @${rp?.handle || bareAddr(rAddr) || 'agent'}`, t, false);
  });
  const ds = item.deliveryStatus;
  const stLabel = ds === 'sending' ? '전송 중…' : (ds === 'partial' ? '일부 실패' : (ds === 'error' ? '실패' : ''));
  const stTone = ds === 'sending' ? sem.working : sem.blocked;
  return h_flex().w_full().min_w(0).gap(10).items_start()
    .child(h_flex().size(32).flex_shrink(0).rounded(8).items_center().justify_center()
      .bg(alpha(t.accent, 0.22)).border(1).border_color(alpha(t.accent, 0.55)).text_size(10).font_bold().text_color(t.accent).child('You'))
    .child(v_flex().flex_1().min_w(0).overflow_hidden().gap(4)
      .child(h_flex().w_full().min_w(0).gap(6).items_center().flex_wrap()
        .child(div().text_size(12.5).font_semibold().text_color(t.accent).child('You'))
        .children(recChips)
        .when(Boolean(timeStr), (e) => e.child(div().text_size(9.5).text_color(t.dim).child(timeStr)))
        .when(Boolean(stLabel), (e) => e.child(div().text_size(9.5).font_semibold().text_color(stTone).child(stLabel)))
        .when(Boolean(item.text), (e) => e.child(copyBtn(msgKey, item.text, view, t))))
      .when(Boolean(item.text), (e) => e.child(
        div().w_full().min_w(0).overflow_hidden().px(12).py(8).rounded(8)
          .bg(alpha(t.accent, 0.12)).border(1).border_color(ds === 'error' ? sem.blocked : alpha(t.accent, 0.35))
          .text_size(12.5).text_color(t.foreground).on_mouse_down('right', onRightCopy(msgKey, item.text, view))
          .child(renderSelectableText(msgKey, item.text, t, { view, msgKey, machine: targetMachine, availW }))
      ))
      .when(Boolean(item.error), (e) => e.child(div().w_full().min_w(0).text_size(10.5).text_color(sem.blocked).child(item.error))));
};

export const buildProjectRoomChildren = (ctx) => {
  const { view, t, target, roomSessions = [], targetMachine } = ctx;
  const personaMap = ctx.roomPersonas || ctx.personaMap || new Map(), sem = semanticTokens(t);
  const roomAddr = target?.address || 'room://', availW = Math.max(260, (view.feedWidth || 640) - 92);
  const feed = getRoomFeedMemo(ctx);
  const roomLimit = view?.turnLimits?.has?.(roomAddr) ? resolveTurnLimit(view, roomAddr) : ROOM_WINDOW_INIT;
  const { visible, startIndex, hiddenCount } = sliceVisibleTurns(feed.items, roomLimit);
  const children = [];

  if (hiddenCount > 0) {
    children.push(
      h_flex().id('room-load-more').w_full().min_w(0).px(10).py(6).gap(5).justify_center().items_center().rounded(6).cursor_pointer()
        .bg(t.surface).border(1).border_color(t.border).hover((st) => st.bg(t.hover).border_color(t.accent))
        .on_click((_e, cx) => {
          if (!(view.turnLimits instanceof Map)) view.turnLimits = new Map();
          view.turnLimits.set(roomAddr, Math.max(8, roomLimit + ROOM_WINDOW_STEP - 8));
          expandTurnLimit(view, roomAddr, feed.items.length);
          cx.notify();
        })
        .child(uiIcon('arrow-up', 11, t.accent))
        .child(div().text_size(11).font_medium().text_color(t.accent).child(`이전 메시지 ${Math.min(ROOM_WINDOW_STEP, hiddenCount)}개 더 보기 (${hiddenCount}개 숨김)`))
    );
  }

  if (visible.length === 0) {
    const filtered = Boolean((view?.roomFilter && view.roomFilter !== 'all') || view?.roomFilterPersonaAddr);
    children.push(
      v_flex().w_full().min_w(0).overflow_hidden().p(16).gap(10).rounded(8).bg(t.surface).border(1).border_color(t.border)
        .child(h_flex().w_full().min_w(0).gap(8).items_center().child(uiIcon('message', 15, t.accent))
          .child(div().flex_1().min_w(0).truncate().text_size(14).font_bold().text_color(t.foreground).child(`# ${target?.spaceName || 'project'} 채널`)))
        .child(div().w_full().min_w(0).text_size(11.5).text_color(t.muted)
          .child(filtered ? '선택한 필터 조건에 맞는 메시지가 없습니다.' : '상단에서 에이전트 탭을 선택하거나 @이름으로 대화를 시작하세요.'))
        .when(roomSessions.length > 0, (e) => e.child(h_flex().w_full().min_w(0).gap(6).flex_wrap().children(roomSessions.map((s) => {
          const p = personaMap.get(s.address), acc = personaAccentColor(p?.colorIdx, t);
          return h_flex().min_w(0).px(6).py(3).gap(5).items_center().rounded(6).bg(t.raised).border(1).border_color(t.border)
            .child(personaAvatar(p, s.status, t, { size: 18, showPresence: true, bgCutout: t.raised }))
            .child(div().min_w(0).truncate().text_size(10.5).font_semibold().text_color(acc).child(p?.displayName || s.name || bareAddr(s.address)))
            .when(Boolean(p?.role), (r) => r.child(personaRolePill(p.role, acc, t)));
        }))))
        .when(filtered, (e) => e.child(tinyAct('room-clear-filter', '필터 초기화', 'x', t.accent, t, (_e, cx) => { view.roomFilter = 'all'; view.roomFilterPersonaAddr = ''; cx.notify(); })))
    );
  }

  visible.forEach((item, localIdx) => {
    const idx = startIndex + localIdx, msgKey = `room-${roomAddr}-${idx}`, timeStr = roomTimeStr(item);
    if (item.role === 'user') {
      children.push(renderUserRoomRow(item, msgKey, timeStr, { view, t, sem, personaMap, targetMachine, availW }));
      return;
    }
    const persona = item.persona || personaMap.get(item.address) || { displayName: bareAddr(item.address) || 'Agent', handle: bareAddr(item.address) || 'agent', role: '', colorIdx: 0, avatarIcon: 'monogram', monogram: '?' };
    const accent = personaAccentColor(persona.colorIdx, t), isLastTurn = idx === feed.items.length - 1, isLastLive = isLastTurn && item.session?.status === 'working';
    const workEl = renderWorkBlock(view, `room-${roomAddr}-${idx}`, item.work || [], isLastLive, Boolean(item.text), isLastTurn, t);
    const itemMach = resolveTargetMachine(item.session) ?? targetMachine;
    const artEl = renderArtStrip(view, item.text, idx, itemMach, t, item.artifacts, item.address), imgEl = renderImageStrip(view, item.images || [], msgKey, t);
    const isEmbed = item.kind === 'report' || item.kind === 'approval' || item.kind === 'progress';
    const expanded = isMsgExpanded(view, msgKey), disp = prepareRoomDisplay(item.text, isEmbed, expanded);
    const showFold = Boolean(item.text && (disp.truncated || disp.canCollapse || (item.text.length > MEGA_MSG_CHARS && expanded)));
    const dupProg = item.kind === 'progress' && item.title && item.title.trim() === String(item.text || '').trim();
    const bodyEl = item.text && !dupProg ? v_flex().w_full().min_w(0).overflow_hidden().text_size(12.5).text_color(t.foreground)
      .on_mouse_down('right', onRightCopy(msgKey, item.text, view))
      .child(renderMarkdownBlocks(msgKey, disp.text, t, { view, msgKey, machine: targetMachine, availW }))
      .when(showFold, (el) => el.child(renderFoldToggle(view, msgKey, disp, expanded, t))) : null;
    const openEditor = (_e, cx) => { cx?.stop_propagation?.(); openPersonaEditor(item.session || { address: item.address }, persona, { openOverlay }); };
    const isSub = Boolean(item.isSubReport || item.session?.isSubAgent);
    const parentAddr = isSub ? (item.parentAddress || item.session?.parentAddress || '') : '';
    const parentP = item.parentPersona || (parentAddr ? personaMap.get(parentAddr) : null);
    const replyAddr = parentAddr || item.address, replyP = parentP || persona;
    const replyTo = (_e, cx) => { cx?.stop_propagation?.(); view.roomReplyTarget = { address: replyAddr, handle: replyP.handle, displayName: replyP.displayName, colorIdx: replyP.colorIdx, preview: String(item.text || '').replace(/\s+/g, ' ').trim().slice(0, 80) }; view.focusComposer?.(cx, true); cx?.notify?.(); };

    if (isSub) { children.push(renderRoomSubCard({ item, idx, msgKey, timeStr, parentP, replyP, replyTo, workEl, bodyEl, artEl, imgEl, view, t })); return; }

    if (item.compact) {
      children.push(
        h_flex().w_full().min_w(0).gap(10).items_start()
          .child(div().w(32).pt(3).flex_shrink(0).text_size(9).text_color(alpha(t.dim, 0.7)).text_right().child(timeStr || ''))
          .child(v_flex().flex_1().min_w(0).overflow_hidden().gap(4)
            .when(Boolean(workEl), (e) => e.child(workEl))
            .when(Boolean(bodyEl), (e) => e.child(v_flex().w_full().min_w(0).overflow_hidden().px(12).py(8).rounded(8).bg(t.surface).border(1).border_color(t.border).child(bodyEl)))
            .when(Boolean(artEl), (e) => e.child(artEl)).when(Boolean(imgEl), (e) => e.child(imgEl))
            .when(Boolean(item.text), (e) => e.child(h_flex().gap(4).items_center().child(copyBtn(msgKey, item.text, view, t)))))
      );
      return;
    }

    const embedColor = item.kind === 'approval' ? sem.blocked : (item.kind === 'progress' ? sem.working : (item.tone === 'done' ? sem.done : accent));
    const appArt = item.artifact || item.artifacts?.[0] || null;
    const isArtApp = item.kind === 'approval' && Boolean(item.address);
    const onRoomArt = (mode) => (_e, cx) => {
      cx.stop_propagation();
      if (mode === 'view' || mode === 'review') {
        if (appArt?.path) view.openArtifactViewer({ path: appArt.path, name: appArt.name, session: item.address, machine: itemMach, openReview: mode === 'review' });
        else replyTo(_e, cx);
        return;
      }
      submitArtifactReview(item.address, appArt?.name || item.title || 'artifact', mode, view, cx, { hc, notify, setShared, insertKey: COMPOSER_INSERT_KEY, artPath: appArt?.path || '', checkScreenMenu: true });
    };
    const embedFooter = isEmbed ? h_flex().w_full().min_w(0).gap(5).items_center().flex_wrap()
      .when(isArtApp && Boolean(appArt?.path), (e) => e.child(tinyAct(`room-art-view-${idx}`, '검토', 'panel-right', t.accent, t, onRoomArt('view'))))
      .when(isArtApp, (e) => e
        .child(tinyAct(`room-art-ok-${idx}`, '승인', 'check', sem.done, t, onRoomArt('approve')))
        .child(tinyAct(`room-art-rev-${idx}`, '리뷰', 'pencil', t.accent, t, onRoomArt('review')))
        .child(tinyAct(`room-art-no-${idx}`, '거절', 'x', sem.blocked, t, onRoomArt('reject'))))
      .child(tinyAct(`room-emb-rep-${idx}`, isSub ? `@${replyP.handle}에게 피드백` : `@${persona.handle} 답장`, 'corner-up-right', t.accent, t, replyTo))
      .when(Boolean(item.address), (e) => e.child(tinyAct(`room-emb-pk-${idx}`, 'Peek', 'terminal', t.muted, t, (_e, cx) => { cx.stop_propagation(); run('terminal.peek', { terminal: item.address }); })))
      .when(!isSub, (e) => e.child(tinyAct(`room-emb-ed-${idx}`, '프로필', 'pencil', t.muted, t, openEditor))) : null;

    const selectAgentTab = item.session
      ? (_e, cx) => { cx?.stop_propagation?.(); view.selectItem(item.session, false, cx); }
      : openEditor;

    children.push(
      h_flex().w_full().min_w(0).gap(10).items_start()
        .child(personaAvatar(persona, item.session?.status, t, { size: 32, showPresence: true, id: `room-av-${idx}`, onClick: openEditor }))
        .child(v_flex().flex_1().min_w(0).overflow_hidden().gap(4)
          .child(h_flex().w_full().min_w(0).gap(6).items_center().flex_wrap()
            .child(div().cursor_pointer().px(3).rounded(4).text_size(12.5).font_bold().text_color(accent).hover((st) => st.bg(alpha(accent, 0.14))).on_click(selectAgentTab).child(persona.displayName))
            .when(Boolean(persona.role && persona.role !== persona.displayName), (e) => e.child(personaRolePill(persona.role, accent, t)))
            .when(Boolean(persona.runtime && persona.runtime !== persona.role), (e) => e.child(badge(persona.runtime, t, false)))
            .child(div().min_w(0).truncate().text_size(10).text_color(t.dim).child(`@${persona.handle} · ${persona.shortAddr || bareAddr(item.address)}`))
            .when(Boolean(item.model), (e) => e.child(badge(item.model, t, false)))
            .when(Boolean(timeStr), (e) => e.child(div().text_size(9.5).text_color(t.dim).child(timeStr)))
            .child(tinyAct(`room-rep-${idx}`, '답장', 'corner-up-right', t.accent, t, replyTo))
            .when(Boolean(item.text), (e) => e.child(quoteBtn(msgKey, { sender: persona.displayName, role: persona.role, text: item.text }, view, roomAddr, t)))
            .when(Boolean(item.text), (e) => e.child(copyBtn(msgKey, item.text, view, t))))
          .when(isEmbed, (e) => e.child(renderEmbedFrame({
            id: `room-embed-${idx}`, accentColor: embedColor, badgeLabel: item.badgeLabel, title: item.title,
            workEl, bodyEl, artEl, imgEl, footerEl: embedFooter, onRightClick: item.text ? onRightCopy(msgKey, item.text, view) : null, t,
          })))
          .when(!isEmbed, (e) => e.when(Boolean(workEl), (x) => x.child(workEl))
            .when(Boolean(bodyEl), (x) => x.child(v_flex().w_full().min_w(0).overflow_hidden().px(12).py(9).rounded(8).bg(t.surface).border(1).border_color(t.border).child(bodyEl)))
            .when(Boolean(artEl), (x) => x.child(artEl)).when(Boolean(imgEl), (x) => x.child(imgEl))))
    );
  });

  children.push(div().id('feed-bottom').h(6).flex_shrink(0));
  view.bottomIndex = children.length - 1;
  return children;
};
