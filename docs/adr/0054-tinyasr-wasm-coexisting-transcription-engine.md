# 0054. TinyASR WASM as a Co-Existing Local Transcription Engine

Date: 2026-12-30

## Status

Accepted (Extends [ADR 0011](./0011-hardware-guided-transcription-engine-selection.md))

## Context

Yonru Clip transcribes extracted 16 kHz mono WAV clip audio via `SpeechTranscriber` (`Faster-Whisper`) to build word-level subtitle timestamps and the **Acoustic Word Map** ([ADR 0018](./0018-frame-locked-audio-censorship-and-acoustic-word-map.md)).

Larger Faster-Whisper models (`small`, `medium`, `large-v3`) use significant disk, RAM/VRAM, and CPU time on low-spec or CPU-only machines.

Upstream `dkaraush/tinyasr` (Apache-2.0, models on HuggingFace `TelegramMessenger/TinyASR`) offers quantized INT4 Zipformer models (~30–38 MiB gzipped per language pack, ~120 MiB RAM, ~65×–90× realtime in WebAssembly SIMD128) covering 75 languages, including `id-ms.tzf` (Indonesian/Malay), which also transcribes inline English words spoken inside Indonesian speech.

However, upstream `dkaraush/tinyasr` is a pure Rust library (`rlib`/`staticlib`) with no official Python bindings or prebuilt native Windows/macOS/Linux binaries. It requires one primary language code per recognition run, and it is still early-stage (v0.1.0) with known file-mode edge cases such as dropped fast speech under `beam=4` (#91) and missing leading/trailing words on clips without quiet lead-in (#107).

## Decision

1. **TinyASR as Default Engine & Optional Faster-Whisper (`medium`, `large-v3`)**:
   - Promote **TinyASR** to the default **Transcription Engine** (`DEFAULT_TRANSCRIPTION_ENGINE = "tinyasr"`) based on empirical benchmark superiority over Faster-Whisper `tiny`, `base`, and `small` in speed, disk size, and RAM usage.
   - Retire Faster-Whisper `tiny`, `base`, and `small` completely. Keep only `medium` (`DEFAULT_WHISPER_MODEL = "medium"`) and `large-v3` as optional high-accuracy models for GPU-accelerated workloads.
   - Keep `TRANSCRIPTION_ENGINE` (`tinyasr` | `faster-whisper`) and `WHISPER_MODEL` (`medium` | `large-v3`) stored separately. On read, legacy `WHISPER_MODEL` values (`tiny`, `base`, `small`) migrate cleanly to `tinyasr` (with `medium` as normalized default Whisper tier), while existing explicit `medium` / `large-v3` configs are preserved. New writes to `PUT /api/system-settings` with `tiny`, `base`, or `small` are rejected with HTTP `400`.
2. **Vendored Official WASM Runtime via Node.js Warm Worker**:
   - Vendor upstream's official Apache-2.0 WebAssembly binaries (`tinyasr-relaxed.wasm` with `tinyasr.wasm` fallback, ~1.7 MB total), pinned to GitHub commit `c2e03f26442ab2e4b9e14c3919a85eede2f86d84` with SHA-256 checksums recorded in `backend/vendor/tinyasr/manifest.json`, and a thin Node.js worker script inside the repository, run through Yonru Clip's existing Node.js runtime (`NODE_PATH` via `tool_runtime_resolver`).
   - Start the Node.js worker on demand and keep it warm across back-to-back clip transcriptions, then automatically unload and stop it after 5 minutes of idle time, when switching back to `Faster-Whisper`, or on backend shutdown (`unload_all`) to return idle RAM to 0 MB.
   - Use greedy decoding (`beam=1`, matching upstream's web demo and avoiding issue #91) and pad clip audio with ~0.5 s leading/trailing silence (shifting word timestamps back by `-0.5s`, clamped to `>= 0.0`) to reduce file-mode onset/tail loss (issue #107).
3. **Fully Automatic 75-Language Detection & On-Demand HuggingFace Model Cache**:
   - Download `silero_vad.onnx.gz`, `tinylid.bin.gz`, and needed regional `*.tzf.gz` language packs on demand from HuggingFace `TelegramMessenger/TinyASR` pinned to exact revision SHA `0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239` (`/resolve/0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239/models/...`) into a revision-scoped local cache (`~/.cache/yonru-clip/tinyasr/rev-0b8ad96c026b/`), using atomic `.tmp`-to-rename writes so cached packs always match the vendored WASM ABI.
   - Detect the primary language automatically for every clip via `tinylid` + Silero VAD across all 75 supported languages without adding a manual language dropdown in Settings. The Home Spoken Language dropdown has been removed and requests default to `"auto"`. YouTube transcript retrieval (`YouTubeClient.fetch_transcript`) prioritizes `id` -> `en`/`en-US` -> first available track independently of UI state, while backend `source_language` / `language_hint` remains available as an optional `< 0.4` confidence tie-breaker when `tinylid` confidence is low; otherwise use the top `tinylid` candidate.
4. **First-Time Bootup Hardware Auto-Scan & CUDA 12 / Compute Capability Gating**:
   - Run `HardwareProfiler` automatically once in the background on first bootup (when no cached profile exists) while keeping **TinyASR** active by default (zero surprise 1.5–3 GB downloads). Keep a manual **Re-scan** button in Settings.
   - Recommend optional **Faster-Whisper** only when an NVIDIA GPU has **both** an installed CUDA 12 runtime (`ctranslate2` + `cublas64_12.dll` via `WinDLL(..., winmode=0)` on Windows / `libcublas.so.12` on Linux) **and** supported Compute Capability (`>= 6.1`):
     - `CC >= 7.0` (Volta/Turing/RTX 20+): `>= 6 GB VRAM` recommends `large-v3`; `4–5.9 GB` recommends `medium` (`large-v3` marked heavy); `< 4 GB` recommends `tinyasr`.
     - `CC 6.1` (Pascal GTX 10-series): `>= 4 GB VRAM` recommends `medium` (`large-v3` supported only at `>= 8 GB`, else heavy); `< 4 GB` recommends `tinyasr`.
     - All other hosts (CPU-only, Apple Silicon, AMD/Intel, NVIDIA without CUDA 12, or `CC < 6.1`) recommend `tinyasr` and show an honest CUDA status note when applicable.
5. **In-Settings Whisper Model Download Manager (Reconnect-Safe)**:
   - Manage HuggingFace downloads (`Systran/faster-whisper-medium` ~1.53 GB, `Systran/faster-whisper-large-v3` ~3.09 GB) in a dedicated `WhisperModelManager` module with single-flight locking, background thread execution, real-time byte progress (`%`, `MB/GB`, filename) via SSE (`/api/whisper/models/download-stream`), cancellation (`/cancel`), and per-model cache deletion (`DELETE /api/whisper/models/{model_id}`).
   - Navigating away or refreshing `/settings` disconnects only the SSE stream; the background download continues and reconnects automatically when returning to Settings.
   - Keep the previous active engine (`TinyASR`) safe while downloading; auto-activate the Whisper model upon 100% completion. Deleting the currently active Whisper model safely switches back to `TinyASR`.
6. **Local-Only Whisper Fallback Chain & Zero-Speech Preservation**:
   - If TinyASR fails due to runtime, worker, or offline download errors, fall back to **Faster-Whisper** **only** when `medium` or `large-v3` is already cached locally (`local_files_only=True`). Never trigger a 1.5–3 GB download during a clip job; when no Whisper model is cached locally, fall back directly to the cached global YouTube transcript and surface a clear warning.
   - Valid zero-speech detections (such as commentary-free gameplay clips where `tinylid`/VAD detects no speech) return a clean empty transcript `[]` without triggering fallback.
7. **Unified 3-Card Settings UI & Cross-Surface Parity**:
   - Replace the two-stage selector in `TranscriptionEnginePane` with a unified 3-card layout (`TinyASR` Default, `Whisper Medium` Optional, `Whisper Large-v3` Optional) displaying calibrated `~Xs / 60s clip` estimates, recommendation badges, disk size/readiness, inline download progress + `Cancel`, and a unified Local Model Storage panel (downloaded Whisper models with per-model `Delete`, plus TinyASR language packs with `Clear Cache`).
   - Update **Command Palette** quick actions (`TinyASR`, `Whisper Medium`, `Whisper Large-v3`), **Pipeline Status Card**, and **Clip Preparation Overlay** to match the simplified catalog. (The Home **Active Transcriber Interactive Pill** was later removed from `UnifiedAnalyzerPanel` to simplify the analyzer bar; engine selection lives in `/settings` and Command Palette, while hardware profiling and speed estimates live in `/settings`.)

## Considered Options

- **Unofficial PyPI package (`tinyasr-kit`)**: Rejected due to maturity and supply-chain risk (brand-new single-maintainer third-party wrapper shipping custom binary wheels).
- **Self-built native Rust `cdylib` (`.dll`/`.so`/`.dylib`)**: Rejected to avoid maintaining a cross-platform Rust build and release matrix when Node.js WASM already runs at ~65×–90× realtime (~1–2 s per 60 s clip) with zero native toolchain dependency.
- **Two-stage engine + 5-tier Whisper selector**: Superseded after empirical benchmarks showed Whisper `tiny`/`base`/`small` are dominated by TinyASR; replaced by a unified 3-card layout (`TinyASR` Default, `Whisper Medium` Optional, `Whisper Large-v3` Optional) with a single Local Model Storage panel below.
- **Immediate full replacement of Faster-Whisper**: Rejected until TinyASR proves itself across real creator workloads and because Faster-Whisper remains the safety fallback when offline or if TinyASR errors.
- **Restricting TinyASR to `id` + `en` only or adding a Settings language dropdown**: Rejected to keep full multilingual support via automatic `tinylid` detection and keep Settings zero-config.
- **Fresh Node subprocess per clip**: Rejected because cold WASM/model loading adds ~0.5–1.5 s per clip; an idle-unloading warm worker gives fast repeat clips with 0 MB idle RAM.

## Consequences

### Positive
- Ultra-low disk (~30–38 MiB/pack) and RAM (~120 MiB active, 0 MB idle) transcription at ~1–3 s per 60 s clip on CPU-only PCs.
- Zero Rust build requirements across Windows, macOS, and Linux.
- Zero extra language configuration in Settings, with safe automatic fallback to Faster-Whisper.

### Negative / Trade-offs
- Adds ~1.7 MB of vendored Apache-2.0 WASM binaries to the repository.
- First use of a new language requires internet access to download its HuggingFace pack.
- Upstream `dkaraush/tinyasr` is early-stage, so vendored WASM updates and bug mitigations (silence padding, `beam=1`) must be tracked carefully.
