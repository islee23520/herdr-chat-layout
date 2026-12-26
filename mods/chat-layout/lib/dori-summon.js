import { nowHHMM } from './format.js';

const MAX_SUMMON_TURNS = 24;

export const parseDoriSummonCommand = (rawText, doriInfo = null) => {
  const text = String(rawText ?? '').trim();
  if (!text.startsWith('@')) return null;
  const m = text.match(/^@([^\s@]+)(?:\s+([\s\S]+))?$/);
  if (!m) return null;
  const handle = String(m[1] || '').trim();
  const prompt = String(m[2] || '').trim();
  if (!handle || !prompt) return null;
  const low = handle.toLowerCase();
  const custom = String(doriInfo?.name || doriInfo?.label || '').trim().toLowerCase().replace(/\s+/g, '');
  const matches = low === 'dori' || low === '도리' || low === '고나우' || low === 'gonow' || low === 'direct' || (Boolean(custom) && low === custom);
  if (!matches) return null;
  return { handle, prompt };
};

export const buildDoriSummonBridgeText = ({ target, prompt, turns = [] }) => {
  const scope = [target?.spaceName || target?.workspace || target?.name || target?.address || '', target?.machine || ''].filter(Boolean).join(' · ');
  const recent = (Array.isArray(turns) ? turns : []).slice(-4)
    .map((tn) => {
      const txt = String(tn?.text || '').trim().replace(/\s+/g, ' ');
      if (!txt) return '';
      return `${tn.role === 'user' ? 'User' : 'Agent'}: ${txt.slice(0, 140)}`;
    })
    .filter(Boolean)
    .join(' | ');
  const lines = [`[세션 합류 · ${scope || 'session'}]`];
  if (recent) lines.push(`최근 맥락: ${recent.slice(0, 420)}`);
  lines.push(`요청: ${String(prompt || '').trim()}`);
  return lines.join('\n');
};

export const appendDoriSummonTurn = (view, sessionAddr, turn) => {
  if (!view || !sessionAddr || !turn) return;
  if (!(view.doriSummonTurns instanceof Map)) view.doriSummonTurns = new Map();
  const prev = view.doriSummonTurns.get(sessionAddr) || [];
  const next = [...prev, { ...turn, at: turn.at || nowHHMM(), source: 'dori-summon' }].slice(-MAX_SUMMON_TURNS);
  view.doriSummonTurns.set(sessionAddr, next);
};

export const getDoriSummonTurns = (view, sessionAddr) => {
  if (!view || !sessionAddr || !(view.doriSummonTurns instanceof Map)) return [];
  return view.doriSummonTurns.get(sessionAddr) || [];
};

export const dispatchDoriSummon = ({ view, target, doriInfo, text, files, summon, cx, sendDoriMessage, exec, hc }) => {
  const doriName = String(doriInfo?.name || 'Direct Bot');
  appendDoriSummonTurn(view, target.address, { role: 'user', text, sender: 'You' });
  view.sending = true;
  cx.notify();
  view.scrollToBottom(cx, true);
  const recentTurns = view.transcripts?.get?.(target.address)?.turns || [];
  const bridged = buildDoriSummonBridgeText({ target, prompt: summon.prompt, turns: recentTurns });
  cx.spawn(async (ncx) => {
    try {
      const res = await sendDoriMessage(doriInfo, bridged, files, { exec, hc }, null);
      appendDoriSummonTurn(view, target.address, {
        role: 'agent',
        sender: doriName,
        text: res?.ok
          ? (String(res.reply || '').trim() || `${doriName}에게 현재 세션 맥락과 함께 전달했습니다. 다이렉트에서도 이어서 확인할 수 있습니다.`)
          : `호출 전달 실패: ${res?.error || 'Direct Bot 응답 없음'}`,
      });
    } finally {
      view.sending = false;
      ncx.notify();
      view.scrollToBottom(ncx, true);
    }
  });
};
