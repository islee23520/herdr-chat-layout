import datetime
import glob
import json
import os

OMO_IO_ERR = (OSError, ValueError, TypeError, KeyError)
OMO_IMG_EXTS = (".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg")


def _omo_iso_ts(raw):
    s = str(raw or "").strip()
    if not s or s.startswith("0001-01-01"): return 0.0
    try: return datetime.datetime.fromisoformat(s[:-1] + "+00:00" if s.endswith("Z") else s).timestamp()
    except (ValueError, TypeError, OverflowError): return 0.0


def omo_read_tail(p, max_bytes=1572864):
    try:
        sz = os.path.getsize(p)
        with open(p, "rb") as f:
            if sz > max_bytes:
                f.seek(sz - max_bytes)
                f.readline()
            return f.read().splitlines()
    except OSError: return []


def omo_real(p):
    try: return os.path.normcase(os.path.realpath(p)) if p else ""
    except OSError: return ""


def find_omo_session(agent_dir, cwd_norm, created_s=0.0, screen_hint="", resume_id=""):
    pattern = os.path.join(agent_dir, "sessions", "*", "*.jsonl")
    try: files = sorted(glob.glob(pattern), key=lambda p: os.path.getmtime(p), reverse=True)[:40]
    except OSError: return ""
    rid = str(resume_id or "").strip().lower()
    if rid:
        for fp in files:
            if rid in os.path.basename(fp).lower(): return fp
    if str(screen_hint or "").strip() == "__BLANK__" or not cwd_norm: return ""
    for fp in files:
        if created_s > 0:
            try:
                if os.path.getmtime(fp) < (created_s - 30.0): continue
            except OSError: continue
        try:
            with open(fp, "r", encoding="utf-8", errors="replace") as f: obj = json.loads(f.readline())
            if isinstance(obj, dict) and obj.get("type") == "session":
                born_ts = _omo_iso_ts(obj.get("timestamp"))
                if created_s > 0 and born_ts > 0 and born_ts < (created_s - 60.0): continue
                if omo_real(obj.get("cwd")) == cwd_norm: return fp
        except OMO_IO_ERR: continue
    return ""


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


def omo_parse_questions(raw):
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
        q = str(item.get("question") or "").strip()
        opts = []
        for o in (item.get("options") or [])[:8]:
            if isinstance(o, dict):
                lbl = str(o.get("label") or "").strip()
                desc = str(o.get("description") or "").strip()
                if lbl:
                    opts.append(f"{lbl} — {desc}" if desc else lbl)
            elif str(o).strip():
                opts.append(str(o).strip())
        if q or opts:
            out.append({"question": q, "options": opts, "multi": bool(item.get("multiSelect") or item.get("is_multi_select"))})
    return out


def omo_format_questions(qs):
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


def omo_context_window(model_name):
    low = str(model_name or "").lower()
    return 1000000 if ("gemini" in low or "-1m" in low) else (400000 if "gpt-6" in low else 200000)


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
    op = str(args.get("op") or "").lower()
    cur = list(todos or [])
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
    conv_id, conv_title, model_name, thinking_level, ctx_pct = "", "", "", "", None
    todos, subagents, art_paths, turns, cur_asst = None, [], [], [], None
    pending_ask, pending_ask_ids = None, set()

    def flush():
        nonlocal cur_asst
        if cur_asst and (cur_asst["text"] or cur_asst["work"] or cur_asst["media"]):
            if len(cur_asst["work"]) > 32:
                cur_asst["work"] = cur_asst["work"][-32:]
            turns.append(cur_asst)
        cur_asst = None

    for raw in omo_read_tail(fp):
        s = raw.strip()
        if not s.startswith(b"{"):
            continue
        try:
            obj = json.loads(s.decode("utf-8", "replace"))
        except (ValueError, UnicodeDecodeError):
            continue
        if not isinstance(obj, dict):
            continue
        t, ts = obj.get("type"), str(obj.get("timestamp") or "")
        if t == "session":
            conv_id = str(obj.get("id") or conv_id)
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
                parsed = []
                for ph in data["phases"]:
                    for tk in (ph.get("tasks") or []) if isinstance(ph, dict) else []:
                        if isinstance(tk, dict) and str(tk.get("content") or tk.get("title") or "").strip():
                            st_raw = str(tk.get("status") or "pending").lower()
                            st = "done" if st_raw in ("completed", "done") else ("in_progress" if st_raw == "in_progress" else "pending")
                            parsed.append({"title": str(tk.get("content") or tk.get("title")).strip()[:160], "status": st})
                if parsed:
                    todos = parsed
            elif ct == "ask-user:question":
                qs = omo_parse_questions(data.get("questions"))
                if qs:
                    pending_ask = qs
            elif ct == "ask-user:settlement":
                pending_ask, pending_ask_ids = None, set()
        elif t == "message":
            m = obj.get("message") if isinstance(obj.get("message"), dict) else {}
            role = m.get("role")
            if role == "user":
                flush()
                pending_ask, pending_ask_ids = None, set()
                txt, media = omo_extract_content(m.get("content"))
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
                    ctx_pct = round(min(100.0, float(tot) * 100.0 / float(omo_context_window(model_name))), 1)
                txt, media = omo_extract_content(m.get("content"))
                if txt and cur_asst is not None and cur_asst["text"]:
                    flush()
                if cur_asst is None:
                    cur_asst = {"role": "agent", "text": "", "model": model_name, "at": ts, "work": [], "media": []}
                if txt:
                    cur_asst["text"] = f"{cur_asst['text']}\n\n{txt}".strip() if cur_asst["text"] else txt
                    cur_asst["model"] = model_name or cur_asst["model"]
                    cur_asst["at"] = ts or cur_asst["at"]
                if media:
                    cur_asst["media"].extend(media)
                blocks = m.get("content") if isinstance(m.get("content"), list) else []
                for b in blocks:
                    if not isinstance(b, dict) or b.get("type") not in ("toolCall", "tool_use"):
                        continue
                    nm, args = str(b.get("name") or "tool"), b.get("arguments") if isinstance(b.get("arguments"), dict) else (b.get("input") if isinstance(b.get("input"), dict) else {})
                    cur_asst["work"].append({"name": nm, "summary": omo_tool_summary(args), "status": "done"})
                    if nm == "todo":
                        todos = omo_apply_todo_op(todos, args)
                    elif nm in ("ask_user_question", "request_user_input"):
                        qs = omo_parse_questions(args.get("questions"))
                        if qs:
                            q_md = omo_format_questions(qs)
                            if q_md:
                                cur_asst["text"] = f"{cur_asst['text']}\n\n{q_md}".strip() if cur_asst["text"] else q_md
                            pending_ask = qs
                            if b.get("id"):
                                pending_ask_ids.add(str(b["id"]))
                    elif nm in ("task", "team_create"):
                        sub_nm = str(args.get("name") or args.get("description") or args.get("task_summary") or nm).strip()[:80]
                        sub_role = str(args.get("category") or args.get("subagent_type") or nm).strip()[:40]
                        subagents.append({"kind": "native-history", "name": sub_nm, "role": sub_role, "model": str(args.get("model") or "")[:40], "status": "delegated", "detail": str(args.get("task_summary") or "")[:120]})
                    elif nm in ("write", "edit", "write_file", "edit_file"):
                        ap = str(args.get("path") or args.get("file_path") or args.get("Path") or "").strip()
                        if ap and ap.lower().endswith((".md", ".txt", ".json") + OMO_IMG_EXTS):
                            art_paths.append(ap)
    flush()
    pending_prompt = {"kind": "questions", "source": "omo_session", "questions": pending_ask} if pending_ask else None
    return {"conv_id": conv_id, "conv_title": conv_title[:120], "model": model_name, "cycle_mode": thinking_level, "ctx_pct": ctx_pct, "turns": turns[-20:], "todos": todos, "subagents": subagents[-8:], "art_paths": art_paths, "pending_prompt": pending_prompt}
