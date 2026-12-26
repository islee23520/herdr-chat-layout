import { div, svg } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { appHome, exec, notify, shared } from 'herdr';
import {
  buildAgentRoomSummary, buildRoomMentionChips, formatRoomMentionDraft,
  resolveAgentIconPath, toggleAgentRoomPaused,
} from '../lib/agent-room.js';
import { DORI_FEED_KEY } from '../lib/channels.js';
import { DORI_INFO_KEY } from '../lib/dori-state.js';
import { alpha, semanticTokens } from '../lib/format.js';
import { copyTextToClipboard } from '../lib/message-copy.js';
import { ensureDoriSidebarFeed, miniAct } from './dori-slack-cards.js';
import { badge, dot, quoteToChat, reloadBtn, uiIcon } from './primitives.js';

const SAMPLE_ROOM_CONFIG_LINES = [
  '{',
  '  "maxHops": 4,',
  '  "rooms": [{ "id": "agent-hub", "transport": "slack" }],',
  '  "agents": [',
  '    { "id": "ext-agent", "name": "External Bot", "transport": "slack", "enabled": true }',
  '  ]',
  '}',
];
const SAMPLE_ROOM_CONFIG = SAMPLE_ROOM_CONFIG_LINES.join('\n');

export const renderDoriAgentRoomPanel = (view, insp, t, query = '', cx = null) => {
  ensureDoriSidebarFeed(view, insp, cx, false);
  const sem = semanticTokens(t);
  const feed = shared(DORI_FEED_KEY) || {};
  const info = shared(DORI_INFO_KEY);
  const summary = buildAgentRoomSummary(feed.agentRoom || {}, query);
  const mentionChips = buildRoomMentionChips(summary.agents);
  const defaultRoomId = summary.rooms[0]?.id || 'agent-hub';
  const cfgCopied = view.copiedId === 'room-cfg-copy';

  const onTogglePause = (_ev, nextCx) => {
    const nextPaused = !summary.paused;
    nextCx.spawn(async (scx) => {
      const res = await toggleAgentRoomPaused(info, nextPaused, { exec, appHome });
      if (res.ok) {
        notify({
          title: nextPaused ? '공유 룸 자동대화 중지됨' : '공유 룸 자동대화 재개됨',
          body: '~/.dori/state/agent-room-state.json',
          level: 'info',
        });
        ensureDoriSidebarFeed(view, insp, scx, true);
      } else {
        notify({ title: '룸 상태 변경 실패', body: '호스트에 상태를 기록하지 못했습니다.', level: 'error' });
      }
    });
  };

  const pauseColor = summary.paused ? sem.done : sem.blocked;

  return v_flex().w_full().min_w(0).p(10).gap(9)
    .child(v_flex().w_full().min_w(0).p(9).gap(6).rounded(8).bg(t.surface)
      .border(1).border_color(summary.paused ? sem.blocked : t.border)
      .child(h_flex().w_full().min_w(0).gap(5).items_center().flex_wrap()
        .child(uiIcon('bot', 13, t.accent))
        .child(div().text_size(10.5).font_semibold().text_color(t.foreground).child('공유 에이전트 룸'))
        .child(badge(`${summary.readyAgentCount}/${summary.enabledAgentCount} ready`, t, summary.readyAgentCount > 0))
        .child(badge(`maxHop ${summary.maxHops}`, t, false))
        .child(badge(`cooldown ${summary.cooldownSec}s`, t, false))
        .child(div().flex_1())
        .child(reloadBtn('room-reload', view.doriSbLoading, t, (_ev, nextCx) => ensureDoriSidebarFeed(view, insp, nextCx, true))))
      .child(h_flex().w_full().gap(5).items_center().flex_wrap()
        .child(h_flex().id('room-kill-switch').px(8).py(3).gap(5).rounded(6).cursor_pointer().items_center()
          .bg(alpha(pauseColor, summary.paused ? 0.2 : 0.16))
          .border(1).border_color(pauseColor)
          .text_size(10).font_semibold().text_color(pauseColor)
          .on_click(onTogglePause)
          .child(uiIcon(summary.paused ? 'sparkles' : 'ban', 11, pauseColor))
          .child(summary.paused ? '자동대화 재개' : '자동대화 일시정지'))
        .children(mentionChips.slice(0, 5).map((ch) =>
          miniAct(`room-m-${ch.id}`, ch.label, ch.id === 'all', t, (_ev, nextCx) => {
            quoteToChat(insp, formatRoomMentionDraft(defaultRoomId, ch.id));
            nextCx.notify();
          })
        ))))
    .when(!summary.hasConfig && summary.allMessageCount === 0, (e) => e.child(
      v_flex().w_full().min_w(0).p(10).gap(6).rounded(8).bg(t.surface).border(1).border_color(t.border)
        .child(div().text_size(11).font_semibold().text_color(t.foreground).child('외부 에이전트 공유 룸이 아직 설정되지 않았습니다'))
        .child(div().text_size(10).text_color(t.muted).child('~/.dori/agents.json에 외부 에이전트(Slack 봇, MCP 커넥터, Webhook)와 maxHops 가드를 등록하면, 1:1 다이렉트와 격리된 공유 룸에서 다중 에이전트 협업과 루프 차단을 제어할 수 있습니다.'))
        .child(v_flex().w_full().min_w(0).rounded(6).overflow_hidden().bg(t.background).border(1).border_color(alpha(t.border, 0.8))
          .child(h_flex().px(8).py(4).gap(6).items_center().bg(t.raised).border_b(1).border_color(alpha(t.border, 0.7))
            .child(uiIcon('code', 11, t.muted))
            .child(div().flex_1().min_w(0).truncate().text_size(9.5).font_semibold().text_color(t.muted).child('~/.dori/agents.json'))
            .child(h_flex().id('room-cfg-copy').h(22).px(6).gap(4).rounded(4).cursor_pointer().items_center().flex_shrink(0)
              .bg(t.surface).border(1).border_color(cfgCopied ? sem.done : alpha(t.border, 0.8))
              .text_size(9.5).font_medium().text_color(cfgCopied ? sem.done : t.muted)
              .hover((s) => s.bg(t.hover).border_color(t.accent).text_color(t.foreground))
              .on_click((_ev, nextCx) => {
                copyTextToClipboard(view, 'room-cfg-copy', SAMPLE_ROOM_CONFIG, nextCx, { notify, toastTitle: '예시 설정 복사됨' });
              })
              .child(uiIcon(cfgCopied ? 'check' : 'copy', 10.5, cfgCopied ? sem.done : t.muted))
              .child(cfgCopied ? '복사됨' : '복사')))
          .child(v_flex().px(8).py(6).gap(1)
            .children(SAMPLE_ROOM_CONFIG_LINES.map((ln) =>
              div().text_size(9.5).text_color(sem.subtleText).child(ln)
            ))))
    ))
    .when(summary.agents.length > 0, (e) => e.child(
      v_flex().w_full().min_w(0).p(9).gap(5).rounded(8).bg(t.surface).border(1).border_color(t.border)
        .child(div().text_size(10).font_semibold().text_color(t.muted).child('등록된 외부 에이전트'))
        .children(summary.agents.map((ag, idx) =>
          h_flex().id(`room-ag-${idx}`).px(7).py(5).gap(6).items_center().rounded(6).bg(t.raised)
            .child(svg(resolveAgentIconPath(ag)).size(14).flex_shrink(0).text_color(ag.enabled ? t.accent : sem.subtleText))
            .child(dot(ag.enabled && ag.ready ? 'done' : 'idle', t))
            .child(div().flex_1().min_w(0).truncate().text_size(10.5).font_medium().text_color(t.foreground).child(ag.name))
            .child(badge(ag.webhookReady ? 'WEBHOOK' : (ag.ready ? ag.transport.toUpperCase() : '미연결'), t, Boolean(ag.webhookReady || ag.ready)))
            .child(miniAct(`room-ag-ask-${idx}`, `@${ag.id}`, true, t, (_ev, nextCx) => {
              quoteToChat(insp, formatRoomMentionDraft(ag.room || defaultRoomId, ag.id));
              nextCx.notify();
            }))
        ))
    ))
    .when(summary.recentMessages.length > 0, (e) => e.child(
      v_flex().w_full().min_w(0).p(9).gap(5).rounded(8).bg(t.surface).border(1).border_color(t.border)
        .child(h_flex().gap(6).items_center()
          .child(div().text_size(10).font_semibold().text_color(t.muted).child('최근 공유 룸 메시지'))
          .child(badge(`${summary.messages.length}`, t, false)))
        .children(summary.recentMessages.slice(0, 12).map((m, idx) =>
          v_flex().id(`room-msg-${idx}`).w_full().min_w(0).p(7).gap(3).rounded(6).bg(t.raised)
            .border(1).border_color(m.hopGuarded ? sem.blocked : alpha(t.border, 0.7))
            .child(h_flex().w_full().gap(4).items_center().flex_wrap()
              .child(badge(m.fromAgent, t, true))
              .child(badge(`#${m.roomId}`, t, false))
              .child(badge(`hop ${m.hop}/${m.maxHops}`, t, m.hopGuarded))
              .child(div().flex_1())
              .when(Boolean(m.at), (x) => x.child(div().text_size(9).text_color(sem.subtleText).child(m.at.slice(11, 16)))))
            .child(div().text_size(10.5).text_color(t.foreground).child(m.text))
        ))
    ));
};
