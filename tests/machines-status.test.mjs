import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import {
  describeMeshLine, formatBytes, formatRelativeSync, mergeMachineStatus,
} from '../mods/chat-layout/lib/machines-status.js';

test('formatBytes and formatRelativeSync format Doriterm telemetry cleanly', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');
  assert.equal(formatBytes(2.5 * 1024 * 1024 * 1024), '2.50 GB');

  const now = Date.parse('2026-12-26T01:00:00Z');
  assert.equal(formatRelativeSync('2026-12-26T00:59:30Z', now), '방금');
  assert.equal(formatRelativeSync('2026-12-26T00:45:00Z', now), '15분 전');
  assert.equal(formatRelativeSync('2026-12-25T22:00:00Z', now), '3시간 전');
});

test('mergeMachineStatus merges hc, doriface-host mesh, relay usage, and live spaces/agents', () => {
  const now = Date.parse('2026-12-26T01:00:00Z');
  const res = mergeMachineStatus({
    nowMs: now,
    probe: {
      hcVersion: 'hc 0.1.23',
      hostVersion: 'doriface-host 0.1.109',
      hostAvailable: true,
      meshAvailable: true,
      uplink: { state: 'up', since: '2026-12-25T23:00:00Z' },
      relayUrl: 'wss://relay.example.test/uplink',
      sessions: { peers: 2, devices: 1 },
      todayTraffic: { received: 1024 * 1024 * 10, sent: 1024 * 1024 * 2 },
      peersTraffic: { 'box-a': { received: 5000000, sent: 1200000 } },
      hcMachines: [
        { name: 'box-a', host: 'box-a.local', state: 'connected', version: '0.1.23', viaMesh: true },
        { name: 'box-b', host: 'box-b.local', state: 'disconnected', version: '0.1.22', viaMesh: false },
      ],
      meshMembers: [
        { name: 'workstation', kind: 'machine', line: 'self', presence: true },
        { name: 'box-a', kind: 'machine', line: 'connecting', presence: true, lastSync: '2026-12-26T00:55:00Z', fingerprintShort: 'ABCD 1234' },
        { name: 'box-b', kind: 'machine', line: 'unreachable', lineReason: 'timeout', presence: false },
      ],
      devices: [{ id: 'DEV1', pairedAt: '2026-12-20T00:00:00Z', name: 'Phone Browser' }],
      revoked: [{ name: 'old-device', reason: 'revoke', at: '2026-12-10T00:00:00Z' }],
    },
    spaces: [
      { id: 's1', name: 'proj-local', machine: null },
      { id: 's2', name: 'proj-remote', machine: 'box-a' },
    ],
    agents: [
      { address: 't1', status: 'working', program: { name: 'antigravity', agent: true } },
      { address: 'box-a/t2', status: 'done', program: { name: 'codex', agent: true } },
    ],
  });

  assert.equal(res.rows.length, 3);
  assert.equal(res.rows[0].isSelf, true);
  assert.equal(res.rows[0].line, 'self');
  assert.deepEqual(res.rows[0].spaces, ['proj-local']);
  assert.equal(res.rows[0].agents.total, 1);

  // Live hc `connected` upgrades stale mesh `connecting` per Doriterm mesh rule
  const boxA = res.rows.find((r) => r.name === 'box-a');
  assert.equal(boxA.line, 'connected');
  assert.equal(boxA.transport, 'Mesh E2EE');
  assert.equal(boxA.received, 5000000);
  assert.equal(boxA.lastSync, '5분 전');
  assert.deepEqual(boxA.spaces, ['proj-remote']);

  const boxB = res.rows.find((r) => r.name === 'box-b');
  assert.equal(boxB.line, 'unreachable');
  assert.equal(boxB.lineReason, 'timeout');
  assert.equal(describeMeshLine(boxB.line).dot, 'blocked');

  assert.equal(res.summary.connected, 2);
  assert.equal(res.summary.issues, 1);
  assert.equal(res.summary.relayHost, 'relay.example.test');
  assert.equal(res.devices.length, 1);
  assert.equal(res.revoked.length, 1);
});

test('machines_probe.py runs cleanly and emits valid JSON without secrets', () => {
  const out = execFileSync('python3', ['-B', 'mods/chat-layout/providers/machines_probe.py'], {
    cwd: new URL('..', import.meta.url),
    encoding: 'utf8',
    timeout: 15000,
  });
  const data = JSON.parse(out);
  assert.equal(data.ok, true);
  assert.equal(Array.isArray(data.hcMachines), true);
  assert.equal(Array.isArray(data.meshMembers), true);
  assert.equal(out.includes('pair#'), false);
});

test('sidebar uses flat # workspace rows with no Machines tab or Chat-mode split clutter', () => {
  const sb = fs.readFileSync(new URL('../mods/chat-layout/ui/sidebar.js', import.meta.url), 'utf8');
  const sp = fs.readFileSync(new URL('../mods/chat-layout/ui/sidebar-projects.js', import.meta.url), 'utf8');
  const tb = fs.readFileSync(new URL('../mods/chat-layout/ui/workspace-tabbar.js', import.meta.url), 'utf8');
  const fb = fs.readFileSync(new URL('../mods/chat-layout/ui/feedbar.js', import.meta.url), 'utf8');
  assert.equal(sb.includes('renderViewModeSwitch'), false);
  assert.equal(sb.includes('sidebar-machines-btn'), true);
  assert.equal(sb.includes('sidebar-machines-footer'), true);
  assert.equal(sp.includes("child('#')"), true);
  assert.equal(sp.includes('pj-split-'), false);
  assert.equal(tb.includes('ws-tab-sp-'), false);
  assert.equal(fb.includes('split-r-'), false);
  assert.equal(fb.includes('split-d-'), false);
  assert.equal(sb.includes('shouldAutoHideSidebar'), true);
  const hsp = fs.readFileSync(new URL('../mods/chat-layout/ui/sidebar-herdr-spaces.js', import.meta.url), 'utf8');
  assert.equal(hsp.includes('hsp-split-'), false);
  const pins = fs.readFileSync(new URL('../mods/chat-layout/ui/sidebar-pins.js', import.meta.url), 'utf8');
  assert.equal(pins.includes('sp-split-'), false);
  assert.equal(sp.includes('renderPersonaSidebarRow'), false);
  assert.equal(sp.includes('renderSubRow'), false);
});
