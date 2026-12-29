import os
import io
import shutil
import socketserver
import subprocess
import threading
import http.server
from unittest.mock import MagicMock, patch
import pytest
from core.media_transcoder import (
    FrameExtractionRequest,
    MediaTranscoder,
    MediaSpecs,
    FakeMediaAdapter,
    SubprocessMediaAdapter,
    MediaProcessAdapter,
    StreamAuthError,
    SOFTWARE_H264_ENCODER,
)


def test_fake_media_adapter_records_calls_and_returns_defaults(tmp_path):
    adapter = FakeMediaAdapter(default_duration=45.5, default_width=1280, default_height=720, default_fps=24.0)
    transcoder = MediaTranscoder(adapter=adapter)

    dummy_video = tmp_path / "video.mp4"
    dummy_video.write_text("video")

    specs = transcoder.probe_video(str(dummy_video))
    assert specs.duration == 45.5
    assert specs.width == 1280
    assert specs.height == 720
    assert specs.fps == 24.0

    assert transcoder.get_video_duration(str(dummy_video)) == 45.5
    assert transcoder.get_video_resolution(str(dummy_video)) == (1280, 720)
    assert len(adapter.calls) >= 1


def test_extract_frame_clamps_timestamps_and_creates_output(tmp_path):
    adapter = FakeMediaAdapter(default_duration=10.0)
    transcoder = MediaTranscoder(adapter=adapter)

    dummy_video = tmp_path / "clip.mp4"
    dummy_video.write_text("video")
    out_thumb = tmp_path / "output" / "thumbnail.jpg"

    # Request 25.0s on a 10.0s video -> clamped to 9.9s
    success = transcoder.extract_frame(str(dummy_video), timestamp=25.0, output_path=str(out_thumb))
    assert success is True
    assert out_thumb.exists()

    # Verify clamped timestamp passed to ffmpeg
    last_call = [args for name, args in adapter.calls if name == "run_ffmpeg"][-1]
    ss_idx = last_call.index("-ss")
    assert float(last_call[ss_idx + 1]) == 9.9


def test_extract_frame_returns_false_for_nonexistent_video(tmp_path):
    adapter = FakeMediaAdapter()
    transcoder = MediaTranscoder(adapter=adapter)

    out_thumb = tmp_path / "thumb.jpg"
    success = transcoder.extract_frame(str(tmp_path / "missing.mp4"), timestamp=5.0, output_path=str(out_thumb))
    assert success is False
    assert not out_thumb.exists()


def test_slice_video_validates_boundaries(tmp_path):
    adapter = FakeMediaAdapter()
    transcoder = MediaTranscoder(adapter=adapter)

    dummy_video = tmp_path / "source.mp4"
    dummy_video.write_text("dummy")
    out_clip = tmp_path / "clip.mp4"

    # Invalid boundary: start < 0
    with pytest.raises(ValueError, match="Invalid clip boundaries"):
        transcoder.slice_video(str(dummy_video), start_time=-1.0, end_time=10.0, output_path=str(out_clip))

    # Invalid boundary: end <= start
    with pytest.raises(ValueError, match="Invalid clip boundaries"):
        transcoder.slice_video(str(dummy_video), start_time=10.0, end_time=5.0, output_path=str(out_clip))

    # Valid boundary
    success = transcoder.slice_video(str(dummy_video), start_time=5.0, end_time=15.0, output_path=str(out_clip))
    assert success is True
    assert out_clip.exists()

    last_call = [args for name, args in adapter.calls if name == "run_ffmpeg"][-1]
    assert "-accurate_seek" in last_call
    assert str(dummy_video) in last_call


def test_extract_audio_produces_wav(tmp_path):
    adapter = FakeMediaAdapter()
    transcoder = MediaTranscoder(adapter=adapter)

    dummy_video = tmp_path / "source.mp4"
    dummy_video.write_text("dummy")
    out_audio = tmp_path / "audio_v2.wav"

    res = transcoder.extract_audio(str(dummy_video), str(out_audio))
    assert res == str(out_audio)
    assert out_audio.exists()

    last_call = [args for name, args in adapter.calls if name == "run_ffmpeg"][-1]
    assert "-acodec" in last_call
    assert "pcm_s16le" in last_call
    assert "16000" in last_call


def test_probe_video_handles_fractional_fps(tmp_path):
    adapter = FakeMediaAdapter()
    adapter.probe_overrides["mock.mp4"] = {
        "streams": [
            {
                "codec_type": "video",
                "width": 1920,
                "height": 1080,
                "r_frame_rate": "30000/1001",
                "duration": "12.345"
            }
        ]
    }
    transcoder = MediaTranscoder(adapter=adapter)
    specs = transcoder.probe_video("mock.mp4")
    assert specs.duration == 12.345
    assert specs.width == 1920
    assert specs.height == 1080
    assert specs.fps == 29.97


def test_subprocess_adapter_initialization_with_custom_ffmpeg_path(tmp_path):
    custom_bin = tmp_path / "custom_bin"
    custom_bin.mkdir()
    fake_ffmpeg = custom_bin / "ffmpeg"
    fake_ffmpeg.write_text("#!/bin/sh")

    class DummyConfigStore:
        def get(self, key):
            if key == "FFMPEG_PATH":
                return str(fake_ffmpeg)
            return None

    adapter = SubprocessMediaAdapter(config_store=DummyConfigStore())
    assert str(custom_bin) in adapter._env["PATH"]


def test_probe_video_caches_repeated_probes_and_invalidates_on_file_change(tmp_path):
    adapter = FakeMediaAdapter(default_duration=42.0, default_width=1920, default_height=1080, default_fps=30.0)
    transcoder = MediaTranscoder(adapter=adapter)

    video_file = tmp_path / "cached.mp4"
    video_file.write_bytes(b"initial bytes")

    specs1 = transcoder.probe_video(str(video_file))
    specs2 = transcoder.probe_video(str(video_file))
    dur = transcoder.get_video_duration(str(video_file))
    res = transcoder.get_video_resolution(str(video_file))

    assert specs1 == specs2
    assert dur == 42.0
    assert res == (1920, 1080)
    probe_calls = [c for c in adapter.calls if c[0] == "ffprobe_info"]
    assert len(probe_calls) == 1

    # Modifying the file size/mtime invalidates the cache key automatically
    video_file.write_bytes(b"updated bytes with different length")
    adapter.probe_overrides[str(video_file)] = {
        "streams": [{"codec_type": "video", "width": 1280, "height": 720, "avg_frame_rate": "24/1"}],
        "format": {"duration": "99.5"}
    }
    specs3 = transcoder.probe_video(str(video_file))
    assert specs3.duration == 99.5
    assert specs3.width == 1280
    assert specs3.height == 720
    assert specs3.fps == 24.0
    probe_calls = [c for c in adapter.calls if c[0] == "ffprobe_info"]
    assert len(probe_calls) == 2

    # Explicit invalidation clears entry for the path
    transcoder.invalidate_probe_cache(str(video_file))
    transcoder.probe_video(str(video_file))
    probe_calls = [c for c in adapter.calls if c[0] == "ffprobe_info"]
    assert len(probe_calls) == 3


def test_probe_video_bypasses_cache_when_file_stat_fails():
    adapter = FakeMediaAdapter()
    transcoder = MediaTranscoder(adapter=adapter)

    transcoder.probe_video("non_existent_virtual_path.mp4")
    transcoder.probe_video("non_existent_virtual_path.mp4")
    probe_calls = [c for c in adapter.calls if c[0] == "ffprobe_info"]
    assert len(probe_calls) == 2


def test_probe_video_falls_back_to_avg_frame_rate_when_r_frame_rate_zero(tmp_path):
    adapter = FakeMediaAdapter()
    video_file = tmp_path / "vfr.mp4"
    video_file.write_bytes(b"video")
    adapter.probe_overrides[str(video_file)] = {
        "streams": [
            {
                "codec_type": "video",
                "width": 1080,
                "height": 1920,
                "r_frame_rate": "0/0",
                "avg_frame_rate": "2997/100",
                "duration": "10.0"
            }
        ]
    }
    transcoder = MediaTranscoder(adapter=adapter)
    specs = transcoder.probe_video(str(video_file))
    assert specs.fps == 29.97


def test_ffmpeg_availability_and_dynamic_config_store_resolution(tmp_path):
    from core.config_store import InMemoryConfigStore

    unavailable_adapter = FakeMediaAdapter(ffmpeg_available=False)
    transcoder_missing = MediaTranscoder(adapter=unavailable_adapter)
    assert transcoder_missing.resolve_ffmpeg_path() is None
    assert transcoder_missing.is_ffmpeg_available() is False

    available_adapter = FakeMediaAdapter(ffmpeg_available=True, ffmpeg_path="/mock/bin/ffmpeg")
    transcoder_ok = MediaTranscoder(adapter=available_adapter)
    assert transcoder_ok.resolve_ffmpeg_path() == "/mock/bin/ffmpeg"
    assert transcoder_ok.is_ffmpeg_available() is True

    custom_dir = tmp_path / "dynamic_ffmpeg"
    custom_dir.mkdir()
    fake_ffmpeg = custom_dir / "ffmpeg"
    fake_ffmpeg.write_text("#!/bin/sh\n")

    cfg = InMemoryConfigStore({"FFMPEG_PATH": ""})
    sub_adapter = SubprocessMediaAdapter(config_store=cfg)
    assert str(custom_dir) not in sub_adapter._build_env()["PATH"]

    cfg.set("FFMPEG_PATH", str(fake_ffmpeg))
    assert sub_adapter.resolve_ffmpeg_path() == str(fake_ffmpeg)
    assert str(custom_dir) in sub_adapter._build_env()["PATH"]


def test_extract_clip_bundle_single_pass_produces_video_thumb_and_audio(tmp_path):
    adapter = FakeMediaAdapter()
    transcoder = MediaTranscoder(adapter=adapter)

    source_video = tmp_path / "source.mp4"
    source_video.write_text("source video bytes")
    out_video = tmp_path / "clip" / "video.mp4"
    out_thumb = tmp_path / "clip" / "thumbnail.jpg"
    out_audio = tmp_path / "ephemeral_audio.wav"

    result = transcoder.extract_clip_bundle(
        str(source_video),
        start_time=10.0,
        end_time=25.0,
        output_video_path=str(out_video),
        output_thumbnail_path=str(out_thumb),
        output_audio_path=str(out_audio),
    )

    assert result.video_path == str(out_video)
    assert result.thumbnail_path == str(out_thumb)
    assert result.audio_path == str(out_audio)
    assert result.encoder == "libx264"
    assert out_video.exists()
    assert out_thumb.exists()
    assert out_audio.exists()

    ffmpeg_calls = [args for name, args in adapter.calls if name == "run_ffmpeg"]
    ffprobe_calls = [arg for name, arg in adapter.calls if name == "ffprobe_info"]
    assert len(ffmpeg_calls) == 1
    assert len(ffprobe_calls) == 0

    args = ffmpeg_calls[0]
    assert "-accurate_seek" in args
    assert args[args.index("-bf") + 1] == "0"
    assert args[args.index("-avoid_negative_ts") + 1] == "auto"
    assert args[args.index("-movflags") + 1] == "+faststart"
    assert args[args.index("-frames:v") + 1] == "1"
    assert args[args.index("-update") + 1] == "1"
    assert args[args.index("-ar") + 1] == "16000"
    t_indices = [idx for idx, token in enumerate(args) if token == "-t"]
    assert len(t_indices) == 2
    assert all(args[idx + 1] == "15.0" for idx in t_indices)


def test_extract_clip_bundle_hardware_encoder_selection_and_override(tmp_path):
    from core.config_store import InMemoryConfigStore
    from core.hardware_profiler import FakeHardwareMetricsSource, HardwareProfiler

    source_video = tmp_path / "source.mp4"
    source_video.write_text("source")

    cases = [
        ("Darwin", "arm64", "apple_silicon", None, "libx264", ("-preset", "superfast", "-crf", "23", "-bf", "0")),
        ("Darwin", "arm64", "apple_silicon", "videotoolbox", "h264_videotoolbox", ("-q:v", "65", "-bf", "0")),
        ("Darwin", "arm64", "apple_silicon", "force", "h264_videotoolbox", ("-q:v", "65", "-bf", "0")),
        ("Darwin", "x86_64", "cpu", None, "h264_videotoolbox", ("-q:v", "65", "-bf", "0")),
        ("Darwin", "x86_64", "cpu", "disable", "libx264", ("-preset", "superfast", "-crf", "23", "-bf", "0")),
        ("Linux", "x86_64", "cuda", None, "h264_nvenc", ("-preset", "p4", "-cq", "23")),
        ("Linux", "x86_64", "cuda", "disable", "libx264", ("-preset", "superfast", "-crf", "23", "-bf", "0")),
        ("Linux", "x86_64", "cpu", None, "libx264", ("-preset", "superfast", "-crf", "23", "-bf", "0")),
    ]

    for idx, (system_os, cpu_arch, gpu_type, override, expected_codec, expected_tokens) in enumerate(cases):
        adapter = FakeMediaAdapter()
        profiler = HardwareProfiler(
            metrics_source=FakeHardwareMetricsSource(
                system_os=system_os,
                cpu_arch=cpu_arch,
                gpu_type=gpu_type,
            )
        )
        cfg = (
            InMemoryConfigStore({"FFMPEG_HARDWARE_ACCELERATION": override})
            if override is not None
            else None
        )
        transcoder = MediaTranscoder(adapter=adapter, config_store=cfg, hardware_profiler=profiler)
        out_video = tmp_path / f"clip_{idx}.mp4"

        result = transcoder.extract_clip_bundle(str(source_video), 1.0, 5.0, str(out_video))
        assert result.encoder == expected_codec
        call_args = [args for name, args in adapter.calls if name == "run_ffmpeg"][-1]
        assert call_args[call_args.index("-c:v") + 1] == expected_codec
        assert call_args[call_args.index("-pix_fmt") + 1] == "yuv420p"
        for i in range(0, len(expected_tokens), 2):
            flag, val = expected_tokens[i], expected_tokens[i + 1]
            assert call_args[call_args.index(flag) + 1] == val


def test_extract_clip_bundle_retries_once_with_software_on_hardware_failure(tmp_path):
    from core.config_store import InMemoryConfigStore
    from core.hardware_profiler import FakeHardwareMetricsSource, HardwareProfiler

    source_video = tmp_path / "source.mp4"
    source_video.write_text("source")

    scenarios = [
        ("Darwin", "x86_64", "cpu", None),
        ("Darwin", "arm64", "apple_silicon", "videotoolbox"),
    ]

    for idx, (system_os, cpu_arch, gpu_type, override) in enumerate(scenarios):
        out_video = tmp_path / f"out_{idx}.mp4"
        out_thumb = tmp_path / f"thumb_{idx}.jpg"
        out_audio = tmp_path / f"audio_{idx}.wav"

        adapter = FakeMediaAdapter(fail_codecs={"h264_videotoolbox"})
        profiler = HardwareProfiler(
            metrics_source=FakeHardwareMetricsSource(
                system_os=system_os,
                cpu_arch=cpu_arch,
                gpu_type=gpu_type,
            )
        )
        cfg = (
            InMemoryConfigStore({"FFMPEG_HARDWARE_ACCELERATION": override})
            if override is not None
            else None
        )
        transcoder = MediaTranscoder(adapter=adapter, config_store=cfg, hardware_profiler=profiler)

        result = transcoder.extract_clip_bundle(
            str(source_video),
            start_time=0.0,
            end_time=8.0,
            output_video_path=str(out_video),
            output_thumbnail_path=str(out_thumb),
            output_audio_path=str(out_audio),
        )

        ffmpeg_calls = [args for name, args in adapter.calls if name == "run_ffmpeg"]
        assert len(ffmpeg_calls) == 2
        assert ffmpeg_calls[0][ffmpeg_calls[0].index("-c:v") + 1] == "h264_videotoolbox"
        assert ffmpeg_calls[1][ffmpeg_calls[1].index("-c:v") + 1] == "libx264"
        assert result.encoder == "libx264"
        assert out_video.exists()
        assert out_thumb.exists()
        assert out_audio.exists()


def test_extract_clip_bundle_falls_back_without_audio_on_silent_video(tmp_path):
    source_video = tmp_path / "silent.mp4"
    source_video.write_text("silent video")
    out_video = tmp_path / "out.mp4"
    out_thumb = tmp_path / "thumb.jpg"
    out_audio = tmp_path / "audio.wav"

    def fail_on_audio_map(args):
        if "0:a:0" in args:
            raise RuntimeError("Stream map '0:a:0' matches no streams")

    adapter = FakeMediaAdapter(ffmpeg_side_effect=fail_on_audio_map)
    transcoder = MediaTranscoder(adapter=adapter)

    result = transcoder.extract_clip_bundle(
        str(source_video),
        start_time=2.0,
        end_time=6.0,
        output_video_path=str(out_video),
        output_thumbnail_path=str(out_thumb),
        output_audio_path=str(out_audio),
    )

    ffmpeg_calls = [args for name, args in adapter.calls if name == "run_ffmpeg"]
    assert len(ffmpeg_calls) == 2
    assert "0:a:0" in ffmpeg_calls[0]
    assert "0:a:0" not in ffmpeg_calls[1]
    assert result.video_path == str(out_video)
    assert result.thumbnail_path == str(out_thumb)
    assert result.audio_path is None
    assert out_video.exists()
    assert out_thumb.exists()
    assert not out_audio.exists()


def test_extract_frame_skips_ffprobe_at_timestamp_zero(tmp_path):
    adapter = FakeMediaAdapter()
    transcoder = MediaTranscoder(adapter=adapter)

    dummy_video = tmp_path / "clip.mp4"
    dummy_video.write_text("video")
    out_thumb = tmp_path / "thumb.jpg"

    success = transcoder.extract_frame(str(dummy_video), timestamp=0.0, output_path=str(out_thumb))
    assert success is True
    assert out_thumb.exists()

    ffmpeg_calls = [args for name, args in adapter.calls if name == "run_ffmpeg"]
    ffprobe_calls = [arg for name, arg in adapter.calls if name == "ffprobe_info"]
    assert len(ffmpeg_calls) == 1
    assert len(ffprobe_calls) == 0
    assert float(ffmpeg_calls[0][ffmpeg_calls[0].index("-ss") + 1]) == 0.0


def test_extract_frames_batches_clamps_skips_existing_and_isolates_failures(tmp_path):
    video = tmp_path / "source.mp4"
    video.write_text("video")

    existing_out = tmp_path / "thumbs" / "thumb_5.jpg"
    existing_out.parent.mkdir(parents=True)
    existing_out.write_bytes(b"existing-jpg")

    fail_out = tmp_path / "thumbs" / "thumb_12.jpg"
    clamped_out = tmp_path / "thumbs" / "thumb_25.jpg"
    zero_out = tmp_path / "thumbs" / "thumb_0.jpg"
    dup_out = tmp_path / "thumbs" / "thumb_8.jpg"

    def fail_on_12s(args):
        if str(fail_out) in args:
            raise RuntimeError("simulated frame seek failure")

    # 1. With video_duration provided: 0 ffprobe calls; existing skipped; failure isolated
    adapter = FakeMediaAdapter(ffmpeg_side_effect=fail_on_12s)
    transcoder = MediaTranscoder(adapter=adapter)
    requests = [
        FrameExtractionRequest(timestamp=5.0, output_path=str(existing_out)),
        FrameExtractionRequest(timestamp=-3.0, output_path=str(zero_out)),
        FrameExtractionRequest(timestamp=12.0, output_path=str(fail_out)),
        FrameExtractionRequest(timestamp=25.0, output_path=str(clamped_out)),
        FrameExtractionRequest(timestamp=8.0, output_path=str(dup_out)),
        FrameExtractionRequest(timestamp=9.0, output_path=str(dup_out)),
    ]
    results = transcoder.extract_frames(
        str(video), requests, video_duration=20.0, max_workers=4
    )

    assert results[str(existing_out)] is True
    assert results[str(zero_out)] is True
    assert results[str(fail_out)] is False
    assert results[str(clamped_out)] is True
    assert results[str(dup_out)] is True
    assert zero_out.exists()
    assert not fail_out.exists()
    assert clamped_out.exists()
    assert dup_out.exists()

    ffprobe_calls = [c for c in adapter.calls if c[0] == "ffprobe_info"]
    ffmpeg_calls = [args for name, args in adapter.calls if name == "run_ffmpeg"]
    assert len(ffprobe_calls) == 0
    # 5 unique paths minus 1 existing = 4 ffmpeg invocations
    assert len(ffmpeg_calls) == 4

    zero_args = next(a for a in ffmpeg_calls if str(zero_out) in a)
    assert float(zero_args[zero_args.index("-ss") + 1]) == 0.0
    clamped_args = next(a for a in ffmpeg_calls if str(clamped_out) in a)
    assert float(clamped_args[clamped_args.index("-ss") + 1]) == 19.9
    dup_args = next(a for a in ffmpeg_calls if str(dup_out) in a)
    assert float(dup_args[dup_args.index("-ss") + 1]) == 8.0

    # 2. Second pass with missing files gone now skips ALL 4 present files -> 0 ffprobe, 0 ffmpeg
    adapter.calls.clear()
    all_present = transcoder.extract_frames(
        str(video),
        [
            (5.0, str(existing_out)),
            (0.0, str(zero_out)),
            (25.0, str(clamped_out)),
            (8.0, str(dup_out)),
        ],
    )
    assert all(all_present.values())
    assert adapter.calls == []

    # 3. overwrite=True forces re-extraction and probes only ONCE without video_duration
    fresh_adapter = FakeMediaAdapter(default_duration=30.0)
    fresh_transcoder = MediaTranscoder(adapter=fresh_adapter)
    overwrite_res = fresh_transcoder.extract_frames(
        str(video),
        [(1.0 + i, str(tmp_path / f"batch_{i}.jpg")) for i in range(6)],
        overwrite=True,
        max_workers=4,
    )
    assert len(overwrite_res) == 6
    assert all(overwrite_res.values())
    assert len([c for c in fresh_adapter.calls if c[0] == "ffprobe_info"]) == 1
    assert len([c for c in fresh_adapter.calls if c[0] == "run_ffmpeg"]) == 6

    # 4. Empty requests and missing video edge cases
    assert fresh_transcoder.extract_frames(str(video), []) == {}
    missing_res = fresh_transcoder.extract_frames(
        str(tmp_path / "missing.mp4"), [(1.0, str(zero_out))]
    )
    assert missing_res == {str(zero_out): False}


def test_seed_probe_cache_skips_ffprobe_and_invalidates_on_change(tmp_path):
    adapter = FakeMediaAdapter(default_duration=99.0)
    transcoder = MediaTranscoder(adapter=adapter)
    video = tmp_path / "persisted.mp4"
    video.write_bytes(b"original video bytes")

    transcoder.seed_probe_cache(
        str(video),
        MediaSpecs(duration=123.4, width=1920, height=1080, fps=29.97),
    )
    specs = transcoder.probe_video(str(video))
    assert specs == MediaSpecs(duration=123.4, width=1920, height=1080, fps=29.97)
    assert adapter.calls == []

    video.write_bytes(b"updated video bytes with new size")
    reprobed = transcoder.probe_video(str(video))
    assert reprobed.duration == 99.0
    assert len([c for c in adapter.calls if c[0] == "ffprobe_info"]) == 1


@patch("subprocess.run")
def test_subprocess_adapter_run_ffmpeg_strips_leading_ffmpeg_token(mock_subprocess):
    mock_res = MagicMock()
    mock_res.returncode = 0
    mock_subprocess.return_value = mock_res

    adapter = SubprocessMediaAdapter()
    adapter.run_ffmpeg(["ffmpeg", "-y", "-version"])
    assert mock_subprocess.call_args[0][0] == ["ffmpeg", "-y", "-version"]

    adapter.run_ffmpeg(["-y", "-version"])
    assert mock_subprocess.call_args[0][0] == ["ffmpeg", "-y", "-version"]


def test_media_specs_persisted_dict_roundtrip_and_strict_has_audio_validation():
    specs_with_audio = MediaSpecs(duration=12.3456, width=1920, height=1080, fps=29.9704, has_audio=True)
    payload = specs_with_audio.to_persisted_dict(filename="video.mp4", mtime_ns=123456789, size=4096)
    assert payload == {
        "filename": "video.mp4",
        "mtime_ns": 123456789,
        "size": 4096,
        "duration": 12.346,
        "width": 1920,
        "height": 1080,
        "fps": 29.97,
        "has_audio": True,
    }
    assert MediaSpecs.from_persisted_dict(
        payload, filename="video.mp4", mtime_ns=123456789, size=4096
    ) == MediaSpecs(duration=12.346, width=1920, height=1080, fps=29.97, has_audio=True)

    # Preserve has_audio=False accurately
    silent_specs = MediaSpecs(duration=0.0, width=1080, height=1920, fps=24.0, has_audio=False)
    silent_payload = silent_specs.to_persisted_dict(filename="video.mp4", mtime_ns=99, size=0)
    assert silent_payload["has_audio"] is False
    assert MediaSpecs.from_persisted_dict(
        silent_payload, filename="video.mp4", mtime_ns=99, size=0
    ) == silent_specs

    # Legacy payloads missing has_audio or using non-bool values must be rejected
    missing_audio = dict(payload)
    del missing_audio["has_audio"]
    assert MediaSpecs.from_persisted_dict(missing_audio, filename="video.mp4", mtime_ns=123456789, size=4096) is None
    for invalid_has_audio in (None, 1, 0, "true", "false"):
        bad = {**payload, "has_audio": invalid_has_audio}
        assert MediaSpecs.from_persisted_dict(bad, filename="video.mp4", mtime_ns=123456789, size=4096) is None

    # Reject mismatched fingerprint, bool-encoded numbers/fingerprint, non-finite values, and empty bounds
    assert MediaSpecs.from_persisted_dict("not-a-dict", filename="video.mp4", mtime_ns=123456789, size=4096) is None
    assert MediaSpecs.from_persisted_dict(payload, filename="other.mp4", mtime_ns=123456789, size=4096) is None
    assert MediaSpecs.from_persisted_dict(payload, filename="video.mp4", mtime_ns=123456788, size=4096) is None
    assert MediaSpecs.from_persisted_dict(payload, filename="video.mp4", mtime_ns=123456789, size=4097) is None
    assert MediaSpecs.from_persisted_dict({**silent_payload, "size": False}, filename="video.mp4", mtime_ns=99, size=0) is None
    assert MediaSpecs.from_persisted_dict({**payload, "mtime_ns": True}, filename="video.mp4", mtime_ns=1, size=4096) is None
    for bad_fields in (
        {"duration": True},
        {"width": False},
        {"height": True},
        {"fps": True},
        {"duration": float("nan")},
        {"fps": float("inf")},
        {"duration": -0.1},
        {"width": -1},
        {"height": -1},
        {"fps": 0.0},
        {"fps": 0.001},
        {"duration": 0.0, "width": 0, "height": 1080},
        {"duration": 0.0, "width": 1920, "height": 0},
    ):
        assert MediaSpecs.from_persisted_dict(
            {**payload, **bad_fields}, filename="video.mp4", mtime_ns=123456789, size=4096
        ) is None


def test_extract_frames_reports_monotonic_progress_and_isolates_callback_errors(tmp_path):
    video = tmp_path / "source.mp4"
    video.write_text("video")

    existing_out = tmp_path / "thumb_0.jpg"
    existing_out.write_bytes(b"already-here")
    new_outs = [tmp_path / f"thumb_{i}.jpg" for i in range(1, 4)]

    adapter = FakeMediaAdapter(default_duration=60.0)
    transcoder = MediaTranscoder(adapter=adapter)
    requests = [FrameExtractionRequest(timestamp=0.0, output_path=str(existing_out))] + [
        FrameExtractionRequest(timestamp=float(i * 5), output_path=str(path))
        for i, path in enumerate(new_outs, start=1)
    ]

    recorded = []

    def faulty_cb(done, total):
        recorded.append((done, total))
        if done == 2:
            raise RuntimeError("boom in progress callback")

    results = transcoder.extract_frames(
        str(video),
        requests,
        video_duration=60.0,
        max_workers=3,
        on_frame_complete=faulty_cb,
    )

    assert all(results.values())
    assert recorded == [(1, 4), (2, 4), (3, 4), (4, 4)]

    seq_recorded = []
    transcoder.extract_frames(
        str(video),
        requests,
        video_duration=60.0,
        overwrite=True,
        max_workers=1,
        on_frame_complete=lambda d, t: seq_recorded.append((d, t)),
    )
    assert seq_recorded == [(1, 4), (2, 4), (3, 4), (4, 4)]


def test_extract_clip_bundle_from_streams_sanitizes_crlf_headers(tmp_path):
    adapter = FakeMediaAdapter()
    transcoder = MediaTranscoder(adapter=adapter)
    out_video = tmp_path / "video.mp4"

    transcoder.extract_clip_bundle_from_streams(
        "https://example.com/video-track",
        0.0,
        5.0,
        str(out_video),
        video_headers={
            "User-Agent": "Mozilla/5.0\r\nX-Injected: evil",
            "Referer": "https://www.youtube.com/\n",
            "": "ignored",
            "   ": "also-ignored",
        },
    )

    ffmpeg_calls = [args for name, args in adapter.calls if "ffmpeg" in name]
    assert len(ffmpeg_calls) == 1
    cmd = ffmpeg_calls[0]
    header_idx = cmd.index("-headers")
    assert cmd[header_idx + 1] == "User-Agent: Mozilla/5.0X-Injected: evil\r\nReferer: https://www.youtube.com/\r\n"


def test_extract_clip_bundle_from_streams_dash_and_muxed_and_validation(tmp_path):
    adapter = FakeMediaAdapter()
    transcoder = MediaTranscoder(adapter=adapter)
    out_video = tmp_path / "video.mp4"
    out_thumb = tmp_path / "thumbnail.jpg"
    out_audio = tmp_path / "audio.wav"
    progress_updates = []

    res = transcoder.extract_clip_bundle_from_streams(
        "https://example.com/video-track",
        12.5,
        27.5,
        str(out_video),
        audio_url="https://example.com/audio-track",
        video_headers={"User-Agent": "TestUA\r\nBad: 1"},
        audio_headers={"Referer": "https://youtube.com"},
        output_thumbnail_path=str(out_thumb),
        output_audio_path=str(out_audio),
        progress_callback=progress_updates.append,
    )

    assert res.video_path == str(out_video)
    assert res.thumbnail_path == str(out_thumb)
    assert res.audio_path == str(out_audio)
    assert out_video.exists()
    assert out_thumb.exists()
    assert out_audio.exists()
    assert len(progress_updates) >= 1
    assert all(0.0 <= p <= 100.0 for p in progress_updates)

    ffmpeg_calls = [args for name, args in adapter.calls if "ffmpeg" in name]
    assert len(ffmpeg_calls) == 1
    cmd = ffmpeg_calls[0]
    assert cmd.count("-reconnect") == 2
    assert cmd.count("-reconnect_streamed") == 2
    assert cmd.count("-reconnect_delay_max") == 2
    assert cmd.count("-rw_timeout") == 2
    assert cmd.count("-short_seek_size") == 2
    input_indices = [i for i, tok in enumerate(cmd) if tok == "-i"]
    short_seek_indices = [i for i, tok in enumerate(cmd) if tok == "-short_seek_size"]
    assert len(input_indices) == 2
    assert cmd[short_seek_indices[0] + 1] == "32768"
    assert cmd[short_seek_indices[1] + 1] == "32768"
    assert short_seek_indices[0] < input_indices[0] < short_seek_indices[1] < input_indices[1]
    assert "User-Agent: TestUABad: 1\r\n" in cmd
    assert "Referer: https://youtube.com\r\n" in cmd
    assert "-accurate_seek" in cmd
    assert "-ss" in cmd
    assert "12.5" in cmd
    assert "-t" in cmd
    assert "15.0" in cmd
    assert "0:v:0" in cmd
    assert "1:a:0" in cmd

    # Muxed fallback maps single input 0:a?
    adapter.calls.clear()
    out_video_muxed = tmp_path / "muxed.mp4"
    transcoder.extract_clip_bundle_from_streams(
        "https://example.com/muxed.mp4",
        0.0,
        10.0,
        str(out_video_muxed),
    )
    muxed_cmd = [args for name, args in adapter.calls if "ffmpeg" in name][0]
    assert muxed_cmd.count("-reconnect") == 1
    assert muxed_cmd.count("-short_seek_size") == 1
    assert muxed_cmd[muxed_cmd.index("-short_seek_size") + 1] == "32768"
    assert muxed_cmd.index("-short_seek_size") < muxed_cmd.index("-i")
    assert "0:a?" in muxed_cmd
    assert "1:a:0" not in muxed_cmd

    # URL & bounds validation
    with pytest.raises(ValueError):
        transcoder.extract_clip_bundle_from_streams("file:///etc/passwd", 0.0, 5.0, str(out_video))
    with pytest.raises(ValueError):
        transcoder.extract_clip_bundle_from_streams("https://example.com/v", 10.0, 5.0, str(out_video))


def test_extract_clip_bundle_from_streams_hw_and_silent_fallbacks(tmp_path, monkeypatch):
    monkeypatch.setenv("FFMPEG_HARDWARE_ACCELERATION", "videotoolbox")
    out_video = tmp_path / "video.mp4"
    out_audio = tmp_path / "audio.wav"
    deleted_check = []

    def muxed_side_effect(args):
        if "h264_videotoolbox" in args:
            # Write partial file that must be cleaned up before retry
            with open(out_video, "wb") as f:
                f.write(b"partial")
            deleted_check.append("hw_failed")
            raise RuntimeError("FFmpeg Error: h264_videotoolbox unavailable")
        if "0:a:0" in args:
            raise RuntimeError("FFmpeg Error: Stream map '0:a:0' matches no streams")

    adapter = FakeMediaAdapter(ffmpeg_side_effect=muxed_side_effect)
    transcoder = MediaTranscoder(adapter=adapter)
    res = transcoder.extract_clip_bundle_from_streams(
        "https://example.com/v",
        5.0,
        15.0,
        str(out_video),
        output_audio_path=str(out_audio),
    )
    assert deleted_check == ["hw_failed"]
    assert res.encoder == "libx264"
    assert res.audio_path is None
    assert out_video.exists()

    # Separate DASH audio track must NOT silently drop audio on missing-stream errors
    dash_out = tmp_path / "dash_video.mp4"
    dash_audio = tmp_path / "dash_audio.wav"

    def dash_missing_audio(args):
        if "1:a:0" in args:
            raise RuntimeError("FFmpeg Error: Stream map '1:a:0' matches no streams")

    dash_transcoder = MediaTranscoder(adapter=FakeMediaAdapter(ffmpeg_side_effect=dash_missing_audio))
    with pytest.raises(RuntimeError, match="1:a:0"):
        dash_transcoder.extract_clip_bundle_from_streams(
            "https://example.com/v",
            5.0,
            15.0,
            str(dash_out),
            audio_url="https://example.com/a",
            output_audio_path=str(dash_audio),
        )
    assert not dash_out.exists()


@patch("subprocess.Popen")
def test_subprocess_adapter_run_ffmpeg_with_progress_parses_out_time_us_and_cancellation(mock_popen):
    fake_proc = MagicMock()
    fake_proc.stdout = io.StringIO(
        "frame=10\n"
        "out_time_us=5000000\n"
        "progress=continue\n"
        "out_time_us=10000000\n"
        "progress=end\n"
    )
    fake_proc.stderr = io.StringIO("")
    fake_proc.returncode = 0
    fake_proc.poll.return_value = 0
    fake_proc.wait.return_value = 0
    mock_popen.return_value = fake_proc

    adapter = SubprocessMediaAdapter()
    pcts = []
    ok = adapter.run_ffmpeg_with_progress(
        ["-y", "-i", "https://example.com/v", "-t", "10.0", "out.mp4"],
        duration=10.0,
        progress_callback=pcts.append,
    )
    assert ok is True
    assert "-progress" in mock_popen.call_args[0][0]
    assert "pipe:1" in mock_popen.call_args[0][0]
    assert 50.0 in pcts
    assert 99.0 in pcts

    # Pre-cancelled event aborts immediately
    cancel = threading.Event()
    cancel.set()
    with pytest.raises(RuntimeError, match="cancel"):
        adapter.run_ffmpeg_with_progress(["-y", "out.mp4"], duration=10.0, cancel_event=cancel)


@patch("subprocess.Popen")
def test_subprocess_adapter_escalates_terminate_to_kill_on_cancel(mock_popen):
    import subprocess

    fake_proc = MagicMock()
    exited = threading.Event()

    class BlockingStdout:
        def __iter__(self):
            exited.wait(timeout=5.0)
            return iter([])

    fake_proc.stdout = BlockingStdout()
    fake_proc.stderr = io.StringIO("")
    fake_proc.returncode = -9
    fake_proc.poll.side_effect = lambda: -9 if exited.is_set() else None

    def fake_wait(timeout=None):
        if exited.wait(timeout=timeout if timeout is not None else 5.0):
            return -9
        raise subprocess.TimeoutExpired(cmd="ffmpeg", timeout=timeout or 0)

    fake_proc.wait.side_effect = fake_wait
    fake_proc.kill.side_effect = lambda: exited.set()
    mock_popen.return_value = fake_proc

    adapter = SubprocessMediaAdapter()
    cancel = threading.Event()
    timer = threading.Timer(0.05, cancel.set)
    timer.start()
    try:
        with pytest.raises(RuntimeError, match="cancel"):
            adapter.run_ffmpeg_with_progress(["-y", "out.mp4"], duration=10.0, cancel_event=cancel)
    finally:
        timer.cancel()

    fake_proc.terminate.assert_called_once()
    fake_proc.kill.assert_called_once()


def test_extract_frames_from_stream_atomic_overwrite_and_http_range_flags(tmp_path):
    target_10 = tmp_path / "thumb_10.jpg"
    target_10.write_bytes(b"lowres-storyboard-tile")
    target_25 = tmp_path / "thumb_25.jpg"

    def fake_ffmpeg(args):
        out_path = args[-1]
        assert ".tmp." in out_path and out_path.endswith(".jpg")
        with open(out_path, "wb") as f:
            f.write(b"hd-720p-keyframe")

    adapter = FakeMediaAdapter(ffmpeg_side_effect=fake_ffmpeg)
    adapter.simulate_output_creation = False
    transcoder = MediaTranscoder(adapter=adapter)
    completed = []

    results = transcoder.extract_frames_from_stream(
        "https://rr1.googlevideo.com/videoplayback?id=123",
        [(10.0, str(target_10)), FrameExtractionRequest(25.0, str(target_25))],
        video_headers={"User-Agent": "TestUA\r\nBad: 1"},
        video_duration=60.0,
        max_workers=2,
        on_frame_complete=lambda path, ok: completed.append((path, ok)),
    )

    assert results == {str(target_10): True, str(target_25): True}
    assert target_10.read_bytes() == b"hd-720p-keyframe"
    assert target_25.read_bytes() == b"hd-720p-keyframe"
    assert list(tmp_path.glob("*.tmp.jpg")) == []
    assert sorted(completed) == sorted([(str(target_10), True), (str(target_25), True)])

    ffmpeg_calls = [args for name, args in adapter.calls if "ffmpeg" in name]
    assert len(ffmpeg_calls) == 2
    cmd = ffmpeg_calls[0]
    assert cmd.index("-ss") < cmd.index("-i")
    assert "-rw_timeout" in cmd
    assert "-short_seek_size" in cmd
    assert cmd[cmd.index("-short_seek_size") + 1] == "32768"
    assert cmd.index("-short_seek_size") < cmd.index("-i")
    assert "-reconnect" in cmd
    assert "-frames:v" in cmd and cmd[cmd.index("-frames:v") + 1] == "1"
    assert cmd[cmd.index("-headers") + 1] == "User-Agent: TestUABad: 1\r\n"


def test_extract_frames_from_stream_preserves_existing_file_and_cleans_temp_on_failure(tmp_path):
    target = tmp_path / "thumb_10.jpg"
    target.write_bytes(b"original-storyboard")

    def failing_ffmpeg(args):
        out_path = args[-1]
        with open(out_path, "wb") as f:
            f.write(b"partial-corrupt")
        raise RuntimeError("FFmpeg read error")

    adapter = FakeMediaAdapter(ffmpeg_side_effect=failing_ffmpeg)
    adapter.simulate_output_creation = False
    transcoder = MediaTranscoder(adapter=adapter)

    results = transcoder.extract_frames_from_stream(
        "https://rr1.googlevideo.com/videoplayback",
        [(10.0, str(target))],
    )

    assert results == {str(target): False}
    assert target.read_bytes() == b"original-storyboard"
    assert list(tmp_path.glob("*.tmp.jpg")) == []


def test_extract_frames_from_stream_raises_stream_auth_error_on_403_or_410(tmp_path):
    target = tmp_path / "thumb_403.jpg"
    target.write_bytes(b"original-storyboard")

    def auth_fail_ffmpeg(_args):
        raise RuntimeError("HTTP error 403 Forbidden")

    adapter = FakeMediaAdapter(ffmpeg_side_effect=auth_fail_ffmpeg)
    adapter.simulate_output_creation = False
    transcoder = MediaTranscoder(adapter=adapter)

    with pytest.raises(StreamAuthError, match="403"):
        transcoder.extract_frames_from_stream(
            "https://rr1.googlevideo.com/videoplayback",
            [(403.0, str(target))],
            abort_on_auth_error=True,
        )

    assert target.read_bytes() == b"original-storyboard"
    assert list(tmp_path.glob("*.tmp.jpg")) == []


def test_extract_frames_from_stream_rejects_invalid_urls_without_running_ffmpeg(tmp_path):
    adapter = FakeMediaAdapter()
    transcoder = MediaTranscoder(adapter=adapter)
    target = tmp_path / "thumb_5.jpg"

    results = transcoder.extract_frames_from_stream(
        "file:///etc/passwd",
        [(5.0, str(target))],
    )

    assert results == {str(target): False}
    assert adapter.calls == []


@pytest.mark.parametrize(
    "error_message",
    ["HTTP error 403 Forbidden", "HTTP error 410 Gone"],
)
def test_extract_frames_from_stream_aborts_queued_tasks_on_first_auth_error(
    tmp_path, error_message
):
    requests = [(float(idx * 10), str(tmp_path / f"thumb_{idx}.jpg")) for idx in range(8)]
    completed = []
    lock = threading.Lock()
    call_count = [0]
    second_started = threading.Event()
    first_failed = threading.Event()

    def fake_ffmpeg(args):
        import time

        out_path = args[-1]
        with lock:
            call_count[0] += 1
            idx = call_count[0]
        if idx == 1:
            second_started.wait(timeout=2.0)
            first_failed.set()
            raise RuntimeError(error_message)
        if idx == 2:
            second_started.set()
            first_failed.wait(timeout=2.0)
            time.sleep(0.05)
            with open(out_path, "wb") as f:
                f.write(b"ok-before-abort")
            return
        with open(out_path, "wb") as f:
            f.write(b"should-not-run")

    adapter = FakeMediaAdapter(ffmpeg_side_effect=fake_ffmpeg)
    adapter.simulate_output_creation = False
    transcoder = MediaTranscoder(adapter=adapter)

    with pytest.raises(StreamAuthError, match="403|410"):
        transcoder.extract_frames_from_stream(
            "https://rr1.googlevideo.com/videoplayback",
            requests,
            max_workers=2,
            abort_on_auth_error=True,
            on_frame_complete=lambda path, ok: completed.append((path, ok)),
        )

    assert call_count[0] <= 2
    assert list(tmp_path.glob("*.tmp.jpg")) == []
    assert all(ok is True for _, ok in completed)


def test_extract_frames_from_stream_continues_all_tasks_when_abort_disabled(tmp_path):
    requests = [(float(idx * 10), str(tmp_path / f"thumb_{idx}.jpg")) for idx in range(4)]
    lock = threading.Lock()
    call_count = [0]

    def fake_ffmpeg(args):
        out_path = args[-1]
        with lock:
            call_count[0] += 1
            idx = call_count[0]
        if idx == 1:
            raise RuntimeError("HTTP error 403 Forbidden")
        with open(out_path, "wb") as f:
            f.write(b"frame")

    adapter = FakeMediaAdapter(ffmpeg_side_effect=fake_ffmpeg)
    adapter.simulate_output_creation = False
    transcoder = MediaTranscoder(adapter=adapter)

    results = transcoder.extract_frames_from_stream(
        "https://rr1.googlevideo.com/videoplayback",
        requests,
        max_workers=2,
        abort_on_auth_error=False,
    )

    assert call_count[0] == 4
    assert sum(1 for ok in results.values() if ok) == 3
    assert sum(1 for ok in results.values() if not ok) == 1
    assert list(tmp_path.glob("*.tmp.jpg")) == []


def test_extract_audio_snippet_bytes_bounds_args_and_handles_failures(tmp_path):
    media_file = tmp_path / "analysis_audio.m4a"
    media_file.write_bytes(b"fake-audio-input")

    captured_temp_paths = []

    def inspect_temp(args):
        out_path = args[-1]
        captured_temp_paths.append(out_path)

    adapter = FakeMediaAdapter(ffmpeg_side_effect=inspect_temp)
    transcoder = MediaTranscoder(adapter=adapter)

    snippet = transcoder.extract_audio_snippet_bytes(str(media_file), start_time=34.0, duration=5.0)
    assert snippet == b"mock-media-output"
    assert len(captured_temp_paths) == 1
    assert not os.path.exists(captured_temp_paths[0])

    ff_args = [args for name, args in adapter.calls if name == "run_ffmpeg"][-1]
    assert ff_args[ff_args.index("-ss") + 1] == "34.000"
    assert ff_args[ff_args.index("-i") + 1] == str(media_file)
    assert ff_args[ff_args.index("-t") + 1] == "5.000"
    assert "-vn" in ff_args
    assert ff_args[ff_args.index("-acodec") + 1] == "pcm_s16le"
    assert ff_args[ff_args.index("-ar") + 1] == "8000"
    assert ff_args[ff_args.index("-ac") + 1] == "1"

    # Negative start clamps to 0.000 and oversized duration clamps to 12.000
    assert transcoder.extract_audio_snippet_bytes(str(media_file), start_time=-3.5, duration=30.0) == b"mock-media-output"
    clamped_args = [args for name, args in adapter.calls if name == "run_ffmpeg"][-1]
    assert clamped_args[clamped_args.index("-ss") + 1] == "0.000"
    assert clamped_args[clamped_args.index("-t") + 1] == "12.000"

    # Missing file, non-positive duration, max_bytes overflow, and adapter failure return None cleanly
    assert transcoder.extract_audio_snippet_bytes(str(tmp_path / "missing.m4a"), 0.0, 5.0) is None
    assert transcoder.extract_audio_snippet_bytes(str(media_file), 0.0, 0.0) is None
    assert transcoder.extract_audio_snippet_bytes(str(media_file), 0.0, 5.0, max_bytes=4) is None

    failing_adapter = FakeMediaAdapter(
        ffmpeg_side_effect=lambda _args: (_ for _ in ()).throw(RuntimeError("ffmpeg boom"))
    )
    failing_transcoder = MediaTranscoder(adapter=failing_adapter)
    assert failing_transcoder.extract_audio_snippet_bytes(str(media_file), 1.0, 5.0) is None


def test_stream_extract_frame_and_clip_bundle_avoid_http_soft_seek_drain(tmp_path):
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        pytest.skip("ffmpeg not available")

    sample_mp4 = tmp_path / "sample.mp4"
    gen = subprocess.run(
        [
            ffmpeg_bin, "-hide_banner", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", "testsrc2=size=320x180:duration=10:rate=15",
            "-c:v", "libx264", "-preset", "ultrafast", "-b:v", "1M",
            "-g", "15", "-movflags", "+faststart", str(sample_mp4),
        ],
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert gen.returncode == 0, gen.stderr
    payload = sample_mp4.read_bytes()
    fsize = len(payload)
    recorded_ranges = []

    class _KeepAliveRangeHandler(http.server.BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format, *args):
            return

        def do_GET(self):
            rng = self.headers.get("Range") or "bytes=0-"
            recorded_ranges.append(rng)
            s_str, e_str = rng.replace("bytes=", "", 1).split("-", 1)
            start = int(s_str)
            end = int(e_str) if e_str else fsize - 1
            self.send_response(206)
            self.send_header("Content-Type", "video/mp4")
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(end - start + 1))
            self.send_header("Content-Range", f"bytes {start}-{end}/{fsize}")
            self.end_headers()
            pos = start
            try:
                while pos <= end:
                    chunk = payload[pos : min(pos + 65536, end + 1)]
                    self.wfile.write(chunk)
                    pos += len(chunk)
                self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
                return

    server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), _KeepAliveRangeHandler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        url = f"http://127.0.0.1:{port}/video.mp4"
        frame_out = tmp_path / "frame.jpg"
        clip_out = tmp_path / "clip.mp4"

        for label, args, out_path in (
            (
                "extract_frame",
                MediaTranscoder._build_stream_extract_frame_cmd(url, 8.0, str(frame_out)),
                frame_out,
            ),
            (
                "clip_bundle",
                MediaTranscoder._build_stream_clip_bundle_cmd(
                    url, 8.0, 1.0, str(clip_out), SOFTWARE_H264_ENCODER
                ),
                clip_out,
            ),
        ):
            recorded_ranges.clear()
            proc = subprocess.run(
                [ffmpeg_bin, "-hide_banner", "-loglevel", "debug", *args],
                capture_output=True,
                text=True,
                timeout=30,
            )
            assert proc.returncode == 0, f"{label} failed: {proc.stderr[-1000:]}"
            assert out_path.exists() and out_path.stat().st_size > 0, f"{label} produced empty output"
            assert "Soft-seeking to offset" not in proc.stderr, f"{label} triggered HTTP soft-seek drain"
            assert len(recorded_ranges) >= 2, f"{label} expected >= 2 range requests, got {recorded_ranges}"
            start_offsets = [int(r.replace("bytes=", "", 1).split("-", 1)[0]) for r in recorded_ranges]
            assert any(off > 0 for off in start_offsets), f"{label} never issued non-zero Range seek: {recorded_ranges}"
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2.0)







