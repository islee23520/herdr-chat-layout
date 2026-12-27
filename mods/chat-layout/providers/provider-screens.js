import { stripAnsi } from '../lib/format.js';

const emptyFooter = () => ({
  ctxPct: null,
  modeLine: '',
  cycleMode: '',
  agentState: '',
  quotas: [],
  omoChips: [],
  activeTodo: '',
  liveSubagents: [],
});

export const parseOmoScreenFooter = (rawText) => {
  const result = emptyFooter();
  if (!rawText) return result;
  const tail = stripAnsi(rawText).replace(/\r\n/g, '\n').split('\n').slice(-26);
  for (const raw of tail) {
    const line = raw.trim();
    if (!line) continue;
    const ctxM = line.match(/\bctx\s+(\d+(?:\.\d+)?)%/i)
      || line.match(/(\d+(?:\.\d+)?)%\s*context\b/i)
      || line.match(/\b\d+(?:\.\d+)?[KMG]?\/\d+(?:\.\d+)?[KMG]?\s*\((\d+(?:\.\d+)?)%\)/i);
    if (ctxM) result.ctxPct = Number(ctxM[1]);
    if (
      (/\b(?:WORKING|Running|Thinking)\b/i.test(line) && /^[●○⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏─━]/.test(line))
      || /esc to interrupt/i.test(line)
    ) {
      result.agentState = 'WORKING';
    } else if (/^[●○]\s*READY\b/i.test(line)) {
      result.agentState = 'READY';
    } else if (/^[●○]\s*BLOCKED\b/i.test(line)) {
      result.agentState = 'BLOCKED';
    }
    const modeM = line.match(/\b(gpt-[\w.-]+|claude-[\w.-]+|gemini-[\w.-]+|glm-[\w.-]+)(?:\s*[:·•\s]\s*(low|medium|high|xhigh|max|minimal))?/i);
    if (modeM && line.length < 220) {
      result.modeLine = modeM[1];
      if (modeM[2]) result.cycleMode = modeM[2].toLowerCase();
    }
    if (!result.cycleMode && /\bplan\s*mode\b/i.test(line)) {
      result.cycleMode = 'plan';
    }
    for (const seg of line.split(/[│·]/).map((s) => s.trim())) {
      const qM = seg.match(/^((?:G|3P)(?:5h|7d)|(?:codex|claude)\s+(?:5h|7d))\s+(\d+)%(?:\s+.*?(\d+[dhm](?:\d+[hm])?))?/i);
      if (qM && !result.quotas.some((q) => q.label === qM[1].trim())) {
        result.quotas.push({ label: qM[1].trim(), pct: Number(qM[2]), reset: qM[3] || '' });
      }
      if (/(\bmem:|\btodo\s+\d+\/\d+|\bgoal\s+\w+|\bplan:|\bdag\s+\d+|\bhc\s+\d+)/i.test(seg) && !result.omoChips.includes(seg)) {
        result.omoChips.push(seg);
      }
    }
    if (/^[▸•]\s+\S/.test(line) && !/Sending to agent/i.test(line) && line.length < 120) {
      result.activeTodo = line.replace(/^[▸•]\s*/, '').trim();
    }
  }
  return result;
};

export const parseCodexScreenFooter = (rawText) => {
  const result = emptyFooter();
  if (!rawText) return result;
  const tail = stripAnsi(rawText).replace(/\r\n/g, '\n').split('\n').slice(-26);
  for (const raw of tail) {
    const line = raw.trim();
    if (!line) continue;
    const leftM = line.match(/(\d+(?:\.\d+)?)%\s*context\s*left/i);
    if (leftM) result.ctxPct = Math.max(0, Math.min(100, Math.round((100 - Number(leftM[1])) * 10) / 10));
    else {
      const ctxM = line.match(/\bctx\s+(\d+(?:\.\d+)?)%/i) || line.match(/\bcontext\s+(\d+(?:\.\d+)?)%\s*used\b/i);
      if (ctxM) result.ctxPct = Number(ctxM[1]);
    }
    if (/esc to interrupt/i.test(line) || /^[•●⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]\s*Working\b/i.test(line)) {
      result.agentState = 'WORKING';
    }
    const modelM = line.match(/\b(gpt-[\w.-]+)(?:\s*[:·•\s]\s*(low|medium|high|xhigh|minimal))?/i);
    if (modelM && line.length < 200) {
      result.modeLine = modelM[1];
      if (modelM[2]) result.cycleMode = modelM[2].toLowerCase();
    }
    if (!result.cycleMode && /\bplan\s*mode\b/i.test(line)) {
      result.cycleMode = 'plan';
    } else if (!result.cycleMode && /\b(low|medium|high|xhigh)\b/i.test(line) && /context\s*left|shift\+tab/i.test(line)) {
      const effM = line.match(/\b(low|medium|high|xhigh)\b/i);
      if (effM) result.cycleMode = effM[1].toLowerCase();
    }
    for (const seg of line.split(/[│·]/).map((s) => s.trim())) {
      const qM = seg.match(/^(codex\s+(?:5h|7d))\s+(\d+)%(?:\s+.*?(\d+[dhm](?:\d+[hm])?))?/i);
      if (qM && !result.quotas.some((q) => q.label === qM[1].trim())) {
        result.quotas.push({ label: qM[1].trim(), pct: Number(qM[2]), reset: qM[3] || '' });
      }
    }
    if (/^[▸•]\s+(?:Working|Running|Exploring|Editing|Thinking)\b/i.test(line)) {
      result.activeTodo = line.replace(/^[▸•]\s*/, '').replace(/\s*\(esc to interrupt\)\s*$/i, '').trim();
    }
  }
  return result;
};
