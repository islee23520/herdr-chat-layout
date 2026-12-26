import datetime, errno, json, os, sqlite3, time, urllib.parse


def real_path(p):
    try:
        return os.path.normcase(os.path.realpath(p)) if p else ""
    except OSError:
        return ""


def pid_alive(pid):
    try:
        p = int(pid or 0)
        if p <= 0 or os.name == "nt":
            return False
        os.kill(p, 0)
        return True
    except OSError as e:
        return e.errno == errno.EPERM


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


def conv_born_ts(agy_dir, cid):
    tp = os.path.join(agy_dir, "brain", cid, ".system_generated", "logs", "transcript.jsonl")
    try:
        with open(tp, "r", encoding="utf-8", errors="replace") as fh:
            for _ in range(8):
                ln = fh.readline(32768)
                if not ln:
                    break
                ln = ln.strip()
                if not ln.startswith("{"):
                    continue
                obj = json.loads(ln)
                ts = parse_iso_ts(obj.get("created_at") or obj.get("timestamp"))
                if ts > 0:
                    return ts
    except (OSError, ValueError, TypeError):
        pass
    return 0.0


def collect_pid_owners(surface_base):
    owners = {}
    if not surface_base or not os.path.isdir(surface_base):
        return owners
    try:
        for dn in os.listdir(surface_base):
            if dn[:1] in ("_", "."):
                continue
            sdir = os.path.join(surface_base, dn)
            try:
                with open(os.path.join(sdir, "resume_state.json"), "r", encoding="utf-8", errors="replace") as fh:
                    pid = int((json.load(fh) or {}).get("lastParentPid") or 0)
            except (OSError, ValueError, TypeError, AttributeError):
                pid = 0
            if pid <= 0:
                continue
            for fn in ("active_keyword.json", "active_todos.json"):
                try:
                    with open(os.path.join(sdir, fn), "r", encoding="utf-8", errors="replace") as fh:
                        cid = str((json.load(fh) or {}).get("convId") or "").strip()
                    if cid:
                        owners.setdefault(cid, set()).add(pid)
                except (OSError, ValueError, TypeError, AttributeError):
                    pass
    except OSError:
        pass
    return owners


def is_owned_by_other_pid(cid, fg_pid, owners):
    if fg_pid <= 0 or not cid or not owners:
        return False
    pids = owners.get(cid)
    if not pids or fg_pid in pids:
        return False
    return any(p != fg_pid and pid_alive(p) for p in pids)


def parse_file_uri(uri):
    s = str(uri or "").strip()
    if not s:
        return ""
    if s.lower().startswith("file://"):
        parsed = urllib.parse.urlparse(s)
        path = urllib.parse.unquote(parsed.path or "")
        if os.name == "nt" and len(path) >= 3 and path[0] == "/" and path[2] == ":":
            path = path[1:]
        elif parsed.netloc and parsed.netloc.lower() != "localhost":
            path = f"//{parsed.netloc}{path}"
        return path
    return s


def parse_iso_ts(raw):
    s = str(raw or "").strip()
    if not s or s.startswith("0001-01-01"):
        return 0.0
    try:
        s = s.replace(" ", "T", 1)
        if s.endswith("Z"):
            s = s[:-1] + "+00:00"
        dot = s.find(".")
        if dot != -1:
            tz_pos = max(s.find("+", dot), s.find("-", dot))
            frac = s[dot + 1:tz_pos] if tz_pos != -1 else s[dot + 1:]
            tail = s[tz_pos:] if tz_pos != -1 else ""
            s = f"{s[:dot]}.{frac[:6]}{tail}"
        return datetime.datetime.fromisoformat(s).timestamp()
    except (ValueError, TypeError, OverflowError):
        return 0.0


def _read_db_rows(agy_dir, limit=80):
    db_path = os.path.join(agy_dir, "conversation_summaries.db")
    if not os.path.isfile(db_path):
        return []
    conn = None
    try:
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=0.5)
        return conn.execute(
            "SELECT conversation_id, title, workspace_uris, status, last_modified_time, app_data_dir "
            "FROM conversation_summaries "
            "WHERE killed = 0 AND non_top_level = 0 AND (parent_conversation_id = '' OR parent_conversation_id IS NULL) "
            "ORDER BY last_modified_time DESC LIMIT ?",
            (int(limit),),
        ).fetchall()
    except (sqlite3.Error, OSError):
        return []
    finally:
        if conn is not None:
            try:
                conn.close()
            except sqlite3.Error:
                pass


def _first_uri_path(uris_raw):
    try:
        uris = json.loads(uris_raw or "[]")
    except (ValueError, TypeError):
        return ""
    for u in uris if isinstance(uris, list) else []:
        p = parse_file_uri(u)
        if p:
            return p
    return ""


def _read_tail_text(path, max_bytes=65536):
    try:
        with open(path, "rb") as fh:
            fh.seek(0, os.SEEK_END)
            sz = fh.tell()
            fh.seek(max(0, sz - max_bytes))
            raw = fh.read().decode("utf-8", "replace")
        return raw.replace("\\n", " ").replace('\\"', '"')
    except OSError:
        return ""


def match_by_screen_hint(agy_dir, screen_hint, has_brain, fresh_ok, now=0.0, fg_pid=0, owners=None):
    raw_hint = str(screen_hint or "").strip()
    if not raw_hint or raw_hint == "__BLANK__":
        return None
    needles = [s.strip() for s in raw_hint.split("\n") if len(s.strip()) >= 14][:6]
    if not needles:
        return None
    now = now or time.time()
    best = None
    for cid, title, uris_raw, status, mod_raw, app_dir in _read_db_rows(agy_dir, 24):
        cid = str(cid or "").strip()
        if not cid or not has_brain(cid) or is_owned_by_other_pid(cid, fg_pid, owners):
            continue
        db_ts = parse_iso_ts(mod_raw)
        if db_ts <= 0 or not fresh_ok(cid, db_ts):
            continue
        tp = os.path.join(agy_dir, "brain", cid, ".system_generated", "logs", "transcript.jsonl")
        hay = _read_tail_text(tp, 65536)
        matched = [n for n in needles if n in hay]
        if len(matched) < 2 and not (len(matched) == 1 and len(matched[0]) >= 24):
            continue
        running = str(status or "").upper() == "CASCADE_RUN_STATUS_RUNNING" and (now - db_ts) < 3600
        is_cli = str(app_dir or "").lower() == "antigravity-cli"
        has_lock = os.path.isfile(os.path.join(agy_dir, "presence", f"{cid}.lock"))
        sc = (len(matched), int(is_cli), int(running), int(has_lock), db_ts)
        if best is None or sc > best[0]:
            best = (sc, cid, "screen_match", _first_uri_path(uris_raw))
    return best


def query_db_candidates(agy_dir, cwd_norm, broad, base_eq, has_brain, fresh_ok, created_s=0.0, now=0.0, fg_pid=0, owners=None):
    now = now or time.time()
    best = None
    for cid, title, uris_raw, status, mod_raw, app_dir in _read_db_rows(agy_dir, 80):
        cid = str(cid or "").strip()
        if not cid or not has_brain(cid) or is_owned_by_other_pid(cid, fg_pid, owners):
            continue
        try:
            uris = json.loads(uris_raw or "[]")
        except (ValueError, TypeError):
            uris = []
        matched_cwd, exact = "", False
        for u in uris if isinstance(uris, list) else []:
            p = parse_file_uri(u)
            if not p:
                continue
            if cwd_norm and real_path(p) == cwd_norm:
                matched_cwd, exact = p, True
                break
            if broad and base_eq(p) and not matched_cwd:
                matched_cwd = p
        if not matched_cwd:
            continue
        db_ts = parse_iso_ts(mod_raw)
        if db_ts <= 0 or not fresh_ok(cid, db_ts):
            continue
        lock_fp = os.path.join(agy_dir, "presence", f"{cid}.lock")
        has_lock = os.path.isfile(lock_fp)
        lock_match = 0
        if has_lock and created_s > 0:
            try:
                lock_match = int(abs(os.path.getmtime(lock_fp) - created_s) <= 180.0)
            except OSError:
                lock_match = 0
        running = str(status or "").upper() == "CASCADE_RUN_STATUS_RUNNING" and (now - db_ts) < 3600
        is_cli = str(app_dir or "").lower() == "antigravity-cli"
        sc = (1, lock_match, int(running), int(is_cli), int(has_lock), db_ts)
        src = "db_cwd" if exact else "db_space"
        if best is None or sc > best[0]:
            best = (sc, cid, src, matched_cwd, str(title or "").strip())
    return best


def lookup_db_title(agy_dir, conv_id):
    db_path = os.path.join(agy_dir, "conversation_summaries.db")
    if not conv_id or not os.path.isfile(db_path):
        return ""
    conn = None
    try:
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=0.4)
        row = conn.execute(
            "SELECT title FROM conversation_summaries WHERE conversation_id = ? LIMIT 1",
            (conv_id,),
        ).fetchone()
        return str(row[0] or "").strip() if row else ""
    except (sqlite3.Error, OSError):
        return ""
    finally:
        if conn is not None:
            try:
                conn.close()
            except sqlite3.Error:
                pass
