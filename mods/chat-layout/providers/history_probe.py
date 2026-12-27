from datetime import datetime, timedelta
import json
import os
from pathlib import Path
import sqlite3
import sys
import urllib.parse


def _norm_path(p):
    s = str(p or "").strip()
    if not s:
        return ""
    if s.startswith("~"):
        s = os.path.expanduser(s)
    s = (s[0].lower() + ":" + s[2:].replace("\\", "/")) if (len(s) >= 2 and s[1] == ":" and s[0].isalpha()) else s.replace("\\", "/")
    s = s.rstrip("/") or ("/" if s.startswith("/") else s)
    return os.path.normcase(os.path.normpath(s))


def same(a, b):
    if not (a and b):
        return False
    if _norm_path(a) == _norm_path(b):
        return True
    try:
        ra = os.path.normcase(os.path.realpath(os.path.expanduser(str(a).strip())))
        rb = os.path.normcase(os.path.realpath(os.path.expanduser(str(b).strip())))
        return bool(ra and rb and ra == rb)
    except OSError:
        return False


def _parse_file_uri(uri):
    s = str(uri or "").strip()
    if not s:
        return ""
    if s.lower().startswith("file://"):
        parsed = urllib.parse.urlparse(s)
        path = urllib.parse.unquote(parsed.path or "")
        if os.name == "nt" and len(path) >= 3 and path[0] == "/" and path[2] == ":":
            path = path[1:]
        return path
    return s


def _parse_iso_ms(raw):
    s = str(raw or "").strip()
    if not s or s.startswith("0001-01-01"):
        return 0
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
        return int(datetime.fromisoformat(s).timestamp() * 1000)
    except (ValueError, TypeError, OverflowError):
        return 0


def started_sessions(provider, cwd, created):
    if not cwd or provider not in ("claude", "codex", "agy"):
        return []
    return list(candidates(provider, cwd, int(created)))[:2]


def launch_time(provider, obj):
    if provider == "codex":
        if obj.get("originator") not in ("codex-tui", "codex_cli_rs") or obj.get("thread_source") not in (None, "user"):
            return None
    elif obj.get("isSidechain") or obj.get("type") not in ("user", "assistant"):
        return None
    stamp = obj.get("timestamp")
    if not isinstance(stamp, str):
        return None
    return _parse_iso_ms(stamp)


def _agy_candidates(cwd, created=None):
    agy_dir = Path(os.getenv("AGY_DATA_DIR") or Path.home() / ".gemini" / "antigravity-cli")
    db_path = agy_dir / "conversation_summaries.db"
    if not db_path.is_file():
        return
    conn = None
    try:
        conn = sqlite3.connect(f"{db_path.resolve().as_uri()}?mode=ro", uri=True, timeout=0.6)
        limit = 1000 if cwd else 80
        rows = conn.execute(
            "SELECT conversation_id, title, workspace_uris, last_modified_time "
            "FROM conversation_summaries "
            "WHERE killed = 0 AND non_top_level = 0 AND (parent_conversation_id = '' OR parent_conversation_id IS NULL) "
            f"ORDER BY last_modified_time DESC LIMIT {limit}"
        ).fetchall()
    except (sqlite3.Error, OSError):
        return
    finally:
        if conn is not None:
            try:
                conn.close()
            except sqlite3.Error:
                pass
    for cid, title, uris_raw, lm in rows:
        if not cid:
            continue
        ws_path = ""
        matched = not bool(cwd)
        try:
            uris = json.loads(uris_raw or "[]")
            if isinstance(uris, list):
                for u in uris:
                    p = _parse_file_uri(u)
                    if p:
                        if not ws_path:
                            ws_path = p
                        if cwd and same(p, cwd):
                            ws_path = p
                            matched = True
                            break
        except (ValueError, TypeError):
            pass
        if cwd and not matched:
            continue
        ts_ms = _parse_iso_ms(lm)
        if created is not None and (ts_ms <= 0 or not (created - 15000 <= ts_ms <= created + 20000)):
            continue
        yield {"id": str(cid), "time": ts_ms, "title": str(title or "").strip()[:120], "cwd": ws_path, "provider": "agy"}


def _codex_title_map():
    ch = Path(os.getenv("CODEX_HOME") or Path.home() / ".codex")
    titles = {}
    idx = ch / "session_index.jsonl"
    if idx.is_file():
        try:
            with idx.open("rb") as fh:
                fh.seek(0, os.SEEK_END)
                start = max(0, fh.tell() - 262144)
                fh.seek(start)
                lines = fh.read().decode("utf-8", "replace").splitlines()
                if start > 0 and lines:
                    lines = lines[1:]
            for ln in lines:
                try:
                    obj = json.loads(ln)
                except ValueError:
                    continue
                if isinstance(obj, dict) and obj.get("id") and (obj.get("thread_name") or obj.get("title")):
                    titles[str(obj["id"])] = str(obj.get("thread_name") or obj.get("title")).strip()[:120]
        except OSError:
            pass
    return titles


def _claude_title(path):
    try:
        with path.open("rb") as fh:
            fh.seek(0, os.SEEK_END)
            fh.seek(max(0, fh.tell() - 65536))
            lines = fh.read().decode("utf-8", "replace").splitlines()
        for ln in reversed(lines):
            if '"custom-title"' not in ln and '"summary"' not in ln:
                continue
            obj = json.loads(ln)
            if not isinstance(obj, dict):
                continue
            if obj.get("type") == "custom-title" and obj.get("customTitle"):
                return str(obj["customTitle"]).strip()[:120]
            if obj.get("type") == "summary" and obj.get("summary"):
                return str(obj["summary"]).strip()[:120]
    except (OSError, ValueError):
        pass
    return ""


def candidates(provider, cwd, created=None):
    if provider == "agy":
        yield from _agy_candidates(cwd, created)
        return
    if provider == "claude":
        root = Path(os.getenv("CLAUDE_CONFIG_DIR") or Path.home() / ".claude") / "projects"
        paths = root.glob("*/*.jsonl")
    elif provider == "codex":
        root = Path(os.getenv("CODEX_HOME") or Path.home() / ".codex") / "sessions"
        paths = root.glob("*/*/*/rollout-*.jsonl")
    else:
        return
    if created is not None and provider == "codex":
        day = datetime.fromtimestamp(created / 1000)
        paths = (f for n in (-1, 0, 1) for f in
                 (root / (day + timedelta(days=n)).strftime("%Y/%m/%d")).glob("rollout-*.jsonl"))
    codex_titles = _codex_title_map() if provider == "codex" else {}
    for path in paths:
        try:
            if created is not None and path.stat().st_mtime * 1000 < created:
                continue
            with path.open("rb") as f:
                for _ in range(64):
                    line = f.readline(512 * 1024)
                    if not line or not line.endswith(b"\n"):
                        break
                    obj = json.loads(line)
                    if provider == "codex":
                        if obj.get("type") != "session_meta":
                            continue
                        obj = obj["payload"]
                        sid = obj.get("id") or obj.get("session_id")
                    else:
                        sid = obj.get("sessionId")
                    if not sid or not obj.get("cwd"):
                        continue
                    if created is not None:
                        ts = launch_time(provider, obj)
                        if ts is None:
                            continue
                        if not created <= ts <= created + 15000:
                            break
                    if (not cwd or same(obj["cwd"], cwd)) and path.stem.endswith(sid):
                        title = codex_titles.get(sid, "") if provider == "codex" else _claude_title(path)
                        yield {"id": sid, "time": int(path.stat().st_mtime * 1000), "title": title, "cwd": obj["cwd"], "provider": provider}
                    break
        except (OSError, ValueError, AttributeError, KeyError, TypeError):
            continue


def recent_all(cwd=""):
    items = [entry for prov in ("agy", "codex", "claude") for entry in candidates(prov, cwd)]
    items.sort(key=lambda r: -int(r.get("time") or 0))
    return items[:40]


def resolve(provider, folder):
    if provider not in ("claude", "codex", "agy") or not os.path.isdir(folder):
        return {"error": "작업 폴더를 찾지 못했습니다. 다른 폴더를 선택하세요."}
    for entry in os.environ.get("PATH", "").split(os.pathsep):
        if not os.path.isabs(entry):
            continue
        base = Path(entry)
        options = [base / provider]
        if os.name == "nt":
            options = [base / (provider + ".exe"), base / (provider + ".cmd")]
            if provider == "claude":
                options.append(base / "node_modules/@anthropic-ai/claude-code/bin/claude.exe")
        for option in options:
            if option.is_file() and os.access(option, os.X_OK):
                return {"binary": str(option)}
    return {"error": "PATH에서 실행 파일을 찾지 못했습니다."}


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "started":
        print(json.dumps(started_sessions(*sys.argv[2:5])))
        sys.exit(0)
    if cmd == "resolve":
        print(json.dumps(resolve(*sys.argv[2:4])))
        sys.exit(0)
    if cmd == "recent":
        print(json.dumps(recent_all(sys.argv[2] if len(sys.argv) > 2 else "")))
        sys.exit(0)
    results = sorted(candidates(*sys.argv[1:3]), key=lambda r: -r["time"])
    print(json.dumps(results[:30]))
