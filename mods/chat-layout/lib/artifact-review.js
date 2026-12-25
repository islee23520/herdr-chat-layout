import { resolveTargetMachine } from './channels.js';
import { isDoriAddress } from './dori-state.js';
import { baseName } from './format.js';
import { isRoomAddress } from './room-scope.js';

export const isRealReviewSession = (addr) =>
  Boolean(typeof addr === 'string' && addr.trim() && !isRoomAddress(addr) && !isDoriAddress(addr));

export const resolveReviewSessionAddr = (art = null, listBundle = null, fallbackAddr = '') => {
  for (const cand of [art?.session, listBundle?.address, fallbackAddr]) {
    if (isRealReviewSession(cand)) return String(cand).trim();
  }
  return '';
};

export const formatArtifactReviewMessage = (artName, decision = 'approve', { comment = '', artPath = '' } = {}) => {
  const name = String(artName || baseName(artPath || '') || 'artifact').trim() || 'artifact';
  const note = String(comment || '').trim();
  if (decision === 'reject') return note ? `[Rejected] ${name}\n${note}` : `[Rejected] ${name}`;
  if (decision === 'review' || (decision === 'feedback' && note)) {
    const loc = artPath ? ` (${artPath})` : '';
    return note ? `[Artifact Review: ${name}]${loc}\n${note}` : `[Feedback] ${name}\n`;
  }
  return note ? `[Approved] ${name}\n${note}` : `[Approved] ${name}`;
};

export const mergeTurnArtifacts = (turnArtifacts = [], textLinks = [], sessionAddr = '', targetMachine = null) => {
  const seen = new Set();
  const out = [];
  const push = (raw) => {
    const fp = String(raw?.path || '').trim();
    if (!fp || seen.has(fp)) return;
    seen.add(fp);
    out.push({
      path: fp,
      name: String(raw?.name || baseName(fp)).trim() || baseName(fp),
      summary: String(raw?.summary || '').trim(),
      kind: String(raw?.kind || ''),
      requestFeedback: Boolean(raw?.requestFeedback),
      session: isRealReviewSession(raw?.session) ? raw.session : (isRealReviewSession(sessionAddr) ? sessionAddr : ''),
      machine: raw?.machine ?? targetMachine ?? null,
    });
  };
  for (const a of Array.isArray(turnArtifacts) ? turnArtifacts : []) push(a);
  for (const a of Array.isArray(textLinks) ? textLinks : []) push(a);
  return out.slice(0, 8);
};

export const collectRoomArtifacts = ({ roomSessions = [], nativeDataMap = null, personaMap = null } = {}) => {
  const seen = new Set();
  const out = [];
  const mapGet = (m, k) => (m && typeof m.get === 'function' ? m.get(k) : m?.[k]);
  for (const s of Array.isArray(roomSessions) ? roomSessions : []) {
    if (!s?.address || !isRealReviewSession(s.address)) continue;
    const nat = mapGet(nativeDataMap, s.address);
    const arts = Array.isArray(nat?.artifacts) ? nat.artifacts : [];
    if (!arts.length) continue;
    const persona = mapGet(personaMap, s.address) || null;
    const ownerName = String(persona?.displayName || s.name || s.address);
    const machine = resolveTargetMachine(s);
    for (const a of arts) {
      const fp = String(a?.path || '').trim();
      if (!fp) continue;
      const key = `${s.address}|${fp}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        ...a,
        path: fp,
        name: String(a.name || baseName(fp)),
        session: s.address,
        machine: a.machine ?? machine ?? null,
        ownerName,
      });
    }
  }
  out.sort((a, b) => (Number(b.mtime) || 0) - (Number(a.mtime) || 0));
  return out.slice(0, 80);
};
