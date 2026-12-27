import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const UI_DIR = fileURLToPath(new URL('../mods/chat-layout/ui/', import.meta.url));
const NULLABLE_RENDERERS = [
  'renderRoomComposerBar',
  'renderSlashMenu',
  'renderMentionMenu',
  'renderDoriAgentMentionMenu',
  'renderPersonaMentionMenu',
  'renderFileMentionMenu',
  'renderDoriHcTargetBanner',
  'renderDoriAgentReplyBanner',
  'renderDoriReplyBanner',
  'renderDoriComposerToBar',
  'renderPlanStrip',
  'renderQuoteReplyBanner',
  'splitPaneNumberBadge',
];

test('no UI module passes a nullable composer/banner renderer directly into GPUI .child()', async () => {
  const entries = (await fs.readdir(UI_DIR)).filter((f) => f.endsWith('.js'));
  const offenders = [];
  for (const name of entries) {
    const src = await fs.readFile(`${UI_DIR}${name}`, 'utf8');
    const lines = src.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      for (const fn of NULLABLE_RENDERERS) {
        if (lines[i].includes(`.child(${fn}(`)) offenders.push(`${name}:${i + 1}: ${lines[i].trim()}`);
      }
      if (/^\s*\.child\(personaRolePill\(/.test(lines[i])) {
        offenders.push(`${name}:${i + 1}: ${lines[i].trim()}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});
