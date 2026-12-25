import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_ROOM_SESSIONS,
  ROOM_PREFIX,
  ROOM_WINDOW_INIT,
  ROOM_WINDOW_STEP,
  buildPersonaMentionCandidates,
  buildProjectRoomFeed,
  classifyRoomMessage,
  collectProjectSessions,
  detectPersonaMention,
  extractReportTitle,
  filterPersonaMentions,
  isRoomAddress,
  makeRoomAddress,
  makeRoomTarget,
  parseRoomAddress,
  resolveRoomRecipients,
  roomSentKey,
  roomSpaceIdFromAddress,
  roomWorkspaceCwdFromAddress,
  splicePersonaMention,
} from '../mods/chat-layout/lib/project-room.js';
import { isBroadWorkspacePath } from '../mods/chat-layout/lib/room-scope.js';

describe('project-room address & target helpers', () => {
  it('handles room:// constants and address helpers', () => {
    assert.equal(ROOM_PREFIX, 'room://');
    assert.equal(ROOM_WINDOW_INIT, 40);
    assert.equal(ROOM_WINDOW_STEP, 30);
    assert.equal(MAX_ROOM_SESSIONS, 10);
    assert.equal(makeRoomAddress('sp-1'), 'room://sp-1');
    assert.equal(isRoomAddress('room://sp-1'), true);
    assert.equal(isRoomAddress('dori://local'), false);
    assert.equal(roomSpaceIdFromAddress('room://sp-1'), 'sp-1');
    assert.equal(roomSpaceIdFromAddress('node/term-1'), '');
  });

  it('aggregates room target status by blocked > working > done > idle', () => {
    const sp = { id: 'sp-a', name: 'alpha-repo', folder: '/srv/work/alpha-repo', machine: 'node-a' };
    const blocked = makeRoomTarget(sp, [
      { address: 'node-a/t1', status: 'working', isAgent: true },
      { address: 'node-a/t2', status: 'blocked', isAgent: true },
    ]);
    assert.equal(blocked.address, 'room://sp-a');
    assert.equal(blocked.isRoom, true);
    assert.equal(blocked.name, '# alpha-repo');
    assert.equal(blocked.tabLabel, '채널 룸');
    assert.equal(blocked.folder, 'alpha-repo');
    assert.equal(blocked.status, 'blocked');
    assert.equal(blocked.memberCount, 2);
    assert.equal(blocked.workingCount, 1);
    assert.equal(blocked.blockedCount, 1);
    assert.equal(blocked.liveCount, 2);

    assert.equal(makeRoomTarget(sp, [{ address: 'node-a/t1', status: 'working', isAgent: true }]).status, 'working');
    assert.equal(makeRoomTarget(sp, [{ address: 'node-a/t1', status: 'done', isAgent: true }]).status, 'done');
    assert.equal(makeRoomTarget(sp, []).status, 'idle');
  });
});

describe('collectProjectSessions', () => {
  it('merges tabs, sub-terminals, cwd/where headless terminals, attaches lanes, and caps at 10', () => {
    const space = { id: 'sp-1', name: 'demo-app', folder: '/srv/projects/demo-app', machine: 'host-a', tabs: [{ id: 'tab-1', index: 1, active: true }] };
    const allPanes = [{ pane: 'p-1', tab: 'tab-1', terminal: 'host-a/term-tab', name: 'MainAgent', cwd: '/srv/projects/demo-app', status: 'done' }];
    const allAgents = [{ address: 'host-a/term-tab', pane: 'p-1', space: 'sp-1', tab: 'tab-1', tab_index: 1, status: 'done', program: { name: 'codex', agent: true } }];
    const liveTerminals = [
      { address: 'host-a/term-tab', state: 'live', cwd: '/srv/projects/demo-app' },
      { address: 'host-a/term-sub', state: 'live', parent: 'host-a/term-tab', cwd: '/srv/projects/demo-app', status: 'working', program: { name: 'codex', agent: true } },
      { address: 'host-a/term-headless-cwd', state: 'live', cwd: '/srv/projects/demo-app/packages/ui', status: 'blocked', program: { name: 'agy', agent: true } },
      { address: 'host-a/term-headless-where', state: 'live', cwd: '/tmp/other', where: 'demo-app / worker', status: 'done', program: { name: 'claude', agent: true } },
      { address: 'host-b/term-other-machine', state: 'live', cwd: '/srv/projects/demo-app', status: 'working', program: { name: 'codex', agent: true } },
      { address: 'host-a/term-unrelated', state: 'live', cwd: '/srv/projects/other-app', status: 'working', program: { name: 'codex', agent: true } },
    ];
    const doriHcData = {
      lanes: [
        { address: 'term-headless-cwd', machine: 'host-a', reports: ['Checked layout'], checkpoints: ['Step 1'], claimEvidence: ['Verified'], done: false, title: 'UI Fix' },
      ],
    };

    const sessions = collectProjectSessions({ space, allPanes, allAgents, liveTerminals, doriHcData });
    assert.deepEqual(
      sessions.map((s) => s.address),
      ['host-a/term-headless-cwd', 'host-a/term-sub', 'host-a/term-tab', 'host-a/term-headless-where'],
    );
    assert.equal(sessions[0].isHeadless, true);
    assert.deepEqual(sessions[0].hcLaneReports, ['Checked layout']);
    assert.deepEqual(sessions[0].hcClaimEvidence, ['Verified']);
    assert.equal(sessions[0].hcLaneTitle, 'UI Fix');

    const extraHeadless = Array.from({ length: 12 }, (_, idx) => ({
      address: `host-a/extra-${idx}`,
      state: 'live',
      cwd: '/srv/projects/demo-app',
      status: idx === 11 ? 'blocked' : 'idle',
      program: { name: 'codex', agent: true },
    }));
    const capped = collectProjectSessions({ space, allPanes, allAgents, liveTerminals: [...liveTerminals, ...extraHeadless] });
    assert.equal(capped.length, MAX_ROOM_SESSIONS);
    assert.equal(capped[0].status, 'blocked');
    assert.equal(capped.some((s) => s.address === 'host-a/extra-11'), true);
  });

  it('strictly isolates same-machine spaces even when space.folder is swapped, broad, or terminals belong to another space', () => {
    const spaceA = { id: 'host-a/sp-a', name: 'repo-alpha', folder: '/srv/work/repo-beta', machine: 'host-a', tabs: [{ id: 'host-a/tab-a', index: 1, active: true }] };
    const spaceB = { id: 'host-a/sp-b', name: 'repo-beta', folder: '/srv/work/repo-alpha', machine: 'host-a', tabs: [{ id: 'host-a/tab-b', index: 1, active: true }] };
    const spaceHome = { id: 'host-a/sp-home', name: 'home-ws', folder: '/home/devuser', machine: 'host-a', tabs: [{ id: 'host-a/tab-h', index: 1, active: true }] };
    const spaceContainer = { id: 'host-a/sp-root', name: 'workspace', folder: '/Users/devuser/workspace', machine: 'host-a', tabs: [] };
    const allSpaces = [spaceA, spaceB, spaceHome, spaceContainer];
    const allPanes = [
      { pane: 'p-a', tab: 'host-a/tab-a', terminal: 'host-a/t-a', cwd: '/srv/work/repo-alpha', status: 'working' },
      { pane: 'p-b', tab: 'host-a/tab-b', terminal: 'host-a/t-b', cwd: '/srv/work/repo-beta', status: 'working' },
      { pane: 'p-h', tab: 'host-a/tab-h', terminal: 'host-a/t-h', cwd: '/home/devuser', status: 'done' },
    ];
    const allAgents = [
      { address: 'host-a/t-a', pane: 'p-a', space: 'host-a/sp-a', tab: 'host-a/tab-a', tab_index: 1, status: 'working', program: { name: 'agy', agent: true } },
      { address: 'host-a/t-b', pane: 'p-b', space: 'host-a/sp-b', tab: 'host-a/tab-b', tab_index: 1, status: 'working', program: { name: 'agy', agent: true } },
      { address: 'host-a/t-h', pane: 'p-h', space: 'host-a/sp-home', tab: 'host-a/tab-h', tab_index: 1, status: 'done', program: { name: 'agy', agent: true } },
    ];
    const liveTerminals = [
      { address: 'host-a/t-a', state: 'live', cwd: '/srv/work/repo-alpha', where: 'repo-alpha / 1' },
      { address: 'host-a/t-b', state: 'live', cwd: '/srv/work/repo-beta', where: 'repo-beta / 1' },
      { address: 'host-a/t-b-child', state: 'live', parent: 'host-a/t-b', cwd: '/srv/work/repo-alpha', status: 'working', program: { name: 'codex', agent: true } },
      { address: 'host-a/t-h', state: 'live', cwd: '/home/devuser', where: 'home-ws / 1' },
      { address: 'host-a/t-home-child-proj', state: 'live', cwd: '/home/devuser/projects/other-repo', status: 'working', program: { name: 'codex', agent: true } },
      { address: 'host-a/t-container-child', state: 'live', cwd: '/Users/devuser/workspace/sub-proj', status: 'working', program: { name: 'codex', agent: true } },
      { address: 'host-a/t-alpha-headless', state: 'live', cwd: '/srv/work/repo-alpha/packages/web', status: 'done', program: { name: 'codex', agent: true } },
      { address: 'host-a/t-beta-where', state: 'live', cwd: '/srv/work/repo-alpha', where: 'repo-beta / 2', status: 'working', program: { name: 'codex', agent: true } },
    ];

    const sessA = collectProjectSessions({ space: spaceA, allSpaces, allPanes, allAgents, liveTerminals });
    assert.deepEqual(sessA.map((s) => s.address), ['host-a/t-a', 'host-a/t-alpha-headless']);

    const sessB = collectProjectSessions({ space: spaceB, allSpaces, allPanes, allAgents, liveTerminals });
    assert.deepEqual(sessB.map((s) => s.address), ['host-a/t-b', 'host-a/t-b-child', 'host-a/t-beta-where']);

    const sessHome = collectProjectSessions({ space: spaceHome, allSpaces, allPanes, allAgents, liveTerminals });
    assert.deepEqual(sessHome.map((s) => s.address), ['host-a/t-h']);

    const sessContainer = collectProjectSessions({ space: spaceContainer, allSpaces, allPanes, allAgents, liveTerminals });
    assert.deepEqual(sessContainer.map((s) => s.address), []);

    assert.equal(isBroadWorkspacePath('/home/devuser'), true);
    assert.equal(isBroadWorkspacePath('C:\\Users\\devuser'), true);
    assert.equal(isBroadWorkspacePath('/Users/devuser/workspace'), true);
    assert.equal(isBroadWorkspacePath('/Users/devuser/workspace/my-app'), false);
  });

  it('scopes multi-workspace single-space rooms via ::ws= address without cross-leaking members or sent keys', () => {
    const space = {
      id: 'host-a/sp-multi',
      name: 'shared-space',
      folder: '/srv/work',
      machine: 'host-a',
      tabs: [{ id: 'tb-1', index: 1, active: true }, { id: 'tb-2', index: 2, active: false }],
    };
    const allPanes = [
      { pane: 'p-1', tab: 'tb-1', terminal: 'host-a/t1', cwd: '/srv/work/proj-a', status: 'working' },
      { pane: 'p-2', tab: 'tb-2', terminal: 'host-a/t2', cwd: '/srv/work/proj-b', status: 'working' },
    ];
    const allAgents = [
      { address: 'host-a/t1', pane: 'p-1', space: space.id, tab: 'tb-1', tab_index: 1, status: 'working', program: { name: 'agy', agent: true } },
      { address: 'host-a/t2', pane: 'p-2', space: space.id, tab: 'tb-2', tab_index: 2, status: 'working', program: { name: 'agy', agent: true } },
    ];
    const liveTerminals = [
      { address: 'host-a/t1', state: 'live', cwd: '/srv/work/proj-a', where: 'shared-space / 1' },
      { address: 'host-a/t1-sub', state: 'live', parent: 'host-a/t1', cwd: '/srv/work/proj-a', status: 'done', program: { name: 'codex', agent: true } },
      { address: 'host-a/t2', state: 'live', cwd: '/srv/work/proj-b', where: 'shared-space / 2' },
      { address: 'host-a/t2-headless', state: 'live', cwd: '/srv/work/proj-b/api', where: 'shared-space / 3', status: 'done', program: { name: 'codex', agent: true } },
    ];

    const addrA = makeRoomAddress(space.id, '/srv/work/proj-a');
    assert.deepEqual(parseRoomAddress(addrA), { spaceId: 'host-a/sp-multi', workspaceCwd: '/srv/work/proj-a' });
    assert.equal(roomSpaceIdFromAddress(addrA), 'host-a/sp-multi');
    assert.equal(roomWorkspaceCwdFromAddress(addrA), '/srv/work/proj-a');

    const sessA = collectProjectSessions({ space, workspaceCwd: '/srv/work/proj-a', allPanes, allAgents, liveTerminals });
    assert.deepEqual(sessA.map((s) => s.address), ['host-a/t1', 'host-a/t1-sub']);

    const sessB = collectProjectSessions({ space, workspaceCwd: '/srv/work/proj-b', allPanes, allAgents, liveTerminals });
    assert.deepEqual(sessB.map((s) => s.address), ['host-a/t2', 'host-a/t2-headless']);

    const tgtA = makeRoomTarget(space, sessA, '/srv/work/proj-a');
    const tgtB = makeRoomTarget(space, sessB, '/srv/work/proj-b');
    assert.equal(tgtA.address, addrA);
    assert.notEqual(roomSentKey(tgtA), roomSentKey(tgtB));
    assert.equal(roomSentKey(makeRoomTarget(space, sessA)), space.id);
  });
});

describe('extractReportTitle & classifyRoomMessage', () => {
  it('extracts markdown headings and classifies approval, progress, claim, structured report, and chat', () => {
    assert.equal(extractReportTitle('Intro line\n## Build Verification Summary\nDetails'), 'Build Verification Summary');
    assert.equal(extractReportTitle('Plain first line that is fairly concise'), 'Plain first line that is fairly concise');

    const appr = classifyRoomMessage({ turn: { text: 'Need permission' }, pendingPrompt: { title: 'Run migration?' } });
    assert.deepEqual(appr, { kind: 'approval', badgeLabel: '승인 요청', title: 'Run migration?', tone: 'blocked' });

    const prog = classifyRoomMessage({ turn: { kind: 'checkpoint', step: 'Running unit tests', text: 'Working' } });
    assert.deepEqual(prog, { kind: 'progress', badgeLabel: '진행 상황', title: 'Running unit tests', tone: 'working' });

    const claim = classifyRoomMessage({ turn: { reportKind: 'claim', text: '# Done Task\nAll checks green' } });
    assert.deepEqual(claim, { kind: 'report', badgeLabel: '완료 보고', title: 'Done Task', tone: 'done' });

    const headingRep = classifyRoomMessage({ turn: { text: '## API Audit\nLooks solid.' } });
    assert.equal(headingRep.kind, 'report');
    assert.equal(headingRep.badgeLabel, '리포트');
    assert.equal(headingRep.title, 'API Audit');

    const tableRep = classifyRoomMessage({ turn: { text: 'Results:\n| Check | Status |\n| --- | --- |\n| lint | ok |' } });
    assert.equal(tableRep.kind, 'report');

    const bulletRep = classifyRoomMessage({ turn: { text: '- Item 1\n- Item 2\n- Item 3' } });
    assert.equal(bulletRep.kind, 'report');

    const chat = classifyRoomMessage({ turn: { text: 'Working on the parser edge case now.' } });
    assert.deepEqual(chat, { kind: 'chat', badgeLabel: '', title: '', tone: 'persona' });
  });
});

describe('buildProjectRoomFeed', () => {
  it('merges turns chronologically, groups consecutive chats <= 3m, never collapses reports, and preserves missing-ts order', () => {
    const sessions = [
      { address: 'a/1', status: 'working', createdMs: 1700000000000, hcLaneReports: ['# Lane Summary\nAll unit tests passed.'] },
      { address: 'a/2', status: 'blocked', createdMs: 1700000050000 },
    ];
    const personaMap = new Map([
      ['a/1', { id: 'p-nova', handle: 'Nova', displayName: 'Nova' }],
      ['a/2', { id: 'p-sora', handle: 'Sora', displayName: 'Sora' }],
    ]);
    const nativeDataMap = new Map([
      ['a/1', {
        turns: [
          { role: 'agent', text: 'First chat line', at: '2026-12-25T01:00:00Z' },
          { role: 'agent', text: 'Second chat line quickly', at: '2026-12-25T01:01:00Z' },
          { role: 'agent', text: '# Release Report\nReady to ship.', at: '2026-12-25T01:02:00Z' },
          { role: 'agent', text: 'Chat after report', at: '2026-12-25T01:03:00Z' },
          { role: 'agent', text: 'Chat much later', at: '2026-12-25T01:10:00Z' },
        ],
        activeTodoPreview: 'Implementing parser tests',
      }],
      ['a/2', {
        turns: [{ role: 'agent', text: 'Midway ping from Sora', at: '2026-12-25T01:01:30Z' }],
        pendingPrompt: { title: 'Approve schema push?', text: 'Schema push awaits approval' },
      }],
    ]);
    const roomSent = [
      { id: 'u1', text: '@Nova check status', recipients: ['a/1'], targetAddr: 'a/1', deliveryStatus: 'sent', at: '2026-12-25T01:00:30Z' },
    ];

    const res = buildProjectRoomFeed({ sessions, personaMap, nativeDataMap, roomSent });
    assert.equal(res.totalCount, 10);
    assert.equal(res.approvalCount, 1);
    assert.equal(res.reportCount, 4);

    // Consecutive Nova chat after user message breaks, then Sora breaks Nova, etc.
    const reportItems = res.items.filter((it) => it.kind !== 'chat');
    for (const r of reportItems) assert.equal(r.compact, false);

    // Test consecutive grouping directly on adjacent chats within 180s vs >180s
    const gRes = buildProjectRoomFeed({
      sessions: [{ address: 'a/1', status: 'done' }],
      personaMap,
      nativeDataMap: new Map([
        ['a/1', {
          turns: [
            { role: 'agent', text: 'Msg 1', at: '2026-12-25T02:00:00Z' },
            { role: 'agent', text: 'Msg 2', at: '2026-12-25T02:02:00Z' },
            { role: 'agent', text: '# Report', at: '2026-12-25T02:02:30Z' },
            { role: 'agent', text: 'Msg 3', at: '2026-12-25T02:03:00Z' },
            { role: 'agent', text: 'Msg 4', at: '2026-12-25T02:08:00Z' },
          ],
        }],
      ]),
    });
    assert.deepEqual(gRes.items.map((it) => it.compact), [false, true, false, false, false]);

    // Filter tests preserve pre-filter counts
    const repOnly = buildProjectRoomFeed({ sessions, personaMap, nativeDataMap, roomSent, filter: 'reports' });
    assert.equal(repOnly.totalCount, 10);
    assert.equal(repOnly.items.length, 4);
    assert.equal(repOnly.items.every((it) => it.kind !== 'chat'), true);

    const apprOnly = buildProjectRoomFeed({ sessions, personaMap, nativeDataMap, roomSent, filter: 'approvals' });
    assert.equal(apprOnly.items.length, 1);
    assert.equal(apprOnly.items[0].kind, 'approval');

    const byPersona = buildProjectRoomFeed({ sessions, personaMap, nativeDataMap, roomSent, filterPersonaAddr: 'a/1' });
    assert.equal(byPersona.items.every((it) => it.address === 'a/1' || it.recipients?.includes('a/1')), true);
    assert.equal(byPersona.items.some((it) => it.role === 'user' && it.text.includes('@Nova')), true);

    // Missing-timestamp deterministic stability
    const trInput = {
      sessions: [
        { address: 'a/1', createdMs: 1000 },
        { address: 'a/2', createdMs: 2000 },
      ],
      transcriptMap: new Map([
        ['a/1', { turns: [{ role: 'agent', text: 'Screen line 1' }, { role: 'agent', text: 'Screen line 2' }] }],
        ['a/2', { turns: [{ role: 'agent', text: 'Other line 1' }] }],
      ]),
    };
    const run1 = buildProjectRoomFeed(trInput).items.map((it) => `${it.address}:${it.text}`);
    const run2 = buildProjectRoomFeed(trInput).items.map((it) => `${it.address}:${it.text}`);
    assert.deepEqual(run1, run2);
    assert.deepEqual(run1, ['a/1:Screen line 1', 'a/1:Screen line 2', 'a/2:Other line 1']);
  });

  it('deduplicates echoed target user turns against single, multi, @all, and includeContext roomSent entries', () => {
    const sessions = [{ address: 'a/1', status: 'done' }, { address: 'a/2', status: 'done' }];
    const personaMap = new Map([['a/1', { id: 'p1', handle: 'nova', displayName: 'Nova' }], ['a/2', { id: 'p2', handle: 'sora', displayName: 'Sora' }]]);
    const baseAt = '2026-12-25T03:00:00Z';
    const roomSent = [
      { id: 'r1', text: '@nova check build', cleanText: 'check build', recipients: ['a/1'], deliveryStatus: 'sent', at: baseAt },
      { id: 'r2', text: '@all sync status', cleanText: 'sync status', recipients: ['a/1', 'a/2'], deliveryStatus: 'sent', at: '2026-12-25T03:01:00Z' },
    ];
    const nativeDataMap = new Map([
      ['a/1', { turns: [
        { role: 'user', text: '[To: Nova (AGY)]\ncheck build', at: '2026-12-25T03:00:02Z' },
        { role: 'agent', text: 'Build is green.', at: '2026-12-25T03:00:10Z' },
        { role: 'user', text: '[To: Nova (AGY)]\nsync status', at: '2026-12-25T03:01:02Z' },
      ] }],
      ['a/2', { turns: [
        { role: 'user', text: 'sync status', at: '2026-12-25T03:01:03Z' },
        { role: 'agent', text: 'Tests pass.', at: '2026-12-25T03:01:10Z' },
      ] }],
    ]);
    const res = buildProjectRoomFeed({ sessions, personaMap, nativeDataMap, roomSent });
    const users = res.items.filter((it) => it.role === 'user');
    assert.equal(users.length, 2, 'single + @all broadcast must render once each, never 2x or 1+N');
    assert.deepEqual(users.map((u) => u.text), ['@nova check build', '@all sync status']);

    // Without in-memory roomSent (after reload), identical user broadcasts within 15s collapse into 1 entry with merged recipients
    const reloaded = buildProjectRoomFeed({ sessions, personaMap, nativeDataMap, roomSent: [] });
    const relUsers = reloaded.items.filter((it) => it.role === 'user');
    assert.equal(relUsers.length, 2);
    assert.equal(relUsers[0].text, 'check build');
    assert.deepEqual(relUsers[1].recipients, ['a/1', 'a/2']);
  });
});

describe('persona mention detection, filtering, splicing, and recipient routing', () => {
  const sessions = [
    { address: 'n/1', name: 'Codex-1', status: 'working', isAgent: true },
    { address: 'n/2', name: 'AGY-2', status: 'done', isAgent: true },
    { address: 'n/3', name: 'Shell-3', status: 'idle', isAgent: false },
  ];
  const personaMap = new Map([
    ['n/1', { id: 'p1', handle: 'Nova', displayName: '노바', role: 'Backend' }],
    ['n/2', { id: 'p2', handle: 'Sora', displayName: '소라', role: 'Frontend' }],
    ['n/3', { id: 'p3', handle: 'Koi', displayName: '코이', role: 'Shell' }],
  ]);

  it('detects and splices @mention at mid-sentence cursor and filters candidates', () => {
    const draft = '안녕 @No 확인 부탁해';
    const det = detectPersonaMention(draft, false, 6);
    assert.deepEqual(det, { open: true, query: 'No', startIndex: 3, endIndex: 6 });

    assert.equal(detectPersonaMention('dev@example.com', false).open, false);
    assert.equal(detectPersonaMention('@Nova', false, '@Nova', 5).open, false, 'Esc dismissal closes active @mention popup');
    assert.equal(detectPersonaMention('@Nova ', false, '@Nova', 6).open, false);
    assert.equal(detectPersonaMention('@Nova!', false, '@Nova', 6).open, true, 'typing resumes mention popup after dismissal');
    assert.equal(detectPersonaMention('@Nova', true, '@Nova', 5).open, true, 'manual @ reopen overrides dismissal');

    const cands = buildPersonaMentionCandidates(sessions, personaMap);
    assert.equal(cands[0].handle, 'all');
    assert.equal(cands[0].isAll, true);
    assert.equal(filterPersonaMentions(cands, 'no')[0].handle, 'Nova');

    const spliced = splicePersonaMention(draft, det, cands[1]);
    assert.equal(spliced.text, '안녕 @Nova 확인 부탁해');
    assert.equal(spliced.cursor, 9);
  });

  it('resolves @Nova, @Nova @Sora, @all, emails, and fallback chain', () => {
    const single = resolveRoomRecipients({ text: '@Nova run tests', sessions, personaMap });
    assert.equal(single.mode, 'mention');
    assert.deepEqual(single.targets.map((s) => s.address), ['n/1']);
    assert.deepEqual(single.matchedHandles, ['Nova']);
    assert.equal(single.cleanText, 'run tests');

    const multi = resolveRoomRecipients({ text: '@Nova @Sora @Nova sync API', sessions, personaMap });
    assert.equal(multi.mode, 'mention');
    assert.deepEqual(multi.targets.map((s) => s.address), ['n/1', 'n/2']);
    assert.deepEqual(multi.matchedHandles, ['Nova', 'Sora']);
    assert.equal(multi.cleanText, 'sync API');

    const bcast = resolveRoomRecipients({ text: '@all check build', sessions, personaMap });
    assert.equal(bcast.mode, 'broadcast');
    assert.deepEqual(bcast.targets.map((s) => s.address), ['n/1', 'n/2']);
    assert.equal(bcast.cleanText, 'check build');

    const emailOnly = resolveRoomRecipients({ text: 'send mail to dev@example.com', sessions, personaMap });
    assert.equal(emailOnly.mode, 'none');
    assert.deepEqual(emailOnly.targets, []);
    assert.equal(emailOnly.cleanText, 'send mail to dev@example.com');

    const replyFb = resolveRoomRecipients({ text: 'go ahead', sessions, personaMap, replyTargetAddr: 'n/2', defaultTargetAddr: 'n/1' });
    assert.equal(replyFb.mode, 'reply');
    assert.deepEqual(replyFb.targets.map((s) => s.address), ['n/2']);

    const defAll = resolveRoomRecipients({ text: 'status?', sessions, personaMap, defaultTargetAddr: '__all__' });
    assert.equal(defAll.mode, 'broadcast');
    assert.deepEqual(defAll.targets.map((s) => s.address), ['n/1', 'n/2']);

    const defOne = resolveRoomRecipients({ text: 'status?', sessions, personaMap, defaultTargetAddr: 'n/1' });
    assert.equal(defOne.mode, 'default');
    assert.deepEqual(defOne.targets.map((s) => s.address), ['n/1']);

    const singleLive = resolveRoomRecipients({ text: 'status?', sessions: [sessions[0]], personaMap });
    assert.equal(singleLive.mode, 'single');
    assert.deepEqual(singleLive.targets.map((s) => s.address), ['n/1']);
  });
});
