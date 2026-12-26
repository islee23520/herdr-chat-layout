import { div, image } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { hc, notify } from 'herdr';
import { filterSwarmState } from '../lib/artifact-state.js';
import { alpha, baseName, semanticTokens } from '../lib/format.js';
import { copyTextToClipboard } from '../lib/message-copy.js';
import { badge, dot, phaseDot, uiIcon, uiSpinner } from './primitives.js';
import { ensureWorkerLoaded, renderSwarmWorkerView } from './swarm-worker-view.js';
import { renderMarkdownBlocks } from './table-view.js';
import { openImageModal } from './viewers.js';

const openWorker = (view, worker, machine, cx) => {
  if (!worker) return;
  view.swarmSelectedWorker = { ...worker, _from: 'swarm' };
  ensureWorkerLoaded(view, worker, machine, cx, false);
  cx.notify();
};

const renderSwarmSubTabs = (view, subTab, boardCount, c, t, hideBoardTab = false) => {
  const tabs = hideBoardTab
    ? [
        { id: 'overview', label: '개요' },
        { id: 'workers', label: `워커 ${c.live || 0}/${c.total || 0}` },
      ]
    : [
        { id: 'overview', label: '개요' },
        { id: 'board', label: boardCount > 0 ? `보드 ${boardCount}` : '보드' },
        { id: 'workers', label: `워커 ${c.live || 0}/${c.total || 0}` },
      ];
  return h_flex().w_full().min_w(0).gap(4).items_center().flex_wrap()
    .children(tabs.map((tab) => {
      const on = subTab === tab.id;
      return h_flex().id(`sw-st-${tab.id}`).h(24).px(7).flex_shrink(0).items_center().justify_center().rounded(5).cursor_pointer()
        .bg(on ? t.selected : t.surface).border(1).border_color(on ? t.accent : t.border)
        .text_size(10).font_semibold().text_color(on ? t.accent : t.muted)
        .hover((s) => s.bg(on ? t.selected : t.hover).border_color(t.accent))
        .on_click((_e, cx) => { view.swarmSubTab = tab.id; cx.notify(); })
        .child(tab.label);
    }));
};

const renderBoardPost = (view, b, byName, machine, t, sem, expandedSet, compact = false, canJumpBoard = true) => {
  const isOpen = (!compact || !canJumpBoard) && expandedSet.has(b.seq);
  const fullText = String(b.text || b.preview || '');
  const worker = byName.get(b.agent) || null;
  const copyKey = `sw-b-${b.seq}`;
  const copied = view?.copiedId === copyKey;
  return v_flex().id(`sw-bp-${compact ? 'c' : 'f'}-${b.seq}`).w_full().min_w(0).overflow_hidden().px(8).py(5).gap(4).rounded(6)
    .bg(isOpen ? t.surface : alpha(t.surface, 0.7)).border(1).border_color(isOpen ? alpha(t.accent, 0.5) : alpha(t.border, 0.7))
    .cursor_pointer().hover((s) => s.border_color(t.accent))
    .on_click((_e, cx) => {
      if (compact && canJumpBoard) { view.swarmSubTab = 'board'; expandedSet.add(b.seq); }
      else if (expandedSet.has(b.seq)) expandedSet.delete(b.seq);
      else expandedSet.add(b.seq);
      cx.notify();
    })
    .child(h_flex().w_full().min_w(0).gap(5).items_center()
      .child(div().flex_shrink(0).px(4).py(1).rounded(4).bg(t.raised).text_size(9).font_semibold().text_color(t.muted).child(`#${b.seq}`))
      .child(h_flex().id(`sw-ba-${compact ? 'c' : 'f'}-${b.seq}`).px(5).py(1).rounded(4).flex_shrink(0)
        .bg(worker?.conversationId ? alpha(t.accent, 0.16) : t.raised)
        .text_size(9.5).font_semibold().text_color(worker?.conversationId ? t.accent : t.muted)
        .when(Boolean(worker?.conversationId), (e) => e.cursor_pointer().on_click((_ev, cx) => {
          cx.stop_propagation();
          openWorker(view, worker, machine, cx);
        }))
        .child(b.agent || 'worker'))
      .child(div().flex_1())
      .when(Boolean(b.time), (e) => e.child(div().flex_shrink(0).text_size(9).text_color(sem.subtleText).child(String(b.time).slice(11, 16))))
      .when((!compact || isOpen) && Boolean(view), (e) => e.child(
        h_flex().id(`sw-bc-${b.seq}`).px(5).py(1).gap(3).items_center().rounded(4).flex_shrink(0).text_size(9)
          .text_color(copied ? sem.done : sem.subtleText)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_ev, cx) => { cx.stop_propagation(); copyTextToClipboard(view, copyKey, fullText, cx); })
          .child(uiIcon(copied ? 'check' : 'copy', 10, copied ? sem.done : sem.subtleText))
          .child(copied ? '복사됨' : '복사')
      )))
    .when(!isOpen, (e) => e.child(
      div().w_full().min_w(0).truncate().text_size(10.5).text_color(t.muted).child(b.preview || fullText)
    ))
    .when(isOpen, (e) => e.child(
      div().w_full().min_w(0).overflow_hidden().pt(2).text_size(11).text_color(t.foreground)
        .child(renderMarkdownBlocks(`sw-b-md-${b.seq}`, fullText, t))
    ));
};

export const renderSwarmDrawer = (st, t, fullHeight = false, query = '', view = null, opts = {}) => {
  if (view?.swarmSelectedWorker) {
    return renderSwarmWorkerView({
      view,
      worker: view.swarmSelectedWorker,
      insp: st,
      t,
      onBack: (cx) => { view.swarmSelectedWorker = null; cx.notify(); },
    });
  }
  const sem = semanticTokens(t);
  const sw = filterSwarmState(st?.swarm, query);
  const searching = Boolean(String(query || '').trim());
  const machine = st?.machine || null;
  if (!sw) {
    return v_flex().w_full().min_w(0).px(12).py(12).gap(8).bg(fullHeight ? t.background : alpha(t.background, 0.7))
      .when(!fullHeight, (e) => e.border_t(1).border_color(alpha(t.border, 0.6)))
      .child(div().text_size(11.5).font_semibold().text_color(t.foreground).child('활성 Swarm이 없습니다'))
      .child(div().text_size(10.5).text_color(sem.subtleText).child('이 세션에서 /swarm으로 멀티 워커 협업을 시작하면 목표, 워커 기록, 보드, 스크린샷이 여기에 표시됩니다.'))
      .when(Boolean(st?.address && st?.provider === 'agy'), (e) => e.child(
        h_flex().id('sw-start-btn').px(9).py(5).gap(5).items_center().rounded(6).cursor_pointer().self_start()
          .bg(alpha(t.accent, 0.16)).border(1).border_color(alpha(t.accent, 0.55))
          .text_size(10.5).font_semibold().text_color(t.accent)
          .hover((s) => s.bg(alpha(t.accent, 0.28)))
          .on_click((_e, cx) => {
            cx.spawn(async () => {
              const res = await hc(['send', '--force', st.address, '/swarm']).catch((err) => ({ code: 1, stderr: String(err?.message || err) }));
              notify({ title: res.code === 0 ? '/swarm 시작 요청됨' : '요청 실패', body: res.code === 0 ? st.address : String(res.stderr || ''), level: res.code === 0 ? 'info' : 'error' });
            });
          })
          .child(uiIcon('sparkles', 11.5, t.accent))
          .child('/swarm 시작')
      ));
  }

  const c = sw.counts || {};
  const liveMembers = sw.members || [];
  const allMembers = sw.allMembers || liveMembers;
  const threads = sw.threads || [];
  const board = sw.recentBoard || [];
  const shots = sw.screenshots || [];
  const byName = new Map(allMembers.map((m) => [m.name, m]));
  const hideBoardTab = Boolean(opts?.hideBoardTab || opts?.excludeTabs?.includes?.('board'));
  const rawSubTab = (view && view.swarmSubTab) || 'overview';
  const subTab = hideBoardTab && rawSubTab === 'board' ? 'overview' : rawSubTab;
  const workerFilter = (view && view.swarmWorkerFilter) || 'live';
  const expandedSet = view ? (view.swarmExpandedBoard || (view.swarmExpandedBoard = new Set())) : new Set();
  const visibleWorkers = workerFilter === 'all' ? allMembers : liveMembers;
  const boardDesc = [...board].reverse();

  const root = v_flex().w_full().min_w(0).overflow_hidden().px(fullHeight ? 10 : 14).py(fullHeight ? 10 : 8).gap(8)
    .bg(fullHeight ? t.background : alpha(t.background, 0.72));
  const wrap = fullHeight ? root : root.max_h(280).overflow_y_scrollbar().border_t(1).border_color(alpha(t.border, 0.6));

  return wrap
    .when(Boolean(view) && !opts.hideSubTabs, (e) => e.child(renderSwarmSubTabs(view, subTab, sw.boardTotal || board.length, c, t, hideBoardTab)))
    .child(v_flex().w_full().min_w(0).p(8).gap(4).rounded(7).bg(alpha(t.accent, 0.12)).border(1).border_color(alpha(t.accent, 0.35))
      .child(h_flex().w_full().min_w(0).gap(5).items_center().flex_wrap()
        .child(badge('목표', t, true))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_semibold().text_color(t.foreground).child(sw.goal?.title || sw.title))
        .child(badge(`활성 ${c.live || 0}`, t, (c.live || 0) > 0))
        .when((c.working || 0) > 0, (e) => e.child(badge(`${c.working} 응답 중`, t, true)))
        .when((c.killed || 0) > 0, (e) => e.child(badge(`${c.killed} 종료`, t, false))))
      .when(Boolean(sw.goal?.line), (e) => e.child(div().w_full().min_w(0).text_size(10.5).text_color(t.muted).child(sw.goal.line))))
    .when(searching && sw.matchCount === 0, (e) => e.child(
      div().p(10).rounded(7).bg(t.surface).border(1).border_color(t.border).text_size(11).text_color(sem.subtleText).child('검색 결과가 없습니다.')
    ))
    .when(subTab === 'overview' && threads.length > 0, (e) => e.child(
      v_flex().w_full().min_w(0).gap(4)
        .child(div().text_size(10).font_semibold().text_color(sem.subtleText).child('스레드 · 목표'))
        .children(threads.map((th) =>
          v_flex().w_full().min_w(0).px(8).py(5).gap(3).rounded(6).bg(t.surface).border(1).border_color(t.border)
            .child(div().text_size(11).font_semibold().text_color(t.foreground).truncate().child(th.title))
            .when(Boolean(th.goal), (x) => x.child(div().text_size(10).text_color(t.muted).child(th.goal)))
            .when(Boolean(th.tasks?.length), (x) => x.child(
              h_flex().w_full().min_w(0).gap(4).flex_wrap().children(th.tasks.map((tn) => {
                const m = byName.get(tn) || { name: tn, phase: 'killed' };
                return h_flex().id(`sw-th-w-${th.id}-${tn}`).px(5).py(2).gap(4).items_center().rounded(4)
                  .bg(t.raised).border(1).border_color(m.conversationId ? alpha(t.accent, 0.35) : '#00000000')
                  .when(Boolean(view && m.conversationId), (el) => el.cursor_pointer().hover((s) => s.bg(t.selected).border_color(t.accent)).on_click((_ev, cx) => openWorker(view, m, machine, cx)))
                  .child(dot(phaseDot(m.phase), t))
                  .child(div().text_size(9.5).text_color(m.conversationId ? t.foreground : t.muted).child(tn));
              }))
            ))
        ))
    ))
    .when(subTab === 'overview' && shots.length > 0, (e) => e.child(
      v_flex().w_full().min_w(0).gap(4)
        .child(div().text_size(10).font_semibold().text_color(sem.subtleText).child(`스크린샷 (${shots.length})`))
        .children(shots.slice(-6).reverse().map((sh, i) => {
          const kind = machine ? 'remote' : 'local';
          const key = `${kind}|${machine || ''}|${sh.path}`;
          const cached = view?.imgCache?.get?.(key);
          const isReady = cached?.status === 'ready' && Boolean(cached.rel);
          const isLoading = cached?.status === 'loading';
          const isErr = cached?.status === 'error';
          return h_flex().id(`sw-sh-${i}`).w_full().min_w(0).p(6).gap(7).items_center().rounded(6).cursor_pointer()
            .bg(t.surface).border(1).border_color(t.border).hover((s) => s.border_color(t.accent))
            .on_click((_ev, cx) => {
              if (isReady) openImageModal({ rel: cached.rel, label: sh.caption || baseName(sh.path), src: sh.path, machine });
              else { view?.imgCache?.ensure?.(cx, { key, src: sh.path, label: baseName(sh.path), kind, machine, explicit: true }); cx.notify(); }
            })
            .when(isReady, (el) => el.child(image(cached.rel).w(56).h(36).rounded(4).flex_shrink(0)))
            .when(!isReady, (el) => el.child(
              h_flex().w(56).h(36).rounded(4).flex_shrink(0).bg(t.raised).items_center().justify_center()
                .child(isLoading ? uiSpinner(13, t.accent) : uiIcon(isErr ? 'alert' : 'image', 13, isErr ? sem.blocked : sem.subtleText))
            ))
            .child(v_flex().flex_1().min_w(0).gap(1)
              .child(div().text_size(10.5).font_medium().text_color(t.foreground).truncate().child(sh.caption || baseName(sh.path)))
              .child(div().text_size(9).text_color(sem.subtleText).truncate().child(`#${sh.seq} · ${sh.agent}`)));
        }))
    ))
    .when(subTab === 'overview' && boardDesc.length > 0, (e) => e.child(
      v_flex().w_full().min_w(0).gap(3)
        .child(div().text_size(10).font_semibold().text_color(sem.subtleText).child('최근 보드'))
        .children(boardDesc.slice(0, 5).map((b) => renderBoardPost(view, b, byName, machine, t, sem, expandedSet, true, !hideBoardTab)))
    ))
    .when(subTab === 'board', (e) => e.child(
      v_flex().w_full().min_w(0).gap(4)
        .child(div().text_size(10).font_semibold().text_color(sem.subtleText).child(`보드 메시지 (${boardDesc.length}${sw.boardTotal > boardDesc.length ? ` / ${sw.boardTotal}` : ''})`))
        .when(boardDesc.length === 0, (x) => x.child(div().p(10).rounded(6).bg(t.surface).text_size(11).text_color(sem.subtleText).child('표시할 보드 메시지가 없습니다.')))
        .children(boardDesc.map((b) => renderBoardPost(view, b, byName, machine, t, sem, expandedSet, false, true)))
    ))
    .when(subTab === 'workers', (e) => e.child(
      v_flex().w_full().min_w(0).gap(4)
        .child(h_flex().w_full().min_w(0).gap(4).items_center()
          .child(h_flex().id('sw-wf-live').px(6).py(2).rounded(4).cursor_pointer().text_size(9.5).font_semibold()
            .bg(workerFilter === 'live' ? t.selected : t.surface).border(1).border_color(workerFilter === 'live' ? t.accent : t.border)
            .text_color(workerFilter === 'live' ? t.accent : t.muted)
            .on_click((_ev, cx) => { if (view) view.swarmWorkerFilter = 'live'; cx.notify(); })
            .child(`활성 (${liveMembers.length})`))
          .child(h_flex().id('sw-wf-all').px(6).py(2).rounded(4).cursor_pointer().text_size(9.5).font_semibold()
            .bg(workerFilter === 'all' ? t.selected : t.surface).border(1).border_color(workerFilter === 'all' ? t.accent : t.border)
            .text_color(workerFilter === 'all' ? t.accent : t.muted)
            .on_click((_ev, cx) => { if (view) view.swarmWorkerFilter = 'all'; cx.notify(); })
            .child(`전체 (${allMembers.length})`)))
        .children(visibleWorkers.map((m) =>
          v_flex().id(`sw-wk-${m.name}`).w_full().min_w(0).px(8).py(5).gap(2).rounded(6)
            .bg(t.surface).border(1).border_color(t.border)
            .when(Boolean(view && m.conversationId), (el) => el.cursor_pointer().hover((s) => s.border_color(t.accent).bg(t.hover)).on_click((_ev, cx) => openWorker(view, m, machine, cx)))
            .child(h_flex().w_full().min_w(0).gap(5).items_center()
              .child(dot(phaseDot(m.phase), t))
              .child(div().flex_1().min_w(0).truncate().text_size(11).font_medium().text_color(t.foreground).child(m.name))
              .child(badge(m.phase, t, m.phase === 'working'))
              .when(Boolean(m.conversationId), (el) => el.child(uiIcon('chevron-right', 11, t.accent))))
            .child(h_flex().w_full().min_w(0).gap(4).items_center().flex_wrap()
              .when(Boolean(m.model), (el) => el.child(badge(m.model, t, false)))
              .when(Boolean(m.task || m.role), (el) => el.child(div().flex_1().min_w(0).truncate().text_size(9.5).text_color(t.muted).child(m.task || m.role))))
        ))
    ));
};
