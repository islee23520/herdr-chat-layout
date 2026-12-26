import { bareAddr } from './format.js';
import { resolveSessionPersona } from './personas.js';
import { resolveTeammateForSession } from './teammate-avatars.js';

export const resolvePaneLabel = (session, personaStore = null, dutyMap = null) => {
  const persona = resolveSessionPersona(session, personaStore, null, null, dutyMap);
  const tm = resolveTeammateForSession(persona);
  const name = persona?.isCustom
    ? (persona.displayName || session?.name || bareAddr(session?.address) || 'Agent')
    : (tm?.name || persona?.displayName || session?.name || bareAddr(session?.address) || 'Agent');
  const role = persona?.role && persona.role !== name ? persona.role : (tm?.role || persona?.runtime || '');
  return { persona, tm, name, role };
};

export const summarizeMultiPaneMeta = (mainSessions = [], personaStore = null, dutyMap = null) => {
  const list = Array.isArray(mainSessions) ? mainSessions.filter(Boolean) : [];
  if (list.length === 0) return '';
  const names = [];
  let working = 0;
  let blocked = 0;
  for (const s of list) {
    const { name } = resolvePaneLabel(s, personaStore, dutyMap);
    if (name && !names.includes(name)) names.push(name);
    if (s.status === 'working') working += 1;
    else if (s.status === 'blocked') blocked += 1;
  }
  const head = names.length <= 2
    ? names.join(', ')
    : `${names.slice(0, 2).join(', ')} 외 ${names.length - 2}명`;
  const stateNote = blocked > 0 ? `대기 ${blocked}` : (working > 0 ? `작업 ${working}` : `${list.length} 페인`);
  return [head, stateNote].filter(Boolean).join(' · ');
};
