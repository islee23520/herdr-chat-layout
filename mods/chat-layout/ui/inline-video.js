import { div, image } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { appHome, checking, exec, layout, settings } from 'herdr';
import { videoPosition } from '../lib/video-position.js';
import { openPreview } from './preview.js';

function loadPoster(view, path, cx) {
  const cache = view.videoPosters ??= new Map();
  if (checking() || cache.has(path)) return;
  if (cache.size > 128) cache.delete(cache.keys().next().value);
  cache.set(path, null);
  cx.spawn(async ctx => {
    const res = await exec(appHome() + '/mods/chat-layout/preview-bin/HerdrPreview.exe',
      ['--poster', path], { timeout: 8000 }).catch(() => null);
    if (res?.code === 0 && /^data\/chat-layout\/video-posters\/[0-9A-F]+\.jpg$/.test(res.stdout)) {
      cache.set(path, res.stdout);
      ctx.notify();
    }
  });
}

export function addVideoRows(children, previews, key, view) {
  previews.forEach(({ path, type }, i) => {
    if (type !== 'Video') return;
    const id = key + '-video-' + i + '-' + path;
    const active = view.inlineVideo;
    const poster = view.videoPosters?.get(path);
    const selected = active?.id === id;
    if (selected) {
      // The prefix is measured as one column. Its size changes when earlier
      // messages expand, text reflows, or the user loads older history.
      active.present = true;
      const previous = children.splice(0);
      children.push(v_flex().id('video-before-' + id).w_full().min_w(0).gap(12).flex_shrink(0)
        .on_size_change(s => { active.prefix = s.height; }).children(previous));
    }
    const height = Math.max(210, Math.min(340, (view.videoRoom || 374) - 34));
    const width = Math.max(220, Math.min(510, (view.feedWidth || 530) - 48, (height - 36) * 16/9));
    children.push(v_flex().id(id).w(width).max_w_full().h(height)
      .flex_shrink(0).rounded(10).overflow_hidden().bg('#111722').cursor_pointer()
      .on_size_change((s, cx) => {
        if (selected) active.size = s;
        else loadPoster(view, path, cx);
      })
      .on_mouse_down('left', (event, cx) => {
        cx.stop_propagation();
        if (!event.bounds || selected) return;
        const slot = { id, size: event.bounds, present: true };
        view.inlineVideo = slot;
        cx.notify();
        openPreview(view, cx, path, slot);
      })
      .child(v_flex().relative().flex_1().min_h(0).items_center().justify_center().overflow_hidden()
        .when(!!poster, el => el.child(image(poster).absolute().top(0).left(0).size_full()))
        .child(h_flex().size(45).rounded(24).bg('#111722cc').items_center().justify_center()
          .child(div().text_color('#ffffff').text_size(19).child(selected ? '…' : '▶'))))
      .child(h_flex().px(12).h(34).items_center().bg('#212c40')
        .child(div().min_w(0).truncate().text_color('#f0f4fc').text_size(11).child(path.split(/[\\/]/).pop()))));
  });
}

export function trackVideo(view, cx, slot, socket) {
  let previous, busy = false;
  const task = cx.timer.every(24, () => {
    if (busy) return;
    let next = 'hide';
    if (view.inlineVideo !== slot) next = 'close';
    else if (slot.present) {
      const tree = layout();
      const body = tree?.children?.find(it => it.id === 'body');
      const side = body?.children?.find(it => it.id === 'sidebar');
      const feed = body?.children?.find(it => it.id === 'feed');
      const zoom = settings()?.zoom || 1;
      const top = (tree?.children?.find(it => it.id === 'top')?.size?.px ?? 39) * zoom + (view.feedBarHeight || 0) + (view.feedHeading || 59 * zoom);
      if (feed && !feed.hidden) next = videoPosition({
        ...globalThis.window.viewport_size(), top, zoom,
        left: ((side?.hidden ? 0 : side?.size?.px ?? 210) + 20) * zoom,
        prefix: slot.prefix, offset: view.scroll.offset().y, viewport: view.scroll.viewport_size().height,
        slotWidth: slot.size.width, slotHeight: slot.size.height,
      });
    }
    if (previous === next) return;
    previous = next;
    busy = true;
    socket.write(next + '\n').catch(() => task.cancel()).finally(() => { busy = false; });
  });
  return () => task.cancel();
}
