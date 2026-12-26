export const SHORTCUTS_KEY = 'chat-layout:shortcuts';

export const SHORTCUT_DEFS = [
  { id: 'chat-layout.send', label: '메시지 전송 (변경 시 Enter는 줄바꿈)', composerAction: 'chat_layout_send', defaults: ['enter'], sendAction: true, composerOnly: true },
  { id: 'chat-layout.cycle-mode', label: '작업 · 권한 모드 전환 (Herdr Shift+Tab)', composerAction: 'chat_layout_cycle_mode', defaults: ['shift-tab'], composerOnly: true },
  { id: 'chat-layout.resume', label: '이전 세션 이어가기 (Resume)', composerAction: 'chat_layout_resume', defaults: ['ctrl-shift-r'], composerOnly: true },
  { id: 'chat-layout.latest', label: '최신 메시지로 이동', composerAction: 'chat_layout_latest', defaults: ['ctrl-shift-down'], composerOnly: true },
  { id: 'chat-layout.new-chat', label: '새 세션 · 런처 열기', composerAction: 'chat_layout_new_chat', defaults: ['ctrl-alt-n'], composerOnly: true },
  { id: 'chat-layout.toggle-thread', label: '채팅 / 터미널 전환', composerAction: 'chat_layout_toggle_thread', defaults: ['ctrl-shift-\\', 'ctrl-shift-|', 'ctrl-|', 'ctrl-shift-bar', 'ctrl-bar', 'ctrl-shift-backslash'] },
  { id: 'chat-layout.agent-prev', label: '이전 에이전트로 이동', composerAction: 'chat_layout_agent_prev', defaults: ['alt-shift-up'] },
  { id: 'chat-layout.agent-next', label: '다음 에이전트로 이동', composerAction: 'chat_layout_agent_next', defaults: ['alt-shift-down'] },
  { id: 'chat-layout.space-prev', label: '이전 워크스페이스', composerAction: 'chat_layout_space_prev', defaults: ['ctrl-shift-pageup'] },
  { id: 'chat-layout.space-next', label: '다음 워크스페이스', composerAction: 'chat_layout_space_next', defaults: ['ctrl-shift-pagedown'] },
  { id: 'chat-layout.tab-prev', label: '이전 탭', composerAction: 'chat_layout_tab_prev', defaults: ['alt-[', 'ctrl-shift-tab'] },
  { id: 'chat-layout.tab-next', label: '다음 탭', composerAction: 'chat_layout_tab_next', defaults: ['alt-]', 'ctrl-tab'] },
  { id: 'chat-layout.focus-input', label: '채팅 입력창 포커스', composerAction: null, defaults: ['ctrl-shift-i'] },
  { id: 'chat-layout.voice-toggle', label: '음성 입력 시작 / 중지 (F5)', composerAction: 'chat_layout_voice_toggle', defaults: ['alt-v'] },
  { id: 'chat-layout.voice-call', label: '음성 통화 모드 시작 / 종료 (F6)', composerAction: 'chat_layout_voice_call', defaults: ['alt-shift-v'] },
  { id: 'chat-layout.move-to', label: '탭 / 패널 이동 (Move to)', composerAction: 'chat_layout_move_to', defaults: ['alt-m'] },
];

export const MANAGED_IDS = new Set(SHORTCUT_DEFS.map((d) => d.id));
export const COMPOSER_ONLY_IDS = new Set(SHORTCUT_DEFS.filter((d) => d.composerOnly).map((d) => d.id));
export const BARE_MODS = new Set(['control', 'ctrl', 'shift', 'alt', 'option', 'super', 'meta', 'command', 'cmd']);
export const MOD_ORDER = ['ctrl', 'alt', 'shift', 'cmd'];
export const MOD_ALIASES = { control: 'ctrl', ctrl: 'ctrl', alt: 'alt', option: 'alt', shift: 'shift', cmd: 'cmd', command: 'cmd', super: 'cmd', meta: 'cmd' };
export const KEY_LABELS = {
  up: '↑', down: '↓', left: '←', right: '→', pageup: 'PgUp', pagedown: 'PgDn',
  escape: 'Esc', tab: 'Tab', enter: 'Enter', space: 'Space', backspace: 'Backspace', delete: 'Del',
};
export const FIELD_OWNED_CHORDS = new Set([
  'ctrl-a', 'ctrl-c', 'ctrl-x', 'ctrl-v', 'ctrl-z', 'ctrl-y', 'ctrl-f', 'ctrl-h',
  'ctrl-left', 'ctrl-right', 'ctrl-home', 'ctrl-end',
  'ctrl-shift-left', 'ctrl-shift-right', 'ctrl-shift-home', 'ctrl-shift-end',
  'ctrl-backspace', 'ctrl-delete',
]);

export const defaultShortcutMap = () => {
  const out = {};
  for (const def of SHORTCUT_DEFS) out[def.id] = [...def.defaults];
  return out;
};

export const isBareModifierKey = (key) => BARE_MODS.has(String(key || '').trim().toLowerCase());

export const normalizeKeystroke = (raw) => {
  const s = String(raw || '').trim().toLowerCase();
  if (!s || /\s/.test(s) || s === '-' || s === '--') return '';
  const endsWithDash = s.endsWith('-');
  const rawParts = (endsWithDash ? `${s.slice(0, -1)}-minus` : s).split('-').filter(Boolean);
  if (rawParts.length === 0) return '';
  const keyRaw = rawParts.pop();
  const key = keyRaw === 'minus' && endsWithDash ? '-' : keyRaw;
  if (isBareModifierKey(key)) return '';
  const mods = new Set();
  for (const p of rawParts) {
    const mapped = MOD_ALIASES[p];
    if (!mapped) return '';
    mods.add(mapped);
  }
  return [...MOD_ORDER.filter((m) => mods.has(m)), key].join('-');
};

export const parseChordList = (raw) => {
  const chords = [], invalid = [], seen = new Set();
  for (const part of String(raw || '').split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const norm = normalizeKeystroke(trimmed);
    if (!norm) { invalid.push(trimmed); continue; }
    if (!seen.has(norm)) { seen.add(norm); chords.push(norm); }
  }
  return { chords, invalid };
};

export const formatKeystroke = (chord) => {
  const norm = normalizeKeystroke(chord);
  if (!norm) return String(chord || '');
  const parts = norm.split('-');
  const key = parts.pop();
  const modLabels = parts.map((m) => ({ ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', cmd: 'Cmd' }[m] || m));
  return [...modLabels, KEY_LABELS[key] || (key.length === 1 ? key.toUpperCase() : key)].join('+');
};

export const normChordList = (val) => {
  if (val == null) return [];
  const out = [];
  for (const item of (Array.isArray(val) ? val : [val])) {
    const norm = normalizeKeystroke(item);
    if (norm && !out.includes(norm)) out.push(norm);
  }
  return out;
};
