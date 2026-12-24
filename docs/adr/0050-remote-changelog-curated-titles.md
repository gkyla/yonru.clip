# 0050. Remote Changelog Curated Titles

Date: 2026-12-24

## Status

Accepted

## Context

Under [ADR 0025](0025-content-driven-changelog-and-unified-semver.md), each Yonru Clip release stores a curated `title:` in the YAML frontmatter of `frontend/content/changelog/<version>.md` (for example, `"Self-Update TLS Fix"`).

However, when the **Changelog View** checks GitHub for an **Available Update**, `ReleaseService` (`backend/core/release_service.py`) only reads the GitHub Releases API payload (`name` and `tag_name`). If a GitHub Release is intentionally titled with its bare tag name (for example, `"v0.7.1"`), the **Release Card** header displays `"v0.7.1"` instead of the curated release title.

## Decision

1. **Keep GitHub Release titles independent**: Release managers may keep GitHub Release titles as bare version tags (`vX.Y.Z`) without embedding extra metadata in the release body.
2. **Backend curated title lookup in `ReleaseService`**:
   - Only for stable releases strictly newer than `current_version` whose GitHub Release `name` is blank or parses as the bare release version/tag (`_is_bare_version_title`), fetch `https://raw.githubusercontent.com/{repo}/{tag_name}/frontend/content/changelog/{version}.md`.
   - Extract the single-line `title:` scalar from leading `--- ... ---` YAML frontmatter using standard-library parsing (no `PyYAML` dependency), supporting single-quoted (`''` escaped), double-quoted, unquoted values, and trailing inline `#` comments.
   - Enrich **`title` only**; keep the GitHub Release `body` unchanged.
   - Reuse the `certifi` CA bundle fallback from `self_update_service` when `httpx` hits an `ssl.SSLCertVerificationError`, retrying once so both the Releases API and raw changelog fetches succeed.
3. **Precedence and silent fallback**:
   - A descriptive custom GitHub Release `name` always takes precedence and skips the raw fetch.
   - Missing files (`404`), malformed frontmatter, or network/HTTP errors silently fall back to GitHub's `name`/`tag_name` and never mark `/api/releases` as offline or stale.
4. **Caching and retry**:
   - Enriched titles are stored inside the existing in-memory and disk cache (6-hour TTL).
   - Normal TTL hits and background `304 Not Modified` revalidations reuse cached titles. Explicit `force=True` refreshes retry unresolved bare-tag titles on newer releases even when GitHub returns `304 Not Modified`.
5. **No frontend changes**: `useReleaseUpdates`, `useChangelog`, and `ChangelogReleaseCard` continue consuming `release.title` as returned by `/api/releases`.

## Consequences

- Future **Available Update** cards automatically display the curated title from `frontend/content/changelog/<version>.md` while GitHub Releases stay titled `vX.Y.Z`.
- Already-installed older versions (such as `v0.6.0` through `v0.7.1`) do not run this code yet, so they continue reading GitHub's `name` until upgraded to a release that includes this change.
- Fetching raw markdown adds at most one small `raw.githubusercontent.com` request per newer bare-titled release on cache misses or forced refreshes, independent of GitHub's REST API rate limit.
