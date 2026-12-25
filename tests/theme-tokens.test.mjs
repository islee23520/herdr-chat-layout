import assert from 'node:assert/strict';
import test from 'node:test';
import { contrastFg, fmtElapsedSec, isDarkColor, middleEllipsis, relativeLuminance, semanticTokens } from '../mods/chat-layout/lib/theme-tokens.js';
import { alpha, ctxColor, quotaColor, statusColor } from '../mods/chat-layout/lib/format.js';

const contrastRatio = (a, b) => {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
};

test('semanticTokens yields WCAG AA contrast on both dark and bare light paper themes', () => {
  assert.equal(isDarkColor('#1a1b26'), true);
  assert.equal(isDarkColor('#faf8f5'), false);

  const lightTheme = { background: '#faf8f5', foreground: '#1f2328', accent: '#0969da', muted: '#57606a' };
  const semL = semanticTokens(lightTheme);
  assert.equal(semL.dark, false);
  for (const hex of [semL.working, semL.blocked, semL.done, semL.info, semL.subtleText]) {
    assert.ok(contrastRatio(hex, lightTheme.background) >= 4.5, `Light contrast < 4.5 for ${hex}`);
  }
  assert.equal(statusColor('blocked', lightTheme), semL.blocked);
  assert.equal(quotaColor(10, lightTheme), semL.blocked);
  assert.equal(ctxColor(90, lightTheme), semL.blocked);

  const darkTheme = { background: '#1a1b26', foreground: '#c0caf5', accent: '#7aa2f7', muted: '#8990b3' };
  const semD = semanticTokens(darkTheme);
  assert.equal(semD.dark, true);
  for (const hex of [semD.working, semD.blocked, semD.done, semD.info]) {
    assert.ok(contrastRatio(hex, darkTheme.background) >= 4.5, `Dark contrast < 4.5 for ${hex}`);
  }
  assert.equal(contrastFg('#f0f4ff'), '#111827');
  assert.equal(contrastFg('#1d4ed8'), '#ffffff');
});

test('middleEllipsis preserves trailing worker suffixes and fmtElapsedSec formats durations cleanly', () => {
  assert.equal(middleEllipsis('critic-carbon-r14', 14), 'critic-c…n-r14');
  assert.equal(middleEllipsis('critic-carbon-r7', 14), 'critic-c…on-r7');
  assert.notEqual(middleEllipsis('critic-carbon-r14', 14), middleEllipsis('critic-carbon-r15', 14));
  assert.equal(middleEllipsis('short', 14), 'short');

  assert.equal(fmtElapsedSec(0), '');
  assert.equal(fmtElapsedSec(42.4), '42s');
  assert.equal(fmtElapsedSec(745.3), '12m 25s');
  assert.equal(fmtElapsedSec(1369.1), '22m 49s');
  assert.equal(fmtElapsedSec(3720), '1h 2m');
});

test('alpha multiplies existing 8-digit hex alpha instead of turning translucent borders black', () => {
  assert.equal(alpha('#00000020', 0.75), '#00000018');
  assert.equal(alpha('#7aa2f7', 0.5), '#7aa2f780');
});

test('semanticTokens memoizes identical theme palettes for QuickJS render budgets', () => {
  const palette = { background: '#1a1b26', foreground: '#c0caf5', accent: '#7aa2f7', muted: '#8990b3' };
  const first = semanticTokens(palette);
  const second = semanticTokens({ ...palette });
  assert.equal(first, second);
});
