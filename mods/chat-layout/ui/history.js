import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { appHome, home, readTextFile, closeOverlay, exec, hc, openOverlay, panes, pickFolder, props, run, setShared, shared, terminals } from 'herdr';
import { historyJobs, resumeArgs, updateHistory, validId, lookupCodexId, uniqueLaunchId, waitForTerminal } from '../lib/session-history.js';
import { execPythonProbe } from '../lib/py-transport.js';

const key = 'chat-layout.session-history.v1';
const history = () => {
  const stored = shared(key);
  return Array.isArray(stored) ? stored : [];
};
export function syncHistory() {
  const old = history();
  const rows = updateHistory(old, terminals());
  if (JSON.stringify(old) !== JSON.stringify(rows)) setShared(key, rows);
  return rows;
}

// A template may hide the actual program behind a shell. Claude's process
// registry gives an exact session binding without scanning conversation text.
export function watchHistory(cx) {
  const schedule = historyJobs();
  const attempted = new Map();
  const checked = new Set();
  const missing = new Map();
  cx.timer.every(2000, cx => {
    const rows = syncHistory();
    if (checked.size > 200) checked.clear();
    if (attempted.size > 300) attempted.clear();
    for (const key of missing.keys()) {
      if (!rows.some(row => row.key === key && row.state === 'missing')) missing.delete(key);
    }
    const byAddress = new Map(terminals().map(tm => [tm.address, tm]));
    // Discover live IDs first. Backfill old rows as slots become available.
    for (const row of rows.slice().sort((a,b) => Number(b.state === 'live') - Number(a.state === 'live'))) {
      // Herdr can omit finished terminals while HC still knows their exit status.
      const previous = missing.get(row.key) || { count: 0, next: 0 };
      if (row.state === 'missing' && previous.count < 4 && Date.now() >= previous.next) {
        // The pane can disappear before the core records a final exit reason.
        schedule(cx, row.key, async () => {
          missing.set(row.key, { count: previous.count + 1, next: Date.now() + 3000 * (previous.count + 1) });
          try {
            const result = await hc(['get', row.address, '--json']);
            if (result.code !== 0) return;
            const tm = JSON.parse(result.stdout);
            if (tm.created_ms !== row.created || tm.state !== 'finished') return;
            const current = history();
            const index = current.findIndex(r => r.key === row.key && r.state === 'missing');
            if (index < 0) return;
            current[index] = updateHistory([current[index]], [tm])[0];
            setShared(key, current);
          } catch { /* Removed or unreachable. Keep the last observation. */ }
        });
      }
      if (row.provider === 'codex' && row.state === 'finished' && !row.id && !checked.has('id:' + row.key)) {
        schedule(cx, row.key, async () => {
          checked.add('id:' + row.key);
          try {
            const id = await lookupCodexId(row, hc, probe);
            if (!id) return;
            const current = history();
            const index = current.findIndex(x => x.key === row.key && !x.id && x.state === 'finished');
            if (index < 0) return;
            current[index] = { ...current[index], id };
            setShared(key, current);
          } catch { /* No reliable binding: leave manual conversation lookup available. */ }
        });
      }
      if (row.id || !row.cwd) continue;
      const tm = byAddress.get(row.address);
      const pid = tm?.foreground?.pid || tm?.pid;
      const now = Date.now();
      const attemptKey = row.key + ':' + row.state;
      if (now < (attempted.get(attemptKey) || 0)) continue;
      // Retry while the CLI writes its first turn, then once after it disappears.
      const retry = row.state === 'live' && now - row.created < 45000;
      schedule(cx, row.key, async () => {
        attempted.set(attemptKey, retry ? now + 5000 : Infinity);
        try {
          let id = '';
          if (row.provider === 'claude' && row.state === 'live' && Number.isSafeInteger(pid)) {
            const meta = JSON.parse(await readTextFile(home() + '/.claude/sessions/' + pid + '.json').catch(() => null));
            if (meta?.pid === pid && validId(meta.sessionId) && meta.cwd === row.cwd) id = meta.sessionId;
          }
          const matches = id ? [] : await probe('started', row.provider, row.cwd, String(row.created));
          const current = history();
          const index = current.findIndex(x => x.key === row.key && x.provider === row.provider && !x.id);
          if (index < 0) return;
          id = id || uniqueLaunchId(row, matches, current);
          if (!id) return;
          current[index] = { ...current[index], id: id.toLowerCase() };
          setShared(key, current);
        } catch { /* Missing metadata: leave manual lookup available. */ }
      });
    }
  });
}

export const openHistory = () => openOverlay({
  mod: 'chat-layout', props: { role: 'history' }, kind: 'dialog', width: 620, height: 550,
});

async function probe(...args) {
  const appHomePath = appHome();
  const scriptPath = appHomePath + '/mods/chat-layout/providers/history_probe.py';
  const result = await execPythonProbe({ exec, args, appHomePath, scriptPath, timeout: 15000 });
  if (!result) throw Error('기록을 읽지 못했습니다. Python 3 설치를 확인하세요.');
  const value = JSON.parse(result.stdout);
  if (value.error) throw Error(value.error);
  return value;
}

const time = (ms) => {
  const d = new Date(ms);
  const pad = n => String(n).padStart(2, '0');
  return pad(d.getMonth()+1) + '/' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
};

export function renderHistory(view, t) {
  const rows = history();
  const close = () => closeOverlay(props().overlay);
  const button = (id, text, fn) => h_flex().id('history-' + id).px(9).h(26).rounded(7)
    .items_center().cursor_pointer().bg(t.surface).text_color(t.accent).text_size(12)
    .hover(st => st.bg(t.hover)).on_click((_e, cx) => {
      if (view.historyBusy) return;
      view.historyBusy = true;
      view.historyError = '';
      cx.notify();
      cx.spawn(async cx => {
        try { await fn(cx); }
        catch (err) { view.historyError = String(err.message || err); }
        finally { view.historyBusy = false; cx.notify(); }
      });
    }).child(text);

  async function resume(row, id, cx) {
    const cwd = view.folders?.[row.key] || row.cwd;
    const { binary } = await probe('resolve', row.provider, cwd);
    const fresh = syncHistory();
    const current = fresh.find(x => x.key === row.key);
    if (!current) throw Error('기록이 변경되었습니다.');
    const args = resumeArgs({ ...current, id }, cwd, fresh, binary);
    const result = await hc(args);
    if (result.code !== 0) throw Error(result.stderr || result.stdout || '실행 실패');
    const { address } = JSON.parse(result.stdout);
    if (!address) throw Error('HC 터미널 주소를 확인할 수 없습니다.');
    await waitForTerminal(address, terminals, ms => new Promise(resolve => cx.timer.after(ms, () => resolve())));
    run('terminal.keep', { terminal: address });
    close();
  }

  function item(row) {
    const live = row.state === 'live';
    const state = live ? '실행 중' : row.state === 'missing' ? '목록에서 사라짐' : '종료 ' + row.reason;
    const folder = view.folders?.[row.key] || row.cwd;
    const choices = view.choices?.key === row.key ? view.choices.items : null;
    return v_flex().flex_shrink(0).gap(5).px(16).py(11).border_b(1).border_color(t.border)
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().font_semibold().text_size(13).child((row.name.startsWith('resume-') ? row.cwd.split(/[\\/]/).pop() : row.name) + '  ·  ' + row.provider))
        .child(div().text_size(11).text_color(live ? t.accent : t.muted).child(state + '  ·  ' + time(row.changed)))
        .when(live, el => el.child(button(row.key, '열기', () => {
          const running = terminals().find(tm => tm.address === row.address && tm.created_ms === row.created && tm.state === 'live');
          if (!running) throw Error('실행 상태가 변경되었습니다. 잠시 후 다시 시도하세요.');
          const attached = panes().some(p => p.terminal === row.address);
          run(attached ? 'agent.focus' : 'terminal.keep', { terminal: row.address });
          close();
        })))
        .when(!live, el => el
          .child(button('pick-' + row.key, '폴더 변경', async () => {
            const picked = await pickFolder({ prompt: '복구할 작업 폴더' });
            if (picked) view.folders = { ...view.folders, [row.key]: picked };
          }))
          .child(button(row.key, row.id ? '이어가기' : '대화 찾기', async cx => {
            if (row.id) return resume(row, row.id, cx);
            const items = await probe(row.provider, row.cwd);
            if (!items.length) throw Error('원래 폴더와 일치하는 로컬 대화가 없습니다.');
            view.choices = { key: row.key, items };
          })))
      )
      .child(div().text_size(11).text_color(t.muted).truncate().child((row.id ? row.id.slice(0,8) + '   ' : '') + folder))
      .when(!!choices, el => el.children(choices.map(c => button(row.key + c.id, time(c.time) + '   ' + c.id + '   이어가기', cx => resume(row, c.id, cx)))));
  }

  return v_flex().size_full().bg(t.background).text_color(t.foreground)
    .child(h_flex().px(16).py(14).items_center()
      .child(div().flex_1().font_semibold().text_size(16).child('세션 기록  ·  ' + rows.length))
      .child(button('close', '닫기', close)))
    .child(div().px(16).pb(10).text_size(11).text_color(view.historyError ? t.blocked : t.muted)
      .child(view.historyError || (view.historyBusy ? '확인 중…' : '로컬 Claude · Codex   /   종료 시각이 없으면 마지막 상태 변경 시각을 표시합니다.')))
    .child(v_flex().id('history-list').track_scroll(view.sidebarScroll).flex_1().min_h(0).overflow_y_scrollbar()
      .when(!rows.length, el => el.child(div().px(16).py(12).child('아직 기록된 세션이 없습니다.')))
      .children(rows.map(item)));
}
