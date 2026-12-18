from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
import ipaddress
import math
import os
import threading
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple, TYPE_CHECKING
from urllib.parse import urljoin, urlsplit
import uuid

import httpx

if TYPE_CHECKING:
    import numpy as np


@dataclass(frozen=True)
class StoryboardFrameLocation:
    """Computed tile position inside a single YouTube storyboard sprite sheet."""
    fragment_url: str
    row: int
    col: int
    tile_width: int
    tile_height: int
    rows: int
    columns: int


def parse_positive_int(value: Any) -> Optional[int]:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    parsed = int(round(value))
    return parsed if parsed > 0 else None


def parse_positive_float(value: Any) -> Optional[float]:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    parsed = float(value)
    return parsed if math.isfinite(parsed) and parsed > 0.0 else None


_ALLOWED_STORYBOARD_EXACT_HOSTS = frozenset({
    "ytimg.com",
    "googleusercontent.com",
    "ggpht.com",
    "youtube.com",
    "googlevideo.com",
})
_ALLOWED_STORYBOARD_HOST_SUFFIXES = (
    ".ytimg.com",
    ".googleusercontent.com",
    ".ggpht.com",
    ".youtube.com",
    ".googlevideo.com",
)
_MAX_STORYBOARD_REDIRECTS = 3


def _validate_storyboard_url(url: str) -> str:
    parsed = urlsplit(url)
    if parsed.scheme.lower() != "https" or not parsed.hostname:
        raise ValueError("Blocked non-HTTPS or malformed storyboard URL")
    host = parsed.hostname.rstrip(".").lower()
    try:
        ipaddress.ip_address(host)
        raise ValueError("Blocked IP literal storyboard host")
    except ValueError as exc:
        if "Blocked IP literal" in str(exc):
            raise
    if not (
        host in _ALLOWED_STORYBOARD_EXACT_HOSTS
        or any(host.endswith(suffix) for suffix in _ALLOWED_STORYBOARD_HOST_SUFFIXES)
    ):
        raise ValueError("Blocked disallowed storyboard host")
    return url


def _default_fetch_bytes(url: str) -> bytes:
    current_url = _validate_storyboard_url(url)
    with httpx.Client(timeout=10.0, follow_redirects=False) as client:
        for _ in range(_MAX_STORYBOARD_REDIRECTS + 1):
            response = client.get(current_url)
            if response.status_code not in (301, 302, 303, 307, 308):
                response.raise_for_status()
                return response.content
            location = response.headers.get("location")
            if not location:
                raise ValueError("Storyboard redirect missing Location header")
            current_url = _validate_storyboard_url(urljoin(current_url, location))
    raise ValueError("Too many storyboard redirects")


class StoryboardExtractor:
    """Extracts static hook thumbnails by slicing YouTube storyboard sprite sheets."""

    def __init__(self, fetch_bytes: Optional[Callable[[str], bytes]] = None) -> None:
        self._fetch_bytes = fetch_bytes or _default_fetch_bytes

    _positive_int = staticmethod(parse_positive_int)
    _positive_float = staticmethod(parse_positive_float)

    @classmethod
    def pick_best_storyboard(cls, storyboards: Sequence[dict]) -> Optional[dict]:
        """Select the highest-resolution valid storyboard definition."""
        best_spec: Optional[dict] = None
        best_score: Tuple[int, int] = (-1, -1)
        for spec in storyboards:
            if not isinstance(spec, dict):
                continue
            rows = cls._positive_int(spec.get("rows"))
            cols = cls._positive_int(spec.get("columns"))
            fragments = spec.get("fragments")
            if rows is None or cols is None or not isinstance(fragments, list) or not fragments:
                continue
            valid_fragments = [
                f for f in fragments
                if isinstance(f, dict) and isinstance(f.get("url"), str) and f["url"].strip()
            ]
            if not valid_fragments:
                continue
            w = cls._positive_int(spec.get("width")) or 160
            h = cls._positive_int(spec.get("height")) or 90
            score = (w * h, len(valid_fragments))
            if score > best_score:
                best_score = score
                best_spec = {
                    **spec,
                    "width": w,
                    "height": h,
                    "rows": rows,
                    "columns": cols,
                    "fps": cls._positive_float(spec.get("fps")),
                    "fragments": valid_fragments,
                }
        return best_spec

    @classmethod
    def locate_frame(cls, spec: dict, timestamp: float) -> Optional[StoryboardFrameLocation]:
        """Map a timestamp (seconds) onto a storyboard fragment URL and grid cell."""
        fragments = spec.get("fragments")
        rows = cls._positive_int(spec.get("rows"))
        cols = cls._positive_int(spec.get("columns"))
        if not isinstance(fragments, list) or not fragments or rows is None or cols is None:
            return None

        tile_w = cls._positive_int(spec.get("width")) or 160
        tile_h = cls._positive_int(spec.get("height")) or 90
        tiles_per_sheet = rows * cols
        ts = max(0.0, float(timestamp))
        fps = cls._positive_float(spec.get("fps"))

        durations = [cls._positive_float(f.get("duration")) or 0.0 for f in fragments]
        has_durations = any(d > 0.0 for d in durations)

        chosen_frag_idx = len(fragments) - 1
        rel_time = 0.0
        tile_interval = (1.0 / fps) if fps else None

        if has_durations:
            first_pos_dur = next((d for d in durations if d > 0.0), 0.0)
            if tile_interval is None and first_pos_dur > 0.0:
                tile_interval = first_pos_dur / float(tiles_per_sheet)

            elapsed = 0.0
            for idx, dur in enumerate(durations):
                frag_dur = dur if dur > 0.0 else (first_pos_dur or 0.0)
                if idx == len(fragments) - 1 or ts < (elapsed + frag_dur):
                    chosen_frag_idx = idx
                    rel_time = max(0.0, min(ts - elapsed, frag_dur)) if frag_dur > 0.0 else 0.0
                    break
                elapsed += frag_dur

            if tile_interval is None or tile_interval <= 0.0:
                active_dur = durations[chosen_frag_idx]
                tile_interval = (active_dur / float(tiles_per_sheet)) if active_dur > 0.0 else 2.0
            tile_idx = int(rel_time / tile_interval)
        else:
            effective_fps = fps or 0.5
            global_tile_idx = int(ts * effective_fps)
            chosen_frag_idx = min(len(fragments) - 1, global_tile_idx // tiles_per_sheet)
            tile_idx = global_tile_idx % tiles_per_sheet

        tile_idx = max(0, min(tiles_per_sheet - 1, tile_idx))
        row = tile_idx // cols
        col = tile_idx % cols
        frag_url = str(fragments[chosen_frag_idx]["url"])

        return StoryboardFrameLocation(
            fragment_url=frag_url,
            row=row,
            col=col,
            tile_width=tile_w,
            tile_height=tile_h,
            rows=rows,
            columns=cols,
        )

    def _download_sheets(
        self,
        urls: Sequence[str],
        *,
        existing: Optional[Dict[str, bytes]] = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> Dict[str, bytes]:
        sheets: Dict[str, bytes] = dict(existing) if existing else {}
        pending = [u for u in dict.fromkeys(urls) if u not in sheets]
        if not pending or (cancel_event is not None and cancel_event.is_set()):
            return sheets

        def _fetch_one(target_url: str) -> Tuple[str, Optional[bytes]]:
            if cancel_event is not None and cancel_event.is_set():
                return target_url, None
            try:
                return target_url, self._fetch_bytes(target_url)
            except Exception as exc:
                print(f"[storyboard] Failed to download sprite sheet {target_url}: {exc}")
                return target_url, None

        workers = min(4, len(pending))
        with ThreadPoolExecutor(max_workers=workers) as executor:
            futures = [executor.submit(_fetch_one, url) for url in pending]
            for fut in as_completed(futures):
                if cancel_event is not None and cancel_event.is_set():
                    break
                sheet_url, data = fut.result()
                if data:
                    sheets[sheet_url] = data

        return sheets

    def prefetch_sheets(
        self,
        spec: Optional[dict],
        *,
        max_sheets: int = 12,
        cancel_event: Optional[threading.Event] = None,
    ) -> Dict[str, bytes]:
        """Download up to `max_sheets` sprite sheets concurrently for downstream thumbnail slicing."""
        if not isinstance(spec, dict):
            return {}
        fragments = spec.get("fragments")
        if not isinstance(fragments, list):
            return {}
        urls = [
            str(f["url"])
            for f in fragments[: max(0, int(max_sheets))]
            if isinstance(f, dict) and isinstance(f.get("url"), str) and f["url"].strip()
        ]
        return self._download_sheets(urls, cancel_event=cancel_event)

    @staticmethod
    def _write_jpeg_atomically(
        crop: "np.ndarray",
        output_path: str,
        *,
        base_dir: Optional[str] = None,
    ) -> bool:
        import cv2

        abs_out = os.path.abspath(output_path)
        out_dir = os.path.dirname(abs_out)
        if os.path.commonpath([out_dir, abs_out]) != out_dir:
            return False
        if base_dir is not None:
            real_base = os.path.realpath(base_dir)
            real_out = os.path.realpath(abs_out)
            if os.path.commonpath([real_base, real_out]) != real_base or real_out == real_base:
                return False
        os.makedirs(out_dir, exist_ok=True)
        ok, encoded = cv2.imencode(".jpg", crop, [int(cv2.IMWRITE_JPEG_QUALITY), 90])
        if not ok:
            return False
        tmp_path = os.path.abspath(os.path.join(out_dir, f".thumb_{uuid.uuid4().hex}.tmp"))
        if os.path.commonpath([out_dir, tmp_path]) != out_dir:
            return False
        try:
            with open(tmp_path, "wb") as f:
                f.write(encoded.tobytes())
            os.replace(tmp_path, abs_out)
            return True
        except Exception:
            if os.path.exists(tmp_path):
                try:
                    os.remove(tmp_path)
                except OSError:
                    pass
            return False

    def extract_frames(
        self,
        storyboards: Sequence[dict],
        requests: Sequence[Tuple[float, str]],
        *,
        prefetched_sheets: Optional[Dict[str, bytes]] = None,
        on_frame_complete: Optional[Callable[[int, int], None]] = None,
        base_dir: Optional[str] = None,
    ) -> Dict[str, bool]:
        """Slice multiple timestamps from the best storyboard sprite sheet into output JPEGs."""
        if not requests:
            return {}

        import cv2
        import numpy as np

        best_spec = self.pick_best_storyboard(storyboards)
        if best_spec is None:
            return {out_path: False for _, out_path in requests}

        located: List[Tuple[str, Optional[StoryboardFrameLocation]]] = [
            (out_path, self.locate_frame(best_spec, ts)) for ts, out_path in requests
        ]
        needed_urls = [loc.fragment_url for _, loc in located if loc is not None]
        sheets = self._download_sheets(needed_urls, existing=prefetched_sheets)

        decoded_cache: Dict[str, Optional["np.ndarray"]] = {}
        results: Dict[str, bool] = {}
        total = len(located)

        for idx, (out_path, loc) in enumerate(located, start=1):
            success = False
            if loc is not None and loc.fragment_url in sheets:
                if loc.fragment_url not in decoded_cache:
                    arr = np.frombuffer(sheets[loc.fragment_url], dtype=np.uint8)
                    decoded_cache[loc.fragment_url] = cv2.imdecode(arr, cv2.IMREAD_COLOR)
                img = decoded_cache[loc.fragment_url]
                if img is not None and img.size > 0:
                    sheet_h, sheet_w = img.shape[:2]
                    tile_w = min(loc.tile_width, sheet_w)
                    tile_h = min(loc.tile_height, sheet_h)
                    if tile_w > 0 and tile_h > 0:
                        max_cols = max(1, sheet_w // tile_w)
                        max_rows = max(1, sheet_h // tile_h)
                        col = min(loc.col, max_cols - 1)
                        row = min(loc.row, max_rows - 1)
                        x0 = col * tile_w
                        y0 = row * tile_h
                        crop = img[y0 : y0 + tile_h, x0 : x0 + tile_w]
                        if crop.size > 0:
                            success = self._write_jpeg_atomically(crop, out_path, base_dir=base_dir)

            results[out_path] = success
            if on_frame_complete is not None:
                try:
                    on_frame_complete(idx, total)
                except Exception as exc:
                    print(f"[storyboard] Frame progress callback error: {exc}")

        return results
