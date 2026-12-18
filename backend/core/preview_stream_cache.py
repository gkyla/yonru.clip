from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import threading
import time
import uuid
from dataclasses import dataclass
from typing import Callable, Dict, Generator, List, Optional, Set, Tuple

VIDEO_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{11}$")
VALID_TRACKS = frozenset({"video", "audio"})
DEFAULT_VIDEO_CHUNK_BYTES = 1024 * 1024  # 1 MiB
DEFAULT_AUDIO_CHUNK_BYTES = 512 * 1024   # 512 KiB
DEFAULT_MAX_CACHE_BYTES = 2 * 1024 * 1024 * 1024  # 2 GiB
DEFAULT_MAX_AGE_SECONDS = 7 * 24 * 3600.0         # 7 days
DEFAULT_MAX_PREFETCH_WINDOW_BYTES = 64 * 1024 * 1024  # 64 MiB per track

ChunkFetcher = Callable[[int, int], bytes]


class CacheMismatchError(RuntimeError):
    """Raised when upstream stream content disagrees with cached identity."""


@dataclass(frozen=True)
class StreamIdentity:
    video_id: str
    track: str
    format_id: Optional[str]
    filesize: Optional[int]

    @property
    def is_cacheable(self) -> bool:
        if not isinstance(self.video_id, str) or not VIDEO_ID_RE.match(self.video_id):
            return False
        if self.track not in VALID_TRACKS:
            return False
        if not isinstance(self.format_id, str) or not self.format_id.strip():
            return False
        if (
            not isinstance(self.filesize, int)
            or isinstance(self.filesize, bool)
            or self.filesize <= 0
        ):
            return False
        return True

    @property
    def normalized_format_id(self) -> str:
        return (self.format_id or "").strip()

    @property
    def key_hash(self) -> str:
        raw = f"{self.normalized_format_id}:{self.filesize}"
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]

    @property
    def entry_key(self) -> Tuple[str, str, str]:
        return (self.video_id, self.track, self.key_hash)


@dataclass(frozen=True)
class _CacheEntryInfo:
    key: Tuple[str, str, str]
    path: str
    last_accessed: float
    size: int


class _InflightChunk:
    __slots__ = ("event", "error")

    def __init__(self) -> None:
        self.event = threading.Event()
        self.error: Optional[BaseException] = None


def compute_prefetch_ranges(
    *,
    start_time: float,
    end_time: float,
    duration: float,
    filesize: int,
    chunk_bytes: int,
    pad_before_seconds: float = 4.0,
    pad_after_seconds: float = 2.0,
    max_window_bytes: int = DEFAULT_MAX_PREFETCH_WINDOW_BYTES,
) -> List[Tuple[int, int]]:
    """Compute chunk-aligned byte ranges covering container header + padded [start, end] hook window."""
    if (
        filesize <= 0
        or chunk_bytes <= 0
        or max_window_bytes <= 0
        or duration <= 0.0
        or end_time <= start_time
    ):
        return []

    last_byte = filesize - 1
    chunk_indices: List[int] = [0]

    padded_start = max(0.0, float(start_time) - pad_before_seconds)
    padded_end = min(float(duration), float(end_time) + pad_after_seconds)
    if padded_end <= padded_start:
        padded_end = min(float(duration), padded_start + 1.0)

    byte_start = max(0, min(last_byte, int((padded_start / duration) * filesize)))
    byte_end = max(byte_start, min(last_byte, int((padded_end / duration) * filesize)))

    first_idx = byte_start // chunk_bytes
    last_idx = byte_end // chunk_bytes
    for idx in range(first_idx, last_idx + 1):
        if idx != 0:
            chunk_indices.append(idx)

    ranges: List[Tuple[int, int]] = []
    accumulated = 0
    for idx in chunk_indices:
        c_start = idx * chunk_bytes
        if c_start >= filesize:
            continue
        c_end = min(last_byte, c_start + chunk_bytes - 1)
        span = c_end - c_start + 1
        if accumulated + span > max_window_bytes:
            break
        ranges.append((c_start, c_end))
        accumulated += span
    return ranges


class PreviewStreamCache:
    """Bounded disk-backed chunk cache with single-flight coalescing for streamed previews."""

    def __init__(
        self,
        cache_dir: str = "temp_assets/stream_cache",
        *,
        video_chunk_bytes: int = DEFAULT_VIDEO_CHUNK_BYTES,
        audio_chunk_bytes: int = DEFAULT_AUDIO_CHUNK_BYTES,
        max_bytes: int = DEFAULT_MAX_CACHE_BYTES,
        max_age_seconds: float = DEFAULT_MAX_AGE_SECONDS,
        clock: Optional[Callable[[], float]] = None,
    ) -> None:
        self.cache_dir = os.path.abspath(cache_dir)
        self.video_chunk_bytes = max(1, int(video_chunk_bytes))
        self.audio_chunk_bytes = max(1, int(audio_chunk_bytes))
        self.max_bytes = max(1, int(max_bytes))
        self.max_age_seconds = max(1.0, float(max_age_seconds))
        self._clock = clock or time.time

        self._lock = threading.RLock()
        self._inflight: Dict[Tuple[Tuple[str, str, str], int], _InflightChunk] = {}
        self._pins: Dict[Tuple[str, str, str], int] = {}
        self._delete_gen: Dict[str, int] = {}

    def chunk_size_for(self, track: str) -> int:
        return self.video_chunk_bytes if track == "video" else self.audio_chunk_bytes

    def _is_within_root(self, path: str) -> bool:
        try:
            root = os.path.realpath(self.cache_dir)
            target = os.path.realpath(path)
            return os.path.commonpath([root, target]) == root and target != root
        except ValueError:
            return False

    def _video_dir(self, video_id: str) -> str:
        return os.path.join(self.cache_dir, video_id)

    def _track_dir(self, video_id: str, track: str) -> str:
        return os.path.join(self.cache_dir, video_id, track)

    def _entry_dir(self, identity: StreamIdentity) -> str:
        return os.path.join(self.cache_dir, identity.video_id, identity.track, identity.key_hash)

    def _chunk_path(self, entry_dir: str, chunk_idx: int) -> str:
        return os.path.join(entry_dir, f"chunk_{chunk_idx}.bin")

    def _meta_path(self, entry_dir: str) -> str:
        return os.path.join(entry_dir, "meta.json")

    def _expected_chunk_len(self, filesize: int, chunk_size: int, chunk_idx: int) -> int:
        start = chunk_idx * chunk_size
        if start >= filesize:
            return 0
        return min(chunk_size, filesize - start)

    def _safe_rmtree(self, path: str) -> int:
        if not self._is_within_root(path) or not os.path.exists(path):
            return 0
        reclaimed = self._dir_size(path)
        shutil.rmtree(path, ignore_errors=True)
        return reclaimed

    @staticmethod
    def _dir_size(path: str) -> int:
        total = 0
        for root, _dirs, files in os.walk(path):
            for fname in files:
                fpath = os.path.join(root, fname)
                try:
                    total += os.path.getsize(fpath)
                except OSError:
                    pass
        return total

    def _read_meta(self, entry_dir: str) -> Optional[dict]:
        meta_path = self._meta_path(entry_dir)
        try:
            with open(meta_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            return data if isinstance(data, dict) else None
        except (OSError, ValueError):
            return None

    @staticmethod
    def _atomic_write_bytes(target_path: str, data: bytes, *, create_dir: bool = True) -> bool:
        parent_dir = os.path.dirname(target_path)
        if create_dir:
            os.makedirs(parent_dir, exist_ok=True)
        elif not os.path.isdir(parent_dir):
            return False
        tmp_path = f"{target_path}.{uuid.uuid4().hex}.tmp"
        try:
            with open(tmp_path, "wb") as f:
                f.write(data)
            os.replace(tmp_path, target_path)
            return True
        except FileNotFoundError:
            if not create_dir:
                return False
            raise
        finally:
            if os.path.exists(tmp_path):
                try:
                    os.remove(tmp_path)
                except OSError:
                    pass

    def _meta_matches(self, meta: Optional[dict], identity: StreamIdentity) -> bool:
        return (
            meta is not None
            and meta.get("format_id") == identity.normalized_format_id
            and meta.get("filesize") == identity.filesize
            and meta.get("chunk_bytes") == self.chunk_size_for(identity.track)
        )

    def _write_meta(
        self,
        entry_dir: str,
        identity: StreamIdentity,
        *,
        last_accessed: float,
        create_dir: bool = True,
    ) -> None:
        payload = {
            "video_id": identity.video_id,
            "track": identity.track,
            "format_id": identity.normalized_format_id,
            "filesize": identity.filesize,
            "chunk_bytes": self.chunk_size_for(identity.track),
            "last_accessed": float(last_accessed),
        }
        self._atomic_write_bytes(
            self._meta_path(entry_dir),
            json.dumps(payload).encode("utf-8"),
            create_dir=create_dir,
        )

    def _touch_meta(
        self,
        identity: StreamIdentity,
        *,
        expected_delete_gen: Optional[int] = None,
    ) -> None:
        with self._lock:
            if (
                expected_delete_gen is not None
                and self._delete_gen.get(identity.video_id, 0) != expected_delete_gen
            ):
                return
            entry_dir = self._entry_dir(identity)
            if os.path.isdir(entry_dir):
                self._write_meta(
                    entry_dir,
                    identity,
                    last_accessed=self._clock(),
                    create_dir=False,
                )

    def _pin(self, entry_key: Tuple[str, str, str]) -> None:
        with self._lock:
            self._pins[entry_key] = self._pins.get(entry_key, 0) + 1

    def _unpin(self, entry_key: Tuple[str, str, str]) -> None:
        with self._lock:
            next_val = self._pins.get(entry_key, 1) - 1
            if next_val <= 0:
                self._pins.pop(entry_key, None)
            else:
                self._pins[entry_key] = next_val

    def _is_entry_chunk_valid(self, identity: StreamIdentity, chunk_idx: int) -> bool:
        if not identity.is_cacheable or identity.filesize is None:
            return False
        entry_dir = self._entry_dir(identity)
        chunk_path = self._chunk_path(entry_dir, chunk_idx)
        expected_len = self._expected_chunk_len(
            identity.filesize,
            self.chunk_size_for(identity.track),
            chunk_idx,
        )
        if expected_len <= 0:
            return False
        try:
            return os.path.getsize(chunk_path) == expected_len
        except OSError:
            return False

    def invalidate_track(self, video_id: str, track: str) -> bool:
        """Delete all cached entries for (video_id, track) that are not actively pinned."""
        return self.ensure_identity(StreamIdentity(video_id, track, None, None))

    def ensure_identity(self, identity: StreamIdentity) -> bool:
        """Invalidate any cached entries for (video_id, track) whose format_id/filesize disagree."""
        if not isinstance(identity.video_id, str) or not VIDEO_ID_RE.match(identity.video_id):
            return False
        if identity.track not in VALID_TRACKS:
            return False
        track_dir = self._track_dir(identity.video_id, identity.track)
        if not os.path.isdir(track_dir):
            return False

        invalidated = False
        keep_hash = identity.key_hash if identity.is_cacheable else None
        with self._lock:
            for entry in list(os.scandir(track_dir)):
                if not entry.is_dir():
                    continue
                if keep_hash is not None and entry.name == keep_hash:
                    if self._meta_matches(self._read_meta(entry.path), identity):
                        continue
                entry_key = (identity.video_id, identity.track, entry.name)
                if self._pins.get(entry_key, 0) > 0:
                    continue
                if self._safe_rmtree(entry.path) > 0 or not os.path.exists(entry.path):
                    invalidated = True
        return invalidated

    def are_ranges_cached(
        self,
        identity: StreamIdentity,
        ranges: List[Tuple[int, int]],
    ) -> bool:
        if not identity.is_cacheable or identity.filesize is None or not ranges:
            return False
        chunk_size = self.chunk_size_for(identity.track)
        if not self._meta_matches(self._read_meta(self._entry_dir(identity)), identity):
            return False
        for start, end in ranges:
            if start < 0 or end < start or end >= identity.filesize:
                return False
            first_idx = start // chunk_size
            last_idx = end // chunk_size
            for idx in range(first_idx, last_idx + 1):
                if not self._is_entry_chunk_valid(identity, idx):
                    return False
        return True

    def _read_chunk_bytes(self, identity: StreamIdentity, chunk_idx: int) -> Optional[bytes]:
        if not self._is_entry_chunk_valid(identity, chunk_idx):
            return None
        chunk_path = self._chunk_path(self._entry_dir(identity), chunk_idx)
        try:
            with open(chunk_path, "rb") as f:
                return f.read()
        except OSError:
            return None

    def _store_chunk_bytes(
        self,
        identity: StreamIdentity,
        chunk_idx: int,
        data: bytes,
        *,
        expected_delete_gen: int,
    ) -> None:
        assert identity.filesize is not None
        chunk_size = self.chunk_size_for(identity.track)
        expected_len = self._expected_chunk_len(identity.filesize, chunk_size, chunk_idx)
        if len(data) != expected_len:
            raise CacheMismatchError(
                f"Expected {expected_len} bytes for chunk {chunk_idx}, got {len(data)}"
            )
        with self._lock:
            if self._delete_gen.get(identity.video_id, 0) != expected_delete_gen:
                return
            entry_dir = self._entry_dir(identity)
            self._atomic_write_bytes(self._chunk_path(entry_dir, chunk_idx), data)
            self._write_meta(entry_dir, identity, last_accessed=self._clock())
        self._enforce_lru_cap(protected_key=identity.entry_key)

    def _get_or_fetch_chunk(
        self,
        identity: StreamIdentity,
        chunk_idx: int,
        fetch_chunk: ChunkFetcher,
        *,
        on_miss: Optional[Callable[[int, int], None]] = None,
    ) -> bytes:
        assert identity.filesize is not None
        chunk_size = self.chunk_size_for(identity.track)
        c_start = chunk_idx * chunk_size
        c_end = min(identity.filesize - 1, c_start + chunk_size - 1)
        inflight_key = (identity.entry_key, chunk_idx)

        while True:
            with self._lock:
                hit_delete_gen = self._delete_gen.get(identity.video_id, 0)
            cached = self._read_chunk_bytes(identity, chunk_idx)
            if cached is not None:
                self._touch_meta(identity, expected_delete_gen=hit_delete_gen)
                return cached

            with self._lock:
                delete_gen = self._delete_gen.get(identity.video_id, 0)
                cached = self._read_chunk_bytes(identity, chunk_idx)
                if cached is not None:
                    self._touch_meta(identity, expected_delete_gen=delete_gen)
                    return cached

                existing = self._inflight.get(inflight_key)
                if existing is None:
                    slot = _InflightChunk()
                    self._inflight[inflight_key] = slot
                    is_owner = True
                else:
                    slot = existing
                    is_owner = False

            if not is_owner:
                slot.event.wait()
                if slot.error is not None:
                    raise slot.error
                continue

            try:
                if on_miss is not None:
                    on_miss(c_start, c_end)
                data = fetch_chunk(c_start, c_end)
                self._store_chunk_bytes(
                    identity,
                    chunk_idx,
                    data,
                    expected_delete_gen=delete_gen,
                )
                return data
            except BaseException as exc:
                slot.error = exc
                raise
            finally:
                with self._lock:
                    self._inflight.pop(inflight_key, None)
                    slot.event.set()

    def iter_range(
        self,
        identity: StreamIdentity,
        start: int,
        end: int,
        *,
        fetch_chunk: ChunkFetcher,
        on_miss: Optional[Callable[[int, int], None]] = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> Generator[bytes, None, None]:
        if not identity.is_cacheable or identity.filesize is None:
            raise ValueError("Cannot cache stream without valid video_id, track, format_id, and filesize")
        if start < 0 or end < start or end >= identity.filesize:
            raise ValueError(f"Requested range [{start}, {end}] outside stream size {identity.filesize}")

        chunk_size = self.chunk_size_for(identity.track)
        first_idx = start // chunk_size
        last_idx = end // chunk_size

        self.ensure_identity(identity)
        self._pin(identity.entry_key)
        try:
            for idx in range(first_idx, last_idx + 1):
                if cancel_event is not None and cancel_event.is_set():
                    return
                chunk_bytes = self._get_or_fetch_chunk(
                    identity,
                    idx,
                    fetch_chunk,
                    on_miss=on_miss,
                )
                c_start = idx * chunk_size
                slice_start = max(0, start - c_start)
                slice_end = min(len(chunk_bytes), end - c_start + 1)
                yield chunk_bytes[slice_start:slice_end]
        finally:
            self._unpin(identity.entry_key)

    def read_range(
        self,
        identity: StreamIdentity,
        start: int,
        end: int,
        *,
        fetch_chunk: ChunkFetcher,
        on_miss: Optional[Callable[[int, int], None]] = None,
    ) -> bytes:
        return b"".join(
            self.iter_range(
                identity,
                start,
                end,
                fetch_chunk=fetch_chunk,
                on_miss=on_miss,
            )
        )

    def _list_entries(self) -> List[_CacheEntryInfo]:
        entries: List[_CacheEntryInfo] = []
        if not os.path.isdir(self.cache_dir):
            return entries
        for vid_entry in os.scandir(self.cache_dir):
            if not vid_entry.is_dir():
                continue
            for track_entry in os.scandir(vid_entry.path):
                if not track_entry.is_dir():
                    continue
                for key_entry in os.scandir(track_entry.path):
                    if not key_entry.is_dir():
                        continue
                    meta = self._read_meta(key_entry.path)
                    last_accessed = float(meta.get("last_accessed") or 0.0) if meta else 0.0
                    size = self._dir_size(key_entry.path)
                    entries.append(
                        _CacheEntryInfo(
                            key=(vid_entry.name, track_entry.name, key_entry.name),
                            path=key_entry.path,
                            last_accessed=last_accessed,
                            size=size,
                        )
                    )
        return entries

    def _enforce_lru_cap(self, *, protected_key: Optional[Tuple[str, str, str]] = None) -> int:
        reclaimed = 0
        with self._lock:
            entries = self._list_entries()
            total = sum(entry.size for entry in entries)
            if total <= self.max_bytes:
                return 0
            entries.sort(key=lambda entry: entry.last_accessed)
            for entry in entries:
                if total <= self.max_bytes:
                    break
                if entry.key == protected_key or self._pins.get(entry.key, 0) > 0:
                    continue
                deleted = self._safe_rmtree(entry.path)
                reclaimed += deleted
                total -= max(deleted, entry.size)
                self._prune_empty_parents(entry.path)
        return reclaimed

    def _prune_empty_parents(self, entry_path: str) -> None:
        track_dir = os.path.dirname(entry_path)
        video_dir = os.path.dirname(track_dir)
        for candidate in (track_dir, video_dir):
            if self._is_within_root(candidate) and os.path.isdir(candidate):
                try:
                    if not os.listdir(candidate):
                        os.rmdir(candidate)
                except OSError:
                    pass

    def delete_video(self, video_id: str) -> int:
        if not isinstance(video_id, str) or not VIDEO_ID_RE.match(video_id):
            return 0
        with self._lock:
            self._delete_gen[video_id] = self._delete_gen.get(video_id, 0) + 1
            return self._safe_rmtree(self._video_dir(video_id))

    def prune_stale_and_orphans(
        self,
        *,
        valid_video_ids: Optional[Set[str]] = None,
    ) -> Dict[str, int]:
        if not os.path.isdir(self.cache_dir):
            return {"deleted_entries": 0, "deleted_bytes": 0}

        now = self._clock()
        deleted_entries = 0
        deleted_bytes = 0

        with self._lock:
            pinned_video_ids = {key[0] for key, count in self._pins.items() if count > 0}
            # 1. Remove any stray .tmp files anywhere inside unpinned cache_dir folders
            for root, _dirs, files in os.walk(self.cache_dir):
                rel_root = os.path.relpath(root, self.cache_dir)
                top_name = rel_root.split(os.sep, 1)[0] if rel_root != "." else ""
                if top_name and top_name in pinned_video_ids:
                    continue
                for fname in files:
                    if fname.endswith(".tmp"):
                        fpath = os.path.join(root, fname)
                        if self._is_within_root(fpath):
                            try:
                                deleted_bytes += os.path.getsize(fpath)
                                os.remove(fpath)
                            except OSError:
                                pass

            # 2. Remove invalid/orphaned video folders (unless actively pinned)
            for vid_entry in list(os.scandir(self.cache_dir)):
                if not vid_entry.is_dir():
                    if self._is_within_root(vid_entry.path):
                        try:
                            deleted_bytes += os.path.getsize(vid_entry.path)
                            os.remove(vid_entry.path)
                        except OSError:
                            pass
                    continue
                if vid_entry.name in pinned_video_ids:
                    continue
                is_valid_id = bool(VIDEO_ID_RE.match(vid_entry.name))
                is_orphan = valid_video_ids is not None and vid_entry.name not in valid_video_ids
                if not is_valid_id or is_orphan:
                    deleted_bytes += self._safe_rmtree(vid_entry.path)
                    deleted_entries += 1
                    continue

            # 3. Remove corrupted or expired entries
            for entry in self._list_entries():
                if self._pins.get(entry.key, 0) > 0:
                    continue
                meta = self._read_meta(entry.path)
                is_expired = meta is None or (now - entry.last_accessed) > self.max_age_seconds
                if is_expired:
                    deleted_bytes += self._safe_rmtree(entry.path)
                    deleted_entries += 1
                    self._prune_empty_parents(entry.path)

            # 4. Enforce global LRU size cap
            deleted_bytes += self._enforce_lru_cap()

        return {"deleted_entries": deleted_entries, "deleted_bytes": deleted_bytes}
