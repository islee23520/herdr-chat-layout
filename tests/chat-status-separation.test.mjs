import test from 'node:test';
import assert from 'node:assert/strict';
import { classifySystemNoticeTurn, compactModelFooterLabel } from '../mods/chat-layout/lib/system-notice.js';

test('classifySystemNoticeTurn demotes hc relay and omo-native hot-reload messages without affecting normal user prompts', () => {
  const hcHot = classifySystemNoticeTurn('<hc from="host-a/t1bb">[참고 반영만, 기존 승인 대기 아님] [omo-native hot-reload] `omo-native` v3.5.6 updated</hc>');
  assert.ok(hcHot?.isNotice);
  assert.equal(hcHot.kind, 'system');
  assert.equal(hcHot.sender, 'host-a/t1bb');
  assert.ok(hcHot.summary.includes('[omo-native hot-reload]'));

  const hcPeer = classifySystemNoticeTurn('<hc from="worker-1/t2">Build finished cleanly on node A.</hc>');
  assert.ok(hcPeer?.isNotice);
  assert.equal(hcPeer.kind, 'relay');
  assert.equal(hcPeer.sender, 'worker-1/t2');

  const bareHot = classifySystemNoticeTurn('[참고 반영만] [omo-native hot-reload] policy synced');
  assert.ok(bareHot?.isNotice);
  assert.equal(bareHot.sender, 'omo-native');

  assert.equal(classifySystemNoticeTurn('핀 언핀 안되는거 같고 탭으로 분리해줘'), null);
  assert.equal(classifySystemNoticeTurn('Check <hc> tag docs later'), null);
});

test('compactModelFooterLabel normalizes verbose backend model slugs cleanly', () => {
  assert.equal(compactModelFooterLabel('gemini-4-neon-high'), 'Neon (High)');
  assert.equal(compactModelFooterLabel('gemini-4-neon-xhigh'), 'Neon (XHigh)');
  assert.equal(compactModelFooterLabel('gemini-4-carbon-high'), 'Carbon (High)');
  assert.equal(compactModelFooterLabel('gpt-6.3-astra'), 'gpt-6.3-astra');
  assert.equal(compactModelFooterLabel(''), '');
});
