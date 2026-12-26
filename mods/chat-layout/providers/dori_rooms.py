def load_agent_room_state(dori_home="~/.dori"):
    base = os.path.expanduser(dori_home)
    cfg_path = os.path.join(base, "agents.json")
    wh_path = os.path.join(base, "agent-webhooks.json")
    state_path = os.path.join(base, "state", "agent-room-state.json")
    bus_path = os.path.join(base, "state", "agent-bus.jsonl")
    out = {"hasConfig": False, "paused": False, "maxHops": 4, "cooldownSec": 15, "agents": [], "rooms": [], "messages": []}

    wh_ready_ids = set()
    if os.path.isfile(wh_path):
        try:
            with open(wh_path, "r", encoding="utf-8", errors="replace") as f:
                wh = json.load(f)
            if isinstance(wh, dict):
                for k, v in wh.items():
                    if isinstance(v, dict) and str(v.get("url") or "").strip():
                        wh_ready_ids.add(str(k).strip().lower())
        except (OSError, ValueError):
            pass

    if os.path.isfile(cfg_path):
        try:
            with open(cfg_path, "r", encoding="utf-8", errors="replace") as f:
                cfg = json.load(f)
            if isinstance(cfg, dict):
                out["hasConfig"] = True
                if isinstance(cfg.get("maxHops"), int) and cfg["maxHops"] > 0:
                    out["maxHops"] = cfg["maxHops"]
                if isinstance(cfg.get("cooldownSec"), int) and cfg["cooldownSec"] >= 0:
                    out["cooldownSec"] = cfg["cooldownSec"]
                if isinstance(cfg.get("paused"), bool):
                    out["paused"] = cfg["paused"]
                raw_agents = cfg.get("agents") if isinstance(cfg.get("agents"), list) else []
                for a in raw_agents:
                    if not isinstance(a, dict):
                        continue
                    aid = str(a.get("id") or a.get("name") or "").strip()
                    if not aid:
                        continue
                    aliases = [str(x).strip() for x in (a.get("aliases") or []) if str(x).strip()] if isinstance(a.get("aliases"), list) else []
                    has_wh = aid.lower() in wh_ready_ids
                    out["agents"].append({
                        "id": aid,
                        "name": str(a.get("name") or a.get("displayName") or aid).strip(),
                        "transport": str(a.get("transport") or "mcp").strip().lower(),
                        "icon": str(a.get("icon") or "").strip(),
                        "enabled": a.get("enabled", True) is not False,
                        "role": str(a.get("role") or "").strip().lower(),
                        "bridgeOnly": bool(a.get("bridgeOnly", False)),
                        "directTargetable": a.get("directTargetable") is not False,
                        "aliases": aliases,
                        "webhookReady": has_wh,
                        "ready": has_wh or bool(str(a.get("slackUserId") or "").strip()),
                        "cooldownSec": a.get("cooldownSec") if isinstance(a.get("cooldownSec"), int) else out["cooldownSec"],
                        "maxHops": a.get("maxHops") if isinstance(a.get("maxHops"), int) else out["maxHops"],
                        "room": str(a.get("room") or "").strip(),
                    })
                raw_rooms = cfg.get("rooms") if isinstance(cfg.get("rooms"), list) else []
                for r in raw_rooms:
                    if not isinstance(r, dict):
                        continue
                    rid = str(r.get("id") or r.get("name") or "").strip()
                    if not rid:
                        continue
                    out["rooms"].append({
                        "id": rid,
                        "name": str(r.get("name") or rid).strip(),
                        "transport": str(r.get("transport") or "bus").strip().lower(),
                        "channel": str(r.get("channel") or "").strip(),
                    })
        except (OSError, ValueError):
            pass

    if os.path.isfile(state_path):
        try:
            with open(state_path, "r", encoding="utf-8", errors="replace") as f:
                st = json.load(f)
            if isinstance(st, dict):
                if isinstance(st.get("paused"), bool):
                    out["paused"] = st["paused"]
                if isinstance(st.get("maxHops"), int) and st["maxHops"] > 0:
                    out["maxHops"] = st["maxHops"]
                if isinstance(st.get("cooldownSec"), int) and st["cooldownSec"] >= 0:
                    out["cooldownSec"] = st["cooldownSec"]
        except (OSError, ValueError):
            pass

    if os.path.isfile(bus_path):
        try:
            with open(bus_path, "r", encoding="utf-8", errors="replace") as f:
                lines = [ln.rstrip("\r\n") for ln in f.readlines()[-120:]]
            for ln in lines:
                s = ln.strip()
                if not s.startswith("{"):
                    continue
                try:
                    rec = json.loads(s)
                except ValueError:
                    continue
                if isinstance(rec, dict) and str(rec.get("text") or "").strip():
                    out["messages"].append({
                        "id": str(rec.get("id") or ""),
                        "at": str(rec.get("at") or ""),
                        "roomId": str(rec.get("roomId") or rec.get("room") or "default"),
                        "threadId": str(rec.get("threadId") or rec.get("thread") or ""),
                        "fromAgent": str(rec.get("fromAgent") or rec.get("sender") or "agent"),
                        "originAgent": str(rec.get("originAgent") or "").strip(),
                        "originName": str(rec.get("originName") or "").strip(),
                        "viaBridge": str(rec.get("viaBridge") or "").strip(),
                        "mentions": rec.get("mentions") if isinstance(rec.get("mentions"), list) else [],
                        "transport": str(rec.get("transport") or "bus"),
                        "hop": rec.get("hop", 0),
                        "maxHops": rec.get("maxHops", out["maxHops"]),
                        "text": str(rec.get("text") or "").strip()[:800],
                    })
        except OSError:
            pass
    return out
