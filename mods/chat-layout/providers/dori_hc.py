import datetime
import glob
import json
import os


def _iso_time(val):
    if isinstance(val, (int, float)) and val > 0:
        sec = val / 1000.0 if val > 1e11 else float(val)
        try:
            dt = datetime.datetime.fromtimestamp(sec, tz=datetime.timezone.utc)
            return dt.isoformat().replace("+00:00", "Z")
        except (OSError, OverflowError, ValueError):
            return ""
    return str(val or "").strip()


def _parse_ref(raw_ref, default_rt="hc"):
    s = str(raw_ref or "").strip()
    if not s:
        return "", ""
    if ":" in s:
        head, tail = s.split(":", 1)
        if head in ("hc", "herdr", "omo", "tmux", "kitty"):
            return head, tail.strip()
    return default_rt, s


def _read_jsonl_tail(path, max_bytes=16384, limit=8):
    if not os.path.isfile(path):
        return [], 0
    try:
        sz = os.path.getsize(path)
        with open(path, "rb") as fh:
            if sz > max_bytes:
                fh.seek(sz - max_bytes)
                fh.readline()
            lines = fh.read().splitlines()
    except OSError:
        return [], 0
    recs = []
    for raw in lines:
        s = raw.strip()
        if not s.startswith(b"{"):
            continue
        try:
            obj = json.loads(s.decode("utf-8", "replace"))
        except (ValueError, UnicodeDecodeError):
            continue
        if isinstance(obj, dict):
            recs.append(obj)
    return recs[-limit:], len(recs)


def _clip(text, max_len=240):
    s = " ".join(str(text or "").split()).strip()
    if len(s) <= max_len:
        return s
    return s[: max_len - 1].rstrip() + "…"


def _load_roles(base):
    rp = os.path.join(base, "roles.json")
    if not os.path.isfile(rp):
        return [], 0
    try:
        mtime_ms = int(round(os.path.getmtime(rp) * 1000))
        with open(rp, "r", encoding="utf-8", errors="replace") as fh:
            data = json.load(fh)
    except (OSError, ValueError):
        return [], 0
    if not isinstance(data, dict):
        return [], mtime_ms
    roles = []
    for role_name, raw_val in data.items():
        if isinstance(raw_val, dict):
            ref = str(raw_val.get("ref") or raw_val.get("id") or raw_val.get("address") or "").strip()
            rt, raw_id = _parse_ref(ref, str(raw_val.get("runtime") or "herdr"))
            if not raw_id:
                continue
            roles.append({"role": str(role_name).strip(), "runtime": rt, "rawId": raw_id, "ref": ref, "createdMs": raw_val.get("createdMs") or raw_val.get("created_ms") or 0})
            continue
        rt, raw_id = _parse_ref(raw_val, "herdr")
        if not raw_id:
            continue
        roles.append({"role": str(role_name).strip(), "runtime": rt, "rawId": raw_id, "ref": str(raw_val).strip()})
    return roles, mtime_ms


def _extract_lane_activity(lanes_dir, key, raw_log):
    ldir = os.path.join(lanes_dir, key)
    cp_recs, cp_count = _read_jsonl_tail(os.path.join(ldir, "checkpoints.jsonl"), 16384, 6)
    rp_recs, _ = _read_jsonl_tail(os.path.join(ldir, "reports.jsonl"), 16384, 6)
    checkpoints = []
    for r in cp_recs:
        step = _clip(r.get("step") or "", 80)
        res = _clip(r.get("result") or r.get("summary") or "", 220)
        ev = r.get("evidence")
        ev_list = [str(x).strip() for x in ev[:4] if str(x).strip()] if isinstance(ev, list) else []
        if step or res:
            checkpoints.append({"at": _iso_time(r.get("at")), "step": step, "result": res, "evidence": ev_list})
    reports = []
    for r in rp_recs:
        txt = _clip(r.get("text") or r.get("message") or "", 220)
        if txt:
            reports.append({
                "at": _iso_time(r.get("at")),
                "kind": str(r.get("kind") or r.get("type") or "report").strip(),
                "state": str(r.get("state") or "").strip(),
                "text": txt,
            })
    if not reports and isinstance(raw_log, list):
        for r in raw_log[-6:]:
            if not isinstance(r, dict):
                continue
            txt = _clip(r.get("text") or "", 220)
            if txt:
                reports.append({
                    "at": _iso_time(r.get("at")),
                    "kind": str(r.get("kind") or "log").strip(),
                    "state": "",
                    "text": txt,
                })
    return cp_count, checkpoints, reports


def _parse_lane_file(path, lanes_dir, mtime):
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as fh:
            data = json.load(fh)
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict):
        return None
    key = str(data.get("key") or os.path.splitext(os.path.basename(path))[0]).strip()
    if not key:
        return None
    sref = data.get("sessionRef") if isinstance(data.get("sessionRef"), dict) else {}
    rt = str(sref.get("runtime") or "").strip().lower()
    raw_id = str(sref.get("id") or data.get("pane") or data.get("paneId") or "").strip()
    if raw_id and ":" in raw_id:
        p_rt, p_id = _parse_ref(raw_id, rt or "hc")
        rt = rt or p_rt
        raw_id = p_id
    if not rt:
        rt = "hc" if (raw_id.startswith("t") or "/" in raw_id) else "herdr"
    raw_status = str(data.get("status") or "").strip().lower()
    claim = data.get("claim") if isinstance(data.get("claim"), dict) else {}
    final_rec = data.get("final") if isinstance(data.get("final"), dict) else {}
    claim_ev = _clip(claim.get("evidence") or final_rec.get("text") or "", 280)
    claim_at = _iso_time(claim.get("at") or final_rec.get("at"))
    opened_at = _iso_time(data.get("openedAt") or data.get("createdAt"))
    updated_at = _iso_time(data.get("lastActivityAt") or claim_at or mtime)
    is_closed = raw_status in ("closed", "done")
    return {
        "key": key,
        "title": _clip(data.get("title") or key, 120),
        "runtime": rt,
        "rawId": raw_id,
        "group": str(sref.get("group") or "").strip(),
        "status": raw_status or "open",
        "closed": is_closed,
        "model": str(data.get("model") or "").strip(),
        "cwd": str(data.get("cwd") or "").strip(),
        "brief": str(data.get("brief") or "").strip(),
        "done": _clip(data.get("done") or "", 180),
        "thread": str(data.get("thread") or "").strip(),
        "openedAt": opened_at,
        "updatedAt": updated_at,
        "claimEvidence": claim_ev,
        "claimAt": claim_at,
        "managed": bool(data.get("managed")),
        "internal": bool(data.get("internal")),
        "managedBy": str(data.get("managedBy") or data.get("managed_by") or "").strip(),
        "ownership": str(data.get("ownership") or "").strip(),
        "createdMs": data.get("createdMs") or data.get("created_ms") or 0,
        "_mtime": mtime,
        "_rawLog": data.get("log"),
        "_lanesDir": lanes_dir,
    }


def load_dori_hc_state(dori_home="~/.dori"):
    base = os.path.expanduser(dori_home)
    roles, roles_mtime_ms = _load_roles(base)
    lanes_dir = os.path.join(base, "state", "lanes")
    paths = sorted(
        glob.glob(os.path.join(lanes_dir, "*.json")),
        key=lambda p: os.path.getmtime(p) if os.path.isfile(p) else 0,
        reverse=True,
    ) if os.path.isdir(lanes_dir) else []

    open_lanes, closed_lanes = [], []
    total_open, total_closed = 0, 0
    for p in paths:
        try:
            mt = os.path.getmtime(p)
        except OSError:
            mt = 0
        rec = _parse_lane_file(p, lanes_dir, mt)
        if not rec:
            continue
        if rec["closed"]:
            total_closed += 1
            if len(closed_lanes) < 16:
                closed_lanes.append(rec)
        else:
            total_open += 1
            if len(open_lanes) < 40:
                open_lanes.append(rec)

    kept = []
    for rec in open_lanes + closed_lanes:
        cp_count, checkpoints, reports = _extract_lane_activity(rec["_lanesDir"], rec["key"], rec["_rawLog"])
        last_cp = checkpoints[-1] if checkpoints else None
        last_rp = reports[-1] if reports else None
        latest_at = max([x for x in (rec["updatedAt"], last_cp["at"] if last_cp else "", last_rp["at"] if last_rp else "") if x], default="")
        kept.append({
            "key": rec["key"],
            "title": rec["title"],
            "runtime": rec["runtime"],
            "rawId": rec["rawId"],
            "group": rec["group"],
            "status": rec["status"],
            "model": rec["model"],
            "cwd": rec["cwd"],
            "brief": rec["brief"],
            "done": rec["done"],
            "thread": rec["thread"],
            "openedAt": rec["openedAt"],
            "updatedAt": latest_at or rec["updatedAt"],
            "claimEvidence": rec["claimEvidence"],
            "claimAt": rec["claimAt"],
            "managed": rec["managed"],
            "internal": rec["internal"],
            "managedBy": rec["managedBy"],
            "ownership": rec["ownership"],
            "createdMs": rec["createdMs"],
            "checkpointCount": cp_count,
            "lastCheckpoint": last_cp,
            "checkpoints": checkpoints,
            "lastReport": last_rp,
            "reports": reports,
        })

    return {
        "roles": roles,
        "rolesMtimeMs": roles_mtime_ms,
        "lanes": kept,
        "counts": {
            "totalLanes": total_open + total_closed,
            "openLanes": total_open,
            "closedLanes": total_closed,
        },
    }
