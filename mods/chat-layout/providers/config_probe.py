import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from config_helpers import (
    AGY_MODELS, CLAUDE_MODELS, CODEX_MODELS, OMO_MODELS, SECRET_RE,
    atomic_write, build_orchestration_graph, dedup, field, parse_toml_top, patch_jsonc_orch,
    patch_jsonc_scalar, read_json, set_toml_top,
)
from omo_graph_helper import build_omo_orchestration_graph


def read_agy(home):
    sp = os.path.join(home, ".gemini", "antigravity-cli", "settings.json")
    op = os.path.join(home, ".omo", "agy-omo.jsonc")
    s, _ = read_json(sp)
    o, _ = read_json(op, jsonc=True)
    orch = s.get("orchestrator") if isinstance(s.get("orchestrator"), dict) else {}
    profiles = o.get("model_profiles") if isinstance(o.get("model_profiles"), dict) else {}
    prof_models = [pv.get(k) for pv in profiles.values() if isinstance(pv, dict) for k in ("planner", "executor", "model")]
    models = dedup([s.get("model"), orch.get("planner"), orch.get("executor"), *prof_models, *AGY_MODELS])
    sub_models = [m for m in models if not m.startswith("Orchestrator")]
    fields = [
        field("Model", "model", "Model", "select", str(s.get("model") or ""), models),
        field("Orchestrator", "planner", "Planner", "select", str(orch.get("planner") or ""), sub_models),
        field("Orchestrator", "executor", "Executor", "select", str(orch.get("executor") or ""), sub_models),
        field("TUI Config", "agentMode", "Agent Mode", "select", str(s.get("agentMode") or "accept-edits"), ["accept-edits", "plan", "ask", "auto"]),
        field("TUI Config", "toolPermission", "Tool Permission", "select", str(s.get("toolPermission") or "ask"), ["always-proceed", "ask"]),
        field("TUI Config", "artifactReviewPolicy", "Artifact Review", "select", str(s.get("artifactReviewPolicy") or "agent-decides"), ["agent-decides", "always-review", "never"]),
        field("TUI Config", "queuedMessages", "Queued Messages", "select", str(s.get("queuedMessages") or "send-immediately"), ["send-immediately", "queue"]),
        field("TUI Config", "allowNonWorkspaceAccess", "Non-Workspace Access", "toggle", bool(s.get("allowNonWorkspaceAccess", False))),
    ]
    if os.path.isfile(op):
        pkeys = dedup(list(profiles.keys()) + ["omo-neon", "omo-orch", "carbon-max", "carbon-direct", "neon-direct", "neon-guide", "neon-heavy", "omo-guide", "claude-pure", "carbon-heavy", "neon-pure"])
        fields.append(field("OmO Routing", "routingStrategy", "Routing Strategy", "select", str(o.get("routing_strategy") or "auto"), ["auto", "omo-hybrid", "agy-native-first", "hc-cross-harness"]))
        fields.append(field("OmO Routing", "modelProfile", "Model Profile", "select", str(o.get("model_profile") or ""), pkeys))
        fields.append(field("OmO Routing", "reasoningFloor", "Reasoning Floor", "select", str(o.get("reasoning_floor") or "neon"), ["neon", "carbon", "none"]))
    omo_p = os.path.join(home, ".omo", "omo.jsonc")
    extras = [p for p in (op, omo_p) if os.path.isfile(p)]
    return {"provider": "agy", "configPath": sp, "extraPaths": extras, "fields": fields, "orchestrationGraph": build_orchestration_graph(home, s, o)}


def set_agy(home, patch):
    sp = os.path.join(home, ".gemini", "antigravity-cli", "settings.json")
    op = os.path.join(home, ".omo", "agy-omo.jsonc")
    s, _ = read_json(sp)
    o, o_raw = read_json(op, jsonc=True)
    changed_s, changed_o = False, False
    orch = dict(s["orchestrator"]) if isinstance(s.get("orchestrator"), dict) else {}
    for k, v in patch.items():
        if SECRET_RE.search(k):
            continue
        if k in ("model", "agentMode", "toolPermission", "artifactReviewPolicy", "queuedMessages"):
            s[k], changed_s = str(v), True
        elif k == "allowNonWorkspaceAccess":
            s[k], changed_s = bool(v), True
        elif k in ("planner", "executor"):
            orch[k], s["orchestrator"], changed_s = str(v), orch, True
        elif k == "routingStrategy" and o_raw:
            o_raw, changed_o = patch_jsonc_scalar(o_raw, "routing_strategy", str(v)), True
        elif k == "reasoningFloor" and o_raw:
            o_raw, changed_o = patch_jsonc_scalar(o_raw, "reasoning_floor", str(v)), True
        elif k == "modelProfile" and o_raw:
            o_raw, changed_o = patch_jsonc_scalar(o_raw, "model_profile", str(v)), True
            pv = (o.get("model_profiles") or {}).get(str(v))
            if isinstance(pv, dict):
                pl, ex = str(pv.get("planner") or ""), str(pv.get("executor") or "")
                if pl:
                    orch["planner"] = pl
                if ex:
                    orch["executor"] = ex
                if pl or ex:
                    s["orchestrator"], changed_s = orch, True
                    o_raw = patch_jsonc_orch(o_raw, pl, ex)
    if changed_s:
        atomic_write(sp, json.dumps(s, indent=2, ensure_ascii=False) + "\n")
    if changed_o:
        atomic_write(op, o_raw)
    return read_agy(home)


def _read_text(path):
    if not os.path.isfile(path):
        return ""
    with open(path, "r", encoding="utf-8", errors="replace") as fh:
        return fh.read()


def read_codex(home):
    cp = os.path.join(home, ".codex", "config.toml")
    raw = _read_text(cp)
    top = parse_toml_top(raw)
    mc, _ = read_json(os.path.join(home, ".codex", "models_cache.json"))
    cached = [m.get("slug") or m.get("id") for m in (mc.get("models") if isinstance(mc.get("models"), list) else []) if isinstance(m, dict)]
    models = dedup([top.get("model"), *cached, *CODEX_MODELS])
    fields = [
        field("Model", "model", "Model", "select", top.get("model", ""), models),
        field("Reasoning", "model_reasoning_effort", "Reasoning Effort", "select", top.get("model_reasoning_effort", "medium"), ["low", "medium", "high", "xhigh"]),
        field("Reasoning", "plan_mode_reasoning_effort", "Plan Effort", "select", top.get("plan_mode_reasoning_effort", "high"), ["medium", "high", "xhigh"]),
        field("Permissions", "approval_policy", "Approval Policy", "select", top.get("approval_policy", "on-request"), ["never", "on-request", "on-failure", "untrusted"]),
        field("Permissions", "sandbox_mode", "Sandbox Mode", "select", top.get("sandbox_mode", "workspace-write"), ["danger-full-access", "workspace-write", "read-only"]),
        field("TUI Config", "service_tier", "Service Tier", "select", top.get("service_tier", "default"), ["default", "fast"]),
        field("TUI Config", "personality", "Personality", "select", top.get("personality", "pragmatic"), ["pragmatic", "friendly", "concise"]),
    ]
    return {"provider": "codex", "configPath": cp, "extraPaths": [], "fields": fields}


def set_codex(home, patch):
    cp = os.path.join(home, ".codex", "config.toml")
    allowed = {"model", "model_reasoning_effort", "plan_mode_reasoning_effort", "approval_policy", "sandbox_mode", "service_tier", "personality"}
    updates = {k: str(v) for k, v in patch.items() if k in allowed and not SECRET_RE.search(k)}
    if updates:
        atomic_write(cp, set_toml_top(_read_text(cp), updates))
    return read_codex(home)


def read_omo(home):
    sp = os.path.join(home, ".omo", "agent", "settings.json")
    op = os.path.join(home, ".omo", "omo.jsonc")
    s, _ = read_json(sp)
    o, _ = read_json(op, jsonc=True)
    cur_model = f"{s['defaultProvider']}/{s['defaultModel']}" if s.get("defaultProvider") and s.get("defaultModel") else str(s.get("defaultModel") or "")
    favs = s.get("favoriteModels") if isinstance(s.get("favoriteModels"), list) else []
    models = dedup([cur_model, *favs, *OMO_MODELS])
    comp = s.get("compaction") if isinstance(s.get("compaction"), dict) else {}
    fields = [
        field("Model", "model", "Model", "select", cur_model, models),
        field("Reasoning", "defaultThinkingLevel", "Thinking Level", "select", str(s.get("defaultThinkingLevel") or "medium"), ["off", "low", "medium", "high", "xhigh"]),
        field("TUI Config", "steeringMode", "Steering Mode", "select", str(s.get("steeringMode") or "all"), ["all", "one-at-a-time"]),
        field("TUI Config", "followUpMode", "Follow-Up Mode", "select", str(s.get("followUpMode") or "all"), ["all", "one-at-a-time"]),
        field("TUI Config", "hideThinkingBlock", "Hide Thinking Block", "toggle", bool(s.get("hideThinkingBlock", False))),
        field("TUI Config", "quietStartup", "Quiet Startup", "toggle", bool(s.get("quietStartup", False))),
        field("TUI Config", "compactionEnabled", "Auto Compaction", "toggle", bool(comp.get("enabled", True))),
    ]
    if os.path.isfile(op):
        profs = o.get("model_profiles") if isinstance(o.get("model_profiles"), dict) else {}
        pkeys = dedup([o.get("model_profile"), *profs.keys(), "daily-normal", "max-quality", "fast"])
        task = o.get("task") if isinstance(o.get("task"), dict) else {}
        mem = o.get("memory") if isinstance(o.get("memory"), dict) else {}
        gm = o.get("git_master") if isinstance(o.get("git_master"), dict) else {}
        fields.append(field("OmO (~/.omo)", "modelProfile", "Model Profile", "select", str(o.get("model_profile") or ""), pkeys))
        fields.append(field("OmO (~/.omo)", "defaultConcurrency", "Default Concurrency", "select", str(task.get("default_concurrency") or 4), dedup([str(task.get("default_concurrency") or ""), "2", "3", "4", "6", "8"])))
        fields.append(field("OmO (~/.omo)", "globalConcurrency", "Global Concurrency", "select", str(task.get("global_concurrency") or 6), dedup([str(task.get("global_concurrency") or ""), "4", "6", "8", "12", "16"])))
        fields.append(field("OmO (~/.omo)", "memoryEnabled", "OmO Memory (memfs)", "toggle", bool(mem.get("enabled", True))))
        fields.append(field("OmO (~/.omo)", "coAuthoredBy", "Git Co-Authored-By", "toggle", bool(gm.get("include_co_authored_by", False))))
    return {"provider": "omo", "configPath": sp, "extraPaths": [op] if os.path.isfile(op) else [], "fields": fields, "orchestrationGraph": build_omo_orchestration_graph(home, s, o)}


def set_omo(home, patch):
    sp = os.path.join(home, ".omo", "agent", "settings.json")
    op = os.path.join(home, ".omo", "omo.jsonc")
    s, _ = read_json(sp)
    _, o_raw = read_json(op, jsonc=True)
    changed_s, changed_o = False, False
    for k, v in patch.items():
        if SECRET_RE.search(k):
            continue
        if k == "model":
            val = str(v).strip()
            if "/" in val:
                s["defaultProvider"], s["defaultModel"] = val.split("/", 1)
            else:
                s["defaultModel"] = val
            favs = list(s["favoriteModels"]) if isinstance(s.get("favoriteModels"), list) else []
            if val and val not in favs:
                s["favoriteModels"] = [val] + favs
            changed_s = True
        elif k in ("defaultThinkingLevel", "steeringMode", "followUpMode"):
            s[k], changed_s = str(v), True
        elif k in ("hideThinkingBlock", "quietStartup"):
            s[k], changed_s = bool(v), True
        elif k == "compactionEnabled":
            comp = dict(s["compaction"]) if isinstance(s.get("compaction"), dict) else {}
            comp["enabled"] = bool(v)
            s["compaction"], changed_s = comp, True
        elif k == "modelProfile" and o_raw:
            o_raw, changed_o = patch_jsonc_scalar(o_raw, "model_profile", str(v)), True
        elif k == "defaultConcurrency" and o_raw:
            try:
                o_raw, changed_o = patch_jsonc_scalar(o_raw, "default_concurrency", int(v)), True
            except ValueError:
                pass
        elif k == "globalConcurrency" and o_raw:
            try:
                o_raw, changed_o = patch_jsonc_scalar(o_raw, "global_concurrency", int(v)), True
            except ValueError:
                pass
        elif k == "coAuthoredBy" and o_raw:
            o_raw, changed_o = patch_jsonc_scalar(o_raw, "include_co_authored_by", bool(v)), True
    if changed_s:
        atomic_write(sp, json.dumps(s, indent=2, ensure_ascii=False) + "\n")
    if changed_o:
        atomic_write(op, o_raw)
    return read_omo(home)


def read_claude(home):
    sp = os.path.join(home, ".claude", "settings.json")
    s, _ = read_json(sp)
    return {"provider": "claude", "configPath": sp, "extraPaths": [], "fields": [
        field("Model", "model", "Model", "select", str(s.get("model") or "sonnet"), dedup([s.get("model"), *CLAUDE_MODELS])),
        field("Reasoning", "effortLevel", "Effort Level", "select", str(s.get("effortLevel") or "medium"), ["low", "medium", "high"]),
    ]}


def set_claude(home, patch):
    sp = os.path.join(home, ".claude", "settings.json")
    s, _ = read_json(sp)
    for k, v in patch.items():
        if k in ("model", "effortLevel") and not SECRET_RE.search(k):
            s[k] = str(v)
    atomic_write(sp, json.dumps(s, indent=2, ensure_ascii=False) + "\n")
    return read_claude(home)


def main():
    mode = (sys.argv[1] if len(sys.argv) > 1 else "read").strip().lower()
    provider = (sys.argv[2] if len(sys.argv) > 2 else "").strip().lower()
    home = os.path.expanduser("~")
    readers = {"agy": read_agy, "codex": read_codex, "omo": read_omo, "claude": read_claude}
    writers = {"agy": set_agy, "codex": set_codex, "omo": set_omo, "claude": set_claude}
    if provider not in readers:
        sys.stdout.write(json.dumps({"provider": provider, "configPath": "", "extraPaths": [], "fields": []}))
        return
    if mode == "set":
        raw_patch = sys.argv[3] if len(sys.argv) > 3 else "{}"
        patch = json.loads(raw_patch) if raw_patch.strip() else {}
        out = writers[provider](home, patch if isinstance(patch, dict) else {})
    else:
        out = readers[provider](home)
    sys.stdout.write(json.dumps(out, ensure_ascii=False))


if __name__ == "__main__":
    main()
