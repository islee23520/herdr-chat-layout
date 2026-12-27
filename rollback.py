#!/usr/bin/env python3

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path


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


def plan_restore(app_home: Path, backup_dir: Path, manifest: dict[str, dict[str, object]]) -> list[dict[str, str]]:
    actions: list[dict[str, str]] = []
    for rel, info in manifest.items():
        if not isinstance(info, dict):
            continue
        target = app_home / rel
        saved = backup_dir / rel
        kind = str(info.get("kind", "file"))
        if info.get("exists"):
            if not saved.exists():
                raise FileNotFoundError(f"Missing backup entry: {saved}")
            actions.append({"action": "restore", "kind": kind, "rel": rel, "source": str(saved), "target": str(target)})
        else:
            actions.append({"action": "remove", "kind": kind, "rel": rel, "source": "", "target": str(target)})
    return actions


def restore_manifest(app_home: Path, backup_dir: Path, manifest: dict[str, dict[str, object]]) -> None:
    for rel, info in manifest.items():
        target = app_home / rel
        saved = backup_dir / rel
        kind = info.get("kind", "file")
        if info.get("exists"):
            target.parent.mkdir(parents=True, exist_ok=True)
            if kind == "dir":
                if target.exists():
                    shutil.rmtree(target)
                shutil.copytree(saved, target)
            else:
                shutil.copy2(saved, target)
        else:
            if kind == "dir" and target.exists():
                shutil.rmtree(target)
            elif target.exists():
                target.unlink()


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Roll back herdr-chat-layout from a saved backup.")
    parser.add_argument("backup_dir", nargs="?", default=None, help="Optional explicit backup directory")
    parser.add_argument("--dry-run", action="store_true", help="Print planned restore targets without modifying files")
    parser.add_argument("--json", action="store_true", help="Emit JSON output (useful with --dry-run)")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    ns = parse_args(argv)
    app_home = default_app_home()
    latest_file = app_home / ".backups" / "herdr-chat-layout-latest"

    if ns.backup_dir:
        backup_dir = Path(ns.backup_dir).expanduser()
    elif latest_file.is_file():
        backup_dir = Path(latest_file.read_text(encoding="utf-8").strip()).expanduser()
    else:
        print(f"No backup found at {latest_file}", file=sys.stderr)
        return 1

    manifest_path = backup_dir / "manifest.json"
    if not manifest_path.is_file():
        print(f"Missing manifest: {manifest_path}", file=sys.stderr)
        return 1

    with manifest_path.open("r", encoding="utf-8") as fh:
        manifest = json.load(fh)
    if not isinstance(manifest, dict):
        print(f"Invalid manifest JSON object: {manifest_path}", file=sys.stderr)
        return 1

    try:
        actions = plan_restore(app_home, backup_dir, manifest)
    except FileNotFoundError as exc:
        print(str(exc), file=sys.stderr)
        return 1

    if ns.dry_run:
        if ns.json:
            print(json.dumps({
                "ok": True,
                "dry_run": True,
                "app_home": str(app_home),
                "backup_dir": str(backup_dir),
                "manifest": str(manifest_path),
                "actions": actions,
            }, ensure_ascii=False))
        else:
            print(f"[dry-run] Would roll back herdr-chat-layout in {app_home} using {backup_dir} ({len(actions)} entries)")
            for item in actions:
                print(f"  {item['action'].upper():7s} {item['kind']:4s} {item['rel']} -> {item['target']}")
        return 0

    restore_manifest(app_home, backup_dir, manifest)

    herdr_bin = find_herdr_app()
    sock = app_home / "herdr-app.sock"
    if herdr_bin and sock.exists():
        env = os.environ.copy()
        env["HERDR_APP_HOME"] = str(app_home)
        status = subprocess.run(
            [herdr_bin, "status"],
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
        if status.returncode == 0 and '"layout": "chat"' in status.stdout:
            subprocess.run(
                [herdr_bin, "do", "layout.switch", '{"name":"main"}'],
                env=env,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                check=False,
            )

    print(f"Rolled back herdr-chat-layout in {app_home} using {backup_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
