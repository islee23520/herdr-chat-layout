import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { run, setShared, shared } from 'herdr';
import { emitFeedPulse } from '../lib/feed-sync.js';
import { isMsgExpanded } from '../lib/feed-window.js';
import { alpha, semanticTokens, shortTimeHHMM } from '../lib/format.js';
import { PERSONAS_KEY } from '../lib/personas.js';
import { SESSION_DUTIES_KEY } from '../lib/session-duty.js';
import {
  SUB_VIEW_KEY, formatSubordinateFeedbackPrefix, getMainSubordinatesMemo, resolveSubViewState,
} from '../lib/subagent-feed.js';
import { copyBtn, onRightCopy, renderArtStrip, renderFoldToggle } from './message-parts.js';
import { personaAccentColor, personaAvatar, personaRolePill, renderEmbedFrame } from './persona-avatar.js';
import { badge, quoteToChat, uiIcon } from './primitives.js';
import { renderMarkdownBlocks } from './table-view.js';

const SUB_CARD_MAX_CHARS = 420;
const SUB_CARD_MAX_LINES = 6;

const prepareSubPreview = (raw, expanded) => {
  const text = String(raw || '');
  const lines = text.split('\n');
  const needsFold = text.length > SUB_CARD_MAX_CHARS || lines.length > SUB_CARD_MAX_LINES;
  if (!needsFold || expanded) return { text, truncated: false, shownChars: text.length, totalChars: text.length, canCollapse: needsFold && expanded };
  let cut = lines.slice(0, SUB_CARD_MAX_LINES).join('\n');
  if (cut.length > SUB_CARD_MAX_CHARS) cut = cut.slice(0, SUB_CARD_MAX_CHARS).trimEnd();
  return { text: `${cut}\n…`, truncated: true, shownChars: cut.length, totalChars: text.length, canCollapse: false };
};

const subStatusTone = (status, sem, t) => (
  status === 'failed' || status === 'blocked' ? sem.blocked
    : (status === 'working' ? sem.working : (status === 'done' ? sem.done : t.muted))
);

const smallAct = (id, label, iconName, color, t, onClick) =>
  h_flex().id(id).h(20).px(6).gap(3).rounded(4).cursor_pointer().flex_shrink(0).items_center()
    .bg(t.raised).border(1).border_color(alpha(t.border, 0.75))
    .text_size(9.5).font_medium().text_color(color || t.muted)
    .hover((st) => st.bg(t.hover).border_color(t.accent).text_color(t.foreground))
    .on_click(onClick)
    .when(Boolean(iconName), (e) => e.child(uiIcon(iconName, 9.5, color || t.muted)))
    .child(label);

export const renderSidebarSubordinatesSection = ({ view, insp, mainPersona, hcChildren = [], t, query = '' }) => {
  if (!insp?.address || insp.isRoom || insp.isDori) return null;
  const subs = getMainSubordinatesMemo(
    { view, target: { address: insp.address, name: insp.label }, nativeState: insp, subItems: hcChildren, activePersona: mainPersona },
    { personaStore: shared(PERSONAS_KEY), dutyMap: shared(SESSION_DUTIES_KEY), cacheKey: '_sideSubMemo' },
  );
  if (!subs?.roster?.length) return null;
  const sem = semanticTokens(t);
  const q = String(query || '').trim().toLowerCase();
  const visible = q
    ? subs.roster.filter((s) => [s.displayName, s.role, s.duty, s.sourceLabel, s.model].some((v) => String(v || '').toLowerCase().includes(q)))
    : subs.roster;
  if (!visible.length) return null;
  const sv = resolveSubViewState(shared(SUB_VIEW_KEY), insp.address);
  const mainName = mainPersona?.displayName || insp.label || '메인';
  const statTag = (lbl, col) =>
    h_flex().h(17).px(5).rounded(4).flex_shrink(0).items_center()
      .bg(alpha(col, 0.16)).text_size(9).font_semibold().text_color(col).child(lbl);

  return v_flex().id('side-sub-sec').w_full().min_w(0).overflow_hidden().gap(6).pt(4)
    .child(h_flex().w_full().min_w(0).overflow_hidden().px(2).gap(5).items_center()
      .child(uiIcon('bot', 11, t.accent))
      .child(div().flex_1().min_w(0).truncate().text_size(10).font_semibold().text_color(t.accent).child(`${mainName} 소속 서브 · 스웜 · DAG — ${visible.length}`))
      .when(subs.counts.working > 0, (e) => e.child(statTag(`작업 ${subs.counts.working}`, sem.working)))
      .when(subs.counts.failed > 0, (e) => e.child(statTag(`주의 ${subs.counts.failed}`, sem.blocked))))
    .child(h_flex().w_full().min_w(0).gap(5).items_center()
      .child(h_flex().id('side-sub-toggle').flex_1().h(24).px(7).gap(4).rounded(5).cursor_pointer().items_center().justify_center()
        .bg(sv.showReports ? alpha(t.accent, 0.16) : t.raised)
        .border(1).border_color(sv.showReports ? alpha(t.accent, 0.6) : t.border)
        .text_size(9.5).font_semibold().text_color(sv.showReports ? t.accent : t.muted)
        .hover((st) => st.bg(t.hover).border_color(t.accent))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          setShared(SUB_VIEW_KEY, { showReports: !sv.showReports, filterSubId: sv.filterSubId, targetAddr: insp.address });
          cx.notify();
        })
        .child(uiIcon(sv.showReports ? 'eye' : 'eye-off', 10, sv.showReports ? t.accent : t.muted))
        .child(sv.showReports ? '메인 채팅 서브 보고 표시 중' : '메인 채팅 서브 보고 숨김'))
      .when(Boolean(sv.filterSubId), (e) => e.child(
        smallAct('side-sub-clear', '전체', 'x', t.accent, t, (_ev, cx) => {
          cx.stop_propagation();
          setShared(SUB_VIEW_KEY, { showReports: true, filterSubId: '', targetAddr: insp.address });
          cx.notify();
        })
      )))
    .children(visible.slice(0, 12).map((sub, i) => {
      const acc = personaAccentColor(sub.colorIdx, t);
      const stCol = subStatusTone(sub.status, sem, t);
      const active = sv.filterSubId === sub.id;
      return v_flex().id(`side-sub-card-${i}`).w_full().min_w(0).overflow_hidden().p(7).gap(5).rounded(7)
        .bg(active ? alpha(acc, 0.1) : t.surface).border(1).border_color(active ? acc : t.border)
        .child(h_flex().w_full().min_w(0).overflow_hidden().gap(7).items_center()
          .child(personaAvatar(sub, sub.status === 'failed' ? 'blocked' : sub.status, t, { size: 26, showPresence: true, bgCutout: t.surface }))
          .child(v_flex().flex_1().min_w(0).overflow_hidden().gap(2)
            .child(h_flex().w_full().min_w(0).overflow_hidden().gap(4).items_center()
              .child(div().min_w(0).truncate().text_size(11).font_semibold().text_color(acc).child(sub.displayName))
              .child(personaRolePill(sub.role, acc, t))
              .child(div().flex_shrink(0).text_size(8.5).font_semibold().text_color(stCol).child(sub.sourceLabel)))
            .when(Boolean(sub.duty), (d) => d.child(div().w_full().min_w(0).truncate().text_size(9.5).text_color(t.muted).child(sub.duty)))))
        .child(h_flex().w_full().min_w(0).gap(4).items_center()
          .child(smallAct(`side-sub-flt-${i}`, active ? '필터 해제' : '이 보고만 보기', 'eye', active ? acc : t.muted, t, (_ev, cx) => {
            cx.stop_propagation();
            setShared(SUB_VIEW_KEY, { showReports: true, filterSubId: active ? '' : sub.id, targetAddr: insp.address });
            cx.notify();
          }))
          .when(Boolean(sub.hcAddress), (pk) => pk.child(
            smallAct(`side-sub-pk-${i}`, 'Peek', 'terminal', t.muted, t, (_ev, cx) => {
              cx.stop_propagation();
              run('terminal.peek', { terminal: sub.hcAddress });
            })
          ))
          .child(div().flex_1())
          .child(div().text_size(9).text_color(t.dim).child(`${mainName} 관리`)));
    }));
};

export const renderSubordinateReportCard = (item, { view, t, mainPersona, target, availW, targetMachine, idx }) => {
  const sem = semanticTokens(t);
  const sub = item.subagent || {};
  const acc = personaAccentColor(sub.colorIdx ?? 0, t);
  const barCol = item.tone === 'done' ? sem.done : (item.tone === 'blocked' ? sem.blocked : (item.tone === 'working' ? sem.working : acc));
  const mainLabel = mainPersona?.handle ? `@${mainPersona.handle}` : (mainPersona?.displayName || target?.name || '메인');
  const msgKey = `subrep-${target?.address || 'x'}-${item.id || idx}`;
  const expanded = isMsgExpanded(view, msgKey);
  const disp = prepareSubPreview(item.text || '', expanded);
  const showFold = Boolean(disp.truncated || disp.canCollapse);
  const subAvailW = Math.max(220, (availW || 560) - 36);
  const timeStr = shortTimeHHMM(item.at);
  const artStrip = renderArtStrip(view, item.text || '', `sub-${idx}`, targetMachine, t);
  const bodyEl = item.text ? v_flex().w_full().min_w(0).overflow_hidden().text_size(12).text_color(t.foreground)
    .on_mouse_down('right', onRightCopy(msgKey, item.text, view))
    .child(renderMarkdownBlocks(msgKey, disp.text, t, { view, msgKey, machine: targetMachine, availW: subAvailW }))
    .when(showFold, (el) => el.child(renderFoldToggle(view, msgKey, disp, expanded, t))) : null;

  const actionsEl = h_flex().w_full().min_w(0).gap(5).items_center().flex_wrap()
    .child(smallAct(`sub-fb-${idx}`, `${mainLabel}에게 피드백`, 'corner-up-right', t.accent, t, (_e, cx) => {
      cx.stop_propagation();
      quoteToChat(target, formatSubordinateFeedbackPrefix(item));
      if (target?.address) emitFeedPulse(target.address, { focus: true });
      cx.notify();
    }))
    .when(Boolean(sub.hcAddress || item.hcAddress), (e) => e.child(
      smallAct(`sub-pk-${idx}`, 'Peek', 'terminal', t.muted, t, (_ev, cx) => {
        cx.stop_propagation();
        run('terminal.peek', { terminal: sub.hcAddress || item.hcAddress });
      })
    ))
    .child(div().flex_1())
    .child(div().text_size(9.5).text_color(t.dim).child(`${mainLabel} 관리 · 읽기 전용 보고`));

  return h_flex().id(`sub-row-${idx}`).w_full().min_w(0).pl(14).gap(8).items_stretch()
    .child(div().w(2).rounded(2).flex_shrink(0).bg(alpha(barCol, 0.45)))
    .child(v_flex().flex_1().min_w(0).overflow_hidden().gap(4)
      .child(h_flex().w_full().min_w(0).gap(5).items_center().flex_wrap()
        .child(personaAvatar(sub, sub.status === 'failed' ? 'blocked' : sub.status, t, { size: 22, showPresence: true, bgCutout: t.background }))
        .child(div().flex_shrink(0).text_size(11.5).font_bold().text_color(acc).child(sub.displayName || 'Subagent'))
        .when(Boolean(sub.role), (e) => e.child(personaRolePill(sub.role, acc, t)))
        .when(Boolean(sub.sourceLabel), (e) => e.child(badge(sub.sourceLabel, t, sub.source !== 'subagent')))
        .child(div().min_w(0).truncate().text_size(10).text_color(t.dim).child(`→ ${mainLabel}에게 보고`))
        .when(Boolean(sub.model), (e) => e.child(badge(sub.model, t, false)))
        .when(Boolean(timeStr), (e) => e.child(div().text_size(9.5).text_color(t.dim).child(timeStr)))
        .when(Boolean(item.text), (e) => e.child(copyBtn(msgKey, item.text, view, t))))
      .child(renderEmbedFrame({
        id: `sub-emb-${idx}`, accentColor: barCol, badgeLabel: item.badgeLabel || '서브 보고',
        title: item.title || '', bodyEl, artEl: artStrip, footerEl: actionsEl,
        onRightClick: onRightCopy(msgKey, item.text || '', view), t,
      })));
};

export const renderRoomSubCard = ({ item, idx, msgKey, timeStr, parentP, replyP, replyTo, workEl, bodyEl, artEl, imgEl, view, t }) => {
  const sem = semanticTokens(t), subP = item.subagent || item.persona || {};
  const subAcc = personaAccentColor(subP?.colorIdx ?? item.persona?.colorIdx ?? 0, t);
  const railCol = item.tone === 'working' ? sem.working : (item.tone === 'done' ? sem.done : subAcc);
  const subName = subP?.displayName || subP?.name || '하위 레인';
  const parentTag = parentP?.displayName ? `↳ ${parentP.displayName}` : '↳ 하위 레인';
  const footerEl = h_flex().w_full().min_w(0).gap(5).items_center().flex_wrap()
    .child(smallAct(`room-sub-rep-${idx}`, `@${replyP.handle}에게 피드백`, 'corner-up-right', t.accent, t, replyTo))
    .when(Boolean(item.session?.isSubAgent && item.address), (e) => e.child(smallAct(`room-sub-pk-${idx}`, 'Peek', 'terminal', t.muted, t, (_e, cx) => { cx.stop_propagation(); run('terminal.peek', { terminal: item.address }); })))
    .when(Boolean(item.text), (e) => e.child(copyBtn(msgKey, item.text, view, t)))
    .child(div().flex_1())
    .child(div().text_size(9).text_color(t.dim).child(`${parentTag} · 하위 보고`));
  return h_flex().id(`room-sub-row-${idx}`).w_full().min_w(0).pl(22).gap(8).items_stretch()
    .child(div().w(2).rounded(2).flex_shrink(0).bg(alpha(railCol, 0.55)))
    .child(v_flex().flex_1().min_w(0).overflow_hidden().gap(4)
      .child(h_flex().w_full().min_w(0).gap(5).items_center().flex_wrap()
        .child(personaAvatar(subP, item.session?.status || subP?.status || 'done', t, { size: 22, showPresence: true, bgCutout: t.background }))
        .child(div().text_size(11.5).font_bold().text_color(subAcc).child(subName))
        .when(Boolean(subP?.role && subP.role !== subName), (e) => e.child(personaRolePill(subP.role, subAcc, t)))
        .child(badge(parentTag, t, false))
        .when(Boolean(item.badgeLabel), (e) => e.child(badge(item.badgeLabel, t, item.tone === 'working')))
        .when(Boolean(timeStr), (e) => e.child(div().text_size(9).text_color(t.dim).child(timeStr))))
      .child(renderEmbedFrame({ id: `room-sub-emb-${idx}`, accentColor: railCol, badgeLabel: '', title: item.title, workEl, bodyEl, artEl, imgEl, footerEl, onRightClick: item.text ? onRightCopy(msgKey, item.text, view) : null, t })));
};
