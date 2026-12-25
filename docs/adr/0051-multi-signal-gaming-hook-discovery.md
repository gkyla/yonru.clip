# 0051. Multi-Signal Gaming Hook Discovery

Date: 2026-12-25

## Status

Accepted (extends [ADR 0035](0035-high-recall-hook-discovery-and-backend-quote-slicing.md), [ADR 0045](0045-streamed-hook-preview-and-on-demand-segment-clipping.md), [ADR 0046](0046-1080p-streamed-preview-and-preview-stream-cache.md), and [ADR 0048](0048-prompt-folders-and-readonly-presets.md))

## Context

Yonru Clip's **Hook Discovery Engine** was built for spoken-word podcasts and interviews: ingestion fails whenever YouTube closed captions are missing, `ModularCompositePromptBuilder` assumes podcast pacing (`30–180s`) and complete spoken thoughts, `YouTubeClient` explicitly strips `"heatmap"` metadata during `extract_info`, and **Clip Session Store** treats empty `transcript.json` arrays as invalid and deletes them.

Gaming uploads and archived YouTube Live VODs break all four assumptions. High-value gaming moments (clutches, fails, jumpscares, hype reactions) are often short (`15–60s`), driven by shouting, laughter, or game audio bursts rather than structured sentences, and often lack clean YouTube captions. At the same time, [ADR 0045](0045-streamed-hook-preview-and-on-demand-segment-clipping.md) forbids downloading full 1080p video during analysis, and discovery must remain viable on free-tier **Hook Discovery Models**.

## Decision

1. **Universal `Hook` Entity & Explicit `Content Mode`**:
   - Keep **Hook** as the single universal discovery entity rather than adding a parallel Highlight or Moment type.
   - Add an explicit top-level **Content Mode** (`Podcast / Talk` default vs. `Gaming`) in the analyzer and reanalysis flows. `Podcast / Talk` behavior, prompts, and `30–180s` bounds remain unchanged.
   - In `Gaming` mode, default hook duration bounds to `15–60s` and lower the picker minimum to `5s`.
   - Target commentary and sparse-reaction gaming videos from YouTube URLs (uploads and archived YouTube Live VODs) in v1, while keeping signal extraction behind a clean boundary so local recordings or other VOD platforms can be added later.
2. **Two-Stage Hybrid Multi-Signal Discovery**:
   - **Stage 1 (Local Signal Fusion)**: Preserve YouTube `heatmap` ("Most Replayed") and `chapters` metadata from `yt-dlp` (stop pruning `"heatmap"`), download only a low-bitrate audio stream (`<=64 kbps`, ~20 MB/hr) into the size-bounded **Preview Stream Cache**, compute local acoustic energy/onset/silence-to-spike peaks (`audio_peaks`), and fuse them with any available transcript into a chronological timeline for Gemini. Missing captions never fail ingestion in `Gaming` mode.
   - **Stage 2 (Targeted Lightweight Multimodal Peeks)**: When captions are missing or sparse around top candidate spikes, send bounded multimodal peeks—short audio snippets around top peaks and/or sampled storyboard frames—to the configured **Hook Discovery Model**, capped at the top ~15–20 candidate spikes per scan so free-tier quota and latency remain bounded.
   - **Long VOD Guardrails**: For long VODs (>90 minutes), split the fused timeline into overlapping scan windows with cross-window seam deduplication so mid-stream moments are not missed and prompt size stays controlled.
3. **Mode-Scoped Prompt Presets & Mode-Agnostic Custom Templates**:
   - Extend the code-defined read-only **Prompt Presets** inside the pinned `Presets` **Prompt Folder** ([ADR 0048](0048-prompt-folders-and-readonly-presets.md)) with four `Gaming` presets: `All Highlights` (default), `Clutch & Big Plays`, `Funny & Fails`, and `Rage & Reactions`.
   - Group built-in presets by **Content Mode** in **Prompt Templates** (`/prompts`) and filter the analyzer preset picker by the active **Content Mode**. Keep user-created **Prompt Folders** and **Custom Prompt Templates** mode-agnostic so creators can use them in either mode.
4. **Compact Signal Persistence & Captionless Clip Support**:
   - Persist compact JSON **Discovery Signals** (`content_mode`, `heatmap`, `audio_peaks`) inside the **Source Video** folder, while keeping temporary low-bitrate analysis audio inside the size-bounded **Preview Stream Cache** for fast reanalysis without permanent disk bloat.
   - Skip full-VOD local Whisper transcription during discovery. When a gaming **Hook** has no `transcript_quote`, show its AI **Virality Rationale** / moment summary and **Discovery Signals** badges (`Audio Peak`, `Most Replayed`) on **Hook Result Cards** and the **Cinematic Hook Preview Modal**.
   - Keep per-clip Whisper transcription during the on-demand `Fetch -> Transcribe -> Ready` flow, and update **Clip Session Store** to accept validly transcribed zero-speech clips (`[]`) while still purging corrupt or unreadable transcript files.

## Considered Options

- **Full-VOD local Whisper transcription during discovery**: Rejected because transcribing 2–6 hour VODs locally takes tens of minutes on consumer hardware and still misses non-verbal hype, laughs, and game audio spikes.
- **Full 1080p video download with local computer-vision scoring (HUD/killfeed OCR, optical flow)**: Rejected because downloading multi-GB VODs violates [ADR 0045](0045-streamed-hook-preview-and-on-demand-segment-clipping.md), breaks free-tier constraints, and relies on fragile per-game HUD layouts.
- **YouTube `live_chat` replay scraping in v1**: Rejected for v1 because `yt-dlp` paginates chat sequentially, stalling 1–5 minutes and pulling 20–100 MB of JSON on active livestreams; local audio energy + `heatmap` + `chapters` + transcript capture reaction spikes far faster.
- **Separate `Highlight` / `Moment` domain entity**: Rejected because duplicating storage, gallery cards, preview modals, and editor handoffs would split the codebase for concepts that share the exact lifecycle of a **Hook**.

## Consequences

- Existing `Podcast / Talk` videos, cached `hooks.json` files, and custom prompts stay backward compatible (`content_mode` defaults to `podcast` when omitted).
- `GenAIClient` must expand to support multimodal input parts (text plus inline audio/image bytes) alongside existing text-only requests.
- Purely silent, no-commentary gameplay with flat game audio and no YouTube heatmap may have lower recall in v1 because full-video visual action detection is intentionally out of scope.
- **Clip Session Store** transcript validation must distinguish a valid empty JSON array (`[]`) from a corrupt or missing transcript file.
