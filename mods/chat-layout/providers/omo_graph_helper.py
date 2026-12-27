import os


def _pos_cap_for(conc, model):
    if not isinstance(conc, dict) or not model:
        return None
    short = model.split("/", 1)[-1]
    for ck, cv in conc.items():
        if ck == model or ck == short or ck.endswith("/" + short) or model.endswith("/" + ck):
            try:
                n = int(cv)
                return n if n > 0 else None
            except (TypeError, ValueError):
                return None
    return None


def _family_meta(model):
    low = str(model or "").lower()
    if any(k in low for k in ("chatgpt", "openai", "gpt-", "codex", "astra", "sol", "luna")):
        return ("openai-codex", "OpenAI / Codex", "codex", "codex")
    if any(k in low for k in ("gemini", "carbon", "neon", "google", "antigravity")):
        return ("google-gemini", "Google / Gemini", "agy", "neon")
    if any(k in low for k in ("claude", "anthropic", "opus", "sonnet", "haiku")):
        return ("anthropic-claude", "Anthropic / Claude", "claude", "carbon")
    if any(k in low for k in ("zai", "glm")):
        return ("zai-glm", "Z.AI / GLM", "zai", "neon")
    return ("other-models", "Other Models", "omo", "agile")


def _extract_chain(entry):
    if isinstance(entry, list):
        raw = entry
    elif isinstance(entry, dict):
        if isinstance(entry.get("models"), list):
            raw = entry["models"]
        elif entry.get("model"):
            raw = [entry]
        else:
            raw = []
    elif isinstance(entry, str) and entry.strip():
        raw = [{"model": entry.strip()}]
    else:
        raw = []
    out = []
    for item in raw:
        if isinstance(item, str) and item.strip():
            out.append((item.strip(), ""))
        elif isinstance(item, dict) and item.get("model"):
            out.append((str(item["model"]).strip(), str(item.get("reasoning") or item.get("thinking") or "").strip()))
    return out


def build_omo_orchestration_graph(home, s, omo_cfg):
    cfg = omo_cfg if isinstance(omo_cfg, dict) else {}
    task = cfg.get("task") if isinstance(cfg.get("task"), dict) else {}
    conc = task.get("model_concurrency") if isinstance(task.get("model_concurrency"), dict) else {}
    profile = str(cfg.get("model_profile") or "default").strip()
    def_conc = task.get("default_concurrency")
    glob_conc = task.get("global_concurrency")
    cur_model = f"{s['defaultProvider']}/{s['defaultModel']}" if s.get("defaultProvider") and s.get("defaultModel") else str(s.get("defaultModel") or "default")
    thinking = str(s.get("defaultThinkingLevel") or "medium").strip()

    grouped = {}
    branch_meta = {}
    sources = []
    for group_key in ("categories", "agents"):
        block = cfg.get(group_key)
        if isinstance(block, dict):
            for role_name, entry in block.items():
                sources.append((str(role_name).strip(), _extract_chain(entry)))

    for role_name, chain in sources:
        if not role_name or not chain:
            continue
        primary_model, reasoning = chain[0]
        fallback_model = chain[1][0] if len(chain) > 1 else ""
        bid, blabel, bprov, btone = _family_meta(primary_model)
        branch_meta[bid] = (blabel, bprov, btone)
        tier_key = f"{primary_model}|{reasoning}"
        tiers_map = grouped.setdefault(bid, {})
        if tier_key not in tiers_map:
            disp = primary_model.split("/", 1)[-1]
            if reasoning:
                disp = f"{disp} ({reasoning})"
            tiers_map[tier_key] = {
                "id": f"omo-{len(grouped)}-{len(tiers_map)}",
                "model": disp,
                "raw_model": primary_model,
                "cap": _pos_cap_for(conc, primary_model),
                "roles": [],
                "fallback": {"model": fallback_model.split("/", 1)[-1], "dashed": True, "reason": "fallback"} if fallback_model else None,
            }
        if role_name not in tiers_map[tier_key]["roles"]:
            tiers_map[tier_key]["roles"].append(role_name)

    branches = []
    for bid, tiers_map in grouped.items():
        blabel, bprov, btone = branch_meta[bid]
        tiers = []
        for tr in tiers_map.values():
            tiers.append({
                "id": tr["id"],
                "model": tr["model"],
                "cap": tr["cap"],
                "roles": tr["roles"],
                **({"fallback": tr["fallback"]} if tr["fallback"] else {}),
            })
        branches.append({
            "id": bid,
            "label": blabel,
            "provider": bprov,
            "tone": btone,
            "disabled": False,
            "tiers": tiers,
        })

    if not branches:
        branches = [{
            "id": "omo-default",
            "label": "OmO Default Model",
            "provider": "omo",
            "tone": "neon",
            "disabled": False,
            "tiers": [{"id": "omo-main-tier", "model": cur_model.split("/", 1)[-1], "cap": _pos_cap_for(conc, cur_model), "roles": ["main"]}],
        }]

    conc_label = f"conc {def_conc}/{glob_conc}" if def_conc and glob_conc else "~/.omo/omo.jsonc"
    return {
        "schema_version": 1,
        "source": "omo.jsonc" if os.path.isfile(os.path.join(home, ".omo", "omo.jsonc")) else "settings.json",
        "policy": {
            "session_mode": profile,
            "routing_strategy": conc_label,
            "reasoning_floor": thinking,
            "disabled_harnesses": [],
            "model_concurrency": conc,
        },
        "root": {
            "id": "omo-root",
            "label": "OmO Orchestrator (~/.omo)",
            "mode": "direct",
            "model": cur_model,
            "planner": "",
            "executor": "",
        },
        "branches": branches,
    }
