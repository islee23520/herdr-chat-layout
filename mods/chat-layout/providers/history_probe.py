"""Read only the metadata needed to offer local session choices for a folder."""
import json
from datetime import datetime, timedelta
import os
import sys
from pathlib import Path


def same(a, b):
    return bool(a and b) and os.path.normcase(os.path.normpath(a)) == os.path.normcase(os.path.normpath(b))


def started_sessions(provider, cwd, created):
    """Return only local interactive sessions in this terminal's launch window."""
    if not cwd or provider not in ('claude', 'codex'):
        return []
    start = int(created)
    results = []
    for entry in candidates(provider, cwd, start):
        results.append(entry)
        if len(results) == 2:  # ambiguity is sufficient, never rank by recency
            break
    return results


def launch_time(provider, obj):
    if provider == 'codex':
        if obj.get('originator') not in ('codex-tui', 'codex_cli_rs') or obj.get('thread_source') not in (None, 'user'):
            return None
    elif obj.get('isSidechain') or obj.get('type') not in ('user', 'assistant'):
        return None
    stamp = obj.get('timestamp')
    if not isinstance(stamp, str):
        return None
    return int(datetime.fromisoformat(stamp.replace('Z', '+00:00')).timestamp() * 1000)


def candidates(provider, cwd, created=None):
    if provider == "claude":
        root = Path(os.getenv("CLAUDE_CONFIG_DIR") or Path.home() / ".claude") / "projects"
        paths = root.glob("*/*.jsonl")
    elif provider == "codex":
        root = Path(os.getenv("CODEX_HOME") or Path.home() / ".codex") / "sessions"
        paths = root.glob("*/*/*/rollout-*.jsonl")
    else:
        return
    if created is not None and provider == 'codex':
        # Session directories use local dates on some installations and UTC on others.
        day = datetime.fromtimestamp(created / 1000)
        paths = (f for n in (-1, 0, 1) for f in
                 (root / (day + timedelta(days=n)).strftime('%Y/%m/%d')).glob('rollout-*.jsonl'))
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
                    if same(obj["cwd"], cwd) and path.stem.endswith(sid):
                        yield {"id": sid, "time": int(path.stat().st_mtime * 1000)}
                    break
        except (OSError, ValueError, AttributeError, KeyError, TypeError):
            continue


def resolve(provider, folder):
    if provider not in ("claude", "codex") or not os.path.isdir(folder):
        return {"error": "작업 폴더를 찾지 못했습니다. 다른 폴더를 선택하세요."}
    # Avoid shell wrappers and HC template expansion. Do not search the project directory.
    for entry in os.environ.get("PATH", "").split(os.pathsep):
        if not os.path.isabs(entry):
            continue
        base = Path(entry)
        options = [base / provider]
        if os.name == "nt":
            options = [base / (provider + ".exe")]
            if provider == "claude":
                options.append(base / "node_modules/@anthropic-ai/claude-code/bin/claude.exe")
        for option in options:
            if option.is_file() and os.access(option, os.X_OK):
                return {"binary": str(option)}
    return {"error": "PATH에서 실행 파일을 찾지 못했습니다."}


if __name__ == "__main__":
    if sys.argv[1] == "started":
        print(json.dumps(started_sessions(*sys.argv[2:5])))
        sys.exit(0)
    if sys.argv[1] == "resolve":
        print(json.dumps(resolve(*sys.argv[2:4])))
        sys.exit(0)
    results = sorted(candidates(*sys.argv[1:3]), key=lambda r: -r["time"])
    print(json.dumps(results[:30]))
