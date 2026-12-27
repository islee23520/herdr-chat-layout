import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { appHome, exec, notify, openOverlay, setShared, shared } from 'herdr';
import { pickLocalAvatarImage, resetCustomDoriAvatar, uploadCustomDoriAvatar } from '../lib/dori-custom-avatar.js';
import { DORI_INFO_KEY, GILD_DEFAULT_AVATAR_REL } from '../lib/dori-state.js';
import { USER_AVATAR_KEY, USER_AVATAR_PRESETS, USER_DEFAULT_AVATAR_REL, isCustomUserAvatarRel, resetCustomUserAvatar, resolveUserAvatarRel, setUserAvatarPreset, uploadCustomUserAvatar } from '../lib/user-avatar.js';
import { alpha, semanticTokens } from '../lib/format.js';
import {
  isNotificationsOn, isSoundsOn, isVerboseOn,
  setAllAlertsCAS, toggleNotificationsMode, toggleSoundsCAS, toggleVerboseMode,
} from '../lib/settings-store.js';
import { botAvatar, uiIcon, userAvatar } from './primitives.js';

export const renderTopAlertsBtn = ({ t, compact = false, tight = false, own }) => {
  const notifOn = isNotificationsOn();
  const soundOn = isSoundsOn();
  const anyOn = notifOn || soundOn;
  const mutedAll = !notifOn && !soundOn;
  const label = mutedAll ? '음소거' : (notifOn && soundOn ? '알림' : (notifOn ? '팝업' : '소리'));
  const tip = `알림 · 소리 설정 (팝업 ${notifOn ? 'ON' : 'OFF'} · 소리 ${soundOn ? 'ON' : 'OFF'})`;
  const btn = h_flex().id('top-alerts-btn').tooltip(tip)
    .h(26).px(compact ? 6 : 8).gap(4).flex_shrink(0).items_center().rounded(6).cursor_pointer()
    .bg(mutedAll ? alpha(t.raised, 0.7) : '#00000000')
    .hover((st) => st.bg(t.hover))
    .on_click(() => openOverlay({
      mod: 'chat-layout',
      props: { role: 'switcher', tab: 'alerts' },
      kind: 'popup',
      width: 340,
      height: 430,
    }))
    .child(uiIcon(anyOn ? 'bell' : 'bell-off', 12, anyOn ? t.accent : t.dim))
    .when(!tight, (e) => e.child(div().text_size(11.5).font_medium().text_color(anyOn ? t.muted : t.dim).child(label)));
  return typeof own === 'function' ? own(btn) : btn;
};

const toggleRow = ({ id, iconName, title, desc, on, t, onClick }) =>
  h_flex().id(id).px(10).py(9).gap(10).items_center().rounded(8).cursor_pointer()
    .bg(t.surface).border(1).border_color(on ? alpha(t.accent, 0.45) : t.border)
    .hover((st) => st.bg(t.hover).border_color(t.accent))
    .on_click(onClick)
    .child(h_flex().size(28).rounded(7).flex_shrink(0).items_center().justify_center()
      .bg(on ? alpha(t.accent, 0.16) : t.raised)
      .child(uiIcon(iconName, 13, on ? t.accent : t.dim)))
    .child(v_flex().flex_1().min_w(0).gap(1)
      .child(div().text_size(12).font_semibold().text_color(t.foreground).truncate().child(title))
      .child(div().text_size(10).text_color(t.dim).truncate().child(desc)))
    .child(h_flex().h(24).px(9).rounded(99).flex_shrink(0).items_center().justify_center()
      .bg(on ? alpha(t.accent, 0.22) : t.raised)
      .border(1).border_color(on ? t.accent : t.border)
      .text_size(10).font_semibold().text_color(on ? t.accent : t.muted)
      .child(on ? 'ON' : 'OFF'));

export const renderAlertsSettings = ({ t }) => {
  const sem = semanticTokens(t);
  const notifOn = isNotificationsOn();
  const soundOn = isSoundsOn();
  const verboseOn = isVerboseOn();
  const anyOn = notifOn || soundOn;

  return v_flex().id('sw-alerts-scroll').flex_1().min_h(0).overflow_y_scrollbar().p(12).gap(8)
    .child(h_flex().id('sw-alerts-master').px(10).py(9).gap(10).items_center().rounded(9).cursor_pointer()
      .bg(anyOn ? alpha(t.accent, 0.12) : alpha(sem.blocked, 0.1))
      .border(1).border_color(anyOn ? alpha(t.accent, 0.5) : alpha(sem.blocked, 0.4))
      .hover((st) => st.bg(anyOn ? alpha(t.accent, 0.18) : alpha(sem.blocked, 0.16)))
      .on_click((_e, cx) => setAllAlertsCAS(!anyOn, cx))
      .child(uiIcon(anyOn ? 'bell' : 'bell-off', 15, anyOn ? t.accent : sem.blocked))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().text_size(12).font_bold().text_color(t.foreground).child(anyOn ? '알림 · 소리 모두 끄기' : '알림 · 소리 모두 켜기'))
        .child(div().text_size(10).text_color(t.muted).child(anyOn ? '팝업과 소리를 한 번에 음소거합니다' : '현재 모든 알림과 소리가 꺼져 있습니다')))
      .child(h_flex().h(24).px(9).rounded(6).flex_shrink(0).items_center().justify_center()
        .bg(t.raised).border(1).border_color(t.border)
        .text_size(10).font_semibold().text_color(anyOn ? t.foreground : t.accent)
        .child(anyOn ? '전체 끄기' : '전체 켜기')))
    .child(div().px(2).pt(4).text_size(10).font_semibold().text_color(t.muted).child('INDIVIDUAL CONTROLS'))
    .child(toggleRow({
      id: 'sw-tg-notif', iconName: notifOn ? 'bell' : 'bell-off',
      title: '허더 토스트 알림 팝업',
      desc: '응답 완료·대기 팝업 알림 (연결된 머신 동기화)',
      on: notifOn, t,
      onClick: (_e, cx) => toggleNotificationsMode(cx),
    }))
    .child(toggleRow({
      id: 'sw-tg-sounds', iconName: soundOn ? 'bell' : 'bell-off',
      title: '허더 알림 소리',
      desc: '완료·승인 대기 효과음 (연결된 머신 동기화)',
      on: soundOn, t,
      onClick: (_e, cx) => toggleSoundsCAS(cx),
    }))
    .child(toggleRow({
      id: 'sw-tg-verbose', iconName: 'terminal',
      title: '도구 호출 상세 (Verbose)',
      desc: '응답 중 실행 중인 툴·명령 상세 표시',
      on: verboseOn, t,
      onClick: (_e, cx) => toggleVerboseMode(cx),
    }))
    .child(div().px(4).pt(2).text_size(10).text_color(t.dim)
      .child('변경 시 로컬 및 연결된 HC 머신 설정에 자동 반영됩니다.'))
    .child((() => {
      const dori = shared(DORI_INFO_KEY);
      const uState = shared(USER_AVATAR_KEY);
      const uRel = resolveUserAvatarRel(uState);
      const isCustom = isCustomUserAvatarRel(uState?.rel);
      const activePreset = isCustom ? '' : (uState?.preset || 'neutral');
      const hasOverride = uRel !== USER_DEFAULT_AVATAR_REL;
      const onUserUpload = (_e, cx) => {
        cx.spawn(async (ncx) => {
          const picked = await pickLocalAvatarImage({ exec });
          if (!picked) return;
          const up = await uploadCustomUserAvatar(dori, picked, { exec, appHome });
          if (up.ok) {
            setShared(USER_AVATAR_KEY, { rel: up.rel, preset: '', version: up.version, sha256: up.sha256 });
            notify({ title: '내 프로필 사진 변경됨', body: '로컬 및 연결 머신에 동기화되었습니다.', level: 'info' });
          } else {
            notify({ title: '프로필 업로드 실패', body: up.error || '이미지 형식을 확인해 주세요.', level: 'error' });
          }
          ncx.notify();
        });
      };
      const onPickPreset = (presetId) => (_e, cx) => {
        setShared(USER_AVATAR_KEY, { rel: '', preset: presetId, version: Date.now(), sha256: '' });
        cx.notify();
        cx.spawn(async (ncx) => {
          await setUserAvatarPreset(dori, presetId, { exec, appHome });
          ncx.notify();
        });
      };
      const onUserReset = (_e, cx) => {
        cx.spawn(async (ncx) => {
          await resetCustomUserAvatar(dori, { exec, appHome });
          setShared(USER_AVATAR_KEY, { rel: '', preset: 'neutral', version: 0, sha256: '' });
          notify({ title: '기본 프로필 복원됨', body: '젠더 뉴트럴 기본 프로필이 적용됩니다.', level: 'info' });
          ncx.notify();
        });
      };
      return v_flex().gap(6)
        .child(div().px(2).pt(6).text_size(10).font_semibold().text_color(t.muted).child('MY PROFILE AVATAR'))
        .child(v_flex().id('sw-user-avatar-card').px(10).py(9).gap(8).rounded(8)
          .bg(t.surface).border(1).border_color(t.border)
          .child(h_flex().gap(10).items_center()
            .child(userAvatar(uRel, 34, t))
            .child(v_flex().flex_1().min_w(0).gap(1)
              .child(div().text_size(12).font_semibold().text_color(t.foreground).truncate().child('내 프로필 사진'))
              .child(div().text_size(10).text_color(t.dim).truncate().child(isCustom ? '커스텀 사진 적용 중 · 전 머신 동기화' : (activePreset !== 'neutral' ? '선택한 프리셋 적용 중 · 전 머신 동기화' : '기본(젠더 뉴트럴) 프로필 사용 중'))))
            .child(h_flex().gap(5).flex_shrink(0).items_center()
              .child(h_flex().id('sw-user-avatar-upload').h(24).px(8).rounded(6).items_center().justify_center().cursor_pointer()
                .bg(alpha(t.accent, 0.16)).border(1).border_color(alpha(t.accent, 0.45))
                .text_size(10).font_semibold().text_color(t.accent)
                .hover((s) => s.bg(alpha(t.accent, 0.26)))
                .on_click(onUserUpload).child('사진 업로드'))
              .when(hasOverride, (x) => x.child(
                h_flex().id('sw-user-avatar-reset').h(24).px(7).rounded(6).items_center().justify_center().cursor_pointer()
                  .bg(t.raised).border(1).border_color(t.border)
                  .text_size(10).font_medium().text_color(t.muted)
                  .hover((s) => s.bg(t.hover).text_color(t.foreground))
                  .on_click(onUserReset).child('기본 복원')
              ))))
          .child(h_flex().gap(5).flex_wrap().items_center().children(USER_AVATAR_PRESETS.map((p) => {
            const sel = activePreset === p.id;
            return h_flex().id(`sw-user-preset-${p.id}`).tooltip(`프로필 프리셋: ${p.label}`).p(2).rounded(99).cursor_pointer()
              .border(sel ? 2 : 1).border_color(sel ? t.foreground : alpha(t.border, 0.7))
              .hover((s) => s.border_color(t.foreground))
              .on_click(onPickPreset(p.id))
              .child(userAvatar(p.rel, 22, t));
          }))));
    })())
    .when(Boolean(shared(DORI_INFO_KEY)?.detected), (el) => {
      const dori = shared(DORI_INFO_KEY);
      const hasCustom = Boolean(dori?.customAvatarRel);
      const onUpload = (_e, cx) => {
        cx.spawn(async (ncx) => {
          const picked = await pickLocalAvatarImage({ exec });
          if (!picked) return;
          const up = await uploadCustomDoriAvatar(dori, picked, { exec, appHome });
          if (up.ok) {
            setShared(DORI_INFO_KEY, { ...dori, customAvatarRel: up.rel, customAvatarVersion: up.version, avatarRel: up.rel });
            notify({ title: '다이렉트 봇 아바타 변경됨', body: '모든 연결 머신과 모바일에 자동 동기화됩니다.', level: 'info' });
          } else {
            notify({ title: '아바타 업로드 실패', body: up.error || '이미지 형식을 확인해 주세요.', level: 'error' });
          }
          ncx.notify();
        });
      };
      const onReset = (_e, cx) => {
        cx.spawn(async (ncx) => {
          await resetCustomDoriAvatar(dori, { exec, appHome });
          setShared(DORI_INFO_KEY, { ...dori, customAvatarRel: '', customAvatarVersion: 0, avatarRel: GILD_DEFAULT_AVATAR_REL });
          notify({ title: 'Gild 기본 아이콘 복원됨', body: '전 머신에 공식 Gild 기본 아이콘이 적용됩니다.', level: 'info' });
          ncx.notify();
        });
      };
      return el
        .child(div().px(2).pt(6).text_size(10).font_semibold().text_color(t.muted).child('DIRECT BOT AVATAR'))
        .child(h_flex().id('sw-dori-avatar-card').px(10).py(9).gap(10).items_center().rounded(8)
          .bg(t.surface).border(1).border_color(t.border)
          .child(botAvatar(dori?.customAvatarRel || GILD_DEFAULT_AVATAR_REL, 34, '', t))
          .child(v_flex().flex_1().min_w(0).gap(1)
            .child(div().text_size(12).font_semibold().text_color(t.foreground).truncate().child(`${dori?.label || 'Direct Bot'} 아바타`))
            .child(div().text_size(10).text_color(t.dim).truncate().child(hasCustom ? '커스텀 이미지 적용 중 · 전 머신 동기화' : '공식 Gild 기본 아이콘 사용 중')))
          .child(h_flex().gap(5).flex_shrink(0).items_center()
            .child(h_flex().id('sw-dori-avatar-upload').h(24).px(8).rounded(6).items_center().justify_center().cursor_pointer()
              .bg(alpha(t.accent, 0.16)).border(1).border_color(alpha(t.accent, 0.45))
              .text_size(10).font_semibold().text_color(t.accent)
              .hover((s) => s.bg(alpha(t.accent, 0.26)))
              .on_click(onUpload)
              .child('사진 업로드'))
            .when(hasCustom, (x) => x.child(
              h_flex().id('sw-dori-avatar-reset').h(24).px(7).rounded(6).items_center().justify_center().cursor_pointer()
                .bg(t.raised).border(1).border_color(t.border)
                .text_size(10).font_medium().text_color(t.muted)
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .on_click(onReset)
                .child('기본 복원')
            ))));
    });
};
