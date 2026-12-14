# 0044. Safe Launcher Instance Awareness, Runtime Parity & Exporter Browser Recovery

Date: 2026-12-14

## Status

Accepted (Extends [ADR 0032](./0032-supervised-self-update-and-tag-fast-forward.md) and [ADR 0037](./0037-release-archive-self-update-and-workspace-mode-detection.md))

## Context

Creators launching `yonru.clip` through the **Desktop Launchers** or **Unified Launcher** (`run.py`) face four startup reliability gaps on Windows and macOS (especially ZIP-based **Release Archive Workspaces**):

1. **Blind port sweeping & unsafe duplicate launches**: `OSPortSweeper` previously terminated any PID listening on port `8765` (or `3765` in `--dev` mode) without verifying whether that process belonged to this workspace. Re-clicking a Desktop Launcher while Yonru is running could kill an active session or an unrelated local app.
2. **Python 3.13+ & outdated Node traps**: `backend/requirements.txt` pins `mediapipe==0.10.21` and `numpy<2.0.0`, which lack Python 3.13+ wheels, yet Desktop Launchers and `run.py` allowed Python 3.13+ without provisioning Python 3.12 via `uv`, and `run.py` did not validate Node.js `>= 18`.
3. **Tool discovery mismatch between launcher and backend**: `ToolRuntimeResolver` reads `backend/.env` overrides (`FFMPEG_PATH`, `NODE_PATH`) and OS defaults, whereas `run.py` only checked raw `PATH`, and neither layer probed common Node version-manager locations (`~/.volta/bin`, `~/.nvm`, `~/.fnm`, Scoop).
4. **No in-app recovery for Video Exporter Browser**: When `remotion browser ensure` fails during offline or interrupted boot (or its cache goes missing later), `Settings -> System` did not report **Video Exporter Browser** status or offer a recovery button.

## Considered Options

1. **Ownership-Verified Port Resolution + Production Fallback (`8766-8775`) vs. Blind Sweeping**:
   - Continuing blind process sweeping risks killing unrelated user services or active Yonru renders in another workspace.
   - Pairing a per-workspace **Launcher Instance Record** (`backend/temp_assets/launcher_instance.json`) with a workspace-scoped `workspace_id` on `GET /api` lets `run.py` identify healthy same-workspace instances, hand off the browser cleanly (`exit 0`), fall back across `8766-8775` in default production launches when an unrelated listener holds `8765`, fail fast on explicit `--port` or `--dev` conflicts, and only terminate unresponsive listeners whose PID or command line is verified as belonging to this workspace.
2. **Prefer Python `3.10-3.12` + `uv venv --python 3.12` Rescue vs. Hard Blocking All `3.13+` Hosts**:
   - Hard-blocking Python 3.13 even when `uv` is installed prevents creators from booting cleanly when `uv` can provision a 3.12 venv automatically. Preferring `3.12 -> 3.11 -> 3.10` across Desktop Launchers, rescuing `>= 3.13` hosts via `uv venv --python 3.12` when `uv` is available, and failing early with OS-specific steps otherwise avoids cryptic wheel build crashes.
3. **Cross-Layer Tool Discovery Parity (`backend/.env` -> `PATH` -> OS defaults -> Version Managers)**:
   - Parsing `backend/.env` with stdlib in `run.py` (before `backend/venv` exists), checking version-manager directories in both `run.py` and `ToolRuntimeResolver`, emitting sticky warnings on stale `.env` paths, and forwarding resolved directories into child `PATH` keeps launcher setup and backend runtime behavior identical.
4. **Settings -> System Recovery Only vs. Home-Page Onboarding Checklist (Deferred)**:
   - Extending `/api/system-health` and `SystemEnvironmentPane.vue` with **Video Exporter Browser** status and a loopback-guarded single-flight `POST /api/system/ensure-exporter-browser` recovery action fixes interrupted downloads without adding extra Home-page onboarding chrome (a dedicated Home setup checklist was intentionally deferred).

## Decision

1. Write and maintain a per-workspace **Launcher Instance Record** (`backend/temp_assets/launcher_instance.json`), expose `version` and hashed `workspace_id` on `GET /api`, and enforce ownership-verified port resolution (duplicate-launch handoff in production, auto-fallback `8766-8775` with a sticky Ready Dashboard warning in default production mode, and fail-fast conflicts in `--dev` or explicit `--port`).
2. Enforce Python `3.10-3.12` priority in Desktop Launchers and `run.py`, automatically create `backend/venv` with `uv venv --python 3.12` on `3.13+` hosts when `uv` is present, fail early with plain OS instructions on unsupported Python or Node.js `< 18`, and unify `.env` + OS + version-manager tool discovery across `run.py` and `ToolRuntimeResolver`.
3. Add **Video Exporter Browser** diagnostics (`backend/core/exporter_browser.py` sharing `.browser.hash` parity with `run.py`) to `GET /api/system-health`, expose a single-flight loopback-guarded `POST /api/system/ensure-exporter-browser` endpoint, and render an inline **Download now** control in `Settings -> System`.

## Consequences

### Positive
- Duplicate Desktop Launcher clicks in production safely open the active Studio tab instead of restarting or killing active jobs.
- Unrelated services and parallel Yonru workspaces on port `8765` are never killed; default production boots recover onto `8766-8775` automatically.
- Cold Windows/macOS installs with Python 3.13+ and `uv`, or Node installed via Volta/nvm/fnm/Scoop, succeed without manual `PATH` edits.
- Creators can inspect and download a missing **Video Exporter Browser** directly inside `Settings -> System` without restarting or reinstalling.

### Negative / Trade-offs
- Browser `localStorage` preferences are origin-scoped per port, so launching on fallback port `8766` uses default browser UI preferences while core disk settings (`.env`, prompts, clips) remain shared.
- Hosts with Python 3.13+ and no `uv` still require installing Python 3.12 or `uv` manually, and interactive first-run Home-page checklists remain deferred.
