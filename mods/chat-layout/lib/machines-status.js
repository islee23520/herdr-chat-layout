import { isRealAgent } from './channels.js';
import { agentMachine } from './sidebar-groups.js';

export const formatBytes = (raw) => {
  const n = Number(raw) || 0;
  if (n <= 0) return '0 B';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
};

export const formatRelativeSync = (iso, nowMs = Date.now()) => {
  if (!iso) return '';
  const ts = Date.parse(String(iso));
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return '방금';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}분 전`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}시간 전`;
  return `${Math.floor(diffSec / 86400)}일 전`;
};

export const describeMeshLine = (line) => {
  switch (String(line || '').toLowerCase()) {
    case 'self': return { label: '본인 (로컬)', dot: 'done', rank: 0, healthy: true };
    case 'connected': return { label: '연결됨', dot: 'done', rank: 1, healthy: true };
    case 'connecting': return { label: '연결 중', dot: 'working', rank: 2, healthy: false };
    case 'absent': return { label: '오프라인', dot: 'idle', rank: 3, healthy: false };
    case 'unreachable': return { label: '연결 불가', dot: 'blocked', rank: 4, healthy: false };
    case 'hc_missing': return { label: 'hc 미설치', dot: 'blocked', rank: 4, healthy: false };
    case 'incompatible': return { label: '버전 불일치', dot: 'blocked', rank: 4, healthy: false };
    default: return { label: String(line || '알 수 없음'), dot: 'idle', rank: 5, healthy: false };
  }
};

export const formatRelayHost = (relayUrl) => {
  const s = String(relayUrl || '').trim();
  if (!s) return '';
  return s.replace(/^wss?:\/\//i, '').replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
};

export const mergeMachineStatus = ({ probe = null, herdrMachines = [], spaces = [], agents = [], nowMs = Date.now() } = {}) => {
  const p = probe && typeof probe === 'object' ? probe : {};
  const hcList = Array.isArray(p.hcMachines) ? p.hcMachines : [];
  const meshList = Array.isArray(p.meshMembers) ? p.meshMembers : [];
  const trafficMap = (p.peersTraffic && typeof p.peersTraffic === 'object') ? p.peersTraffic : {};

  const spacesByMach = new Map();
  for (const sp of Array.isArray(spaces) ? spaces : []) {
    const k = sp?.machine || '__local__';
    if (!spacesByMach.has(k)) spacesByMach.set(k, []);
    if (sp?.name) spacesByMach.get(k).push(String(sp.name));
  }

  const agentsByMach = new Map();
  for (const a of (Array.isArray(agents) ? agents : []).filter(isRealAgent)) {
    const k = agentMachine(a?.address) || '__local__';
    const cur = agentsByMach.get(k) || { total: 0, working: 0, blocked: 0 };
    cur.total += 1;
    if (a.status === 'working') cur.working += 1;
    if (a.status === 'blocked') cur.blocked += 1;
    agentsByMach.set(k, cur);
  }

  const byKey = new Map();
  const ensure = (key, name) => {
    if (!byKey.has(key)) {
      byKey.set(key, {
        key,
        name: key === '__local__' ? null : name,
        label: key === '__local__' ? 'This machine' : name,
        isSelf: key === '__local__',
        host: '',
        line: key === '__local__' ? 'self' : 'unknown',
        lineReason: '',
        hcState: key === '__local__' ? 'connected' : '',
        hcVersion: key === '__local__' ? String(p.hcVersion || '').replace(/^hc\s+/i, '') : '',
        viaMesh: false,
        presence: key === '__local__',
        lastSync: '',
        fingerprintShort: '',
        received: 0,
        sent: 0,
        spaces: spacesByMach.get(key) || [],
        agents: agentsByMach.get(key) || { total: 0, working: 0, blocked: 0 },
      });
    }
    return byKey.get(key);
  };

  ensure('__local__', null);

  for (const hm of Array.isArray(herdrMachines) ? herdrMachines : []) {
    const nm = hm?.name ? String(hm.name) : null;
    const row = ensure(nm || '__local__', nm);
    if (hm?.status === 'ready' && row.line === 'unknown') row.line = 'connected';
    else if (hm?.status === 'loading' && row.line === 'unknown') row.line = 'connecting';
    else if (hm?.status === 'unavailable' && row.line === 'unknown') row.line = 'unreachable';
  }

  for (const hcM of hcList) {
    if (!hcM?.name) continue;
    const row = ensure(hcM.name, hcM.name);
    row.host = hcM.host || row.host;
    row.hcState = hcM.state || row.hcState;
    row.hcVersion = hcM.version || row.hcVersion;
    row.viaMesh = Boolean(hcM.viaMesh);
    if (row.line === 'unknown') {
      row.line = hcM.state === 'connected' ? 'connected' : (hcM.state === 'connecting' ? 'connecting' : 'unreachable');
    }
  }

  for (const mb of meshList) {
    if (mb.kind && mb.kind !== 'machine') continue;
    const isSelf = mb.line === 'self';
    const key = isSelf ? '__local__' : (mb.name || mb.meshName);
    if (!key) continue;
    const row = ensure(key, mb.name || mb.meshName);
    row.isSelf = isSelf;
    if (isSelf && mb.name) row.host = row.host || mb.name;
    row.line = mb.line || row.line;
    row.lineReason = mb.lineReason ? String(mb.lineReason) : '';
    row.presence = Boolean(mb.presence || isSelf);
    row.lastSync = formatRelativeSync(mb.lastSync, nowMs);
    row.fingerprintShort = mb.fingerprintShort || '';
    row.viaMesh = true;
    const tr = trafficMap[mb.name] || trafficMap[mb.meshName];
    if (tr) { row.received = tr.received || 0; row.sent = tr.sent || 0; }
  }

  // Prefer live hc `connected` over stale mesh `connecting` (per Doriterm mesh.md rule).
  for (const row of byKey.values()) {
    if (!row.isSelf && row.line === 'connecting' && row.hcState === 'connected') row.line = 'connected';
    const tr = !row.received && !row.sent && row.name ? trafficMap[row.name] : null;
    if (tr) { row.received = tr.received || 0; row.sent = tr.sent || 0; }
    row.lineInfo = describeMeshLine(row.line);
    row.transport = row.isSelf ? 'Local' : (row.viaMesh ? 'Mesh E2EE' : 'SSH');
  }

  const rows = [...byKey.values()].sort((a, b) =>
    a.lineInfo.rank - b.lineInfo.rank || b.agents.total - a.agents.total || a.label.localeCompare(b.label)
  );

  const connectedCount = rows.filter((r) => r.lineInfo.healthy).length;
  const connectingCount = rows.filter((r) => r.line === 'connecting').length;
  const issueCount = rows.filter((r) => r.lineInfo.dot === 'blocked').length;
  const activeAgents = rows.reduce((n, r) => n + r.agents.total, 0);
  const activeSpaces = rows.reduce((n, r) => n + r.spaces.length, 0);
  const uplinkState = p.uplink?.state || (p.hostAvailable ? 'unknown' : 'local-only');

  return {
    rows,
    devices: Array.isArray(p.devices) ? p.devices : [],
    revoked: Array.isArray(p.revoked) ? p.revoked : [],
    summary: {
      total: rows.length,
      connected: connectedCount,
      connecting: connectingCount,
      issues: issueCount,
      activeAgents,
      activeSpaces,
      hcVersion: String(p.hcVersion || ''),
      hostVersion: String(p.hostVersion || ''),
      hostAvailable: Boolean(p.hostAvailable),
      meshAvailable: Boolean(p.meshAvailable),
      meshError: String(p.meshError || ''),
      uplinkState,
      uplinkSince: formatRelativeSync(p.uplink?.since, nowMs),
      relayHost: formatRelayHost(p.relayUrl),
      peersOnline: Number(p.sessions?.peers) || Math.max(0, connectedCount - 1),
      devicesOnline: Number(p.sessions?.devices) || 0,
      todayRx: Number(p.todayTraffic?.received) || 0,
      todayTx: Number(p.todayTraffic?.sent) || 0,
    },
  };
};
