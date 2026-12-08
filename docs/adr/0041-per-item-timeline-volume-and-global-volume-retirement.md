# 0041. Per-Item Timeline Volume, Main Video Mute, and Global Volume Retirement

Date: 2026-12-08

## Status

Accepted (Extends multi-track timeline semantics in [ADR 0031](0031-multi-track-timeline-and-nle-stacking.md), refines single-pass censored audio mixdown in [ADR 0039](0039-single-pass-censored-audio-mixdown-and-workspace-media-library.md), and uses the gesture-aware mutation seam in [ADR 0040](0040-gesture-aware-timeline-mutation-seam.md))

## Context

Previously, a single global `volume` scalar lived inside **Default Style Settings** (`default_style_settings.json` / `style_settings.json`, defaulting to `0.5`) and was edited via a toolbar slider in the **Timeline Viewport**. That model had four problems:
1. Creators could not vary volume across individual **Timeline Video Segments** after splitting footage or adjust **Timeline Audio Layer** volume in the **Timeline Properties Inspector**.
2. Newly initialized video segments defaulted to `50%` while **Timeline Audio Layers** defaulted to `100%`.
3. The **Main Video** track header lacked the non-destructive **Mute** toggle already available on **Audio Tracks**.
4. **Word-Level Audio Censorship** bleeps always rendered at `100%` gain even when the active video segment was quiet or muted.

## Considered Options

1. **Per-track gain vs per-item volume**: Storing `volume` (`0.0–1.0`) per **Timeline Video Segment** and **Timeline Audio Layer** lets creators level split clips and individual audio layers independently without creating extra tracks, while track headers keep a clean non-destructive `muted` toggle.
2. **0–200% gain boost vs 0–100% native parity**: Capping item volume at `0%–100%` (`0.0–1.0`) guarantees exact amplitude parity between live browser preview (`HTMLMediaElement.volume`) and headless FFmpeg/Remotion export without a Web Audio `GainNode` graph.
3. **Preview-only toolbar speaker slider vs full toolbar removal**: Removing the toolbar volume control completely avoids confusion between monitoring loudness and exported clip audio (post-export **Rendered Clip Preview Canvas** playback controls remain untouched).

## Decision

1. **Global Volume Retirement & One-Time Lossless Migration (`ClipSessionStore`)**:
   - Remove `"volume"` from `CANONICAL_DEFAULT_STYLE_SETTINGS`, `DEFAULT_SUBTITLE_STYLES`, frontend state/persistence, **Preview Projection**, and export request payloads.
   - Strip `"volume"` in `ClipSessionStore._sanitize_style_settings()`.
   - When `ClipSessionStore.get_clip_session()` loads a legacy **Clip Session** whose `style_settings.json` still carries `"volume"`, stamp that value onto any **Timeline Video Segments** in `timeline.json` lacking an explicit `"volume"`, atomically rewrite `timeline.json` (when changed), and strip `"volume"` from `style_settings.json` and `default_style_settings.json`. Unopened clips with empty/missing `timeline.json` start fresh at `100%` (`1.0`).
   - Keep `RenderRequest.volume` optional on the backend strictly as a backward-safe fallback when `timeline_video_items` or per-item `volume` is absent.
2. **Per-Item Volume & Track-Header Mute**:
   - Newly created **Timeline Video Segments** and **Timeline Audio Layers** both default to `volume = 1.0` (`100%`), inherited automatically when split with `K`.
   - Enable `toggleTrackMute` on **Main Video** alongside **Audio Tracks** (with no Delete button on singleton **Main Video**). Muting **Main Video** keeps its lane and preview footage at full visual brightness (unlike `opacity-45` dimming on muted **Audio Tracks**) while silencing speech and bleeps.
   - Expose per-item `0%–100%` volume controls (`1%` slider step + mute toggle with non-zero memory + `"Track Muted"` notice) inside **Timeline Properties Inspector** below Timing, coalescing slider drags into single Undo/Redo and persistence commits via ADR-0040. Show compact bar indicators on the timeline only when modified (`< 100%`) or when **Main Video** is muted.
3. **Parity Across Remotion Preview & FFmpeg Censored Mixdown**:
   - In `TimelineFramingIndex`, keep adjacent **Timeline Video Segments** coalesced into one decoder window while resolving per-segment volume frame-by-frame via `TimelineSegmentIndex.resolveVolumeAtFrame` (and tracking `volume` in segment bounds cache invalidation).
   - In `media_transcoder.coalesce_video_segments`, split coalescing boundaries when adjacent segments have differing `volume` so each FFmpeg slice applies its exact gain before mixing.
   - Scale **Word-Level Audio Censorship** bleeps proportionally by the active **Timeline Video Segment** volume, and silence bleeps completely when the segment is `0%` or **Main Video** is muted, in both Remotion live preview and FFmpeg mixdown.

## Consequences

### Positive
- Eliminates global style/state leakage of clip audio levels and unifies `100%` defaults across Main Video and Audio Tracks.
- Preserves smooth single-decoder Remotion playback across split video volume boundaries while keeping headless FFmpeg exports frame- and sample-accurate.

### Negative / Trade-offs
- Legacy test fixtures or external callers passing `RenderRequest.volume` without `timeline_tracks` still trigger fallback behavior, requiring tests to pass explicit video items when verifying per-item leveling.
