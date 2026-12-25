import { formatArtifactReviewMessage, isRealReviewSession } from './artifact-review.js';
import { stripAnsi } from './format.js';
import { detectPendingPrompt } from './prompt-detect.js';

export const WRITE_IN_RE = /^(?:write[- ]?in|other|custom|type\b|직접\s*입력|기타)/i;

export const isWriteInOption = (opt) =>
  Boolean(opt && (opt.isWriteIn || WRITE_IN_RE.test(String(opt.label || '').trim())));

export const withWriteInOption = (options = [], allowAppend = true) => {
  const list = (Array.isArray(options) ? options : []).map((o, idx) => {
    const label = typeof o === 'string' ? o : String(o?.label || '');
    const index = typeof o === 'object' && Number.isInteger(o?.index) ? o.index : idx + 1;
    const obj = typeof o === 'object' && o ? { ...o, index, label } : { index, label, recommended: false };
    obj.isWriteIn = isWriteInOption(obj);
    return obj;
  });
  if (allowAppend && list.length > 0 && !list.some((o) => o.isWriteIn)) {
    list.push({ index: list.length + 1, label: '직접 입력 (Write-in)…', recommended: false, isWriteIn: true });
  }
  return list;
};

export const LIVE_KEYS = [
  ['↑', ['up']],
  ['↓', ['down']],
  ['←', ['left']],
  ['→', ['right']],
  ['Space', ['space']],
  ['Tab', ['tab']],
  ['Shift+Tab', ['shift-tab']],
  ['Enter', ['enter']],
  ['Esc', ['esc']],
  ['y', ['y', 'enter']],
  ['n', ['n', 'enter']],
  ['Ctrl+C', ['ctrl+c']],
];

export const mapKeyEventToHcKey = (e) => {
  const k = String(e?.key || '').toLowerCase();
  const ch = String(e?.key_char || '');
  const m = e?.modifiers || {};
  if (m.control && k === 'c') return 'ctrl+c';
  if (k === 'tab') return m.shift ? 'shift+tab' : 'tab';
  if (k === 'escape' || k === 'esc') return 'esc';
  if (k === 'enter' || k === 'return') return 'enter';
  if (k === 'space' || ch === ' ') return 'space';
  if (k === 'up' || k === 'down' || k === 'left' || k === 'right') return k;
  if (k === 'backspace' || k === 'delete' || k === 'home' || k === 'end') return k;
  if (/^[0-9a-z]$/i.test(ch)) return ch.toLowerCase();
  if (/^[0-9a-z]$/i.test(k)) return k;
  return null;
};

export const BLOCKED_SEND_ERR_RE = /blocked|dialog|prompt|draft|waiting|unfinished|busy/i;

export const sendWithForceRetry = async (hcFn, address, payload, { force = false, status = '', sleepFn = null, timeoutMs = 1500 } = {}) => {
  const useForceFirst = Boolean(force || status === 'blocked');
  const firstArgs = useForceFirst ? ['send', '--force', address, payload] : ['send', address, payload];
  const first = !useForceFirst && typeof sleepFn === 'function' && timeoutMs > 0
    ? await Promise.race([hcFn(firstArgs), sleepFn(timeoutMs).then(() => ({ __timeout: true }))])
    : await hcFn(firstArgs);
  if (first?.__timeout) return hcFn(['send', '--force', address, payload]);
  if (first.code === 0 || useForceFirst) return first;
  const errText = (first.stderr || first.stdout || '').trim();
  if (!errText || BLOCKED_SEND_ERR_RE.test(errText)) {
    return hcFn(['send', '--force', address, payload]);
  }
  return first;
};

export const stepDelayMs = (target) => (target?.address?.includes('/') ? 320 : 180);
export const writeInDelayMs = (target) => (target?.address?.includes('/') ? 360 : 220);

const ACTIVE_WORK_RE = /esc to (?:cancel|interrupt)|Thought for \d|Ran \d+ /i;
const SUBMIT_CONFIRM_RE = /(?:submit\s+(?:answers?|all|responses?)|confirm\s+(?:and\s+)?submit|press\s+enter\s+to\s+submit|review\s+your\s+answers|답변\s*제출|제출하시겠습니까)/i;

export const needsSubmitConfirm = (rawScreen) => {
  const lines = stripAnsi(rawScreen).split(/\r?\n/)
    .map((l) => l.trim()).filter(Boolean).slice(-12);
  if (!lines.length) return false;
  const tail = lines.join('\n');
  if (ACTIVE_WORK_RE.test(tail)) return false;
  return SUBMIT_CONFIRM_RE.test(tail);
};

export const buildArtifactApprovalPlan = (prompt, decision = 'approve') => {
  const name = String(prompt?.artifact?.name || prompt?.name || 'artifact').trim() || 'artifact';
  if (decision === 'approve' && prompt?.hasScreenMenu) {
    return { mode: 'keys-seq', steps: [['enter']] };
  }
  if (decision === 'reject') {
    return { mode: 'text', text: `[Rejected] ${name}` };
  }
  return { mode: 'text', text: `[Approved] ${name}` };
};

export const submitArtifactReview = (
  sessionAddr, artName, decision, view, cx,
  { hc, notify, setShared, insertKey, comment = '', artPath = '', checkScreenMenu = false, onDone = null } = {},
) => {
  const name = String(artName || 'artifact').trim() || 'artifact';
  if (!isRealReviewSession(sessionAddr)) {
    notify?.({ title: '아티팩트 세션 확인 불가', body: '대상 에이전트 세션을 찾을 수 없습니다.', level: 'warning' });
    return false;
  }
  if (decision === 'feedback' && !String(comment || '').trim()) {
    setShared?.(insertKey, { seq: Date.now() + Math.random(), addr: sessionAddr, text: `[Feedback] ${name}\n` });
    cx?.notify?.();
    return true;
  }
  const text = formatArtifactReviewMessage(name, decision, { comment, artPath });
  if (view) view.forceRefreshUntil = Date.now() + 8000;
  cx.spawn(async (ncx) => {
    let res = null;
    if (checkScreenMenu) {
      const scr = await hc(['read', '--lines', '20', sessionAddr]).catch(() => null);
      const menu = scr?.code === 0 ? detectPendingPrompt({ status: 'blocked', rawScreen: scr.stdout || '' }) : null;
      const isMenu = menu && (menu.kind === 'choice' || menu.kind === 'confirm' || menu.kind === 'questions');
      if (isMenu && decision === 'approve') {
        const keys = menu.kind === 'confirm' ? ['y', 'enter'] : ['enter'];
        res = await hc(['keys', sessionAddr, ...keys]).catch((err) => ({ code: 1, stderr: String(err?.message || err) }));
      } else if (isMenu && decision === 'reject') {
        const keys = menu.kind === 'confirm' ? ['n', 'enter'] : ['esc'];
        res = await hc(['keys', sessionAddr, ...keys]).catch((err) => ({ code: 1, stderr: String(err?.message || err) }));
        if (res?.code === 0 && String(comment || '').trim()) {
          await ncx?.sleep?.(220);
          res = await sendWithForceRetry(hc, sessionAddr, text, { force: true }).catch((err) => ({ code: 1, stderr: String(err?.message || err) }));
        }
      } else if (isMenu && (decision === 'review' || decision === 'feedback')) {
        await hc(['keys', sessionAddr, 'esc']).catch(() => null);
        await ncx?.sleep?.(220);
      }
    }
    if (!res) {
      res = await sendWithForceRetry(hc, sessionAddr, text, { force: true }).catch((err) => ({ code: 1, stderr: String(err?.message || err) }));
    }
    const ok = res?.code === 0;
    if (!ok) {
      notify?.({ title: '아티팩트 리뷰 전송 실패', body: (res?.stderr || res?.stdout || '').trim(), level: 'error' });
      onDone?.(false);
      return;
    }
    view?.answerDrafts?.delete?.(sessionAddr);
    const title = decision === 'reject' ? '아티팩트 거절 전송됨' : (decision === 'review' || decision === 'feedback' ? '아티팩트 리뷰 전송됨' : '아티팩트 승인 전송됨');
    notify?.({ title, body: text.slice(0, 120), level: 'info' });
    onDone?.(true);
    ncx?.timer?.after?.(350, (rcx) => {
      view?.refreshTranscript?.(rcx, sessionAddr, true);
      view?.refreshRoom?.(rcx, true);
    });
    ncx?.notify?.();
  });
  return true;
};

export const dispatchPlan = (target, plan, draft, view, cx, { hc, notify, stepDelay, writeInDelay, verifyDelay }) => {
  if (!target?.address || !plan || draft?.submitting) return;
  if (draft) draft.submitting = true;
  const sDelay = stepDelay ?? stepDelayMs(target);
  const wDelay = writeInDelay ?? writeInDelayMs(target);
  const vDelay = verifyDelay ?? (target.address.includes('/') ? 650 : 420);
  view.forceRefreshUntil = Date.now() + 8000;
  cx.notify();
  cx.spawn(async (cx) => {
    try {
      if (plan.mode === 'keys-seq') {
        for (let i = 0; i < plan.steps.length; i += 1) {
          const res = await hc(['keys', target.address, ...plan.steps[i]]);
          if (res.code !== 0) {
            notify({ title: '키 전송 실패', body: (res.stderr || res.stdout || '').trim(), level: 'error' });
            if (draft) draft.submitting = false;
            cx.notify();
            return;
          }
          if (i < plan.steps.length - 1) await cx.sleep(sDelay);
        }
      } else if (plan.mode === 'steps') {
        for (let i = 0; i < plan.steps.length; i += 1) {
          const st = plan.steps[i];
          if (st.type === 'keys') {
            const res = await hc(['keys', target.address, ...st.keys]);
            if (res.code !== 0) {
              notify({ title: '키 전송 실패', body: (res.stderr || res.stdout || '').trim(), level: 'error' });
              if (draft) draft.submitting = false;
              cx.notify();
              return;
            }
          } else if (st.type === 'write-in') {
            const kRes = await hc(['keys', target.address, ...st.navKeys]);
            if (kRes.code !== 0) {
              notify({ title: '키 전송 실패', body: (kRes.stderr || kRes.stdout || '').trim(), level: 'error' });
              if (draft) draft.submitting = false;
              cx.notify();
              return;
            }
            await cx.sleep(wDelay);
            const tRes = await hc(['send', '--force', target.address, st.text]);
            if (tRes.code !== 0) {
              notify({ title: '응답 전송 실패', body: (tRes.stderr || tRes.stdout || '').trim(), level: 'error' });
              if (draft) draft.submitting = false;
              cx.notify();
              return;
            }
          }
          if (i < plan.steps.length - 1) await cx.sleep(sDelay);
        }
      } else if (plan.mode === 'text') {
        const res = await hc(['send', '--force', target.address, plan.text]);
        if (res.code !== 0) {
          notify({ title: '응답 전송 실패', body: (res.stderr || res.stdout || '').trim(), level: 'error' });
          if (draft) draft.submitting = false;
          cx.notify();
          return;
        }
      }
      if (plan.mode === 'keys-seq' || plan.mode === 'steps') {
        await cx.sleep(vDelay);
        const chk = await hc(['read', '--lines', '28', target.address]).catch(() => null);
        if (chk?.code === 0 && needsSubmitConfirm(chk.stdout)) {
          await hc(['keys', target.address, 'enter']).catch(() => null);
          await cx.sleep(260);
        }
      }
      view.answerDrafts?.delete?.(target.address);
      cx.notify();
      const refresh = (rcx) => {
        view.refreshTranscript(rcx, target.address, true);
        view.refreshNative(rcx, target, true, true);
      };
      cx.timer.after(280, refresh);
      cx.timer.after(1400, refresh);
    } catch (err) {
      if (draft) draft.submitting = false;
      notify({ title: '응답 전송 실패', body: String(err?.message || err), level: 'error' });
      cx.notify();
    }
  });
};

export const sendLiveKey = (target, keys, view, cx, { hc, notify }) => {
  if (!target?.address || !keys?.length) return;
  view.forceRefreshUntil = Date.now() + 6000;
  cx.spawn(async (cx) => {
    const res = await hc(['keys', target.address, ...keys]).catch((err) => ({ code: 1, stderr: String(err?.message || err) }));
    if (res.code !== 0) {
      notify({ title: '키 전송 실패', body: (res.stderr || res.stdout || '').trim(), level: 'error' });
      return;
    }
    cx.timer.after(120, (cx) => {
      view.refreshTranscript(cx, target.address, true);
      view.refreshNative(cx, target, false, true);
    });
  });
};
