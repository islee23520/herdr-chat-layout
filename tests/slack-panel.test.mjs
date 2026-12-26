import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SLACK_PANE_ID,
  SLACK_STATE_KEY,
  SLACK_UNREAD_KEY,
  hasSlackPane,
  isSlackPaneOpen,
  readSlackSummary,
  syncSlackCoViewForTarget,
  toggleSlackPane,
} from '../mods/chat-layout/lib/slack-panel.js';
import { openRightPanel } from '../mods/chat-layout/lib/right-drawer.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const makeEnv = ({ withSlack = true, slackHidden = true, artHidden = true } = {}) => {
  const store = new Map();
  const blocks = [
    { id: 'sidebar', size: { px: 264 }, hidden: false },
    { id: 'feed', hidden: false },
    { id: 'artifact-pane', hidden: artHidden },
  ];
  if (withSlack) blocks.push({ id: SLACK_PANE_ID, hidden: slackHidden }, { id: 'slack-bg', size: { px: 0 } });
  const tree = { id: 'root', children: [{ id: 'body', children: blocks }] };
  const calls = [];
  const run = (cmd, args) => {
    calls.push([cmd, args]);
    const blk = blocks.find((b) => b.id === args?.id);
    if (blk && cmd === 'layout.show') blk.hidden = false;
    if (blk && cmd === 'layout.hide') blk.hidden = true;
  };
  const shared = (k) => store.get(k);
  const setShared = (k, v) => store.set(k, v);
  const layout = () => tree;
  const closeOverlay = (id) => calls.push(['closeOverlay', id]);
  return { store, calls, deps: { shared, setShared, run, closeOverlay, layout } };
};

test('readSlackSummary reports live status, workspace name, and unread counts', () => {
  const { store, deps } = makeEnv({ withSlack: true, slackHidden: false });
  store.set(SLACK_STATE_KEY, { status: 'live', team: 'AcmeHQ' });
  store.set(SLACK_UNREAD_KEY, 7);
  const s = readSlackSummary(deps);
  assert.equal(s.installed, true);
  assert.equal(s.open, true);
  assert.equal(s.live, true);
  assert.equal(s.team, 'AcmeHQ');
  assert.equal(s.unread, 7);
});

test('syncSlackCoViewForTarget opens Slack side-by-side with Dori Direct only when live and auto-hides on agent switch', () => {
  const { store, deps } = makeEnv({ withSlack: true, slackHidden: true, artHidden: false });
  assert.equal(hasSlackPane(deps.layout()), true);

  assert.equal(syncSlackCoViewForTarget({ isDori: true, address: 'dori://local' }, deps), 'kept-dori-pref');
  assert.equal(isSlackPaneOpen(deps.layout()), false);

  store.set(SLACK_STATE_KEY, { status: 'live', team: 'AcmeHQ' });
  assert.equal(syncSlackCoViewForTarget({ isDori: true, address: 'dori://local' }, deps), 'opened-dori');
  assert.equal(isSlackPaneOpen(deps.layout()), true);
  assert.equal(deps.layout().children[0].children.find((b) => b.id === 'artifact-pane').hidden, true);

  assert.equal(syncSlackCoViewForTarget({ isDori: false, address: 't1' }, deps), 'auto-hidden');
  assert.equal(isSlackPaneOpen(deps.layout()), false);
});

test('manual close in Dori Direct disables auto-open until manually reopened; manual open outside Dori stays pinned', () => {
  const { store, deps } = makeEnv({ withSlack: true, slackHidden: true });
  store.set(SLACK_STATE_KEY, { status: 'live', team: 'AcmeHQ' });
  syncSlackCoViewForTarget({ isDori: true, address: 'dori://local' }, deps);
  assert.equal(toggleSlackPane(deps, { isDori: true }), 'closed');
  assert.equal(syncSlackCoViewForTarget({ isDori: true, address: 'dori://local' }, deps), 'kept-dori-pref');
  assert.equal(isSlackPaneOpen(deps.layout()), false);

  assert.equal(toggleSlackPane(deps, { isDori: false }), 'opened');
  assert.equal(syncSlackCoViewForTarget({ isDori: false, address: 't2' }, deps), 'unchanged');
  assert.equal(isSlackPaneOpen(deps.layout()), true);

  openRightPanel('overview', { ...deps, windowWidth: 1600 });
  assert.equal(isSlackPaneOpen(deps.layout()), false);
});

test('install.py injects slack-pane & slack-bg only when mods/slack and configured token exist', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hcl-slack-install-'));
  try {
    const py = `
import json, pathlib, sys
sys.path.insert(0, ${JSON.stringify(REPO_ROOT)})
import install
base = json.loads((pathlib.Path(${JSON.stringify(REPO_ROOT)}) / "layouts/chat.json").read_text())
h = pathlib.Path(${JSON.stringify(tmp)})
r1 = install.apply_optional_slack_blocks(base, h)
(h / "mods/slack").mkdir(parents=True)
(h / "mods/slack/mod.json").write_text('{"place":"none"}')
r2 = install.apply_optional_slack_blocks(base, h)
(h / "data/slack").mkdir(parents=True)
(h / "data/slack/app-token").write_text('xapp-test')
r3 = install.apply_optional_slack_blocks(base, h)
ids = [c["id"] for c in base["children"][1]["children"]]
print(json.dumps({"withoutMod": r1, "modOnly": r2, "withToken": r3, "ids": ids}))
`;
    const out = JSON.parse(execFileSync('python3', ['-B', '-c', py], { encoding: 'utf8' }));
    assert.equal(out.withoutMod, false);
    assert.equal(out.modOnly, false);
    assert.equal(out.withToken, true);
    assert.ok(out.ids.includes('slack-pane'));
    assert.ok(out.ids.includes('slack-bg'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
