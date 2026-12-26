import * as fs from 'fs/promises';
import { div } from 'gpui-kit';
import { Input, h_flex, v_flex } from 'gpui-base';
import { appHome, checking, readTextFile, setShared, writeTextFile } from 'herdr';
import { alpha, semanticTokens } from '../lib/format.js';
import {
  SHORTCUT_DEFS, defaultShortcutMap, formatKeystroke, isBareModifierKey,
  normalizeKeystroke, parseChordList, readKeysState, saveChatShortcutsCAS,
} from '../lib/shortcuts.js';
import { badge, uiIcon } from './primitives.js';

const keyDeps = () => ({ appHome, checking, fs, readTextFile, setShared, writeTextFile });

const sameList = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

const setMsg = (view, text, kind = 'info', cx = null) => {
  view.keysMsg = { text, kind };
  cx?.notify?.();
};

const applyMapUpdate = (view, nextMap, okText, cx) => {
  view.shortcutMap = nextMap;
  view.recordingAction = null;
  view.editingAction = null;
  cx.notify();
  cx.spawn(async (cx) => {
    const res = await saveChatShortcutsCAS(nextMap, keyDeps());
    if (res.ok) {
      view.shortcutMap = res.map;
      if (res.conflicts?.length) {
        const list = res.conflicts.map((c) => `${formatKeystroke(c.chord)} (${c.first})`).join(', ');
        setMsg(view, `충돌 키 제외됨: ${list}`, 'error', cx);
      } else {
        setMsg(view, okText, 'ok', cx);
      }
    } else {
      setMsg(view, res.error || 'keys.json 저장 실패', 'error', cx);
    }
  });
};

const assignRecordedChord = (view, actionId, chord, cx) => {
  const next = {};
  const reassigned = [];
  for (const def of SHORTCUT_DEFS) {
    const cur = [...(view.shortcutMap?.[def.id] || [])];
    if (def.id === actionId) {
      next[def.id] = chord ? [chord] : [];
    } else if (chord && cur.includes(chord)) {
      next[def.id] = cur.filter((c) => c !== chord);
      reassigned.push(def.label);
    } else {
      next[def.id] = cur;
    }
  }
  const msg = !chord
    ? '단축키가 해제되었습니다.'
    : reassigned.length > 0
      ? `${formatKeystroke(chord)} 적용됨 (${reassigned.join(', ')}에서 이동)`
      : `${formatKeystroke(chord)} 저장됨 · 즉시 적용`;
  applyMapUpdate(view, next, msg, cx);
};

export const initKeySettings = (view, cx, { InputState, checking }) => {
  view.keyFocus = cx.focus_handle();
  view.keyEditInput = InputState.new({ placeholder: '예: ctrl-shift-\\, alt-k' });
  view.shortcutMap = defaultShortcutMap();
  view.recordingAction = null;
  view.editingAction = null;
  view.keysMsg = null;
  view.keysLoaded = false;
  if (checking()) return;
  cx.spawn(async (cx) => {
    const st = await readKeysState(keyDeps()).catch(() => null);
    if (st && !st.broken) {
      view.shortcutMap = st.map;
      view.keysLoaded = true;
    } else if (st?.broken) {
      setMsg(view, 'keys.json 형식을 확인하세요.', 'error', cx);
    }
    cx.notify();
  });
};

export const renderKeysSettings = ({ view, t }) => {
  const sem = semanticTokens(t);
  const map = view.shortcutMap || defaultShortcutMap();
  const defaults = defaultShortcutMap();

  const smallBtn = (id, label, onClick, active = false, iconName = null) =>
    h_flex().id(id).h(24).px(label ? 7 : 6).gap(4).flex_shrink(0).items_center().justify_center().rounded(5).cursor_pointer()
      .bg(active ? alpha(t.accent, 0.2) : t.raised)
      .border(1).border_color(active ? t.accent : t.border)
      .text_size(10).font_medium().text_color(active ? t.accent : t.muted)
      .hover((st) => st.bg(active ? alpha(t.accent, 0.28) : t.hover).text_color(t.foreground))
      .on_click(onClick)
      .when(Boolean(iconName), (e) => e.child(uiIcon(iconName, 11, active ? t.accent : t.muted)))
      .when(Boolean(label), (e) => e.child(label));

  const root = v_flex().id('sw-keys-root').flex_1().min_h(0).w_full()
    .when(Boolean(view.keyFocus), (e) => e.track_focus(view.keyFocus))
    .on_key_down((e, cx) => {
      if (!view.recordingAction) return;
      if (isBareModifierKey(e.key)) { cx.stop_propagation(); return; }
      const rawKey = String(e.key || '').toLowerCase();
      const mods = e.modifiers || {};
      const noMods = !mods.control && !mods.alt && !mods.shift && !mods.platform;
      if (rawKey === 'escape' && noMods) {
        view.recordingAction = null;
        setMsg(view, '녹화가 취소되었습니다.', 'info', cx);
        cx.stop_propagation();
        return;
      }
      if ((rawKey === 'backspace' || rawKey === 'delete') && noMods) {
        assignRecordedChord(view, view.recordingAction, '', cx);
        cx.stop_propagation();
        return;
      }
      const chord = normalizeKeystroke(e.keystroke);
      if (chord) {
        assignRecordedChord(view, view.recordingAction, chord, cx);
        cx.stop_propagation();
      }
    });

  const sendChords = Array.isArray(map['chat-layout.send']) ? map['chat-layout.send'] : [];
  const sendIsEnter = sendChords.includes('enter');
  const sendModeLabel = sendIsEnter ? 'Enter 전송' : (sendChords.length ? `${sendChords.map(formatKeystroke).join('/')} 전송` : '전송 키 미지정');
  return root
    .child(h_flex().px(12).py(8).gap(6).items_center().border_b(1).border_color(alpha(t.border, 0.7))
      .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.muted).child('keys.json · composer-keys.json · 즉시 적용'))
      .child(smallBtn('keys-send-mode', sendModeLabel, (_e, cx) => {
        const next = { ...map, 'chat-layout.send': sendIsEnter ? ['ctrl-enter'] : ['enter'] };
        applyMapUpdate(view, next, sendIsEnter ? '전송: Ctrl+Enter (Enter는 줄바꿈)' : '전송: Enter (Shift+Enter는 줄바꿈)', cx);
      }, !sendIsEnter, 'corner-up-right'))
      .child(smallBtn('keys-reset-all', '기본값 복원', (_e, cx) => {
        applyMapUpdate(view, defaultShortcutMap(), '모든 단축키가 기본값으로 복원되었습니다.', cx);
      }, false, 'rotate')))
    .when(Boolean(view.keysMsg), (e) => e.child(
      h_flex().mx(10).mt(8).px(9).py(5).gap(5).items_center().rounded(6)
        .bg(view.keysMsg.kind === 'error' ? alpha(sem.blocked, 0.16) : alpha(t.accent, 0.12))
        .border(1).border_color(view.keysMsg.kind === 'error' ? sem.blocked : alpha(t.accent, 0.35))
        .child(uiIcon(view.keysMsg.kind === 'error' ? 'alert' : (view.keysMsg.kind === 'ok' ? 'check' : 'info'), 11, view.keysMsg.kind === 'error' ? sem.blocked : (view.keysMsg.kind === 'ok' ? sem.done : t.accent)))
        .child(div().flex_1().min_w(0).text_size(10.5).text_color(view.keysMsg.kind === 'error' ? sem.blocked : t.foreground).child(view.keysMsg.text))
    ))
    .child(v_flex().id('sw-keys-scroll').flex_1().min_h(0).overflow_y_scrollbar().p(10).gap(6)
      .children(SHORTCUT_DEFS.map((def) => {
        const chords = Array.isArray(map[def.id]) ? map[def.id] : [];
        const isRec = view.recordingAction === def.id;
        const isEdit = view.editingAction === def.id;
        const changed = !sameList(chords, defaults[def.id] || []);
        return v_flex().p(8).gap(5).rounded(7)
          .bg(isRec ? alpha(t.accent, 0.12) : t.surface)
          .border(1).border_color(isRec ? t.accent : t.border)
          .child(h_flex().gap(6).items_center()
            .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_semibold().text_color(t.foreground).child(def.label))
            .child(smallBtn(`key-rec-${def.id}`, isRec ? '취소' : '녹화', (_e, cx) => {
              view.editingAction = null;
              view.recordingAction = isRec ? null : def.id;
              if (!isRec) view.keyFocus?.focus?.();
              cx.notify();
            }, isRec, isRec ? 'x' : 'circle'))
            .child(smallBtn(`key-ed-${def.id}`, '', (_e, cx) => {
              view.recordingAction = null;
              view.editingAction = isEdit ? null : def.id;
              if (!isEdit) {
                view.keyEditInput?.set_value?.(chords.join(', '));
                view.keyEditInput?.focus?.();
                cx?.timer?.after?.(20, () => view.keyEditInput?.focus?.());
              }
              cx.notify();
            }, isEdit, 'pencil'))
            .when(changed, (e) => e.child(smallBtn(`key-rs-${def.id}`, '', (_e, cx) => {
              const next = { ...map, [def.id]: [...(defaults[def.id] || [])] };
              applyMapUpdate(view, next, `${def.label}: 기본값 복원됨`, cx);
            }, false, 'rotate'))))
          .child(h_flex().gap(4).flex_wrap().items_center()
            .when(chords.length > 0, (e) => e.children(chords.map((c) => badge(formatKeystroke(c), t, isRec))))
            .when(chords.length === 0, (e) => e.child(div().text_size(10).text_color(sem.subtleText).child('미지정'))))
          .when(isRec, (e) => e.child(
            div().text_size(10).text_color(t.accent).child('원하는 키 조합을 누르세요… (Esc 취소 · Backspace 해제)')
          ))
          .when(isEdit, (e) => e.child(
            h_flex().gap(5).items_center()
              .child(Input.new(view.keyEditInput).flex_1().min_w(0).h(26).px(7).rounded(5).bg(t.background).border(1).border_color(t.accent).text_size(11).text_color(t.foreground))
              .child(smallBtn(`key-sv-${def.id}`, '저장', (_e, cx) => {
                const { chords: parsed, invalid } = parseChordList(view.keyEditInput?.value?.() || '');
                if (invalid.length > 0) {
                  setMsg(view, `잘못된 키 조합: ${invalid.join(', ')}`, 'error', cx);
                  return;
                }
                const next = { ...map, [def.id]: parsed };
                applyMapUpdate(view, next, `${def.label} 저장됨 · 즉시 적용`, cx);
              }, true, 'check'))
              .child(smallBtn(`key-cn-${def.id}`, '취소', (_e, cx) => {
                view.editingAction = null;
                cx.notify();
              }, false, 'x'))
          ));
      })));
};
