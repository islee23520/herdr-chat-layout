import { sanitizeStatusText } from '../lib/statusline-prefs.js';
import { parseAgyVoiceState } from '../lib/voice-call.js';

const CYCLE_MODE_RE = /\b(accept-edits|plan-mode|auto-approve|default|bypass-permissions)\b/i;

const parseAgyModeAndModel = (rawLine) => {
  const cleaned = sanitizeStatusText(rawLine)
    .replace(/^(?:Press\s+[^·]+?|(?:\?\s*)?for\s+shortcuts|esc\s+to\s+interrupt)\s*/i, '')
    .trim();
  if (!cleaned) return { cycleMode: '', model: '' };
  let cycleMode = '';
  const cm = cleaned.match(CYCLE_MODE_RE);
  if (cm) cycleMode = cm[1].toLowerCase();
  const rest = cleaned
    .replace(CYCLE_MODE_RE, '')
    .replace(/^\s*[·•|/-]+\s*/, '')
    .replace(/\s*[·•|/-]+\s*$/, '')
    .trim();
  const tierM = rest.match(/^(.+?)\s*[·•]\s*(xhigh|high|medium|low)\s*$/i);
  const model = tierM
    ? `${tierM[1].trim()} (${tierM[2].toLowerCase() === 'xhigh' ? 'XHigh' : tierM[2][0].toUpperCase() + tierM[2].slice(1).toLowerCase()})`
    : rest;
  return { cycleMode, model };
};

export const parseAgyScreenFooter = (rawText) => {
  const result = {
    ctxPct: null,
    modeLine: '',
    cycleMode: '',
    agentState: '',
    voiceState: parseAgyVoiceState(rawText),
    quotas: [],
    omoChips: [],
    activeTodo: '',
    liveSubagents: [],
  };
  if (!rawText) return result;
  const tail = rawText.replace(/\r\n/g, '\n').split('\n').slice(-30);

  for (const raw of tail) {
    const line = raw.trim();
    if (!line) continue;

    const ctxM = line.match(/\bctx\s+(\d+(?:\.\d+)?)%/i);
    if (ctxM) result.ctxPct = Number(ctxM[1]);

    const swM = line.match(/^[●○◉▸*•]\s*Swarm\(([^)]+)\)\s*(.*)$/);
    if (swM) {
      result.liveSubagents.push({
        kind: 'swarm',
        name: swM[1].trim(),
        role: 'swarm',
        detail: swM[2].trim().replace(/\s*·\s*alt\+.*$/i, ''),
        status: 'working',
      });
      continue;
    }

    const agM = line.match(/^[●○◉▸*•]\s*Agent\(([^:)]+):\s*([^)]+)\)\s*(.*)$/);
    if (agM) {
      result.liveSubagents.push({
        kind: 'native',
        name: agM[2].trim(),
        role: agM[1].trim(),
        detail: agM[3].trim(),
        status: 'working',
      });
      continue;
    }

    if (/accept-edits|Orchestrator|Gemini\s+\w+|plan-mode/i.test(line) && !line.includes('│') && line.length < 130) {
      const parsed = parseAgyModeAndModel(line);
      if (parsed.cycleMode) result.cycleMode = parsed.cycleMode;
      if (parsed.model) result.modeLine = parsed.model;
    }

    if (/^[●○⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]\s*(READY|WORKING|BLOCKED)\b/i.test(line)) {
      const stM = line.match(/\b(READY|WORKING|BLOCKED)\b/i);
      if (stM) result.agentState = stM[1].toUpperCase();
      for (const seg of line.split('│').slice(1)) {
        for (const sp of seg.split('·').map((s) => s.trim())) {
          const qM = sp.match(/^((?:G|3P)(?:5h|7d)|(?:codex|claude)\s+(?:5h|7d))\s+(\d+)%(?:\s+.*?(\d+[dhm](?:\d+[hm])?))?/i);
          if (qM) result.quotas.push({ label: qM[1].trim(), pct: Number(qM[2]), reset: qM[3] || '' });
        }
      }
      continue;
    }

    if (/^(codex|claude)\s+(5h|7d)\s+\d+%/i.test(line)) {
      for (const qp of line.split('·').map((s) => s.trim())) {
        const qM = qp.match(/^((?:codex|claude)\s+(?:5h|7d))\s+(\d+)%(?:\s+.*?(\d+[dhm](?:\d+[hm])?))?/i);
        if (qM) result.quotas.push({ label: qM[1].trim(), pct: Number(qM[2]), reset: qM[3] || '' });
      }
      continue;
    }

    if (/(\bmem:|\btodo\s+\d+\/\d+|\bgoal\s+\w+|\bplan:|\bdag\s+\d+|\bhc\s+\d+)/i.test(line)) {
      for (const seg of line.split('│').map((s) => s.trim()).filter(Boolean)) {
        if (!result.omoChips.includes(seg)) result.omoChips.push(seg);
      }
      continue;
    }

    if (line.startsWith('▸') && !/Sending to agent/i.test(line)) {
      const t = line.replace(/^▸\s*/, '').trim();
      if (t && !/^[●○]/.test(t)) result.activeTodo = t;
    }
  }
  return result;
};
