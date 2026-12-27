import { normalizeFilePath } from './media.js';

const winLocal = /^[a-z]:[\\/][^:"<>|?*\r\n]+$/i;
const posixLocal = /^\/(?!\/)[^:"<>|?*\r\n]+$/;
const isLocal = (p) => winLocal.test(p) || posixLocal.test(p);
const video = /\.(mp4|webm|mov|m4v)$/i;
const page = /\.html?(?:#[^\s]*)?$/i;
const loopback = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?(?:[/?#][^\s<>"']*)?$/i;

export function previewLinks(text, machine, cwd = '') {
  if (machine || !text) return [];
  const found = new Map();
  const add = (s, explicit) => {
    if (found.size >= 6 || s.length > 4096) return;
    let path = normalizeFilePath(s);
    if (loopback.test(path)) {
      found.set(path, { path, type: 'Web' });
      return;
    }
    if (explicit && cwd && !isLocal(path) && !/^[\\/]|:/.test(path)) path = cwd.replace(/[\\/]+$/, '') + '/' + path;
    if (!isLocal(path)) return;
    if (video.test(path)) found.set(path, { path, type: 'Video' });
    if (/\.(glb|gltf|fbx)$/i.test(path)) found.set(path, { path, type: '3D' });
    if (/\.(md|markdown)$/i.test(path)) found.set(path, { path, type: 'Document' });
    if (page.test(path)) found.set(path, { path, type: 'HTML' });
  };
  const tokens = /\]\(<?([^)\r\n]+?)>?\)|[\x60"]([^\x60"\r\n]+)[\x60"]|(?:^|[\s(])((?:https?:\/\/|file:\/\/\/|[a-z]:[\\/]|\/(?!\/))[^\s<>"'\x60)]+)/gim;
  for (const m of text.matchAll(tokens)) add(m[1] || m[2] || m[3].replace(/[.,;]+$/, ''), !!m[1]);
  return [...found.values()];
}

export function reviewDraft(draft, result) {
  const context = result.source + (result.time ? ' @ ' + result.time : '');
  return [draft, context, result.note, 'Attached: marked reference + mask (white = edit area).'].filter(Boolean).join('\n');
}
