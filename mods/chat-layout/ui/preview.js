import { appHome, exec, notify, setShared, shared, window as appWindow } from 'herdr';
import { TARGET_KEY } from '../lib/channels.js';
import { appendAttachments, MAX_ATTACHMENTS } from '../lib/composer-actions.js';
import { updateActiveDraft } from '../lib/draft-sync.js';
import { reviewDraft } from '../lib/preview.js';
import { enabled } from '../lib/preview-config.js';

export const canPreview = () => enabled && appWindow()?.platform === 'windows';

export function openPreview(view, cx, path = '', bounds = null) {
  if (!canPreview()) return;
  const addr = shared(TARGET_KEY);
  const args = [path];
  if (bounds && globalThis.window?.viewport_size) {
    const { width, height } = globalThis.window.viewport_size();
    if (width && height) args.push(...[bounds.x / width, bounds.y / height,
      Math.min(660, Math.max(480, bounds.width)) / width, Math.max(445, bounds.height) / height].map(String));
  }
  cx.spawn(async cx => {
    try {
      const res = await exec(appHome() + '/mods/chat-layout/preview-bin/HerdrPreview.exe', args, { timeout: 600000 });
      if (res.code !== 0) throw new Error(res.stderr || 'Check WebView2 and the .NET 8 desktop runtime.');
      if (!res.stdout.trim()) return;
      const result = JSON.parse(res.stdout);
      if (!addr || addr !== shared(TARGET_KEY) || view.lastAddr !== addr ||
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
    }
  });
}
