import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearComposerQuote, consumeComposerQuote, formatQuotedOutbound,
  getComposerQuote, makeQuotePayload, setComposerQuote,
} from '../mods/chat-layout/lib/quote-reply.js';

test('makeQuotePayload clips multi-line snippets and collapses preview', () => {
  const q = makeQuotePayload({
    sender: 'Leo',
    role: 'AGY',
    text: '> nested line\nSecond line with details\nThird line\nFourth line\nFifth line omitted',
    address: 't71',
    msgKey: 'turn-t71-4',
  });
  assert.ok(q);
  assert.equal(q.sender, 'Leo');
  assert.equal(q.role, 'AGY');
  assert.equal(q.snippet.split('\n').length, 4);
  assert.ok(q.snippet.endsWith('…'));
  assert.ok(!q.preview.includes('\n'));
  assert.equal(makeQuotePayload({ sender: 'Leo', text: '   ' }), null);
});

test('formatQuotedOutbound prepends blockquote and leaves slash commands untouched', () => {
  const q = makeQuotePayload({ sender: 'Mina', text: 'Line A\nLine B' });
  const out = formatQuotedOutbound(q, '이 부분 수정해 주세요');
  assert.equal(out, '> **Mina**: Line A\n> Line B\n\n이 부분 수정해 주세요');
  assert.equal(formatQuotedOutbound(q, '/plan'), '/plan');
});

test('quote state is isolated per session address and consumed cleanly', () => {
  let focused = 0;
  let notified = 0;
  const view = { focusComposer: () => { focused += 1; } };
  const cx = { notify: () => { notified += 1; } };

  setComposerQuote(view, 't1', { sender: 'Sora', text: '첫 번째 응답' }, cx);
  setComposerQuote(view, 't2', { sender: 'Juno', text: '두 번째 응답' }, cx);
  assert.equal(focused, 2);
  assert.equal(notified, 2);
  assert.equal(getComposerQuote(view, 't1')?.sender, 'Sora');
  assert.equal(getComposerQuote(view, 't2')?.sender, 'Juno');

  const consumed = consumeComposerQuote(view, 't1', '좋습니다');
  assert.equal(consumed.quote?.sender, 'Sora');
  assert.equal(consumed.text, '> **Sora**: 첫 번째 응답\n\n좋습니다');
  assert.equal(getComposerQuote(view, 't1'), null);
  assert.equal(getComposerQuote(view, 't2')?.sender, 'Juno');

  assert.equal(clearComposerQuote(view, 't2', cx), true);
  assert.equal(clearComposerQuote(view, 't2', cx), false);
});
