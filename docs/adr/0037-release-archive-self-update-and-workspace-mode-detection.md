# 0037. Release Archive Self-Update and Workspace Mode Detection

Date: 2026-12-01

## Status

Accepted — extends [ADR 0032](./0032-supervised-self-update-and-tag-fast-forward.md) and [ADR 0025](./0025-content-driven-changelog-and-unified-semver.md).

## Context

Creators running Yonru Clip on Windows frequently install the application by downloading a GitHub release source archive (`Source code (zip)` for a release tag such as `v0.4.0`) rather than running `git clone`. Those **Release Archive Workspaces** do not contain a `.git` directory and often run on machines without Git installed.

Under [ADR 0032](./0032-supervised-self-update-and-tag-fast-forward.md), `SelfUpdateService.preflight()` unconditionally ran `get_current_branch()`, `get_dirty_files()`, and `fetch_tags()` sequentially. On a ZIP-installed workspace, or a **Git Workspace** missing the `git` CLI, all three Git checks failed independently with raw subprocess errors, displaying multiple error cautions in the Changelog modal alongside a broken `git fetch origin --tags` manual command.

Supporting Release Archive upgrades requires strict guarantees:
1. Never confuse a broken or Git-less `.git` repository with a release archive extract (never overwrite `.git` history).
2. Protect creator-owned data, secrets, caches, virtual environments, `node_modules`, offline fonts, and Remotion browser artifacts from deletion or overwrite.
3. Track files installed by release archives so files deleted between Yonru releases are removed cleanly on upgrade while user-created files remain untouched.
4. Keep `run.py` free of third-party Python dependencies because `BootstrappedLauncher` executes outside `backend/venv`.

## Decision

1. **Workspace Mode Detection & Fail-Fast Git Check**:
   - Classify the installation strictly by checking `os.path.exists(os.path.join(repo_root, ".git"))`:
     - `.git` present -> `installMode: "git"` (**Git Workspace**).
     - `.git` absent -> `installMode: "archive"` (**Release Archive Workspace**).
   - In `git` mode, `GitPort.check_git_ready()` runs first (`shutil.which("git")` and `git rev-parse --is-inside-work-tree`). If Git is missing or the repository metadata is unusable, pre-flight emits one clear `git_cli` failure and skips `branch`, `clean_tree`, and `target_tag` checks so the UI never cascades three raw Git errors.
   - `run.py` archive execution explicitly refuses to apply a release archive if `.git` exists at `repo_root`.

2. **Official Public Release Archive Source & Strict Upgrade Gate**:
   - **Release Archive Workspace** updates fetch official tag archives over HTTPS from `https://github.com/gkyla/yonru.clip/archive/refs/tags/vX.Y.Z.zip` rather than unauthenticated `api.github.com` zipball endpoints (avoiding the 60 req/hr API rate limit).
   - Both `PlatformArchivePort.check_archive_reachable()` (`backend/core/self_update_service.py`) and `run.py` `_download_release_archive()` try the default OS TLS context first and, strictly on `ssl.SSLCertVerificationError`, retry once with a verified CA bundle (`certifi.where()` in the backend; system `certifi`, workspace `venv_python` `certifi.where()`, or `/etc/ssl/cert.pem` on POSIX in `run.py`). Certificate and hostname verification are never disabled.
   - Pre-flight validates: supervisor presence (`run.py`), strict SemVer upgrade (`target > current`), workspace write permissions, archive URL reachability (HTTPS redirect host allowlist: `github.com`, `codeload.github.com`, `objects.githubusercontent.com`), idle jobs/renders, and an informational confirmation that local settings and media are preserved.

3. **Pure-Stdlib Archive Extraction, Validation & Windows File Locking Resilience (`run.py`)**:
   - `BootstrappedLauncher._execute_self_update()` downloads and extracts the release ZIP into `ipc_dir/staging_<updateId>` using Python standard library modules (`urllib.request`, `zipfile`, `shutil`, `stat`).
   - Downloads enforce a 100 MB cap, HTTPS redirect host allowlist validation, and extracted size limit (250 MB).
   - Extraction strips GitHub's single top-level wrapper folder, validates every path with `os.path.commonpath` to prevent Zip-Slip traversal, rejects POSIX symlinks, verifies required entrypoint files (`run.py`, `backend/main.py`, `frontend/package.json`), and confirms `frontend/package.json` `"version"` equals `targetVersion`.
   - File replacement and removal retry with short backoff on Windows `PermissionError` to tolerate transient antivirus or indexer locks after child services stop.

4. **Protected Paths Guard, Managed File Manifest & First-Hop Code Cleanup**:
   - Protected paths are never overwritten or deleted during archive application or cleanup, even if legacy files appear in an archive:
     - `backend/.env`, `backend/cookies.txt`, `backend/prompts/prompt.json`, `backend/temp_assets/`, `backend/static/output/`, `backend/models/`, `backend/venv/`, `backend/venv_win/`, `backend/.venv/`, `frontend/node_modules/`, `frontend/.output/`, `frontend/.nuxt/`, `shared/remotion/node_modules/`, `shared/remotion/src/assets/fonts/`, `shared/remotion/.remotion/`, `.git/`, and generated files in `shared/remotion/public/` (preserving everything except `shared/remotion/public/.gitkeep`).
   - Installed non-protected paths are recorded in `backend/temp_assets/self_update/archive_manifest.json` (`version`, `updatedAt`, `files`). On subsequent updates, files present in the previous manifest but absent in the new release archive (and not protected) are removed along with empty parent directories.
   - On the first archive upgrade when no prior manifest exists, stale files not in the new release are cleaned only inside pure application code directories (`frontend/app/`, `frontend/content/`, `backend/core/`, and `shared/remotion/src/` excluding `assets/fonts/`), skipping `__pycache__` / `.pyc`, before writing the initial manifest.

5. **Lightweight Transaction Snapshot & Automatic Rollback**:
   - Before modifying workspace files, `run.py` copies only the existing files that will be overwritten or removed (plus any prior `archive_manifest.json`) into a temporary snapshot folder under `backend/temp_assets/self_update/backup_<updateId>/` and tracks newly created paths.
   - If validation/download fails before modifying files, `run.py` keeps the workspace untouched and records `state: "failed"` with `rolledBack: false`. If archive application, dependency bootstrap, or `npm run generate` fails after applying files, `run.py` restores the snapshot files, removes newly created files, restores the prior manifest state, records `state: "failed"` and `rolledBack: true` (or preserves the backup snapshot on disk if rollback itself fails), and re-execs with `--no-browser`.

6. **Minimal, Path-Free Changelog & Update Dialog UI**:
   - `HomeChangelog.vue` keeps the **Available Update** banner minimal (version heading, `Installed vX.X.X`, **`Update Now`**, and subtle GitHub release link) without an embedded manual-steps disclosure panel.
   - `SelfUpdateDialog.vue` replaces raw protected path lists and passing technical check rows with a plain two-line summary (**Will be replaced or removed** vs. **Stays safe**), consistently across both **Release Archive Workspaces** and **Git Workspaces**. Failing checks and mode-aware manual fallbacks (direct release ZIP link for `archive` mode, terminal command for `git` mode) appear only inside the dialog when pre-flight blocks or an update fails.

## Considered Options

- **Require creators on Windows ZIP installs to install Git and convert folders into Git clones**: Rejected because it adds external tooling friction and fails for creators intentionally using release ZIP downloads.
- **Unconditionally overwrite or fall back to archive mode when any `git` command fails**: Rejected because an interrupted `.git` workspace missing `git` on `PATH` should surface a clear fix instead of destroying commit history.
- **Mirror the entire repository folder by deleting all unrecognized files**: Rejected because user data (`.env`, prompts, clips, videos, cookies, models, virtualenvs, and `node_modules`) lives inside the workspace tree; a Protected Paths Guard plus Managed File Manifest keeps deletion strictly scoped to shipped application files.
- **Use `httpx` inside `run.py` for archive downloads**: Rejected because `run.py` runs in the system Python outside `backend/venv`.

## Consequences

- Both Git-cloned and ZIP-installed Yonru Clip instances support one-click **Self-Update** with dependency syncing, Nuxt production builds, live progress polling, and automatic rollback.
- Future updates that add new local runtime artifacts or caches inside the repository tree must update `_PROTECTED_*` guards in `run.py` as the single internal source of truth; creator-facing UI stays plain and path-free.
- **Unified Launcher** Archive sync does not create or require a `.git` folder; `Release Archive Workspace` stays archive-based until manually replaced with a `git clone`.
