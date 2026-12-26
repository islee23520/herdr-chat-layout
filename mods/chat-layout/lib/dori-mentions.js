import { isBridgeAgent, normalizeAgentRegistry } from './agent-room.js';
export { buildAgentBusTurns } from './dori-bus-turns.js';

const MENTION_RE = /@([^\s@]*)$/;
const EMAIL_BEFORE_RE = /[A-Za-z0-9._%+-]/;
const MAX_ROWS = 8;

const normLow = (s) => String(s || '').trim().toLowerCase();

export const detectDoriAgentMention = (draft, manualOpen = false, dismissedAt = null, cursor = null) => {
  const s = String(draft || '');
  if (!manualOpen && dismissedAt !== null && dismissedAt === s) {
    return { open: false, query: '', startIndex: -1, endIndex: -1 };
  }
  const end = Number.isInteger(cursor) && cursor >= 0 && cursor <= s.length ? cursor : s.length;
  const prefix = s.slice(0, end);
  const m = MENTION_RE.exec(prefix);
  if (m) {
    const query = m[1] || '';
    const startIndex = end - query.length - 1;
    const before = startIndex > 0 ? prefix[startIndex - 1] : '';
    if (!before || !EMAIL_BEFORE_RE.test(before)) {
      return { open: true, query, startIndex, endIndex: end };
    }
  }
  if (manualOpen) return { open: true, query: '', startIndex: end, endIndex: end };
  return { open: false, query: '', startIndex: -1, endIndex: -1 };
};

export const buildDoriAgentMentionCandidates = (agentRoom = null, botLabel = '') => {
  const reg = normalizeAgentRegistry(agentRoom || {}, botLabel);
  const enabled = reg.agents.filter((a) => a.enabled !== false && a.id && !isBridgeAgent(a, botLabel));
  if (enabled.length === 0) return [];
  const out = [];
  if (enabled.length >= 2) {
    out.push({
      id: 'all',
      handle: 'all',
      name: `전체 연결 에이전트 (${enabled.length})`,
      transport: 'broadcast',
      icon: 'dots',
      room: reg.rooms[0]?.id || 'agent-hub',
      aliases: [],
      webhookReady: enabled.some((a) => a.webhookReady),
      ready: enabled.some((a) => a.ready),
      isAll: true,
      isGroup: false,
      isDoriAgent: true,
    });
  }
  const byIcon = new Map();
  for (const ag of enabled) {
    const k = normLow(ag.icon);
    if (!k) continue;
    byIcon.set(k, (byIcon.get(k) || 0) + 1);
  }
  for (const [iconKey, count] of byIcon.entries()) {
    if (count < 2) continue;
    const grpId = `${iconKey}-all`;
    if (enabled.some((a) => a.id === grpId)) continue;
    out.push({
      id: grpId,
      handle: grpId,
      name: `${iconKey.toUpperCase()} 계열 전체 (${count})`,
      transport: 'group',
      icon: iconKey,
      room: reg.rooms[0]?.id || 'agent-hub',
      aliases: [],
      webhookReady: enabled.some((a) => normLow(a.icon) === iconKey && a.webhookReady),
      ready: enabled.some((a) => normLow(a.icon) === iconKey && a.ready),
      isAll: false,
      isGroup: true,
      isDoriAgent: true,
    });
  }
  for (const ag of enabled) {
    out.push({
      id: ag.id,
      handle: ag.id,
      name: ag.name || ag.id,
      transport: ag.transport || 'mcp',
      icon: ag.icon || ag.id,
      room: ag.room || reg.rooms[0]?.id || 'agent-hub',
      aliases: Array.isArray(ag.aliases) ? ag.aliases : [],
      webhookReady: Boolean(ag.webhookReady),
      ready: Boolean(ag.ready),
      isAll: false,
      isGroup: false,
      isDoriAgent: true,
    });
  }
  return out;
};

export const filterDoriAgentMentions = (candidates = [], query = '') => {
  const list = Array.isArray(candidates) ? candidates : [];
  const q = normLow(query).replace(/^@+/, '');
  if (!q) return list;
  const scored = [];
  for (const c of list) {
    const h = normLow(c.handle || c.id);
    const nm = normLow(c.name);
    const tr = normLow(c.transport);
    const ic = normLow(c.icon);
    const als = Array.isArray(c.aliases) ? c.aliases.map(normLow) : [];
    let score = 0;
    if (h === q || als.includes(q)) score = 100;
    else if (h.startsWith(q) || als.some((a) => a.startsWith(q))) score = 88;
    else if (nm.startsWith(q)) score = 78;
    else if (h.includes(q) || nm.includes(q) || als.some((a) => a.includes(q))) score = 60;
    else if (tr.includes(q) || ic.includes(q)) score = 40;
    if (score > 0) scored.push({ c, score });
  }
  return scored
    .sort((a, b) => (b.score - a.score) || String(a.c.handle).localeCompare(String(b.c.handle)))
    .map((x) => x.c);
};

export const spliceDoriAgentMention = (draft, det, candidate) => {
  const s = String(draft || '');
  const handle = String(candidate?.handle || candidate?.id || '').trim().replace(/^@+/, '');
  if (!handle) return { text: s, cursor: s.length };
  const token = `@${handle}`;
  if (det && det.startIndex >= 0 && det.endIndex >= det.startIndex && s[det.startIndex] === '@') {
    const before = s.slice(0, det.startIndex);
    const after = s.slice(det.endIndex);
    const trail = after.startsWith(' ') ? '' : ' ';
    return { text: `${before}${token}${trail}${after}`, cursor: before.length + token.length + 1 };
  }
  const at = det && det.startIndex >= 0 && det.startIndex <= s.length ? det.startIndex : s.length;
  const before = s.slice(0, at);
  const after = s.slice(at);
  const sep = before && !/[\s(\[{,:]$/.test(before) ? ' ' : '';
  const trail = after.startsWith(' ') ? '' : ' ';
  return { text: `${before}${sep}${token}${trail}${after}`, cursor: before.length + sep.length + token.length + 1 };
};

export const moveDoriAgentSel = (view, items, delta, cx) => {
  const n = items?.length || 0;
  if (!view || !n) return;
  const cur = Number.isInteger(view.doriMentionSel) ? view.doriMentionSel : 0;
  view.doriMentionSel = (cur + delta + n) % n;
  const top = Number.isInteger(view.doriMentionTop) ? view.doriMentionTop : 0;
  if (view.doriMentionSel < top) view.doriMentionTop = view.doriMentionSel;
  else if (view.doriMentionSel >= top + MAX_ROWS) view.doriMentionTop = view.doriMentionSel - MAX_ROWS + 1;
  cx?.notify?.();
};

export const toggleDoriAgentMenu = (view, cx, pickerMode = false) => {
  if (pickerMode) {
    view.doriRecipientPickerOpen = !view.doriRecipientPickerOpen;
    view.doriMentionManualOpen = false;
  } else {
    view.doriMentionManualOpen = !view.doriMentionManualOpen;
    view.doriRecipientPickerOpen = false;
  }
  if (view.doriMentionManualOpen || view.doriRecipientPickerOpen) {
    view.doriMentionDismissedAt = null;
    view.slashManualOpen = false;
    view.mentionManualOpen = false;
    view.doriMentionSel = 0;
    view.doriMentionTop = 0;
    view.focusComposer?.(cx);
  }
  cx?.notify?.();
};

export const selectDoriRecipient = (view, candidateOrNull, cx, botLabel = '') => {
  if (!view) return;
  view.doriRecipientPickerOpen = false;
  view.doriMentionManualOpen = false;
  view.doriMentionSel = 0;
  view.doriMentionTop = 0;
  if (!candidateOrNull || isBridgeAgent(candidateOrNull, botLabel)) {
    view.doriAgentReplyTarget = null;
  } else {
    const clean = String(candidateOrNull.handle || candidateOrNull.id || '').trim().replace(/^@+/, '');
    view.doriReplyTarget = null;
    view.doriHcTarget = null;
    view.doriAgentReplyTarget = clean ? {
      id: clean,
      handle: clean,
      name: candidateOrNull.name || clean,
      icon: candidateOrNull.icon || clean,
      transport: candidateOrNull.transport || 'mcp',
      roomId: candidateOrNull.room || candidateOrNull.roomId || 'agent-hub',
      threadId: String(candidateOrNull.threadId || '').trim(),
      isAll: Boolean(candidateOrNull.isAll),
      isGroup: Boolean(candidateOrNull.isGroup),
      preview: String(candidateOrNull.preview || ''),
    } : null;
  }
  view.focusComposer?.(cx, true);
  cx?.notify?.();
};

export const insertDoriAgentMention = (view, det, candidate, cx, { updateActiveDraft, setShared } = {}) => {
  if (!view || !candidate) return;
  if (view.doriRecipientPickerOpen && !det?.open) {
    selectDoriRecipient(view, candidate, cx);
    return;
  }
  const base = String(view.draft || (typeof view.ta?.value === 'function' ? view.ta.value() : '') || '');
  const { text: next, cursor: nextCur } = spliceDoriAgentMention(base, det, candidate);
  view.syncingDraft = true;
  try {
    view.ta?.set_value?.(next);
    view.ta?.set_selected_range?.({ start: nextCur, end: nextCur });
  } finally {
    view.syncingDraft = false;
  }
  updateActiveDraft?.(view, view.lastAddr, next, { setShared });
  view.doriMentionManualOpen = false;
  view.doriRecipientPickerOpen = false;
  view.doriMentionDismissedAt = null;
  view.doriMentionSel = 0;
  view.doriMentionTop = 0;
  view.ta?.focus?.();
  cx?.notify?.();
};

export const startDoriAgentReply = (view, targetOrHandle, cx, botLabel = '') => {
  if (!view || !targetOrHandle) return;
  const obj = typeof targetOrHandle === 'string'
    ? { id: targetOrHandle, handle: targetOrHandle, name: targetOrHandle }
    : targetOrHandle;
  if (isBridgeAgent(obj, botLabel)) return;
  selectDoriRecipient(view, obj, cx, botLabel);
};
