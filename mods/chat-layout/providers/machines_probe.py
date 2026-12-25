import json
import os
import re
import shutil
import subprocess
from datetime import datetime, timezone


def _run(cmd, timeout=5.0):
    try:
        r = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=timeout,
            env={**os.environ, 'NO_COLOR': '1'},
        )
        return r.returncode, (r.stdout or '').strip(), (r.stderr or '').strip()
    except Exception as exc:
        return -1, '', str(exc)


def _json_cmd(cmd, timeout=5.0):
    code, out, err = _run(cmd, timeout)
    if code != 0 or not out:
        return None, err or f'exit {code}'
    try:
        return json.loads(out), ''
    except Exception as exc:
        return None, str(exc)


def _short_fp(fp):
    s = re.sub(r'\s+', ' ', str(fp or '')).strip()
    if not s:
        return ''
    parts = s.split(' ')
    return ' '.join(parts[:2]) if len(parts) >= 2 else s[:9]


def _parse_devices(text):
    out = []
    for raw in str(text or '').splitlines():
        line = raw.strip()
        if not line or line.lower().startswith('no ') or line.lower().startswith('id '):
            continue
        m = re.match(r'^([A-Za-z0-9_-]{4,24})\s+(\S+)\s+(.+)$', line)
        if m:
            out.append({
                'id': m.group(1),
                'pairedAt': m.group(2),
                'name': m.group(3).strip(),
            })
    return out


def _aggregate_usage(usage):
    peers = {}
    relay_url = ''
    today_rx = 0
    today_tx = 0
    if not isinstance(usage, dict):
        return relay_url, peers, {'received': 0, 'sent': 0}
    for row in usage.get('recent') or []:
        if not isinstance(row, dict):
            continue
        if not relay_url and row.get('relay'):
            relay_url = str(row.get('relay'))
        name = str(row.get('name') or '').strip()
        if not name:
            continue
        cur = peers.setdefault(name, {'received': 0, 'sent': 0, 'kinds': []})
        cur['received'] += int(row.get('received') or 0)
        cur['sent'] += int(row.get('sent') or 0)
        k = str(row.get('kind') or '')
        if k and k not in cur['kinds']:
            cur['kinds'].append(k)
    days = usage.get('days') or []
    if days and isinstance(days[-1], dict):
        today_rx = int(days[-1].get('received') or 0)
        today_tx = int(days[-1].get('sent') or 0)
    return relay_url, peers, {'received': today_rx, 'sent': today_tx}


def probe_machines():
    hc_bin = shutil.which('hc')
    host_bin = shutil.which('doriface-host')
    hc_ver = ''
    host_ver = ''
    hc_machines = []
    if hc_bin:
        _, out, _ = _run([hc_bin, '--version'], 3.0)
        hc_ver = out.splitlines()[0] if out else ''
        data, _ = _json_cmd([hc_bin, 'machine', 'ls', '--json'], 5.0)
        for m in (data.get('machines') if isinstance(data, dict) else []) or []:
            if not isinstance(m, dict) or m.get('temporary'):
                continue
            hc_machines.append({
                'name': str(m.get('name') or ''),
                'host': str(m.get('host') or ''),
                'state': str(m.get('state') or 'unknown'),
                'version': str(m.get('version') or ''),
                'viaMesh': bool(m.get('via')),
                'keepsRunning': m.get('keeps_running_after_logout'),
            })

    mesh_members = []
    revoked = []
    uplink = None
    sessions = None
    records_count = 0
    mesh_ok = False
    mesh_err = ''
    relay_url = ''
    peers_traffic = {}
    today_traffic = {'received': 0, 'sent': 0}
    devices = []

    if host_bin:
        _, out, _ = _run([host_bin, '--version'], 3.0)
        host_ver = out.splitlines()[0] if out else ''
        mesh, mesh_err = _json_cmd([host_bin, 'mesh', 'status', '--json'], 5.0)
        if isinstance(mesh, dict):
            mesh_ok = True
            uplink = mesh.get('uplink') if isinstance(mesh.get('uplink'), dict) else None
            sessions = mesh.get('sessions') if isinstance(mesh.get('sessions'), dict) else None
            rec = mesh.get('records') if isinstance(mesh.get('records'), dict) else {}
            records_count = int(rec.get('count') or 0)
            for mb in mesh.get('members') or []:
                if not isinstance(mb, dict):
                    continue
                mesh_members.append({
                    'name': str(mb.get('localName') or mb.get('name') or ''),
                    'meshName': str(mb.get('name') or ''),
                    'kind': str(mb.get('kind') or 'machine'),
                    'line': str(mb.get('line') or 'unknown'),
                    'lineReason': mb.get('lineReason'),
                    'presence': bool(mb.get('presence')),
                    'lastSync': mb.get('lastSync'),
                    'fingerprintShort': _short_fp(mb.get('fingerprint')),
                    'overCap': bool(mb.get('overCap')),
                    'revokeSuggested': bool(mb.get('revokeSuggested')),
                })
            for rv in mesh.get('revoked') or []:
                if not isinstance(rv, dict):
                    continue
                revoked.append({
                    'name': str(rv.get('localName') or rv.get('name') or ''),
                    'reason': str(rv.get('reason') or 'revoke'),
                    'at': rv.get('at'),
                })
        usage, _ = _json_cmd([host_bin, 'relay', 'usage', '--json'], 5.0)
        relay_url, peers_traffic, today_traffic = _aggregate_usage(usage)
        code, dev_out, _ = _run([host_bin, 'devices', 'list'], 4.0)
        if code == 0:
            devices = _parse_devices(dev_out)

    return {
        'ok': True,
        'collectedAt': datetime.now(timezone.utc).isoformat(),
        'hcVersion': hc_ver,
        'hostVersion': host_ver,
        'hostAvailable': bool(host_bin),
        'meshAvailable': mesh_ok,
        'meshError': mesh_err if not mesh_ok else '',
        'uplink': uplink,
        'relayUrl': relay_url,
        'sessions': sessions,
        'recordsCount': records_count,
        'todayTraffic': today_traffic,
        'peersTraffic': peers_traffic,
        'hcMachines': hc_machines,
        'meshMembers': mesh_members,
        'devices': devices,
        'revoked': revoked,
    }


if __name__ == '__main__':
    print(json.dumps(probe_machines(), ensure_ascii=False))
