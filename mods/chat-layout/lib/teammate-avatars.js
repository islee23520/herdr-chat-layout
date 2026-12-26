import { bareAddr } from './format.js';

export const TEAMMATE_CAST = [
  { id: 'sora', name: 'Sora', koName: '소라', role: 'Sharp Architect', vibe: '차분한 구조 설계자', avatarPath: 'mods/chat-layout/avatars/teammate-sora.png', accent: '#ce6c56' },
  { id: 'mina', name: 'Mina', koName: '미나', role: 'Fast Builder', vibe: '속도전 실행가', avatarPath: 'mods/chat-layout/avatars/teammate-mina.png', accent: '#709880' },
  { id: 'yuna', name: 'Yuna', koName: '유나', role: 'Deep Debugger', vibe: '정밀 추적 분석가', avatarPath: 'mods/chat-layout/avatars/teammate-yuna.png', accent: '#3e68b8' },
  { id: 'haeun', name: 'Haeun', koName: '하은', role: 'Visual Craft', vibe: '디테일 UI 장인', avatarPath: 'mods/chat-layout/avatars/teammate-haeun.png', accent: '#c49434' },
  { id: 'taemin', name: 'Taemin', koName: '태민', role: 'Systems Guard', vibe: '안정성 수호자', avatarPath: 'mods/chat-layout/avatars/teammate-taemin.png', accent: '#52728a' },
  { id: 'sion', name: 'Sion', koName: '시온', role: 'Creative Strategist', vibe: '발상 전환 전략가', avatarPath: 'mods/chat-layout/avatars/teammate-sion.png', accent: '#842e3e' },
  { id: 'juno', name: 'Juno', koName: '주노', role: 'Pragmatic Fixer', vibe: '유쾌한 실용 해결사', avatarPath: 'mods/chat-layout/avatars/teammate-juno.png', accent: '#546270' },
  { id: 'leo', name: 'Leo', koName: '레오', role: 'Steady Ops', vibe: '든든한 백엔드 파트너', avatarPath: 'mods/chat-layout/avatars/teammate-leo.png', accent: '#2e5294' },
];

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

export const teammateForKey = (rawKey) => {
  const key = String(rawKey ?? '').trim().toLowerCase();
  if (!key) return TEAMMATE_CAST[0];
  return TEAMMATE_CAST[fnv1a32(key) % TEAMMATE_CAST.length];
};

export const resolveTeammateForSession = (sessionOrPersona, seedOffset = 0) => {
  if (!sessionOrPersona) return TEAMMATE_CAST[0];
  if (typeof sessionOrPersona === 'string') return teammateForKey(sessionOrPersona);
  const addr = String(sessionOrPersona.address || sessionOrPersona.id || '').trim();
  const bare = bareAddr(addr);
  const seed = bare || String(sessionOrPersona.workspace || sessionOrPersona.spaceName || sessionOrPersona.displayName || sessionOrPersona.name || '').trim();
  const baseIdx = seed ? (fnv1a32(seed.toLowerCase()) % TEAMMATE_CAST.length) : 0;
  const off = Number.isInteger(seedOffset) && seedOffset > 0 ? seedOffset : (Number.isInteger(sessionOrPersona.seedOffset) ? sessionOrPersona.seedOffset : 0);
  return TEAMMATE_CAST[(baseIdx + off) % TEAMMATE_CAST.length];
};
