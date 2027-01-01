import threading
import time
from types import SimpleNamespace
from typing import Any, List

import pytest

from core.whisper_model_manager import (
    WHISPER_ESTIMATED_BYTES,
    WHISPER_HF_REPOS,
    WhisperDownloadBusyError,
    WhisperModelManager,
)


def _fake_cache_info(repo_id: str, size_bytes: int, commit_hash: str = "abc123"):
    deleted: List[str] = []

    class _Strategy:
        def execute(self):
            deleted.append(commit_hash)

    repo = SimpleNamespace(
        repo_id=repo_id,
        size_on_disk=size_bytes,
        revisions=[SimpleNamespace(commit_hash=commit_hash)],
    )
    info = SimpleNamespace(
        repos=[repo],
        delete_revisions=lambda *hashes: _Strategy(),
        deleted=deleted,
    )
    return info


def test_is_model_downloaded_checks_allowed_models_only():
    calls: List[str] = []

    def checker(model_id: str) -> bool:
        calls.append(model_id)
        return model_id == "medium"

    manager = WhisperModelManager(cache_checker=checker)
    assert manager.is_model_downloaded("medium") is True
    assert manager.is_model_downloaded("large-v3") is False
    assert manager.is_model_downloaded("base") is False
    assert manager.is_model_downloaded("tiny") is False
    assert manager.is_model_downloaded("small") is False
    assert manager.is_model_downloaded("unknown") is False
    assert calls == ["medium", "large-v3"]


def test_get_models_status_reports_sizes_and_idle_state():
    cache_info = _fake_cache_info(WHISPER_HF_REPOS["medium"], 1_520_000_000)
    manager = WhisperModelManager(
        cache_checker=lambda m: m == "medium",
        cache_scanner=lambda: cache_info,
    )

    status = manager.get_models_status()
    assert status["models"]["medium"]["downloaded"] is True
    assert status["models"]["medium"]["size_bytes"] == 1_520_000_000
    assert status["models"]["large-v3"]["downloaded"] is False
    assert status["models"]["large-v3"]["size_bytes"] == 0
    assert status["models"]["large-v3"]["estimated_size_bytes"] == WHISPER_ESTIMATED_BYTES["large-v3"]
    assert status["active_download"]["status"] == "idle"


def test_start_download_streams_progress_activates_and_rejects_legacy():
    downloaded_set = set()
    activated: List[str] = []
    seen_percents: List[float] = []
    release_download = threading.Event()
    started = threading.Event()

    def fake_downloader(*, repo_id: str, allow_patterns: Any, tqdm_class: Any, **_kwargs: Any):
        assert repo_id == WHISPER_HF_REPOS["medium"]
        assert "model.bin" in allow_patterns
        started.set()
        with tqdm_class(total=100_000_000, unit="B", desc="model.bin") as bar:
            bar.update(40_000_000)
            release_download.wait(timeout=2.0)
            bar.update(60_000_000)
        downloaded_set.add("medium")

    manager = WhisperModelManager(
        cache_checker=lambda m: m in downloaded_set,
        cache_scanner=lambda: _fake_cache_info(WHISPER_HF_REPOS["medium"], 100_000_000),
        downloader=fake_downloader,
    )

    with pytest.raises(ValueError, match="Unsupported Whisper model"):
        manager.start_download("base")

    initial = manager.start_download("medium", on_complete=lambda mid: activated.append(mid))
    assert initial["active_download"]["status"] == "downloading"
    assert started.wait(timeout=2.0)

    # Concurrent download of a different model raises WhisperDownloadBusyError
    with pytest.raises(WhisperDownloadBusyError):
        manager.start_download("large-v3")

    # Same model reconnect is idempotent
    reconnect = manager.start_download("medium")
    assert reconnect["active_download"]["status"] == "downloading"

    deadline = time.monotonic() + 2.0
    while time.monotonic() < deadline:
        snap = manager.get_active_download_snapshot()
        seen_percents.append(snap["percent"])
        if snap["percent"] >= 39.0:
            break
        time.sleep(0.01)

    release_download.set()
    deadline = time.monotonic() + 2.0
    while time.monotonic() < deadline:
        snap = manager.get_active_download_snapshot()
        if snap["status"] == "completed":
            break
        time.sleep(0.01)

    final_snap = manager.get_active_download_snapshot()
    assert final_snap["status"] == "completed"
    assert final_snap["percent"] == 100.0
    assert activated == ["medium"]
    assert any(p >= 39.0 for p in seen_percents)


def test_cancel_download_stops_worker_without_activation():
    activated: List[str] = []
    started = threading.Event()
    allow_next_chunk = threading.Event()

    def fake_downloader(*, tqdm_class: Any, **_kwargs: Any):
        with tqdm_class(total=100_000_000, unit="B", desc="model.bin") as bar:
            bar.update(10_000_000)
            started.set()
            allow_next_chunk.wait(timeout=2.0)
            bar.update(10_000_000)

    manager = WhisperModelManager(
        cache_checker=lambda _m: False,
        cache_scanner=lambda: SimpleNamespace(repos=[]),
        downloader=fake_downloader,
    )

    manager.start_download("large-v3", on_complete=lambda mid: activated.append(mid))
    assert started.wait(timeout=2.0)

    cancelled = manager.cancel_download()
    assert cancelled["status"] == "cancelled"
    allow_next_chunk.set()
    if manager._download_thread is not None:
        manager._download_thread.join(timeout=2.0)

    assert manager.get_active_download_snapshot()["status"] == "cancelled"
    assert activated == []


def test_delete_model_unloads_deletes_revisions_and_switches_back():
    downloaded = {"medium"}
    order: List[str] = []
    cache_info = _fake_cache_info(WHISPER_HF_REPOS["medium"], 1_530_000_000, commit_hash="rev-1")

    def before_delete():
        order.append("unload")

    def scanner():
        return cache_info

    def orig_execute():
        order.append("delete_exec")
        downloaded.discard("medium")

    cache_info.delete_revisions = lambda *hashes: SimpleNamespace(execute=orig_execute)

    manager = WhisperModelManager(
        cache_checker=lambda m: m in downloaded,
        cache_scanner=scanner,
    )

    res = manager.delete_model(
        "medium",
        before_delete=before_delete,
        on_active_deleted=lambda mid: (order.append(f"revert:{mid}"), True)[1],
    )

    assert order == ["unload", "delete_exec", "revert:medium"]
    assert res["status"] == "ok"
    assert res["freed_bytes"] == 1_530_000_000
    assert res["switched_to_tinyasr"] is True
    assert res["models"]["medium"]["downloaded"] is False


def test_on_complete_runs_outside_lock_with_activating_state_and_ignores_late_cancel():
    observed: List[str] = []
    activated: List[str] = []
    cancel_result: List[str] = []

    def fake_downloader(*, tqdm_class: Any, **_kwargs: Any):
        with tqdm_class(total=100_000_000, unit="B", desc="model.bin") as bar:
            bar.update(100_000_000)

    manager = WhisperModelManager(
        cache_checker=lambda _m: False,
        cache_scanner=lambda: _fake_cache_info(WHISPER_HF_REPOS["medium"], 100_000_000),
        downloader=fake_downloader,
    )

    def on_complete(model_id: str) -> None:
        # Must not deadlock when reading snapshot from inside on_complete
        snap = manager.get_active_download_snapshot()
        observed.append(str(snap["status"]))
        late_cancel = manager.cancel_download()
        cancel_result.append(str(late_cancel["status"]))
        activated.append(model_id)

    manager.start_download("medium", on_complete=on_complete)
    if manager._download_thread is not None:
        manager._download_thread.join(timeout=2.0)

    assert observed == ["activating"]
    assert cancel_result == ["activating"]
    assert activated == ["medium"]
    assert manager.get_active_download_snapshot()["status"] == "completed"


def test_hf_hub_2_8_dual_snapshot_bars_no_double_counting_and_full_tqdm_api():
    seen_snapshots: List[dict] = []

    def fake_downloader(*, tqdm_class: Any, **_kwargs: Any):
        transfer_bar = tqdm_class(desc="Downloading bytes", total=0, initial=0, unit="B")
        reconstruct_bar = tqdm_class(
            desc="Reconstructing (incomplete total...)", total=0, initial=0, unit="B"
        )
        # Simulate huggingface_hub 2.8 _AggregatedTqdm mutating total and calling refresh / format_dict
        reconstruct_bar.total += 200_000_000
        transfer_bar.total += 200_000_000
        reconstruct_bar.refresh()
        assert transfer_bar.format_dict.get("rate") is None
        assert reconstruct_bar.format_dict.get("rate") is None

        transfer_bar.update(80_000_000)
        reconstruct_bar.update(40_000_000)
        seen_snapshots.append(manager.get_active_download_snapshot())

        transfer_bar.set_description_str("Download complete")
        reconstruct_bar.set_description("Reconstruction complete")
        seen_snapshots.append(manager.get_active_download_snapshot())

        transfer_bar.reset(total=0)
        transfer_bar.clear()
        transfer_bar.close()
        reconstruct_bar.close()

    manager = WhisperModelManager(
        cache_checker=lambda _m: False,
        cache_scanner=lambda: _fake_cache_info(WHISPER_HF_REPOS["medium"], 200_000_000),
        downloader=fake_downloader,
    )

    manager.start_download("medium")
    if manager._download_thread is not None:
        manager._download_thread.join(timeout=2.0)

    mid = seen_snapshots[0]
    assert mid["total_bytes"] == 200_000_000
    assert mid["downloaded_bytes"] == 80_000_000
    assert mid["percent"] == 40.0

    labels = {snap["current_file"] for snap in seen_snapshots}
    assert "Writing model files..." in labels
    assert manager.get_active_download_snapshot()["status"] == "completed"
