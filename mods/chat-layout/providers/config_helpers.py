import json
import os
import re
import tempfile

SECRET_RE = re.compile(r"(?:token|secret|password|apikey|api_key|oauth|auth)", re.I)
AGY_MODELS = [
    "Orchestrator (Carbon)", "Orchestrator (Neon)",
    "Gemini Carbon (High)", "Gemini Carbon (Medium)", "Gemini Carbon (Low)",
    "Gemini Neon (XHigh)", "Gemini Neon (High)", "Gemini Neon (Medium)",
    "Gemini Helium (High)", "Gemini Hydrogen (High)",
]
CODEX_MODELS = ["gpt-6.3-astra", "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.1-sol", "gpt-6-luna-fast"]
OMO_MODELS = [
    "chatgpt-subscription/gpt-6.2-sol", "chatgpt-subscription/gpt-6.3-astra",
    "chatgpt-subscription/gpt-6-luna-fast", "zai/glm-5.4", "zai/glm-5.3-flash",
]
CLAUDE_MODELS = ["opus", "sonnet", "haiku"]


def dedup(seq):
    out, seen = [], set()
    for x in seq:
        s = str(x or "").strip()
        if s and s not in seen:
            seen.add(s)
            out.append(s)
    return out


def atomic_write(path, content):
    parent = os.path.dirname(path) or "."
    os.makedirs(parent, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".hcl-cfg-", dir=parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(content)
        os.replace(tmp, path)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def strip_jsonc(raw):
    out, i, n, in_str, esc = [], 0, len(raw), False, False
    while i < n:
        ch, nxt = raw[i], raw[i + 1] if i + 1 < n else ""
        if in_str:
            out.append(ch)
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            i += 1
        elif ch == '"':
            in_str = True
            out.append(ch)
            i += 1
        elif ch == "/" and nxt == "/":
            i += 2
            while i < n and raw[i] != "\n":
                i += 1
        elif ch == "/" and nxt == "*":
            i += 2
            while i + 1 < n and not (raw[i] == "*" and raw[i + 1] == "/"):
                i += 1
            i += 2
        else:
            out.append(ch)
            i += 1
    return re.sub(r",(\s*[}\]])", r"\1", "".join(out))


def read_json(path, jsonc=False):
    if not os.path.isfile(path):
        return {}, ""
    with open(path, "r", encoding="utf-8", errors="replace") as fh:
        raw = fh.read()
    try:
        data = json.loads(strip_jsonc(raw) if jsonc else raw)
        return (data if isinstance(data, dict) else {}), raw
    except ValueError:
        return {}, raw


def patch_jsonc_scalar(raw, key, value):
    val_json = json.dumps(value, ensure_ascii=False)
    pat = re.compile(rf'^(\s*"{re.escape(key)}"\s*:\s*)(?:"(?:\\.|[^"\\])*"|true|false|null|-?\d+(?:\.\d+)?)(\s*,?\s*(?://.*)?)$', re.M)
    if pat.search(raw):
        return pat.sub(lambda m: f"{m.group(1)}{val_json}{m.group(2)}", raw, count=1)
    idx = raw.rfind("}")
    if idx < 0:
        return raw
    before = raw[:idx].rstrip()
    sep = "," if before and not before.endswith(("{", ",")) else ""
    return f'{before}{sep}\n  "{key}": {val_json}\n{raw[idx:]}'


def patch_jsonc_orch(raw, planner, executor):
    m = re.search(r'("orchestrator"\s*:\s*\{)([^}]*)(\})', raw, re.S)
    if not m:
        return raw
    body = m.group(2)
    if planner:
        body = re.sub(r'("planner"\s*:\s*)"(?:\\.|[^"\\])*"', lambda x: f'{x.group(1)}{json.dumps(planner, ensure_ascii=False)}', body, count=1)
    if executor:
        body = re.sub(r'("executor"\s*:\s*)"(?:\\.|[^"\\])*"', lambda x: f'{x.group(1)}{json.dumps(executor, ensure_ascii=False)}', body, count=1)
    return raw[:m.start(2)] + body + raw[m.end(2):]


def field(section, key, label, ftype, value, options=None):
    row = {"section": section, "key": key, "label": label, "type": ftype, "value": value}
    if options is not None:
        row["options"] = list(options)
    return row


TOML_DQ_RE = re.compile(r'^"((?:\\.|[^"\\])*)"(?:\s*#.*)?$')
TOML_SQ_RE = re.compile(r"^'([^']*)'(?:\s*#.*)?$")


def parse_toml_top(raw):
    out = {}
    for line in raw.splitlines():
        st = line.strip()
        if st.startswith("["):
            break
        if not st or st.startswith("#") or "=" not in st:
            continue
        k, v = st.split("=", 1)
        k, v = k.strip(), v.strip()
        if SECRET_RE.search(k):
            continue
        m = TOML_DQ_RE.match(v) or TOML_SQ_RE.match(v)
        if m:
            out[k] = m.group(1)
    return out


def set_toml_top(raw, updates):
    lines = raw.splitlines(keepends=True)
    end_idx = len(lines)
    for i, ln in enumerate(lines):
        if ln.lstrip().startswith("["):
            end_idx = i
            break
    head, tail, done = [], lines[end_idx:], set()
    for ln in lines[:end_idx]:
        st = ln.strip()
        key = st.split("=", 1)[0].strip() if (st and not st.startswith("#") and "=" in st) else None
        if key in updates:
            nl = "\n" if ln.endswith("\n") or not lines else ""
            head.append(f'{key} = {json.dumps(str(updates[key]), ensure_ascii=False)}{nl}')
            done.add(key)
        else:
            head.append(ln)
    missing = [f'{k} = {json.dumps(str(v), ensure_ascii=False)}\n' for k, v in updates.items() if k not in done]
    if missing:
        if head and not head[-1].endswith("\n"):
            head[-1] += "\n"
        head.extend(missing)
        if tail and head and head[-1].strip():
            head.append("\n")
    return "".join(head + tail)


def _pos_cap(conc, *keys):
    if not isinstance(conc, dict):
        return None
    for k in keys:
        for ck, cv in conc.items():
            if ck == k or ck.endswith("/" + k):
                try:
                    n = int(cv)
                    return n if n > 0 else None
                except (TypeError, ValueError):
                    return None
    return None


def build_orchestration_graph(home, s, o):
    cache_p = os.path.join(home, ".omo", "cache", "orchestration-graph.json")
    sp = os.path.join(home, ".gemini", "antigravity-cli", "settings.json")
    op = os.path.join(home, ".omo", "agy-omo.jsonc")
    if os.path.isfile(cache_p):
        try:
            cm = os.path.getmtime(cache_p)
            src_m = max(os.path.getmtime(p) for p in (sp, op) if os.path.isfile(p)) if any(os.path.isfile(p) for p in (sp, op)) else 0
            if cm >= src_m:
                cached, _ = read_json(cache_p)
                if isinstance(cached.get("branches"), list) and cached["branches"]:
                    cached.setdefault("source", "cache")
                    return cached
        except OSError:
            pass
    orch = s.get("orchestrator") if isinstance(s.get("orchestrator"), dict) else {}
    ch = o.get("cross_harness") if isinstance(o.get("cross_harness"), dict) else {}
    task = o.get("task") if isinstance(o.get("task"), dict) else {}
    conc = task.get("model_concurrency") if isinstance(task.get("model_concurrency"), dict) else {}
    disabled = [str(x).strip().lower() for x in (ch.get("disabled_harnesses") or []) if str(x or "").strip()]
    mode = str(o.get("session_mode") or ("orchestrator" if str(s.get("model") or "").startswith("Orchestrator") else "direct")).strip().lower()
    direct_m = str(o.get("direct_model") or s.get("model") or "Gemini Neon (High)")
    planner_m = str((o.get("orchestrator") or {}).get("planner") or orch.get("planner") or "Gemini Neon (High)")
    exec_m = str((o.get("orchestrator") or {}).get("executor") or orch.get("executor") or "Gemini Neon (Medium)")
    strat = str(o.get("routing_strategy") or "omo-hybrid")
    floor = str(o.get("reasoning_floor") or "neon")
    return {
        "schema_version": 1,
        "source": "direct-parse",
        "policy": {"session_mode": mode, "routing_strategy": strat, "reasoning_floor": floor, "disabled_harnesses": disabled, "model_concurrency": conc},
        "root": {"id": "root", "label": "Main Orchestrator", "mode": mode, "model": direct_m, "planner": planner_m, "executor": exec_m},
        "branches": [
            {"id": "carbon-frontier", "label": "Carbon-Only Frontier", "provider": "agy", "tone": "carbon", "disabled": False, "tiers": [
                {"id": "carbon-high", "model": "Gemini Carbon (High)", "cap": _pos_cap(conc, "Gemini Carbon (High)", "gemini-4-carbon-high"), "roles": ["architect", "visual-engineering", "plan-consultant", "artistry"]},
            ]},
            {"id": "codex-cross", "label": "Codex Cross-Model", "provider": "codex", "tone": "codex", "disabled": "codex" in disabled, "tiers": [
                {"id": "codex-astra", "model": "gpt-6.3-astra", "cap": _pos_cap(conc, "gpt-6.3-astra", "astra"), "roles": ["ultrabrain", "deep", "deep-high", "plan-reviewer", "gate-reviewer", "omo-native-code-reviewer", "omo-native-gate-reviewer"], "fallback": {"model": "Gemini Carbon (High)", "dashed": True, "reason": "codex-absent"}},
                {"id": "codex-sol", "model": "gpt-6.2-sol", "cap": _pos_cap(conc, "gpt-6.2-sol", "sol"), "roles": ["deep-low", "deep-worker"], "fallback": {"model": "Gemini Neon (High)", "dashed": True, "reason": "codex-absent"}},
            ]},
            {"id": "neon-workers", "label": "Neon Balanced Workers", "provider": "agy", "tone": "neon", "disabled": False, "tiers": [
                {"id": "neon-xhigh", "model": "Gemini Neon (XHigh)", "cap": _pos_cap(conc, "Gemini Neon (XHigh)", "gemini-4-neon-xhigh"), "roles": ["unspecified-high", "dream"]},
                {"id": "neon-high", "model": "Gemini Neon (High)", "cap": _pos_cap(conc, "Gemini Neon (High)", "gemini-4-neon-high"), "roles": ["writing", "multimodal-looker", "unspecified-low", "omo-native-qa-executor", "reflection"]},
                {"id": "neon-medium", "model": "Gemini Neon (Medium)", "cap": _pos_cap(conc, "Gemini Neon (Medium)", "gemini-4-neon-medium"), "roles": ["quick", "quick-worker"]},
            ]},
            {"id": "agile-discovery", "label": "Agile Read-Only Discovery", "provider": "agy", "tone": "agile", "disabled": False, "tiers": [
                {"id": "hydrogen-helium", "model": "Hydrogen / Helium", "cap": None, "roles": ["explore", "librarian", "facts", "kibitzer"]},
            ]},
        ],
    }
