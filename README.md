> [!IMPORTANT]
> **This repository has moved to [islee23520/gild](https://github.com/islee23520/gild) (`apps/desktop/`) and is now archived.**
>
> All active development for the desktop chat layout (including embedded media preview, cross-platform review studio, unified fleet sync, mobile apps, and self-hosted relay) now lives in the unified **Gild** monorepo:
>
> ```bash
> git clone https://github.com/islee23520/gild.git
> python3 -B gild/apps/desktop/install.py
> ```
>
> Website & docs: https://gild.islee.dev

# herdr-chat-layout (`v0.0.2`)

Neutral, portable team-chat + native terminal layout and mod for **`herdr-app`** powered by **`herdr-core (hc)`** across Linux, macOS, and Windows.

See [`CHANGELOG.md`](CHANGELOG.md) for the full `v0.0.2` release notes.

## Feature Overview (`v0.0.2`)

- **Pixel-Locked `[ Chat | Term ]` Toggle + Terminal-Parity Unwrapped Bottom Statusline Bar**:
  - Coding agents (`program.agent === true`) open in full-width native-enriched **Chat** view, while plain shells and non-agent programs open in full-width interactive **Terminal** view (`feed` XOR `thread`) with an identically positioned `[ Chat | Term ]` toggle (`46px` header).
  - Both Chat and Terminal views render a crisp **single-line unwrapped bottom statusline bar** synchronized with `~/.gemini/antigravity-cli/statusline-prefs.json` (`quota_window`, `show_ctx`, `show_reset`, `show_omo`, `show_mem`, provider toggles), while full multi-window quotas and context telemetry live cleanly in the right-sidebar `홈` (`Overview`) card.
- **Right-Sidebar `Overview` (`홈`) + Vector Bezier `Git Graph` + Live `Swarm × DAG` + `Config` + `Diff` (`artifact-pane`)**:
  - **`홈` (`Overview`, default tab)**: at-a-glance cards for every session surface except `Diff` (Runtime Telemetry + Model & TUI Config, Goal/Plan/Todos, Subagents & `hc` Lanes, Swarm, `Swarm × DAG` Dynamic Workflows, Git/Worktrees/PRs/Issues, and Artifacts & Images).
  - **Vector Cubic-Bezier `Git` tab**: native GPUI `PathBuilder` multi-lane cubic-bezier commit graph (`All branches` & `Remotes` ON by default, combined local+remote pills, double-click checkout, dashed `Uncommitted changes (N)` top row, `Fetch`/`Pull`/`Push`, bottom `265px` Commit Details & line-numbered File Diff pane, `Manygit` multi-repo scanning `Scan depth 1..5` + `Show tags`), plus `워크트리`, `PR`, and `이슈` sub-tabs.
  - **Live `DAG` (`Swarm × Dynamic Workflow`) tab**: renders active `.omo/dags/runs/*.json`, `orchestration.json`, `run_workflow` task logs, and `.omo/dags/library/*.json` templates with wave-ordered cards, cubic-bezier dependency connectors, `↻ 실패 캐시 초기화`, and `↩ 채팅 인용`.
  - **`⚙` Config / `Diff` / `Swarm` / `Sub` / `Todo` / `Art` tabs**: atomic local & remote config editing (`AGY`, `Codex`, `OmO`, `Claude`), syntax-colored unified diff viewer, live `/swarm` roster, `hc` child lanes, `update_steps` checklist, and scrollable Markdown/JSON/Image viewer.
- **Direct-Bot Slack & External Messenger Hub (Optional Auto-Detection)**:
  - Auto-detects an optional `~/.dori` direct-bot channel dynamically (never hardcoded) and pins it at the top of the sidebar and collapsed top-bar strip.
  - Isolates Slack/Discord threads away from pure Direct chat, resolves Slack channel/user IDs and `<@U...>` / `<#C...>` mentions to real `#channel` and `@user` names with thread timestamps and root thread topics, and provides a dedicated right-sidebar Slack Thread Hub when viewing the direct-bot channel.
- **Reliable Composer (`Enter` Send / `Shift+Enter` Newline), `@` Files, `/` Commands & Answer Cards**:
  - **`Enter`** sends immediately (with automatic keybinding recovery across `keys.json` reloads on macOS/Linux/Windows), **`Shift+Enter`** inserts a newline, and clicking **`Send`** dispatches on mouse-down without focus-blur drops or terminal-draft stalls.
  - Live **`@` workspace file autocomplete**, dynamic **`/` slash command autocomplete & terminal picker** across local and remote `hc` machines, per-session draft isolation + Terminal draft import banner, clipboard image paste, drag-and-drop remote upload (`hc put`), voice input (`Ctrl+Shift+V`), and 1-click **`NEEDS ANSWER`** approval/question cards.
- **Workspace Separation, Sub-Lane Folding, Collapsed Topbar Strip & `move-to` Support**:
  - Keeps distinct workspace folders on the same machine separate, while folding live child sub-lanes (`hasLiveAnchoredParent`) under their parent lane and excluding child sub-lanes from root agent cycling (`Alt+Shift+↑/↓`).
  - When the left sidebar is collapsed (`◧`), the top bar renders quick monogram icons + status dots for every active agent workspace alongside the direct-bot icon, and all navigation shortcuts (`Alt+1..9`, `Alt+Shift+↑/↓`, `Alt+[/]`, `Ctrl+Shift+PgUp/PgDn`, `Ctrl+Shift+\`) remain active.
  - Integrates seamlessly with installed `move-to` / `tab-move` mods (`Move` button, `Ctrl+Shift+M`, right-click context menu) and global `Verbose` streaming toggle.
- **OS-Safe Window Chrome & Cross-Platform `AGY` / `Codex` / `OmO` Probes**:
  - Zoom-aware macOS traffic-light clearance (`traffic_lights: [12, 13]`) and Windows/Linux window control buttons (`—`, `□`, `×`).
  - Verified on Linux, macOS, and Windows 11 with UTF-8 clean, zero-`.pyc` Python probes and automatic Git workspace inference when terminals start in `$HOME` / `%USERPROFILE%`.

## Install

### Option 1: All-in-One (`herdr-app` + `herdr-core` + `herdr-chat-layout`)

Installs the official **`herdr-app`** desktop app (which bundles **`herdr-core (hc)`**), clones this repository, installs `chat-layout` (`v0.0.2`) with backup, and switches to the `chat` layout:

**macOS / Linux:**

```sh
curl -fsSL https://releases.herdr.dev/app/install.sh | sh && \
git clone https://github.com/islee23520/herdr-chat-layout.git && \
cd herdr-chat-layout && \
python3 -B install.py && \
herdr-app do layout.switch --name chat
```

**Windows (PowerShell):**

```powershell
irm https://releases.herdr.dev/app/install.ps1 | iex
git clone https://github.com/islee23520/herdr-chat-layout.git
cd herdr-chat-layout
python -B install.py
herdr-app do layout.switch --name chat
```

### Option 2: Already Cloned (auto-install `herdr-app` if missing)

```sh
python3 -B install.py --install-app
```

On Windows, use `python -B install.py --install-app`.

### Option 3: `herdr-app` Already Installed

```sh
git clone https://github.com/islee23520/herdr-chat-layout.git
cd herdr-chat-layout
python3 -B install.py
herdr-app do layout.switch --name chat
```

On Linux/macOS, `./install.sh` wraps `python3 -B install.py`.

### Windows embedded preview (optional)

With the .NET 8 SDK (or newer), .NET 8 Desktop Runtime and Edge WebView2 Runtime installed, run:

```powershell
python -B install.py --windows-preview
herdr-app do layout.switch --name chat
```

Close any active preview before reinstalling. The flag builds the helper from source and
installs it inside the backed-up mod directory. No changes to herdr-core or the Herdr
binary are needed. A normal install omits this feature.

- In chat, click **Preview** beside Attach (or run `herdr-app do chat-layout.preview`).
  Open a local file or enter a URL including its scheme. Use **↔** for more room and **✕** to dismiss.
- Click a video poster in the conversation. The player starts muted, moves with
  the message and pauses when scrolled out of view. Use the player's controls to
  unmute, seek or pause. Windows supplies thumbnails when available, cached in
  `data/chat-layout/video-posters`. A play button works without a thumbnail.
- Local images offer **Mark up**. Click a local Markdown card to open a reader
  with a table of contents, GFM tables and tasks, code copy and a source toggle.
  Use absolute paths or Markdown links. The reader accepts UTF-8 files up to
  4 MiB, disables raw HTML and supports local image files below the document folder.
  External links and network images are inactive.
- Local HTML and loopback URLs open in the side panel. Only one preview is active
  per window. Save edits before changing previews, layouts or closing the app.
- Pause a recording at the relevant moment or press **Pen** to freeze it. Draw, adjust
  brush size, undo or clear. Enter a note and choose **Add to draft**. Save under a new
  PNG name. The sibling `.mask.png` has white marks over black. Both files are yours to keep.
  The draft includes the source and video time. Review before sending. Switching sessions
  or exceeding the attachment limit leaves files on disk without inserting them.
- Supported local formats depend on WebView2 codecs. Try PNG/JPEG/WebP, H.264 MP4 or
  WebM. Annotations are single frames, scaled to at most 4096 pixels on the longest side.
  SVG and HTML open as active documents after confirmation, without the drawing tools.
- Only open trusted content. The browser uses an InPrivate profile. Top-level navigation
  is limited to the selected document or web origin. HTTP is limited to loopback and
  HTTPS is available by explicit address. Popups, downloads and permission requests
  are denied. A page can still make network requests. No remote path is fetched by the helper.
- Herdr launches the helper through a short-lived process. A one-time token
  authenticates a loopback connection, then the listener closes. Playback and draft
  delivery use the open connection without a fixed session duration. Closing Herdr
  or unloading the mod releases the preview.
- The single-row tab strip scrolls horizontally. Select **•••** in the chat header
  for session actions, including Move, End and Close tab.

#### Inspecting 3D output

Open a GLB, glTF or FBX file or click its **3D** card. Drag to orbit, use the wheel
to zoom and right-drag to pan. Switch between Material, Albedo, Normals, UV checker,
Wireframe and Solid. Fit, Front, Side, Orbit, Grid and a light background help with
inspection. Use the clip picker, playback speed and timeline for animated models.
Changes to the main file reload the mesh while retaining the camera and surface mode.
The time shown in the corner covers loading and shader preparation inside the page,
excluding the host startup. Static scenes render on demand.

The optional installer fetches a pinned, integrity-checked Three.js package (MIT)
from npm. It copies the required browser modules and license next to the helper.
No CDN is used while viewing a model. Prefer self-contained, uncompressed GLB.
The model page can request subordinate BIN, PNG, JPEG and WebP files under the
selected directory. External URLs, parent directories, reparse points, Draco and
KTX2 are unsupported. Changes to sidecars alone require a refresh.

## Rollback

```sh
python3 -B rollback.py
```

Or run the standalone backup copy stored inside your `herdr-app` home:

```sh
python3 -B "$HOME/.config/herdr-app/.backups/herdr-chat-layout-rollback.py"
```

## Tests

```sh
PYTHONDONTWRITEBYTECODE=1 node --test tests/*.test.mjs
```

## Keyboard Shortcuts (`layout:chat`)

All shortcuts can also be customized live from the top-bar **`Keys`** button.

| Shortcut | Action |
| --- | --- |
| `Enter` | Send message (or run highlighted `/` or `@` item when menu is open) |
| `Shift+Enter` | Insert newline in composer |
| `Tab` | Insert highlighted `/` command or `@` file path |
| `↑` / `↓` | Move selection inside `/` or `@` autocomplete menu |
| `Esc` | Close open `/` or `@` menu, or blur composer |
| `Alt+1` .. `Alt+9` | Switch directly to tab `1..9` in the active space |
| `Alt+Shift+↑` / `Alt+Shift+↓` | Previous / next root agent (includes direct bot; skips folded child sub-lanes) |
| `Alt+[` / `Alt+]` or `Ctrl+Shift+Tab` / `Ctrl+Tab` | Previous / next tab or sub-agent in active channel |
| `Ctrl+Shift+PgUp` / `Ctrl+Shift+PgDn` | Previous / next space (channel) |
| `Ctrl+Shift+I` | Focus chat composer |
| `Ctrl+Shift+M` | Open `Move to` dialog for the active tab/pane (when `move-to` mod is installed) |
| `Ctrl+Shift+\` | Flip exclusively between full-width Chat and full-width Terminal |

## Mobile Access (Tailscale / Doriterm Mesh)

- **Doriterm mobile/web (no open ports)**: run `doriface-host pair` on any mesh host and open `https://app.doriterm.com/pair` (or scan the QR code) to access connected `hc` agents over an E2EE relay.
- **Herdr Mobile app (iOS/iPad/Android) + Tailscale SSH**: connect over Tailscale SSH to one host for Inbox + Compose chat access across connected `hc` machines.
- Note: `herdr-app` GPUI mods run on the desktop app (`Linux`, `macOS`, `Windows`).

## Repository Layout

- `VERSION` / `CHANGELOG.md` — semantic version (`0.0.1`) and release feature overview
- `layouts/chat.json` — OS-safe window chrome, exclusive Chat/Terminal layout (`thread-status` bottom bar), and resizable `artifact-pane` right sidebar
- `mods/chat-layout/main.js` — mod entry point and role dispatch (every source file under `mods/chat-layout/` stays ≤250 pure LOC)
- `mods/chat-layout/lib/` — navigation, channels, pins, shortcuts, draft sync, feed windowing, GFM markdown/tables, file mentions, slash catalog, direct-bot Slack thread isolation, overview/git state, voice, and settings CAS
- `mods/chat-layout/providers/` — `agy_probe.py`, `agy_transcript.py`, `agy_swarm.py`, `codex_probe.py`, `omo_probe.py`, `git_probe.py`, `diff_probe.py`, `file_probe.py`, `slash_probe.py`, `config_probe.py`, `dori_probe.py`, `dori_names.py`, `tui-probes.js`, `index.js`
- `mods/chat-layout/ui/` — OS-safe top bar & collapsed workspace strip, sidebar & rail, feed/terminal headers, unified bottom statusline inspector, messages, answer card, composer, right sidebar (`Overview`, `Git`, `Config`, `Diff`, `Swarm`, `Todo`, `Sub`, `Art`, and Direct-Bot Slack Hub), Keys modal, and launcher
- `tests/` — behavioral unit test suite (`PYTHONDONTWRITEBYTECODE=1 node --test tests/*.test.mjs`)
- `themes/tokyo-night.json` — default dark theme seed (installed only if missing)
- `keys.chat.json` — `layout:chat` shortcuts merged idempotently into `keys.json`
- `install.py` / `rollback.py` (`install.sh` / `rollback.sh`) — cross-platform backup-first installer and standalone rollback
- `LICENSE` — Apache License 2.0

## Attribution & License

- Licensed under the **Apache License 2.0** (see [`LICENSE`](LICENSE)).
- Adapted from [`herdrdev/herdr-layout-examples`](https://github.com/herdrdev/herdr-layout-examples) (`chat` example, Apache-2.0).
- Work-block grouping, sticky scroll-follow, and transcript parsing patterns inspired by [`ovis-sh/ovis`](https://github.com/ovis-sh/ovis) (MIT License).
- `themes/tokyo-night.json` uses the Tokyo Night color palette (MIT License, Enkia).

## Session history

Open **세션 기록** in the chat sidebar or run `herdr-app do chat-layout.history`.
The chat layout tracks up to 100 local Claude Code and Codex terminals observed while
the layout is running. It samples every two seconds, so a short-lived terminal can be missed.
Herdr's persisted shared mod storage contains terminal metadata (including names, folders,
timestamps and known conversation IDs), never the original command line or message text.
Other installed mods can read shared storage.

- **열기** focuses a running agent. A missing terminal is distinct from a confirmed exit.
  Exit reasons and codes are shown when HC still has them.
- **이어가기** opens a new, kept HC terminal with the conversation ID. It does not replay
  the old task, shell command or permission flags. The provider may ask for confirmation.
- **대화 찾기** lists up to 30 recent matching conversations by original folder and ID
  when the terminal did not expose an ID. Check the timestamp and ID before selecting.
- **폴더 변경** selects an existing replacement working directory. This does not recreate
  deleted files or uncommitted work. The provider's local transcript must still exist.

Resume and lookup require Python 3 and a native provider executable on PATH (the Windows
Claude npm native binary is also detected). Remote machines are excluded.

Fresh Codex conversations can also use **이어가기** after a normal exit. The mod checks
the terminal creation time, reads the final HC screen for Codex's reconnect UUID and
matches it to local session metadata for the original working directory. It does not
pick the newest conversation. If the terminal was removed, the CLI printed a different
footer or the metadata cannot be verified, **대화 찾기** remains available.

### Windows hook exit code 127

If a Codex plugin invokes `bash` with a Windows script path, check `where.exe bash`
in the HC environment. The Windows Subsystem for Linux launcher may be selected
instead of Git Bash. Verify the failing plugin and script in the Codex hook logs.
For PowerShell-based hooks, use the full path to the installed Git Bash executable
in the affected plugin command, preserving the script path and arguments. Review
only those changes in Codex's hook manager. Plugin updates can replace local fixes.
The chat layout does not edit plugins, change PATH or grant hook trust.

### Recovering from an interruption

After restarting the app, use **열기** for an agent still running in HC. Herdr
focuses its existing pane or attaches the running terminal to a tab. If HC lost
the terminal, use **이어가기** to resume the saved provider conversation.

While the chat layout is running it records explicit resume IDs and Claude's
per-process session ID. For new sessions it can also infer an ID from a unique
interactive transcript created in the same folder within 15 seconds of the HC
launch. This is a heuristic. It rejects conflicting IDs and simultaneous launches
observed in the same folder. **대화 찾기** remains available for uncertain matches.
The provider needs to have saved the conversation. A crash before the first
save can lose messages, and restarting a conversation cannot restore a live process,
pending tool calls or unsaved edits.

### Reducing background work during agent startup

The history watcher runs at most two background jobs per view, prioritizes live
terminals and skips duplicate work for a terminal that is still being checked.
Opening a conversation manually does not queue behind those checks. Python
interpreter fallbacks share the original probe deadline.

If several unrelated Codex hooks time out together, compare their elapsed times
and configured limits with a quiet run. Check shell and interpreter startup
overhead before changing the limits. This differs from an immediate command
lookup failure (exit 127). On Windows, an explicitly selected interpreter can
avoid extra shell and app-alias launches. Verify dependencies, preserve hook
arguments, input and output encoding, and review any plugin changes in Codex.
Codex may enforce shorter limits for session teardown. The layout does not
modify hook commands, timeout settings or trust decisions.

### Measuring Codex Companion shutdown on Windows

A terminal can exit before its Codex thread unloads. In app-server 0.180.0
the default [unload delay](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/core/src/config/mod.rs#L4493)
is 60 seconds. The [timing filter](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/hooks/src/engine/dispatcher.rs#L261-L289)
omits successful runs under 2 seconds. Neither a missing row nor an HC exit
code proves the hook completed. The [3 second maximum](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/hooks/src/events/session_end.rs#L20-L23)
applies to SessionEnd execution, excluding the wait for unload.

For optional diagnostics with PowerShell 7 and Codex Companion 1.0.6,
review and copy [Measure-SessionEnd.ps1](windows-preview/Measure-SessionEnd.ps1)
to a stable directory writable only by your account. Save the original
SessionEnd command. If it runs the Node lifecycle script directly, replace
only that command with the following (adapt the paths and JSON escaping).

```powershell
& 'D:/Tools/Measure-SessionEnd.ps1' -Node 'C:/Program Files/nodejs/node.exe' -Hook "${CLAUDE_PLUGIN_ROOT}/scripts/session-lifecycle-hook.mjs"
```

Keep the timeout at 3 seconds. Inspect changed hooks before trusting them.
To undo, restore the saved command and review again. Plugin upgrades can
replace local edits. No changes are applied by the layout installer.

Run four Claude terminals and one Codex terminal in separate test folders.
Wait for a reply in each, send /exit concurrently, and check each terminal
status. For immediate teardown testing use a supported Codex CLI with
`--no-daemon`. Also test the normal shared server after its unload delay.

Match the Codex thread ID in the adjacent `logs/end-*.jsonl` files.
Check for a start and finish, exit_code 0, elapsed_ms below 3000 and no
server timeout. Elapsed time starts at PowerShell process creation and
ends after the Node command returns. Server dispatch and shell teardown
can add time. A start alone means completion is unconfirmed. A missing
file can also mean the shell never reached the script. The helper forwards
stdin unchanged and logs only timing, process and session IDs, event,
phase and exit code. Delete old logs manually when no longer needed.

The helper requests AboveNormal scheduling only for its own short-lived
PowerShell host and Node child. It starts Node before decoding the session
identifier. A finish record describes the child. If PowerShell exits late,
Codex can still time out. Severe load can also exhaust the budget before
PowerShell executes any script. No timeout is increased.

### Optional scheduling helper for Windows

When the CPU is saturated, PowerShell can spend much of the SessionEnd
budget starting up. The optional [hook_priority.py](windows-preview/hook_priority.py)
runs alongside an existing Herdr app. It checks new process IDs every 75 ms
and retries transient process lookups. It recognizes direct Codex PowerShell
commands for the SessionEnd helper above and the Python hooks below. It
requests AboveNormal priority for those shells and matching Python, Node
and Git descendants. It skips other commands and never raises the timeout.

The scope is the current user's accessible Codex instances, including the
shared daemon and other Codex terminals while Herdr is open. This is a
best-effort scheduling aid. It cannot guarantee deadlines or compensate
for blocked I/O. Closing Herdr stops the watcher. It does not register a
startup service. Start one copy after launching Herdr using Python 3.11+
with psutil installed (tested with 7.2.2).

```powershell
$app = Get-Process herdr-app | Where-Object MainWindowTitle -eq Herdr | Select-Object -First 1
python -B windows-preview/hook_priority.py $app.Id --trace
```

Omit --trace for quiet operation. Trace output includes labels, PIDs,
process names and approximate detection or disappearance times. These
estimates do not prove an exit code. Stop the foreground helper with Ctrl+C.

For Atelier 0.5.27 and Hookify 0.1.1, verify Python dependencies and use
the full Python executable instead of a WindowsApps alias or the shell
interpreter search. Preserve the script path, arguments (including track
or stop), event matchers and all review rules. Example PowerShell command
in a user-reviewed Codex plugin configuration, before JSON escaping:

```powershell
& 'C:/Tools/Python/python.exe' -B -X utf8 "${CLAUDE_PLUGIN_ROOT}/hooks/turn_gate.py" track
```

Supported scripts are Atelier commit_guard, turn_gate, head_drift and
session_brief, and Hookify pretooluse, posttooluse, userpromptsubmit and
stop. Back up the originals and review any trust prompts. The helper
does not edit plugin files. Run `python -B tests/test_hook_priority.py`
to verify command matching.
