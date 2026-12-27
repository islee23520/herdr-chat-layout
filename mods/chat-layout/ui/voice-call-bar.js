import { div } from 'gpui-kit';
import { h_flex } from 'gpui-base';
import { appHome, checking, exec, hc, notify, readTextFile, setShared, shared, terminals } from 'herdr';
import { alpha, bareAddr, semanticTokens } from '../lib/format.js';
import {
  VOICE_CALL_KEY, callModeLabel, formatCallDuration, isRemoteAddress, normalizeVoiceCallState,
} from '../lib/voice-call.js';
import {
  endVoiceCall, startOrToggleCallMode, toggleCallAutoFollow, toggleRemoteMicServeMode, triggerSmartVoiceDictate,
} from '../lib/voice-call-actions.js';
import { dot, uiIcon, uiSpinner } from './primitives.js';

export const voiceCallDeps = () => ({ appHome, checking, exec, hc, notify, readTextFile, setShared, shared, terminals });

export const renderActiveCallBanner = (ctx) => {
  const { view, t, target, provider } = ctx;
  const call = normalizeVoiceCallState(shared(VOICE_CALL_KEY));
  if (!call.active) return null;
  const sem = semanticTokens(t);
  const sameTarget = Boolean(target?.address && target.address === call.targetAddress);
  const isRemoteAgy = Boolean(target?.address && provider === 'agy' && isRemoteAddress(target.address) && !target.isDori && !target.isRoom);
  const dur = formatCallDuration(call.startedAt);
  const modeText = callModeLabel(call.mode);
  const ownerShort = call.voiceOwnerAddress ? bareAddr(call.voiceOwnerAddress) : '';

  return h_flex().id('voice-call-banner').w_full().min_w(0).flex_shrink(0).h(34).px(12).gap(8).items_center().overflow_hidden()
    .bg(alpha(sem.done, 0.14)).border_b(1).border_color(alpha(sem.done, 0.45))
    .child(dot('working', t))
    .child(uiIcon('phone', 12, sem.done))
    .child(div().flex_shrink(0).text_size(11).font_semibold().text_color(sem.done).child(`통화 중 ${dur}`))
    .child(h_flex().h(20).px(6).rounded(4).flex_shrink(0).items_center()
      .bg(alpha(t.accent, 0.16)).border(1).border_color(alpha(t.accent, 0.45))
      .child(div().text_size(9.5).font_semibold().text_color(t.accent).child(modeText)))
    .child(div().flex_1().min_w(0).truncate().text_size(11).font_medium().text_color(t.foreground)
      .child(call.mode === 'bridge-live' && ownerShort
        ? `→ ${call.targetName || call.targetAddress} (via ${ownerShort})`
        : (call.targetName || call.targetAddress)))
    .when(!sameTarget && Boolean(target?.address), (el) => el.child(
      h_flex().id('voice-call-handoff-btn').h(22).px(7).gap(4).rounded(5).flex_shrink(0).items_center().cursor_pointer()
        .bg(alpha(t.accent, 0.2)).border(1).border_color(t.accent)
        .text_size(10).font_semibold().text_color(t.accent)
        .hover((st) => st.bg(alpha(t.accent, 0.3)))
        .on_click((_e, cx) => { cx.stop_propagation(); startOrToggleCallMode(view, target, provider, cx, voiceCallDeps()); })
        .child('이 세션으로 전환')
    ))
    .when(isRemoteAgy, (el) => el.child(
      h_flex().id('voice-call-micserve-btn').h(22).px(7).gap(4).rounded(5).flex_shrink(0).items_center().cursor_pointer()
        .bg(call.remoteMicServe ? alpha(t.accent, 0.2) : t.raised)
        .border(1).border_color(call.remoteMicServe ? t.accent : t.border)
        .text_size(10).font_medium().text_color(call.remoteMicServe ? t.accent : t.muted)
        .hover((st) => st.bg(t.hover).border_color(t.accent))
        .on_click((_e, cx) => { cx.stop_propagation(); toggleRemoteMicServeMode(view, target, provider, cx, voiceCallDeps()); })
        .child(call.remoteMicServe ? 'mic-serve ON' : 'mic-serve')
    ))
    .child(h_flex().id('voice-call-follow-btn').h(22).px(7).gap(4).rounded(5).flex_shrink(0).items_center().cursor_pointer()
      .bg(call.autoFollow ? alpha(t.accent, 0.16) : t.raised)
      .border(1).border_color(call.autoFollow ? alpha(t.accent, 0.5) : t.border)
      .text_size(10).font_medium().text_color(call.autoFollow ? t.accent : t.muted)
      .hover((st) => st.bg(t.hover).border_color(t.accent))
      .on_click((_e, cx) => { cx.stop_propagation(); toggleCallAutoFollow(cx, voiceCallDeps()); })
      .child(call.autoFollow ? '자동 추적' : '고정 통화'))
    .child(h_flex().id('voice-call-hangup-btn').h(22).px(8).gap(4).rounded(5).flex_shrink(0).items_center().cursor_pointer()
      .bg(alpha(sem.blocked, 0.22)).border(1).border_color(sem.blocked)
      .text_size(10).font_semibold().text_color(sem.blocked)
      .hover((st) => st.bg(alpha(sem.blocked, 0.34)))
      .on_click((_e, cx) => { cx.stop_propagation(); endVoiceCall(view, cx, voiceCallDeps()); })
      .child(uiIcon('phone-off', 10.5, sem.blocked))
      .child('종료'));
};

export const renderVoiceCallControls = (ctx) => {
  const { view, t, target, provider } = ctx;
  const sem = semanticTokens(t);
  const call = normalizeVoiceCallState(shared(VOICE_CALL_KEY));
  const screenVoice = ctx.nativeState?.voiceState || null;
  const onThisCall = Boolean(call.active && target?.address && (call.targetAddress === target.address || call.voiceOwnerAddress === target.address));
  const nativeLive = Boolean(!call.active && screenVoice === 'live');
  const callActive = onThisCall || nativeLive;
  const isRec = view.voiceState === 'recording' || screenVoice === 'dictating';
  const isTr = view.voiceState === 'transcribing';
  const isLocalAgy = Boolean(target?.address && provider === 'agy' && !isRemoteAddress(target.address) && !target.isDori && !target.isRoom);

  return h_flex().gap(2).items_center().flex_shrink(0)
    .child(h_flex().id('voice-btn')
      .tooltip(isRec ? '음성 녹음 중 (클릭해 중지)' : (isTr ? '음성 변환 중…' : (isLocalAgy ? '음성 받아쓰기 (F5 / Alt+V)' : '음성 받아쓰기 (Alt+V)')))
      .h(28).px(isRec || isTr ? 8 : 0).w(isRec || isTr ? undefined : 28).gap(4).flex_shrink(0).rounded(7).items_center().justify_center().cursor_pointer()
      .bg(isRec ? alpha(sem.blocked, 0.18) : (isTr ? alpha(t.accent, 0.16) : '#00000000'))
      .border(isRec || isTr ? 1 : 0).border_color(isRec ? sem.blocked : t.accent)
      .text_size(11).font_medium().text_color(isRec ? sem.blocked : (isTr ? t.accent : t.muted))
      .hover((st) => st.bg(isRec ? alpha(sem.blocked, 0.25) : t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); triggerSmartVoiceDictate(view, target, provider, cx, voiceCallDeps()); })
      .child(isRec ? dot('blocked', t) : (isTr ? uiSpinner(12, t.accent) : uiIcon('mic', 13.5, t.muted)))
      .when(isRec || isTr, (e) => e.child(isRec ? '녹음' : '변환…')))
    .child(h_flex().id('voice-call-btn')
      .tooltip(callActive ? '통화 중 (클릭해 종료)' : (call.active ? '이 세션으로 통화 전환' : '실시간 음성 통화 (Alt+Shift+V)'))
      .h(28).px(callActive || call.active ? 8 : 0).w(callActive || call.active ? undefined : 28).gap(4).flex_shrink(0).rounded(7).items_center().justify_center().cursor_pointer()
      .bg(callActive ? alpha(sem.done, 0.18) : (call.active ? alpha(t.accent, 0.14) : '#00000000'))
      .border(callActive || call.active ? 1 : 0).border_color(callActive ? sem.done : t.accent)
      .text_size(11).font_semibold().text_color(callActive ? sem.done : (call.active ? t.accent : t.muted))
      .hover((st) => st.bg(callActive ? alpha(sem.blocked, 0.18) : t.hover).text_color(callActive ? sem.blocked : t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); startOrToggleCallMode(view, target, provider, cx, voiceCallDeps()); })
      .child(callActive ? dot('working', t) : uiIcon('phone', 13, call.active ? t.accent : t.muted))
      .when(callActive || call.active, (e) => e.child(callActive ? '통화 중' : '전환')));
};
