import json
import os
import re

from agy_subagents import bind_subagent_cid, mark_subagent_messaged, parse_system_subagent_message, register_subagent_call

IMG_EXTS = (".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg")
RASTER_MIMES = {"image/png", "image/jpeg", "image/gif", "image/webp"}
STEP_META_RE = re.compile(r"^\s*(?:Created At|Completed At|Duration):")
ART_SETTLED_RE = re.compile(r"Plan mode is off|Plan approved|User approved|Rejected", re.I)


def read_tail_lines(p, max_bytes=1048576):
    try:
        sz = os.path.getsize(p)
        with open(p, "rb") as f:
            if sz > max_bytes:
                f.seek(sz - max_bytes)
                f.readline()
            return f.read().splitlines()
    except OSError:
        return []


def parse_steps(raw):
    if isinstance(raw, str):
        try: raw = json.loads(raw.strip())
        except ValueError: return None
    if not isinstance(raw, list): return None
    return [{"title": str(x.get("title")).strip()[:160], "status": str(x.get("status") or "pending").strip().lower()}
            for x in raw if isinstance(x, dict) and str(x.get("title") or "").strip()] or None


def unwrap_user(text):
    if not isinstance(text, str): return ""
    if text.startswith("<USER_REQUEST>"):
        end = text.rfind("</USER_REQUEST>")
        if end >= 0: return text[len("<USER_REQUEST>"):end].strip("\n").strip()
    m = re.search(r"<USER_REQUEST>\s*([\s\S]*?)\s*</USER_REQUEST>", text)
    if m: return m.group(1).strip()
    return re.sub(r"<(?:ADDITIONAL_METADATA|CONTEXT_SUMMARY)>[\s\S]*?</(?:ADDITIONAL_METADATA|CONTEXT_SUMMARY)>", "", text).strip()


def tool_summary(args):
    if not isinstance(args, dict): return ""
    for k in ("Path", "AbsolutePath", "TargetFile", "CommandLine", "toolSummary", "Query", "Role", "Url"):
        val = args.get(k)
        if isinstance(val, str) and val.strip():
            s = val.strip().strip('"')
            return os.path.basename(s) if k in ("Path", "AbsolutePath", "TargetFile") else s[:72]
    return ""


def extract_media(obj):
    out = []
    for item in (obj.get("media") if isinstance(obj.get("media"), list) else []):
        if isinstance(item, dict):
            mime, uri = str(item.get("mime_type") or "").lower(), str(item.get("uri") or item.get("path") or "").strip()
            if (mime in RASTER_MIMES or uri.lower().endswith(IMG_EXTS)) and uri: out.append({"uri": uri, "mime": mime})
    return out


def parse_artifact_meta(raw):
    if isinstance(raw, str):
        try: raw = json.loads(raw)
        except ValueError: return None
    return raw if isinstance(raw, dict) else None


def parse_questions(raw):
    if isinstance(raw, str):
        try: raw = json.loads(raw)
        except ValueError: return []
    if not isinstance(raw, list): return []
    out = []
    for item in raw:
        if not isinstance(item, dict): continue
        q, opts = str(item.get("question") or "").strip(), [str(o).strip() for o in (item.get("options") or []) if str(o).strip()]
        if q or opts: out.append({"question": q, "options": opts[:8], "multi": bool(item.get("is_multi_select"))})
    return out


def format_ask_questions(qs):
    if not qs:
        return ""
    lines = ["**질문**"]
    if len(qs) == 1:
        q = qs[0]
        if q.get("question"):
            lines.append(q["question"])
        for opt in (q.get("options") or []):
            lines.append(f"- {opt}")
    else:
        for i, q in enumerate(qs, 1):
            lines.append(f"{i}. {q.get('question') or ''}".rstrip())
            for opt in (q.get("options") or []):
                lines.append(f"   - {opt}")
    return "\n".join(lines).strip()


def strip_step_meta(content):
    if not isinstance(content, str) or not content.strip():
        return ""
    lines = content.splitlines()
    idx = 0
    while idx < len(lines) and STEP_META_RE.match(lines[idx]):
        idx += 1
    return "\n".join(lines[idx:]).strip()


def extract_ask_answer(content):
    body = strip_step_meta(content)
    return body if re.match(r"^A\d+:", body) else ""


def is_ask_settlement(content):
    body = strip_step_meta(content)
    return bool(body and re.match(r"^(?:Answers?:|User (?:answered|cancelled|canceled|declined|dismissed)|Question (?:cancelled|canceled)|The user (?:cancelled|canceled|declined))", body, re.I | re.M))


def reduce_transcript(brain_dir, model_fallback):
    logs = os.path.join(brain_dir, ".system_generated", "logs") if brain_dir else ""
    tp, tp_full = os.path.join(logs, "transcript.jsonl"), os.path.join(logs, "transcript_full.jsonl")
    if not (tp and os.path.isfile(tp)):
        return [], None, [], [], None
    records, need_full = [], set()
    for raw in read_tail_lines(tp, 1048576):
        s = raw.strip()
        if not s.startswith(b"{"):
            continue
        try:
            obj = json.loads(s.decode("utf-8", "replace"))
        except (ValueError, UnicodeDecodeError):
            continue
        if not isinstance(obj, dict):
            continue
        si = obj.get("step_index")
        if isinstance(si, int) and records and isinstance(records[-1].get("step_index"), int) and si <= records[-1]["step_index"]:
            while records and isinstance(records[-1].get("step_index"), int) and records[-1]["step_index"] >= si:
                if records[-1].get("step_index") == si and records[-1] == obj:
                    obj = None
                    break
                records.pop()
            if obj is None:
                continue
        records.append(obj)
        if isinstance(si, int):
            tf = obj.get("truncated_fields") or []
            if "content" in tf or "tool_calls" in tf: need_full.add(si)
    full_map, full_tc_map = {}, {}
    if need_full and os.path.isfile(tp_full):
        for raw in read_tail_lines(tp_full, 4194304):
            try: fobj = json.loads(raw.decode("utf-8", "replace"))
            except (ValueError, UnicodeDecodeError): continue
            fsi = fobj.get("step_index") if isinstance(fobj, dict) else None
            if fsi in need_full:
                if isinstance(fobj.get("content"), str): full_map[fsi] = fobj["content"]
                if isinstance(fobj.get("tool_calls"), list): full_tc_map[fsi] = fobj["tool_calls"]
    turns, todos, subagents, art_paths, cur_asst, pending_art = [], None, [], [], None, None
    pending_ask, awaiting_ask_answer, cid_map, reported_cids = None, False, {}, set()

    def flush():
        nonlocal cur_asst
        if cur_asst and (cur_asst["text"] or cur_asst["work"] or cur_asst["media"]):
            if len(cur_asst["work"]) > 32:
                cur_asst["work"] = cur_asst["work"][-32:]
            turns.append(cur_asst)
        cur_asst = None

    for obj in records:
        t, si = obj.get("type"), obj.get("step_index")
        media = extract_media(obj)
        if t == "USER_INPUT" and obj.get("source") == "USER_EXPLICIT":
            flush()
            pending_art = None
            pending_ask, awaiting_ask_answer = None, False
            txt = unwrap_user(obj.get("content") or "")
            if txt or media:
                turns.append({"role": "user", "text": txt, "at": str(obj.get("created_at") or ""), "work": [], "media": media})
        elif t == "SYSTEM_MESSAGE":
            raw_c = full_map.get(si) if (isinstance(si, int) and si in full_map) else obj.get("content")
            sub_turn = parse_system_subagent_message(raw_c, obj.get("created_at") or "", subagents, cid_map, reported_cids)
            if sub_turn:
                flush()
                turns.append(sub_turn)
        elif t == "GENERIC":
            if media and cur_asst is not None:
                cur_asst["media"].extend(media)
            raw_c = full_map.get(si) if (isinstance(si, int) and si in full_map) else obj.get("content")
            bind_subagent_cid(subagents, cid_map, raw_c)
            ans = extract_ask_answer(raw_c)
            if ans and (awaiting_ask_answer or ans.startswith("A1:")):
                flush()
                turns.append({"role": "user", "text": ans, "at": str(obj.get("created_at") or ""), "work": [], "media": []})
                pending_ask, awaiting_ask_answer = None, False
                pending_art = None
            elif awaiting_ask_answer and is_ask_settlement(raw_c):
                pending_ask, awaiting_ask_answer = None, False
            if pending_art and isinstance(raw_c, str) and ART_SETTLED_RE.search(raw_c):
                pending_art = None
        elif t == "PLANNER_RESPONSE":
            pending_ask = None
            content = full_map.get(si) if (isinstance(si, int) and si in full_map) else obj.get("content")
            if isinstance(content, str) and content.strip() and cur_asst is not None and cur_asst["text"]:
                flush()
            if cur_asst is None:
                cur_asst = {"role": "agent", "text": "", "model": str(obj.get("model") or model_fallback), "at": str(obj.get("created_at") or ""), "work": [], "media": [], "artifacts": []}
            tcs = full_tc_map.get(si) if (isinstance(si, int) and si in full_tc_map) else (obj.get("tool_calls") or [])
            for tc in tcs:
                if not isinstance(tc, dict): continue
                nm, args = str(tc.get("name") or ""), (tc.get("args") if isinstance(tc.get("args"), dict) else {})
                if nm: cur_asst["work"].append({"name": nm, "summary": tool_summary(args), "status": "done"})
                if nm == "update_steps": todos = parse_steps(args.get("steps")) or todos
                elif nm == "exit_plan_mode": pending_art = None
                elif nm == "ask_question":
                    qs = parse_questions(args.get("questions"))
                    if qs:
                        q_md = format_ask_questions(qs)
                        if q_md:
                            cur_asst["text"] = f"{cur_asst['text']}\n\n{q_md}".strip() if cur_asst["text"] else q_md
                            cur_asst["at"] = str(obj.get("created_at") or cur_asst["at"])
                        pending_ask, awaiting_ask_answer = qs, True
                elif nm == "invoke_subagent": register_subagent_call(subagents, args, obj.get("created_at") or "")
                elif nm == "send_message": mark_subagent_messaged(cid_map, reported_cids, args)
                elif nm in ("write_file", "edit_file") and args.get("ArtifactMetadata"):
                    ap = str(args.get("Path") or "").strip('"')
                    if ap: art_paths.append(ap)
                    meta = parse_artifact_meta(args.get("ArtifactMetadata"))
                    req_fb = bool(meta and (meta.get("RequestFeedback") is True or meta.get("request_feedback") is True or str(meta.get("RequestFeedback") or "").lower() == "true"))
                    art_entry = {"path": ap, "name": os.path.basename(ap), "summary": str((meta or {}).get("Summary") or "").strip()[:240], "requestFeedback": req_fb}
                    if ap and not any(x.get("path") == ap for x in cur_asst["artifacts"]): cur_asst["artifacts"].append(art_entry)
                    if req_fb and ap: pending_art = {"path": ap, "name": art_entry["name"], "summary": art_entry["summary"]}
                elif nm == "notify_user":
                    paths = args.get("PathsToReview") if isinstance(args.get("PathsToReview"), list) else []
                    blocked_u = args.get("BlockedOnUser") is True or str(args.get("BlockedOnUser") or "").lower() == "true"
                    for raw_p in paths[:4]:
                        ap = str(raw_p or "").strip('"')
                        if not ap: continue
                        art_paths.append(ap)
                        if not any(x.get("path") == ap for x in cur_asst["artifacts"]):
                            cur_asst["artifacts"].append({"path": ap, "name": os.path.basename(ap), "summary": str(args.get("Message") or "").strip()[:240], "requestFeedback": blocked_u})
                    if blocked_u and paths and str(paths[0] or "").strip('"'):
                        ap0 = str(paths[0] or "").strip('"')
                        pending_art = {"path": ap0, "name": os.path.basename(ap0), "summary": str(args.get("Message") or "").strip()[:240]}
            if isinstance(content, str) and content.strip():
                cur_asst["text"] = f"{cur_asst['text']}\n\n{content.strip()}".strip() if cur_asst["text"] else content.strip()
                cur_asst["model"] = str(obj.get("model") or cur_asst["model"])
                cur_asst["at"] = str(obj.get("created_at") or cur_asst["at"])
            if media:
                cur_asst["media"].extend(media)
    flush()
    pending = None
    if pending_ask:
        pending = {"kind": "questions", "source": "agy_transcript", "questions": pending_ask}
    elif pending_art is not None:
        pending = {"kind": "artifact-approval", "source": "agy_transcript", "artifact": pending_art}
    return turns[-32:], todos, subagents[-16:], art_paths, pending
