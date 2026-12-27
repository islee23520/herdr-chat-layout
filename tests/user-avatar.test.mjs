import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  USER_AVATAR_PRESETS,
  USER_DEFAULT_AVATAR_REL,
  isCustomUserAvatarRel,
  isPresetUserAvatarRel,
  resolveUserAvatarRel,
} from '../mods/chat-layout/lib/user-avatar.js';

const AVATAR_ASSET = fileURLToPath(new URL('../mods/chat-layout/avatars/user-avatar.png', import.meta.url));
const MESSAGES_UI = fileURLToPath(new URL('../mods/chat-layout/ui/messages.js', import.meta.url));
const ALERTS_UI = fileURLToPath(new URL('../mods/chat-layout/ui/alerts-settings.js', import.meta.url));

test('default user avatar PNG asset exists and is a valid PNG', async () => {
  const buf = await fs.readFile(AVATAR_ASSET);
  assert.ok(buf.length > 1000);
  assert.deepEqual([...buf.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
});

test('resolveUserAvatarRel supports neutral default, male/female presets, and custom cache paths', () => {
  assert.equal(resolveUserAvatarRel(null), USER_DEFAULT_AVATAR_REL);
  assert.equal(resolveUserAvatarRel({ rel: '../escape.png' }), USER_DEFAULT_AVATAR_REL);
  assert.equal(USER_AVATAR_PRESETS.length, 9);
  assert.equal(resolveUserAvatarRel({ preset: 'haeun' }), 'mods/chat-layout/avatars/teammate-haeun.png');
  assert.equal(resolveUserAvatarRel({ preset: 'juno' }), 'mods/chat-layout/avatars/teammate-juno.png');
  assert.equal(isPresetUserAvatarRel('mods/chat-layout/avatars/teammate-mina.png'), true);
  assert.equal(isCustomUserAvatarRel('data/chat-layout/user-custom-avatar-a1b2c3d4e5.png'), true);
  assert.equal(
    resolveUserAvatarRel({ rel: 'data/chat-layout/user-custom-avatar-a1b2c3d4e5.webp', preset: 'juno' }),
    'data/chat-layout/user-custom-avatar-a1b2c3d4e5.webp',
  );
});

test('desktop messages render user turns with the same left-aligned avatar row as agents', async () => {
  const msgSrc = await fs.readFile(MESSAGES_UI, 'utf8');
  const alertsSrc = await fs.readFile(ALERTS_UI, 'utf8');
  assert.match(msgSrc, /userAvatar\(userAvatarRel,\s*30,\s*t/);
  assert.match(alertsSrc, /sw-user-avatar-upload/);
  assert.match(alertsSrc, /sw-user-avatar-reset/);
});
