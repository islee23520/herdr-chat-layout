import { checking, setShared, shared } from 'herdr';
import { probeWorkspaceFiles } from '../providers/index.js';
import { DORI_FEED_KEY } from './channels.js';
import {
  buildDoriAgentMentionCandidates, detectDoriAgentMention, filterDoriAgentMentions,
  insertDoriAgentMention, moveDoriAgentSel,
} from './dori-mentions.js';
import { DORI_INFO_KEY, GILD_DEFAULT_AVATAR_REL } from './dori-state.js';
import { isCustomDoriAvatarRel } from './dori-custom-avatar.js';
import { updateActiveDraft } from './draft-sync.js';
import { detectFileMention, fileCacheKey, spliceFileMention } from './file-mentions.js';
import { buildSpaceMentionCandidates, detectSpaceMention, filterMentionCandidates, insertMention, moveMentionSel } from './mentions.js';
import { buildPersonaMentionCandidates, detectPersonaMention, filterPersonaMentions } from './project-room.js';
import { insertPersonaMention, movePersonaMentionSel } from './room-actions.js';
import { detectSlashQuery, filterSlashCommands, resolveCursorOffset, slashCacheKey } from './slash.js';

const MAX_ROWS = 8;

export const refreshFileCatalog = (view, cx, target, fallbackCwd = '', force = false, nativeCwd = '') => {
  if (checking() || !view?.fileCatalog) return;
  const effNative = nativeCwd || view?.nativeData?.get?.(target?.address)?.resolvedCwd || '';
  const key = fileCacheKey(target, fallbackCwd, effNative);
  if (!force && view.fileCatalog.getFresh(key)) return;
  cx.spawn(async (cx) => {
    await view.fileCatalog.load(key, () => probeWorkspaceFiles(target, fallbackCwd, effNative), force);
    cx.notify();
  });
};

export const moveFileSel = (view, items, delta, cx) => {
  const n = items?.length || 0;
  if (!n) return;
  const cur = Number.isInteger(view.fileSel) ? view.fileSel : 0;
  view.fileSel = (cur + delta + n) % n;
  const top = Number.isInteger(view.fileTop) ? view.fileTop : 0;
  if (view.fileSel < top) view.fileTop = view.fileSel;
  else if (view.fileSel >= top + MAX_ROWS) view.fileTop = view.fileSel - MAX_ROWS + 1;
  cx.notify();
};

export const insertFileMention = (view, det, filePath, cx) => {
  const token = typeof filePath === 'object' && filePath ? String(filePath.handle || '') : String(filePath || '');
  if (!token) return;
  const { text: next, cursor: nextCur } = spliceFileMention(view.draft, det, token);
  view.syncingDraft = true;
  try {
    view.ta?.set_value?.(next);
    view.ta?.set_selected_range?.({ start: nextCur, end: nextCur });
  } finally {
    view.syncingDraft = false;
  }
  updateActiveDraft(view, view.lastAddr, next, { setShared });
  view.fileManualOpen = false;
  view.fileDismissedAt = null;
  view.fileSel = 0;
  view.fileTop = 0;
  view.ta?.focus?.();
  cx.notify();
};

export const toggleFileMenu = (view, target, fallbackCwd, cx) => {
  view.fileManualOpen = !view.fileManualOpen;
  view.fileDismissedAt = null;
  view.fileSel = 0;
  view.fileTop = 0;
  if (view.fileManualOpen) {
    view.slashManualOpen = false;
    view.mentionManualOpen = false;
    refreshFileCatalog(view, cx, target, fallbackCwd, false);
    view.focusComposer?.(cx);
  }
  cx.notify();
};

export const resetComposerDraftMentions = (view) => {
  view.slashSel = 0; view.slashTop = 0; view.mentionSel = 0; view.fileSel = 0; view.fileTop = 0;
  view.personaMentionSel = 0; view.personaMentionTop = 0; view.doriMentionSel = 0; view.doriMentionTop = 0;
  if (view.fileDismissedAt && view.fileDismissedAt !== view.draft) view.fileDismissedAt = null;
  if (view.slashDismissedAt && view.slashDismissedAt !== view.draft) view.slashDismissedAt = null;
  if (view.personaMentionDismissedAt && view.personaMentionDismissedAt !== view.draft) view.personaMentionDismissedAt = null;
  if (view.doriMentionDismissedAt && view.doriMentionDismissedAt !== view.draft) view.doriMentionDismissedAt = null;
};

export const toggleComposerMentionCmd = (view, target, cx) => {
  if (target?.isDori) {
    view.doriMentionManualOpen = !view.doriMentionManualOpen;
    view.doriRecipientPickerOpen = false;
    view.doriMentionDismissedAt = null;
    view.doriMentionSel = 0; view.doriMentionTop = 0;
  } else {
    view.personaMentionManualOpen = !view.personaMentionManualOpen;
    view.personaMentionDismissedAt = null;
    view.personaMentionSel = 0; view.personaMentionTop = 0;
  }
  view.focusComposer?.(cx);
};

export const handleComposerMenuKey = (action, ctx, cx) => {
  const {
    view, slashOpen, mentionOpen, mentionItems = [], mentionDet,
    doriMentionOpen, doriMentionItems = [], doriMentionDet,
    personaMentionOpen, personaMentionItems = [], personaMentionDet,
    fileOpen, fileItems = [], fileDet,
  } = ctx;
  if (action === 'up' || action === 'down') {
    const d = action === 'up' ? -1 : 1;
    if (doriMentionOpen) moveDoriAgentSel(view, doriMentionItems, d, cx);
    else if (personaMentionOpen) movePersonaMentionSel(view, personaMentionItems, d, cx);
    else if (fileOpen) moveFileSel(view, fileItems, d, cx);
    else if (mentionOpen) moveMentionSel(view, mentionItems, d, cx);
    else view.moveSlashSel(d, cx);
    return;
  }
  if (action === 'tab' || action === 'enter') {
    const isEnter = action === 'enter';
    if (doriMentionOpen) {
      if (doriMentionItems.length) insertDoriAgentMention(view, doriMentionDet, doriMentionItems[view.doriMentionSel || 0], cx, { updateActiveDraft, setShared });
      else if (isEnter) view.send(cx);
      return;
    }
    if (personaMentionOpen && (!isEnter || personaMentionItems.length)) {
      insertPersonaMention(view, personaMentionDet, personaMentionItems[view.personaMentionSel || 0], cx, { updateActiveDraft, setShared });
      return;
    }
    if (fileOpen && (!isEnter || fileItems.length)) { insertFileMention(view, fileDet, fileItems[view.fileSel || 0], cx); return; }
    if (mentionOpen && (!isEnter || mentionItems.length)) { insertMention(view, mentionDet, mentionItems[view.mentionSel || 0], cx); return; }
    if (slashOpen) view.confirmSlashSel(cx, isEnter);
    return;
  }
  if (action === 'esc') {
    if (doriMentionOpen) { view.doriMentionManualOpen = false; view.doriRecipientPickerOpen = false; view.doriMentionDismissedAt = view.draft; cx.notify(); }
    else if (personaMentionOpen) { view.personaMentionManualOpen = false; view.personaMentionDismissedAt = view.draft; cx.notify(); }
    else if (fileOpen) { view.fileManualOpen = false; view.fileDismissedAt = view.draft; cx.notify(); }
    else if (mentionOpen) { view.mentionManualOpen = false; cx.notify(); }
    else view.closeSlashMenu(cx);
  }
};

export const buildComposerMenuState = ({
  view, activeTarget, channel, provider, nativeState, cx, spaceList, allPanes, allAgents, liveTerminals,
  roomSessions = [], personaMap = null,
}) => {
  const nativeCwd = nativeState?.resolvedCwd || '';
  const cursor = resolveCursorOffset(view.ta, view.draft);
  const slashDet = detectSlashQuery(view.draft, view.slashManualOpen, view.slashDismissedAt, cursor);
  const slashKey = slashCacheKey(activeTarget, provider, nativeCwd);
  const slashOpen = Boolean(provider !== 'generic' && slashDet.open);
  const slashLoading = Boolean(view.slashCatalog?.isLoading?.(slashKey));
  if (slashOpen && cx && !view.slashCatalog?.getFresh?.(slashKey) && !slashLoading) {
    cx.timer?.after?.(0, (c) => view.refreshSlash?.(c, activeTarget, false));
  }
  const isRoom = Boolean(activeTarget?.isRoom);
  const isDori = Boolean(activeTarget?.isDori);
  const mentionDet = detectSpaceMention(view.draft, view.mentionManualOpen, cursor);
  const mentionOpen = Boolean(!slashOpen && isDori && mentionDet.open);
  const mentionItems = mentionOpen
    ? filterMentionCandidates(buildSpaceMentionCandidates({ spaceList, allPanes, allAgents, liveTerminals, doriInfo: shared(DORI_INFO_KEY), doriHcData: shared(DORI_FEED_KEY)?.hc || null }), mentionDet.query)
    : [];
  const doriMentionDet = isDori
    ? detectDoriAgentMention(view.draft, view.doriMentionManualOpen, view.doriMentionDismissedAt, cursor)
    : { open: false, query: '', startIndex: -1, endIndex: -1 };
  const doriPickerOpen = Boolean(isDori && view.doriRecipientPickerOpen && !doriMentionDet.open);
  const doriMentionOpen = Boolean(isDori && !slashOpen && !mentionOpen && (doriMentionDet.open || doriPickerOpen));
  const doriRoom = isDori ? (view.transcripts?.get?.(activeTarget.address)?.agentRoom || shared(DORI_FEED_KEY)?.agentRoom || null) : null;
  const doriMentionItems = doriMentionOpen
    ? filterDoriAgentMentions(buildDoriAgentMentionCandidates(doriRoom, activeTarget?.name || ''), doriPickerOpen ? '' : doriMentionDet.query)
    : [];
  const personaMentionDet = isRoom
    ? detectPersonaMention(view.draft, view.personaMentionManualOpen, view.personaMentionDismissedAt, cursor)
    : { open: false, query: '', startIndex: -1, endIndex: -1 };
  const personaMentionOpen = Boolean(isRoom && !slashOpen && personaMentionDet.open);
  const personaMentionItems = personaMentionOpen
    ? filterPersonaMentions(buildPersonaMentionCandidates(roomSessions, personaMap), personaMentionDet.query)
    : [];
  const fileDet = detectFileMention(view.draft, view.fileManualOpen, view.fileDismissedAt, cursor);
  const fileKey = fileCacheKey(activeTarget, channel?.folder || '', nativeCwd);
  const fileOpen = Boolean(!isRoom && !isDori && !slashOpen && !mentionOpen && fileDet.open);
  let fileLoading = Boolean(!isRoom && !isDori && view.fileCatalog?.isLoading?.(fileKey));
  if (fileOpen && cx && !view.fileCatalog?.getFresh?.(fileKey) && !fileLoading) {
    fileLoading = true;
    cx.timer?.after?.(0, (c) => refreshFileCatalog(view, c, activeTarget, channel?.folder || '', false, nativeCwd));
  }
  const rawFileItems = fileOpen ? (view.fileCatalog?.getFiltered?.(fileKey, fileDet.query) || []) : [];
  const doriInfo = fileOpen ? shared(DORI_INFO_KEY) : null;
  const doriQ = String(fileDet?.query || '').trim().toLowerCase();
  const doriName = String(doriInfo?.name || 'Direct Bot').trim();
  const doriHandle = doriName.replace(/\s+/g, '') || 'dori';
  const showDoriSummon = Boolean(
    fileOpen && doriInfo?.detected &&
    (!doriQ || doriHandle.toLowerCase().includes(doriQ) || 'dori'.includes(doriQ) || '도리'.includes(doriQ) || '고나우'.includes(doriQ))
  );
  const fileItems = showDoriSummon
    ? [{ kind: 'dori-summon', handle: doriHandle, label: doriName, avatarRel: isCustomDoriAvatarRel(doriInfo?.customAvatarRel) ? doriInfo.customAvatarRel : GILD_DEFAULT_AVATAR_REL }, ...rawFileItems]
    : rawFileItems;
  return {
    slashOpen, slashLoading, slashTrigger: slashDet.trigger || '/',
    slashItems: slashOpen ? filterSlashCommands(view.slashCatalog?.getAny?.(slashKey, provider), slashDet.query, slashDet.trigger) : [],
    mentionDet, mentionOpen, mentionItems,
    doriMentionDet, doriMentionOpen, doriPickerOpen, doriRoom, doriMentionItems,
    personaMentionDet, personaMentionOpen, personaMentionItems,
    fileDet, fileOpen, fileLoading, fileItems,
  };
};
