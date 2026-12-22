# 0048. Prompt Folders and Read-Only Presets

Date: 2026-12-21

## Status

Accepted

## Context

Yonru Clip previously kept its five built-in hook detection presets hardcoded separately across backend prompt assembly and three inconsistent frontend label lists, while creator-authored templates lived in a flat array inside `backend/prompts/prompt.json` (seeded from personal sample templates in `prompt.example.json`). Creators could not browse built-in presets in `/prompts`, organize custom templates into folders, require new prompts to be placed in a folder, or move templates between folders. At the same time, `.gitignore` and `self_update_service.py` specifically protect `backend/prompts/prompt.json` across Git and Release Archive updates.

## Decision

1. **Single Version 2 Store (`backend/prompts/prompt.json`)**: Store user-created **Prompt Folders** and **Custom Prompt Templates** together in a versioned JSON envelope (`{ "version": 2, "folders": [...], "prompts": [...] }`). Folders use stable UUIDs so renaming a folder never rewrites template references, and every custom prompt references an existing folder by `folderId`.
2. **Legacy Migration & Clean Fresh Installs**: Loading a legacy flat array (or single dict) automatically migrates existing prompts into a regular custom folder named `General` atomically on disk while stripping legacy `suitableFor` fields. Fresh installs with no `prompt.json` start empty with only the pinned `Presets` folder and no pre-seeded custom templates.
3. **Code-Defined Read-Only Prompt Presets**: Define the five canonical English **Prompt Presets** (`auto` / Virality, `humor` / Funny & Relatable, `educational` / Educational & Debunk, `storytelling` / Story & Deep Talk, `debate` / Hot Takes) in `ModularCompositePromptBuilder` as the single source of truth. Serve them read-only under the pinned `Presets` folder, reject mutations or deletions of preset IDs in the repository and API, and support copying them into a custom folder via an unsaved duplicate draft.
4. **Single-Level Folder Ownership**: Support one level of custom folders only (no nesting), with trimmed 1 to 40 character case-insensitive unique names and `Presets` reserved.

## Considered Options

- **Filesystem subdirectories per folder**: Rejected because `.gitignore` and `self_update_service.py` exemptions, backups, and archive upgrades are centered on `backend/prompts/prompt.json`.
- **Copying built-in presets into `prompt.json`**: Rejected because future preset updates in code would drift from user files and blur the boundary between immutable system presets and editable creator templates.

## Consequences

- Existing user prompt data stays protected by self-update without expanding update-service path rules.
- All frontend pickers (`UnifiedAnalyzerPanel`, `ReanalyzeModal`, `CommandPaletteModal`, `PipelineProgressStepper`) and `/prompts` consume one canonical backend preset catalog, eliminating label drift.
- Legacy installations retain all existing templates immediately inside a renamable, deletable `General` folder.
