#!/usr/bin/env python3
"""Deploy herdr-chat-layout across local and connected herdr-core (hc) machines."""

from __future__ import annotations

import argparse
import base64
import datetime
import io
import json
import os
import shutil
import subprocess
import sys
import tarfile
from pathlib import Path

CHUNK_B64 = 12000
IGNORE_NAMES = {"__pycache__", ".DS_Store", "gpui-kit.d.ts", "jsconfig.json"}
IGNORE_EXTS = (".pyc", ".pyo")

REMOTE_APPLY_PY = r"""
import datetime, json, os, shutil, subprocess, sys, tarfile, tempfile
tar_path, do_reload, force_install = sys.argv[1], sys.argv[2] == "1", sys.argv[3] == "1"
app_home = os.path.expanduser(os.environ.get("HERDR_APP_HOME") or "~/.config/herdr-app")
mod_dir = os.path.join(app_home, "mods", "chat-layout")
if not force_install and not os.path.isdir(app_home) and not os.path.isdir(mod_dir):
    try: os.remove(tar_path)
    except OSError: pass
    print(json.dumps({"ok": True, "skipped": True, "reason": "herdr-app not installed"}))
    sys.exit(0)
for sub in ("layouts", "mods", "themes", ".backups"):
    os.makedirs(os.path.join(app_home, sub), exist_ok=True)
stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
bdir = os.path.join(app_home, ".backups", f"herdr-chat-layout-{stamp}")
os.makedirs(bdir, exist_ok=True)
for rel, is_dir in (("layouts/chat.json", False), ("mods/chat-layout", True), ("keys.json", False)):
    src, dst = os.path.join(app_home, rel), os.path.join(bdir, rel)
    if os.path.exists(src):
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copytree(src, dst) if is_dir else shutil.copy2(src, dst)
tmp = tempfile.mkdtemp(prefix="hcl-stage-")
try:
    with tarfile.open(tar_path, "r:gz") as tf:
        tf.extractall(tmp)
    if os.path.exists(mod_dir):
        shutil.rmtree(mod_dir)
    shutil.copytree(os.path.join(tmp, "mods", "chat-layout"), mod_dir)
    shutil.copy2(os.path.join(tmp, "layouts", "chat.json"), os.path.join(app_home, "layouts", "chat.json"))
    kp, pp = os.path.join(app_home, "keys.json"), os.path.join(tmp, "keys.chat.json")
    if os.path.isfile(pp):
        patch = json.load(open(pp, encoding="utf-8"))
        cur = json.load(open(kp, encoding="utf-8")) if os.path.isfile(kp) else {}
        if isinstance(cur, dict) and cur.get("layout:chat") != patch.get("layout:chat"):
            cur["layout:chat"] = patch["layout:chat"]
            with open(kp, "w", encoding="utf-8") as fh:
                json.dump(cur, fh, indent=2); fh.write("\n")
    themes_dir = os.path.join(tmp, "themes")
    if os.path.isdir(themes_dir):
        for name in sorted(os.listdir(themes_dir)):
            if not name.endswith(".json"):
                continue
            tp_src, tp_dst = os.path.join(themes_dir, name), os.path.join(app_home, "themes", name)
            if name == "tokyo-night.json" and os.path.exists(tp_dst):
                continue
            if os.path.isfile(tp_src):
                shutil.copy2(tp_src, tp_dst)
    hb = shutil.which("herdr-app")
    if not hb:
        for cand in (os.path.expanduser("~/.local/bin/herdr-app"), "/Applications/Herdr.app/Contents/MacOS/Herdr", os.path.join(os.environ.get("LOCALAPPDATA", ""), "Programs", "herdr-app", "herdr-app.exe")):
            if cand and os.path.isfile(cand): hb = cand; break
    chk, rel_ok = "no-binary", False
    if hb:
        env = dict(os.environ, HERDR_APP_HOME=app_home)
        pr = subprocess.run([hb, "check", mod_dir], env=env, capture_output=True, text=True, timeout=20)
        if pr.returncode != 0:
            if os.path.isdir(os.path.join(bdir, "mods", "chat-layout")):
                shutil.rmtree(mod_dir, ignore_errors=True)
                shutil.copytree(os.path.join(bdir, "mods", "chat-layout"), mod_dir)
            print(json.dumps({"ok": False, "check": "failed", "error": (pr.stdout + pr.stderr).strip()[:300]}))
            sys.exit(2)
        chk = "passed"
        for gen in ("gpui-kit.d.ts", "ui/gpui-kit.d.ts", "jsconfig.json"):
            gp = os.path.join(mod_dir, gen)
            if os.path.exists(gp): os.remove(gp)
        if do_reload:
            rl = subprocess.run([hb, "do", "layout.switch", "--name", "chat"], env=env, capture_output=True, text=True, timeout=8)
            rel_ok = rl.returncode == 0
    ver = json.load(open(os.path.join(mod_dir, "mod.json"), encoding="utf-8")).get("version", "")
    print(json.dumps({"ok": True, "version": ver, "check": chk, "reloaded": rel_ok, "app_home": app_home}))
finally:
    shutil.rmtree(tmp, ignore_errors=True)
    try: os.remove(tar_path)
    except OSError: pass
""".strip()


def pack_release_bundle(repo_dir: Path) -> bytes:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tf:
        for rel in ("layouts/chat.json", "keys.chat.json", "VERSION"):
            fp = repo_dir / rel
            if fp.is_file():
                tf.add(fp, arcname=rel)
        themes_root = repo_dir / "themes"
        if themes_root.is_dir():
            for tp in sorted(themes_root.glob("*.json")):
                if tp.is_file():
                    tf.add(tp, arcname=f"themes/{tp.name}")
        mod_root = repo_dir / "mods" / "chat-layout"
        for p in sorted(mod_root.rglob("*")):
            if not p.is_file():
                continue
            rel_parts = p.relative_to(mod_root).parts
            if any(part in IGNORE_NAMES for part in rel_parts) or p.name.endswith(IGNORE_EXTS):
                continue
            tf.add(p, arcname=str(Path("mods/chat-layout") / p.relative_to(mod_root)))
    return buf.getvalue()


def discover_hc_machines(hc_bin: str) -> list[str]:
    for args in ([hc_bin, "machine", "ls", "--json"], [hc_bin, "ls", "--json"]):
        proc = subprocess.run(args, capture_output=True, text=True, timeout=10, check=False)
        if proc.returncode != 0 or not proc.stdout.strip():
            continue
        try:
            data = json.loads(proc.stdout)
        except ValueError:
            continue
        items = data if isinstance(data, list) else (data.get("machines") if isinstance(data, dict) else [])
        out = [str(m.get("name") or "").strip() for m in (items or []) if isinstance(m, dict) and str(m.get("state") or "connected").lower() == "connected" and m.get("name")]
        if out:
            return out
    return []


def detect_remote_python(hc_bin: str, host: str) -> list[str] | None:
    is_win = any(tok in host.lower() for tok in ("win",))
    candidates = [["python"], ["py", "-3"], ["python3"]] if is_win else [["python3"], ["python"]]
    for cand in candidates:
        pr = subprocess.run([hc_bin, "exec", "--on", host, "--", *cand, "-B", "-c", "import sys;print(sys.version_info[0])"], capture_output=True, text=True, timeout=10, check=False)
        if pr.returncode == 0 and pr.stdout.strip().startswith("3"):
            return cand
    return None


def deploy_remote(hc_bin: str, host: str, b64_bundle: str, stamp: str, reload_ui: bool, force_install: bool) -> dict[str, object]:
    py = detect_remote_python(hc_bin, host)
    if not py:
        return {"host": host, "ok": False, "error": "python3 not found"}
    tag = f"hcl-deploy-{stamp}.tgz"
    for i in range(0, len(b64_bundle), CHUNK_B64):
        chunk = b64_bundle[i:i + CHUNK_B64]
        mode = "wb" if i == 0 else "ab"
        stmt = f"import base64,os,tempfile;open(os.path.join(tempfile.gettempdir(),'{tag}'),'{mode}').write(base64.b64decode('{chunk}'))"
        pr = subprocess.run([hc_bin, "exec", "--on", host, "--", *py, "-B", "-X", "utf8", "-c", stmt], capture_output=True, text=True, timeout=20, check=False)
        if pr.returncode != 0:
            return {"host": host, "ok": False, "error": f"upload chunk failed: {(pr.stderr or pr.stdout).strip()[:160]}"}
    runner = f"import os,tempfile;p=os.path.join(tempfile.gettempdir(),'{tag}');import sys;sys.argv=['apply',p,'{'1' if reload_ui else '0'}','{'1' if force_install else '0'}']\n{REMOTE_APPLY_PY}"
    pr = subprocess.run([hc_bin, "exec", "--on", host, "--", *py, "-B", "-X", "utf8", "-c", runner], capture_output=True, text=True, timeout=45, check=False)
    out = (pr.stdout or "").strip().splitlines()
    try:
        parsed = json.loads(out[-1]) if out else {}
    except ValueError:
        parsed = {}
    if pr.returncode != 0 or not parsed.get("ok"):
        return {"host": host, "ok": False, "error": parsed.get("error") or (pr.stderr or pr.stdout).strip()[:200]}
    return {"host": host, **parsed}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Deploy herdr-chat-layout to local and connected hc machines.")
    parser.add_argument("--hosts", default="", help="Comma-separated remote hc hosts (default: auto-discover)")
    parser.add_argument("--no-local", action="store_true", help="Skip installing on the local machine")
    parser.add_argument("--no-reload", action="store_true", help="Skip running herdr-app layout reload")
    parser.add_argument("--all", action="store_true", help="Install even on hosts without an existing herdr-app dir")
    parser.add_argument("--json", action="store_true", help="Print JSON summary")
    args = parser.parse_args(argv)

    repo_dir = Path(__file__).resolve().parent
    version = (repo_dir / "VERSION").read_text(encoding="utf-8").strip() if (repo_dir / "VERSION").is_file() else "0.0.1"
    results: list[dict[str, object]] = []

    if not args.no_local:
        loc = subprocess.run([sys.executable, "-B", str(repo_dir / "install.py"), "--json"], capture_output=True, text=True, check=False)
        try:
            loc_json = json.loads((loc.stdout or "").strip().splitlines()[-1])
        except (ValueError, IndexError):
            loc_json = {"ok": loc.returncode == 0, "error": (loc.stderr or loc.stdout).strip()[:200]}
        reloaded = False
        if loc_json.get("ok") and not args.no_reload and loc_json.get("herdr_app"):
            rl = subprocess.run([str(loc_json["herdr_app"]), "do", "layout.switch", "--name", "chat"], capture_output=True, text=True, timeout=8, check=False)
            reloaded = rl.returncode == 0
        results.append({"host": "local", "ok": bool(loc_json.get("ok")), "version": loc_json.get("version", version), "check": loc_json.get("check", ""), "reloaded": reloaded, **({"error": loc_json["error"]} if loc_json.get("error") else {})})

    hc_bin = shutil.which("hc")
    hosts = [h.strip() for h in args.hosts.split(",") if h.strip()] if args.hosts else (discover_hc_machines(hc_bin) if hc_bin else [])
    if hc_bin and hosts:
        b64_bundle = base64.b64encode(pack_release_bundle(repo_dir)).decode("ascii")
        stamp = datetime.datetime.now().strftime("%Y%m%d%H%M%S")
        for host in hosts:
            results.append(deploy_remote(hc_bin, host, b64_bundle, stamp, not args.no_reload, args.all))

    ok_all = all(r.get("ok") for r in results)
    summary = {"ok": ok_all, "version": version, "results": results}
    if args.json:
        print(json.dumps(summary, ensure_ascii=False))
    else:
        for r in results:
            state = "SKIP" if r.get("skipped") else ("OK" if r.get("ok") else "FAIL")
            detail = r.get("reason") or r.get("error") or f"v{r.get('version', '?')} check={r.get('check', '-')} reload={r.get('reloaded', False)}"
            print(f"[{state}] {r['host']}: {detail}")
    return 0 if ok_all else 1


if __name__ == "__main__":
    raise SystemExit(main())
