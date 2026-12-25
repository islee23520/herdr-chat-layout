const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const validId = id => typeof id === 'string' && uuid.test(id);
const local = (tm) => /^t[0-9a-z]+$/.test(tm.address) && !tm.machine;
const keyOf = (tm) => tm.address + '-' + tm.created_ms;
const executable = (path) => String(path || '').split(/[\\/]/).pop().toLowerCase().replace(/\.(exe|cmd|bat)$/, '');

function identify(tm) {
  for (const argv of [tm.argv, tm.foreground?.argv]) {
    if (!Array.isArray(argv)) continue;
    const provider = executable(argv[0]);
    if (!['claude', 'codex'].includes(provider)) continue;
    // Only parse CLI options, never text from a task, terminal screen or shell script.
    let id = '';
    if (provider === 'codex' && argv[1] === 'resume') id = argv[2] === '--all' ? argv[3] : argv[2];
    if (provider === 'claude' && ['--resume', '-r', '--session-id'].includes(argv[1]) && !argv.includes('--fork-session')) id = argv[2];
    return { provider, id: validId(id) ? id.toLowerCase() : '' };
  }
  const app = tm.report?.app || tm.program?.key || tm.template || '';
  const provider = /^(claude|codex)(?:-|$)/.exec(app)?.[1];
  return provider ? { provider, id: '' } : null;
}

export function updateHistory(saved, terminals, now = Date.now()) {
  const entries = new Map(saved.map(row => [row.key, row]));
  const seen = new Set();
  for (const tm of terminals) {
    if (!local(tm) || !tm.created_ms) continue;
    const key = keyOf(tm), old = entries.get(key);
    const info = identify(tm);
    if (!old && !info) continue;
    seen.add(key);
    const state = tm.state === 'live' ? 'live' : tm.state === 'finished' ? 'finished' : 'missing';
    const reason = state === 'finished' ? String(tm.reason || 'exit') +
      (tm.exit_code == null ? '' : ' (' + tm.exit_code + ')') : '';
    entries.set(key, {
      key, address: tm.address, provider: info?.provider || old.provider,
      id: info?.id || (old?.provider === (info?.provider || old?.provider) ? old?.id : '') || '', name: tm.name || old?.name || tm.address,
      cwd: tm.cwd || old?.cwd || '', created: tm.created_ms, state, reason,
      changed: tm.finished_ms || (old?.state === state ? old.changed : now),
    });
  }
  for (const [key, row] of entries) {
    if (!seen.has(key) && row.state === 'live') entries.set(key, { ...row, state: 'missing', changed: now });
  }
  return [...entries.values()].sort((a,b) => b.changed - a.changed || b.created - a.created).slice(0, 100);
}

export function resumeArgs(row, cwd, history, binary) {
  if (!validId(row.id) || !['claude', 'codex'].includes(row.provider)) throw Error('세션 ID를 확인하세요.');
  if (!/^(?:[a-z]:[\\/]|\/)/i.test(cwd) || /[\r\n\0]/.test(cwd)) throw Error('작업 폴더를 선택하세요.');
  if (row.state === 'live' || history.some(other => other.state === 'live' && other.provider === row.provider && other.id === row.id))
    throw Error('이미 실행 중인 세션입니다.');
  // A bare "claude" or "codex" can be an HC template: it would send the flags as a prompt.
  if (!/^(?:[a-z]:[\\/]|\/)/i.test(binary) || executable(binary) !== row.provider) throw Error('CLI 경로를 확인하세요.');
  const args = row.provider === 'codex' ? [binary, 'resume', '--all', row.id, '-C', cwd] : [binary, '--resume', row.id];
  return ['run', '--json', '--bg', '--keep', '--no-parent', '--name', 'resume-' + row.id.slice(0, 18), '--cwd', cwd, '--', ...args];
}

// The HC run response can arrive before Herdr receives the terminal event.
// Keep the dialog alive until Herdr can attach the new terminal.
export async function waitForTerminal(address, list, delay) {
  for (let attempt = 0; attempt < 80; attempt++) {
    const tm = list().find(item => item.address === address);
    if (tm?.state === 'live') return;
    if (tm?.state === 'finished') throw Error(address + ' 실행이 종료되었습니다. 세션 기록을 확인하세요.');
    await delay(100);
  }
  throw Error(address + ' 연결 대기 시간이 지났습니다. 세션 기록에서 실행 상태를 확인하세요.');
}

// Only accept the disconnected CLI footer, never a command in conversation text.
export function codexReconnectId(text) {
  const lines = String(text || '').trim().split(/\r?\n/).map(s => s.trim());
  const usage = /^Token usage: total=[\d,]+/;
  const disconnected = lines.length === 4 && lines[0] === 'Disconnected. No turn is running.' &&
    lines[1] === 'To reconnect, run:' && usage.test(lines[3]);
  const ended = usage.test(lines[0]) && lines[1] === 'To continue this session, run:' &&
    (lines.length === 3 || (lines.length === 4 && lines[3].startsWith('Or run codex resume --all and select ')));
  if (!disconnected && !ended) return '';
  const id = /^codex resume (\S+)$/.exec(lines[2])?.[1];
  return validId(id) ? id.toLowerCase() : '';
}

export async function lookupCodexId(row, hc, candidates) {
  if (row.provider !== 'codex' || row.state !== 'finished' || row.id || !row.cwd) return '';
  const info = await hc(['get', row.address, '--json']);
  if (info.code !== 0) return '';
  const tm = JSON.parse(info.stdout);
  if (tm.created_ms !== row.created || tm.state !== 'finished' || tm.exit_code !== 0) return '';
  const result = await hc(['read', row.address, '--json']);
  if (result.code !== 0) return '';
  const screen = JSON.parse(result.stdout);
  const id = screen.complete && codexReconnectId(screen.text);
  if (!id) return '';
  // Check the UUID against the provider's own local metadata for this folder.
  const entries = await candidates('codex', row.cwd);
  return entries.some(entry => entry.id === id) ? id : '';
}

// A shared Codex app server can own several thread locks. Match the individual
// CLI launch, never the server PID or the most recently updated transcript.
export function uniqueLaunchId(row, matches, history) {
  if (row.id || !row.cwd || !Array.isArray(matches) || matches.length !== 1) return '';
  const id = matches[0].id;
  if (!validId(id)) return '';
  const normalize = path => /^[a-z]:/i.test(path) ? path.replace(/\\/g, '/').toLowerCase() : path;
  const conflict = history.some(other => other.key !== row.key && other.provider === row.provider &&
    (other.id === id || (normalize(other.cwd) === normalize(row.cwd) &&
      Math.abs(other.created - row.created) <= 15000)));
  return conflict ? '' : id.toLowerCase();
}

// Keep slow machines from stacking duplicate history jobs on successive ticks.
// The foreground resume action is independent of this background limit.
export function historyJobs(limit = 2) {
  const active = new Set();
  return (cx, key, work) => {
    if (active.size >= limit || active.has(key)) return false;
    active.add(key);
    cx.spawn(async () => {
      try { await work(); }
      finally { active.delete(key); }
    });
    return true;
  };
}
