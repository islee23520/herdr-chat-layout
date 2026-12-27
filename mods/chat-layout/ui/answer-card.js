import { div } from 'gpui-kit';
import { Input, h_flex, v_flex } from 'gpui-base';
import { hc, notify } from 'herdr';
import { LIVE_KEYS, buildArtifactApprovalPlan, dispatchPlan, isWriteInOption, mapKeyEventToHcKey, sendLiveKey } from '../lib/answer-dispatch.js';
import { buildSubmissionPlan, draftProgress, getPromptStepContext, handleAnswerKey, setDraftCustomText, setDraftStep, toggleDraftOption } from '../lib/answer-state.js';
import { alpha, semanticTokens } from '../lib/format.js';
import { badge, dot, uiIcon } from './primitives.js';

export const initAnswerInput = (view, cx, { InputState, getTarget }) => {
  view.answerInputFocused = false;
  view.answerInputStepKey = '';
  view.answerInput = InputState.new({ placeholder: '직접 응답 입력 후 Enter…' });
  view.answerInput.on('focus', () => { view.answerInputFocused = true; });
  view.answerInput.on('blur', () => { view.answerInputFocused = false; });
  view.answerInput.on('change', (_e, cx) => {
    const target = getTarget?.();
    const draft = target?.address ? view.answerDrafts?.get?.(target.address) : null;
    if (draft) {
      setDraftCustomText(draft, getPromptStepContext(draft).step, view.answerInput.value());
      cx.notify();
    }
  });
  view.answerInput.on('submit', (_e, cx) => {
    const target = getTarget?.();
    const draft = target?.address ? view.answerDrafts?.get?.(target.address) : null;
    if (!draft || !target) return;
    const prog = draftProgress(draft);
    if (!prog.ready) { setDraftStep(draft, prog.firstUnanswered); cx.notify(); return; }
    const plan = buildSubmissionPlan(draft);
    if (plan) dispatchPlan(target, plan, draft, view, cx, { hc, notify });
  });
};

const cardBtn = (id, label, t, tone, disabled, onClick, iconName = null) => {
  const mode = tone === true ? 'primary' : (tone === false ? 'secondary' : (tone || 'secondary'));
  const isPrimary = mode === 'primary', isGhost = mode === 'ghost';
  const fg = isPrimary ? t.background : (isGhost ? t.muted : t.foreground);
  const icCol = isPrimary ? t.background : t.muted;
  return h_flex().id(id).h(26).px(isPrimary ? 10 : 8).gap(4).rounded(6).flex_shrink(0).items_center().justify_center()
    .bg(isPrimary ? t.foreground : (isGhost ? '#00000000' : t.raised))
    .when(!isPrimary && !isGhost, (e) => e.border(1).border_color(t.border))
    .text_size(10.5).font_semibold().text_color(fg)
    .when(disabled, (e) => e.opacity(0.45))
    .when(!disabled, (e) => e.cursor_pointer()
      .hover((st) => (isPrimary ? st.opacity(0.88) : (isGhost ? st.bg(alpha(t.foreground, 0.08)).text_color(t.foreground) : st.bg(t.hover).border_color(alpha(t.foreground, 0.25)))))
      .on_click(onClick))
    .when(Boolean(iconName), (e) => e.child(uiIcon(iconName, 11, icCol)))
    .child(label);
};

const renderKeyStrip = (target, view, t, sem) =>
  h_flex().gap(4).items_center().flex_wrap().children(LIVE_KEYS.map(([label, keys], i) =>
    h_flex().id(`ans-qk-${i}`).h(24).px(7).rounded(6).cursor_pointer().items_center().justify_center()
      .bg(t.raised).border(1).border_color(t.border)
      .text_size(10).font_medium().text_color(label === 'Ctrl+C' ? sem.blocked : t.foreground)
      .hover((st) => st.bg(t.hover).border_color(t.accent))
      .on_click((_e, cx) => { cx.stop_propagation(); sendLiveKey(target, keys, view, cx, { hc, notify }); })
      .child(label)
  ));

export const renderAnswerCard = (ctx) => {
  const { view, t, target, pendingPrompt } = ctx;
  if (!pendingPrompt || !target?.address) return null;
  const sem = semanticTokens(t);
  const draft = view.answerDrafts?.get?.(target.address) || null;
  const deps = { hc, notify };
  const locked = Boolean(draft?.locked), liveMode = Boolean(draft?.liveKeyMode), submitting = Boolean(draft?.submitting);
  const isArtApproval = pendingPrompt.kind === 'artifact-approval', isQuestions = pendingPrompt.kind === 'questions';
  const isChoice = pendingPrompt.kind === 'choice' || pendingPrompt.kind === 'confirm';
  const questions = isQuestions
    ? (pendingPrompt.questions?.length ? pendingPrompt.questions : [{ question: pendingPrompt.title, multi: pendingPrompt.multi, options: pendingPrompt.options || [] }])
    : [];
  const stepCtx = draft ? getPromptStepContext(draft) : { qCount: questions.length || 1, step: 0, options: pendingPrompt.options || [], multi: Boolean(pendingPrompt.multi), cursor: 0, selections: [] };
  const { step, cursor, selections: selList, options: stepOpts, customText } = stepCtx;
  const curQ = isQuestions ? questions[step] : null;
  const prog = draftProgress(draft);
  const screenTail = Array.isArray(pendingPrompt.screenTail) ? pendingPrompt.screenTail : [];
  const stepKey = `${target.address}:${draft?.sig || ''}:${step}`;
  if (view.answerInput && view.answerInputStepKey !== stepKey) {
    view.answerInputStepKey = stepKey;
    if (!view.answerInputFocused) view.answerInput.set_value(customText || '');
  }

  const stripeColor = liveMode ? t.accent : ((isArtApproval || isChoice) ? sem.working : sem.blocked);
  const root = v_flex().id('answer-card').relative().mx(18).mt(4).mb(2).pl(13).pr(11).py(11).gap(7).rounded(8).overflow_hidden()
    .when(Boolean(view.answerFocus), (e) => e.track_focus(view.answerFocus))
    .on_mouse_down('left', () => view.answerFocus?.focus?.())
    .on_key_down((e, cx) => {
      if (!draft || submitting || view.answerInputFocused) return;
      if (liveMode) {
        const mapped = mapKeyEventToHcKey(e);
        if (mapped) { sendLiveKey(target, [mapped], view, cx, deps); cx.stop_propagation(); }
        return;
      }
      const res = handleAnswerKey(draft, { key: e.key, keyChar: e.key_char, shift: Boolean(e.modifiers?.shift) });
      if (!res.handled) return;
      cx.stop_propagation();
      if (res.action === 'submit') { const plan = buildSubmissionPlan(draft); if (plan) dispatchPlan(target, plan, draft, view, cx, deps); }
      else if (res.action === 'approve') dispatchPlan(target, buildArtifactApprovalPlan(pendingPrompt, 'approve'), draft, view, cx, deps);
      else if (res.action === 'send-key') sendLiveKey(target, res.keys, view, cx, deps);
      else if (res.action === 'dismiss') { draft.locked = false; draft.dismissedSig = draft.sig; cx.notify(); }
      else cx.notify();
    })
    .bg(t.surface)
    .border(1).border_color(alpha(t.border, 0.8))
    .child(div().absolute().top(0).bottom(0).left(0).w(2).bg(stripeColor))
    .child(h_flex().gap(6).items_center().min_w(0).flex_wrap()
      .child(dot(isArtApproval ? 'working' : 'blocked', t))
      .child(badge(liveMode ? 'LIVE KEYS' : (isArtApproval ? 'REVIEW ARTIFACT' : 'NEEDS ANSWER'), t, liveMode || isArtApproval))
      .when(locked && !liveMode, (e) => e.child(
        h_flex().h(18).px(5).gap(3).rounded(4).items_center().flex_shrink(0).bg(alpha(t.accent, 0.18))
          .child(uiIcon('lock', 10, t.accent))
          .child(div().text_size(9.5).font_medium().text_color(t.accent).child('검토 잠금'))
      ))
      .when(isQuestions && questions.length > 1 && !liveMode, (e) => e.child(badge(`Q ${step + 1}/${questions.length}`, t, false)))
      .child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(t.foreground).child(pendingPrompt.title))
      .when(!target.isDori && Boolean(draft), (e) => e.child(cardBtn('ans-live-toggle', liveMode ? '카드 모드' : '실시간 키', t, liveMode, submitting, (_e, cx) => {
        draft.liveKeyMode = !liveMode; view.answerFocus?.focus?.(); cx.notify();
      }, liveMode ? 'message' : 'terminal')))
      .when(locked && !liveMode, (e) => e.child(cardBtn('ans-unlock', '잠금 해제', t, false, submitting, (_e, cx) => {
        draft.locked = false; draft.dismissedSig = null; cx.notify();
      }, 'lock')))
      .when(!target.isDori, (e) => e.child(cardBtn('ans-open-term', '터미널 보기', t, false, false, (_e, cx) => view.setViewMode('terminal', cx), 'terminal'))));

  if (liveMode) {
    return root
      .when(screenTail.length > 0, (e) => e.child(
        v_flex().px(9).py(6).gap(2).rounded(6).bg(t.raised).border(1).border_color(t.border)
          .children(screenTail.map((line) => div().text_size(10.5).text_color(t.foreground).truncate().child(line)))
      ))
      .child(renderKeyStrip(target, view, t, sem))
      .child(div().text_size(10).text_color(t.dim).child('포커스 시 방향키 · Space · Tab · Enter · Esc 즉시 전달'));
  }

  if (isArtApproval) {
    const art = pendingPrompt.artifact || {};
    return root
      .when(Boolean(pendingPrompt.contextLines?.length), (e) => e.child(
        v_flex().px(9).py(6).gap(2).rounded(6).bg(t.raised).border(1).border_color(t.border)
          .children(pendingPrompt.contextLines.slice(0, 3).map((line) => div().text_size(10.5).text_color(t.muted).truncate().child(line)))
      ))
      .child(h_flex().gap(6).items_center().flex_wrap()
        .when(Boolean(art.path), (e) => e.child(cardBtn('art-review-sb', '사이드바 검토', t, false, submitting, (_e, cx) => {
          if (draft) draft.locked = true;
          view.openArtifactViewer({ path: art.path, name: art.name, machine: ctx.targetMachine });
          cx.notify();
        }, 'panel-right')))
        .child(cardBtn('art-approve', submitting ? '전송 중…' : '승인 (Enter)', t, true, submitting, (_e, cx) => {
          dispatchPlan(target, buildArtifactApprovalPlan(pendingPrompt, 'approve'), draft, view, cx, deps);
        }, 'check'))
        .child(cardBtn('art-changes', '피드백', t, false, submitting, (_e, cx) => {
          if (draft) draft.locked = true;
          const prefix = `[Feedback] ${art.name || 'artifact'}\n`;
          if (view.draft?.trim()) { view.send(cx); return; }
          view.ta?.set_value(prefix); view.draft = prefix; view.focusComposer(cx, true); cx.notify();
        }, 'pencil'))
        .child(cardBtn('art-reject', '거절', t, 'ghost', submitting, (_e, cx) => {
          dispatchPlan(target, buildArtifactApprovalPlan(pendingPrompt, 'reject'), draft, view, cx, deps);
        }, 'x'))
        .child(cardBtn('art-hold', '보류 (Esc)', t, 'ghost', submitting, (_e, cx) => {
          if (draft) { draft.locked = false; draft.dismissedSig = draft.sig; } cx.notify();
        })));
  }

  const renderOptList = (opts, multi, qIdx) =>
    v_flex().gap(4).children(opts.map((opt, idx) => {
      const picked = selList.includes(opt.index), focusedOpt = idx === cursor, writeIn = isWriteInOption(opt);
      const marker = multi
        ? uiIcon(picked ? 'circle-check' : 'circle', 12, picked ? t.accent : t.muted)
        : (picked
            ? h_flex().h(18).px(5).rounded(4).items_center().justify_center().bg(alpha(t.accent, 0.18)).child(uiIcon('check', 10, t.accent))
            : badge(String(opt.index), t, opt.recommended));
      return v_flex().id(`ans-opt-${qIdx}-${idx}`).px(10).py(6).gap(5).rounded(6).cursor_pointer()
        .bg(picked ? t.selected : (focusedOpt ? alpha(t.accent, 0.12) : t.surface))
        .border(1).border_color(focusedOpt ? t.accent : (picked ? alpha(t.accent, 0.65) : (opt.recommended ? alpha(t.accent, 0.4) : t.border)))
        .hover((st) => st.bg(t.selected).border_color(t.accent))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          if (draft) { draft.cursors[qIdx] = idx; toggleDraftOption(draft, qIdx, opt.index, multi); }
          if (writeIn && view.answerInput) {
            view.answerInputStepKey = stepKey; view.answerInput.set_value(draft?.customTexts?.[qIdx] || ''); view.answerInput.focus?.();
          } else view.answerFocus?.focus?.();
          cx.notify();
        })
        .child(h_flex().gap(7).items_center().min_w(0)
          .child(focusedOpt ? uiIcon('chevron-right', 11, t.accent) : div().w(11).flex_shrink(0))
          .child(marker)
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_medium().text_color(t.foreground).child(opt.label))
          .when(opt.recommended, (el) => el.child(badge('추천', t, true))))
        .when(writeIn && picked && Boolean(view.answerInput), (el) => el.child(
          h_flex().pl(18).pt(2).items_center().gap(6)
            .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => { cx.stop_propagation(); view.answerInput?.focus?.(); })
            .on_key_down((e, cx) => {
              if (String(e.key || '').toLowerCase() === 'escape') { view.answerFocus?.focus?.(); cx.stop_propagation(); return; }
              cx.stop_propagation();
            })
            .child(div().flex_1().min_w(0).h(28).px(8).flex().items_center().rounded(6)
              .bg(t.background).border(1).border_color(t.accent)
              .child(Input.new(view.answerInput).w_full().min_w(0).text_size(11.5).text_color(t.foreground).bg('#00000000')))
        ));
    }));

  if (isQuestions && curQ) {
    return root
      .when(questions.length > 1, (e) => e.child(
        h_flex().gap(4).flex_wrap().children(questions.map((_q, i) => {
          const done = Boolean(draft?.selections?.[i]?.length), active = i === step;
          return h_flex().id(`ans-step-${i}`).h(24).px(7).gap(4).rounded(6).cursor_pointer().items_center()
            .bg(active ? t.selected : t.raised).border(1).border_color(active ? t.accent : (done ? alpha(t.accent, 0.5) : t.border))
            .text_size(10.5).font_medium().text_color(active ? t.foreground : (done ? t.accent : t.muted))
            .on_click((_e, cx) => { view.answerFocus?.focus?.(); if (draft) setDraftStep(draft, i); cx.notify(); })
            .child(`Q${i + 1}`)
            .when(done, (el) => el.child(uiIcon('check', 10, active ? t.foreground : t.accent)));
        }))
      ))
      .child(h_flex().min_w(0).gap(6).items_center()
        .child(div().flex_1().min_w(0).text_size(11.5).font_semibold().text_color(t.foreground).child(curQ.question))
        .when(curQ.multi, (e) => e.child(badge('Space 복수 선택', t, false))))
      .child(renderOptList(stepOpts, Boolean(curQ.multi), step))
      .child(h_flex().gap(6).items_center().flex_wrap()
        .when(questions.length > 1, (e) => e
          .child(cardBtn('ans-prev', '이전', t, false, step <= 0 || submitting, (_e, cx) => { if (draft) setDraftStep(draft, step - 1); view.answerFocus?.focus?.(); cx.notify(); }))
          .child(cardBtn('ans-next', '다음', t, false, step >= questions.length - 1 || submitting, (_e, cx) => { if (draft) setDraftStep(draft, step + 1); view.answerFocus?.focus?.(); cx.notify(); })))
        .child(cardBtn('ans-submit', submitting ? '전송 중…' : `답변 제출 (${prog.answered}/${prog.total})`, t, prog.ready, submitting, (_e, cx) => {
          if (!draft) return;
          if (!prog.ready) { setDraftStep(draft, prog.firstUnanswered); view.answerFocus?.focus?.(); cx.notify(); return; }
          const plan = buildSubmissionPlan(draft);
          if (plan) dispatchPlan(target, plan, draft, view, cx, deps);
        }, 'check'))
        .child(div().text_size(9.5).text_color(t.dim).child('↑↓ 이동 · Space 선택 · Enter 제출 · Esc')));
  }

  return root
    .when(Boolean(pendingPrompt.contextLines?.length), (e) => e.child(
      v_flex().px(9).py(6).gap(2).rounded(6).bg(t.raised).border(1).border_color(t.border)
        .children(pendingPrompt.contextLines.slice(-4).map((line) => div().text_size(10.5).text_color(t.muted).truncate().child(line)))
    ))
    .when(isChoice && Boolean(stepOpts.length), (e) => e.child(renderOptList(stepOpts, false, 0)))
    .child(h_flex().gap(5).items_center().flex_wrap()
      .when(isChoice, (e) => e.child(cardBtn('ans-send-choice', submitting ? '전송 중…' : '선택 전송 (Enter)', t, prog.ready, !prog.ready || submitting, (_e, cx) => {
        const plan = draft ? buildSubmissionPlan(draft) : null;
        if (plan) dispatchPlan(target, plan, draft, view, cx, deps);
      }, 'check')))
      .child(renderKeyStrip(target, view, t, sem)));
};
