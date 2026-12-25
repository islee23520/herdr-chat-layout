import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveViewMode, wantsSplitChatTerminal, wantsTerminalView } from '../mods/chat-layout/lib/channels.js';
import {
  SESSION_TITLES_KEY, deriveSessionTitle, formatSessionDisplayLabel, formatSessionMonogram,
  getSessionTitle, publishSessionTitle,
} from '../mods/chat-layout/lib/session-title.js';
import { findFeedAreaRootId, splitFeedLayoutTree } from '../mods/chat-layout/lib/split-layout.js';

test('formatSessionDisplayLabel uses real agent + tab label and honors explicit custom persona names', () => {
  const agy = { address: 't84', name: 'agy', tabLabel: 'marines-vs-bugs', program: { key: 'agy', name: 'antigravity' } };
  assert.equal(formatSessionDisplayLabel(agy, { runtime: 'AGY', displayName: 'Bora', isCustom: false }), 'AGY · marines-vs-bugs');
  assert.equal(formatSessionMonogram(agy, { runtime: 'AGY', monogram: 'BO', isCustom: false }), 'AG');

  const autoTab = { address: 't85', name: 'claude', tabLabel: 'tab #2', folder: 'herdr-chat-layout', program: { key: 'claude', name: 'claude' } };
  assert.equal(formatSessionDisplayLabel(autoTab, { runtime: 'Claude', displayName: 'Nova', isCustom: false }), 'Claude · herdr-chat-layout');
  assert.equal(formatSessionMonogram(autoTab, { runtime: 'Claude', monogram: 'NO', isCustom: false }), 'CL');

  assert.equal(formatSessionDisplayLabel(agy, { runtime: 'AGY', displayName: 'Lead Architect', isCustom: true }), 'Lead Architect');
  assert.equal(formatSessionMonogram(agy, { runtime: 'AGY', monogram: 'LA', isCustom: true }), 'LA');
});

test('deriveSessionTitle prefers target title, then first user prompt, then duty, and publishes cleanly', () => {
  const target = { address: 't84', name: 'agy', branch: 'main', program: { key: 'agy', name: 'antigravity' } };
  assert.equal(deriveSessionTitle({ target: { ...target, title: 'Fix clipboard paste' } }), 'Fix clipboard paste');
  assert.equal(
    deriveSessionTitle({
      target,
      nativeState: { turns: [{ role: 'user', text: '이거 herdr chat 모드 화면 분할 고쳐줘\n추가 설명' }] },
    }),
    '이거 herdr chat 모드 화면 분할 고쳐줘',
  );
  assert.equal(
    deriveSessionTitle({ target, persona: { duty: 'Refactor sidebar archive' } }),
    'Refactor sidebar archive',
  );
  assert.equal(
    deriveSessionTitle({
      target: { ...target, title: 'C:\\Program Files\\PowerShell\\7\\pwsh.exe' },
      nativeState: { convTitle: 'Fix Herdr chat clipboard image paste' },
    }),
    'Fix Herdr chat clipboard image paste',
  );
  assert.equal(
    deriveSessionTitle({
      target: { ...target, title: 'C:\\Program Files\\PowerShell\\7\\pwsh.exe', tabLabel: 'marines-vs-bugs' },
      nativeState: { turns: [{ role: 'user', text: '화면 분할 수정해줘' }] },
    }),
    '화면 분할 수정해줘',
  );

  const store = {};
  const shared = (k) => store[k];
  const setShared = (k, v) => { store[k] = v; };
  publishSessionTitle('t84', 'Fix clipboard paste', { shared, setShared });
  assert.equal(getSessionTitle('t84', { shared }), 'Fix clipboard paste');
  assert.equal(store[SESSION_TITLES_KEY].t84, 'Fix clipboard paste');
});

test('view mode supports chat, split, and terminal and findFeedAreaRootId locates split wrapper', () => {
  assert.equal(resolveViewMode('chat'), 'chat');
  assert.equal(resolveViewMode('split'), 'split');
  assert.equal(resolveViewMode('terminal'), 'terminal');
  const item = { address: 't1', paneId: 'p1' };
  assert.equal(wantsTerminalView(item, 'terminal'), true);
  assert.equal(wantsTerminalView(item, 'split'), false);
  assert.equal(wantsSplitChatTerminal(item, 'split'), true);
  assert.equal(wantsSplitChatTerminal({ address: 'room://sp1', isRoom: true, paneId: null }, 'split'), false);

  const base = {
    id: 'root', type: 'column', children: [{
      id: 'body', type: 'row', children: [
        { id: 'sidebar', type: 'block', content: { mod: 'chat-layout', props: { role: 'sidebar' } } },
        { id: 'feed', type: 'block', content: { mod: 'chat-layout', props: { role: 'feed' } } },
      ],
    }],
  };
  assert.equal(findFeedAreaRootId(base), 'feed');
  const split = splitFeedLayoutTree(base, 'feed', 'right', 'feed-s1');
  assert.equal(findFeedAreaRootId(split), 'split-feed-s1');
});
