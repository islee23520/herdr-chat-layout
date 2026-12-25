"""Windows, Python 3.11+, psutil. Keep selected Codex hooks responsive during CPU contention."""
import argparse
import re
import time


PY = r"[^'\r\n]*/python\.exe"
NODE = r"[^'\r\n]*/node\.exe"
PLUGIN = r'[^"\r\n]*/plugins/cache/'
HOOKS = (
    (rf"""& '{PY}' -B -X utf8 "{PLUGIN}ddnny-private/atelier/[^/]+/hooks/(?:commit_guard|turn_gate|head_drift|session_brief)\.py"(?: (?:track|stop))?""", "atelier"),
    (rf"""& '{PY}' -B -X utf8 "{PLUGIN}claude-plugins-official/hookify/[^/]+/hooks/(?:pretooluse|posttooluse|userpromptsubmit|stop)\.py" """.strip(), "hookify"),
    (rf"""& '[^'\r\n]*/Measure-SessionEnd\.ps1' -Node '{NODE}' -Hook "{PLUGIN}openai-codex/codex/[^/]+/scripts/session-lifecycle-hook\.mjs" """.strip(), "end"),
)


EXIT_SUFFIX = "\nif ($?) { exit 0 }\nif ($LASTEXITCODE) { exit $LASTEXITCODE }\nexit 1"


def classify(argv):
    for i, arg in enumerate(argv[:-1]):
        if arg.lower() not in ("-command", "-c"):
            continue
        if i + 2 != len(argv):
            return None
        command = argv[i + 1].strip().replace("\r\n", "\n").removesuffix(EXIT_SUFFIX).replace("\\", "/")
        for pattern, label in HOOKS:
            if re.fullmatch(pattern, command, re.I):
                return label
    return None


def monitor(app, trace):
    import psutil
    if app.name().lower() != "herdr-app.exe":
        raise ValueError("Expected a running Herdr app PID")
    seen = set(psutil.pids())
    active = {}
    retries = {}
    while app.is_running():
        current = set(psutil.pids())
        for pid, (p, label, start) in list(active.items()):
            if pid not in current or not p.is_running():
                del active[pid]
                if trace:
                    print(label, pid, "gone", round((time.time()-start)*1000), flush=True)
        # Windows can expose a PID before its command line is available.
        pending = {}
        for pid in (current - seen) | (current & retries.keys()):
            try:
                p = psutil.Process(pid)
                name = p.name().lower()
                if name not in ("pwsh.exe", "python.exe", "node.exe", "git.exe"):
                    continue
                parent = p.parent()
                if not parent:
                    continue
                if name == "pwsh.exe" and parent.name().lower() == "codex.exe":
                    argv = p.cmdline()
                    if not argv:
                        raise OSError("process still starting")
                    label = classify(argv)
                    if not label:
                        continue
                elif parent.pid in active and parent == active[parent.pid][0]:
                    label = active[parent.pid][1]
                    if name not in (("node.exe", "git.exe") if label == "end" else ("python.exe", "git.exe")):
                        continue
                else:
                    continue
                if p.nice() in (psutil.NORMAL_PRIORITY_CLASS, psutil.BELOW_NORMAL_PRIORITY_CLASS):
                    p.nice(psutil.ABOVE_NORMAL_PRIORITY_CLASS)
                active[pid] = (p, label, p.create_time())
                if trace:
                    print(label, pid, name, round((time.time()-p.create_time())*1000), flush=True)
            except (psutil.Error, OSError):
                if retries.get(pid, 0) < 3:
                    pending[pid] = retries.get(pid, 0) + 1
        retries = pending
        seen = current
        time.sleep(0.075)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pid", type=int, help="Herdr app PID")
    parser.add_argument("--trace", action="store_true", help="print event timings without arguments")
    args = parser.parse_args()
    import psutil
    monitor(psutil.Process(args.pid), args.trace)

