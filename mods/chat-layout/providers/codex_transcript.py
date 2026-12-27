import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from probe_common import (
    fmt_dur,
    format_questions_md,
    parse_questions_list,
    read_head_lines,
    read_tail_lines,
)

CDX_IMG_EXTS = (".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg")
CDX_SYNTH_RE = re.compile(
    r"^\s*(?:#\s*AGENTS\.md instructions|<INSTRUCTIONS>|<environment_context>|<permissions instructions>|<collaboration_mode>|<skills_instructions>|<user_instructions>|<app-context>|<turn_aborted>)",
    re.I,
)


def is_synthetic_codex_user(text):
    return bool(CDX_SYNTH_RE.match(str(text or "")))


def codex_parse_blocks(blocks):
    texts, media = [], []
    if isinstance(blocks, str):
        return blocks.strip(), []
    for b in (blocks if isinstance(blocks, list) else []):
        if not isinstance(b, dict):
            continue
        bt = b.get("type")
        if bt in ("input_text", "output_text", "text") and isinstance(b.get("text"), str):
            texts.append(b["text"])
        elif bt in ("input_image", "image"):
            url = str(b.get("image_url") or b.get("url") or b.get("path") or "").strip()
            if url and not url.startswith("data:"):
                media.append({"uri": url, "mime": "image/png"})
    return "\n".join(texts).strip(), media


def codex_parse_args(raw_args):
    if isinstance(raw_args, dict):
        return raw_args
    if isinstance(raw_args, str):
        try:
            val = json.loads(raw_args)
            return val if isinstance(val, dict) else {}
        except ValueError:
            return {}
    return {}


def codex_summarize_call(raw_args):
    if isinstance(raw_args, str):
        try:
            raw_args = json.loads(raw_args)
        except ValueError:
            return raw_args.strip()[:72]
    if not isinstance(raw_args, dict):
        return ""
    for k in ("cmd", "command", "path", "file_path", "query", "pattern", "message", "description"):
        v = raw_args.get(k)
        if isinstance(v, str) and v.strip():
            return os.path.basename(v.strip()) if k in ("path", "file_path") else v.strip()[:72]
    return ""


def codex_parse_plan(raw_args):
    items = codex_parse_args(raw_args).get("plan")
    if not isinstance(items, list):
        return None
    out = []
    for x in items:
        if not isinstance(x, dict):
            continue
        title = str(x.get("step") or x.get("title") or "").strip()[:160]
        if not title:
            continue
        st_raw = str(x.get("status") or "pending").strip().lower()
        st = "done" if st_raw in ("completed", "done") else ("in_progress" if st_raw == "in_progress" else "pending")
        out.append({"title": title, "status": st})
    return out or None


def _fmt_approval(val):
    if isinstance(val, dict):
        return str(next(iter(val.keys()), "")).strip()
    return str(val or "").strip()


def reduce_codex_rollout(fp, now, meta=None):
    meta = meta if isinstance(meta, dict) else {}
    turns, cur_asst, model_name, effort, collab_mode, approval_policy, agent_state = [], None, "", "", "", "", ""
    ctx_win = meta.get("context_window") if isinstance(meta.get("context_window"), (int, float)) else None
    ctx_pct, quotas, todos, subagents, art_paths = None, [], None, [], []
    pending_ask, pending_ask_ids = None, set()

    for raw in read_head_lines(fp, 16):
        try:
            obj = json.loads(raw.decode("utf-8", "replace"))
        except (ValueError, UnicodeDecodeError):
            continue
        if not isinstance(obj, dict):
            continue
        t, p = obj.get("type"), obj.get("payload") if isinstance(obj.get("payload"), dict) else {}
        if t == "turn_context":
            model_name = str(p.get("model") or model_name)
            effort = str(p.get("effort") or p.get("reasoning_effort") or effort)
            approval_policy = _fmt_approval(p.get("approval_policy")) or approval_policy
        elif t == "event_msg" and p.get("type") == "thread_settings_applied":
            th = p.get("thread_settings") if isinstance(p.get("thread_settings"), dict) else {}
            model_name, effort = str(th.get("model") or model_name), str(th.get("reasoning_effort") or effort)
            approval_policy = _fmt_approval(th.get("approval_policy")) or approval_policy

    def flush():
        nonlocal cur_asst
        if cur_asst and (cur_asst["text"] or cur_asst["work"] or cur_asst["media"]):
            cur_asst["work"] = cur_asst["work"][-32:]
            turns.append(cur_asst)
        cur_asst = None

    for raw in read_tail_lines(fp):
        s = raw.strip()
        if not s.startswith(b"{"):
            continue
        if b'"type":"reasoning"' in s or b'"type": "reasoning"' in s or b'"world_state"' in s or b'"item_completed"' in s:
            continue
        try:
            obj = json.loads(s.decode("utf-8", "replace"))
        except (ValueError, UnicodeDecodeError):
            continue
        if not isinstance(obj, dict):
            continue
        t, p = obj.get("type"), obj.get("payload") if isinstance(obj.get("payload"), dict) else {}
        ts = str(obj.get("timestamp") or "")
        if t == "turn_context":
            model_name = str(p.get("model") or model_name)
            effort = str(p.get("effort") or p.get("reasoning_effort") or effort)
            approval_policy = _fmt_approval(p.get("approval_policy")) or approval_policy
            cm = p.get("collaboration_mode")
            if isinstance(cm, dict) and cm.get("mode"):
                collab_mode = str(cm["mode"])
        elif t == "event_msg":
            et = p.get("type")
            if et == "task_started":
                agent_state = "WORKING"
            elif et in ("task_complete", "turn_aborted"):
                agent_state = "READY"
            elif et == "thread_settings_applied":
                th = p.get("thread_settings") if isinstance(p.get("thread_settings"), dict) else {}
                model_name, effort = str(th.get("model") or model_name), str(th.get("reasoning_effort") or effort)
                approval_policy = _fmt_approval(th.get("approval_policy")) or approval_policy
                cm = th.get("collaboration_mode")
                if isinstance(cm, dict) and cm.get("mode"):
                    collab_mode = str(cm["mode"])
            elif et == "token_count":
                info = p.get("info") if isinstance(p.get("info"), dict) else {}
                usage = info.get("last_token_usage") if isinstance(info.get("last_token_usage"), dict) else {}
                if isinstance(info.get("model_context_window"), (int, float)) and info["model_context_window"] > 0:
                    ctx_win = info["model_context_window"]
                tot = usage.get("total_tokens")
                if ctx_win and isinstance(tot, (int, float)):
                    ctx_pct = round(min(100.0, float(tot) * 100.0 / float(ctx_win)), 1)
                rl = p.get("rate_limits") if isinstance(p.get("rate_limits"), dict) else {}
                parsed_q = []
                for wk in ("primary", "secondary"):
                    w = rl.get(wk)
                    if isinstance(w, dict) and isinstance(w.get("used_percent"), (int, float)):
                        wm = float(w.get("window_minutes") or 0)
                        lbl = "codex 5h" if wm <= 360 else ("codex 7d" if wm >= 7200 else f"codex {int(wm // 60)}h")
                        ra = w.get("resets_at")
                        rst = fmt_dur(float(ra) - now) if isinstance(ra, (int, float)) and float(ra) > now else ""
                        parsed_q.append({"label": lbl, "pct": max(0, min(100, int(round(100.0 - float(w["used_percent"]))))), "reset": rst})
                if parsed_q:
                    quotas = parsed_q
        elif t == "response_item":
            rt = p.get("type")
            if rt == "message":
                role = p.get("role")
                if role in ("developer", "system"):
                    continue
                txt, media = codex_parse_blocks(p.get("content"))
                if role == "user":
                    if not media and is_synthetic_codex_user(txt):
                        continue
                    if txt or media:
                        flush()
                        pending_ask, pending_ask_ids = None, set()
                        turns.append({"role": "user", "text": txt, "at": ts, "work": [], "media": media})
                elif role == "assistant" and (txt or media):
                    if txt and cur_asst is not None and cur_asst["text"]:
                        flush()
                    if cur_asst is None:
                        cur_asst = {"role": "agent", "text": "", "model": model_name, "at": ts, "work": [], "media": []}
                    if txt:
                        cur_asst["text"] = f"{cur_asst['text']}\n\n{txt}".strip() if cur_asst["text"] else txt
                    cur_asst["at"] = ts or cur_asst["at"]
                    cur_asst["media"].extend(media)
            elif rt in ("function_call", "custom_tool_call"):
                if cur_asst is None:
                    cur_asst = {"role": "agent", "text": "", "model": model_name, "at": ts, "work": [], "media": []}
                nm, raw_args = str(p.get("name") or "tool"), p.get("arguments") or p.get("input")
                cur_asst["work"].append({"name": nm, "summary": codex_summarize_call(raw_args), "status": "done"})
                if nm == "update_plan":
                    todos = codex_parse_plan(raw_args) or todos
                elif nm == "request_user_input":
                    qs = parse_questions_list(codex_parse_args(raw_args).get("questions"))
                    if qs:
                        q_md = format_questions_md(qs)
                        cur_asst["text"] = f"{cur_asst['text']}\n\n{q_md}".strip() if cur_asst["text"] else q_md
                        pending_ask = qs
                        if p.get("call_id"):
                            pending_ask_ids.add(str(p["call_id"]))
                elif nm in ("spawn_agent", "send_input"):
                    args_d = codex_parse_args(raw_args)
                    subagents.append({"kind": "native-history", "name": str(args_d.get("agent_id") or args_d.get("name") or nm)[:60], "role": nm, "model": str(args_d.get("model") or "")[:40], "status": "delegated", "detail": str(args_d.get("message") or args_d.get("prompt") or "")[:120]})
                else:
                    args_d = codex_parse_args(raw_args)
                    ap = str(args_d.get("path") or args_d.get("file_path") or "").strip()
                    if ap and ap.lower().endswith((".md", ".txt", ".json") + CDX_IMG_EXTS):
                        art_paths.append(ap)
            elif rt in ("function_call_output", "custom_tool_call_output"):
                cid = str(p.get("call_id") or "")
                if cid and cid in pending_ask_ids:
                    pending_ask = None
                    pending_ask_ids.discard(cid)
    flush()
    cm_lbl = collab_mode if collab_mode and collab_mode.lower() != "default" else ""
    cycle_mode = f"{cm_lbl} · {effort}" if (cm_lbl and effort) else (cm_lbl or effort)
    pending_prompt = {"kind": "questions", "source": "codex_rollout", "questions": pending_ask} if pending_ask else None
    return {"turns": turns[-40:], "model": model_name, "cycle_mode": cycle_mode, "approval_policy": approval_policy, "agent_state": agent_state, "ctx_pct": ctx_pct, "quotas": quotas, "todos": todos or [], "subagents": subagents[-8:], "art_paths": art_paths, "pending_prompt": pending_prompt}
