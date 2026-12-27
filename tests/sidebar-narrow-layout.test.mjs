import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatSpaceRoleMeta } from '../mods/chat-layout/lib/space-role.js';

const AGENTS_UI = fileURLToPath(new URL('../mods/chat-layout/ui/sidebar-herdr-agents.js', import.meta.url));
const SPACES_UI = fileURLToPath(new URL('../mods/chat-layout/ui/sidebar-herdr-spaces.js', import.meta.url));

test('formatSpaceRoleMeta keeps veryCompact labels ultra-short for narrow sidebars', () => {
  const working = formatSpaceRoleMeta(
    { roleKind: 'agent', agentCount: 1, workingCount: 1, blockedCount: 0, doneCount: 0, shellCount: 0 },
    { compact: true, veryCompact: true },
  );
  assert.equal(working.label, '1');
  const blocked = formatSpaceRoleMeta(
    { roleKind: 'agent', agentCount: 2, workingCount: 0, blockedCount: 1, doneCount: 0, shellCount: 0 },
    { compact: true, veryCompact: true },
  );
  assert.equal(blocked.label, '2');
  const subshell = formatSpaceRoleMeta(
    { roleKind: 'child-shell', agentCount: 0, shellCount: 3, childShellCount: 3 },
    { compact: true, veryCompact: true },
  );
  assert.equal(subshell.label, '셸3');
});

test('sidebar agent and space rows guard against narrow-width overflow and name crush', async () => {
  const agentsSrc = await fs.readFile(AGENTS_UI, 'utf8');
  const spacesSrc = await fs.readFile(SPACES_UI, 'utf8');
  assert.match(agentsSrc, /hag-row-\$\{item\.address\}[\s\S]*?\.overflow_hidden\(\)/);
  assert.match(agentsSrc, /v_flex\(\)\.flex_1\(\)\.min_w\(0\)\.overflow_hidden\(\)\.gap\(1\)/);
  assert.match(agentsSrc, /const showPinBtn = item\.pinned \|\| !compact/);
  assert.match(spacesSrc, /hsp-row-\$\{sp\.id\}[\s\S]*?\.overflow_hidden\(\)/);
  assert.match(spacesSrc, /veryCompact:\s*veryCompactSb/);
});
