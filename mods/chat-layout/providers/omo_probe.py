import hashlib
import json
import os
import re
import sqlite3
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from omo_transcript import OMO_IMG_EXTS, find_omo_session, reduce_omo_session

IO_ERR = (OSError, ValueError, TypeError, KeyError)


def read_json(p):
    try:
        with open(p, "r", encoding="utf-8", errors="replace") as f:
            v = json.load(f)
        return v if isinstance(v, dict) else None
    except IO_ERR:
        return None


def read_text(p):
    try:
        with open(p, "r", encoding="utf-8", errors="replace") as f:
            return f.read()
    except OSError:
        return ""


def real(p):
    try:
        return os.path.normcase(os.path.realpath(p)) if p else ""
    except OSError:
        return ""


def fmt_dur(sec):
    s = int(max(0, float(sec)))
    if s >= 86400:
        return f"{s // 86400}d{(s % 86400) // 3600}h"
    if s >= 3600:
        return f"{s // 3600}h{(s % 3600) // 60}m"
    return f"{max(1, (s + 59) // 60)}m"


def resolve_omo_agent_dir(home):
    env_dir = next((os.environ.get(k, "").strip() for k in ("OMO_CODING_AGENT_DIR", "SENPI_CODING_AGENT_DIR", "PI_CODING_AGENT_DIR") if os.environ.get(k, "").strip()), "")
    return env_dir or os.path.join(home, ".omo", "agent")


def omo_state_dir(cwd, home):
    in_proj = os.path.join(cwd, ".omo", "senpi-task") if cwd else ""
    if in_proj and os.path.isdir(in_proj):
        try:
            if os.listdir(in_proj):
                return in_proj
        except OSError:
            pass
    rp = os.path.realpath(cwd) if cwd else os.getcwd()
    h = hashlib.sha256(rp.encode("utf-8", "replace")).hexdigest()[:12]
    nm = re.sub(r"[^\w.-]+", "_", os.path.basename(rp)) or "root"
    return os.path.join(resolve_omo_agent_dir(home), "projects", f"{nm}-{h}", "senpi-task")


def find_root(cwd):
    cur = os.path.abspath(cwd) if cwd and os.path.isdir(cwd) else ""
    for _ in range(8):
        if not cur:
            break
        if os.path.isdir(os.path.join(cur, ".omo")) or os.path.exists(os.path.join(cur, ".git")):
            return cur
        if os.path.dirname(cur) == cur:
            break
        cur = os.path.dirname(cur)
    return os.path.abspath(cwd) if cwd and os.path.isdir(cwd) else ""


def load_latest_goal(root):
    lroot = os.path.join(root, ".omo", "ulw-loop")
    if not os.path.isdir(lroot):
        return None, []
    cands = []
    try:
        for dn in os.listdir(lroot):
            gp = os.path.join(lroot, dn, "goals.json")
            if os.path.isfile(gp):
                cands.append((os.path.getmtime(gp), gp))
    except OSError:
        return None, []
    if not cands:
        return None, []
    cands.sort(reverse=True)
    doc = read_json(cands[0][1]) or {}
    goals = doc.get("goals") if isinstance(doc.get("goals"), list) else []
    todos = [{"title": str(g.get("title") or g.get("id") or ""), "status": "done" if g.get("status") == "complete" else str(g.get("status") or "pending")}
             for g in goals if isinstance(g, dict) and (g.get("title") or g.get("id"))]
    done = sum(1 for g in goals if isinstance(g, dict) and g.get("status") == "complete")
    act = next((g for g in goals if isinstance(g, dict) and g.get("status") != "complete"), goals[0] if goals else None)
    goal = {"id": str(act.get("id") or "G001"), "title": str(act.get("title") or ""), "done": done, "total": len(goals)} if act and goals else None
    return goal, todos


def load_plan(root):
    b = read_json(os.path.join(root, ".omo", "boulder.json")) or {}
    if not b:
        return None
    works = b.get("works") if isinstance(b.get("works"), dict) else {}
    aid = b.get("active_work_id") or b.get("activeWorkId")
    ent = works.get(aid) if (aid and isinstance(works.get(aid), dict)) else b
    ap = str(ent.get("active_plan") or ent.get("activePlan") or ent.get("plan_path") or "")
    if not ap:
        return None
    fp = ap if os.path.isabs(ap) else os.path.join(root, ap)
    txt = read_text(fp)
    c, u = len(re.findall(r"^\s*[-*]\s+\[[xX]\]\s+", txt, re.M)), len(re.findall(r"^\s*[-*]\s+\[\s\]\s+", txt, re.M))
    return {"name": str(ent.get("plan_name") or os.path.basename(ap)), "done": c, "total": c + u, "path": fp} if (c + u) > 0 else None


def load_dags(root):
    rdir = os.path.join(root, ".omo", "dags", "runs")
    if not os.path.isdir(rdir):
        return []
    out = []
    try:
        for fn in sorted(os.listdir(rdir)):
            if not fn.endswith(".json"):
                continue
            doc = read_json(os.path.join(rdir, fn))
            if not doc or str(doc.get("status") or "").lower() in ("completed", "cancelled", "canceled"):
                continue
            nodes = doc.get("nodes") if isinstance(doc.get("nodes"), dict) else {}
            if nodes:
                done = sum(1 for v in nodes.values() if isinstance(v, dict) and v.get("status") == "completed")
                out.append({"name": str(doc.get("name") or fn[:-5]), "status": str(doc.get("status") or "running"), "done": done, "total": len(nodes)})
    except OSError:
        return []
    return out


def collect_omo_artifacts(root, plan, art_paths):
    artifacts, seen = [], set()

    def add_art(fp, src):
        if fp and fp not in seen and os.path.isfile(fp):
            low = os.path.basename(fp).lower()
            kind = "image" if low.endswith(OMO_IMG_EXTS) else ("markdown" if low.endswith((".md", ".txt", ".json")) else "file")
            seen.add(fp)
            try:
                st = os.stat(fp)
                artifacts.append({"name": os.path.basename(fp), "path": fp, "kind": kind, "size": int(st.st_size), "mtime": float(st.st_mtime), "source": src})
            except OSError:
                return

    if plan:
        add_art(plan["path"], "plan")
    pdir = os.path.join(root, ".omo", "plans") if root else ""
    if pdir and os.path.isdir(pdir):
        try:
            for fn in sorted(os.listdir(pdir)):
                if fn.lower().endswith(".md"):
                    add_art(os.path.join(pdir, fn), "plan")
        except OSError:
            pass
    for ap in reversed(art_paths[-12:]):
        fp = ap if os.path.isabs(ap) else (os.path.join(root, ap) if root else ap)
        add_art(fp, "session")
    artifacts.sort(key=lambda x: x["mtime"], reverse=True)
    return artifacts[:40]


def lookup_opencode_title(home, conv_id, cwd):
    db_fp = os.path.join(home, ".local", "share", "opencode", "opencode.db")
    if not os.path.isfile(db_fp):
        return ""
    conn = None
    try:
        from pathlib import Path
        conn = sqlite3.connect(f"{Path(db_fp).resolve().as_uri()}?mode=ro", uri=True, timeout=0.4)
        row = None
        if conv_id:
            row = conn.execute("SELECT title FROM session WHERE id = ? LIMIT 1", (conv_id,)).fetchone()
        if not row and cwd:
            row = conn.execute("SELECT title FROM session WHERE directory = ? ORDER BY time_updated DESC LIMIT 1", (cwd,)).fetchone()
        return str(row[0] or "").strip()[:120] if row else ""
    except (sqlite3.Error, OSError):
        return ""
    finally:
        if conn is not None:
            try:
                conn.close()
            except sqlite3.Error:
                pass


def main():
    cwd_arg = sys.argv[1] if len(sys.argv) > 1 else ""
    try:
        created_s = float(sys.argv[4]) / 1000.0 if len(sys.argv) > 4 and sys.argv[4].strip() else 0.0
    except ValueError:
        created_s = 0.0
    screen_hint = sys.argv[6] if len(sys.argv) > 6 else ""
    resume_id = (sys.argv[7] if len(sys.argv) > 7 else "").strip()
    home = os.path.expanduser("~")
    root = find_root(cwd_arg)
    now = time.time()
    agent_dir = resolve_omo_agent_dir(home)
    sess_fp = find_omo_session(agent_dir, real(cwd_arg), created_s, screen_hint, resume_id)
    sess = reduce_omo_session(sess_fp) if sess_fp else {}
    goal, goal_todos = load_latest_goal(root) if root else (None, [])
    plan = load_plan(root) if root else None
    dags = load_dags(root) if root else []
    mem = None
    mem_dir = os.path.join(os.environ.get("OMO_MEMORY_HOME", "").strip() or os.path.join(home, ".omo", "memory"), "agents")
    if root and os.path.isdir(mem_dir):
        slug = re.sub(r"[^a-z0-9]+", "-", (os.path.basename(root) or "agent").lower()).strip("-")[:40] or "agent"
        aid = f"{slug}-{hashlib.sha256(root.encode('utf-8', 'replace')).hexdigest()[:8]}"
        gdir = os.path.join(mem_dir, aid, "repo", ".git")
        if os.path.isdir(gdir):
            mem = {"name": slug, "age": fmt_dur(now - os.path.getmtime(gdir)), "kibitz": 0}
    sdir = omo_state_dir(root, home) if root else ""
    hc_lanes = []
    if sdir and os.path.isdir(sdir):
        try:
            for fn in sorted(os.listdir(sdir))[:12]:
                if fn.endswith(".json"):
                    rec = read_json(os.path.join(sdir, fn))
                    if rec and rec.get("id"):
                        hc_lanes.append({"kind": "hc", "address": "", "name": str(rec.get("title") or rec.get("id")), "model": str(rec.get("model") or ""), "category": str(rec.get("category") or ""), "status": str(rec.get("status") or "idle"), "detail": ""})
        except OSError:
            pass
    turns = sess.get("turns") or []
    if not (goal or plan or dags or mem or hc_lanes or turns):
        print("null")
        return
    todos = sess.get("todos") if sess.get("todos") is not None else goal_todos
    conv_id = sess.get("conv_id") or (goal["id"] if goal else "")
    conv_title = str(sess.get("conv_title") or "").strip() or lookup_opencode_title(home, conv_id, root or cwd_arg)
    print(json.dumps({
        "provider": "omo",
        "resolvedCwd": root or cwd_arg,
        "convId": conv_id,
        "convSource": "omo_session" if sess_fp else "omo_state",
        "convTitle": conv_title,
        "model": sess.get("model") or "OmO",
        "agentState": "",
        "cycleMode": sess.get("cycle_mode") or "",
        "ctxPct": sess.get("ctx_pct"),
        "quotas": [],
        "keywords": [],
        "ulwArmed": bool(goal),
        "mem": mem,
        "goal": goal,
        "plan": ({k: plan[k] for k in ("name", "done", "total")} if plan else None),
        "dags": dags,
        "todos": todos,
        "todoDone": sum(1 for x in todos if x.get("status") == "done"),
        "todoTotal": len(todos),
        "hcLanes": hc_lanes,
        "recentSubagents": sess.get("subagents") or [],
        "turns": turns,
        "artifacts": collect_omo_artifacts(root, plan, sess.get("art_paths") or []),
        "pendingPrompt": sess.get("pending_prompt"),
        "swarm": None,
    }))


if __name__ == "__main__":
    main()
