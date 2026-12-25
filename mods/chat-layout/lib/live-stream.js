import { stripAnsi } from './format.js';
import { stripTuiFooter } from './transcript.js';

const SPINNER_RE = /^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏⣷⣯⣟⡿⢿⣻⣽⣾●○◉▸•]\s*/;
const NOISE_RE = /^(?:└\s*Tip:|Press\s+.*|\[hc\]|esc to (?:cancel|interrupt)|accept-edits|ctrl\+o|shift\+tab|\d+%\s+context\s+left|[●○◉▸•]\s*(?:Swarm|Agent)\(|[↓↑]\s*\d+\s+more\b)/i;
const SWARM_TRAY_RE = /\balt\+s\s+board\b|\balt\+x\s+dismiss\b/i;
const RULE_RE = /^[─━═┄┈\-_]{8,}$/;

const normalizeActionLine = (line) =>
  line.replace(SPINNER_RE, '').replace(/\s*\(ctrl\+o to expand\)\s*$/i, '').trim();

export const extractLiveActivity = (rawScreen, lastCommittedAgentText = '') => {
  const empty = { thought: '', running: '', actions: [], streamingText: '', hasActivity: false };
  if (!rawScreen) return empty;
  const rawLines = stripAnsi(rawScreen).replace(/\r\n/g, '\n').split('\n').map((l) => l.replace(/\s+$/, ''));
  const lines = stripTuiFooter(rawLines);
  if (!lines.length) return empty;

  let start = Math.max(0, lines.length - 42);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const prevBlankOrRule = i === 0 || !lines[i - 1].trim() || RULE_RE.test(lines[i - 1].trim());
    if (prevBlankOrRule && /^[>❯›]\s+\S/.test(lines[i])) {
      start = i + 1;
      break;
    }
  }

  const tail = lines.slice(start);
  let thought = '';
  let running = '';
  const actions = [];
  const prose = [];
  const committed = String(lastCommittedAgentText || '').trim();

  for (const raw of tail) {
    const s = raw.trim();
    if (!s || RULE_RE.test(s) || NOISE_RE.test(s) || SWARM_TRAY_RE.test(s)) continue;
    if (/^[○●◉•]\s*Thought\b/i.test(s) || /^Thought for\b/i.test(s) || /^[•●]\s*Thinking\b/i.test(s)) {
      thought = normalizeActionLine(s);
      continue;
    }
    if (/^[○•⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏⣷⣯⣟⡿⢿⣻⣽⣾]\s*(?:Running|Reading|Writing|Editing|Searching|Thinking|Calling|Waiting|Working|Loading)\b/i.test(s)
      || /^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏⣷⣯⣟⡿⢿⣻⣽⣾]\s+/.test(s)) {
      running = normalizeActionLine(s);
      continue;
    }
    if (/^…\s*\d+\s+more\s+actions/i.test(s)) {
      actions.push(s);
      continue;
    }
    if (/^[●◉•]\s+(?:Ran|Explored|Edited|Wrote|Created|Deleted|Searched|Read|Called|Used|Opened|Listed|Checked|Updated|Found|Spawned)\b/i.test(s)) {
      actions.push(normalizeActionLine(s));
      continue;
    }
    if (/^[●○]\s*$/.test(s)) continue;
    const clean = raw.startsWith('  ') ? raw.slice(2) : raw;
    if (!committed || (!committed.includes(s) && s.length > 2)) {
      prose.push(clean);
    }
  }

  while (prose.length > 0 && !prose[0].trim()) prose.shift();
  while (prose.length > 0 && !prose[prose.length - 1].trim()) prose.pop();
  const dedupActions = actions.slice(-16);
  const streamingText = prose.slice(-24).join('\n').trim();
  const hasActivity = Boolean(thought || running || dedupActions.length || streamingText);
  return { thought, running, actions: dedupActions, streamingText, hasActivity };
};
