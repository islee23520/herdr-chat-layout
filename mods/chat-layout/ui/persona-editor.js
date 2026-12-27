import * as fs from 'fs/promises';
import { div, image } from 'gpui-kit';
import { Input, h_flex, v_flex } from 'gpui-base';
import { appHome, checking, closeOverlay, exec, notify, props, setShared, shared } from 'herdr';
import { alpha, bareAddr, contrastFg, semanticTokens } from '../lib/format.js';
import { probeMeshIdentity, pushPersonasToFleet, toCanonicalAddress } from '../lib/persona-sync.js';
import {
  PERSONAS_KEY, PERSONA_COLOR_COUNT, buildPersonaEditorSavePatch, makeMonogram,
  normalizePersonaStore, rerollPersona, resetPersona, resolveSessionPersona, savePersonas, slugifyHandle, upsertPersonaOverride,
} from '../lib/personas.js';
import { SESSION_DUTIES_KEY } from '../lib/session-duty.js';
import { TEAMMATE_CAST, resolveTeammateStudioBg } from '../lib/teammate-avatars.js';
import { personaAccentColor, personaAvatar, personaRolePill } from './persona-avatar.js';
import { badge, modalHeader, uiIcon } from './primitives.js';

const buildSessionStub = (meta) => ({
  address: meta?.address || '', name: meta?.rawName || '',
  program: meta?.program || (meta?.runtime || meta?.roleHint ? { name: meta.runtime || meta.roleHint } : null),
});

const mkInput = (InputState, placeholder, value, view, onChange) => {
  const inp = InputState.new({ placeholder });
  inp.set_value?.(value);
  inp.on('change', (_e, cx) => { if (!view.peSyncing) onChange(inp.value(), cx); });
  return inp;
};

export const initPersonaEditor = (view, _cx, p, { InputState, shared: sharedFn }) => {
  const meta = p && typeof p === 'object' ? p : {};
  const store = normalizePersonaStore((sharedFn || shared)?.(PERSONAS_KEY));
  const cur = resolveSessionPersona(buildSessionStub(meta), store, null, null, (sharedFn || shared)?.(SESSION_DUTIES_KEY));
  const existingOv = store.byAddress[cur.address] || null;
  const autoRole = cur.role || meta.roleHint || 'Session';
  Object.assign(view, {
    peAddr: cur.address, peMeta: meta, peColorIdx: cur.colorIdx, peColorTouched: Boolean(cur.isCustomColor),
    peAvatarIcon: cur.avatarIcon || 'monogram', peTeammateId: cur.teammateId || '',
    peIncludeContext: Boolean(cur.includeContext), peSeedOffset: cur.seedOffset || 0,
    peName: cur.displayName, peHandle: cur.handle, peRole: existingOv?.role || '', peAutoRole: autoRole, peBio: cur.bio || '',
    peRoleTouched: false,
    peHandleTouched: Boolean(cur.isCustom && cur.handle && cur.handle !== slugifyHandle(cur.displayName, 'agent')), peSyncing: false,
  });
  view.peNameInput = mkInput(InputState, '예: herdr-chat-layout', view.peName, view, (val, cx) => {
    view.peName = val;
    if (!view.peHandleTouched) {
      const nextH = slugifyHandle(val, 'agent');
      view.peHandle = nextH;
      view.peSyncing = true;
      try { view.peHandleInput?.set_value?.(nextH); } finally { view.peSyncing = false; }
    }
    cx.notify();
  });
  view.peHandleInput = mkInput(InputState, '예: herdr-chat-layout', view.peHandle, view, (val, cx) => { view.peHandleTouched = true; view.peHandle = val; cx.notify(); });
  view.peRoleInput = mkInput(InputState, `자동: ${autoRole}`, view.peRole, view, (val, cx) => { view.peRoleTouched = true; view.peRole = val; cx.notify(); });
  view.peBioInput = mkInput(InputState, '담당 업무 또는 인격 설명 (선택)', view.peBio, view, (val, cx) => { view.peBio = val; cx.notify(); });
};

export const releasePersonaEditor = (view) => {
  [view?.peNameInput, view?.peHandleInput, view?.peRoleInput, view?.peBioInput].forEach((x) => x?.release?.());
};

const fieldLabel = (text, t) =>
  div().text_size(10.5).font_semibold().text_color(t.muted).child(text);

const inputBox = (inp, t) =>
  inp ? Input.new(inp).w_full().h(30).px(8).rounded(6).bg(t.surface).border(1).border_color(t.input).text_size(11.5).text_color(t.foreground) : null;

const actionBtn = (id, label, primary, t, onClick, iconName = null) =>
  h_flex().id(id).h(28).px(11).gap(5).items_center().justify_center().rounded(6).cursor_pointer().flex_shrink(0)
    .bg(primary ? alpha(t.accent, 0.22) : t.raised)
    .border(1).border_color(primary ? t.accent : t.border)
    .text_size(11).font_semibold().text_color(primary ? t.accent : t.foreground)
    .hover((st) => st.bg(primary ? alpha(t.accent, 0.32) : t.hover).border_color(t.accent))
    .on_click(onClick)
    .when(Boolean(iconName), (e) => e.child(uiIcon(iconName, 11.5, primary ? t.accent : t.muted)))
    .child(label);

export const renderPersonaEditorOverlay = ({ view, t }) => {
  const sem = semanticTokens(t);
  const overlayId = props()?.overlay;
  const meta = view.peMeta || {};
  const shortAddr = bareAddr(view.peAddr) || view.peAddr || 'local';
  const locLabel = meta.spaceName || meta.machine || 'local';
  const previewName = String(view.peName || '').trim() || 'Agent';
  const previewHandle = slugifyHandle(view.peHandle || previewName, 'agent');
  const previewRole = String(view.peRole || '').trim() || view.peAutoRole || meta.roleHint || 'Session';
  const previewBio = String(view.peBio || '').trim();
  const previewSessionTitle = String(meta.sessionTitle || '').trim();
  const previewPersona = {
    address: view.peAddr,
    shortAddr,
    displayName: previewName,
    handle: previewHandle,
    role: previewRole,
    provider: meta.provider || '',
    program: meta.program || null,
    bio: previewBio,
    colorIdx: Number.isInteger(view.peColorIdx) ? view.peColorIdx : 0,
    isCustomColor: Boolean(view.peColorTouched),
    teammateId: view.peTeammateId || '',
    avatarIcon: view.peAvatarIcon || 'monogram',
    monogram: makeMonogram(previewName),
    includeContext: Boolean(view.peIncludeContext),
    seedOffset: view.peSeedOffset || 0,
  };
  const accentCol = personaAccentColor(previewPersona.colorIdx, t);

  const closeModal = () => { if (overlayId) closeOverlay(overlayId); };

  const handleReroll = (_e, cx) => {
    const addrKey = view.peAddr || 'preview';
    const curStore = normalizePersonaStore({
      version: 1,
      byAddress: { [addrKey]: { seedOffset: view.peSeedOffset || 0, colorIdx: previewPersona.colorIdx } },
    });
    const sess = buildSessionStub({ ...meta, address: addrKey });
    const nextStore = rerollPersona(curStore, sess);
    const nextOv = nextStore.byAddress[addrKey] || {};
    const nextP = resolveSessionPersona(sess, nextStore);
    view.peSeedOffset = nextOv.seedOffset || 0;
    view.peColorIdx = nextP.colorIdx;
    view.peName = nextP.displayName;
    view.peHandle = nextP.handle;
    view.peHandleTouched = false;
    view.peSyncing = true;
    try {
      view.peNameInput?.set_value?.(nextP.displayName);
      view.peHandleInput?.set_value?.(nextP.handle);
    } finally { view.peSyncing = false; }
    cx.notify();
  };

  const handleSave = (_e, cx) => {
    if (!view.peAddr) { closeModal(); return; }
    const curStore = normalizePersonaStore(shared(PERSONAS_KEY));
    const patch = buildPersonaEditorSavePatch({
      existingOverride: curStore.byAddress[view.peAddr] || null,
      name: previewName,
      handle: previewHandle,
      role: view.peRole,
      bio: previewBio,
      colorIdx: previewPersona.colorIdx,
      colorTouched: Boolean(view.peColorTouched),
      avatarIcon: previewPersona.avatarIcon,
      teammateId: previewPersona.teammateId,
      includeContext: previewPersona.includeContext,
      seedOffset: view.peSeedOffset || 0,
      roleTouched: Boolean(view.peRoleTouched),
    });
    const nextStore = upsertPersonaOverride(curStore, view.peAddr, patch);
    cx.spawn(async () => {
      try {
        await savePersonas(nextStore, { appHome, fs, setShared });
        pushPersonasToFleet(nextStore, { exec, appHome, fs, setShared, checking }).catch(() => {});
        notify({ title: '인격 프로필 저장 · 머신 동기화', body: `${previewName} (@${previewHandle})`, level: 'info' });
        closeModal();
      } catch (err) {
        notify({ title: '저장 실패', body: String(err?.message || err), level: 'error' });
      }
    });
  };

  const handleReset = (_e, cx) => {
    if (!view.peAddr) { closeModal(); return; }
    const curStore = normalizePersonaStore(shared(PERSONAS_KEY));
    cx.spawn(async () => {
      try {
        const id = await probeMeshIdentity({ exec, appHomePath: appHome() }).catch(() => null);
        const ck = toCanonicalAddress(view.peAddr, id);
        const nextStore = resetPersona(curStore, view.peAddr, ck);
        await savePersonas(nextStore, { appHome, fs, setShared });
        pushPersonasToFleet(nextStore, { exec, appHome, fs, setShared, checking }).catch(() => {});
        notify({ title: '인격 초기화 · 머신 동기화', body: '기본 인격으로 복원했습니다.', level: 'info' });
        closeModal();
      } catch (err) {
        notify({ title: '초기화 실패', body: String(err?.message || err), level: 'error' });
      }
    });
  };

  return v_flex().id('pe-root').size_full().bg(t.popover).text_color(t.foreground)
    .border(1).border_color(t.border).overflow_hidden()
    .on_key_down((e, cx) => {
      if (String(e.key || '').toLowerCase() === 'escape') { closeModal(); cx.stop_propagation(); }
    })
    .child(modalHeader(t, {
      id: 'pe-hdr', iconName: 'sparkles', title: '인격 프로필 편집',
      subtitle: `${shortAddr} · ${locLabel}`, closeId: 'pe-close', onClose: closeModal,
    }))
    .child(v_flex().id('pe-scroll').flex_1().min_h(0).overflow_y_scrollbar().px(12).py(10).gap(8)
      .child(h_flex().id('pe-preview').p(8).gap(10).items_center().rounded(8)
        .bg(alpha(accentCol, 0.08)).border(1).border_color(alpha(accentCol, 0.45))
        .child(personaAvatar(previewPersona, meta.status || 'done', t, { size: 38, showPresence: true, bgCutout: t.popover }))
        .child(v_flex().flex_1().min_w(0).gap(2)
          .child(h_flex().gap(6).items_center().flex_wrap()
            .child(div().text_size(13).font_semibold().text_color(accentCol).child(previewName))
            .when(Boolean(previewRole), (e) => e.child(personaRolePill(previewRole, accentCol, t)))
            .child(badge(`@${previewHandle}`, t, false)))
          .when(Boolean(previewBio || previewSessionTitle), (e) => e.child(div().text_size(11).text_color(t.muted).truncate().child(previewBio || previewSessionTitle)))
          .child(div().text_size(10).text_color(sem.subtleText).truncate().child(`${meta.runtime || meta.rawName || shortAddr} · ${shortAddr}`))))
      .child(v_flex().gap(3).child(fieldLabel('표시 이름', t))
        .child(h_flex().gap(6).items_center()
          .child(div().flex_1().min_w(0).child(inputBox(view.peNameInput, t)))
          .child(actionBtn('pe-reroll', '새 이름', false, t, handleReroll, 'rotate'))))
      .child(h_flex().gap(8)
        .child(v_flex().flex_1().min_w(0).gap(3).child(fieldLabel('@핸들 (멘션 ID)', t)).child(inputBox(view.peHandleInput, t)))
        .child(v_flex().flex_1().min_w(0).gap(3).child(fieldLabel('직함 / 담당 업무', t)).child(inputBox(view.peRoleInput, t))))
      .child(v_flex().gap(4).child(fieldLabel('캐릭터 초상화', t))
        .child(h_flex().flex_wrap().gap(5)
          .child(h_flex().id('pe-tm-auto').h(28).px(8).gap(4).items_center().rounded(7).cursor_pointer()
            .bg(!previewPersona.teammateId ? alpha(t.accent, 0.2) : t.surface)
            .border(1).border_color(!previewPersona.teammateId ? t.accent : t.border)
            .on_click((_e, cx) => { view.peTeammateId = ''; view.peAvatarIcon = 'monogram'; cx.notify(); })
            .child(div().text_size(10.5).font_semibold().text_color(!previewPersona.teammateId ? t.foreground : t.muted).child('자동')))
          .children(TEAMMATE_CAST.map((tm) => {
            const on = previewPersona.teammateId === tm.id;
            const thumbBg = resolveTeammateStudioBg(tm, previewPersona.colorIdx, Boolean(view.peColorTouched));
            return h_flex().id(`pe-tm-${tm.id}`).h(28).pl(4).pr(8).gap(5).items_center().rounded(7).cursor_pointer()
              .bg(on ? alpha(t.accent, 0.2) : t.surface).border(1).border_color(on ? t.accent : t.border)
              .hover((st) => st.bg(on ? alpha(t.accent, 0.26) : t.hover))
              .on_click((_e, cx) => { view.peTeammateId = tm.id; view.peAvatarIcon = 'monogram'; cx.notify(); })
              .child(div().size(20).rounded(99).overflow_hidden().bg(thumbBg).child(image(tm.avatarPath).size(20).rounded(99)))
              .child(div().text_size(10.5).font_medium().text_color(on ? t.foreground : t.muted).child(tm.koName));
          }))))
      .child(v_flex().gap(4).child(fieldLabel('배경 · 액센트 컬러', t))
        .child(h_flex().gap(7).items_center()
          .children(Array.from({ length: PERSONA_COLOR_COUNT }, (_, i) => {
            const c = personaAccentColor(i, t);
            const on = previewPersona.colorIdx === i && Boolean(view.peColorTouched);
            return h_flex().id(`pe-col-${i}`).size(24).rounded(6).cursor_pointer().items_center().justify_center()
              .bg(c).border(on ? 2 : 1).border_color(on ? t.foreground : alpha(t.border, 0.5))
              .on_click((_e, cx) => { view.peColorIdx = i; view.peColorTouched = true; cx.notify(); })
              .when(on, (e) => e.child(uiIcon('check', 12, contrastFg(c))));
          }))
          .when(Boolean(view.peColorTouched), (e) => e.child(
            h_flex().id('pe-col-auto').h(24).px(7).items_center().rounded(6).cursor_pointer()
              .bg(t.surface).border(1).border_color(t.border)
              .on_click((_e, cx) => { view.peColorTouched = false; cx.notify(); })
              .child(div().text_size(10).text_color(t.muted).child('기본 배경'))
          ))))
      .child(v_flex().gap(3).child(fieldLabel('인격 메모 / 역할 설명', t)).child(inputBox(view.peBioInput, t)))
      .child(h_flex().id('pe-ctx-toggle').p(8).gap(8).items_center().rounded(7).cursor_pointer()
        .bg(previewPersona.includeContext ? alpha(t.accent, 0.12) : t.surface)
        .border(1).border_color(previewPersona.includeContext ? t.accent : t.border)
        .on_click((_e, cx) => { view.peIncludeContext = !view.peIncludeContext; cx.notify(); })
        .child(h_flex().size(18).rounded(4).items_center().justify_center().flex_shrink(0)
          .bg(previewPersona.includeContext ? t.accent : t.raised).border(1).border_color(previewPersona.includeContext ? t.accent : t.border)
          .when(previewPersona.includeContext, (e) => e.child(uiIcon('check', 11, contrastFg(t.accent)))))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(div().text_size(11).font_semibold().text_color(t.foreground).child('전송 시 인격 컨텍스트 첨부'))
          .child(div().text_size(10).text_color(t.dim).truncate().child(`[To: ${previewName} (${previewRole})] 프리픽스 첨부`)))))
    .child(h_flex().h(44).flex_shrink(0).px(14).gap(8).items_center().bg(t.chrome).border_t(1).border_color(t.border)
      .child(actionBtn('pe-reset', '초기화', false, t, handleReset))
      .child(div().flex_1())
      .child(actionBtn('pe-cancel', '취소', false, t, closeModal))
      .child(actionBtn('pe-save', '저장', true, t, handleSave, 'check')));
};
