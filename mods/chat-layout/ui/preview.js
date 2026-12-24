import { trackVideo } from './inline-video.js';
import { runViewer } from './preview-session.js';
import { appHome, exec, notify, setShared, shared, window as appWindow } from 'herdr';
import { TARGET_KEY } from '../lib/channels.js';
import { appendAttachments, MAX_ATTACHMENTS } from '../lib/composer-actions.js';
import { updateActiveDraft } from '../lib/draft-sync.js';
import { reviewDraft } from '../lib/preview.js';
import { enabled } from '../lib/preview-config.js';

export const canPreview = () => enabled && appWindow()?.platform === 'windows';

export function openPreview(view, cx, path = '', slot = null) {
  if (!canPreview()) return;
  const addr = shared(TARGET_KEY);
  const args = slot ? [path, 'inline'] : [path];
  cx.spawn(async cx => {
    try {
      const result = await runViewer(exec, appHome() + '/mods/chat-layout/preview-bin/HerdrPreview.exe', args,
        slot ? socket => trackVideo(view, cx, slot, socket) : null);
      if (!result) return;
      if (!view.ta || !addr || addr !== shared(TARGET_KEY) || view.lastAddr !== addr ||
          view.attachments.length + result.paths.length > MAX_ATTACHMENTS) {
        notify({ level: 'warning', title: 'Review saved outside draft', body: result.paths.join('\n') });
        return;
      }
      appendAttachments(view, result.paths, cx);
      const draft = reviewDraft(view.draft, result);
      updateActiveDraft(view, addr, draft, { setShared });
      view.syncingDraft = true;
      try { view.ta.set_value(draft); } finally { view.syncingDraft = false; }
      view.focusComposer(cx);
      cx.notify();
    } catch (error) {
      notify({ level: 'error', title: 'Preview', body: String(error.message || error) });
    } finally {
      if (slot && view.inlineVideo === slot) { view.inlineVideo = null; cx.notify(); }
    }
  });
}
