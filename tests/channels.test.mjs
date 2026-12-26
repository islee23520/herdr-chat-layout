import assert from 'node:assert/strict';
import test from 'node:test';
import {
  VERBOSE_KEY,
  VIEW_MODE_KEY,
  buildChannelItems,
  filterNavigableAgents,
  hasLiveAnchoredParent,
  isRealAgent,
  resolveActiveTarget,
  resolveTargetItem,
  resolveVerboseMode,
  resolveViewMode,
  shouldTriggerTargetSync,
  wantsTerminalView,
} from '../mods/chat-layout/lib/channels.js';

test('isRealAgent excludes non-agent OSC 7501 programs like mole', () => {
  assert.equal(isRealAgent({ program: { key: 'antigravity', agent: true } }), true);
  assert.equal(isRealAgent({ program: { key: 'mole', agent: false } }), false);
  assert.equal(isRealAgent({ program: { key: 'bash', agent: false } }), false);
});

test('wantsTerminalView follows global chat/terminal mode across sessions while keeping virtual and headless targets in chat', () => {
  const ag1 = { address: 't1', paneId: 'p1', isAgent: true, isSubAgent: false };
  const ag2 = { address: 't2', paneId: 'p2', isAgent: true, isSubAgent: false };
  const sh = { address: 't3', paneId: 'p3', isAgent: false, isSubAgent: false };
  const sub = { address: 't4', paneId: null, isAgent: true, isSubAgent: true };
  const headless = { address: 't5', paneId: null, isAgent: true, isSubAgent: false };
  const dori = { address: 'dori://local', isDori: true, isAgent: false, isSubAgent: false };

  assert.equal(VIEW_MODE_KEY, 'chat-layout.view-mode');
  assert.equal(resolveViewMode(undefined), 'chat');
  assert.equal(resolveViewMode('chat'), 'chat');
  assert.equal(resolveViewMode('terminal'), 'terminal');

  assert.equal(wantsTerminalView(ag1, 'chat'), false);
  assert.equal(wantsTerminalView(ag2, 'chat'), false);
  assert.equal(wantsTerminalView(sh, 'chat'), false);

  assert.equal(wantsTerminalView(ag1, 'terminal'), true);
  assert.equal(wantsTerminalView(ag2, 'terminal'), true);
  assert.equal(wantsTerminalView(sh, 'terminal'), true);
  assert.equal(wantsTerminalView(sub, 'terminal'), false);
  assert.equal(wantsTerminalView(headless, 'terminal'), false);
  assert.equal(wantsTerminalView(dori, 'terminal'), false);
});

test('buildChannelItems and resolveTargetItem handle sub-agents and external tab switches', () => {
  const ch = {
    id: 'sp1',
    name: 'proj',
    tabs: [
      { id: 'tb1', index: 1, name: 'agent', active: false },
      { id: 'tb2', index: 2, name: 'shell', active: true },
    ],
  };
  const allPanes = [
    { pane: 'p1', tab: 'tb1', terminal: 't1', cwd: '/repo', program: { key: 'antigravity', name: 'Antigravity', agent: true } },
    { pane: 'p2', tab: 'tb2', terminal: 't2', cwd: '/repo', program: { key: 'pwsh', name: 'pwsh', agent: false } },
  ];
  const allAgents = [
    { address: 't1', pane: 'p1', space: 'sp1', space_name: 'proj', tab: 'tb1', tab_index: 1, tab_name: 'agent', status: 'working', program: allPanes[0].program },
  ];
  const liveTerms = [
    { address: 't1', state: 'live' },
    { address: 't2', state: 'live' },
    { address: 't3', state: 'live', parent: 't1', name: 'helper', status: 'working', program: { key: 'codex', agent: true } },
  ];
  const { tabItems, subItems, allItems } = buildChannelItems(ch, allPanes, allAgents, liveTerms);
  assert.equal(tabItems.length, 2);
  assert.equal(tabItems[0].isAgent, true);
  assert.equal(tabItems[0].subCount, 1);
  assert.equal(tabItems[1].isAgent, false);
  assert.equal(subItems.length, 1);
  assert.equal(subItems[0].address, 't3');

  assert.equal(resolveTargetItem(ch, allItems, 't1', null)?.address, 't2');
  assert.equal(resolveTargetItem(ch, allItems, 't1', null, { preferSaved: true })?.address, 't1');
  assert.equal(resolveTargetItem(ch, allItems, 't3', null)?.address, 't3');

  // Cross-space transition with preferSaved keeps real Agent metadata instead of fake sub-agent
  const otherAgent = { address: 't9', pane: 'p9', space: 'sp2', space_name: 'other', tab: 'tb9', tab_index: 1, tab_name: 'worker', status: 'idle', program: allPanes[0].program };
  const paneMap = new Map([...allPanes.map((p) => [p.pane, p]), ['p9', { pane: 'p9', tab: 'tb9', terminal: 't9', cwd: '/other', program: allPanes[0].program }]]);
  const cross = resolveActiveTarget(ch, allItems, [...allAgents, otherAgent], paneMap, 't9', null, null, null, [...liveTerms, { address: 't9', state: 'live' }], null, { preferSaved: true });
  assert.equal(cross?.address, 't9');
  assert.equal(cross?.isSubAgent, false);
  assert.equal(cross?.spaceId, 'sp2');
});

test('shouldTriggerTargetSync detects switches and refresh pulses without loops', () => {
  assert.deepEqual(
    shouldTriggerTargetSync({ activeAddr: 't1', lastRenderedAddr: null, pulse: null, lastPulseSeq: 0 }),
    { switched: true, pulsed: false, focus: false, nextPulseSeq: 0 },
  );
  assert.deepEqual(
    shouldTriggerTargetSync({ activeAddr: 't1', lastRenderedAddr: 't1', pulse: null, lastPulseSeq: 0 }),
    { switched: false, pulsed: false, focus: false, nextPulseSeq: 0 },
  );
  assert.deepEqual(
    shouldTriggerTargetSync({ activeAddr: 't2', lastRenderedAddr: 't1', pulse: null, lastPulseSeq: 0 }),
    { switched: true, pulsed: false, focus: false, nextPulseSeq: 0 },
  );
  assert.deepEqual(
    shouldTriggerTargetSync({ activeAddr: 't2', lastRenderedAddr: 't2', pulse: { addr: 't2', seq: 5, focus: true }, lastPulseSeq: 4 }),
    { switched: false, pulsed: true, focus: true, nextPulseSeq: 5 },
  );
  assert.deepEqual(
    shouldTriggerTargetSync({ activeAddr: 't2', lastRenderedAddr: 't2', pulse: { addr: 't2', seq: 5, focus: true }, lastPulseSeq: 5 }),
    { switched: false, pulsed: false, focus: false, nextPulseSeq: 5 },
  );
  assert.deepEqual(
    shouldTriggerTargetSync({ activeAddr: 't2', lastRenderedAddr: 't2', pulse: { addr: 't9', seq: 6, focus: true }, lastPulseSeq: 5 }),
    { switched: false, pulsed: false, focus: false, nextPulseSeq: 5 },
  );
});

test('resolveVerboseMode defaults to true and preserves explicit global boolean', () => {
  assert.equal(VERBOSE_KEY, 'chat-layout.verbose');
  assert.equal(resolveVerboseMode(undefined), true);
  assert.equal(resolveVerboseMode(null), true);
  assert.equal(resolveVerboseMode(true), true);
  assert.equal(resolveVerboseMode(false), false);
});

test('hasLiveAnchoredParent hides live children from wrapper spaces and restores them after parent exits', () => {
  const spParent = { id: 'sp-p', name: 'main-repo', tabs: [{ id: 'tb-p', index: 1, name: 'lead', active: true }] };
  const spWt = { id: 'sp-w', name: 'wt-feature', tabs: [{ id: 'tb-w', index: 1, name: 'worker', active: true }] };
  const spGrand = { id: 'sp-g', name: 'wt-sub', tabs: [{ id: 'tb-g', index: 1, name: 'sub', active: true }] };
  const prog = { key: 'antigravity', name: 'Agent', agent: true };
  const allPanes = [
    { pane: 'p1', tab: 'tb-p', terminal: 'host-a/t1', cwd: '/repo', program: prog },
    { pane: 'p2', tab: 'tb-w', terminal: 'host-a/t2', cwd: '/repo-wt/feature', program: prog },
    { pane: 'p3', tab: 'tb-g', terminal: 'host-a/t3', cwd: '/repo-wt/sub', program: prog },
  ];
  const allAgents = [
    { address: 'host-a/t1', pane: 'p1', space: 'sp-p', tab: 'tb-p', status: 'working', program: prog },
    { address: 'host-a/t2', pane: 'p2', space: 'sp-w', tab: 'tb-w', status: 'working', program: prog },
    { address: 'host-a/t3', pane: 'p3', space: 'sp-g', tab: 'tb-g', status: 'idle', program: prog },
  ];
  const liveTerms = [
    { address: 'host-a/t1', state: 'live' },
    { address: 'host-a/t2', state: 'live', parent: 'host-a/t1', name: 'worker', status: 'working', program: prog },
    { address: 'host-a/t3', state: 'live', parent: 'host-a/t2', name: 'sub', status: 'idle', program: prog },
  ];
  const termByAddr = new Map(liveTerms.map((t) => [t.address, t]));
  const paneTerms = new Set(allPanes.map((p) => p.terminal));
  const agentAddrs = new Set(allAgents.map((a) => a.address));
  assert.equal(hasLiveAnchoredParent('host-a/t1', termByAddr, paneTerms, agentAddrs), false);
  assert.equal(hasLiveAnchoredParent('host-a/t2', termByAddr, paneTerms, agentAddrs), true);
  assert.equal(hasLiveAnchoredParent('host-a/t3', termByAddr, paneTerms, agentAddrs), true);

  const pRes = buildChannelItems(spParent, allPanes, allAgents, liveTerms);
  assert.deepEqual(pRes.tabItems.map((x) => x.address), ['host-a/t1']);
  assert.deepEqual(pRes.subItems.map((x) => x.address), ['host-a/t2', 'host-a/t3']);
  assert.equal(buildChannelItems(spWt, allPanes, allAgents, liveTerms).tabItems.length, 0);
  assert.equal(buildChannelItems(spGrand, allPanes, allAgents, liveTerms).tabItems.length, 0);

  const afterParentExit = liveTerms.filter((t) => t.address !== 'host-a/t1');
  const wRes = buildChannelItems(spWt, allPanes, allAgents, afterParentExit);
  assert.deepEqual(wRes.tabItems.map((x) => x.address), ['host-a/t2']);
  assert.deepEqual(wRes.subItems.map((x) => x.address), ['host-a/t3']);

  assert.deepEqual(filterNavigableAgents(allAgents, allPanes, liveTerms).map((a) => a.address), ['host-a/t1']);
  assert.deepEqual(filterNavigableAgents(allAgents, allPanes, afterParentExit).map((a) => a.address), ['host-a/t2']);

  const paneMap = new Map(allPanes.map((p) => [p.pane, p]));
  const crossSpaceTarget = resolveActiveTarget(spWt, [{ address: 'host-a/t9', tabId: 'tb-w', isAgent: true }], allAgents, paneMap, 'host-a/t1', null, null, null);
  assert.equal(crossSpaceTarget?.address, 'host-a/t9');
});
