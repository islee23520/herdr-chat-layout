import glob
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from probe_common import (
    COMMON_IO_ERR,
    format_questions_md,
    iso_ts,
    parse_hint_lines,
    parse_questions_list,
    pick_tiered_candidate,
    read_head_lines,
    read_tail_lines,
    real_path,
)

OMO_IMG_EXTS = (".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg")
OMO_ANSWER_RE = re.compile(r"^\[Answer to question\s+[^\]]+\]\s*:?\s*", re.I)


def _omo_session_files(agent_dir, session_dir=""):
    raw = []
    sdir = str(session_dir or "").strip()
    if sdir and os.path.isdir(sdir):
        raw.extend(glob.glob(os.path.join(sdir, "*.jsonl")))
        raw.extend(glob.glob(os.path.join(sdir, "*", "*.jsonl")))
    raw.extend(glob.glob(os.path.join(agent_dir, "sessions", "*", "*.jsonl")))
    seen, uniq = set(), []
    for fp in raw:
        rp = real_path(fp) or fp
        if rp not in seen:
            seen.add(rp)
            uniq.append(fp)
    try:
        uniq.sort(key=lambda p: os.path.getmtime(p), reverse=True)
    except OSError:
        pass
    return uniq[:48]


def find_omo_session(agent_dir, cwd_norm, created_s=0.0, screen_hint="", resume_id="", home_norm="", space_hint="", session_dir=""):
    files = _omo_session_files(agent_dir, session_dir)
    rid = str(resume_id or "").strip().lower()
    if rid:
        for fp in files:
            if rid in os.path.basename(fp).lower():
                return fp
        for fp in files:
            try:
                with open(fp, "r", encoding="utf-8", errors="replace") as f:
                    obj = json.loads(f.readline() or "{}")
                if isinstance(obj, dict) and str(obj.get("id") or "").strip().lower() == rid:
                    return fp
            except COMMON_IO_ERR:
                continue
    if not cwd_norm and not str(session_dir or "").strip():
        return ""
    active, stale = [], []
    for fp in files:
        try:
            mt = os.path.getmtime(fp)
            with open(fp, "r", encoding="utf-8", errors="replace") as f:
                obj = json.loads(f.readline() or "{}")
            if not (isinstance(obj, dict) and obj.get("type") == "session"):
                continue
            cand_cwd = str(obj.get("cwd") or "")
            cwd_ok = bool(cwd_norm and real_path(cand_cwd) == cwd_norm)
            if not cwd_ok and home_norm and cwd_norm == home_norm and space_hint:
                cwd_ok = os.path.basename(cand_cwd.rstrip("\\/")).lower() == space_hint
            if not cwd_ok and session_dir and not cwd_norm:
                cwd_ok = True
            if not cwd_ok:
                continue
            ent = (fp, obj, mt, iso_ts(obj.get("timestamp")))
            (active if (created_s <= 0 or mt >= (created_s - 30.0)) else stale).append(ent)
        except COMMON_IO_ERR:
            continue
    fp, _ = pick_tiered_candidate(active, stale, parse_hint_lines(screen_hint), created_s, str(screen_hint or "").strip() == "__BLANK__")
    return fp


def omo_tool_summary(args):
    if isinstance(args, str):
        return args.strip()[:72]
    if not isinstance(args, dict):
        return ""
    for k in ("path", "file_path", "command", "cmd", "query", "task_summary", "name", "description", "url", "code"):
        val = args.get(k)
        if isinstance(val, str) and val.strip():
            s = val.strip().strip('"')
            return os.path.basename(s) if k in ("path", "file_path") else s[:72]
    return ""


def omo_context_window(model_name, usage=None):
    if isinstance(usage, dict) and isinstance(usage.get("contextWindow"), (int, float)) and usage["contextWindow"] > 0:
        return float(usage["contextWindow"])
    low = str(model_name or "").lower()
    if "gemini" in low or "-1m" in low:
        return 1000000.0
    if "gpt-6.3" in low or "astra" in low:
        return 600000.0
    return 400000.0 if "gpt-6" in low else 200000.0


def omo_extract_content(blocks):
    texts, media = [], []
    if isinstance(blocks, str):
        return blocks.strip(), []
    for b in (blocks if isinstance(blocks, list) else []):
        if not isinstance(b, dict):
            continue
        bt = b.get("type")
        if bt == "text" and isinstance(b.get("text"), str) and b["text"].strip():
            texts.append(b["text"].strip())
        elif bt in ("image", "input_image"):
            uri = str(b.get("path") or b.get("uri") or b.get("url") or "").strip()
            if uri and not uri.startswith("data:"):
                media.append({"uri": uri, "mime": str(b.get("mimeType") or "image/png")})
    return "\n".join(texts).strip(), media


def omo_apply_todo_op(todos, args):
    if not isinstance(args, dict):
        return todos
    op, cur = str(args.get("op") or "").lower(), list(todos or [])
    if op == "init" and isinstance(args.get("items"), list):
        return [{"title": str(x).strip()[:160], "status": "pending"} for x in args["items"] if str(x).strip()]
    task_txt = str(args.get("task") or args.get("title") or args.get("content") or "").strip()
    if op == "add" and task_txt:
        cur.append({"title": task_txt[:160], "status": "pending"})
    elif op in ("start", "done") and task_txt:
        st = "in_progress" if op == "start" else "done"
        for it in cur:
            if it["title"] == task_txt[:160] or task_txt.lower() in it["title"].lower():
                it["status"] = st
                break
    return cur


def reduce_omo_session(fp):
    conv_id, conv_title, sess_cwd, model_name, thinking_level, agent_state, ctx_pct = "", "", "", "", "", "", None
    todos, subagents, art_paths, turns, cur_asst = None, [], [], [], None
    pending_ask, pending_ask_ids = None, set()

    for raw in read_head_lines(fp, 16):
        try:
            obj = json.loads(raw.decode("utf-8", "replace"))
        except (ValueError, UnicodeDecodeError):
            continue
        if not isinstance(obj, dict):
            continue
        t = obj.get("type")
        if t == "session":
            conv_id, sess_cwd = str(obj.get("id") or conv_id), str(obj.get("cwd") or sess_cwd)
            conv_title = str(obj.get("title") or obj.get("name") or conv_title).strip()
        elif t == "model_change":
            model_name = str(obj.get("modelId") or model_name)
        elif t == "thinking_level_change":
            thinking_level = str(obj.get("thinkingLevel") or thinking_level)

    def flush():
        nonlocal cur_asst
        if cur_asst and (cur_asst["text"] or cur_asst["work"] or cur_asst["media"]):
            cur_asst["work"] = cur_asst["work"][-32:]
            turns.append(cur_asst)
        cur_asst = None

    for raw in read_tail_lines(fp):
        s = raw.strip()
        if not s.startswith(b"{") or b'"custom_message"' in s or b'"work-custody"' in s or b'"pi-rules.scan"' in s or b'"goal-cache-warmup"' in s:
            continue
        try: obj = json.loads(s.decode("utf-8", "replace"))
        except (ValueError, UnicodeDecodeError): continue
        if not isinstance(obj, dict): continue
        t, ts = obj.get("type"), str(obj.get("timestamp") or "")
        if t == "session":
            conv_id, sess_cwd = str(obj.get("id") or conv_id), str(obj.get("cwd") or sess_cwd)
            conv_title = str(obj.get("title") or obj.get("name") or conv_title).strip()
        elif t in ("session_info", "session_title", "session-title"):
            conv_title = str(obj.get("title") or obj.get("name") or conv_title).strip()
        elif t == "model_change":
            model_name = str(obj.get("modelId") or model_name)
        elif t == "thinking_level_change":
            thinking_level = str(obj.get("thinkingLevel") or thinking_level)
        elif t == "custom":
            ct, data = obj.get("customType"), obj.get("data") if isinstance(obj.get("data"), dict) else {}
            if ct == "senpi.todo-state" and isinstance(data.get("phases"), list):
                parsed = [{"title": str(tk.get("content") or tk.get("title")).strip()[:160],
                           "status": "done" if str(tk.get("status") or "").lower() in ("completed", "done") else ("in_progress" if str(tk.get("status") or "").lower() == "in_progress" else "pending")}
                          for ph in data["phases"] if isinstance(ph, dict) for tk in (ph.get("tasks") or []) if isinstance(tk, dict) and str(tk.get("content") or tk.get("title") or "").strip()]
                if parsed:
                    todos = parsed
            elif ct == "session-lifecycle":
                conv_id = conv_id or str(data.get("sessionId") or data.get("rootSessionId") or "")
                st_l = str(data.get("state") or "").lower()
                w_human = (data.get("waitingOn") or {}).get("human") if isinstance(data.get("waitingOn"), dict) else []
                agent_state = "BLOCKED" if w_human else ("WORKING" if (st_l == "running" or data.get("runActive")) else ("READY" if st_l in ("idle", "settled", "ready") else agent_state))
            elif ct == "ask-user:question":
                pending_ask = parse_questions_list(data.get("questions")) or pending_ask
            elif ct == "ask-user:settlement":
                pending_ask, pending_ask_ids = None, set()
        elif t == "message":
            m = obj.get("message") if isinstance(obj.get("message"), dict) else {}
            role = m.get("role")
            if role == "user":
                flush()
                pending_ask, pending_ask_ids = None, set()
                txt, media = omo_extract_content(m.get("content"))
                if OMO_ANSWER_RE.match(txt):
                    txt = OMO_ANSWER_RE.sub("[답변] ", txt, count=1).strip()
                if txt or media:
                    turns.append({"role": "user", "text": txt, "at": ts, "work": [], "media": media})
            elif role == "toolResult":
                cid = str(m.get("toolCallId") or "")
                if (cid and cid in pending_ask_ids) or m.get("toolName") in ("ask_user_question", "request_user_input"):
                    pending_ask = None
                    pending_ask_ids.discard(cid)
            elif role == "assistant":
                model_name = str(m.get("model") or model_name)
                thinking_level = str(m.get("thinkingLevel") or thinking_level)
                usage = m.get("usage") if isinstance(m.get("usage"), dict) else {}
                tot = usage.get("totalTokens")
                if not isinstance(tot, (int, float)):
                    tot = (usage.get("input") or 0) + (usage.get("cacheRead") or 0)
                if isinstance(tot, (int, float)) and tot > 0:
                    ctx_pct = round(min(100.0, float(tot) * 100.0 / omo_context_window(model_name, usage)), 1)
                txt, media = omo_extract_content(m.get("content"))
                if txt and cur_asst is not None and cur_asst["text"]:
                    flush()
                if cur_asst is None:
                    cur_asst = {"role": "agent", "text": "", "model": model_name, "at": ts, "work": [], "media": []}
                if txt:
                    cur_asst["text"] = f"{cur_asst['text']}\n\n{txt}".strip() if cur_asst["text"] else txt
                    cur_asst["model"], cur_asst["at"] = model_name or cur_asst["model"], ts or cur_asst["at"]
                if media:
                    cur_asst["media"].extend(media)
                for b in (m.get("content") if isinstance(m.get("content"), list) else []):
                    if not isinstance(b, dict) or b.get("type") not in ("toolCall", "tool_use"):
                        continue
                    nm = str(b.get("name") or "tool")
                    args = b.get("arguments") if isinstance(b.get("arguments"), dict) else (b.get("input") if isinstance(b.get("input"), dict) else {})
                    cur_asst["work"].append({"name": nm, "summary": omo_tool_summary(args), "status": "done"})
                    if nm == "todo":
                        todos = omo_apply_todo_op(todos, args)
                    elif nm in ("ask_user_question", "request_user_input"):
                        qs = parse_questions_list(args.get("questions"))
                        if qs:
                            q_md = format_questions_md(qs)
                            cur_asst["text"] = f"{cur_asst['text']}\n\n{q_md}".strip() if cur_asst["text"] else q_md
                            pending_ask = qs
                            if b.get("id"):
                                pending_ask_ids.add(str(b["id"]))
                    elif nm in ("task", "team_create"):
                        subagents.append({"kind": "native-history", "name": str(args.get("name") or args.get("description") or args.get("task_summary") or nm).strip()[:80], "role": str(args.get("category") or args.get("subagent_type") or nm).strip()[:40], "model": str(args.get("model") or "")[:40], "status": "delegated", "detail": str(args.get("task_summary") or "")[:120]})
                    elif nm in ("write", "edit", "write_file", "edit_file"):
                        ap = str(args.get("path") or args.get("file_path") or args.get("Path") or "").strip()
                        if ap and ap.lower().endswith((".md", ".txt", ".json") + OMO_IMG_EXTS):
                            art_paths.append(ap)
    flush()
    pending_prompt = {"kind": "questions", "source": "omo_session", "questions": pending_ask} if pending_ask else None
    return {"conv_id": conv_id, "conv_title": conv_title[:120], "cwd": sess_cwd, "model": model_name, "cycle_mode": thinking_level, "agent_state": agent_state, "ctx_pct": ctx_pct, "turns": turns[-40:], "todos": todos, "subagents": subagents[-8:], "art_paths": art_paths, "pending_prompt": pending_prompt}
