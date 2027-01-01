# Yonru Clip Domain Model

Yonru Clip is an AI-powered short video clipping and re-framing platform that detects viral moments (hooks) from long-form video content and prepares them for editing.

## Language

**Hook**:
A high-virality timestamp interval extracted from a source video, containing start and end seconds (with creator-adjusted bounds persisted alongside original AI-discovered bounds so Reset to Default works across sessions), a theme title, a virality score, and a **Hook Thumbnail** reference.
_Avoid_: Segment, cut, highlight

**Hook Thumbnail**:
A per-Hook preview image (`thumb_{start}.jpg`) initially sourced from storyboard sprite frames or legacy local footage for instant display and upgraded asynchronously to a 720p keyframe via HTTP Range extraction when no local video or matching **Ready Clip** exists.
_Avoid_: Storyboard tile, clip thumbnail, cover slide

**Studio Hook Card**:
The compact interactive card component within the Studio Editor Hooks Panel representing an extracted Hook candidate or Saved Hook, structured with a three-tier visual hierarchy (header status pills & duration chip, theme title & quote body, and dedicated timestamp footer).
_Avoid_: Hook item, clip button, sidebar card, list row

**Ready Clip**:
A rendered or extracted standalone video clip derived from a **Hook** (owned 1:1 and matched strictly by exact derived cut bounds) that is available in the library and ready for multi-track editing and subtitle customization. Re-cutting or re-fetching a Ready Hook with adjusted bounds replaces the previous Ready Clip with a fresh session only after the new clip succeeds.
_Avoid_: Exported video, snippet, output file

**Ready Clips Library**:
The browsable library view of all available Ready Clips for searching, filtering, opening into the Studio Editor, and single or batch removal.
_Avoid_: All Ready Clips modal, Ready to Edit modal, clip manager, clip drawer

**Clip Thumbnail**:
A clean, static video frame extracted from a Ready Clip representing the media asset in library grids, workspace cards, and navigation sidebars without editorial graphic overlays.
_Avoid_: Cover slide, card image, editor thumbnail, preview picture

**Cover Slide**:
The creator-customized title card sequence designed in the Studio Editor featuring a chosen video frame, typography, and text overlays, rendered as an initial intro slide before video playback in exported media.
_Avoid_: Clip thumbnail, video poster, card image, intro card

**Cover Frame**:
The captured base video frame backing a **Cover Slide**, paired with its capture timestamp, horizontal shift, dimming, and blur adjustments, and shown as a read-only `9:16` preview inside the Cover Slide inspector without text overlays.
_Avoid_: Cover screenshot, frame thumbnail, cover image, preview picture

**Cover Text Overlay**:
An independent styled heading positioned on a **Cover Slide** intro frame with custom typography (font, size, weight, line height, letter spacing), fill opacity, outline, configurable shadow, background box, text alignment, and rotation, distinct from a **Timeline Text Layer** positioned over main video playback.
_Avoid_: Thumbnail text, cover caption, intro subtitle, title text layer

**Last Accessed Clip**:
The clip session that was most recently explicitly opened into the Studio Editor and tracked in the workspace for quick-resume editing via the Navigation Sidebar. Retains the Hook theme title, the parent Source Video title, and a static Clip Thumbnail image. Unopened background-generated clips or newly discovered hooks are never treated as the Last Accessed Clip until opened.
_Avoid_: Recent project, draft, active session

**Source Video / Cached Video**:
An analyzed source video entry persisted in the workspace with its metadata, **Content Mode**, cover thumbnail, transcript, compact **Discovery Signals**, optional **Facecam Region**, and hook candidates, optionally paired with a legacy full local video file when already present on disk.
_Avoid_: Raw file, base video, input asset

**Command Palette**:
A global modal overlay triggered via `⌘K` / `Ctrl+K` or the sidebar search bar providing fuzzy search, quick actions, and deep navigation across cached videos, ready clips, prompt templates, settings sections, and core views.
_Avoid_: Search modal, quick finder, spotlight bar

**Hardware Capability Profile**:
The host computer's hardware metrics (CPU cores, physical RAM, GPU VRAM, CUDA 12 runtime availability, and NVIDIA Compute Capability) probed automatically once on first bootup (with manual **Re-scan** available in Settings) to calculate calibrated transcription times, memory safety guardrails, and optional Whisper recommendations while keeping **TinyASR** active as default. Encapsulated in the `HardwareProfiler` deep module behind the `HardwareMetricsSource` seam (`PlatformHardwareMetricsSource` / `FakeHardwareMetricsSource`), decoupling low-level OS probing from configuration persistence.
_Avoid_: System specs, PC benchmark, machine diagnostics

**Transcription Engine**:
The local speech-to-text runtime (`TinyASR` by default, or optional `Faster-Whisper` for GPU-accelerated high-accuracy transcription) responsible for generating word-level timestamps and the **Acoustic Word Map** from extracted clip audio.
_Avoid_: ASR backend, STT driver, whisper engine

**Transcription Engine Preset**:
An optional **Faster-Whisper** model tier (`medium` or `large-v3`) balancing processing speed, word-level timestamp accuracy, and GPU VRAM allocation when **Transcription Engine** is set to `Faster-Whisper`. Legacy `tiny`, `base`, and `small` tiers are retired and replaced by **TinyASR**.
_Avoid_: Audio AI level, speech model size, whisper mode

**Transcription Duration Estimate**:
The expected speech-to-text processing time for a standard 60-second video clip calculated dynamically from host hardware acceleration metrics.
_Avoid_: Speed score, processing percentage

**Navigation Sidebar**:
The primary collapsible navigation panel on the left rail containing global views (Home, Prompts, Learn, Settings, Changelog), Workspace quick-resume for the **Last Accessed Clip** or active pipeline job status, and hardware health indicator. Defaults to a collapsed rail (64px) for maximum workspace focus and expands on demand or via `⌘B` / `Ctrl+B`. Structured across focused sub-modules (`SidebarNavList`, `SidebarWorkspaceCard`, `SidebarUtilityFooter`) decoupling layout coordination from active clip states and creator support.
_Avoid_: Navbar, menu drawer, left bar

**Studio Settings Sidebar**:
The resizable left-hand clip configuration sidebar in the Studio Editor organized into three tabs—`Presets`, `Text`, and **Canvas Layout**—alongside global style saving and clip rendering actions, distinct from the app-level **Navigation Sidebar** and the contextual **Timeline Properties Inspector**.
_Avoid_: Editor sidebar, left panel, style sidebar, settings rail

**Canvas Layout**:
The layout and framing tab inside the **Studio Settings Sidebar** for selecting **Video Layout Mode**, configuring mode-specific framing (such as **Crop Mode**, **Landscape Background Treatment**, or **Gaming Split**), and controlling subtitle positioning.
_Avoid_: Layout tab, framing sidebar, canvas panel, layout settings

**Brand Mark**:
The signature visual mark of Yonru Clip ("The Focal Frame") consisting of two framing brackets embracing a central timeline clip capsule rendered in Brand Gold (`#ffd700`) on dark surfaces, displayed in the Navigation Sidebar header, the Editor Transition Overlay, and as the browser tab favicon.
_Avoid_: App icon, site logo, avatar, monogram, logo badge

**Timeline Viewport**:
The scrollable canvas displaying one or more **Timeline Tracks** (**Text Tracks**, **Image Tracks**, **Main Video**, and **Audio Tracks**) across time, enabling independent navigation and panning without mutating the current playback time.
_Avoid_: Scroll track, timeline window, seek pane

**Timeline Track**:
A horizontal lane within the **Timeline Viewport** organized vertically around a single **Main Video** track: one or more **Text Tracks** stacked at the top for **Timeline Text Layers**, one or more **Image Tracks** directly between **Text Tracks** and **Main Video** for **Timeline Image Layers** (with upper tracks rendering in front of lower ones, and all Image Tracks rendering beneath Subtitles and **Timeline Text Layers**), the **Main Video** track for **Timeline Video Segments**, and one or more **Audio Tracks** below it for **Timeline Audio Layers**. Both **Main Video** and **Audio Tracks** support non-destructive track-level muting (`muted`): muting **Main Video** silences speech audio and censorship bleeps while keeping footage rendered at full visual brightness, and muting an **Audio Track** silences its **Timeline Audio Layers**.
_Avoid_: Timeline line, garis timeline, timeline row, track lane

**Timeline Properties Inspector**:
The focused contextual floating panel in Studio Editor displaying and editing selected track item properties: text content, capitalization, timing, typography, color & fill, outline, shadow, background box, alignment/canvas position (with blank-zone snap for landscape), and custom vs linked global styles for **Timeline Text Layers**; image preview (including full-size inspection), timing, canvas position, proportional size, rotation, non-destructive crop, and opacity for **Timeline Image Layers**; timing intervals (`start`, `duration`) and per-item volume (`0%–100%`) with mute toggle for **Timeline Video Segments**; and dedicated audio identity, timing, and per-item volume (`0%–100%`) with mute toggle for **Timeline Audio Layers**, including quick end-timing fit controls (`To Next Item` and `To End`) that respect same-track siblings and source media bounds, completely decoupled from horizontal canvas scrubbing and playback.
_Avoid_: Item modal, style popup, properties dialog, track inspector

**Playhead**:
The visual marker and time-tracking line indicating the exact frame/second currently displayed in the video preview workspace or **Cinematic Hook Preview Modal**.
_Avoid_: Time bar, scrub line, cursor indicator

**Timeline Video Segment**:
An individual cut or trimmed slice of a Ready Clip positioned on the **Main Video** **Timeline Track** within the **Timeline Viewport**, mapping an edited timeline start interval (`start`, `duration`), source clip media offset (`mediaStart`) used to index pre-computed Face Tracking & Auto-Reframe keyframes, and per-segment audio level (`volume`, `0.0–1.0`, defaulting to `1.0` and inherited across splits).
_Avoid_: Video block, timeline chunk, split item, clip piece

**Timeline Audio Layer**:
An independent audio element (sound effect, background music, or custom intro audio in supported audio formats such as MP3, WAV, OGG, AAC, M4A, FLAC) positioned within the **Timeline Viewport** on an **Audio Track**, with per-item audio level (`volume`, `0.0–1.0`, defaulting to `1.0`), anchored to absolute global timeline seconds starting from the initial frame of the Cover Slide (`0.0s`) through video playback, persisting its absolute ruler timestamp across Cover Slide duration and toggle adjustments. Video container formats (such as MP4) are strictly disallowed on Audio Tracks.
_Avoid_: Audio clip, audio piece, intro sound, track item

**Timeline Text Layer**:
An independent styled text item positioned within the **Timeline Viewport** on a **Text Track**, displayed over the video frame during its active time interval and anchored to video-relative timeline coordinates following the Cover Slide Intro Zone.
_Avoid_: Timeline Text Overlay, text block, caption layer, text sticker

**Timeline Image Layer**:
An independent static raster image item (PNG, JPG/JPEG, or WebP) positioned within the **Timeline Viewport** on an **Image Track**, rendered above **Main Video** and strictly beneath Subtitles and **Timeline Text Layers** during its active time interval, supporting proportional placement, center-pivot rotation, and optional non-destructive rectangular cropping anchored to video-relative timeline coordinates following the Cover Slide Intro Zone.
_Avoid_: Image overlay, image sticker, picture clip, photo block

**Audio Library**:
The persistent workspace-wide catalog of creator-uploaded audio assets (sound effects, background music, and intro sounds) available across all Ready Clips, accessed via a contextual floating popover anchored above the Timeline Viewport toolbar for audio auditioning, uploading, and repeated insertion as Timeline Audio Layers.
_Avoid_: Sound bank, clip audio folder, media pool, local audio cache

**Image Library**:
The persistent workspace-wide catalog of creator-uploaded static raster image assets (PNG, JPG/JPEG, and WebP) available across all Ready Clips, accessed via a contextual floating popover anchored above the Timeline Viewport toolbar for browsing, uploading, and repeated insertion as **Timeline Image Layers**.
_Avoid_: Image bank, photo pool, picture cache, media gallery

**Timeline Magnetic Snapping**:
The dynamic, tolerance-based alignment mechanism within the Timeline Viewport that magnetically pulls dragging and resizing media boundaries to nearest ruler intervals, the Playhead, clip edges, and the Cover Slide transition boundary while preserving fluid, unconstrained positioning outside the snapping tolerance threshold.
_Avoid_: Grid lock, hard snap, timeline lock, magnetic grip

**Pipeline Progress Stepper**:
The framed analysis progress panel in the Home workspace tracking source video analysis across Ingestion, AI Analysis, and Visual Previews (or Cache Lookup as Stage 1 during cached video reanalysis or missing-hooks fallback), with overall and per-stage progress, ETA telemetry, and non-shifting AI Analysis retry status paired with a plain-language **Retry Trigger** history starting on the second attempt.
_Avoid_: Loading spinner, progress modal, analysis bar, bento stepper

**Retry Trigger**:
The plain-language cause recorded when an AI Analysis attempt fails with a transient error and triggers another try, surfaced as a per-attempt history starting on the second attempt alongside any **Thinking Level** step-down, timeout attempt cap, or temporary wait note without exposing raw error dumps.
_Avoid_: Retry dump, raw error tooltip, stack hint

**Pipeline Status Card**:
The media and configuration card within the Pipeline Progress Stepper displaying the active source video thumbnail, title, channel, duration, active **Prompt Template**, **Hook Discovery Model** (appending `· <Level>` inline when **Thinking Level** is explicitly overridden), and active **Transcription Engine** / **Transcription Engine Preset** (for clip transcription).
_Avoid_: Tech card, details box, status panel, debugger console

**Pipeline Error Card**:
The structured failure callout displayed in the Home workspace when a pipeline stage stops or when analysis is rejected before **Ingestion** starts (such as a missing or malformed Gemini API key), explicitly attributing the **Error Origin** (external AI provider, YouTube source download, local configuration, network, AI output, or ingestion pipeline) alongside a plain-language explanation, recovery hint, contextual actions, and collapsible raw technical details.
_Avoid_: Error pill, crash banner, raw exception dump

**Virality Rationale**:
The AI-generated contextual explanation justifying why a Hook has viral potential, highlighting narrative tension, emotional peaks, or audience hook moments.
_Avoid_: Hook reasoning, virality explanation, description, AI comment

**Face Tracking & Auto-Reframe**:
The intelligent visual tracking pipeline that dynamically crops and follows active speakers or salient subjects from horizontal 16:9 source footage into vertical 9:16 aspect ratio suitable for short-form video.
_Avoid_: Vertical crop, auto pan, smart crop, aspect reframing

**Stacked Multi-Speaker Reframe**:
The dynamic layout mode within the Face Tracking & Auto-Reframe pipeline that splits the vertical 9:16 canvas into stacked top and bottom viewports when two speakers are simultaneously visible in wide footage, framing the left speaker on top and the right speaker on bottom, and automatically reverting to single-speaker framing during solo shots.
_Avoid_: Split screen video, double crop, 2 face mode, dual vertical

**Face-Anchored Viewport Zoom**:
The scaling mechanism within Stacked Multi-Speaker Reframe that magnifies the video centered on each detected speaker's face coordinates, isolating tight single-speaker closeups and cropping out adjacent subjects in crowded or wide-angle footage.
_Avoid_: Digital zoom, scale slider, crop zoom, camera zoom

**Face-Relative Framing Offset**:
The dual-axis (horizontal and vertical) offset relative to detected speaker face coordinates inside **Stacked Multi-Speaker Reframe**, allowing horizontal composition adjustments at all zoom levels (including `1.0x`) and full safe-range vertical headroom adjustments above `1.0x` while preserving dynamic face tracking and preventing black voids.
_Avoid_: Zoom-relative framing offset, manual pan override, static crop position, pixel nudge

**Split Framing Mode**:
The dedicated on-canvas editing mode in the Studio Editor for adjusting clip-wide **Face-Anchored Viewport Zoom** and **Face-Relative Framing Offset** across **Stacked Multi-Speaker Reframe** panes using direct drag, scroll-wheel zoom, and an unscaled viewfinder HUD while making timeline overlays click-through.
_Avoid_: Split zoom sliders, hover framing toolbar, dual crop mode, split editor modal

**Gaming Framing Mode**:
The unified on-canvas editing mode in the Studio Editor for **Gaming Split**, combining live 9:16 layout framing (**Facecam Position**, split ratio, Facecam/Gameplay `Fill`/`Fit`, pan/vertical placement, and **Landscape Background Treatment** with direct seam and pane drag) and 16:9 source **Facecam Region** cropping under a single viewfinder HUD while making timeline overlays click-through.
_Avoid_: Gaming layout modal, gaming HUD, webcam layout editor, split framing mode

**Auto-Adaptive Subtitle Placement**:
The dynamic positioning mechanism that automatically anchors subtitles over the dividing seam in **Stacked Multi-Speaker Reframe** and **Gaming Split** (or centered in the vertical gap between frames when Gameplay is in `Fit` mode) to prevent speaker or gameplay occlusion, while returning to standard lower-third positioning in single-frame layouts, with manual override available in settings.
_Avoid_: Dynamic subtitles, floating text jump, split captions

**Subtitle Offset (Timing)**:
The millisecond adjustment applied to subtitle timestamps to synchronize caption visibility with spoken audio, defaulting to a 150ms lead time.
_Avoid_: Audio delay, subtitle delay, speech lag

**Subtitle Style Preset**:
A preconfigured collection of typography, color palette, Subtitle Animation, Subtitle Highlight Mode, stroke, and background treatments applied to subtitles for visual branding. Applying a preset is strictly isolated to these aesthetic properties and preserves Canvas Layout, Camera Framing, Subtitle Pacing, Subtitle Position, and Timing Offsets intact.
_Avoid_: Template, subtitle theme, font style, caption design

**Custom Subtitle Style**:
A Subtitle Style Preset whose aesthetic properties (such as typography, color palette, Subtitle Animation, Subtitle Highlight Mode, or stroke treatments) have been modified by the creator away from the preset's canonical definition. It is designated with a (Custom) indicator and immediately applied to the Preset Studio Viewport until reset by selecting a preset.
_Avoid_: User preset, modified theme, custom template, dirty preset

**Subtitle Animation**:
The chunk-level entrance and exit motion applied to a subtitle group on screen (`None`, `Pop`, `Slide`, `Fade`, `Bounce`, `Type`, or `Karaoke`). Choosing `None` renders stationary subtitles with no chunk motion while leaving Subtitle Highlight Mode independent.
_Avoid_: Highlight animation, text effect, word transition, caption motion

**Subtitle Highlight Mode**:
The per-word active-speech emphasis applied to the currently spoken word (`Color Swap`, `Scale Pulse`, `Underline`, `Box Highlight`, or `None`), operating independently of Subtitle Animation.
_Avoid_: Highlight animation, karaoke effect, active word style, emphasis animation

**Subtitle Visibility Toggle**:
The clip-level presentation control that enables creators to show or hide visual subtitles in both the Studio Editor preview and final rendered media without mutating or deleting underlying transcript timing or audio censorship boundaries.
_Avoid_: Mute subtitles, hide captions, delete transcript, subtitle disable

**Subtitle Pacing**:
The word grouping density configuration (1 Word, 3 Words, or 4 Words) dictating how many words appear concurrently on-screen during playback and export.
_Avoid_: Display mode, word density, text chunks, caption flow

**Default Style Settings**:
The persisted global user preference configuring the baseline **Video Layout Mode** (Vertical (9:16)), **Crop Mode** (Face Track), and subtitle typography applied to newly extracted or initialized clips.
_Avoid_: Global template, root config, editor defaults, initial layout preset

**Video Layout Mode**:
The clip-level framing presentation mode within the 9:16 vertical canvas: **Vertical (9:16)** fills the portrait frame via **Crop Mode**, **Landscape (Fit)** presents horizontal footage letterboxed inside the 9:16 canvas with **Landscape Background Treatment**, and **Gaming Split** stacks a **Facecam Region** and widescreen gameplay vertically.
_Avoid_: Aspect ratio toggle, canvas orientation, output format

**Gaming Split**:
A **Video Layout Mode** that stacks a creator's **Facecam Region** and widescreen gameplay vertically on the 9:16 canvas according to **Facecam Position** (`Top` or `Bottom`), with an adjustable vertical split ratio (controlling the Facecam height share) and independent `Fill` or `Fit` framing toggles for both frames (`Fill` center cover-crops the **Facecam Region** or horizontally pans gameplay; `Fit` displays the full uncropped frame over **Landscape Background Treatment**). When Gameplay is in `Fit` mode, both frames default to centered flush docking over a single full-canvas backdrop and can be moved independently along the vertical axis without overlapping.
_Avoid_: Streamer split, webcam layout, dual gaming view, top-bottom cam

**Facecam Position**:
The clip-level vertical placement of the Facecam pane inside **Gaming Split** (`Top` by default above gameplay, or `Bottom` below gameplay), preserving the Facecam pane's height share while moving the dividing seam and **Auto-Adaptive Subtitle Placement** with it.
_Avoid_: Swap panes, flipped split, inverted facecam, cam bottom toggle

**Facecam Region**:
The static rectangular crop area on a horizontal **Source Video** locating a streamer's webcam or corner overlay (boxed camera or green-screen), initially auto-detected once and interactively adjustable on the canvas, and persisted per **Source Video** so all **Ready Clips** from the same video inherit it.
_Avoid_: Webcam box, streamer crop, face box, PiP region

**Crop Mode**:
The vertical framing strategy active when **Video Layout Mode** is set to **Vertical (9:16)**, choosing between **Face Track** (automated **Face Tracking & Auto-Reframe**) and **Manual Pan** (a creator-fixed horizontal crop position across the source frame).
_Avoid_: Pan mode, camera tracking switch, reframe toggle

**Landscape Background Treatment**:
The visual presentation applied to the padding zones around horizontal footage in **Landscape (Fit)** or around uncropped `Fit` frames in **Gaming Split**, offering Solid Black or Blurred Video Fill with adjustable blur radius and dimming overlay (blurring the full source frame across the full canvas whenever Gameplay is `Fit` or in **Landscape (Fit)**, and strictly inside the **Facecam Region** behind a `Fit` Facecam pane when Gameplay is `Fill`).
_Avoid_: Background color, bar blur, letterbox style, pad blur.

**Platform Safe Zone Overlay**:
The realistic platform simulation layer (such as TikTok, Instagram Reels, or YouTube Shorts) rendered directly over the 1080x1920 canvas in Video Preview, reproducing native mobile UI elements (status bar, navigation header, interaction controls, creator metadata, and audio ticker) to verify visual occlusion, safe zone boundaries, and caption readability without modifying final rendered media.
_Avoid_: Deadzone box, safe zone grid, mock overlay, fake tiktok, watermarked player

**Canvas Snapping Guides**:
Transient visual alignment axes and safe zone boundary lines rendered dynamically during drag-and-drop manipulation of **Timeline Text Layers**, **Timeline Image Layers**, and Cover Slide text, magnetically snapping overlay coordinates to canvas centers and platform-safe margins to prevent UI occlusion.
_Avoid_: Static grid, magnet lines, drag ruler, alignment mesh

**Preset Studio Viewport**:
The cinematic live preview canvas within the active subtitle preset card and Preset Studio Modal that renders real-time typography, Subtitle Animation simulations (none, pop, bounce, karaoke, typewriter, slide-up, fade), Subtitle Highlight Mode effects, stroke, and background treatments against a dark studio backdrop simulating actual video output.
_Avoid_: Preview box, font tester, text demo

**Kinetic Word Sweep**:
The sequential highlighting simulation across subtitle words ('THAT' → 'WAS' → 'CRAZY') rendered within the Preset Studio Viewport over the active speech window, reproducing Remotion's word-by-word timestamp activation for all animation styles before holding on the final punch word.
_Avoid_: Static highlight, last-word emphasis, text glow loop

**Visual Cut Point**:
The exact timestamp or frame where a video camera angle or scene visually cuts between different shots.
_Avoid_: Scene jump, split boundary, edit splice

**Shot-Anchored Layout Snapping**:
The synchronization mechanism within Face Tracking & Auto-Reframe that locks layout switches between single-speaker and Stacked Multi-Speaker Reframe strictly to the nearest prior Visual Cut Point, eliminating transition delay and duplicate face artifacts.
_Avoid_: Cut backfill, frame snap, layout jump

**Compositor Engine**:
The unified single-decoder canvas presentation architecture that renders both interactive editor preview and headless MP4 export onto identical Canvas 2D surfaces per active **Timeline Video Segment**, guaranteeing exact frame-by-frame visual parity across **Face Tracking & Auto-Reframe**, **Stacked Multi-Speaker Reframe**, **Gaming Split**, and **Landscape Background Treatment**.
_Avoid_: Dual player mode, render switch, canvas exporter, dual offthread viewports

**Preview Projection**:
The live, incremental subset of a Clip Session projected onto the editor preview player—comprising active video segments, audio layers, and **Timeline Image Layers**, per-item video/audio volumes and **Main Video** mute state, subtitle words and styling, framing keyframes, censorship boundaries, and cover timing while excluding text overlays rendered directly on the interactive editor canvas.
_Avoid_: Playback snapshot, Remotion bridge, playback coordinator, preview sync

**Render Composition**:
The immutable, self-contained specification DTO containing complete visual layout, multi-track timeline items, typography, audio levels, and frame bounds passed across the Remotion engine seam to execute headless MP4 video rendering without coupling to data repositories or disk assets.
_Avoid_: Render job dict, composition settings, render options, export config

**Rendered Clip Preview Canvas**:
The presentation viewport layer in Video Preview displaying the final rendered MP4 export with playback controls, file actions, and editor-return capabilities, isolating the active editor session by dimming and disabling the timeline, settings sidebar, action rail, and hooks audit panel while preserving global navigation.
_Avoid_: Export modal, output video popup, finish screen preview

**Studio Playback Control Deck**:
The matte glassmorphic floating control capsule shared across the **Rendered Clip Preview Canvas** and the **Cinematic Hook Preview Modal**, providing clean scrub timeline manipulation (scoped to the active **Hook** window in modal preview), duration readout, audio mute states, keyboard transport shortcuts, and cinematic auto-hiding without glow effects or monospace typography.
_Avoid_: Video bar, player buttons, footer controls, preview scrub strip

**Render Output Explorer Reveal**:
The cross-platform operating system integration service in the backend that opens the host file manager (macOS Finder, Windows File Explorer, or Linux file manager) and selects the specific exported MP4 file on disk.
_Avoid_: Folder opener, open directory, file link, disk browser

**Word-Level Audio Censorship**:
The surgical audio alteration feature that mutes or replaces specific spoken words with bleep audio presets at millisecond precision without cutting or shifting video timeline frames.
_Avoid_: Audio bleep, profanity filter, censor cut, voice mute

**Acoustic Word Map**:
The immutable, word-level audio alignment map produced directly from speech transcription that acts as the single source of truth for audio censorship boundaries, completely decoupled from visual subtitle chunking.
_Avoid_: Subtitle words, transcript cache, word timing list

**Remediated Violation**:
A sensitive speech violation that has been neutralized through both visual subtitle masking and active Word-Level Audio Censorship, restoring the Content Safety Score to safe without removing timeline censorship boundaries.
_Avoid_: Fixed flag, ignored warning, masked audit

**Safety Filter Scope**:
The keyword detection threshold (`Strict`, `Standard`, `Custom Only`) that determines which sensitive words and profanities are flagged from transcripts, strictly decoupled from remediation actions (subtitle masking and audio bleeping).
_Avoid_: Safety sensitivity, censor level, sensitivity mode, manual mode

**Content Safety Configuration Modal**:
The modal dialog (`BlacklistSettings.vue`) orchestrating detection thresholds, censoring styles, and dictionary terms. Structured as a thin modal coordinator delegating across four focused pane modules (`SafetyGeneralPane`, `SafetyCategoriesPane`, `SafetyBlacklistPane`, `SafetyWhitelistPane`), isolating audio preview playback, platform category policies, and lexical parsing into testable units.
_Avoid_: Blacklist popup, censor dialog, safety modal monolith

**Prompt Templates**:
The dedicated template workspace in Yonru Clip (`/prompts`) for browsing read-only **Prompt Presets** and organizing, creating, and editing **Custom Prompt Templates** inside single-level **Prompt Folders**.
_Avoid_: Prompt settings, AI config, template screen

**Prompt Folder**:
A single-level container organizing hook detection templates in **Prompt Templates** (`/prompts`) and template pickers, either the pinned read-only `Presets` system folder or a user-created custom folder.
_Avoid_: Prompt group, prompt category, template directory

**Prompt Preset**:
One of Yonru's built-in, read-only hook detection archetypes housed in the pinned `Presets` **Prompt Folder** and scoped by **Content Mode**—five for `Podcast / Talk` (`Virality`, `Funny & Relatable`, `Educational & Debunk`, `Story & Deep Talk`, `Hot Takes`) and four for `Gaming` (`All Highlights`, `Clutch & Big Plays`, `Funny & Fails`, `Rage & Reactions`)—inspectable in **Prompt Templates** and duplicatable into a custom folder.
_Avoid_: Smart Preset, Smart Intent Preset, built-in template

**Custom Prompt Template**:
A creator-authored hook detection template that always belongs to a user-created **Prompt Folder** and can be run in any **Content Mode**.
_Avoid_: Loose template, unfiled prompt, custom preset

**Prompt Description**:
A short, single-paragraph, creator-written summary explaining when to choose a **Prompt Template** across pickers, lists, and the **Command Palette**. Strictly human-facing metadata for browsing and searching, never sent to the **Hook Discovery Engine**.
_Avoid_: Suitable for, category tags, prompt tags, template note

**Hook Results Gallery**:
The responsive grid workspace displaying AI-curated Hook cards sorted by virality score, with category filters, thumbnail previews, and transcript quotes or moment summaries with **Discovery Signals** badges.
_Avoid_: Hook list, results screen, card grid, clip browser

**Hook Result Card**:
An interactive media card in the **Hook Results Gallery** presenting a discovered or saved **Hook** with its virality score, time range, bookmark toggle, and preview image, preferring a matching **Ready Clip**'s 1080p **Clip Thumbnail** over the **Hook Thumbnail**.
_Avoid_: Generated hook card, hook tile, result box

**Cinematic Hook Preview Modal**:
The focused inspection dialog providing synchronized video playback, modal-local draft start/end timestamp adjustments (discarded on close until confirmed to open in the Studio Editor, with inline footer confirmation before replacing an existing **Ready Clip**), transcript excerpts, and the AI Virality Rationale breakdown before opening a clip in the Studio Editor.
_Avoid_: Video preview popup, hook detail modal, player dialog

**Streamed Hook Preview**:
The ad-free up-to-1080p HD preview stream played inside the **Cinematic Hook Preview Modal** under the **Studio Playback Control Deck**, backed by the **Preview Stream Cache** without writing full source video files to disk, and transparently falling back to local footage when a legacy full **Source Video** exists.
_Avoid_: YouTube iframe, embedded player, 360p preview, 720p preview, preview.mp4

**Preview Stream Cache**:
The temporary, size-bounded local store of streamed video/audio ranges captured during **Streamed Hook Preview** and temporary low-bitrate audio fetched for **Gaming** discovery, reused across reanalysis and **Ready Clip** creation without storing full source video files permanently. Distinct from a full local **Source Video**.
_Avoid_: Full video cache, full.mp4, preview.mp4, raw download cache

**Two-Tier Hook Timing Slider**:
The dual-scale timeline control within the **Cinematic Hook Preview Modal** comprising a macro source video overview bar that pans the zoomed viewport without interrupting **Streamed Hook Preview** playback, and an expanded micro context window (with whole-second `1s` boundary snapping, commit-on-release boundary adjustment that preserves the **Playhead** on end changes, and off-screen boundary indicators with re-centering) for precise **Hook** adjustment without handle collision.
_Avoid_: Dual slider, time scrub, range picker, clip trimmer

**Cached Video Library**:
The local storage repository and grid interface showcasing previously ingested and processed source videos for reanalysis, instant **Load Hooks** access, or local management without re-downloading.
_Avoid_: Download history, video cache list, saved files, Load Cache Hooks, Open Hooks

**Last Analyzed**:
The timestamp of a **Source Video / Cached Video**'s most recent successful AI hook discovery run (initial analysis, reanalysis, or missing-hooks fallback) that saved hooks. **Load Hooks**, manual hook edits, background **Hook Thumbnail** upgrades, and failed or empty runs never update it.
_Avoid_: File modified time, last opened, last viewed

**Editor Transition Overlay**:
The transient full-screen loading state displayed while preparing media assets, timeline tracks, and studio components when transitioning from the Home workspace to the Studio Editor.
_Avoid_: Loading screen, wait modal, editor spinner, cinematic loading overlay

**Clip Preparation Overlay**:
The workspace overlay in the Studio Editor displayed while a selected **Hook** is prepared as an editable **Ready Clip**, tracking progress through **Fetch**, **Transcribe**, and **Ready** stages with live fetch progress and ETA (or **Cut**, **Transcribe**, and **Ready** when slicing a legacy local source video).
_Avoid_: Pipeline loading overlay, cut modal, extraction spinner

**Clip Switch Transition**:
The brief frosted dark curtain and minimal Brand Gold spinner scoped strictly to the Video Preview canvas when switching between already-rendered Ready Clips inside the Studio Editor, bridging playback handoff until the target clip's first frame is ready.
_Avoid_: Clip loading overlay, cutting overlay, switch spinner

**Render Progress Overlay**:
The workspace overlay in the Studio Editor displayed during video export, tracking Bundle, Render, and Encode progress, live frame telemetry, completion actions, and error recovery.
_Avoid_: Remotion rendering overlay, export loading screen, render popup

**Application Toast**:
The global transient notification banner anchored at the bottom-center viewport that communicates non-blocking asynchronous feedback (such as save confirmations, clipboard actions, and runtime errors) without interrupting creator editing workflows.
_Avoid_: Alert popup, notification snackbar, floating banner, center toast

**Media Transcoder Engine**:
The unified backend media processing module responsible for isolated subprocess execution of FFmpeg and ffprobe, media duration and dimension probing, single-frame and batched parallel millisecond-clamped frame extraction for Clip Thumbnails, Hook thumbnails, and Cover Slides, audio track extraction, and video segment slicing.
_Avoid_: Video tool, ffmpeg wrapper, transcode script, media converter

**Hook Discovery Engine**:
The unified backend module responsible for AI-assisted hook detection across **Content Modes**—from speech transcripts in `Podcast / Talk` and fused **Discovery Signals** in `Gaming`—along with prompt orchestration, virality scoring, boundary and duration sanitization, cached hook loading, hook thumbnail preparation, and hook cache lifecycle management.
_Avoid_: Hook script, AI helper, hook fetcher, virality detector

**Content Mode**:
A top-level source analysis classification (`Podcast / Talk` or `Gaming`) chosen per analysis run that selects default duration bounds, built-in **Prompt Presets**, **Discovery Signals**, and initial clip framing behavior.
_Avoid_: Video type, genre switch, analysis profile, clip mode

**Discovery Signals**:
The combined non-speech and speech cues—such as local audio energy peaks, YouTube Most Replayed heatmaps, chapter boundaries, speech transcripts, and targeted multimodal peeks—used by the **Hook Discovery Engine** to locate candidate **Hooks** in **Gaming** content even when captions are sparse or missing.
_Avoid_: Telemetry markers, hype hints, raw audio stats, signal dump

**Hook Discovery Model**:
The curated GenAI model selected for AI-assisted transcript hook discovery and **API Key Connection Check**, grouped into free-tier-available models—defaulting to **Gemini Helium** (`gemini-helium`) alongside optional **Gemini 4 Hydrogen** (`gemini-4-hydrogen`) and 3.x models (`gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-3.5-flash-lite`)—and paid-only Gemini 4 models (`gemini-4-carbon`, `gemini-4-neon`), tagged with a provider identifier for future multi-provider expansion.
_Avoid_: Hook analysis model, AI model, Gemini tier

**Thinking Level**:
The model-aware reasoning control in Settings (`Auto` default plus the active **Hook Discovery Model**'s native levels: `Minimal`, `Low`, `Medium`, `High`) that auto-scales Gemini HTTP timeouts (`120s` for `Minimal`/`Low`, `120s` standard / `180s` flagship for `Auto`/`Medium`, `240s` standard / `300s` flagship for `High`) and governs timeout retry behavior (`Auto` steps down once to `Low`; explicit `Minimal`, `Low`, and `Medium` retry once at the chosen level; explicit `High` fails fast after one full attempt with a recovery hint).
_Avoid_: Thinking mode, reasoning depth, reasoning effort, thinking budget

**API Key Connection Check**:
The zero-quota credential and model-availability check in Settings that confirms an API key can authenticate and access the selected **Hook Discovery Model** without sending a prompt or consuming generation quota.
_Avoid_: Live ping, quota check, prompt probe, generation test

**Asset Repository**:
The backend data access module strictly responsible for ingesting, persisting source media specifications alongside source metadata, preparing source thumbnails during ingestion, and serving cached Source Video queries from disk without mutating or transcoding media on read paths. It does not perform clip cutting, clip manifest serialization, or clip audio extraction.
_Avoid_: Clip repository, media manager, unified asset store

**Clip Session**:
The complete, clip-scoped editing state for a Ready Clip, comprising its transcript, style settings, multi-track timeline, undo/redo history, cover slide configuration, auto-reframe crop map, and media asset references.
_Avoid_: Clip bundle, clip assets, project state, editor payload

**Clip Session Store**:
The backend aggregate store responsible for cutting Ready Clips from source video intervals, extracting clip audio and thumbnails, inspecting clip folders while preserving validly transcribed zero-speech transcripts alongside removing corrupt or unreadable ones, persisting fingerprinted clip `media_specs.json` metadata to skip repeat `ffprobe` scans, managing individual clip session manifests (transcripts, style settings, timeline tracks, undo/redo history, and cover slide configuration), and initializing clip framing—running `ensure_crop_map` for podcast **Face Tracking & Auto-Reframe** (per [ADR-0008](docs/adr/0008-precomputed-auto-reframe-and-default-face-tracking.md)) or initializing **Gaming Split** from the source **Facecam Region** (per [ADR-0052](docs/adr/0052-gaming-split-layout-and-source-facecam-region.md)).
_Avoid_: Asset repository, clip manager, clip file handler

**Home Settings & Preference Panes**:
The modular configuration workspace (`HomeSettings`) and dedicated preference pane components (`GeminiKeysPane`, `TranscriptionEnginePane`, `YouTubeCookiesPane`, `SystemEnvironmentPane`) responsible for **Hook Discovery Model** and **Thinking Level** selection and API failover key pools, **Transcription Engine** and **Transcription Engine Preset** selection, optional YouTube authentication cookies, and required local system tools and binary paths (FFmpeg, Node.js, Python environment, and the **Video Exporter Browser**).
_Avoid_: Settings modal, monolith config, options tab

**Unified Launcher**:
The self-healing cross-platform bootstrap orchestrator (`run.py`) responsible for preparing runtimes, validating dependencies, executing port sweeps, managing service processes, and automatically opening creator access in the browser upon service readiness.
_Avoid_: Startup script, run script, dev runner, bootstrapper

**Desktop Launcher**:
An OS-specific double-clickable entrypoint in the repository root (`yonru-clip_windows.bat`, `yonru-clip_macos.command`, `yonru-clip_linux.sh`) that starts the **Unified Launcher** exclusively in production mode without requiring terminal commands.
_Avoid_: Startup script, shortcut file, app launcher, boot script

**Launcher Setup Screen**:
The non-scrolling terminal progress display shown by the **Unified Launcher** while verifying requirements, preparing runtimes and assets, running a **Self-Update**, or starting services, tracking active stage progress, elapsed time, and sticky warnings while capturing technical logs to disk.
_Avoid_: Install screen, CLI spinner, boot progress bar, setup console

**Launcher Ready Dashboard**:
The pinned terminal summary shown by the **Unified Launcher** once Yonru Clip is ready, keeping the studio URL, **Installed Version**, and any active sticky environment warnings visible above a live rolling server log pane while saving full logs to disk.
_Avoid_: Startup banner, ready prompt, status box, terminal splash

**Launcher Instance Record**:
The per-workspace session file maintained by the **Unified Launcher** recording the active supervisor, backend process, listening port, workspace identity, and launch mode so duplicate launches can safely hand off to a running Studio or verify ownership before terminating unresponsive listeners.
_Avoid_: PID file, lock file, port cache, session marker

**Video Exporter Browser**:
The locally cached Chromium headless shell managed for Remotion video rendering, verified by the **Unified Launcher** and surfaced with one-click download recovery in Settings -> System.
_Avoid_: Headless chrome, Remotion browser cache, chromium binary, export browser

**Learn View**:
The dedicated in-app learning workspace (`/learn`) featuring embedded YouTube video tutorials and workflow walkthroughs for Yonru Clip.
_Avoid_: Docs page, documentation tab, help center, user manual

**Changelog View**:
The dedicated release notes workspace displaying chronological version milestones, combining local **Installed Version** release documents with any newer **Available Update** releases published on GitHub.
_Avoid_: Commit log, update history, version list, release modal

**Release Card**:
The collapsible version entry in the **Changelog View** presenting a single release's borderless version metadata, a darker title header band with expand and collapse controls, and its structured release notes body. Newer releases and any **Available Update** start expanded while older releases start collapsed to a faded preview.
_Avoid_: Version box, changelog item, update card, release accordion

**Release Index**:
The sticky table-of-contents navigation in the **Changelog View** listing available release tags in chronological order with scroll-synced active tracking, quick jump-to-release auto-expansion, and a global expand-all or collapse-all control.
_Avoid_: Version sidebar, tag bar, sticky TOC, anchor menu

**Installed Version**:
The synchronized semantic version currently running in the creator's local workspace, displayed in the sidebar footer and marked as installed in the **Changelog View**.
_Avoid_: Local tag, build number, app version, current tag

**Available Update**:
A published stable GitHub Release whose semantic version is strictly newer than the **Installed Version**, surfaced in the **Changelog View** and signaled in the sidebar without modifying local files.
_Avoid_: Pending patch, remote tag, GitHub commit, auto-update

**Self-Update**:
The creator-initiated local upgrade workflow in the **Changelog View** that upgrades a **Git Workspace** via tag-pinned fast-forward or a **Release Archive Workspace** via official GitHub release ZIP sync, refreshes dependencies and builds, and restarts **Unified Launcher** services while preserving local user data.
_Avoid_: Auto-update, silent patch, git pull sync, hot reload

**Git Workspace**:
A local Yonru Clip installation cloned with Git (identified by a root `.git` directory or gitfile) whose tracked application code updates through tag-pinned Git fast-forward merges (`refs/tags/vX.Y.Z`).
_Avoid_: Source checkout, tracked repo, git install

**Release Archive Workspace**:
A local Yonru Clip installation extracted from an official GitHub release ZIP without a `.git` folder, updated in place by syncing official release archives while protecting user settings, prompts, cached media, and local virtual environments.
_Avoid_: Zip install, raw folder, non-git copy, tarball install
