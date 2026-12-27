import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { extractDiffTelemetry, formatComposerTelemetry } from '../mods/chat-layout/lib/crafted-telemetry.js';
import { relativeLuminance, semanticTokens } from '../mods/chat-layout/lib/theme-tokens.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const contrastRatio = (a, b) => {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
};

test('gild-obsidian.json defines the Crafted Obsidian graphite hierarchy with AA contrast', () => {
  const raw = fs.readFileSync(path.join(ROOT, 'themes', 'gild-obsidian.json'), 'utf8');
  const theme = JSON.parse(raw);
  assert.equal(theme.background, '#0C0D10');
  assert.equal(theme.foreground, '#F2F3F5');
  assert.deepEqual(
    {
      canvas: theme.colors.canvas,
      chrome: theme.colors.chrome,
      surface: theme.colors.surface,
      popover: theme.colors.popover,
      raised: theme.colors.raised,
      hover: theme.colors.hover,
      selected: theme.colors.selected,
      border: theme.colors.border,
      input: theme.colors.input,
      muted: theme.colors.muted,
      dim: theme.colors.dim,
      accent: theme.colors.accent,
      solid: theme.colors.solid,
      solid_foreground: theme.colors.solid_foreground,
      working: theme.colors.working,
      blocked: theme.colors.blocked,
      done: theme.colors.done,
    },
    {
      canvas: '#0C0D10',
      chrome: '#111216',
      surface: '#15171C',
      popover: '#14161B',
      raised: '#1C1F26',
      hover: '#20232B',
      selected: '#23262E',
      border: '#21232B',
      input: '#23262E',
      muted: '#B4B8C2',
      dim: '#8A909D',
      accent: '#7AA2F7',
      solid: '#F2F3F5',
      solid_foreground: '#0C0D10',
      working: '#E5A93C',
      blocked: '#C9353B',
      done: '#30A46C',
    },
  );
  const sem = semanticTokens({ background: theme.background, ...theme.colors });
  assert.equal(sem.dark, true);
  for (const hex of [sem.working, sem.blocked, sem.done, sem.info]) {
    assert.ok(contrastRatio(hex, theme.background) >= 4.5, `contrast < 4.5 for ${hex}`);
  }
});

test('install.py copies all themes/*.json including gild-obsidian.json', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'gild-obsidian-inst-'));
  try {
    const out = execFileSync('python3', ['-B', path.join(ROOT, 'install.py'), '--skip-check', '--json'], {
      env: { ...process.env, HERDR_APP_HOME: tmpHome, PYTHONDONTWRITEBYTECODE: '1' },
      encoding: 'utf8',
    });
    const res = JSON.parse(out.trim());
    assert.equal(res.ok, true);
    assert.equal(fs.existsSync(path.join(tmpHome, 'themes', 'gild-obsidian.json')), true);
    assert.equal(fs.existsSync(path.join(tmpHome, 'themes', 'tokyo-night.json')), true);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('extractDiffTelemetry parses added/deleted and insertions/deletions with inspector fallback', () => {
  assert.equal(extractDiffTelemetry(null, null), null);
  assert.equal(extractDiffTelemetry({ git: { added: 0, deleted: 0 } }, null), null);
  assert.deepEqual(extractDiffTelemetry({ git: { added: 312, deleted: 48 } }), { added: 312, deleted: 48, total: 360 });
  assert.deepEqual(
    extractDiffTelemetry(null, { git: { insertions: 14, deletions: 7 } }),
    { added: 14, deleted: 7, total: 21 },
  );
  assert.deepEqual(
    extractDiffTelemetry({ git: { additions: 5, deletions: 0 } }),
    { added: 5, deleted: 0, total: 5 },
  );
});

test('formatComposerTelemetry formats live model and context percentage with Enter fallback', () => {
  assert.equal(formatComposerTelemetry(null), 'Enter 전송');
  assert.equal(formatComposerTelemetry({}), 'Enter 전송');
  assert.equal(formatComposerTelemetry({ model: 'Gemini Neon (High)', ctxPct: 34.4 }), 'Neon (High) · Ctx 34%');
  assert.equal(formatComposerTelemetry({ model: 'gpt-6.3-astra' }), 'gpt-6.3-astra');
  assert.equal(formatComposerTelemetry({ ctxPct: 82 }), 'Ctx 82%');
  assert.equal(formatComposerTelemetry(null, { model: 'Claude Opus', ctxPct: 12 }), 'Opus · Ctx 12%');
});

test('crafted desktop UI files preserve required element IDs and remove duplicate breadcrumb', () => {
  const readUi = (name) => fs.readFileSync(path.join(ROOT, 'mods', 'chat-layout', 'ui', name), 'utf8');
  const topbar = readUi('topbar.js');
  const alerts = readUi('alerts-settings.js');
  const feedbar = readUi('feedbar.js');
  const sidebar = readUi('sidebar.js');
  const needsYou = readUi('sidebar-needs-you.js');
  const answerCard = readUi('answer-card.js');
  const composer = readUi('composer.js');
  const tableView = readUi('table-view.js');

  for (const id of ['top-theme-btn', 'top-keys-btn', 'top-mode-btn', 'top-right-sidebar-btn']) {
    assert.equal(topbar.includes(id), true, `topbar.js missing ${id}`);
  }
  assert.equal(alerts.includes('top-alerts-btn'), true);
  assert.equal(feedbar.includes('feed-diff-pill-'), true);
  assert.equal(feedbar.includes('ft-mach-'), false, 'duplicate breadcrumb in renderFeedTitleBar must be removed');
  assert.equal(sidebar.includes('renderNeedsYouSection'), true);
  assert.equal(needsYou.includes('NEEDS YOU'), true);
  assert.equal(answerCard.includes('.w(2).bg(stripeColor)'), true);
  assert.equal(answerCard.includes('t.foreground'), true);
  assert.equal(composer.includes('formatComposerTelemetry'), true);
  assert.equal(tableView.includes('bg(t.raised'), true);
});
