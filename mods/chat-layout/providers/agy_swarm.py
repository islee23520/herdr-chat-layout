import json
import os
import re

_MENTION_RE = re.compile(r"@([a-z0-9][a-z0-9_-]{0,31})", re.I)
_SHOT_RE = re.compile(r"^Screenshot:\s*([^\s|]+)\s*\|\s*(.+)$", re.M)


def _read_swarm_json(p):
    try:
        with open(p, "r", encoding="utf-8", errors="replace") as f:
            v = json.load(f)
        return v if isinstance(v, dict) else None
    except (OSError, ValueError, TypeError):
        return None


def _read_board_tail(p, max_bytes=262144, limit=40):
    if not os.path.isfile(p):
        return [], 0, []
    try:
        sz = os.path.getsize(p)
        with open(p, "rb") as f:
            if sz > max_bytes:
                f.seek(sz - max_bytes)
                f.readline()
            lines = f.read().splitlines()
    except OSError:
        return [], 0, []
    posts, shots, total = [], [], 0
    for raw in lines:
        s = raw.strip()
        if not s.startswith(b"{"):
            continue
        try:
            obj = json.loads(s.decode("utf-8", "replace"))
        except (ValueError, UnicodeDecodeError):
            continue
        if not isinstance(obj, dict):
            continue
        full_txt = str(obj.get("text") or "").strip()
        if not full_txt:
            continue
        total += 1
        seq = obj.get("seq") if isinstance(obj.get("seq"), int) else total
        agent = str(obj.get("agent") or "worker")
        one_line = " ".join(full_txt.split())
        mentions = []
        seen_m = set()
        for m in _MENTION_RE.findall(full_txt):
            low = m.lower()
            if low not in seen_m:
                seen_m.add(low)
                mentions.append(m)
        posts.append({
            "seq": seq,
            "agent": agent,
            "time": str(obj.get("time") or ""),
            "preview": one_line[:180],
            "text": full_txt[:4000],
            "mentions": mentions[:12],
        })
        for sm in _SHOT_RE.finditer(full_txt):
            shots.append({
                "seq": seq,
                "agent": agent,
                "path": sm.group(1).strip(),
                "caption": sm.group(2).strip()[:160],
            })
    return posts[-limit:], total, shots[-24:]


def collect_swarm(brain_dir):
    if not brain_dir:
        return None
    sdir = os.path.join(brain_dir, ".system_generated", "swarm")
    if not os.path.isdir(sdir):
        return None
    meta = _read_swarm_json(os.path.join(sdir, "swarm.json")) or {}
    plan = _read_swarm_json(os.path.join(sdir, "plan.json")) or {}
    mem_doc = _read_swarm_json(os.path.join(sdir, "members.json")) or {}
    if not (meta or plan or mem_doc):
        return None

    goal_raw = plan.get("goal") if isinstance(plan.get("goal"), dict) else {}
    title = str(mem_doc.get("title") or goal_raw.get("title") or "Swarm").strip()
    goal = {
        "title": str(goal_raw.get("title") or title).strip()[:160],
        "line": str(goal_raw.get("line") or "").strip()[:240],
    }
    tasks_map = plan.get("tasks") if isinstance(plan.get("tasks"), dict) else {}
    threads = []
    for th in (plan.get("threads") if isinstance(plan.get("threads"), list) else [])[:12]:
        if not isinstance(th, dict):
            continue
        t_list = [str(x) for x in (th.get("tasks") if isinstance(th.get("tasks"), list) else []) if x]
        threads.append({
            "id": str(th.get("id") or ""),
            "title": str(th.get("title") or th.get("id") or "Thread")[:120],
            "goal": str(th.get("goal") or "")[:200],
            "tasks": t_list[:20],
        })

    order = {"working": 0, "waiting": 1, "stopped": 2, "killed": 3}
    counts = {"total": 0, "live": 0, "working": 0, "waiting": 0, "stopped": 0, "killed": 0}
    members = []
    raw_members = mem_doc.get("members") if isinstance(mem_doc.get("members"), dict) else {}
    for name, info in raw_members.items():
        if not isinstance(info, dict):
            continue
        killed = bool(info.get("killed")) or str(info.get("phase") or "").upper() == "KILLED"
        phase = "killed" if killed else str(info.get("phase") or info.get("wake_mode") or "waiting").strip().lower()
        if phase not in ("working", "waiting", "stopped", "killed"):
            phase = "working" if phase == "running" else "waiting"
        counts["total"] += 1
        if killed:
            counts["killed"] += 1
        else:
            counts["live"] += 1
            counts[phase] = counts.get(phase, 0) + 1
        members.append({
            "name": str(name),
            "conversationId": str(info.get("conversation_id") or ""),
            "role": str(info.get("role") or "worker"),
            "phase": phase,
            "model": str(info.get("model") or info.get("applied_model") or ""),
            "workspaceMode": str(info.get("workspace_mode") or "inherit"),
            "killed": killed,
            "task": str(tasks_map.get(name) or "")[:140],
            "lastReadSeq": info.get("last_read_seq") if isinstance(info.get("last_read_seq"), int) else 0,
        })

    members.sort(key=lambda m: (order.get(m["phase"], 4), m["name"]))
    live_members = [m for m in members if not m["killed"]][:24]
    recent_board, board_total, screenshots = _read_board_tail(os.path.join(sdir, "board.jsonl"), 262144, 40)
    return {
        "swarmId": str(meta.get("swarm_id") or ""),
        "title": title[:160],
        "goal": goal,
        "threads": threads,
        "counts": counts,
        "members": live_members,
        "allMembers": members[:60],
        "recentBoard": recent_board,
        "boardTotal": board_total,
        "screenshots": screenshots,
    }


def collect_dags_summary(roots):
    cand_files, seen_real = [], set()
    for r in roots or []:
        runs_dir = os.path.join(r, ".omo", "dags", "runs")
        if not os.path.isdir(runs_dir):
            continue
        try:
            for fn in os.listdir(runs_dir):
                if not fn.endswith(".json"):
                    continue
                fp = os.path.join(runs_dir, fn)
                rp = os.path.realpath(fp)
                if rp not in seen_real and os.path.isfile(fp):
                    seen_real.add(rp)
                    cand_files.append((os.path.getmtime(fp), fp))
        except OSError:
            continue
    cand_files.sort(key=lambda it: it[0], reverse=True)
    out, seen_keys = [], set()
    for _, fp in cand_files:
        doc = _read_swarm_json(fp)
        nodes = doc.get("nodes") if isinstance(doc, dict) else None
        if not isinstance(nodes, dict) or not nodes:
            continue
        vals = [v for v in nodes.values() if isinstance(v, dict)]
        if not vals:
            continue
        key = str(doc.get("key") or os.path.splitext(os.path.basename(fp))[0]).strip()
        if not key or key in seen_keys:
            continue
        seen_keys.add(key)
        done = sum(1 for v in vals if str(v.get("status") or "").lower() in ("completed", "done"))
        running = sum(1 for v in vals if str(v.get("status") or "").lower() == "running")
        out.append({"key": key, "name": str(doc.get("name") or key).strip()[:160], "done": done, "total": len(vals), "running": running})
        if len(out) >= 6:
            break
    return out


def collect_statusline_prefs(agy_dir):
    doc = _read_swarm_json(os.path.join(agy_dir, "statusline-prefs.json")) if agy_dir else None
    sett = _read_swarm_json(os.path.join(agy_dir, "settings.json")) if agy_dir else None
    keys = ("quota_window", "show_gemini", "show_3p", "show_codex", "show_claude", "show_reset", "show_ctx", "show_omo", "show_mem", "show_state", "dedupe_native", "show_gui")
    out = {k: doc[k] for k in keys if isinstance(doc, dict) and k in doc}
    if isinstance(sett, dict):
        inds = [str(x).strip().lower() for x in (sett.get("usageIndicators") or []) if str(x).strip()]
        sl = sett.get("statusLine") if isinstance(sett.get("statusLine"), dict) else {}
        out["nativeUsageIndicators"] = inds
        out["stackWithDefault"] = bool(sl.get("stack_with_default"))
    return out or None


_ART_SKIP_DIRS = {".system_generated", "__pycache__", "node_modules", ".git"}
_ART_IMG_EXTS = (".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg")
_ART_MD_EXTS = (".md", ".txt", ".json")
_ART_TEXT_RE = re.compile(r"(?:file://|[A-Za-z]:[\\/]|/(?!dev/|proc/|sys/))[^\s\"'<>()\[\]]+\.(?:png|jpe?g|gif|webp|bmp|svg|md|txt|json|html?)", re.I)


def collect_artifacts(brain_dir, art_paths, turns=None):
    artifacts, seen = [], set()
    def add_art(raw_fp, src):
        s = str(raw_fp or "").strip().strip("\"'<>()[].,;:")
        if s.lower().startswith("file://"): s = s[8:] if len(s) >= 10 and s[7] == "/" and s[9] == ":" else s[7:]
        fp = os.path.normpath(s) if s else ""
        if not fp or os.path.basename(fp).startswith("."): return
        key = os.path.normcase(fp)
        if key in seen or not os.path.isfile(fp): return
        low = os.path.basename(fp).lower()
        kind = "image" if low.endswith(_ART_IMG_EXTS) else ("markdown" if low.endswith(_ART_MD_EXTS) else "file")
        seen.add(key)
        try:
            st = os.stat(fp)
            artifacts.append({"name": os.path.basename(fp), "path": fp, "kind": kind, "size": int(st.st_size), "mtime": float(st.st_mtime), "source": src})
        except OSError: return
    for t in reversed(turns or []):
        if not isinstance(t, dict): continue
        for m in reversed(t.get("media") or []):
            if isinstance(m, dict): add_art(m.get("uri") or m.get("path"), "media")
        for a in reversed(t.get("artifacts") or []):
            if isinstance(a, dict): add_art(a.get("path"), "artifact")
        txt = t.get("text")
        if isinstance(txt, str) and txt:
            for mt in _ART_TEXT_RE.finditer(txt):
                add_art(mt.group(0), "mention")
                if len(artifacts) >= 240: break
    for ap in reversed((art_paths or [])[-24:]): add_art(ap, "artifact")
    if brain_dir and os.path.isdir(brain_dir):
        def walk_sub(root, exts, src, max_depth=3):
            if not os.path.isdir(root): return
            stack = [(root, 0)]
            while stack and len(artifacts) < 1500:
                cur, depth = stack.pop()
                try: entries = os.listdir(cur)
                except OSError: continue
                for fn in entries:
                    if fn in _ART_SKIP_DIRS: continue
                    fp = os.path.join(cur, fn)
                    if os.path.isdir(fp):
                        if depth < max_depth and not fn.startswith("."): stack.append((fp, depth + 1))
                    elif exts is None or fn.lower().endswith(exts): add_art(fp, src)
        try:
            for fn in os.listdir(brain_dir):
                fp = os.path.join(brain_dir, fn)
                if os.path.isfile(fp): add_art(fp, "artifact")
                elif os.path.isdir(fp) and fn not in _ART_SKIP_DIRS and not fn.startswith(".") and fn != "scratch":
                    walk_sub(fp, _ART_IMG_EXTS + _ART_MD_EXTS + (".html", ".htm"), "artifact", 2)
            walk_sub(os.path.join(brain_dir, "scratch"), _ART_IMG_EXTS + (".md", ".json", ".html", ".htm"), "scratch", 3)
            walk_sub(os.path.join(brain_dir, ".tempmediaStorage"), _ART_IMG_EXTS, "media", 0)
            walk_sub(os.path.join(brain_dir, ".user_uploaded"), _ART_IMG_EXTS, "upload", 0)
        except OSError: pass
    artifacts.sort(key=lambda x: x["mtime"], reverse=True)
    return artifacts[:80]

