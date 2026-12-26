import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compactModelLabel, estimateChipWidth, fitStatusChips, formatQuotaLabel, sanitizeStatusText,
} from '../mods/chat-layout/lib/statusline-prefs.js';
import { parseAgyScreenFooter } from '../mods/chat-layout/providers/agy-screen.js';

const sampleChips = () => [
  { id: 'model', priority: 1, width: 112 },
  { id: 'mode', priority: 1, width: 56 },
  { id: 'ctx', priority: 1, width: 62 },
  { id: 'q-g7d', priority: 2, width: 112, compactWidth: 74 },
  { id: 'q-3p7d', priority: 2, width: 118, compactWidth: 78 },
  { id: 'q-codex', priority: 2, width: 132, compactWidth: 92 },
  { id: 'ulw', priority: 3, width: 48 },
  { id: 'swarm', priority: 3, width: 84 },
  { id: 'dag', priority: 3, width: 48 },
  { id: 'mem', priority: 4, width: 110 },
  { id: 'preview', priority: 4, width: 140 },
];

const measuredRowWidth = (visible, overflowCount, gap = 5, overflowPillW = 36) => {
  const widths = visible.map((it) => (it.compact && it.compactWidth ? it.compactWidth : it.width));
  if (widths.length === 0) return overflowCount > 0 ? overflowPillW : 0;
  const chipSum = widths.reduce((a, b) => a + b, 0);
  return overflowCount > 0
    ? chipSum + gap * widths.length + overflowPillW
    : chipSum + gap * (widths.length - 1);
};

test('fitStatusChips keeps all full chips when width allows', () => {
  const items = sampleChips();
  const res = fitStatusChips(items, 1200);
  assert.equal(res.overflowCount, 0);
  assert.equal(res.visible.length, items.length);
  assert.equal(res.visible.some((it) => it.compact), false);
});

test('fitStatusChips drops Tier-2 quota reset suffixes before dropping chips', () => {
  const items = [
    { id: 'model', priority: 1, width: 110 },
    { id: 'mode', priority: 1, width: 55 },
    { id: 'ctx', priority: 1, width: 60 },
    { id: 'q-g7d', priority: 2, width: 115, compactWidth: 75 },
    { id: 'q-3p7d', priority: 2, width: 120, compactWidth: 80 },
    { id: 'dag', priority: 3, width: 48 },
  ];
  // Full sum = 508 + 25 = 533; compact Tier-2 sum = 428 + 25 = 453
  const res = fitStatusChips(items, 480);
  assert.equal(res.overflowCount, 0);
  assert.deepEqual(res.visible.map((x) => x.id), items.map((x) => x.id));
  assert.equal(res.visible.find((x) => x.id === 'q-g7d').compact, true);
  assert.equal(res.visible.find((x) => x.id === 'q-3p7d').compact, true);
  assert.equal(res.visible.find((x) => x.id === 'model').compact, false);
});

test('fitStatusChips respects priority tiers, preserves display order, and never exceeds availW at 320/500/800px', () => {
  for (const availW of [320, 500, 800]) {
    const items = sampleChips();
    const res = fitStatusChips(items, availW);
    const totalW = measuredRowWidth(res.visible, res.overflowCount);
    assert.ok(totalW <= availW, `availW=${availW}: totalW=${totalW} exceeded budget`);
    assert.equal(res.visible.length + res.overflowCount, items.length);
    const ids = res.visible.map((x) => x.id);
    const origIdx = ids.map((id) => items.findIndex((it) => it.id === id));
    for (let i = 1; i < origIdx.length; i += 1) {
      assert.ok(origIdx[i] > origIdx[i - 1], `display order broken at availW=${availW}: ${ids.join(',')}`);
    }
  }

  const narrow = fitStatusChips(sampleChips(), 320);
  assert.deepEqual(narrow.visible.map((x) => x.id), ['model', 'mode', 'ctx']);
  assert.equal(narrow.overflowCount, 8);

  const mid = fitStatusChips(sampleChips(), 500);
  assert.ok(mid.visible.some((x) => x.id === 'q-g7d'));
  assert.equal(mid.visible.some((x) => x.id === 'mem'), false);
  assert.equal(mid.visible.some((x) => x.id === 'preview'), false);
  assert.ok(mid.overflowCount > 0);
});

test('fitStatusChips upgrades compacted quotas back to full width when leftover slack fits', () => {
  const items = [
    { id: 'model', priority: 1, width: 120 },
    { id: 'ctx', priority: 1, width: 65 },
    { id: 'q-g7d', priority: 2, width: 110, compactWidth: 75 },
    { id: 'mem', priority: 4, width: 240 },
  ];
  // Full sum = 535 + 15 = 550 > 420; compact sum = 515 > 420.
  // Overflowing mem leaves budget = 420 - 36 = 384; model+ctx+q-g7d(full)+3*5 = 310 <= 384.
  const res = fitStatusChips(items, 420);
  assert.deepEqual(res.visible.map((x) => x.id), ['model', 'ctx', 'q-g7d']);
  assert.equal(res.overflowCount, 1);
  assert.equal(res.visible.find((x) => x.id === 'q-g7d').compact, false);
});

test('fitStatusChips handles empty, zero/negative width, null width, and text width estimation', () => {
  assert.deepEqual(fitStatusChips([], 500), { visible: [], overflowCount: 0 });
  const two = [
    { id: 'a', priority: 1, text: 'claude-opus-4-6' },
    { id: 'b', priority: 2, text: '작업중 상태', compactText: '작업중' },
  ];
  assert.equal(fitStatusChips(two, 0).overflowCount, 2);
  assert.equal(fitStatusChips(two, -50).visible.length, 0);
  assert.equal(fitStatusChips(two, null).visible.length, 2);
  assert.ok(estimateChipWidth('작업중') > estimateChipWidth('abc'));
});

test('sanitizeStatusText and parseAgyScreenFooter strip shimmer blocks and split cycleMode/model', () => {
  assert.equal(sanitizeStatusText('███████   Gemini Neon (High)'), 'Gemini Neon (High)');
  assert.equal(formatQuotaLabel('codex 7d'), 'Codex 7d');
  assert.equal(compactModelLabel('Gemini Neon (High)'), 'Neon (High)');

  const footer1 = parseAgyScreenFooter('███████   Gemini Neon (High)\nctx 39%');
  assert.equal(footer1.modeLine, 'Gemini Neon (High)');
  assert.equal(footer1.ctxPct, 39);

  const footer2 = parseAgyScreenFooter('? for shortcuts          accept-edits · Gemini Neon · high');
  assert.equal(footer2.cycleMode, 'accept-edits');
  assert.equal(footer2.modeLine, 'Gemini Neon (High)');
});
