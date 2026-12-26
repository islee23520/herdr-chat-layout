#!/usr/bin/env python3

from __future__ import annotations

import argparse
import datetime
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

BACKUP_TARGETS = (
    ("layouts/chat.json", "file"),
    ("mods/chat-layout", "dir"),
    ("themes/tokyo-night.json", "file"),
    ("keys.json", "file"),
)
APP_INSTALL_SH = "https://releases.herdr.dev/app/install.sh"
APP_INSTALL_PS1 = "https://releases.herdr.dev/app/install.ps1"


def default_app_home() -> Path:
    env_home = os.environ.get("HERDR_APP_HOME")
    if env_home:
        return Path(env_home).expanduser()
    return Path.home() / ".config" / "herdr-app"


def find_herdr_app() -> str | None:
    found = shutil.which("herdr-app")
    if found:
        return found
    home = Path.home()
    candidates = [
        home / ".local" / "bin" / "herdr-app",
        Path("/Applications/Herdr.app/Contents/MacOS/Herdr"),
    ]
    local_app_data = os.environ.get("LOCALAPPDATA")
    if local_app_data:
        candidates.append(Path(local_app_data) / "Programs" / "herdr-app" / "herdr-app.exe")
    for cand in candidates:
        if cand.is_file() and os.access(cand, os.X_OK):
            return str(cand)
    return None


def install_herdr_app() -> str | None:
    if os.name == "nt":
        cmd = ["powershell", "-NoProfile", "-Command", f"irm {APP_INSTALL_PS1} | iex"]
    else:
        cmd = ["sh", "-c", f"curl -fsSL {APP_INSTALL_SH} | sh"]
    proc = subprocess.run(cmd, check=False)
    if proc.returncode != 0:
        raise SystemExit(f"herdr-app installer exited with code {proc.returncode}")
    return find_herdr_app()


def make_backup(app_home: Path, backup_dir: Path) -> dict[str, dict[str, object]]:
    backup_dir.mkdir(parents=True, exist_ok=True)
    manifest: dict[str, dict[str, object]] = {}
    for rel, kind in BACKUP_TARGETS:
        src = app_home / rel
        dst = backup_dir / rel
        exists = src.exists()
        manifest[rel] = {"exists": exists, "kind": kind}
        if exists:
            dst.parent.mkdir(parents=True, exist_ok=True)
            if kind == "dir":
                shutil.copytree(src, dst)
            else:
                shutil.copy2(src, dst)
    with (backup_dir / "manifest.json").open("w", encoding="utf-8") as fh:
        json.dump(manifest, fh, indent=2)
    return manifest


def read_version(repo_dir: Path) -> str:
    v_file = repo_dir / "VERSION"
    if v_file.is_file():
        return v_file.read_text(encoding="utf-8").strip() or "0.0.1"
    return "0.0.1"


def merge_keys(keys_path: Path, patch_path: Path) -> None:
    with patch_path.open("r", encoding="utf-8") as fh:
        patch = json.load(fh)
    if keys_path.exists():
        with keys_path.open("r", encoding="utf-8") as fh:
            data = json.load(fh)
    else:
        data = {}
    if not isinstance(data, dict):
        raise SystemExit(f"Expected JSON object in {keys_path}")
    if keys_path.exists() and data.get("layout:chat") == patch["layout:chat"]:
        return
    data["layout:chat"] = patch["layout:chat"]
    with keys_path.open("w", encoding="utf-8") as fh:
        json.dump(data, fh, indent=2)
        fh.write("\n")


def apply_optional_slack_blocks(layout_data: dict, app_home: Path) -> bool:
    if not (app_home / "mods" / "slack" / "mod.json").is_file():
        return False
    children = layout_data.get("children")
    if not isinstance(children, list):
        return False
    body = next((c for c in children if isinstance(c, dict) and c.get("id") == "body"), None)
    body_children = body.get("children") if isinstance(body, dict) else None
    if not isinstance(body_children, list):
        return False
    existing_ids = {c.get("id") for c in body_children if isinstance(c, dict)}
    if "slack-pane" not in existing_ids:
        body_children.append({
            "id": "slack-pane",
            "type": "block",
            "hidden": True,
            "size": {"px": 380},
            "min": 300,
            "max": 640,
            "content": {"mod": "slack", "props": {"panel": True}},
        })
    if "slack-bg" not in existing_ids:
        body_children.append({
            "id": "slack-bg",
            "type": "block",
            "size": {"px": 0},
            "content": {"mod": "slack", "props": {"bg": True}},
        })
    return True


def install_files(repo_dir: Path, app_home: Path) -> tuple[int, bool]:
    layout_data = json.loads((repo_dir / "layouts" / "chat.json").read_text(encoding="utf-8"))
    slack_enabled = apply_optional_slack_blocks(layout_data, app_home)
    (app_home / "layouts" / "chat.json").write_text(
        json.dumps(layout_data, indent=2) + "\n", encoding="utf-8"
    )
    mod_dst = app_home / "mods" / "chat-layout"
    if mod_dst.exists():
        shutil.rmtree(mod_dst)
    shutil.copytree(
        repo_dir / "mods" / "chat-layout",
        mod_dst,
        ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "*.pyo", "gpui-kit.d.ts", "jsconfig.json"),
    )
    theme_dst = app_home / "themes" / "tokyo-night.json"
    if not theme_dst.exists():
        shutil.copy2(repo_dir / "themes" / "tokyo-night.json", theme_dst)
    else:
        try:
            tdata = json.loads(theme_dst.read_text(encoding="utf-8"))
            if isinstance(tdata, dict) and tdata.get("selection") == "#292e42":
                tdata["selection"] = "#3b5998"
                theme_dst.write_text(json.dumps(tdata, indent=2) + "\n", encoding="utf-8")
        except (OSError, ValueError):
            pass
    merge_keys(app_home / "keys.json", repo_dir / "keys.chat.json")
    return sum(1 for p in mod_dst.rglob("*") if p.is_file()), slack_enabled


def build_preview(repo_dir: Path, dest: Path) -> None:
    if sys.platform != "win32":
        raise SystemExit("--windows-preview requires Windows")
    subprocess.run([
        "dotnet", "publish", str(repo_dir / "windows-preview"),
        "--artifacts-path", str(dest / "build"), "-c", "Release",
        "-o", str(dest / "publish"),
    ], check=True, stdout=sys.stderr)
    from preview_assets import install_three
    install_three(dest / 'publish')


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Install herdr-chat-layout safely with backup.")
    parser.add_argument("--skip-check", action="store_true", help="Skip running herdr-app check")
    parser.add_argument("--install-app", action="store_true", help="Install herdr-app first if missing")
    parser.add_argument("--json", action="store_true", help="Print structured JSON summary")
    parser.add_argument("--fleet", action="store_true", help="Also deploy to all connected hc machines via deploy_fleet.py")
    parser.add_argument("--windows-preview", action="store_true", help="Build and install the WebView2 child panel (.NET 8 SDK)")
    args = parser.parse_args(argv)
    if args.fleet:
        repo_dir = Path(__file__).resolve().parent
        cmd = [sys.executable, "-B", str(repo_dir / "deploy_fleet.py")] + (["--json"] if args.json else [])
        return subprocess.run(cmd, check=False).returncode

    herdr_bin = find_herdr_app()
    if not herdr_bin and args.install_app:
        herdr_bin = install_herdr_app()

    repo_dir = Path(__file__).resolve().parent
    preview = None
    if args.windows_preview:
        preview = tempfile.TemporaryDirectory(prefix="herdr-preview-")
        build_preview(repo_dir, Path(preview.name))
    app_home = default_app_home()
    for sub in ("layouts", "mods", "themes", ".backups"):
        (app_home / sub).mkdir(parents=True, exist_ok=True)

    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    backup_dir = app_home / ".backups" / f"herdr-chat-layout-{stamp}"
    make_backup(app_home, backup_dir)

    latest_file = app_home / ".backups" / "herdr-chat-layout-latest"
    latest_file.write_text(f"{backup_dir}\n", encoding="utf-8")

    standalone_rollback = app_home / ".backups" / "herdr-chat-layout-rollback.py"
    rollback_src = repo_dir / "rollback.py"
    shutil.copy2(rollback_src, standalone_rollback)

    file_count, slack_enabled = install_files(repo_dir, app_home)
    if preview:
        mod = app_home / "mods" / "chat-layout"
        shutil.copytree(Path(preview.name) / "publish", mod / "preview-bin")
        (mod / "lib" / "preview-config.js").write_text("export const enabled = true;\n", encoding="utf-8")
        preview.cleanup()
    check_status = "skipped"
    check_output = ""

    if not args.skip_check and herdr_bin:
        env = os.environ.copy()
        env["HERDR_APP_HOME"] = str(app_home)
        proc = subprocess.run(
            [herdr_bin, "check", str(app_home / "mods" / "chat-layout")],
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
        check_output = ((proc.stdout or "") + (proc.stderr or "")).strip()
        if proc.returncode != 0:
            subprocess.run([sys.executable, str(rollback_src), str(backup_dir)], env=env, check=False)
            if args.json:
                print(json.dumps({
                    "ok": False,
                    "app_home": str(app_home),
                    "herdr_app": herdr_bin,
                    "backup_dir": str(backup_dir),
                    "check": "failed",
                    "check_output": check_output,
                    "file_count": file_count,
                }, ensure_ascii=False))
            else:
                print(check_output, file=sys.stderr)
                print("herdr-app check failed; rolled back.", file=sys.stderr)
            return proc.returncode
        check_status = "passed"
        for gen in ("gpui-kit.d.ts", "ui/gpui-kit.d.ts", "jsconfig.json"):
            gp = app_home / "mods" / "chat-layout" / gen
            if gp.exists():
                gp.unlink()
    elif not herdr_bin:
        check_status = "no-binary"

    version = read_version(repo_dir)
    summary = {
        "ok": True,
        "version": version,
        "app_home": str(app_home),
        "herdr_app": herdr_bin,
        "backup_dir": str(backup_dir),
        "rollback_script": str(standalone_rollback),
        "check": check_status,
        "check_output": check_output,
        "file_count": file_count,
        "slack_mod_enabled": slack_enabled,
        "mods_chat_exists": (app_home / "mods" / "chat").exists(),
    }
    if args.json:
        print(json.dumps(summary, ensure_ascii=False))
    else:
        if check_output:
            print(check_output)
        print(f"Installed herdr-chat-layout v{version} into {app_home} ({file_count} files)")
        print(f"Backup saved to: {backup_dir}")
        print(f"Rollback anytime with: {sys.executable} {standalone_rollback}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
