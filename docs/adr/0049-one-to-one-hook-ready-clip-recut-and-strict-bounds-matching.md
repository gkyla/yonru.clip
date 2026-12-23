---
status: accepted
---

# One-to-One Hook to Ready Clip Re-Cut and Strict Cut-Bounds Matching

When a creator adjusted the start or end timestamps of a Hook that already had a Ready Clip inside the Cinematic Hook Preview Modal, Yonru silently reused the old clip because modal edits stayed in memory only and `HookClipMatcher` matched clips loosely (`±1.5s` tolerance, `≥80%` overlap, and theme-slug substring fallback regardless of timestamps). We decided to enforce a strict 1:1 relationship between a Hook and its Ready Clip: adjusting bounds on a Ready Hook replaces the existing Ready Clip atomically only after the new extraction, transcription, and crop map succeed, persists the adjusted bounds alongside `originalStart` and `originalEnd` across both `hooks.json` and `saved_hooks.json`, starts the replaced clip from a fresh default Clip Session, and tightens both frontend (`HookClipMatcher`) and backend (`_find_ready_clip_hook_spans`) matching to exact derived cut bounds (`floor(start - buffer)` / `floor(start)` and `ceil(end)`).

## Considered Options

- **Keep multiple Ready Clip versions per Hook**: Rejected because `ReadyClipCard` does not display timestamps, creating duplicate cards with identical titles in the Ready Clips Library.
- **Keep fuzzy tolerance, overlap, or theme-slug matching**: Rejected because even a 1-second timestamp edit or theme-slug collision caused the app to load the stale Ready Clip instead of re-cutting.
- **Delete the old Ready Clip before fetching/cutting the new one**: Rejected because a network error, quota error, or cancellation would destroy the creator's working clip and edits.
- **Carry over style or cover settings onto the replaced clip**: Rejected because timestamp changes shift transcript offsets and framing; starting from Default Style Settings avoids stale overlays and timing drift.

## Consequences

- Modal timing adjustments remain a local draft until the creator confirms opening in the Studio Editor; closing the modal discards uncommitted edits and leaves the Hook and its `Ready` badge intact.
- When a Ready Hook's draft cut bounds differ from its existing Ready Clip, the modal switches its primary CTA to **Re-fetch & Open Editor** (streamed sources) or **Re-cut & Open Editor** (legacy local `full.mp4`) and displays an inline footer confirmation before replacing the clip.
- Pre-existing custom-trimmed Ready Clips from earlier sessions remain intact and openable from the Ready Clips Library without falsely attaching `Ready` badges to mismatched Hook Result Cards.
- Because `ClipSessionStore.delete_clip_with_job` derives a job ID from `{folder}_{clip_id}`, replacement passes `exclude_job_id=job_id` so the active extraction job is never deleted when cleaning up the superseded clip.
- Entry-point re-cutting is scoped to the Cinematic Hook Preview Modal on Home; in-editor re-cutting is out of scope for this decision.
