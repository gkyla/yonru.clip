from __future__ import annotations

import os
import threading
import time
from typing import Any, Callable, Dict, List, Optional, Tuple

from core.whisper_models import (
    WHISPER_MODELS,
    is_legacy_whisper_model,
    parse_configured_whisper_model,
    validate_whisper_model,
)

WHISPER_HF_REPOS: Dict[str, str] = {
    "medium": "Systran/faster-whisper-medium",
    "large-v3": "Systran/faster-whisper-large-v3",
}

WHISPER_ESTIMATED_BYTES: Dict[str, int] = {
    "medium": 1_530_000_000,
    "large-v3": 3_090_000_000,
}

WHISPER_ALLOW_PATTERNS: List[str] = [
    "config.json",
    "preprocessor_config.json",
    "model.bin",
    "tokenizer.json",
    "vocabulary.*",
]


class WhisperDownloadBusyError(RuntimeError):
    """Raised when a Whisper model download conflicts with an active download task."""


class _WhisperDownloadCancelled(Exception):
    """Internal signal raised inside progress callbacks when a download is cancelled."""


def _default_hf_cache_dir() -> str:
    from huggingface_hub.constants import HF_HUB_CACHE

    return str(HF_HUB_CACHE)


def _clean_file_label(desc: Optional[str]) -> Optional[str]:
    if not desc:
        return None
    text = str(desc).strip()
    if not text:
        return None
    lower = text.lower()
    if lower.startswith("fetching "):
        return None
    if lower.startswith("downloading bytes") or lower == "download complete":
        return "Downloading model weights..."
    if lower.startswith("reconstructing") or lower == "reconstruction complete":
        return "Writing model files..."
    return os.path.basename(text)


def _abort_xet_session_safely() -> None:
    try:
        from huggingface_hub.utils._xet import abort_xet_session

        abort_xet_session()
    except Exception:
        pass


def _idle_download_state() -> Dict[str, Any]:
    return {
        "status": "idle",
        "model_id": None,
        "downloaded_bytes": 0,
        "total_bytes": 0,
        "percent": 0.0,
        "current_file": None,
        "error": None,
        "updated_at": time.time(),
    }


class WhisperModelManager:
    """Manages local cache inspection, single-flight downloads, SSE progress, and deletion for Whisper models."""

    def __init__(
        self,
        *,
        cache_dir: Optional[str] = None,
        cache_checker: Optional[Callable[[str], bool]] = None,
        cache_scanner: Optional[Callable[[], Any]] = None,
        downloader: Optional[Callable[..., Any]] = None,
    ):
        self._cache_dir = cache_dir
        self._cache_checker = cache_checker
        self._cache_scanner = cache_scanner
        self._downloader = downloader

        self._lock = threading.Lock()
        self._state_cond = threading.Condition(self._lock)
        self._state_version = 0
        self._active_download: Dict[str, Any] = _idle_download_state()
        self._cancel_event = threading.Event()
        self._download_thread: Optional[threading.Thread] = None

    def _resolve_cache_dir(self) -> str:
        return self._cache_dir or _default_hf_cache_dir()

    def _default_is_downloaded(self, model_id: str) -> bool:
        repo_id = WHISPER_HF_REPOS.get(model_id)
        if not repo_id:
            return False
        try:
            from huggingface_hub import snapshot_download

            kwargs: Dict[str, Any] = {
                "repo_id": repo_id,
                "allow_patterns": WHISPER_ALLOW_PATTERNS,
                "local_files_only": True,
            }
            if self._cache_dir:
                kwargs["cache_dir"] = self._cache_dir
            snapshot_download(**kwargs)
            return True
        except Exception:
            return False

    def is_model_downloaded(self, model_id: Optional[str]) -> bool:
        """Return True if the requested Whisper model is completely cached locally (zero network)."""
        if not model_id or is_legacy_whisper_model(model_id):
            return False
        canonical = parse_configured_whisper_model(model_id)
        if not canonical or canonical not in WHISPER_HF_REPOS:
            return False
        if self._cache_checker is not None:
            try:
                return bool(self._cache_checker(canonical))
            except Exception:
                return False
        return self._default_is_downloaded(canonical)

    def _scan_repo_sizes(self) -> Dict[str, int]:
        sizes: Dict[str, int] = {}
        try:
            cache_info = (
                self._cache_scanner()
                if self._cache_scanner is not None
                else self._default_scan_cache()
            )
            repos = getattr(cache_info, "repos", ()) or ()
            repo_to_model = {repo: mid for mid, repo in WHISPER_HF_REPOS.items()}
            for repo in repos:
                repo_id = getattr(repo, "repo_id", None)
                if repo_id in repo_to_model:
                    mid = repo_to_model[repo_id]
                    sizes[mid] = int(getattr(repo, "size_on_disk", 0) or 0)
        except Exception:
            pass
        return sizes

    def _default_scan_cache(self) -> Any:
        from huggingface_hub import scan_cache_dir

        if self._cache_dir:
            return scan_cache_dir(cache_dir=self._cache_dir)
        return scan_cache_dir()

    def _snapshot_locked(self) -> Dict[str, Any]:
        return dict(self._active_download)

    def _set_download_state_locked(self, updates: Dict[str, Any]) -> Dict[str, Any]:
        self._active_download = {
            **self._active_download,
            **updates,
            "updated_at": time.time(),
        }
        self._state_version += 1
        self._state_cond.notify_all()
        return dict(self._active_download)

    def get_active_download_snapshot(self) -> Dict[str, Any]:
        """Return a thread-safe copy of the active or most recent download state."""
        with self._lock:
            return self._snapshot_locked()

    def get_models_status(self) -> Dict[str, Any]:
        """Return local cache readiness, disk footprint, and active download state for all allowed models."""
        repo_sizes = self._scan_repo_sizes()
        models: Dict[str, Dict[str, Any]] = {}
        for model_id in WHISPER_MODELS:
            downloaded = self.is_model_downloaded(model_id)
            size_bytes = repo_sizes.get(model_id, 0) if downloaded else 0
            models[model_id] = {
                "model_id": model_id,
                "repo_id": WHISPER_HF_REPOS[model_id],
                "downloaded": downloaded,
                "size_bytes": size_bytes,
                "estimated_size_bytes": WHISPER_ESTIMATED_BYTES[model_id],
            }
        return {
            "models": models,
            "active_download": self.get_active_download_snapshot(),
        }

    def wait_for_state_change(
        self, last_version: int, timeout: float = 0.5
    ) -> Tuple[int, Dict[str, Any]]:
        """Block until download state version advances or timeout expires (for SSE streaming)."""
        with self._state_cond:
            if self._state_version == last_version:
                self._state_cond.wait(timeout=timeout)
            return self._state_version, self._snapshot_locked()

    def _build_tqdm_class(
        self,
        model_id: str,
        estimated_total: int,
        cancel_event: threading.Event,
    ) -> type:
        manager = self
        progress_lock = threading.Lock()
        bar_downloaded: Dict[int, int] = {}
        bar_totals: Dict[int, int] = {}
        bar_kind: Dict[int, str] = {}
        next_bar_id = [0]

        class _ProgressTqdm:
            _cls_lock = threading.Lock()

            def __init__(self, *args: Any, **kwargs: Any):
                if cancel_event.is_set():
                    raise _WhisperDownloadCancelled()
                self.iterable = args[0] if args else kwargs.get("iterable")
                raw_total = kwargs.get("total")
                self.total = int(raw_total) if isinstance(raw_total, (int, float)) else 0
                raw_initial = kwargs.get("initial")
                self.n = int(raw_initial) if isinstance(raw_initial, (int, float)) else 0
                self.desc = str(kwargs.get("desc") or "")
                self.unit = str(kwargs.get("unit") or "")
                self.disable = bool(kwargs.get("disable", False))
                desc_lower = self.desc.strip().lower()
                is_snapshot_transfer = desc_lower.startswith("downloading bytes")
                is_snapshot_reconstruct = desc_lower.startswith("reconstructing")
                self._is_byte_bar = (
                    self.unit.upper() == "B"
                    or is_snapshot_transfer
                    or is_snapshot_reconstruct
                    or (self.total > 1000 and _clean_file_label(self.desc) is not None)
                )
                if is_snapshot_transfer:
                    kind = "snapshot_transfer"
                elif is_snapshot_reconstruct:
                    kind = "snapshot_reconstruct"
                else:
                    kind = "per_file"
                with progress_lock:
                    self._bar_id = next_bar_id[0]
                    next_bar_id[0] += 1
                    if self._is_byte_bar:
                        bar_kind[self._bar_id] = kind
                        bar_downloaded[self._bar_id] = max(0, self.n)
                        bar_totals[self._bar_id] = max(0, self.total)
                if self._is_byte_bar and self.desc:
                    self._publish()

            @property
            def format_dict(self) -> Dict[str, Any]:
                return {"rate": None, "n": self.n, "total": self.total}

            def __iter__(self):
                if self.iterable is None:
                    return iter(())
                for item in self.iterable:
                    if cancel_event.is_set():
                        raise _WhisperDownloadCancelled()
                    yield item
                    self.update(1)

            def __enter__(self):
                return self

            def __exit__(self, _exc_type: Any, _exc: Any, _tb: Any) -> bool:
                self.close()
                return False

            def _publish(self) -> None:
                with progress_lock:
                    has_snapshot_bars = any(
                        k in ("snapshot_transfer", "snapshot_reconstruct")
                        for k in bar_kind.values()
                    )
                    if has_snapshot_bars:
                        reconstruct_total = sum(
                            bar_totals[i]
                            for i, k in bar_kind.items()
                            if k == "snapshot_reconstruct"
                        )
                        transfer_total = sum(
                            bar_totals[i]
                            for i, k in bar_kind.items()
                            if k == "snapshot_transfer"
                        )
                        reconstruct_dl = sum(
                            bar_downloaded[i]
                            for i, k in bar_kind.items()
                            if k == "snapshot_reconstruct"
                        )
                        transfer_dl = sum(
                            bar_downloaded[i]
                            for i, k in bar_kind.items()
                            if k == "snapshot_transfer"
                        )
                        known_total = (
                            reconstruct_total if reconstruct_total > 0 else transfer_total
                        )
                        effective_total = (
                            known_total
                            if known_total >= 50_000_000
                            else max(known_total, estimated_total)
                        )
                        raw_downloaded = max(reconstruct_dl, transfer_dl)
                        total_downloaded = (
                            min(raw_downloaded, effective_total)
                            if effective_total > 0
                            else raw_downloaded
                        )
                    else:
                        total_downloaded = sum(
                            bar_downloaded[i]
                            for i, k in bar_kind.items()
                            if k == "per_file"
                        )
                        known_total = sum(
                            bar_totals[i]
                            for i, k in bar_kind.items()
                            if k == "per_file"
                        )
                        # Avoid flashing 100% when small JSON files finish before model.bin starts.
                        effective_total = (
                            known_total
                            if known_total >= 50_000_000
                            else max(known_total, estimated_total)
                        )
                percent = (
                    round(min(99.9, (total_downloaded / effective_total) * 100.0), 1)
                    if effective_total > 0
                    else 0.0
                )
                file_label = _clean_file_label(self.desc)
                with manager._lock:
                    if (
                        manager._active_download.get("status") != "downloading"
                        or manager._active_download.get("model_id") != model_id
                    ):
                        return
                    updates: Dict[str, Any] = {
                        "downloaded_bytes": int(total_downloaded),
                        "total_bytes": int(effective_total),
                        "percent": percent,
                    }
                    if file_label:
                        updates["current_file"] = file_label
                    manager._set_download_state_locked(updates)

            def update(self, n: Any = 1) -> None:
                if cancel_event.is_set():
                    raise _WhisperDownloadCancelled()
                delta = int(n) if isinstance(n, (int, float)) else 0
                if delta <= 0:
                    return
                self.n += delta
                if self._is_byte_bar:
                    with progress_lock:
                        bar_downloaded[self._bar_id] = max(
                            bar_downloaded.get(self._bar_id, 0), self.n
                        )
                        if self.total > 0:
                            bar_totals[self._bar_id] = int(self.total)
                    self._publish()

            def set_description(self, desc: Optional[str] = None, refresh: bool = True) -> None:
                if desc is not None:
                    self.desc = str(desc)
                if refresh and self._is_byte_bar:
                    self._publish()

            def set_description_str(self, desc: Optional[str] = None, refresh: bool = True) -> None:
                self.set_description(desc, refresh=refresh)

            def set_postfix(self, *_args: Any, **_kwargs: Any) -> None:
                pass

            def set_postfix_str(self, *_args: Any, **_kwargs: Any) -> None:
                pass

            def refresh(self, *_args: Any, **_kwargs: Any) -> None:
                if self._is_byte_bar:
                    with progress_lock:
                        if self.total and self.total > 0:
                            bar_totals[self._bar_id] = int(self.total)
                        bar_downloaded[self._bar_id] = max(
                            bar_downloaded.get(self._bar_id, 0), int(self.n)
                        )
                    self._publish()

            def reset(self, total: Optional[int] = None) -> None:
                self.n = 0
                if total is not None:
                    self.total = int(total)

            def clear(self) -> None:
                pass

            def close(self) -> None:
                if self._is_byte_bar:
                    with progress_lock:
                        if self.total > 0:
                            bar_totals[self._bar_id] = max(
                                bar_totals.get(self._bar_id, 0), int(self.total)
                            )
                        bar_downloaded[self._bar_id] = max(
                            bar_downloaded.get(self._bar_id, 0), int(self.n)
                        )
                    self._publish()

            @classmethod
            def get_lock(cls) -> threading.Lock:
                return cls._cls_lock

            @classmethod
            def set_lock(cls, lock: Any) -> None:
                if lock is not None:
                    cls._cls_lock = lock

            @staticmethod
            def write(_s: str, *_args: Any, **_kwargs: Any) -> None:
                pass

        return _ProgressTqdm

    def start_download(
        self,
        model_id: str,
        *,
        auto_activate: bool = True,
        on_complete: Optional[Callable[[str], None]] = None,
    ) -> Dict[str, Any]:
        """Start a single-flight background download for an allowed Whisper model tier."""
        canonical = validate_whisper_model(model_id)
        repo_id = WHISPER_HF_REPOS[canonical]
        estimated_total = WHISPER_ESTIMATED_BYTES[canonical]

        with self._lock:
            current_status = self._active_download.get("status")
            current_model = self._active_download.get("model_id")
            if current_status in ("downloading", "activating"):
                if current_model == canonical:
                    # Idempotent reconnect for the same model already downloading or activating.
                    already_downloading = True
                else:
                    raise WhisperDownloadBusyError(
                        f"Another Whisper download ({current_model}) is already in progress."
                    )
            else:
                already_downloading = False

        if already_downloading:
            return self.get_models_status()

        if self.is_model_downloaded(canonical):
            if auto_activate and on_complete is not None:
                on_complete(canonical)
            repo_sizes = self._scan_repo_sizes()
            final_size = repo_sizes.get(canonical, estimated_total)
            with self._lock:
                self._set_download_state_locked(
                    {
                        "status": "completed",
                        "model_id": canonical,
                        "downloaded_bytes": final_size,
                        "total_bytes": final_size,
                        "percent": 100.0,
                        "current_file": None,
                        "error": None,
                    }
                )
            return self.get_models_status()

        with self._lock:
            if self._active_download.get("status") in ("downloading", "activating"):
                if self._active_download.get("model_id") == canonical:
                    return self.get_models_status()
                raise WhisperDownloadBusyError(
                    f"Another Whisper download ({self._active_download.get('model_id')}) is already in progress."
                )
            cancel_event = threading.Event()
            self._cancel_event = cancel_event
            self._set_download_state_locked(
                {
                    "status": "downloading",
                    "model_id": canonical,
                    "downloaded_bytes": 0,
                    "total_bytes": estimated_total,
                    "percent": 0.0,
                    "current_file": None,
                    "error": None,
                }
            )
            thread = threading.Thread(
                target=self._run_download,
                args=(canonical, repo_id, estimated_total, cancel_event, auto_activate, on_complete),
                daemon=True,
                name=f"whisper-download-{canonical}",
            )
            self._download_thread = thread
            thread.start()

        return self.get_models_status()

    def _mark_cancelled_locked(self, model_id: str) -> None:
        self._set_download_state_locked(
            {
                "status": "cancelled",
                "model_id": model_id,
                "current_file": None,
                "error": None,
            }
        )

    def _run_download(
        self,
        model_id: str,
        repo_id: str,
        estimated_total: int,
        cancel_event: threading.Event,
        auto_activate: bool,
        on_complete: Optional[Callable[[str], None]],
    ) -> None:
        tqdm_class = self._build_tqdm_class(model_id, estimated_total, cancel_event)
        try:
            kwargs: Dict[str, Any] = {
                "repo_id": repo_id,
                "allow_patterns": WHISPER_ALLOW_PATTERNS,
                "tqdm_class": tqdm_class,
            }
            if self._cache_dir:
                kwargs["cache_dir"] = self._cache_dir

            if self._downloader is not None:
                self._downloader(**kwargs)
            else:
                from huggingface_hub import snapshot_download

                snapshot_download(**kwargs)

            repo_sizes = self._scan_repo_sizes()
            # Transition downloading -> activating (or completed) atomically under lock so a
            # concurrent cancel_download() can never race with auto-activation, while keeping
            # on_complete() disk I/O and subprocess teardown outside the lock.
            should_activate = bool(auto_activate and on_complete is not None)
            with self._lock:
                if cancel_event.is_set() or self._active_download.get("status") != "downloading":
                    self._mark_cancelled_locked(model_id)
                    return
                final_bytes = int(
                    repo_sizes.get(model_id)
                    or self._active_download.get("downloaded_bytes")
                    or estimated_total
                )
                if not should_activate:
                    self._set_download_state_locked(
                        {
                            "status": "completed",
                            "model_id": model_id,
                            "downloaded_bytes": final_bytes,
                            "total_bytes": final_bytes,
                            "percent": 100.0,
                            "current_file": None,
                            "error": None,
                        }
                    )
                    return
                self._set_download_state_locked(
                    {
                        "status": "activating",
                        "model_id": model_id,
                        "downloaded_bytes": final_bytes,
                        "total_bytes": final_bytes,
                        "percent": 100.0,
                        "current_file": "Activating model...",
                        "error": None,
                    }
                )

            if on_complete is not None:
                on_complete(model_id)
            with self._lock:
                self._set_download_state_locked(
                    {
                        "status": "completed",
                        "model_id": model_id,
                        "downloaded_bytes": final_bytes,
                        "total_bytes": final_bytes,
                        "percent": 100.0,
                        "current_file": None,
                        "error": None,
                    }
                )
        except _WhisperDownloadCancelled:
            with self._lock:
                self._mark_cancelled_locked(model_id)
        except Exception as exc:
            with self._lock:
                if cancel_event.is_set():
                    self._mark_cancelled_locked(model_id)
                else:
                    self._set_download_state_locked(
                        {
                            "status": "error",
                            "model_id": model_id,
                            "current_file": None,
                            "error": str(exc) or f"Failed to download Whisper {model_id}.",
                        }
                    )

    def cancel_download(self) -> Dict[str, Any]:
        """Request cancellation of the currently active Whisper model download."""
        should_abort_xet = False
        with self._lock:
            if self._active_download.get("status") == "downloading":
                self._cancel_event.set()
                should_abort_xet = self._downloader is None
                self._set_download_state_locked(
                    {
                        "status": "cancelled",
                        "current_file": None,
                        "error": None,
                    }
                )
            snapshot = self._snapshot_locked()
        if should_abort_xet:
            _abort_xet_session_safely()
        return snapshot

    def delete_model(
        self,
        model_id: str,
        *,
        before_delete: Optional[Callable[[], None]] = None,
        on_active_deleted: Optional[Callable[[str], bool]] = None,
    ) -> Dict[str, Any]:
        """Unload models, delete HuggingFace cache revisions for model_id, and optionally switch back to TinyASR."""
        canonical = validate_whisper_model(model_id)
        repo_id = WHISPER_HF_REPOS[canonical]

        with self._lock:
            if (
                self._active_download.get("status") in ("downloading", "activating")
                and self._active_download.get("model_id") == canonical
            ):
                raise WhisperDownloadBusyError(
                    f"Cannot delete Whisper {canonical} while it is downloading. Cancel the download first."
                )

        if before_delete is not None:
            before_delete()

        freed_bytes = 0
        cache_info = (
            self._cache_scanner()
            if self._cache_scanner is not None
            else self._default_scan_cache()
        )
        repos = getattr(cache_info, "repos", ()) or ()
        commit_hashes: List[str] = []
        for repo in repos:
            if getattr(repo, "repo_id", None) == repo_id:
                freed_bytes += int(getattr(repo, "size_on_disk", 0) or 0)
                for rev in getattr(repo, "revisions", ()) or ():
                    commit_hash = getattr(rev, "commit_hash", None)
                    if commit_hash:
                        commit_hashes.append(str(commit_hash))

        if commit_hashes:
            strategy = cache_info.delete_revisions(*commit_hashes)
            strategy.execute()

        switched_to_tinyasr = bool(on_active_deleted(canonical)) if on_active_deleted is not None else False

        with self._lock:
            if (
                self._active_download.get("model_id") == canonical
                and self._active_download.get("status") not in ("downloading", "activating")
            ):
                self._set_download_state_locked(_idle_download_state())

        return {
            "status": "ok",
            "model_id": canonical,
            "freed_bytes": freed_bytes,
            "switched_to_tinyasr": switched_to_tinyasr,
            **self.get_models_status(),
        }
