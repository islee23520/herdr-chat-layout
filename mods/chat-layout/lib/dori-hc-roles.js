const ANSI_RE = /\x1B(?:\][^\x07\x1B]*(?:\x07|\x1B\\)|\[[0-?]*[ -/]*[@-~]|[@-Z\\-_])/g;

const STATUS_META = {
  blocked: { label: '승인 대기', dot: 'blocked', tone: 'blocked' }, working: { label: '응답 중', dot: 'working', tone: 'working' },
  'not-done': { label: '미완료', dot: 'blocked', tone: 'working' }, ready: { label: '보고 완료', dot: 'done', tone: 'info' },
  waiting: { label: '대기', dot: 'idle', tone: 'working' }, done: { label: '완료', dot: 'done', tone: 'done' },
  idle: { label: '실행중', dot: 'idle', tone: 'muted' }, open: { label: '열림', dot: 'idle', tone: 'info' },
  lost: { label: '연결 끊김', dot: 'blocked', tone: 'blocked' }, closed: { label: '종료', dot: 'idle', tone: 'muted' },
};

const CORE_ROLE_META = {
  lead: { roleLabel: '총괄', responsibility: '메인 오케스트레이터 · 요청·레인 총괄' },
  duty: { roleLabel: '당직', responsibility: '상시 모니터링 · 응답·이슈 감시' },
  'duty-loop': { roleLabel: '당직 루프', responsibility: '주기 당직 점검 자동화' },
  'hourly-loop': { roleLabel: '정기 루프', responsibility: '시간별 정기 점검 자동화' },
  watchdog: { roleLabel: '감시', responsibility: '상태 헬스체크 · 이상 감지' },
  heartbeat: { roleLabel: '감시', responsibility: '상태 헬스체크 · 이상 감지' },
  monitor: { roleLabel: '감시', responsibility: '상태 헬스체크 · 이상 감지' },
  reviewer: { roleLabel: '리뷰', responsibility: '변경·결과 독립 검증' },
  review: { roleLabel: '리뷰', responsibility: '변경·결과 독립 검증' },
};

const ROLE_KEYWORDS = [
  [/review|audit/i, '리뷰 담당', '하위 리뷰'],
  [/deploy|release|publish|ship/i, '배포 담당', '하위 배포'],
  [/qa|test|e2e|spec|verify|check/i, '검증 담당', '하위 검증'],
  [/research|investigat|explore|analy/i, '조사 담당', '하위 조사'],
  [/fix|bug|debug|hotfix/i, '수정 담당', '하위 수정'],
  [/doc|docs|readme|plan/i, '기획·문서', '하위 문서'],
  [/ui|design|web|frontend|game/i, 'UI·프론트', '하위 UI'],
  [/tool|cli|infra|ops|sync/i, '도구·운영', '하위 도구'],
];

const cleanText = (val, maxLen = 88) => {
  const s = String(val || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
};

const sameText = (a, b) => {
  const na = String(a || '').trim().toLowerCase();
  const nb = String(b || '').trim().toLowerCase();
  return Boolean(na && nb && na === nb);
};

export const formatDoriHcStatusMeta = (status) =>
  STATUS_META[String(status || '').toLowerCase()] || STATUS_META.idle;

export const formatDoriHcPillText = (counts) => {
  if (!counts) return '';
  if (counts.blockedCount > 0) return `${counts.blockedCount}!/${counts.activeCount}`;
  if (counts.workingCount > 0) return `${counts.workingCount}w/${counts.activeCount}`;
  return counts.activeCount > 0 ? String(counts.activeCount) : '';
};

export const cleanHcScreenTail = (raw, { maxLines = 32, maxCols = 160 } = {}) => {
  const clean = String(raw || '').replace(ANSI_RE, '').replace(/\r/g, '');
  const lines = clean.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim().length > 0);
  return lines.slice(-maxLines).map((l) => (l.length > maxCols ? `${l.slice(0, maxCols - 1)}…` : l));
};

const inferLaneRoleLabel = (kind, { key, title, group, role }) => {
  if (kind === 'role') {
    const rk = String(role || key || '').trim().toLowerCase();
    return CORE_ROLE_META[rk]?.roleLabel || cleanText(role || key || '코어', 16);
  }
  const grp = cleanText(group, 16);
  if (grp) return grp;
  const hay = `${key || ''} ${title || ''}`;
  for (const [re, laneLbl, childLbl] of ROLE_KEYWORDS) {
    if (re.test(hay)) return kind === 'child' ? childLbl : laneLbl;
  }
  return kind === 'child' ? '하위 워커' : '작업 레인';
};

export const describeDoriHcRole = ({
  kind = 'lane', key = '', title = '', role = '', group = '', done = '',
  folder = '', agent = '', model = '', liveTitle = '', progressPreview = '', parentLabel = '',
} = {}) => {
  const roleLabel = inferLaneRoleLabel(kind, { key, title, group, role });
  const cleanLive = cleanText(liveTitle);
  const distinctLive = (cleanLive && !sameText(cleanLive, title) && !sameText(cleanLive, key) && !sameText(cleanLive, role)) ? cleanLive : '';

  if (kind === 'role') {
    const rk = String(role || key || '').trim().toLowerCase();
    const base = CORE_ROLE_META[rk]?.responsibility || cleanText(folder) || '코어 상주 세션';
    return { roleLabel, responsibility: distinctLive ? cleanText(`${base} · ${distinctLive}`) : base };
  }
  if (kind === 'child') {
    const parentHint = parentLabel ? `${cleanText(parentLabel, 24)} 하위` : '';
    const detail = distinctLive
      || cleanText([folder, parentHint, agent].filter(Boolean).join(' · '))
      || (parentHint ? `${parentHint} 실행` : '하위 실행 세션');
    return { roleLabel, responsibility: detail };
  }
  const cleanDone = cleanText(String(done || '').replace(/^목표:\s*/i, ''));
  if (cleanDone && !sameText(cleanDone, title)) return { roleLabel, responsibility: cleanDone };
  const cleanProg = cleanText(String(progressPreview || '').replace(/^목표:\s*/i, ''));
  if (cleanProg && !sameText(cleanProg, title) && !sameText(cleanProg, key)) {
    return { roleLabel, responsibility: cleanProg };
  }
  if (distinctLive) return { roleLabel, responsibility: distinctLive };
  const ctxParts = [cleanText(group, 20), cleanText(folder, 40), cleanText(agent || model, 24)].filter(Boolean);
  return {
    roleLabel,
    responsibility: ctxParts.length ? cleanText(ctxParts.join(' · ')) : '지정 레인 작업',
  };
};
