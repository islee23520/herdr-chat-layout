import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { insertFileMention, refreshFileCatalog } from '../lib/file-mention-actions.js';
import { alpha, semanticTokens } from '../lib/format.js';
import { badge, botAvatar, uiIcon, uiSpinner } from './primitives.js';

const MAX_ROWS = 8;

const splitDirBase = (fp) => {
  const s = String(fp || '');
  const i = s.lastIndexOf('/');
  return i >= 0 ? { dir: s.slice(0, i + 1), base: s.slice(i + 1) } : { dir: '', base: s };
};

export const renderFileMentionMenu = (ctx) => {
  const { view, t, target, channel, fileItems = [], fileDet, fileLoading } = ctx;
  const n = fileItems.length;
  const sel = n > 0 ? Math.max(0, Math.min(view.fileSel || 0, n - 1)) : 0;
  const maxTop = Math.max(0, n - MAX_ROWS);
  const top = Math.max(0, Math.min(view.fileTop || 0, maxTop));
  const visible = fileItems.slice(top, top + MAX_ROWS);

  return v_flex().id('file-mention-menu').mx(18).mb(4).p(4).rounded(8)
    .bg(t.popover).border(1).border_color(t.border).shadow_md()
    .child(h_flex().px(8).pt(2).pb(5).mb(2).gap(6).items_center().border_b(1).border_color(alpha(t.border, 0.5))
      .child(div().text_size(11).font_semibold().text_color(t.accent).child('@ 파일 참조'))
      .child(badge(String(n), t, true))
      .child(div().flex_1())
      .child(div().text_size(10).text_color(t.dim).child('↑↓ · Tab/Enter · Esc'))
      .child(h_flex().id('file-mention-reload').size(20).rounded(4).cursor_pointer().items_center().justify_center().flex_shrink(0)
        .hover((st) => st.bg(t.hover))
        .on_click((_e, cx) => { cx.stop_propagation(); refreshFileCatalog(view, cx, target, channel?.folder || '', true); })
        .child(fileLoading ? uiSpinner(11, t.accent) : uiIcon('rotate', 11, t.muted))))
    .when(fileLoading && n === 0, (e) => e.child(
      h_flex().px(10).py(7).gap(6).items_center()
        .child(uiSpinner(11, t.accent))
        .child(div().text_size(11).text_color(t.muted).child('파일 목록 불러오는 중…'))
    ))
    .when(!fileLoading && n === 0, (e) => e.child(
      div().px(10).py(7).text_size(11).text_color(t.dim).child('일치하는 파일이 없습니다.')
    ))
    .when(visible.length > 0, (e) => e.child(
      v_flex().gap(1).children(visible.map((fp, k) => {
        const idx = top + k;
        const on = idx === sel;
        if (fp && typeof fp === 'object' && fp.kind === 'dori-summon') {
          const sem = semanticTokens(t);
          return h_flex().id(`file-row-${idx}`).h(30).px(8).gap(6).items_center().rounded(6).cursor_pointer()
            .bg(on ? t.selected : alpha(sem.done, 0.08))
            .border(1).border_color(on ? sem.done : alpha(sem.done, 0.3))
            .hover((st) => st.bg(on ? t.selected : t.hover))
            .on_click((_e, cx) => { cx.stop_propagation(); insertFileMention(view, fileDet, fp, cx); })
            .child(botAvatar(fp.avatarRel, 18, null, t))
            .child(div().flex_shrink(0).text_size(11.5).font_semibold().text_color(sem.done).child(`@${fp.handle}`))
            .child(badge('Direct 합류', t, true))
            .child(div().flex_1().min_w(0).truncate().text_size(10).text_color(t.muted).child(`이 세션에 ${fp.label} 불러오기`));
        }
        const { dir, base } = splitDirBase(fp);
        return h_flex().id(`file-row-${idx}`).h(28).px(8).gap(6).items_center().rounded(6).cursor_pointer()
          .bg(on ? t.selected : '#00000000')
          .hover((st) => st.bg(on ? t.selected : t.hover))
          .on_click((_e, cx) => { cx.stop_propagation(); insertFileMention(view, fileDet, fp, cx); })
          .child(uiIcon('file-text', 11, on ? t.accent : t.muted))
          .child(div().flex_shrink(0).text_size(11.5).font_semibold().text_color(on ? t.foreground : t.accent).child(base))
          .when(Boolean(dir), (el) => el.child(
            div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.dim).child(dir)
          ));
      }))
    ));
};
