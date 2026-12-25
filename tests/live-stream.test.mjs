import assert from 'node:assert/strict';
import test from 'node:test';
import { extractLiveActivity } from '../mods/chat-layout/lib/live-stream.js';

test('extractLiveActivity parses thought, running tool, actions, and streaming prose', () => {
  const screen = [
    '> Build the summary report',
    '',
    '○ Thought for 3s (ctrl+o to expand)',
    '● Read config.json',
    '● Ran npm test',
    '⠋ Running npm test --watch=false',
    '',
    'I have verified the layout and am drafting the summary now.',
    '────────────────────────────────',
    '● WORKING  ctx 32%  ? for shortcuts',
  ].join('\n');

  const act = extractLiveActivity(screen, '');
  assert.equal(act.hasActivity, true);
  assert.match(act.thought, /Thought for 3s/);
  assert.match(act.running, /Running npm test/);
  assert.equal(act.actions.length, 2);
  assert.match(act.streamingText, /drafting the summary/);
  assert.doesNotMatch(act.streamingText, /for shortcuts/);
});

test('extractLiveActivity skips committed prose matching lastAnswerText', () => {
  const screen = [
    '> Hello',
    '',
    'Final answer text already committed.',
    '● READY  ? for shortcuts',
  ].join('\n');

  const act = extractLiveActivity(screen, 'Final answer text already committed.');
  assert.equal(act.streamingText, '');
  assert.equal(act.hasActivity, false);
});

test('extractLiveActivity filters Swarm/Agent active tray chrome out of streaming prose', () => {
  const screen = [
    '> Check status',
    '',
    '● Swarm(Demo Swarm…)  coordinator: @user · 12 posts · alt+s board · alt+x dismiss',
    '● Agent(Explore Worker)  running',
    '↓ 2 more',
    'Working through the final summary now.',
  ].join('\n');

  const act = extractLiveActivity(screen, '');
  assert.equal(act.streamingText, 'Working through the final summary now.');
});
