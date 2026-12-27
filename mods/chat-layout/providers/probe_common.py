import datetime
import json
import os
import sys

COMMON_IO_ERR = (OSError, ValueError, TypeError, KeyError)


def reconfigure_utf8():
    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        except (OSError, ValueError):
            pass


def iso_ts(raw):
    s = str(raw or "").strip()
    if not s or s.startswith("0001-01-01"):
        return 0.0
    try:
        return datetime.datetime.fromisoformat(s[:-1] + "+00:00" if s.endswith("Z") else s).timestamp()
    except (ValueError, TypeError, OverflowError):
        return 0.0


def real_path(p):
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


def read_head_lines(p, limit=16):
    out = []
    try:
        with open(p, "rb") as f:
            for _ in range(limit):
                ln = f.readline()
                if not ln:
                    break
                out.append(ln)
    except OSError:
        return []
    return out


def read_tail_lines(p, max_bytes=2621440):
    try:
        sz = os.path.getsize(p)
        with open(p, "rb") as f:
            if sz > max_bytes:
                f.seek(sz - max_bytes)
                f.readline()
            return f.read().splitlines()
    except OSError:
        return []


def parse_hint_lines(screen_hint):
    out = []
    for raw in str(screen_hint or "").splitlines():
        s = raw.strip()
        if not s or s == "__BLANK__":
            continue
        if len(s) > 4 and s[0] == "[" and s[2:4] == "] ":
            s = s[4:].strip()
        if s:
            out.append(s)
    return out


def tail_hint_score(fp, hint_lines, max_bytes=524288):
    if not hint_lines:
        return 0
    try:
        sz = os.path.getsize(fp)
        with open(fp, "rb") as f:
            if sz > max_bytes:
                f.seek(sz - max_bytes)
            blob = f.read().decode("utf-8", "replace").lower()
    except OSError:
        return 0
    return sum(1 for ln in hint_lines if ln.lower() in blob)


def pick_tiered_candidate(active, stale, hint_lines, created_s=0.0, is_blank=False):
    if hint_lines:
        best = None
        for is_act, pool in ((1, active[:6]), (0, stale[:4])):
            for fp, payload, mt, _born in pool:
                sc = tail_hint_score(fp, hint_lines)
                if sc > 0 and (best is None or (sc, is_act, mt) > best[0]):
                    best = ((sc, is_act, mt), (fp, payload))
        if best:
            return best[1]
    if is_blank and created_s <= 0:
        return "", None
    if active:
        if created_s > 0:
            for fp, payload, _mt, born_ts in active:
                if born_ts <= 0 or born_ts >= (created_s - 60.0):
                    return fp, payload
            if hint_lines and not is_blank:
                top_fp, top_pl, top_mt, _ = active[0]
                if top_mt >= (created_s - 10.0) and (len(active) == 1 or (top_mt - active[1][2]) >= 30.0):
                    return top_fp, top_pl
            return "", None
        return active[0][0], active[0][1]
    return "", None


def parse_questions_list(raw):
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except ValueError:
            return []
    if not isinstance(raw, list):
        return []
    out = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        q, opts = str(item.get("question") or "").strip(), []
        for o in (item.get("options") or [])[:8]:
            if isinstance(o, dict):
                lbl, desc = str(o.get("label") or "").strip(), str(o.get("description") or "").strip()
                if lbl:
                    opts.append(f"{lbl} — {desc}" if desc else lbl)
            elif str(o).strip():
                opts.append(str(o).strip())
        if q or opts:
            out.append({"question": q, "options": opts, "multi": bool(item.get("multi") or item.get("multiSelect") or item.get("is_multi_select"))})
    return out


def format_questions_md(qs):
    if not qs:
        return ""
    lines = ["**질문**"]
    if len(qs) == 1:
        if qs[0].get("question"):
            lines.append(qs[0]["question"])
        lines.extend(f"- {o}" for o in (qs[0].get("options") or []))
    else:
        for i, q in enumerate(qs, 1):
            lines.append(f"{i}. {q.get('question') or ''}".rstrip())
            lines.extend(f"   - {o}" for o in (q.get("options") or []))
    return "\n".join(lines).strip()
