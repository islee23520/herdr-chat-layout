import glob
import json
import os
import sqlite3
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from probe_common import (
    COMMON_IO_ERR,
    fmt_dur,
    iso_ts,
    parse_hint_lines,
    pick_tiered_candidate,
    real_path,
    reconfigure_utf8,
)
from codex_transcript import CDX_IMG_EXTS, reduce_codex_rollout


def proc_start_ts(pid):
    try:
        p = int(pid or 0)
        if p <= 0 or not os.path.isfile(f"/proc/{p}/stat"):
            return 0.0
        with open(f"/proc/{p}/stat", "r", encoding="utf-8", errors="replace") as fh:
            raw = fh.read()
        end = raw.rfind(")")
        if end < 0:
            return 0.0
        ticks = int(raw[end + 2:].split()[19])
        clk = float(os.sysconf("SC_CLK_TCK") or 100)
        btime = 0.0
        with open("/proc/stat", "r", encoding="utf-8", errors="replace") as fh:
            for ln in fh:
                if ln.startswith("btime "):
                    btime = float(ln.split()[1])
                    break
        return btime + (ticks / clk) if btime > 0 else 0.0
    except (OSError, ValueError, IndexError, AttributeError):
        return 0.0


def read_json(p):
    try:
        with open(p, "r", encoding="utf-8", errors="replace") as f:
            v = json.load(f)
        return v if isinstance(v, dict) else None
    except COMMON_IO_ERR:
        return None


def _read_rollout_meta(fp):
    meta, fallback_cwd, born_ts = {}, "", 0.0
    with open(fp, "r", encoding="utf-8", errors="replace") as f:
        for _ in range(12):
            line = f.readline()
            if not line:
                break
            obj = json.loads(line)
            if not isinstance(obj, dict):
                continue
            pl = obj.get("payload") if isinstance(obj.get("payload"), dict) else {}
            if obj.get("type") == "session_meta" and not meta:
                meta, born_ts = pl, iso_ts(pl.get("timestamp") or obj.get("timestamp"))
            elif obj.get("type") == "turn_context" and pl.get("cwd") and not fallback_cwd:
                fallback_cwd = str(pl["cwd"])
            if meta and (meta.get("cwd") or fallback_cwd):
                break
    return meta, str(meta.get("cwd") or fallback_cwd or ""), born_ts


def find_rollout(codex_home, cwd_norm, created_s=0.0, home_norm="", space_hint="", screen_hint="", resume_id=""):
    pattern = os.path.join(codex_home, "sessions", "*", "*", "*", "rollout-*.jsonl")
    files = sorted(glob.glob(pattern), key=lambda p: os.path.getmtime(p), reverse=True)[:48]
    rid = str(resume_id or "").strip().lower()
    if rid:
        for fp in files:
            if rid in os.path.basename(fp).lower():
                try:
                    meta, cand_cwd, _ = _read_rollout_meta(fp)
                    return fp, meta, cand_cwd
                except COMMON_IO_ERR:
                    continue
        return "", {}, ""
    active, stale = [], []
    for fp in files:
        try:
            mt = os.path.getmtime(fp)
            meta, cand_cwd, born_ts = _read_rollout_meta(fp)
            if not meta:
                continue
            cwd_ok = bool(cwd_norm and real_path(cand_cwd) == cwd_norm)
            if not cwd_ok and home_norm and cwd_norm == home_norm and space_hint:
                cwd_ok = os.path.basename(cand_cwd.rstrip("\\/")).lower() == space_hint
            if not cwd_ok:
                continue
            ent = (fp, (meta, cand_cwd), mt, born_ts)
            (active if (created_s <= 0 or mt >= (created_s - 30.0)) else stale).append(ent)
        except COMMON_IO_ERR:
            continue
    fp, payload = pick_tiered_candidate(active, stale, parse_hint_lines(screen_hint), created_s, str(screen_hint or "").strip() == "__BLANK__")
    return (fp, payload[0], payload[1]) if (fp and payload) else ("", {}, "")


def lookup_codex_title(codex_home, conv_id):
    cid = str(conv_id or "").strip()
    if not cid or not codex_home:
        return ""
    idx_fp = os.path.join(codex_home, "session_index.jsonl")
    if os.path.isfile(idx_fp):
        try:
            with open(idx_fp, "rb") as fh:
                fh.seek(0, os.SEEK_END)
                start = max(0, fh.tell() - 262144)
                fh.seek(start)
                lines = fh.read().decode("utf-8", "replace").splitlines()
                if start > 0 and lines:
                    lines = lines[1:]
            for ln in reversed(lines):
                if cid not in ln:
                    continue
                try:
                    obj = json.loads(ln)
                except ValueError:
                    continue
                if isinstance(obj, dict) and str(obj.get("id") or "").strip() == cid:
                    nm = str(obj.get("thread_name") or obj.get("title") or "").strip()
                    if nm:
                        return nm[:120]
        except OSError:
            pass
    for db_fp in sorted(glob.glob(os.path.join(codex_home, "state_*.sqlite")), reverse=True)[:2]:
        conn = None
        try:
            from pathlib import Path
            conn = sqlite3.connect(f"{Path(db_fp).resolve().as_uri()}?mode=ro", uri=True, timeout=0.4)
            row = conn.execute("SELECT name, title FROM threads WHERE id = ? LIMIT 1", (cid,)).fetchone()
            if row:
                nm = str(row[0] or "").strip()
                if nm:
                    return nm[:120]
                t = (str(row[1] or "").strip().splitlines() or [""])[0].strip()
                if t and not t.startswith("<hc "):
                    return t[:120]
        except (sqlite3.Error, OSError):
            continue
        finally:
            if conn is not None:
                try:
                    conn.close()
                except sqlite3.Error:
                    pass
    return ""


def collect_codex_artifacts(cwd_arg, art_paths):
    artifacts, seen = [], set()
    for ap in reversed(art_paths[-12:]):
        fp = ap if os.path.isabs(ap) else (os.path.join(cwd_arg, ap) if cwd_arg else ap)
        if fp and fp not in seen and os.path.isfile(fp):
            low = os.path.basename(fp).lower()
            kind = "image" if low.endswith(CDX_IMG_EXTS) else ("markdown" if low.endswith((".md", ".txt", ".json")) else "file")
            seen.add(fp)
            try:
                st = os.stat(fp)
                artifacts.append({"name": os.path.basename(fp), "path": fp, "kind": kind, "size": int(st.st_size), "mtime": float(st.st_mtime), "source": "rollout"})
            except OSError:
                continue
    artifacts.sort(key=lambda x: x["mtime"], reverse=True)
    return artifacts[:40]


def main():
    reconfigure_utf8()
    cwd_arg = sys.argv[1] if len(sys.argv) > 1 else ""
    try:
        fg_pid = int(sys.argv[3]) if len(sys.argv) > 3 and sys.argv[3].strip() else 0
        created_s = float(sys.argv[4]) / 1000.0 if len(sys.argv) > 4 and sys.argv[4].strip() else 0.0
    except ValueError:
        fg_pid, created_s = 0, 0.0
    eff_start_s = max(created_s, proc_start_ts(fg_pid) if fg_pid > 0 else 0.0)
    space_hint = (sys.argv[5] if len(sys.argv) > 5 else "").strip().lower()
    screen_hint = sys.argv[6] if len(sys.argv) > 6 else ""
    resume_id = (sys.argv[7] if len(sys.argv) > 7 else "").strip()
    home = os.path.expanduser("~")
    codex_home = os.environ.get("CODEX_HOME", "").strip() or os.path.join(home, ".codex")
    now = time.time()
    fp, meta, res_cwd = find_rollout(codex_home, real_path(cwd_arg), eff_start_s, real_path(home), space_hint, screen_hint, resume_id)
    if not fp:
        print("null")
        return
    eff_cwd = res_cwd or cwd_arg
    res = reduce_codex_rollout(fp, now, meta)
    quotas = res["quotas"]
    if not quotas:
        cache = read_json(os.path.join(home, ".gemini", "antigravity-cli", "cache", "codex-rate-limits.json")) or {}
        rl = cache.get("rate_limits") if isinstance(cache.get("rate_limits"), dict) else cache
        for wk in ("primary", "secondary"):
            w = rl.get(wk) if isinstance(rl, dict) else None
            if isinstance(w, dict) and isinstance(w.get("window_minutes"), (int, float)) and w["window_minutes"] >= 7200 and isinstance(w.get("used_percent"), (int, float)):
                ra = w.get("resets_at")
                quotas.append({"label": "codex 7d", "pct": max(0, min(100, int(round(100 - float(w["used_percent"]))))), "reset": fmt_dur(float(ra) - now) if isinstance(ra, (int, float)) and float(ra) > now else ""})
    todos = res["todos"]
    conv_id = str(meta.get("session_id") or meta.get("id") or os.path.basename(fp))
    conv_title = lookup_codex_title(codex_home, conv_id)
    print(json.dumps({
        "provider": "codex",
        "resolvedCwd": eff_cwd,
        "convId": conv_id,
        "convSource": "codex_rollout",
        "convTitle": conv_title,
        "model": res["model"] or str(meta.get("model") or "codex"),
        "agentState": res.get("agent_state") or "",
        "cycleMode": res["cycle_mode"],
        "approvalPolicy": res["approval_policy"],
        "ctxPct": res["ctx_pct"],
        "quotas": quotas,
        "keywords": [],
        "ulwArmed": False,
        "mem": None,
        "goal": None,
        "plan": None,
        "dags": [],
        "todos": todos,
        "todoDone": sum(1 for x in todos if x.get("status") == "done"),
        "todoTotal": len(todos),
        "hcLanes": [],
        "recentSubagents": res["subagents"],
        "turns": res["turns"],
        "artifacts": collect_codex_artifacts(eff_cwd, res["art_paths"]),
        "pendingPrompt": res["pending_prompt"],
        "swarm": None,
    }, ensure_ascii=True))


if __name__ == "__main__":
    main()
