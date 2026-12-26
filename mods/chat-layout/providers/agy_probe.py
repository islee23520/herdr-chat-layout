import hashlib, json, os, re, sys, tempfile, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from agy_discover import collect_pid_owners, conv_born_ts, is_owned_by_other_pid, lookup_db_title, match_by_screen_hint, proc_start_ts, query_db_candidates, real_path as real
from agy_subagents import collect_dag_reports
from agy_swarm import collect_dags_summary, collect_statusline_prefs, collect_swarm
from agy_transcript import IMG_EXTS, parse_steps, read_tail_lines, reduce_transcript

IO_ERR = (OSError, ValueError, TypeError, KeyError)
MD_EXTS = (".md", ".txt", ".json")
REPO_PATH_RE = re.compile(r"([A-Za-z]:[\\/][^\s\"'<>|*?,;()]+|/(?!dev/|proc/|sys/)[^\s\"'<>|*?:,;()]+/[^\s\"'<>|*?:,;()]+)")
SLUG_NON_ALNUM_RE, ESCAPED_WS_RE = re.compile(r"[^a-z0-9]+"), re.compile(r'\\[nrt"]')
CHECK_DONE_RE, CHECK_TODO_RE = re.compile(r"^\s*[-*]\s+\[[xX]\]\s+", re.M), re.compile(r"^\s*[-*]\s+\[\s\]\s+", re.M)


def read_json(p):
    try:
        with open(p, "r", encoding="utf-8", errors="replace") as fh: v = json.load(fh)
        return v if isinstance(v, dict) else None
    except IO_ERR: return None


def read_text(p):
    try:
        with open(p, "r", encoding="utf-8", errors="replace") as fh: return fh.read()
    except OSError: return ""


def fmt_dur(sec):
    try: s = int(max(0, float(sec)))
    except (ValueError, TypeError): return ""
    return f"{s // 86400}d{(s % 86400) // 3600}h" if s >= 86400 else (f"{s // 3600}h{(s % 3600) // 60}m" if s >= 3600 else f"{max(1, (s + 59) // 60)}m")


def conv_mtime(agy_dir, cid, fallback_ts=0.0):
    best = float(fallback_ts or 0.0)
    for fp in (os.path.join(agy_dir, "brain", cid, ".system_generated", "logs", "transcript.jsonl"), os.path.join(agy_dir, "presence", f"{cid}.lock")):
        try:
            if os.path.isfile(fp): best = max(best, os.path.getmtime(fp))
        except OSError: pass
    return best


def resolve_conv(agy_dir, surface_base, cwd_norm, sl, now, fg_pid=0, created_s=0.0, home_norm="", space_hint="", screen_hint="", resume_id="", title_hint=""):
    def has_brain(cid):
        return bool(cid and os.path.isfile(os.path.join(agy_dir, "brain", cid, ".system_generated", "logs", "transcript.jsonl")))
    eff_start_s = max(float(created_s or 0.0), proc_start_ts(fg_pid) if fg_pid > 0 else 0.0)
    owners = collect_pid_owners(surface_base) if fg_pid > 0 else {}
    def fresh_ok(cid, ts=0.0, check_born=True):
        if is_owned_by_other_pid(cid, fg_pid, owners): return False
        if eff_start_s > 0:
            if conv_mtime(agy_dir, cid, ts) < (eff_start_s - 30.0): return False
            if check_born:
                born = conv_born_ts(agy_dir, cid)
                if born > 0 and born < (eff_start_s - 60.0): return False
        return True
    def base_eq(p): return bool(space_hint and os.path.basename(str(p or "").rstrip("\\/")).lower() == space_hint)
    rid = str(resume_id or "").strip().lower()
    if rid and has_brain(rid): return rid, "resume_arg", ""
    if fg_pid > 0 and os.path.isdir(surface_base):
        best = None
        try:
            for dn in os.listdir(surface_base):
                if dn[:1] in ("_", "."): continue
                sdir = os.path.join(surface_base, dn)
                rs = read_json(os.path.join(sdir, "resume_state.json")) or {}
                try: pid = int(rs.get("lastParentPid") or 0)
                except (ValueError, TypeError): pid = 0
                if pid != fg_pid: continue
                kw, td = read_json(os.path.join(sdir, "active_keyword.json")) or {}, read_json(os.path.join(sdir, "active_todos.json")) or {}
                cid = str(kw.get("convId") or td.get("convId") or "").strip()
                if not cid: continue
                sc = (int(has_brain(cid)), int(os.path.isfile(os.path.join(agy_dir, "presence", f"{cid}.lock"))), int(bool(sl and sl.get("conversation_id") == cid)), conv_mtime(agy_dir, cid, max(float(kw.get("ts") or 0), float(td.get("ts") or 0))))
                if best is None or sc > best[0]: best = (sc, cid, str(kw.get("cwd") or ""))
        except OSError: pass
        if best: return best[1], "pid", best[2]
    if str(screen_hint or "").strip() == "__BLANK__": return "", "", ""
    broad = not cwd_norm or (home_norm and cwd_norm == home_norm)
    has_scope = bool((cwd_norm and not broad) or (broad and space_hint))
    th_low = str(title_hint or "").strip().lower()
    if sl and isinstance(sl.get("conversation_id"), str):
        sl_cid, sl_cwd, sl_ts = sl["conversation_id"].strip(), str(sl.get("cwd") or ""), float(sl.get("ts") or 0)
        if (cwd_norm and not broad and real(sl_cwd) == cwd_norm) or (broad and base_eq(sl_cwd)):
            sl_t = lookup_db_title(agy_dir, sl_cid).lower() if th_low else ""
            sl_hit = bool(th_low and sl_t and (sl_t == th_low or (len(th_low) >= 12 and (th_low in sl_t or sl_t in th_low))))
            if (not th_low or not sl_t or sl_hit) and fresh_ok(sl_cid, sl_ts, check_born=not sl_hit):
                return sl_cid, ("statusline" if not broad else "statusline_space"), sl_cwd
    if cwd_norm or broad:
        best_sc, best_cid, best_cwd, best_src = None, "", "", "surface_cwd"
        if os.path.isdir(surface_base):
            try:
                for dn in os.listdir(surface_base):
                    if dn[:1] in ("_", "."): continue
                    kw = read_json(os.path.join(surface_base, dn, "active_keyword.json"))
                    if not (kw and kw.get("convId")): continue
                    kw_cwd = str(kw.get("cwd") or "")
                    exact = bool(cwd_norm and not broad and real(kw_cwd) == cwd_norm)
                    if not (exact or (broad and base_eq(kw_cwd))): continue
                    ts, cid = float(kw.get("ts") or 0), str(kw["convId"]).strip()
                    if not fresh_ok(cid, ts): continue
                    sc = (int(has_brain(cid)), 0, 0, 0, 1, 1, 0, 0, 1, int(os.path.isfile(os.path.join(agy_dir, "presence", f"{cid}.lock"))), ts if ts > 0 else conv_mtime(agy_dir, cid, ts))
                    if best_sc is None or sc > best_sc: best_sc, best_cid, best_cwd, best_src = sc, cid, kw_cwd, ("surface_cwd" if exact else "surface_space")
            except OSError: best_cid = ""
        db_hit = query_db_candidates(agy_dir, cwd_norm, broad, base_eq if space_hint else None, has_brain, fresh_ok, eff_start_s, now, fg_pid, owners, title_hint, screen_hint)
        if db_hit and (best_sc is None or db_hit[0] > best_sc):
            return db_hit[1], db_hit[2], db_hit[3]
        if best_cid and has_brain(best_cid): return best_cid, best_src, best_cwd
        if cwd_norm and not broad and os.path.isdir(surface_base):
            ckey = hashlib.sha256(cwd_norm.encode("utf-8", "replace")).hexdigest()[:12]
            ctodo = read_json(os.path.join(surface_base, "_cwd_todos", f"{ckey}.json")) or {}
            if ctodo.get("convId") and fresh_ok(str(ctodo["convId"]).strip(), float(ctodo.get("ts") or 0)) and has_brain(str(ctodo["convId"]).strip()):
                return str(ctodo["convId"]).strip(), "cwd_todos", ""
        if best_cid: return best_cid, best_src, best_cwd
    if screen_hint and not has_scope:
        scr_hit = match_by_screen_hint(agy_dir, screen_hint, has_brain, lambda cid, ts=0.0: fresh_ok(cid, ts, False), now, fg_pid, owners, cwd_norm, broad, base_eq if space_hint else None)
        if scr_hit: return scr_hit[1], scr_hit[2], scr_hit[3]
    return "", "", ""


def collect_quotas(agy_dir, sl, now):
    quotas = []
    cache_u = read_json(os.path.join(agy_dir, "cache", "agy-usage.json")) or {}
    use_cache = float(cache_u.get("ts") or 0) >= float(sl.get("ts") or 0) and isinstance(cache_u.get("quota"), dict)
    qsrc = cache_u.get("quota") if use_cache else ((sl.get("quota") if isinstance(sl.get("quota"), dict) else None) or cache_u.get("quota"))
    if isinstance(qsrc, dict):
        for k, lbl in (("gemini-5h", "G5h"), ("gemini-weekly", "G7d"), ("3p-5h", "3P5h"), ("3p-weekly", "3P7d")):
            b = qsrc.get(k)
            if isinstance(b, dict) and isinstance(b.get("remaining_fraction"), (int, float)):
                rf, rt = float(b["remaining_fraction"]), str(b.get("reset_time") or "")
                if lbl.startswith("3P") and rf >= 0.999 and (not rt or rt.startswith("1970")):
                    continue
                ris = b.get("reset_in_seconds")
                rst = fmt_dur(ris) if isinstance(ris, (int, float)) and ris > 0 and not rt.startswith("1970") else ""
                quotas.append({"label": lbl, "pct": int(round(rf * 100)), "reset": rst})
    cdx = read_json(os.path.join(agy_dir, "cache", "codex-rate-limits.json")) or {}
    rl = cdx.get("rate_limits") if isinstance(cdx.get("rate_limits"), dict) else cdx
    for wk in ("primary", "secondary"):
        w = rl.get(wk) if isinstance(rl, dict) else None
        if isinstance(w, dict) and isinstance(w.get("window_minutes"), (int, float)) and w["window_minutes"] >= 7200 and isinstance(w.get("used_percent"), (int, float)):
            ra = w.get("resets_at")
            quotas.append({"label": "codex 7d", "pct": max(0, min(100, int(round(100 - float(w["used_percent"]))))), "reset": fmt_dur(float(ra) - now) if isinstance(ra, (int, float)) and float(ra) > now else ""})
    cld = (read_json(os.path.join(agy_dir, "cache", "claude-rate-limits.json")) or {}).get("seven_day")
    if isinstance(cld, dict) and isinstance(cld.get("used_percentage"), (int, float)):
        ra = cld.get("resets_at")
        if not (isinstance(ra, (int, float)) and float(ra) <= now):
            quotas.append({"label": "claude 7d", "pct": max(0, min(100, int(round(100 - float(cld["used_percentage"]))))), "reset": fmt_dur(float(ra) - now) if isinstance(ra, (int, float)) and float(ra) > now else ""})
    return quotas


def collect_artifacts(brain_dir, art_paths):
    artifacts, seen = [], set()
    def add_art(fp, src):
        if fp and fp not in seen and os.path.isfile(fp) and not os.path.basename(fp).startswith("."):
            low = os.path.basename(fp).lower()
            kind = "image" if low.endswith(IMG_EXTS) else ("markdown" if low.endswith(MD_EXTS) else "file")
            seen.add(fp)
            try:
                st = os.stat(fp)
                artifacts.append({"name": os.path.basename(fp), "path": fp, "kind": kind, "size": int(st.st_size), "mtime": float(st.st_mtime), "source": src})
            except OSError:
                return
    if brain_dir and os.path.isdir(brain_dir):
        try:
            for fn in os.listdir(brain_dir): add_art(os.path.join(brain_dir, fn), "artifact")
            for sub_name, exts, src in (("scratch", IMG_EXTS + (".md",), "scratch"), (".user_uploaded", IMG_EXTS, "upload")):
                sc = os.path.join(brain_dir, sub_name)
                if os.path.isdir(sc):
                    for fn in os.listdir(sc):
                        if fn.lower().endswith(exts): add_art(os.path.join(sc, fn), src)
        except OSError: pass
    for ap in reversed(art_paths[-12:]): add_art(ap, "artifact")
    artifacts.sort(key=lambda x: x["mtime"], reverse=True)
    return artifacts[:80]


def collect_workspace(cwd_arg, conv_id, home, now, surface_base="", brain_dir=""):
    goal, plan, dags, mem = None, None, [], None
    cur = os.path.abspath(cwd_arg) if cwd_arg and os.path.isdir(cwd_arg) else ""
    roots = [cur] if cur else []
    for _ in range(6):
        if not cur or os.path.dirname(cur) == cur: break
        cur = os.path.dirname(cur)
        if os.path.isdir(os.path.join(cur, ".omo")) or os.path.exists(os.path.join(cur, ".git")): roots.append(cur)
    scid = re.sub(r"[^A-Za-z0-9._-]+", "_", conv_id).strip("._")[:120] if conv_id else ""
    mem_dir = os.path.join(os.environ.get("OMO_MEMORY_HOME", "").strip() or os.path.join(home, ".omo", "memory"), "agents")
    for r in roots:
        if scid and not goal:
            gdoc = read_json(os.path.join(r, ".omo", "ulw-loop", scid, "goals.json"))
            gl = gdoc.get("goals") if gdoc else None
            if isinstance(gl, list) and gl and str(gdoc.get("driverStatus") or "").lower() not in ("completed", "paused", "stopped"):
                done = sum(1 for g in gl if isinstance(g, dict) and g.get("status") == "complete")
                if done < len(gl):
                    act = next((g for g in gl if isinstance(g, dict) and g.get("status") != "complete"), gl[0])
                    goal = {"id": str(act.get("id") or "G001"), "title": str(act.get("title") or ""), "done": done, "total": len(gl)}
        if not mem and os.path.isdir(mem_dir):
            slug = SLUG_NON_ALNUM_RE.sub("-", (os.path.basename(r) or "agent").lower()).strip("-")[:40] or "agent"
            aid = f"{slug}-{hashlib.sha256(r.encode('utf-8', 'replace')).hexdigest()[:8]}"
            gdir = os.path.join(mem_dir, aid, "repo", ".git")
            if os.path.isdir(gdir):
                mem = {"name": slug, "age": fmt_dur(now - os.path.getmtime(gdir)), "kibitz": 0}
        bdoc = read_json(os.path.join(r, ".omo", "boulder.json")) if conv_id and not plan else None
        if bdoc and conv_id in str(bdoc.get("session_ids") or ""):
            ap = str(bdoc.get("active_plan") or bdoc.get("plan_path") or "")
            txt = read_text(ap if os.path.isabs(ap) else os.path.join(r, ap)) if ap else ""
            c, u = len(CHECK_DONE_RE.findall(txt)), len(CHECK_TODO_RE.findall(txt))
            if u > 0:
                plan = {"name": str(bdoc.get("plan_name") or os.path.basename(ap)), "done": c, "total": c + u}
    dags = collect_dags_summary(roots)
    return goal, plan, dags, collect_dag_reports(roots, conv_id, surface_base, brain_dir), mem


def infer_repo_from_brain(brain_dir, home_norm, space_hint=""):
    tp, fb, seen = os.path.join(brain_dir, ".system_generated", "logs", "transcript.jsonl"), "", set()
    for raw in reversed(read_tail_lines(tp, 524288)[-120:]):
        clean = ESCAPED_WS_RE.sub(" ", raw.decode("utf-8", "replace")).replace("\\\\", "\\")
        for m in reversed(list(REPO_PATH_RE.finditer(clean))):
            cand = m.group(1).rstrip(".,;:)]}'\"\\")
            cand = os.path.normpath(cand) if os.name == 'nt' else cand
            cur = cand if os.path.isdir(cand) else os.path.dirname(cand)
            for _ in range(10):
                if not cur or cur in seen or real(cur) == home_norm or os.path.dirname(cur) == cur or ".omo" in cur.replace("\\", "/").split("/"):
                    break
                seen.add(cur)
                if os.path.exists(os.path.join(cur, ".git")):
                    if not space_hint or os.path.basename(cur.rstrip("\\/")).lower() == space_hint:
                        return cur
                    fb = fb or cur
                    break
                cur = os.path.dirname(cur)
    return fb


def main():
    cwd_arg, bare_addr, space_hint, screen_hint, resume_id, title_hint = (sys.argv[1] if len(sys.argv) > 1 else ""), (sys.argv[2] if len(sys.argv) > 2 else ""), (sys.argv[5] if len(sys.argv) > 5 else "").strip().lower(), (sys.argv[6] if len(sys.argv) > 6 else ""), (sys.argv[7] if len(sys.argv) > 7 else "").strip(), (sys.argv[8] if len(sys.argv) > 8 else "").strip()
    try:
        fg_pid = int(sys.argv[3]) if len(sys.argv) > 3 and sys.argv[3].strip() else 0
        created_s = float(sys.argv[4]) / 1000.0 if len(sys.argv) > 4 and sys.argv[4].strip() else 0.0
    except ValueError: fg_pid, created_s = 0, 0.0
    home = os.path.expanduser("~")
    home_norm, cwd_norm, now = real(home), real(cwd_arg), time.time()
    agy_dir = os.path.join(home, ".gemini", "antigravity-cli")
    surface_base = os.environ.get("OMO_SURFACE_BASE", "").strip() or os.path.join(tempfile.gettempdir(), "omo-native-surface")
    sl, cfg = read_json(os.path.join(agy_dir, "statusline-last.json")) or {}, read_json(os.path.join(agy_dir, "settings.json")) or {}
    conv_id, conv_source, res_cwd = resolve_conv(agy_dir, surface_base, cwd_norm, sl, now, fg_pid, created_s, home_norm, space_hint, screen_hint, resume_id, title_hint)
    if not conv_id: return print("null")
    eff_cwd, sl_ok = res_cwd or (cwd_arg if cwd_norm and cwd_norm != home_norm else ""), bool(sl.get("conversation_id") == conv_id)
    cw = sl.get("context_window") if sl_ok and isinstance(sl.get("context_window"), dict) else {}
    ctx_pct = round(float(cw["used_percentage"]), 1) if isinstance(cw.get("used_percentage"), (int, float)) else None
    sl_mdl = str(sl["model"].get("display_name") or sl["model"].get("id") or "") if sl_ok and isinstance(sl.get("model"), dict) else ""
    model_name, cycle_mode = sl_mdl or str(cfg.get("model") or ""), (str(sl.get("cycle_mode") or "") if sl_ok else "") or str(cfg.get("agentMode") or "")
    brain_dir = os.path.join(agy_dir, "brain", conv_id)
    turns, todos, recent_subs, art_paths, pending_prompt = reduce_transcript(brain_dir, model_name)
    if not eff_cwd or real(eff_cwd) == home_norm: eff_cwd = infer_repo_from_brain(brain_dir, home_norm, space_hint) or eff_cwd
    sdir = os.path.join(surface_base, hashlib.sha256(conv_id.encode("utf-8", "replace")).hexdigest()[:24])
    if todos is None:
        tdoc = read_json(os.path.join(sdir, "active_todos.json")) or {}
        if (now - float(tdoc.get("ts") or 0)) <= 21600: todos = parse_steps(tdoc.get("incomplete_json"))
    kw_doc = read_json(os.path.join(sdir, "active_keyword.json"))
    raw_kw = kw_doc.get("keywords") if kw_doc and (now - float(kw_doc.get("ts") or 0)) < 1800 else ""
    kws = [str(x).strip().upper() for x in (raw_kw if isinstance(raw_kw, list) else str(raw_kw or "").split(",")) if str(x).strip()]
    armed = bool((read_json(os.path.join(sdir, "ultrawork_armed.json")) or {}).get("armed"))
    safe_b = re.sub(r"[^A-Za-z0-9._-]+", "_", bare_addr).strip("._")
    hc_lanes = [{"kind": "hc", "address": str(ln["address"]), "name": str(ln.get("name") or ln.get("role") or ln["address"]), "model": str(ln.get("model") or ""), "category": str(ln.get("category") or ln.get("template") or ""), "status": str(ln.get("status") or "idle"), "detail": str(ln.get("summary") or ln.get("title") or "")}
                for ln in ((read_json(os.path.join(surface_base, f"_hc_live_{safe_b}.json")) or {}).get("lanes") or []) if safe_b and isinstance(ln, dict) and ln.get("address")]
    goal, plan, dags, dag_reports, mem = collect_workspace(eff_cwd or cwd_arg, conv_id, home, now, surface_base, brain_dir)
    tl = todos or []
    act_todo = next((str(x.get("title") or "") for x in tl if isinstance(x, dict) and x.get("status") == "in_progress" and x.get("title")), "")
    conv_title = lookup_db_title(agy_dir, conv_id)
    print(json.dumps({"provider": "agy", "resolvedCwd": eff_cwd, "convId": conv_id, "convSource": conv_source, "convTitle": conv_title, "model": model_name, "agentState": str(sl.get("agent_state") or "") if sl_ok else "", "cycleMode": cycle_mode, "ctxPct": ctx_pct, "quotas": collect_quotas(agy_dir, sl, now), "statuslinePrefs": collect_statusline_prefs(agy_dir), "keywords": kws, "ulwArmed": armed, "mem": mem, "goal": goal, "plan": plan, "dags": dags, "dagReports": dag_reports, "todos": tl, "todoDone": sum(1 for x in tl if x.get("status") in ("done", "skipped")), "todoTotal": len(tl), "activeTodoPreview": act_todo, "hcLanes": hc_lanes, "recentSubagents": recent_subs, "turns": turns, "artifacts": collect_artifacts(brain_dir, art_paths), "pendingPrompt": pending_prompt, "swarm": collect_swarm(brain_dir)}))


if __name__ == "__main__":
    main()
