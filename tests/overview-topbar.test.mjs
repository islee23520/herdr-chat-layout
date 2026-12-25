import assert from 'node:assert/strict';
import test from 'node:test';
import { buildInspectorBundle } from '../mods/chat-layout/lib/artifact-state.js';
import { buildOverviewSummary, isSectionCollapsed, toggleSectionCollapsed } from '../mods/chat-layout/lib/overview-state.js';

test('buildOverviewSummary includes DAG activity and search matches while keeping diff as sole excluded tab', () => {
  const insp = buildInspectorBundle({
    target: { address: 'host-a/t3', name: 'AGY', folder: '/work/proj' },
    provider: 'agy',
    nativeState: {
      convId: 'conv-wave2',
      resolvedCwd: '/work/proj',
      dags: [{ key: 'wave1', name: 'Wave 1 Foundation', done: 2, total: 2, running: 0 }],
    },
  });
  assert.equal(insp.convId, 'conv-wave2');

  const fallbackSummary = buildOverviewSummary({ insp });
  assert.deepEqual(fallbackSummary.excludedTabs, ['diff']);
  assert.equal(fallbackSummary.dag.visible, true);
  assert.equal(fallbackSummary.dag.hasActivity, true);
  assert.equal(fallbackSummary.dag.activeCount, 0);
  assert.equal(fallbackSummary.dag.runTotal, 1);
  assert.match(fallbackSummary.dag.headline, /Wave 1 Foundation \(2\/2\)/);

  const dagData = {
    activeCount: 1,
    runs: [
      {
        key: 'wave2',
        name: 'Wave 2 Desktop & Mobile',
        status: 'running',
        total: 2,
        counts: { running: 1, completed: 1, failed: 0, pending: 0, skipped: 0 },
        nodes: [
          { id: 'desktop-lane', status: 'running', route: 'deep-worker', wave: 2 },
          { id: 'mobile-lane', status: 'completed', route: 'visual-engineering', wave: 2 },
        ],
      },
    ],
    library: [{ name: 'release-gate', description: 'Pre-release verification DAG', nodeCount: 3 }],
  };

  const matched = buildOverviewSummary({ insp: { provider: 'generic' }, dagData, query: 'desktop-lane' });
  assert.equal(matched.hasAnyMatch, true);
  assert.equal(matched.dag.visible, true);
  assert.equal(matched.dag.activeCount, 1);
  assert.deepEqual(matched.dag.primaryNodes.map((n) => n.id), ['desktop-lane']);

  const unmatched = buildOverviewSummary({ insp: { provider: 'generic' }, dagData, query: 'nonexistent-token-xyz' });
  assert.equal(unmatched.dag.visible, false);
  assert.equal(unmatched.hasAnyMatch, false);
});

test('overview section collapse toggles cleanly and auto-expands during search', () => {
  const view = {};
  assert.equal(isSectionCollapsed(view, 'dag', false), false);
  assert.equal(toggleSectionCollapsed(view, 'dag'), true);
  assert.equal(isSectionCollapsed(view, 'dag', false), true);
  assert.equal(isSectionCollapsed(view, 'dag', true), false);
  assert.equal(isSectionCollapsed(view, 'git', false), false);
  assert.equal(toggleSectionCollapsed(view, 'dag'), false);
  assert.equal(isSectionCollapsed(view, 'dag', false), false);
});
