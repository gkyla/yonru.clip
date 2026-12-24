import asyncio
import json
import os
import re
import ssl
import time
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Optional, Tuple
from urllib.parse import urlparse
import httpx


_SEMVER_RE = re.compile(r"^[vV]?(\d+)\.(\d+)\.(\d+)$")
_FRONTMATTER_RE = re.compile(r"\A---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|\Z)", re.DOTALL)
_TITLE_LINE_RE = re.compile(r"^title:[ \t]*(.+?)[ \t]*$", re.MULTILINE)


def parse_semver(tag: str) -> Optional[Tuple[int, int, int]]:
    """Parse a strict X.Y.Z semantic version string (with optional leading 'v')."""
    if not isinstance(tag, str):
        return None
    match = _SEMVER_RE.match(tag.strip())
    if not match:
        return None
    return (int(match.group(1)), int(match.group(2)), int(match.group(3)))


def _is_bare_version_title(title: str, tag_name: str, parsed_version: Tuple[int, int, int]) -> bool:
    """Return True when a GitHub Release name is blank or only repeats the version/tag."""
    cleaned = title.strip()
    if not cleaned:
        return True
    if tag_name and cleaned.lower() == tag_name.strip().lower():
        return True
    return parse_semver(cleaned) == parsed_version


def _is_httpx_ssl_cert_error(exc: BaseException) -> bool:
    """Return True when exc wraps an SSL certificate verification error."""
    seen = set()
    cur: Optional[BaseException] = exc
    while cur is not None and id(cur) not in seen:
        seen.add(id(cur))
        if isinstance(cur, ssl.SSLCertVerificationError):
            return True
        cur = cur.__cause__ or cur.__context__
    return False


def _default_ca_bundle() -> Optional[str]:
    from core.self_update_service import _resolve_backend_ca_bundle

    return _resolve_backend_ca_bundle()


def _extract_frontmatter_title(markdown: str) -> Optional[str]:
    """Extract a single-line curated title from leading YAML frontmatter."""
    if not isinstance(markdown, str):
        return None
    fm_match = _FRONTMATTER_RE.match(markdown)
    if not fm_match:
        return None
    title_match = _TITLE_LINE_RE.search(fm_match.group(1))
    if not title_match:
        return None
    raw_value = title_match.group(1).strip()
    if not raw_value:
        return None

    if raw_value[0] == "'":
        sq_match = re.match(r"^'((?:[^']|'')*)'(?:\s+#.*)?$", raw_value)
        if not sq_match:
            return None
        value = sq_match.group(1).replace("''", "'")
    elif raw_value[0] == '"':
        dq_match = re.match(r'^("(?:\\.|[^"\\])*")(?:\s+#.*)?$', raw_value)
        if not dq_match:
            return None
        try:
            decoded = json.loads(dq_match.group(1))
        except ValueError:
            return None
        if not isinstance(decoded, str):
            return None
        value = decoded
    else:
        uncommented = re.split(r"\s+#", raw_value, maxsplit=1)[0].strip()
        if not uncommented or uncommented in ("|", ">", "|-", ">-", "|+", ">+"):
            return None
        if uncommented[0] in ("|", ">", "[", "{", "*", "&", "!"):
            return None
        value = uncommented

    if "\n" in value or "\r" in value:
        return None
    cleaned = value.strip()
    return cleaned or None


def _normalize_date(raw_date: Optional[str]) -> str:
    if not raw_date or not isinstance(raw_date, str):
        return ""
    return raw_date[:10] if len(raw_date) >= 10 else raw_date


def _sanitize_github_url(raw_url: Optional[str], repo: str, tag_name: str) -> str:
    fallback = f"https://github.com/{repo}/releases/tag/{tag_name}"
    if not isinstance(raw_url, str):
        return fallback
    trimmed = raw_url.strip()
    parsed = urlparse(trimmed)
    if parsed.scheme in ("https", "http") and bool(parsed.netloc):
        return trimmed
    return fallback


class ReleaseService:
    """Fetches, filters, and caches stable GitHub Releases with ETag and offline fallback."""

    def __init__(
        self,
        current_version: str,
        repo: str = "gkyla/yonru.clip",
        cache_path: Optional[str] = None,
        ttl_seconds: int = 21600,
        transport: Optional[httpx.AsyncBaseTransport] = None,
        timeout: float = 5.0,
        clock: Optional[Callable[[], float]] = None,
        ca_bundle_resolver: Optional[Callable[[], Optional[str]]] = None,
    ):
        self.current_version = current_version.lstrip("vV")
        self.repo = repo
        self.cache_path = cache_path
        self.ttl_seconds = ttl_seconds
        self.transport = transport
        self.timeout = timeout
        self._clock = clock or time.time
        self._ca_bundle_resolver = ca_bundle_resolver or _default_ca_bundle
        self._lock = asyncio.Lock()
        self._cache: Optional[Dict[str, Any]] = None

    def _load_cache(self) -> Optional[Dict[str, Any]]:
        if self._cache is not None:
            return self._cache
        if not self.cache_path or not os.path.isfile(self.cache_path):
            return None
        try:
            with open(self.cache_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict) and isinstance(data.get("releases"), list):
                self._cache = {
                    "etag": data.get("etag"),
                    "fetched_at": float(data.get("fetched_at") or 0.0),
                    "releases": data["releases"],
                }
                return self._cache
        except Exception:
            return None
        return None

    def _save_cache(self, etag: Optional[str], fetched_at: float, releases: List[Dict[str, Any]]) -> None:
        self._cache = {
            "etag": etag,
            "fetched_at": fetched_at,
            "releases": releases,
        }
        if not self.cache_path:
            return
        cache_dir = os.path.dirname(os.path.abspath(self.cache_path))
        os.makedirs(cache_dir, exist_ok=True)
        tmp_path = f"{self.cache_path}.tmp"
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(self._cache, f)
        os.replace(tmp_path, self.cache_path)

    def _build_response(
        self,
        releases: List[Dict[str, Any]],
        fetched_at: Optional[float],
        *,
        cached: bool,
        stale: bool,
        offline: bool,
        error: Optional[str] = None,
    ) -> Dict[str, Any]:
        fetched_iso = (
            datetime.fromtimestamp(fetched_at, tz=timezone.utc).isoformat()
            if fetched_at is not None and fetched_at > 0
            else None
        )
        return {
            "currentVersion": self.current_version,
            "releases": releases,
            "cached": cached,
            "stale": stale,
            "offline": offline,
            "fetchedAt": fetched_iso,
            "error": error,
        }

    def _normalize_releases(self, items: Any) -> List[Dict[str, Any]]:
        if not isinstance(items, list):
            return []

        normalized: List[Tuple[Tuple[int, int, int], Dict[str, Any]]] = []
        for item in items:
            if not isinstance(item, dict):
                continue
            if item.get("draft") or item.get("prerelease"):
                continue

            tag_name = str(item.get("tag_name") or "").strip()
            parsed = parse_semver(tag_name)
            if parsed is None:
                continue

            version_str = f"{parsed[0]}.{parsed[1]}.{parsed[2]}"
            title = str(item.get("name") or "").strip() or tag_name or f"v{version_str}"
            published_at = item.get("published_at") or item.get("created_at") or ""

            normalized.append(
                (
                    parsed,
                    {
                        "version": version_str,
                        "tagName": tag_name,
                        "title": title,
                        "date": _normalize_date(published_at),
                        "publishedAt": published_at,
                        "body": str(item.get("body") or ""),
                        "githubReleaseUrl": _sanitize_github_url(
                            item.get("html_url"), self.repo, tag_name
                        ),
                    },
                )
            )

        normalized.sort(key=lambda pair: pair[0], reverse=True)
        return [entry for _, entry in normalized]

    def _user_agent(self) -> str:
        return f"yonru-clip/{self.current_version}"

    async def _fetch_curated_title(
        self,
        client: httpx.AsyncClient,
        tag_name: str,
        version_str: str,
    ) -> Optional[str]:
        if parse_semver(tag_name) is None or parse_semver(version_str) is None:
            return None
        url = (
            f"https://raw.githubusercontent.com/{self.repo}/{tag_name}"
            f"/frontend/content/changelog/{version_str}.md"
        )
        try:
            response = await client.get(url, headers={"User-Agent": self._user_agent()})
            if response.status_code != 200:
                return None
            return _extract_frontmatter_title(response.text)
        except (httpx.HTTPError, ValueError, OSError):
            return None

    async def _enrich_curated_titles(
        self,
        client: httpx.AsyncClient,
        releases: List[Dict[str, Any]],
    ) -> None:
        """Replace bare version titles on newer releases with curated changelog titles."""
        current_parsed = parse_semver(self.current_version)
        if current_parsed is None:
            return

        candidates: List[Tuple[Dict[str, Any], str, str]] = []
        for entry in releases:
            version_str = str(entry.get("version") or "")
            tag_name = str(entry.get("tagName") or f"v{version_str}")
            parsed = parse_semver(version_str)
            if parsed is None or parsed <= current_parsed:
                continue
            if not _is_bare_version_title(str(entry.get("title") or ""), tag_name, parsed):
                continue
            candidates.append((entry, tag_name, version_str))

        if not candidates:
            return

        results = await asyncio.gather(
            *(
                self._fetch_curated_title(client, tag_name, version_str)
                for _, tag_name, version_str in candidates
            ),
            return_exceptions=True,
        )

        for (entry, _, _), curated_title in zip(candidates, results):
            if isinstance(curated_title, str) and curated_title:
                entry["title"] = curated_title

    async def get_releases(self, force: bool = False) -> Dict[str, Any]:
        """Return canonical currentVersion alongside normalized stable GitHub releases."""
        async with self._lock:
            now = self._clock()
            cache = self._load_cache()
            if (
                not force
                and cache is not None
                and (now - float(cache.get("fetched_at") or 0.0)) < self.ttl_seconds
            ):
                return self._build_response(
                    cache["releases"],
                    cache.get("fetched_at"),
                    cached=True,
                    stale=False,
                    offline=False,
                )

            url = f"https://api.github.com/repos/{self.repo}/releases?per_page=30"
            headers = {
                "Accept": "application/vnd.github+json",
                "User-Agent": self._user_agent(),
                "X-GitHub-Api-Version": "2022-11-28",
            }
            if cache and cache.get("etag"):
                headers["If-None-Match"] = str(cache["etag"])

            try:
                verify_opt: Any = True
                fallback_attempted = False
                while True:
                    try:
                        async with httpx.AsyncClient(
                            transport=self.transport,
                            timeout=self.timeout,
                            verify=verify_opt,
                        ) as client:
                            response = await client.get(url, headers=headers)
                            if response.status_code == 304 and cache is not None:
                                cached_releases = [dict(r) for r in cache["releases"]]
                                if force:
                                    await self._enrich_curated_titles(client, cached_releases)
                                self._save_cache(cache.get("etag"), now, cached_releases)
                                return self._build_response(
                                    cached_releases,
                                    now,
                                    cached=True,
                                    stale=False,
                                    offline=False,
                                )

                            response.raise_for_status()
                            releases = self._normalize_releases(response.json())
                            await self._enrich_curated_titles(client, releases)
                            etag = response.headers.get("ETag") or response.headers.get("etag")
                            self._save_cache(etag, now, releases)
                            return self._build_response(
                                releases,
                                now,
                                cached=False,
                                stale=False,
                                offline=False,
                            )
                    except httpx.ConnectError as exc:
                        if not fallback_attempted and _is_httpx_ssl_cert_error(exc):
                            cafile = self._ca_bundle_resolver()
                            if cafile:
                                fallback_attempted = True
                                verify_opt = ssl.create_default_context(cafile=cafile)
                                continue
                        raise
            except httpx.HTTPStatusError as exc:
                status = exc.response.status_code
                if status in (403, 429):
                    err_msg = f"GitHub API rate limit reached ({status})."
                else:
                    err_msg = f"GitHub Releases returned HTTP {status}."
            except (httpx.HTTPError, ValueError, OSError) as exc:
                err_msg = f"Could not reach GitHub Releases: {exc}"

            if cache is not None:
                return self._build_response(
                    list(cache["releases"]),
                    cache.get("fetched_at"),
                    cached=True,
                    stale=True,
                    offline=True,
                    error=err_msg,
                )

            return self._build_response(
                [],
                None,
                cached=False,
                stale=False,
                offline=True,
                error=err_msg,
            )
