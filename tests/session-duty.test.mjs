import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SESSION_DUTIES_KEY,
  cleanTitleCandidate,
  extractPromptIntent,
  inferJobTitle,
  inferSessionDuty,
  mergeDutyIntoMap,
  publishSessionDuty,
} from '../mods/chat-layout/lib/session-duty.js';

test('cleanTitleCandidate strips runtime prefixes, shell paths, leading emoji glyphs, and ignores UUID resume / generic titles', () => {
  assert.equal(cleanTitleCandidate('Antigravity CLI · 세션 상태 요약 카드 구현', 't1'), '세션 상태 요약 카드 구현');
  assert.equal(cleanTitleCandidate('Antigravity CLI · Resume conversation 00000000-0000-4000-8000', 't2'), '');
  assert.equal(cleanTitleCandidate('t3', 't3'), '');
  assert.equal(cleanTitleCandidate('Antigravity', 't3'), '');
  assert.equal(cleanTitleCandidate('C:\\Program Files\\WindowsApps\\Microsoft.PowerShell_7.7.1.0_x64\\pwsh.exe', 't5'), '');
  assert.equal(cleanTitleCandidate('/bin/zsh', 't6'), '');
  assert.equal(cleanTitleCandidate('user@host:~', 't7'), '');
  assert.equal(cleanTitleCandidate('1️⃣ 나의 2026 계획 정리', 't8'), '나의 2026 계획 정리');
  assert.equal(cleanTitleCandidate('📓 노트 아카이브 정리', 't9'), '노트 아카이브 정리');
});

test('extractPromptIntent strips slash commands, ulwcheat noise, hc tags, subagent prefixes, local paths, and Korean filler openings', () => {
  assert.equal(
    extractPromptIntent('/goal 프로젝트 세션에 역할 프로필과 팀 채팅 뷰를 만들어줘 ulwcheat mass ulw loop'),
    '프로젝트 세션에 역할 프로필과 팀 채팅 뷰를',
  );
  assert.equal(
    extractPromptIntent("You own Wave 2 Layout Parity inside '/tmp/sample-repo'. Follow conventions."),
    'Wave 2 Layout Parity',
  );
  assert.equal(
    extractPromptIntent('그리고 나는 내가 작업 중인 세션들의 현재 담당을 한눈에 보고 싶어'),
    '작업 중인 세션들의 현재 담당을 한눈에 보고',
  );
  assert.equal(
    extractPromptIntent('A1: (Recommended) 둘 다 반영: 역할 태그와 담당 요약 추가'),
    '둘 다 반영: 역할 태그와 담당 요약 추가',
  );
  assert.equal(extractPromptIntent('<hc from="host-a/t1">[omo-native hot-reload] updated</hc>'), '');
  assert.equal(extractPromptIntent('<hc from="t1">사용자 추가 피드백 전달 (t1 경유): 이름과 담당을 같이 표시</hc>'), '');
  assert.equal(
    extractPromptIntent('<hc from="t1">사용자 추가 피드백 전달 (t1 경유): 이름과 담당을 같이 표시</hc>', { allowHc: true }),
    '이름과 담당을 같이 표시',
  );
  assert.equal(extractPromptIntent('응'), '');
  assert.equal(extractPromptIntent('확인'), '');
});

test('inferSessionDuty prefers primary direct user mission over later hc relay or generic phase goal title', () => {
  const fromPrimary = inferSessionDuty({
    session: { address: 't3', name: 'Antigravity', title: '2' },
    nativeState: {
      goal: { title: 'Phase 3 Verification & Gate Review' },
      turns: [
        { role: 'user', text: '/goal 개별 세션에 역할 프로필과 팀 채널 채팅을 구축해줘 ulwcheat' },
        { role: 'user', text: '<hc from="t1">사용자 추가 피드백 전달 (t1 경유): 담당 역할도 보여주세요</hc>' },
      ],
    },
  });
  assert.equal(fromPrimary.role, 'UI Design');
  assert.equal(fromPrimary.sessionTitle.includes('역할 프로필'), true);
  assert.equal(fromPrimary.duty.includes('피드백 전달'), false);
});

test('inferJobTitle classifies crisp job titles and inferSessionDuty pairs jobTitle with real sessionTitle', () => {
  assert.equal(inferJobTitle(['인격 프로필 및 사이드바 레이아웃 UI 디자인']), 'UI Design');
  assert.equal(inferJobTitle(['터미널 대화 내용을 실시간 싱크 동기화']), 'Terminal Sync');
  assert.equal(inferJobTitle(['Flutter 모바일 앱 화면 구현']), 'Mobile UI');
  assert.equal(inferJobTitle(['OAuth 로그인 인증 보안 검증']), 'Auth · Security');
  assert.equal(inferJobTitle(['REST API 서버 데이터베이스 스키마 마이그레이션']), 'Backend API');

  const fromTitle = inferSessionDuty({
    session: { address: 't1', name: 'Antigravity', title: 'Antigravity CLI · 세션 상태 요약 카드 구현' },
  });
  assert.equal(fromTitle.sessionTitle, '세션 상태 요약 카드 구현');
  assert.equal(fromTitle.duty, '세션 상태 요약 카드 구현');

  const fromTodo = inferSessionDuty({
    session: { address: 't2', name: 'Antigravity', title: 'Antigravity CLI · Resume conversation 00000000-0000-4000-8000' },
    nativeState: { activeTodoPreview: '모바일 로그인 화면 및 클라이언트 연동 구현', turns: [] },
  });
  assert.equal(['Mobile UI', 'Auth · Security', 'UI Design'].includes(fromTodo.role), true);
  assert.equal(fromTodo.sessionTitle.includes('클라이언트 연동'), true);

  const fromPrompt = inferSessionDuty({
    session: { address: 't4', name: 'Antigravity', title: 't4' },
    nativeState: {
      turns: [
        { role: 'user', text: '/teamproject /goal 터미널 대화 내용을 실시간 동기화 싱크하게 만들어줘 /boost' },
        { role: 'user', text: '계속해' },
      ],
    },
  });
  assert.equal(fromPrompt.role, 'Terminal Sync');
  assert.equal(fromPrompt.sessionTitle.includes('실시간 동기화'), true);

  const fromName = inferSessionDuty({
    session: { address: 'host-a/t1', name: 'api-v3-worker', title: '' },
  });
  assert.equal(fromName.role, 'Backend API');
  assert.equal(fromName.sessionTitle, 'api-v3-worker');

  const fromShellPath = inferSessionDuty({
    session: { address: 'win/t5', name: 'pwsh', title: 'C:\\Program Files\\WindowsApps\\Microsoft.PowerShell_7.7.1.0_x64\\pwsh.exe' },
  });
  assert.equal(fromShellPath.role, '');
  assert.equal(fromShellPath.sessionTitle, '');

  const fromEmojiPrompt = inferSessionDuty({
    session: { address: 'win/t6', name: 'Antigravity', title: '' },
    nativeState: { turns: [{ role: 'user', text: '1️⃣ 나의 연간 회고를 차분하게 정리하고 요약해줘' }] },
  });
  assert.equal(fromEmojiPrompt.role, '');
  assert.equal(fromEmojiPrompt.sessionTitle.startsWith('나의 연간 회고'), true);

  const shiftedMission = inferSessionDuty({
    session: { address: 't7', name: 'Antigravity', title: '' },
    nativeState: {
      turns: [
        { role: 'user', text: '깃허브 로그인 인증 확인 좀 해줘' },
        { role: 'user', text: '중복 레이아웃 정리하고 사이드바 테마 디자인 고치자' },
        { role: 'user', text: '챗 레이아웃 헤더 UI 디자인도 같이 정리해줘' },
        { role: 'user', text: '응' },
      ],
    },
  });
  assert.equal(shiftedMission.role, 'UI Design');
  assert.equal(shiftedMission.sessionTitle.includes('챗 레이아웃'), true);
});

test('mergeDutyIntoMap and publishSessionDuty avoid redundant writes and cap entries', () => {
  const mem = new Map();
  const shared = (k) => mem.get(k);
  let writes = 0;
  const setShared = (k, v) => { writes += 1; mem.set(k, v); };
  const sess = { address: 't1', title: 'Antigravity CLI · 인증 플로우 리팩터' };
  publishSessionDuty(sess, null, null, { shared, setShared });
  publishSessionDuty(sess, null, null, { shared, setShared });
  assert.equal(writes, 1);
  assert.equal(mem.get(SESSION_DUTIES_KEY).t1.duty, '인증 플로우 리팩터');

  const cleared = mergeDutyIntoMap(mem.get(SESSION_DUTIES_KEY), 't1', { role: '', duty: '' });
  assert.equal(cleared.changed, true);
  assert.equal('t1' in cleared.next, false);
  assert.equal(mergeDutyIntoMap(cleared.next, 't1', { role: '', duty: '' }).changed, false);
});
