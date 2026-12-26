export const WEB_MESSENGER_STATE_KEY = 'chat-layout.web-messenger-state';

export const WEB_MESSENGERS = {
  slack: {
    id: 'slack',
    label: 'Slack',
    host: 'app.slack.com',
    url: 'https://app.slack.com/client',
    desc: '공식 Slack 웹 세션(로그인 유지)',
  },
  discord: {
    id: 'discord',
    label: 'Discord',
    host: 'discord.com/app',
    url: 'https://discord.com/app',
    desc: '공식 Discord 웹 세션(셀프봇 없이 안전 연결)',
  },
  telegram: {
    id: 'telegram',
    label: 'Telegram',
    host: 'web.telegram.org/k',
    url: 'https://web.telegram.org/k/',
    desc: '공식 Telegram Web 세션(QR·로그인 유지)',
  },
};

export const WEB_MESSENGER_ORDER = ['slack', 'discord', 'telegram'];

export const isWebMessengerTab = (tabId) => tabId === 'discord' || tabId === 'telegram';

export const getWebMessengerMeta = (service) => WEB_MESSENGERS[service] || WEB_MESSENGERS.discord;

export const formatMessengerQuote = (service, text, title = '') => {
  const clean = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!clean) return '';
  const meta = getWebMessengerMeta(service);
  const head = title && title.toLowerCase() !== meta.label.toLowerCase()
    ? `[${meta.label} · ${String(title).slice(0, 48)}]`
    : `[${meta.label}]`;
  const clipped = clean.length > 900 ? `${clean.slice(0, 900)}…` : clean;
  const quoted = clipped.split('\n').map((line) => `> ${line}`).join('\n');
  return `${head}\n${quoted}\n\n`;
};

export const buildFallbackBrowserCommand = (service, { platform = 'linux', appHomeDir = '' } = {}) => {
  const meta = getWebMessengerMeta(service);
  const profileDir = `${String(appHomeDir || '').replace(/[\\/]+$/, '')}/data/web-messengers/browser-${meta.id}`;
  if (platform === 'windows') {
    const script = `$b = @("$env:ProgramFiles\\BraveSoftware\\Brave-Browser\\Application\\brave.exe","$env:ProgramFiles(x86)\\Microsoft\\Edge\\Application\\msedge.exe","$env:ProgramFiles\\Google\\Chrome\\Application\\chrome.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1; if ($b) { Start-Process $b -ArgumentList @("--app=${meta.url}","--user-data-dir=${profileDir}") } else { Start-Process "${meta.url}" }`;
    return { cmd: 'powershell', args: ['-NoProfile', '-Command', script] };
  }
  if (platform === 'macos') {
    const script = `for b in "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"; do if [ -x "$b" ]; then nohup "$b" --app="${meta.url}" --user-data-dir="${profileDir}" >/dev/null 2>&1 & exit 0; fi; done; open "${meta.url}"`;
    return { cmd: 'sh', args: ['-c', script] };
  }
  const script = `for b in brave brave-browser chromium chromium-browser google-chrome; do if command -v "$b" >/dev/null 2>&1; then nohup "$b" --app="${meta.url}" --user-data-dir="${profileDir}" >/dev/null 2>&1 & exit 0; fi; done; xdg-open "${meta.url}" >/dev/null 2>&1 &`;
  return { cmd: 'sh', args: ['-c', script] };
};

export const launchWebMessengerDock = async (service, { appHome, exec, platform = 'linux', setShared, shared, notify } = {}) => {
  const meta = getWebMessengerMeta(service);
  const homeDir = typeof appHome === 'function' ? appHome() : String(appHome || '');
  const scriptPath = `${homeDir}/mods/chat-layout/providers/messenger_dock.py`;
  const pyBins = platform === 'windows' ? ['python', 'python3'] : ['python3', 'python'];
  let mode = '';
  let ok = false;

  for (const py of pyBins) {
    try {
      const r = await exec(py, ['-B', scriptPath, '--app-home', homeDir, '--service', meta.id, '--spawn']);
      const parsed = JSON.parse(String(r?.stdout || '{}').trim() || '{}');
      if (r?.code === 0 && parsed.ok) {
        ok = true;
        mode = parsed.mode || 'qt-dock';
        break;
      }
      if (parsed.error === 'pyside6_missing') break;
    } catch {}
  }

  if (!ok) {
    try {
      const fb = buildFallbackBrowserCommand(meta.id, { platform, appHomeDir: homeDir });
      const r = await exec(fb.cmd, fb.args);
      if (r?.code === 0) {
        ok = true;
        mode = 'browser-app';
      }
    } catch {}
  }

  const prev = shared?.(WEB_MESSENGER_STATE_KEY) || {};
  const next = {
    ...prev,
    running: ok ? true : Boolean(prev.running),
    activeService: ok ? meta.id : (prev.activeService || ''),
    mode: mode || prev.mode || '',
    updatedAt: Date.now(),
    error: ok ? '' : `${meta.label} 웹뷰를 열 수 없습니다.`,
  };
  setShared?.(WEB_MESSENGER_STATE_KEY, next);
  notify?.(ok ? `${meta.label} 웹 메신저 열림 (${mode === 'qt-dock' ? 'Chromium 독' : '앱 창'})` : next.error);
  return { ok, mode, service: meta.id };
};

export const readClipboardText = async (exec, platform = 'linux') => {
  const tries = platform === 'macos'
    ? [['pbpaste', []]]
    : platform === 'windows'
      ? [['powershell', ['-NoProfile', '-Command', 'Get-Clipboard -Raw']]]
      : [['wl-paste', ['--no-newline']], ['xclip', ['-o', '-selection', 'clipboard']], ['xsel', ['-ob']]];
  for (const [cmd, args] of tries) {
    try {
      const r = await exec(cmd, args);
      if (r?.code === 0 && String(r.stdout || '').trim()) return String(r.stdout).trim();
    } catch {}
  }
  return '';
};

export const pullWebMessengerQuote = async (service, { appHome, exec, readTextFile, platform = 'linux', setShared, shared, notify } = {}) => {
  const meta = getWebMessengerMeta(service);
  const homeDir = typeof appHome === 'function' ? appHome() : String(appHome || '');
  const scriptPath = `${homeDir}/mods/chat-layout/providers/messenger_dock.py`;
  let text = '';
  let title = meta.label;
  let svc = meta.id;

  try {
    const py = platform === 'windows' ? 'python' : 'python3';
    const r = await exec(py, ['-B', scriptPath, '--app-home', homeDir, '--quote']);
    const j = JSON.parse(String(r?.stdout || '{}').trim() || '{}');
    if (j?.ok && j.quote?.text) {
      text = String(j.quote.text).trim();
      title = String(j.quote.title || meta.label);
      svc = String(j.quote.service || meta.id);
    }
  } catch {}

  if (!text && typeof readTextFile === 'function') {
    try {
      const raw = await readTextFile(`${homeDir}/data/web-messengers/quote.json`);
      const q = JSON.parse(String(raw || '{}'));
      if (q?.text && (Date.now() - Number(q.ts || 0)) < 120000) {
        text = String(q.text).trim();
        title = String(q.title || meta.label);
        svc = String(q.service || meta.id);
      }
    } catch {}
  }

  if (!text && typeof exec === 'function') {
    text = await readClipboardText(exec, platform);
  }

  if (!text) {
    notify?.('웹 메신저에서 메시지를 선택하거나 복사한 뒤 다시 눌러주세요.');
    return { ok: false, text: '' };
  }

  const formatted = formatMessengerQuote(svc, text, title);
  const prev = shared?.(WEB_MESSENGER_STATE_KEY) || {};
  setShared?.(WEB_MESSENGER_STATE_KEY, {
    ...prev,
    lastQuote: { service: svc, title, preview: text.slice(0, 140), ts: Date.now() },
  });
  return { ok: true, service: svc, title, text, formatted };
};
