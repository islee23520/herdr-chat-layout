#!/usr/bin/env python3
"""Persistent Chromium WebView dock for Slack, Discord, and Telegram alongside herdr-app."""
from __future__ import annotations

import argparse
import http.server
import json
import os
import secrets
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

SERVICES = {
    "slack": ("Slack", "https://app.slack.com/client", "app.slack.com"),
    "discord": ("Discord", "https://discord.com/app", "discord.com/app"),
    "telegram": ("Telegram", "https://web.telegram.org/k/", "web.telegram.org/k"),
}

DARK_QSS = (
    "QMainWindow,QWidget#root{background:#181a1f;color:#dcdfe4}"
    "QWidget#topbar{background:#181a1f;border-bottom:1px solid #303540}"
    "QPushButton.tab{background:transparent;color:#8b93a1;border:1px solid transparent;border-radius:6px;padding:4px 11px;font-size:12px;font-weight:600}"
    "QPushButton.tab:hover{background:#21252b;color:#dcdfe4}"
    'QPushButton.tab[active="true"]{background:#282c34;color:#dcdfe4;border-color:#61afef}'
    "QPushButton.quote{background:rgba(152,195,121,.16);color:#98c379;border:1px solid rgba(152,195,121,.45);border-radius:6px;padding:4px 10px;font-size:11px;font-weight:600}"
    "QPushButton.quote:hover{background:rgba(152,195,121,.26)}"
    "QPushButton.util{background:#21252b;color:#abb2bf;border:1px solid #303540;border-radius:6px;padding:4px 8px;font-size:11px}"
    "QLabel#url{color:#7f848e;font-size:11px;padding-left:6px}"
)


def chmod_safe(p: Path, mode: int) -> None:
    if os.name != "nt":
        try:
            os.chmod(p, mode)
        except OSError:
            pass


def data_dir_for(app_home: str) -> Path:
    base = Path(app_home).expanduser() if app_home else (Path.home() / ".config" / "herdr-app")
    d = base / "data" / "web-messengers"
    d.mkdir(parents=True, exist_ok=True)
    chmod_safe(d, 0o700)
    return d


def call_running_dock(data_dir: Path, path: str, payload: dict) -> dict | None:
    p = data_dir / "dock.json"
    if not p.is_file():
        return None
    try:
        info = json.loads(p.read_text(encoding="utf-8"))
        req = urllib.request.Request(
            f"http://127.0.0.1:{int(info['port'])}{path}",
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json", "X-Dock-Token": str(info["token"])},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=1.2) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception:
        return None


def write_quote_file(data_dir: Path, service: str, title: str, url: str, text: str) -> dict:
    payload = {"service": service, "label": SERVICES.get(service, (service,))[0], "title": title, "url": url, "text": text.strip(), "ts": int(time.time() * 1000)}
    qp, tmp = data_dir / "quote.json", data_dir / "quote.json.tmp"
    tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    tmp.replace(qp)
    chmod_safe(qp, 0o600)
    return payload


def run_gui(data_dir: Path, initial_service: str) -> int:
    from PySide6.QtCore import QObject, QUrl, Qt, Signal
    from PySide6.QtWebEngineCore import QWebEnginePage, QWebEngineProfile
    from PySide6.QtWebEngineWidgets import QWebEngineView
    from PySide6.QtWidgets import QApplication, QHBoxLayout, QLabel, QMainWindow, QPushButton, QStackedWidget, QVBoxLayout, QWidget

    class Bridge(QObject):
        switch_req = Signal(str)
        quote_req = Signal(object)

    app = QApplication([sys.argv[0]])
    app.setApplicationName("Gild Messengers")
    app.setStyleSheet(DARK_QSS)

    profile = QWebEngineProfile("gild-web-messengers", app)
    profile.setPersistentStoragePath(str(data_dir / "profile"))
    profile.setCachePath(str(data_dir / "cache"))
    profile.setPersistentCookiesPolicy(QWebEngineProfile.PersistentCookiesPolicy.ForcePersistentCookies)

    win = QMainWindow()
    win.setWindowTitle("Gild Web Messengers · Slack · Discord · Telegram")
    win.resize(520, 860)

    root, topbar, stack = QWidget(objectName="root"), QWidget(objectName="topbar"), QStackedWidget()
    topbar.setFixedHeight(40)
    vbox, hbox = QVBoxLayout(root), QHBoxLayout(topbar)
    vbox.setContentsMargins(0, 0, 0, 0)
    vbox.setSpacing(0)
    hbox.setContentsMargins(8, 0, 8, 0)
    hbox.setSpacing(5)

    views: dict[str, QWebEngineView] = {}
    buttons: dict[str, QPushButton] = {}
    state = {"active": initial_service if initial_service in SERVICES else "discord"}
    url_label = QLabel("", objectName="url")
    quote_btn, reload_btn = QPushButton("← Direct로 인용"), QPushButton("↻")
    quote_btn.setProperty("class", "quote")
    reload_btn.setProperty("class", "util")
    reload_btn.setFixedWidth(28)

    def ensure_view(key: str) -> QWebEngineView:
        if key not in views:
            v = QWebEngineView()
            v.setPage(QWebEnginePage(profile, v))
            v.setUrl(QUrl(SERVICES[key][1]))
            stack.addWidget(v)
            views[key] = v
        return views[key]

    def switch_to(key: str, raise_win: bool = True) -> None:
        svc = key if key in SERVICES else "discord"
        state["active"] = svc
        stack.setCurrentWidget(ensure_view(svc))
        url_label.setText(SERVICES[svc][2])
        for k, b in buttons.items():
            b.setProperty("active", "true" if k == svc else "false")
            b.style().unpolish(b)
            b.style().polish(b)
        if raise_win:
            win.showNormal()
            win.raise_()
            win.activateWindow()

    def export_quote(holder: dict | None = None) -> None:
        svc = state["active"]
        v = ensure_view(svc)
        txt = (v.selectedText() or app.clipboard().text() or "").strip()
        res = write_quote_file(data_dir, svc, v.title() or SERVICES[svc][0], v.url().toString(), txt)
        quote_btn.setText("Direct로 인용됨 ✓" if txt else "선택/복사 없음")
        if txt:
            app.clipboard().setText(txt)
        if holder is not None:
            holder["result"] = res
            holder["ev"].set()

    for key, (label, _u, _h) in SERVICES.items():
        b = QPushButton(label)
        b.setProperty("class", "tab")
        b.clicked.connect(lambda _=False, k=key: switch_to(k, False))
        buttons[key] = b
        hbox.addWidget(b)
    hbox.addWidget(url_label, 1)
    hbox.addWidget(quote_btn)
    hbox.addWidget(reload_btn)
    quote_btn.clicked.connect(lambda: export_quote(None))
    reload_btn.clicked.connect(lambda: ensure_view(state["active"]).reload())
    vbox.addWidget(topbar)
    vbox.addWidget(stack, 1)
    win.setCentralWidget(root)

    bridge = Bridge()
    bridge.switch_req.connect(lambda k: switch_to(k, True))
    bridge.quote_req.connect(export_quote)
    token = secrets.token_hex(16)

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, fmt: str, *args: object) -> None:
            return

        def do_POST(self) -> None:
            if self.headers.get("X-Dock-Token") != token:
                self.send_response(403)
                self.end_headers()
                return
            ln = int(self.headers.get("Content-Length", "0") or "0")
            body = json.loads(self.rfile.read(ln).decode("utf-8") or "{}") if ln else {}
            if self.path == "/switch":
                svc = str(body.get("service") or state["active"])
                bridge.switch_req.emit(svc)
                out = {"ok": True, "activeService": svc}
            elif self.path == "/quote":
                holder = {"ev": threading.Event(), "result": None}
                bridge.quote_req.emit(holder)
                holder["ev"].wait(2.0)
                out = {"ok": True, "quote": holder["result"]}
            elif self.path == "/status":
                out = {"ok": True, "running": True, "activeService": state["active"]}
            else:
                self.send_response(404)
                self.end_headers()
                return
            raw = json.dumps(out, ensure_ascii=False).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    dock_file = data_dir / "dock.json"
    dock_file.write_text(json.dumps({"pid": os.getpid(), "port": srv.server_address[1], "token": token}), encoding="utf-8")
    chmod_safe(dock_file, 0o600)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    switch_to(state["active"], True)
    win.setAttribute(Qt.WidgetAttribute.WA_DeleteOnClose, False)
    code = app.exec()
    srv.shutdown()
    try:
        dock_file.unlink()
    except OSError:
        pass
    return code


def main() -> int:
    ap = argparse.ArgumentParser(description="Gild persistent multi-messenger Chromium dock")
    ap.add_argument("--app-home", default="")
    ap.add_argument("--service", choices=tuple(SERVICES.keys()), default="discord")
    ap.add_argument("--spawn", action="store_true")
    ap.add_argument("--quote", action="store_true")
    ap.add_argument("--status", action="store_true")
    args = ap.parse_args()
    ddir = data_dir_for(args.app_home)
    if args.status:
        print(json.dumps(call_running_dock(ddir, "/status", {}) or {"ok": True, "running": False, "activeService": ""}))
        return 0
    if args.quote:
        res = call_running_dock(ddir, "/quote", {})
        print(json.dumps(res or {"ok": False, "error": "dock_not_running"}, ensure_ascii=False))
        return 0 if res else 1
    switched = call_running_dock(ddir, "/switch", {"service": args.service})
    if switched and switched.get("ok"):
        print(json.dumps({"ok": True, "mode": "qt-dock", "reused": True, "activeService": args.service}))
        return 0
    try:
        import PySide6.QtWebEngineWidgets  # noqa: F401
    except Exception:
        print(json.dumps({"ok": False, "error": "pyside6_missing"}))
        return 2
    if args.spawn:
        env = {**os.environ, "PYTHONDONTWRITEBYTECODE": "1"}
        cmd = [sys.executable, "-B", str(Path(__file__).resolve()), "--app-home", str(args.app_home), "--service", args.service]
        kw: dict = {"stdin": subprocess.DEVNULL, "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL, "env": env}
        kw["creationflags" if os.name == "nt" else "start_new_session"] = (0x00000008 | 0x00000200) if os.name == "nt" else True
        subprocess.Popen(cmd, **kw)
        print(json.dumps({"ok": True, "mode": "qt-dock", "reused": False, "activeService": args.service}))
        return 0
    return run_gui(ddir, args.service)


if __name__ == "__main__":
    raise SystemExit(main())
