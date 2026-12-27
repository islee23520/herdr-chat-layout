import { compactModelLabel, sanitizeStatusText } from './statusline-prefs.js';

const toNonNegInt = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
};

export const extractDiffTelemetry = (nativeState, inspectorData = null) => {
  const candidates = [nativeState?.git, inspectorData?.git];
  for (const g of candidates) {
    if (!g || typeof g !== 'object') continue;
    const added = toNonNegInt(g.added ?? g.additions ?? g.insertions);
    const deleted = toNonNegInt(g.deleted ?? g.deletions);
    if (added > 0 || deleted > 0) return { added, deleted, total: added + deleted };
  }
  return null;
};

export const formatComposerTelemetry = (nativeState, inspectorData = null, fallback = 'Enter 전송') => {
  const src = (nativeState && (nativeState.model || nativeState.ctxPct != null))
    ? nativeState
    : inspectorData;
  if (!src || typeof src !== 'object') return fallback;
  const rawModel = sanitizeStatusText(src.model || '');
  const model = rawModel ? compactModelLabel(rawModel) : '';
  const hasCtx = src.ctxPct != null && Number.isFinite(Number(src.ctxPct));
  const ctxText = hasCtx ? `Ctx ${Math.max(0, Math.min(100, Math.round(Number(src.ctxPct))))}%` : '';
  const parts = [model, ctxText].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : fallback;
};
