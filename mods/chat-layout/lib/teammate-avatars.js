import { bareAddr } from './format.js';

export const TEAMMATE_CAST = [
  { id: 'sora', name: 'Sora', koName: '소라', role: 'Sharp Architect', vibe: '차분한 구조 설계자', avatarPath: 'mods/chat-layout/avatars/teammate-sora.png', accent: '#ce6c56', bg: '#f4c8b4' },
  { id: 'mina', name: 'Mina', koName: '미나', role: 'Fast Builder', vibe: '속도전 실행가', avatarPath: 'mods/chat-layout/avatars/teammate-mina.png', accent: '#709880', bg: '#bfe0cd' },
  { id: 'yuna', name: 'Yuna', koName: '유나', role: 'Deep Debugger', vibe: '정밀 추적 분석가', avatarPath: 'mods/chat-layout/avatars/teammate-yuna.png', accent: '#3e68b8', bg: '#bfd4f6' },
  { id: 'haeun', name: 'Haeun', koName: '하은', role: 'Visual Craft', vibe: '디테일 UI 장인', avatarPath: 'mods/chat-layout/avatars/teammate-haeun.png', accent: '#c49434', bg: '#f5dd9d' },
  { id: 'taemin', name: 'Taemin', koName: '태민', role: 'Systems Guard', vibe: '안정성 수호자', avatarPath: 'mods/chat-layout/avatars/teammate-taemin.png', accent: '#52728a', bg: '#bed3e4' },
  { id: 'sion', name: 'Sion', koName: '시온', role: 'Creative Strategist', vibe: '발상 전환 전략가', avatarPath: 'mods/chat-layout/avatars/teammate-sion.png', accent: '#842e3e', bg: '#e9bfc9' },
  { id: 'juno', name: 'Juno', koName: '주노', role: 'Pragmatic Fixer', vibe: '유쾌한 실용 해결사', avatarPath: 'mods/chat-layout/avatars/teammate-juno.png', accent: '#546270', bg: '#c4d7cf' },
  { id: 'leo', name: 'Leo', koName: '레오', role: 'Steady Ops', vibe: '든든한 백엔드 파트너', avatarPath: 'mods/chat-layout/avatars/teammate-leo.png', accent: '#2e5294', bg: '#bdd0f2' },
];

export const STUDIO_BG_SWATCHES = [
  '#bfd4f6', '#bfe0cd', '#d8c7f7', '#f5dd9d', '#b8e2f4', '#f3c3cf', '#b7e6d8', '#f4c8b4',
];

export const teammateById = (id) => {
  const key = String(id ?? '').trim().toLowerCase();
  if (!key || key === 'auto') return null;
  return TEAMMATE_CAST.find((tm) => tm.id === key) || null;
};

export const resolveTeammateStudioBg = (teammate, colorIdx = null, isCustomColor = false) => {
  if (isCustomColor && Number.isInteger(colorIdx)) {
    return STUDIO_BG_SWATCHES[Math.abs(colorIdx) % STUDIO_BG_SWATCHES.length];
  }
  return teammate?.bg || STUDIO_BG_SWATCHES[0];
};

/** FNV-1a 32-bit hash matching Mobile `lib/src/teammate_avatars.dart` 1:1. */
export const fnv1a32 = (input) => {
  const s = String(input ?? '');
  let hash = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
};

export const fmix32 = (input) => {
  let h = input >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h >>> 0;
};

export const hashTeammateSeed = (rawKey) => fmix32(fnv1a32(String(rawKey ?? '').trim().toLowerCase()));

export const teammateForKey = (rawKey) => {
  const key = String(rawKey ?? '').trim().toLowerCase();
  if (!key) return TEAMMATE_CAST[0];
  return TEAMMATE_CAST[hashTeammateSeed(key) % TEAMMATE_CAST.length];
};

export const resolveTeammateForSession = (sessionOrPersona, seedOffset = 0) => {
  if (!sessionOrPersona) return TEAMMATE_CAST[0];
  if (typeof sessionOrPersona === 'string') return teammateById(sessionOrPersona) || teammateForKey(sessionOrPersona);
  const explicit = teammateById(sessionOrPersona.teammateId);
  if (explicit) return explicit;
  const addr = String(sessionOrPersona.address || sessionOrPersona.id || '').trim();
  const bare = bareAddr(addr);
  const seed = bare || String(sessionOrPersona.workspace || sessionOrPersona.spaceName || sessionOrPersona.displayName || sessionOrPersona.name || '').trim();
  const baseIdx = seed ? (hashTeammateSeed(seed) % TEAMMATE_CAST.length) : 0;
  const off = Number.isInteger(seedOffset) && seedOffset > 0 ? seedOffset : (Number.isInteger(sessionOrPersona.seedOffset) ? sessionOrPersona.seedOffset : 0);
  return TEAMMATE_CAST[(baseIdx + off) % TEAMMATE_CAST.length];
};
