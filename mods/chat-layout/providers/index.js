import { appHome, checking, exec, readTextFile } from 'herdr';
import { resolveTargetMachine } from '../lib/channels.js';
import { resolveFileProbeCwd } from '../lib/file-mentions.js';
import { tryGonowdChatRead } from '../lib/gonowd-bridge.js';
import { execPythonProbe, parseProbeJson, providerDir } from '../lib/py-transport.js';
import { parseAgyScreenFooter } from './agy-screen.js';
import { parseCodexScreenFooter, parseOmoScreenFooter } from './provider-screens.js';

const scriptCache = new Map();
const pinnedConvBySession = new Map();

export const runRemotePy = async (src, args, machine = null, timeout = 10000, scriptPath = '') =>
  execPythonProbe({ exec, scriptPath: !machine ? scriptPath : '', source: src, args, machine, timeout, appHomePath: appHome() });

export const detectProvider = (target) => {
  if (!target || target.isRoom || target.isDori) return 'generic';
  const key = String(target.program?.key || '').toLowerCase();
  const name = String(target.program?.name || target.name || '').toLowerCase();
  const title = String(target.title || '').toLowerCase();
  const app = String(target.app || target.statusApp || '').toLowerCase();
  const where = String(target.where || '').toLowerCase();
  const agent = String(target.tmAgent || '').toLowerCase();
  const tmpl = String(target.tmTemplate || '').toLowerCase();
  const hay = `${key} ${app} ${agent} ${tmpl} ${name} ${title} ${where}`;
  if (key === 'agy' || key === 'antigravity' || app === 'antigravity' || agent === 'antigravity' || tmpl.startsWith('agy') || hay.includes('antigravity')) return 'agy';
  if (key === 'codex' || app === 'codex' || agent === 'codex' || tmpl.startsWith('codex') || hay.includes('codex')) return 'codex';
  if (key === 'omo' || key === 'omp' || key === 'senpi' || app === 'omo' || app === 'omp' || app === 'senpi' || app === 'pi' || agent === 'omo' || agent === 'omp' || tmpl.startsWith('omo') || name === 'omo' || /\bomo\b|omo-ai/.test(hay)) return 'omo';
  if (key === 'claude' || key === 'claude-code' || app === 'claude' || app === 'claude-code' || agent === 'claude' || tmpl.startsWith('claude') || name.includes('claude')) return 'claude';
  return 'generic';
};

export const parseScreenFooter = (provider, rawScreenText) => {
  if (provider === 'agy') return parseAgyScreenFooter(rawScreenText);
  if (provider === 'codex') return parseCodexScreenFooter(rawScreenText);
  if (provider === 'omo') return parseOmoScreenFooter(rawScreenText);
  return {
    ctxPct: null,
    modeLine: '',
    cycleMode: '',
    agentState: '',
    quotas: [],
    omoChips: [],
    activeTodo: '',
    liveSubagents: [],
  };
};

const loadProbeScript = async (provider) => {
  if (scriptCache.has(provider)) return scriptCache.get(provider);
  const dir = providerDir(appHome);
  let src = await readTextFile(`${dir}/${provider}_probe.py`);
  if (src && provider === 'agy') {
    const disc = await readTextFile(`${dir}/agy_discover.py`);
    const subHelper = await readTextFile(`${dir}/agy_subagents.py`);
    const helper = await readTextFile(`${dir}/agy_transcript.py`);
    const swarm = await readTextFile(`${dir}/agy_swarm.py`);
    if (helper) {
      const stripImports = (s) => s
        .replace(/^sys\.path\.insert\(.*$/gm, '')
        .replace(/^from agy_(?:discover|subagents|transcript|swarm) import .*$/gm, '');
      src = `${disc || ''}\nreal = real_path\n${subHelper || ''}\n${stripImports(helper)}\n${swarm || ''}\n${stripImports(src)}`;
    }
  } else if (src && (provider === 'omo' || provider === 'codex')) {
    const mod = `${provider}_transcript`;
    const common = await readTextFile(`${dir}/probe_common.py`);
    const helper = await readTextFile(`${dir}/${mod}.py`);
    if (helper) {
      const strip = (s) => s
        .replace(/^sys\.path\.insert\(.*$/gm, '')
        .replace(new RegExp(`^from (?:probe_common|${mod}) import (?:\\([\\s\\S]*?\\)|[^\\n]+)$`, 'gm'), '');
      src = `${common || ''}\n${strip(helper)}\n${strip(src)}`;
    }
  }
  if (src) scriptCache.set(provider, src);
  return src;
};

const UUID_RE = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const SAFE_SID_RE = /^[a-z0-9][a-z0-9._-]{2,80}$/i;
const extractResumeId = (argv) => {
  if (!Array.isArray(argv)) return '';
  for (let i = 0; i < argv.length; i += 1) {
    const a = String(argv[i] || '').trim();
    const sidEq = /^--session-id=(.+)$/i.exec(a);
    if (sidEq && SAFE_SID_RE.test(sidEq[1].trim())) return sidEq[1].trim().toLowerCase();
    if (/^--session-id$/i.test(a) && SAFE_SID_RE.test(String(argv[i + 1] || '').trim())) return String(argv[i + 1]).trim().toLowerCase();
    const eq = /^(?:--resume|--conversation|-r)=(.+)$/i.exec(a);
    if (eq && UUID_RE.test(eq[1].trim())) return eq[1].trim().toLowerCase();
    if (/^(?:--resume|--conversation|-r)$/i.test(a) && UUID_RE.test(String(argv[i + 1] || '').trim())) return String(argv[i + 1]).trim().toLowerCase();
    if (a.toLowerCase() === 'resume') {
      const cand = String(argv[i + 1] === '--all' ? argv[i + 2] : argv[i + 1] || '').trim();
      if (UUID_RE.test(cand)) return cand.toLowerCase();
    }
  }
  return '';
};
const extractSessionDir = (argv) => {
  if (!Array.isArray(argv)) return '';
  for (let i = 0; i < argv.length; i += 1) {
    const a = String(argv[i] || '').trim();
    const eq = /^--session-dir=(.+)$/i.exec(a);
    if (eq && eq[1].trim()) return eq[1].trim();
    if (/^--session-dir$/i.test(a) && String(argv[i + 1] || '').trim()) return String(argv[i + 1]).trim();
  }
  return '';
};

const extractScreenHint = (rawScreenText) => {
  const raw = String(rawScreenText || '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');
  if (!raw.trim()) return '';
  const skip = /^(?:[─━═│┌┐└┘├┤┬┴┼▀▄█░▒▓\s>❯$#•·*+\-=~|⚠⎿⚡▸▶◌●○⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏↓↑?↳]+|\.\.\.\s*\(\d+\s+(?:earlier|later)\s+tasks?\)|\[hc\]|Antigravity(?:\s+CLI)?|Gemini\s|Claude\s|GPT-|Codex|OpenAI|Google AI|Statusline|Full logs at|command failed:|exit status\s+\d|Used\s+\d+\s+tools?|Used\s+[A-Z]\w+\s*\(|Ran\s+\d+\s+commands?|Thought\s+for\s|Spawned\s+\d+|Swarm\(|Agent\(|READY\b|WORKING\b|BLOCKED\b|IDLE\b|ctrl\+|alt\+|shift\+|esc\s|Type\s|Ask\s|Try\s|Use\s|Press\s|Tip:|Todo$|Welcome|MCP|accept-edits|Ctx\s+\d|G5h\s|G7d\s|3P\d|codex\s+7d|claude\s+7d|mem:|dag\s+\d|goal\s+G\d|todo\s+\d|ultrawork|\/(?:help|plan|goal|boost|compact|resume|model|clear))/i;
  const chromeSub = /(?:⚠|⎿|↳|Statusline|exit status \d|ctrl\+o to expand|for shortcuts|accept-edits|kibitz:|\[hc\] only its screen|esc to interrupt|Pursuing goal|category:|tok\/s|\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b)/i;
  const pathLike = /(?:^~?\/(?:home|Users|tmp|var|opt|usr|etc)\/|[A-Za-z]:\\|https?:\/\/)/;
  const lines = raw.split(/\r?\n/)
    .map((s) => s.replace(/^[│┃\s•·>❯]+/, '').replace(/^\[[✓•xX ]\]\s+/, '').trim())
    .filter((s) => s.length >= 12 && s.length <= 90 && !skip.test(s) && !chromeSub.test(s) && !pathLike.test(s) && /[A-Za-z가-힣]{4}/.test(s));
  const picked = [];
  for (let i = lines.length - 1; i >= 0 && picked.length < 6; i -= 1) {
    const clean = lines[i].slice(0, 56).trim();
    if (clean.length >= 12 && !picked.includes(clean)) picked.push(clean);
  }
  if (picked.length === 0) return '__BLANK__';
  return picked.join('\n');
};

const runProbeScript = async (provider, target, rawScreenText = '') => {
  if (checking() || !target?.address) return null;
  if (provider !== 'agy' && provider !== 'codex' && provider !== 'omo') return null;
  const machine = resolveTargetMachine(target);
  const scriptPath = !machine ? `${providerDir(appHome)}/${provider}_probe.py` : '';
  const src = machine ? await loadProbeScript(provider) : '';
  if (!scriptPath && !src) return null;
  const cwd = target.cwd || '';
  const bareAddr = target.address.includes('/') ? target.address.split('/').slice(1).join('/') : target.address;
  const fgPid = target.fgPid ? String(target.fgPid) : '';
  const createdMs = target.createdMs ? String(target.createdMs) : '';
  const spaceHint = String(target.spaceName || '').trim();
  const screenHint = extractScreenHint(rawScreenText);
  const pinKey = `${target.address}|${provider}|${fgPid}|${createdMs}`;
  const resumeId = extractResumeId(target.fgArgv) || pinnedConvBySession.get(pinKey) || '';
  const titleHint = String(target.statusTitle || target.title || '').trim();
  const sessionDir = extractSessionDir(target.fgArgv);
  const args = [cwd, bareAddr, fgPid, createdMs, spaceHint, screenHint, resumeId, titleHint, sessionDir];
  const res = await runRemotePy(src, args, machine, 10000, scriptPath);
  const parsed = parseProbeJson(res?.stdout);
  if (parsed?.convId && (parsed.convSource === 'omo_session' || parsed.convSource === 'codex_rollout' || parsed.turns?.length > 0)) {
    pinnedConvBySession.set(pinKey, String(parsed.convId));
    if (pinnedConvBySession.size > 64) pinnedConvBySession.delete(pinnedConvBySession.keys().next().value);
  }
  return parsed;
};

export const mergeProviderState = (provider, probe, rawScreenText, liveHcChildren) => {
  const screen = parseScreenFooter(provider, rawScreenText);
  const base = probe || {
    provider,
    convId: '',
    model: '',
    agentState: '',
    cycleMode: '',
    ctxPct: null,
    quotas: [],
    keywords: [],
    ulwArmed: false,
    mem: null,
    goal: null,
    plan: null,
    dags: [],
    todos: [],
    todoDone: 0,
    todoTotal: 0,
    hcLanes: [],
    recentSubagents: [],
    turns: [],
    artifacts: [],
    swarm: null,
  };
  const hcMap = new Map();
  for (const ln of base.hcLanes || []) {
    if (ln?.address) hcMap.set(ln.address, ln);
  }
  for (const ch of liveHcChildren || []) {
    if (ch?.address && !hcMap.has(ch.address)) {
      hcMap.set(ch.address, {
        kind: 'hc',
        address: ch.address,
        name: ch.name || ch.address,
        model: ch.program?.name || '',
        category: 'sub-terminal',
        status: ch.status || 'idle',
        detail: ch.title || '',
      });
    }
  }
  return {
    ...base,
    provider,
    resolvedCwd: base.resolvedCwd || '',
    model: base.model || screen.modeLine || '',
    cycleMode: base.cycleMode || screen.cycleMode || '',
    approvalPolicy: base.approvalPolicy || '',
    agentState: screen.agentState || base.agentState || '',
    ctxPct: screen.ctxPct != null ? screen.ctxPct : base.ctxPct,
    quotas: base.quotas?.length ? base.quotas : screen.quotas,
    screen,
    liveSubagents: screen.liveSubagents || [],
    hcLanes: Array.from(hcMap.values()),
    activeTodoPreview:
      (base.todos || []).find((x) => x.status === 'in_progress')?.title
      || screen.activeTodo
      || (base.todos || []).find((x) => x.status === 'pending')?.title
      || '',
  };
};

export const probeProvider = async (target, rawScreenText, liveHcChildren) => {
  const provider = detectProvider(target);
  const gn = target?.address ? await tryGonowdChatRead(target.address) : { ok: false };
  if (gn.ok && gn.data?.usingNative && Array.isArray(gn.data.turns) && gn.data.turns.length > 0) {
    return mergeProviderState(provider, { provider, turns: gn.data.turns, pendingPrompt: gn.data.pendingPrompt || null, ...(gn.data.footer || {}) }, gn.data.rawScreen || rawScreenText, liveHcChildren);
  }
  const probe = await runProbeScript(provider, target, rawScreenText);
  return mergeProviderState(provider, probe, rawScreenText, liveHcChildren);
};

export const probeSlashCommands = async (target, providerOverride, nativeCwd = '') => {
  if (checking() || !target?.address) return [];
  const provider = providerOverride || detectProvider(target);
  if (provider === 'generic') return [];
  const cwd = resolveFileProbeCwd(target, '', nativeCwd);
  const machine = resolveTargetMachine(target);
  const dir = providerDir(appHome);
  const scriptPath = !machine ? `${dir}/slash_probe.py` : '';
  let src = machine ? scriptCache.get('slash') : '';
  if (machine && !src) {
    src = await readTextFile(`${dir}/slash_probe.py`);
    if (src) scriptCache.set('slash', src);
  }
  if (!scriptPath && !src) return [];
  const parsed = parseProbeJson((await runRemotePy(src, [provider, cwd], machine, 10000, scriptPath))?.stdout);
  return Array.isArray(parsed?.commands) ? parsed.commands : [];
};

export const probeWorkspaceFiles = async (target, fallbackCwd = '', nativeCwd = '') => {
  if (checking()) return [];
  const cwd = resolveFileProbeCwd(target, fallbackCwd, nativeCwd);
  const machine = target?.isDori ? null : resolveTargetMachine(target);
  const dir = providerDir(appHome);
  const scriptPath = !machine ? `${dir}/file_probe.py` : '';
  let src = machine ? scriptCache.get('files') : '';
  if (machine && !src) {
    src = await readTextFile(`${dir}/file_probe.py`);
    if (src) scriptCache.set('files', src);
  }
  if (!scriptPath && !src) return [];
  const parsed = parseProbeJson((await runRemotePy(src, [cwd], machine, 8000, scriptPath))?.stdout);
  return Array.isArray(parsed?.files) ? parsed.files : [];
};
