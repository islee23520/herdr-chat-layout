import assert from 'node:assert/strict';
import test from 'node:test';
import { resolvePaneLabel, summarizeMultiPaneMeta } from '../mods/chat-layout/lib/sidebar-panes.js';

test('summarizeMultiPaneMeta summarizes 2 and 3+ agent panes with status priority', () => {
  const s1 = { address: 't1', name: 'AGY', program: { key: 'agy', name: 'AGY' }, status: 'idle' };
  const s2 = { address: 't2', name: 'Codex', program: { key: 'codex', name: 'Codex' }, status: 'working' };
  const s3 = { address: 't3', name: 'Claude', program: { key: 'claude', name: 'Claude' }, status: 'blocked' };

  const store = {
    byAddress: {
      t1: { displayName: 'Alpha', role: 'Lead', isCustom: true },
      t2: { displayName: 'Beta', role: 'Builder', isCustom: true },
      t3: { displayName: 'Gamma', role: 'Reviewer', isCustom: true },
    },
  };

  assert.equal(resolvePaneLabel(s1, store).name, 'Alpha');
  assert.equal(summarizeMultiPaneMeta([s1, s2], store), 'Alpha, Beta · 작업 1');
  assert.equal(summarizeMultiPaneMeta([s1, s2, s3], store), 'Alpha, Beta 외 1명 · 대기 1');
  assert.equal(
    summarizeMultiPaneMeta([{ ...s1, status: 'done' }, { ...s2, status: 'idle' }], store),
    'Alpha, Beta · 2 페인',
  );
});
