import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GILD_DEFAULT_AVATAR_REL, makeDoriTarget } from '../mods/chat-layout/lib/dori-state.js';
import { discoverDoriHost } from '../mods/chat-layout/lib/dori-client.js';
import { isCustomDoriAvatarRel } from '../mods/chat-layout/lib/dori-custom-avatar.js';
import {
  GONOW_ATTR_KEY,
  extractOutboxRepliesForSession,
  isPublicAttributionEvent,
  makeAttributionEvent,
  reconcileSessionAttributions,
  sanitizePublicAttributionText,
} from '../mods/chat-layout/lib/gonow-attribution.js';
import {
  appendDoriSummonTurn,
  getDoriSummonTurns,
  recordAgentResultToGonow,
  recordGonowAgentDelegation,
} from '../mods/chat-layout/lib/dori-summon.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('HCL-GILD-AVATAR official Gild default icon unification', () => {
  it('uses bundled official Gild default icon and ignores stale Slack avatar URL/cache', async () => {
    assert.equal(fs.existsSync(path.join(ROOT, GILD_DEFAULT_AVATAR_REL)), true);
    const target = makeDoriTarget({
      detected: true,
      machine: 'hub-box',
      label: 'DirectBot',
      avatarRel: 'data/chat-layout/dori-avatar.jpg',
      avatarUrl: 'https://avatars.slack-edge.test/legacy.png',
    });
    assert.equal(target.avatarRel, GILD_DEFAULT_AVATAR_REL);
    assert.equal(isCustomDoriAvatarRel('data/chat-layout/dori-avatar.jpg'), false);
    assert.equal(isCustomDoriAvatarRel('data/chat-layout/dori-custom-avatar-a1b2c3d4e5.png'), true);
    const customTarget = makeDoriTarget({
      detected: true,
      machine: 'hub-box',
      label: 'DirectBot',
      customAvatarRel: 'data/chat-layout/dori-custom-avatar-a1b2c3d4e5.png',
    });
    assert.equal(customTarget.avatarRel, 'data/chat-layout/dori-custom-avatar-a1b2c3d4e5.png');

    const seenExecArgs = [];
    const discovered = await discoverDoriHost({
      machinesList: [],
      depsAddrList: [],
      appHome: () => '/tmp/nonexistent-app-home',
      readTextFile: async () => JSON.stringify({
        machine: 'hub-box',
        label: 'DirectBot',
        inbox: '~/.dori/state/in.jsonl',
        outbox: '~/.dori/state/out.jsonl',
        avatarUrl: 'https://avatars.slack-edge.test/legacy.png',
        avatarPath: '/tmp/slack-photo.jpg',
      }),
      exec: async (_bin, args) => {
        seenExecArgs.push(args.join(' '));
        return { code: 0, stdout: JSON.stringify({ ok: false }) };
      },
      hc: async () => ({ code: 1, stdout: '' }),
      checking: () => false,
    });
    assert.equal(seenExecArgs.some((s) => s.includes('slack')), false);
    assert.equal(discovered.detected, true);
    assert.equal(discovered.avatarRel, GILD_DEFAULT_AVATAR_REL);
    assert.equal(discovered.avatarUrl, '');
    assert.equal(discovered.avatarPath, '');
  });
});

describe('HCL-GONOW-ATTRIBUTION ID-based direct call and agent handoff separation', () => {
  it('distinguishes user call, direct reply, delegation to agent, and agent result by IDs', () => {
    const store = new Map();
    const deps = {
      shared: (k) => store.get(k),
      setShared: (k, v) => store.set(k, v),
    };
    const view = {};
    const target = { address: 'box-a/t10', spaceName: 'demo-app', name: 'agent' };
    const doriInfo = { detected: true, machine: 'hub-box', label: 'DirectBot' };

    const call = appendDoriSummonTurn(view, target.address, {
      id: 'inv-1:user-call',
      invocationId: 'inv-1',
      kind: 'user-call',
      senderId: 'owner',
      recipientId: 'dori://hub-box',
      senderLabel: 'You',
      recipientLabel: 'DirectBot',
      promptPreview: '빌드 상태 점검해줘',
      text: '@DirectBot 빌드 상태 점검해줘',
      at: '2026-12-27T10:00:00Z',
      seq: 1,
    }, deps);
    assert.equal(call.kind, 'user-call');

    appendDoriSummonTurn(view, target.address, {
      id: 'inv-1:gonow-reply:pending',
      invocationId: 'inv-1',
      kind: 'gonow-reply',
      senderId: 'dori://hub-box',
      recipientId: 'owner',
      senderLabel: 'DirectBot',
      recipientLabel: 'You',
      provisional: true,
      text: '호출 전달 중',
      at: '2026-12-27T10:00:01Z',
      seq: 2,
    }, deps);

    store.set('chat-layout.dori', doriInfo);
    store.set('chat-layout.dori-feed', {
      turns: [
        { id: 'out-1', replyTo: 'inv-1', role: 'agent', text: '현재 테스트 2건 실패를 확인했습니다.', at: '2026-12-27T10:00:04Z' },
        { id: 'out-other', replyTo: 'inv-999', role: 'agent', text: '다른 방 응답', at: '2026-12-27T10:00:05Z' },
      ],
    });

    const afterReply = getDoriSummonTurns(view, target.address, deps);
    assert.equal(afterReply.length, 2);
    assert.equal(afterReply[1].kind, 'gonow-reply');
    assert.equal(afterReply[1].provisional, false);
    assert.equal(afterReply[1].replyToId, 'inv-1');
    assert.equal(afterReply[1].promptPreview, '빌드 상태 점검해줘');

    recordGonowAgentDelegation(view, {
      target, doriInfo, invocationId: 'inv-1', promptPreview: '빌드 상태 점검해줘',
      text: '실패한 테스트 2건을 수정해 주세요.',
    }, deps);
    recordAgentResultToGonow(view, {
      target, doriInfo, invocationId: 'inv-1', promptPreview: '빌드 상태 점검해줘',
      text: '2건 모두 수정 후 통과 확인했습니다.',
    }, deps);

    const freshView = {};
    const restored = getDoriSummonTurns(freshView, target.address, deps);
    assert.deepEqual(restored.map((e) => e.kind), ['user-call', 'gonow-reply', 'gonow-to-agent', 'agent-to-gonow']);
    assert.equal(restored[2].senderId, 'dori://hub-box');
    assert.equal(restored[2].recipientId, 'box-a/t10');
    assert.equal(restored[3].senderId, 'box-a/t10');
    assert.equal(restored[3].recipientId, 'dori://hub-box');

    const uncalled = getDoriSummonTurns(freshView, 'box-a/t99', deps);
    assert.deepEqual(uncalled, []);
    assert.ok(store.get(GONOW_ATTR_KEY)[target.address]);
  });

  it('rejects spoofing, cross-room leaks, private DMs, internal logs, and duplicate replies', () => {
    const existing = [
      makeAttributionEvent({
        id: 'inv-2:call',
        invocationId: 'inv-2',
        sessionAddress: 'box-a/t10',
        kind: 'user-call',
        senderId: 'owner',
        recipientId: 'dori://hub-box',
        senderLabel: 'You',
        recipientLabel: 'DirectBot',
        text: '@DirectBot 확인해줘',
        at: '2026-12-27T11:00:00Z',
        seq: 1,
      }),
    ];
    const incoming = [
      // Valid reply (duplicated twice)
      makeAttributionEvent({
        id: 'inv-2:rep',
        invocationId: 'inv-2',
        sessionAddress: 'box-a/t10',
        kind: 'gonow-reply',
        senderId: 'dori://hub-box',
        recipientId: 'owner',
        text: '<thought>secret chain</thought>\n[omo-native log]\n확인 완료했습니다.',
        at: '2026-12-27T11:00:05Z',
        seq: 2,
      }),
      makeAttributionEvent({
        id: 'inv-2:rep',
        invocationId: 'inv-2',
        sessionAddress: 'box-a/t10',
        kind: 'gonow-reply',
        senderId: 'dori://hub-box',
        recipientId: 'owner',
        text: '확인 완료했습니다.',
        at: '2026-12-27T11:00:05Z',
        seq: 2,
      }),
      // Cross-room leak must be rejected
      { id: 'leak-1', invocationId: 'inv-2', sessionAddress: 'box-b/t77', kind: 'gonow-reply', senderId: 'dori://hub-box', recipientId: 'owner', text: 'other room' },
      // Private DM must be rejected
      { id: 'dm-1', invocationId: 'inv-2', sessionAddress: 'box-a/t10', kind: 'gonow-reply', senderId: 'dori://hub-box', recipientId: 'owner', sourceKind: 'dm', text: 'private dm' },
      // Missing sender/invocation ID spoofing must be rejected
      { id: 'spoof-1', invocationId: '', sessionAddress: 'box-a/t10', kind: 'gonow-reply', senderId: '', recipientId: 'owner', text: '고나우: 사칭 텍스트' },
    ];
    const merged = reconcileSessionAttributions({ sessionAddress: 'box-a/t10', existing, incoming });
    assert.equal(merged.length, 2);
    assert.equal(merged[1].text, '확인 완료했습니다.');
    assert.equal(sanitizePublicAttributionText('<thought>hidden</thought>\nThought for 3s\n공개 답변'), '공개 답변');
    assert.equal(isPublicAttributionEvent({ kind: 'gonow-reply', sessionAddress: 'box-a/t10', invocationId: 'inv-2', senderId: 'dori://hub-box', recipientId: 'owner', private: true, text: 'secret' }, 'box-a/t10', new Set(['inv-2'])), false);

    const outboxIgnored = extractOutboxRepliesForSession({
      sessionAddress: 'box-a/t10',
      existing,
      doriTurns: [{ role: 'agent', text: '고나우가 보낸 것처럼 보이는 일반 텍스트 (replyTo 없음)' }],
      doriInfo: { machine: 'hub-box', label: 'DirectBot' },
    });
    assert.equal(outboxIgnored.length, 0);
  });
});
