from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import tempfile
import threading
import time
import uuid
from dataclasses import dataclass
from typing import Any, Callable, Dict, Generator, List, Optional, Set, Tuple

VIDEO_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{11}$")
VALID_TRACKS = frozenset({"video", "audio", "analysis_audio"})
DEFAULT_VIDEO_CHUNK_BYTES = 1024 * 1024  # 1 MiB
DEFAULT_AUDIO_CHUNK_BYTES = 512 * 1024   # 512 KiB
DEFAULT_MAX_CACHE_BYTES = 2 * 1024 * 1024 * 1024  # 2 GiB
DEFAULT_MAX_AGE_SECONDS = 7 * 24 * 3600.0         # 7 days
DEFAULT_MAX_PREFETCH_WINDOW_BYTES = 64 * 1024 * 1024  # 64 MiB per track
DEFAULT_META_FLUSH_INTERVAL_SECONDS = 30.0
_CHUNK_FILENAME_RE = re.compile(r"^chunk_(\d+)\.bin$")
_ANALYSIS_AUDIO_FILENAME_RE = re.compile(r"^audio\.[a-z0-9]{1,8}$")
_SAFE_EXT_RE = re.compile(r"^[a-z0-9]{1,8}$")

ChunkFetcher = Callable[[int, int], bytes]
CacheEntryKey = Tuple[str, str, str]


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
    def entry_key(self) -> CacheEntryKey:
        return (self.video_id, self.track, self.key_hash)


@dataclass
class _IndexedEntry:
    key: CacheEntryKey
    path: str
    size: int
    last_accessed: float
    identity: Optional[StreamIdentity]
    chunk_bytes: Optional[int]
    meta_persisted_at: Optional[float]
    meta_size: int
    chunk_sizes: Dict[int, int]
    analysis_filename: Optional[str] = None
    analysis_ext: Optional[str] = None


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
        self._inflight: Dict[Tuple[CacheEntryKey, int], _InflightChunk] = {}
        self._pins: Dict[CacheEntryKey, int] = {}
        self._delete_gen: Dict[str, int] = {}
        self._index_loaded: bool = False
        self._entries: Dict[CacheEntryKey, _IndexedEntry] = {}
        self._track_entries: Dict[Tuple[str, str], Set[CacheEntryKey]] = {}
        self._video_entries: Dict[str, Set[CacheEntryKey]] = {}
        self._total_bytes: int = 0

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

    def _safe_rmtree(self, path: str, *, known_size: Optional[int] = None) -> int:
        if not self._is_within_root(path) or not os.path.exists(path):
            return 0
        reclaimed = known_size if known_size is not None else self._dir_size(path)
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

    def _entry_matches_identity(self, entry: _IndexedEntry, identity: StreamIdentity) -> bool:
        return (
            entry.identity is not None
            and entry.key == identity.entry_key
            and entry.identity.normalized_format_id == identity.normalized_format_id
            and entry.identity.filesize == identity.filesize
            and entry.chunk_bytes == self.chunk_size_for(identity.track)
        )

    def _reset_index_locked(self) -> None:
        self._entries.clear()
        self._track_entries.clear()
        self._video_entries.clear()
        self._total_bytes = 0

    def _adjust_entry_size_locked(self, entry: _IndexedEntry, delta: int) -> None:
        entry.size = max(0, entry.size + delta)
        self._total_bytes = max(0, self._total_bytes + delta)

    def _add_index_entry_locked(self, entry: _IndexedEntry) -> None:
        if entry.key in self._entries:
            self._remove_index_entry_locked(entry.key)
        self._entries[entry.key] = entry
        vid, track, _key_hash = entry.key
        self._track_entries.setdefault((vid, track), set()).add(entry.key)
        self._video_entries.setdefault(vid, set()).add(entry.key)
        self._total_bytes += entry.size

    def _remove_index_entry_locked(self, entry_key: CacheEntryKey) -> Optional[_IndexedEntry]:
        entry = self._entries.pop(entry_key, None)
        if entry is None:
            return None
        self._total_bytes = max(0, self._total_bytes - entry.size)
        vid, track, _key_hash = entry_key
        track_set = self._track_entries.get((vid, track))
        if track_set is not None:
            track_set.discard(entry_key)
            if not track_set:
                self._track_entries.pop((vid, track), None)
        video_set = self._video_entries.get(vid)
        if video_set is not None:
            video_set.discard(entry_key)
            if not video_set:
                self._video_entries.pop(vid, None)
        return entry

    def _update_entry_meta_size_locked(
        self,
        entry: _IndexedEntry,
        meta_size: int,
        *,
        persisted_at: float,
    ) -> None:
        delta = meta_size - entry.meta_size
        entry.meta_size = meta_size
        self._adjust_entry_size_locked(entry, delta)
        entry.meta_persisted_at = persisted_at

    def _scan_entry_dir(self, key: CacheEntryKey, entry_path: str) -> _IndexedEntry:
        meta_path = self._meta_path(entry_path)
        meta = (
            self._read_meta(entry_path)
            if (not os.path.islink(meta_path) and self._is_within_root(meta_path))
            else None
        )
        identity: Optional[StreamIdentity] = None
        chunk_bytes: Optional[int] = None
        last_accessed = 0.0
        meta_persisted_at: Optional[float] = None
        analysis_filename: Optional[str] = None
        analysis_ext: Optional[str] = None

        if meta is not None:
            raw_last_accessed = meta.get("last_accessed")
            try:
                last_accessed = float(raw_last_accessed or 0.0)
            except (TypeError, ValueError):
                last_accessed = 0.0
            meta_persisted_at = last_accessed

            raw_fmt = meta.get("format_id")
            raw_size = meta.get("filesize")
            raw_chunk_bytes = meta.get("chunk_bytes")
            if isinstance(raw_chunk_bytes, int) and not isinstance(raw_chunk_bytes, bool):
                chunk_bytes = raw_chunk_bytes
            candidate = StreamIdentity(
                video_id=key[0],
                track=key[1],
                format_id=raw_fmt if isinstance(raw_fmt, str) else None,
                filesize=raw_size if isinstance(raw_size, int) and not isinstance(raw_size, bool) else None,
            )
            if (
                candidate.is_cacheable
                and candidate.key_hash == key[2]
                and meta.get("video_id") == key[0]
                and meta.get("track") == key[1]
            ):
                if key[1] == "analysis_audio":
                    raw_filename = meta.get("filename")
                    if (
                        meta.get("complete") is True
                        and isinstance(raw_filename, str)
                        and _ANALYSIS_AUDIO_FILENAME_RE.match(raw_filename)
                    ):
                        audio_path = os.path.join(entry_path, raw_filename)
                        if (
                            not os.path.islink(audio_path)
                            and self._is_within_root(audio_path)
                            and os.path.isfile(audio_path)
                        ):
                            try:
                                if os.path.getsize(audio_path) == candidate.filesize:
                                    identity = candidate
                                    analysis_filename = raw_filename
                                    raw_ext = meta.get("ext")
                                    analysis_ext = (
                                        raw_ext.strip().lower()
                                        if isinstance(raw_ext, str) and raw_ext.strip()
                                        else raw_filename.split(".", 1)[1]
                                    )
                            except OSError:
                                pass
                else:
                    identity = candidate

        total_size = 0
        meta_size = 0
        chunk_sizes: Dict[int, int] = {}
        for root, _dirs, files in os.walk(entry_path):
            for fname in files:
                fpath = os.path.join(root, fname)
                if os.path.islink(fpath) or not self._is_within_root(fpath):
                    continue
                try:
                    fsize = os.path.getsize(fpath)
                except OSError:
                    continue
                total_size += fsize
                if root == entry_path:
                    if fname == "meta.json":
                        meta_size = fsize
                    else:
                        match = _CHUNK_FILENAME_RE.match(fname)
                        if match:
                            chunk_sizes[int(match.group(1))] = fsize

        return _IndexedEntry(
            key=key,
            path=entry_path,
            size=total_size,
            last_accessed=last_accessed,
            identity=identity,
            chunk_bytes=chunk_bytes,
            meta_persisted_at=meta_persisted_at,
            meta_size=meta_size,
            chunk_sizes=chunk_sizes,
            analysis_filename=analysis_filename,
            analysis_ext=analysis_ext,
        )

    def _rebuild_index_locked(
        self,
        *,
        dirty_last_accessed: Optional[Dict[CacheEntryKey, float]] = None,
    ) -> None:
        self._reset_index_locked()
        if os.path.isdir(self.cache_dir):
            for vid_entry in os.scandir(self.cache_dir):
                if not vid_entry.is_dir(follow_symlinks=False) or not self._is_within_root(vid_entry.path):
                    continue
                for track_entry in os.scandir(vid_entry.path):
                    if not track_entry.is_dir(follow_symlinks=False) or not self._is_within_root(track_entry.path):
                        continue
                    for key_entry in os.scandir(track_entry.path):
                        if not key_entry.is_dir(follow_symlinks=False) or not self._is_within_root(key_entry.path):
                            continue
                        key = (vid_entry.name, track_entry.name, key_entry.name)
                        indexed = self._scan_entry_dir(key, key_entry.path)
                        if (
                            dirty_last_accessed is not None
                            and indexed.key in dirty_last_accessed
                            and indexed.identity is not None
                        ):
                            indexed.last_accessed = max(
                                indexed.last_accessed,
                                dirty_last_accessed[indexed.key],
                            )
                        self._add_index_entry_locked(indexed)
        self._index_loaded = True

    def _ensure_index_loaded_locked(self) -> None:
        if not self._index_loaded:
            self._rebuild_index_locked()

    def _write_meta(
        self,
        entry_dir: str,
        identity: StreamIdentity,
        *,
        last_accessed: float,
        create_dir: bool = True,
        extra_fields: Optional[Dict[str, Any]] = None,
    ) -> Optional[int]:
        payload: Dict[str, Any] = {
            "video_id": identity.video_id,
            "track": identity.track,
            "format_id": identity.normalized_format_id,
            "filesize": identity.filesize,
            "chunk_bytes": self.chunk_size_for(identity.track),
            "last_accessed": float(last_accessed),
        }
        if extra_fields:
            payload.update(extra_fields)
        raw = json.dumps(payload).encode("utf-8")
        written = self._atomic_write_bytes(
            self._meta_path(entry_dir),
            raw,
            create_dir=create_dir,
        )
        return len(raw) if written else None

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
            self._ensure_index_loaded_locked()
            entry = self._entries.get(identity.entry_key)
            if entry is None:
                return
            now = float(self._clock())
            entry.last_accessed = now
            if (
                entry.meta_persisted_at is not None
                and (now - entry.meta_persisted_at) < DEFAULT_META_FLUSH_INTERVAL_SECONDS
            ):
                return
            if os.path.isdir(entry.path):
                extra: Optional[Dict[str, Any]] = None
                if identity.track == "analysis_audio" and entry.analysis_filename:
                    extra = {
                        "ext": entry.analysis_ext or entry.analysis_filename.split(".", 1)[1],
                        "filename": entry.analysis_filename,
                        "complete": True,
                    }
                written_size = self._write_meta(
                    entry.path,
                    identity,
                    last_accessed=now,
                    create_dir=False,
                    extra_fields=extra,
                )
                if written_size is not None:
                    self._update_entry_meta_size_locked(entry, written_size, persisted_at=now)

    def _pin(self, entry_key: CacheEntryKey) -> None:
        with self._lock:
            self._pins[entry_key] = self._pins.get(entry_key, 0) + 1

    def _unpin(self, entry_key: CacheEntryKey) -> None:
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

        invalidated = False
        keep_hash = identity.key_hash if identity.is_cacheable else None
        with self._lock:
            self._ensure_index_loaded_locked()
            existing_keys = self._track_entries.get((identity.video_id, identity.track))
            if not existing_keys:
                return False
            if identity.is_cacheable and len(existing_keys) == 1:
                only_entry = self._entries.get(next(iter(existing_keys)))
                if only_entry is not None and self._entry_matches_identity(only_entry, identity):
                    return False
            for entry_key in list(existing_keys):
                entry = self._entries.get(entry_key)
                if entry is None:
                    continue
                if keep_hash is not None and entry_key[2] == keep_hash:
                    if self._entry_matches_identity(entry, identity):
                        continue
                if self._pins.get(entry_key, 0) > 0:
                    continue
                if self._safe_rmtree(entry.path, known_size=entry.size) > 0 or not os.path.exists(entry.path):
                    self._remove_index_entry_locked(entry_key)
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
            self._ensure_index_loaded_locked()
            entry_dir = self._entry_dir(identity)
            self._atomic_write_bytes(self._chunk_path(entry_dir, chunk_idx), data)
            now = float(self._clock())
            entry_key = identity.entry_key
            entry = self._entries.get(entry_key)
            if entry is None:
                entry = _IndexedEntry(
                    key=entry_key,
                    path=entry_dir,
                    size=len(data),
                    last_accessed=now,
                    identity=None,
                    chunk_bytes=None,
                    meta_persisted_at=None,
                    meta_size=0,
                    chunk_sizes={chunk_idx: len(data)},
                )
                self._add_index_entry_locked(entry)
            else:
                old_chunk_size = entry.chunk_sizes.get(chunk_idx, 0)
                entry.chunk_sizes[chunk_idx] = len(data)
                self._adjust_entry_size_locked(entry, len(data) - old_chunk_size)
                entry.last_accessed = now

            should_write_meta = (
                entry.meta_persisted_at is None
                or entry.meta_size == 0
                or not self._entry_matches_identity(entry, identity)
                or (now - entry.meta_persisted_at) >= DEFAULT_META_FLUSH_INTERVAL_SECONDS
            )
            if should_write_meta:
                written_size = self._write_meta(entry_dir, identity, last_accessed=now)
                if written_size is not None:
                    entry.identity = identity
                    entry.chunk_bytes = chunk_size
                    self._update_entry_meta_size_locked(entry, written_size, persisted_at=now)
            self._enforce_lru_cap_locked(protected_key=entry_key)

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

    def _enforce_lru_cap_locked(
        self,
        *,
        protected_key: Optional[CacheEntryKey] = None,
    ) -> int:
        if self._total_bytes <= self.max_bytes:
            return 0
        reclaimed = 0
        entries = sorted(self._entries.values(), key=lambda entry: entry.last_accessed)
        for entry in entries:
            if self._total_bytes <= self.max_bytes:
                break
            if entry.key == protected_key or self._pins.get(entry.key, 0) > 0:
                continue
            deleted = self._safe_rmtree(entry.path, known_size=entry.size)
            reclaimed += deleted
            self._remove_index_entry_locked(entry.key)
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

    @staticmethod
    def _normalize_analysis_ext(ext: str) -> str:
        cleaned = (ext or "").strip().lstrip(".").lower()
        if not _SAFE_EXT_RE.match(cleaned):
            raise ValueError(f"Invalid analysis audio extension: {ext!r}")
        return cleaned

    def _commit_analysis_audio(
        self,
        video_id: str,
        *,
        filesize: int,
        format_id: str,
        ext: str,
        write_target: Callable[[str], Any],
    ) -> str:
        if not isinstance(video_id, str) or not VIDEO_ID_RE.match(video_id):
            raise ValueError(f"Invalid video ID for analysis audio cache: {video_id!r}")
        safe_ext = self._normalize_analysis_ext(ext)
        normalized_fmt = (format_id or "low_audio").strip() or "low_audio"
        if filesize <= 0:
            raise ValueError("Cannot cache empty analysis audio file.")

        identity = StreamIdentity(
            video_id=video_id,
            track="analysis_audio",
            format_id=normalized_fmt,
            filesize=int(filesize),
        )
        filename = f"audio.{safe_ext}"
        with self._lock:
            delete_gen = self._delete_gen.get(video_id, 0)
            self._ensure_index_loaded_locked()
            self.ensure_identity(identity)
            entry_dir = self._entry_dir(identity)
            os.makedirs(entry_dir, exist_ok=True)
            target_path = os.path.join(entry_dir, filename)
            write_target(target_path)

            if self._delete_gen.get(video_id, 0) != delete_gen:
                self._safe_rmtree(entry_dir)
                return target_path

            now = float(self._clock())
            meta_size = self._write_meta(
                entry_dir,
                identity,
                last_accessed=now,
                create_dir=True,
                extra_fields={
                    "ext": safe_ext,
                    "filename": filename,
                    "complete": True,
                },
            ) or 0
            entry = _IndexedEntry(
                key=identity.entry_key,
                path=entry_dir,
                size=int(filesize) + meta_size,
                last_accessed=now,
                identity=identity,
                chunk_bytes=self.chunk_size_for("analysis_audio"),
                meta_persisted_at=now,
                meta_size=meta_size,
                chunk_sizes={},
                analysis_filename=filename,
                analysis_ext=safe_ext,
            )
            self._add_index_entry_locked(entry)
            self._enforce_lru_cap_locked(protected_key=identity.entry_key)
            return target_path

    def store_analysis_audio_file(
        self,
        video_id: str,
        source_path: str,
        *,
        format_id: str = "low_audio",
        ext: str = "m4a",
    ) -> str:
        """Atomically persist a complete low-bitrate analysis audio file under the LRU cache."""
        if not source_path or not os.path.isfile(source_path):
            raise FileNotFoundError(f"Analysis audio source not found: {source_path}")
        actual_size = os.path.getsize(source_path)

        def _copy_atomic(target_path: str) -> None:
            tmp_path = f"{target_path}.{uuid.uuid4().hex}.tmp"
            try:
                shutil.copyfile(source_path, tmp_path)
                os.replace(tmp_path, target_path)
            finally:
                if os.path.exists(tmp_path):
                    try:
                        os.remove(tmp_path)
                    except OSError:
                        pass

        return self._commit_analysis_audio(
            video_id,
            filesize=actual_size,
            format_id=format_id,
            ext=ext,
            write_target=_copy_atomic,
        )

    def get_or_populate_analysis_audio(
        self,
        video_id: str,
        fetcher: Callable[[str], Optional[Dict[str, Any]]],
    ) -> Optional[str]:
        """Return cached low-bitrate analysis audio path or stage/fetch/store it atomically."""
        cached_path = self.get_analysis_audio_path(video_id)
        if cached_path is not None:
            return cached_path
        if not isinstance(video_id, str) or not VIDEO_ID_RE.match(video_id):
            return None
        with tempfile.TemporaryDirectory(prefix="yonru_analysis_audio_") as staging_dir:
            raw_dl = fetcher(staging_dir)
            if not isinstance(raw_dl, dict):
                return None
            downloaded_path = raw_dl.get("file_path")
            if (
                not isinstance(downloaded_path, str)
                or not downloaded_path
                or not os.path.isfile(downloaded_path)
            ):
                return None
            return self.store_analysis_audio_file(
                video_id,
                downloaded_path,
                format_id=str(raw_dl.get("format_id") or "low_audio"),
                ext=str(raw_dl.get("ext") or "m4a"),
            )

    def get_analysis_audio_path(
        self,
        video_id: str,
        *,
        format_id: Optional[str] = None,
    ) -> Optional[str]:
        """Return the cached complete low-bitrate analysis audio file path if valid."""
        if not isinstance(video_id, str) or not VIDEO_ID_RE.match(video_id):
            return None
        wanted_fmt = format_id.strip() if isinstance(format_id, str) and format_id.strip() else None

        with self._lock:
            delete_gen = self._delete_gen.get(video_id, 0)
            self._ensure_index_loaded_locked()
            entry_keys = list(self._track_entries.get((video_id, "analysis_audio"), ()))
            candidates: List[_IndexedEntry] = []
            for key in entry_keys:
                entry = self._entries.get(key)
                if entry is None or entry.identity is None or not entry.analysis_filename:
                    continue
                if wanted_fmt is not None and entry.identity.normalized_format_id != wanted_fmt:
                    continue
                candidates.append(entry)
            candidates.sort(key=lambda item: item.last_accessed, reverse=True)

            for entry in candidates:
                assert entry.identity is not None and entry.analysis_filename is not None
                if not _ANALYSIS_AUDIO_FILENAME_RE.match(entry.analysis_filename):
                    continue
                audio_path = os.path.join(entry.path, entry.analysis_filename)
                if (
                    os.path.islink(audio_path)
                    or not self._is_within_root(audio_path)
                    or not os.path.isfile(audio_path)
                ):
                    continue
                try:
                    if os.path.getsize(audio_path) != entry.identity.filesize:
                        continue
                except OSError:
                    continue
                identity = entry.identity
                self._touch_meta(identity, expected_delete_gen=delete_gen)
                return audio_path
        return None

    def delete_video(self, video_id: str) -> int:
        if not isinstance(video_id, str) or not VIDEO_ID_RE.match(video_id):
            return 0
        with self._lock:
            self._delete_gen[video_id] = self._delete_gen.get(video_id, 0) + 1
            if self._index_loaded:
                for entry_key in list(self._video_entries.get(video_id, ())):
                    self._remove_index_entry_locked(entry_key)
            return self._safe_rmtree(self._video_dir(video_id))

    def prune_stale_and_orphans(
        self,
        *,
        valid_video_ids: Optional[Set[str]] = None,
    ) -> Dict[str, int]:
        now = self._clock()
        deleted_entries = 0
        deleted_bytes = 0

        with self._lock:
            if not os.path.isdir(self.cache_dir):
                self._reset_index_locked()
                self._index_loaded = True
                return {"deleted_entries": 0, "deleted_bytes": 0}

            dirty_last_accessed: Optional[Dict[CacheEntryKey, float]] = None
            if self._index_loaded:
                dirty_last_accessed = {
                    key: entry.last_accessed
                    for key, entry in self._entries.items()
                    if entry.meta_persisted_at is None
                    or entry.last_accessed > entry.meta_persisted_at
                }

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

            # 3. Rebuild index from disk and remove corrupted or expired entries
            self._rebuild_index_locked(dirty_last_accessed=dirty_last_accessed)
            for entry in list(self._entries.values()):
                if self._pins.get(entry.key, 0) > 0:
                    continue
                is_expired = (
                    entry.identity is None
                    or entry.meta_persisted_at is None
                    or (now - entry.last_accessed) > self.max_age_seconds
                )
                if is_expired:
                    deleted_bytes += self._safe_rmtree(entry.path, known_size=entry.size)
                    self._remove_index_entry_locked(entry.key)
                    deleted_entries += 1
                    self._prune_empty_parents(entry.path)

            # 4. Enforce global LRU size cap
            deleted_bytes += self._enforce_lru_cap_locked()

        return {"deleted_entries": deleted_entries, "deleted_bytes": deleted_bytes}
