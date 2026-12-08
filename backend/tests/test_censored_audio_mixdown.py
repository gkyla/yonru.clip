import math
import os
import shutil
import struct
import subprocess
import sys
import wave
import pytest

backend_path = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if backend_path not in sys.path:
    sys.path.insert(0, backend_path)


def test_probe_video_populates_has_audio_flag(tmp_path):
    from core.media_transcoder import FakeMediaAdapter, MediaTranscoder

    adapter = FakeMediaAdapter()
    with_audio = tmp_path / "with_audio.mp4"
    without_audio = tmp_path / "silent.mp4"
    with_audio.write_bytes(b"v1")
    without_audio.write_bytes(b"v2")

    adapter.probe_overrides[str(without_audio)] = {
        "streams": [
            {"codec_type": "video", "width": 1920, "height": 1080, "r_frame_rate": "30/1", "duration": "5.0"}
        ],
        "format": {"duration": "5.0"},
    }

    transcoder = MediaTranscoder(adapter=adapter)
    assert transcoder.probe_video(str(with_audio)).has_audio is True
    assert transcoder.probe_video(str(without_audio)).has_audio is False
    # Subsequent call hits cache without extra ffprobe spawns
    before_calls = len(adapter.calls)
    assert transcoder.probe_video(str(without_audio)).has_audio is False
    assert len(adapter.calls) == before_calls


def test_build_censored_audio_mix_plan_merging_jump_cuts_and_balanced_volume():
    from core.media_transcoder import build_censored_audio_mix_plan

    # Segments within 5ms merge cleanly; invalid/non-positive durations dropped; negative clamped
    plan = build_censored_audio_mix_plan(
        video_path="/tmp/source.mp4",
        total_duration_sec=5.0,
        fps=30.0,
        base_volume=0.8,
        censored_segments=[
            {"start": 1.0, "duration": 0.4},
            {"start": 1.404, "duration": 0.3},  # 4ms gap <= 5ms -> merges to [1.0, 1.704]
            {"start": 3.0, "duration": 0.02},  # short 20ms segment -> fade clamped to 10ms
            {"start": 2.0, "duration": 0.0},
        ],
        timeline_video_items=[
            {"id": "v1", "start": 0.0, "duration": 2.0, "mediaStart": 0.0},
            {"id": "v2", "start": 2.5, "duration": 2.5, "mediaStart": 4.0},
        ],
        bleep_path="/tmp/bleep.wav",
        has_source_audio=True,
    )

    assert plan.mode == "premixed"
    assert plan.merged_segments == ((1.0, 0.704), (3.0, 0.02))
    assert len(plan.bleep_windows) == 2
    assert "asetnsamples=n=48" in plan.filter_script
    assert "normalize=0" in plan.filter_script
    assert "dropout_transition=0" in plan.filter_script
    assert "aloop=loop=-1:size=2147483647" in plan.filter_script
    assert "adelay=120000S|120000S" in plan.filter_script
    assert "atrim=start=4.000000:duration=2.500000" in plan.filter_script


def test_render_censored_audio_track_silent_retry_fallback_and_cleanup(tmp_path):
    import base64
    from core.media_transcoder import FakeMediaAdapter, MediaTranscoder

    video_path = tmp_path / "src.mp4"
    video_path.write_bytes(b"video")
    out_wav = tmp_path / "out.wav"

    # 1. Mute-only censorship on silent video & empty-segments Q1 guard -> 0 ffmpeg calls
    silent_adapter = FakeMediaAdapter()
    silent_adapter.probe_overrides[str(video_path)] = {
        "streams": [{"codec_type": "video", "width": 1280, "height": 720, "r_frame_rate": "30/1"}],
        "format": {"duration": "2.0"},
    }
    transcoder = MediaTranscoder(adapter=silent_adapter)
    res_empty = transcoder.render_censored_audio_track(
        str(video_path),
        str(out_wav),
        total_duration_sec=2.0,
        fps=30.0,
        base_volume=0.6,
        censored_segments=[],
    )
    assert res_empty.mode == "fallback"
    assert [c for c in silent_adapter.calls if c[0] == "run_ffmpeg"] == []

    res_silent = transcoder.render_censored_audio_track(
        str(video_path),
        str(out_wav),
        total_duration_sec=2.0,
        fps=30.0,
        base_volume=0.6,
        censored_segments=[{"start": 0.5, "duration": 0.5}],
        bleep_path=None,
    )
    assert res_silent.mode == "silent"
    assert [c for c in silent_adapter.calls if c[0] == "run_ffmpeg"] == []

    # 2. Missing audio stream runtime error retries once as bleep-only over anullsrc when bleep provided
    retry_attempts = 0
    captured_cmds: list[list[str]] = []
    captured_scripts: list[str] = []

    def retry_side_effect(args):
        nonlocal retry_attempts
        retry_attempts += 1
        captured_cmds.append(list(args))
        if "-filter_complex_script" in args:
            script_path = args[args.index("-filter_complex_script") + 1]
            with open(script_path, "r", encoding="utf-8") as sf:
                captured_scripts.append(sf.read())
        if retry_attempts == 1:
            raise RuntimeError("FFmpeg Error: Stream specifier ':a' in filtergraph matches no streams")

    retry_adapter = FakeMediaAdapter(ffmpeg_side_effect=retry_side_effect)
    retry_transcoder = MediaTranscoder(adapter=retry_adapter)
    data_uri = "data:audio/wav;base64," + base64.b64encode(b"RIFF_BLEEP").decode("ascii")

    res_retry = retry_transcoder.render_censored_audio_track(
        str(video_path),
        str(out_wav),
        total_duration_sec=2.0,
        fps=30.0,
        base_volume=0.6,
        censored_segments=[{"start": 0.5, "duration": 0.5}],
        bleep_data_uri=data_uri,
        has_source_audio=True,
    )
    assert res_retry.mode == "premixed"
    assert res_retry.output_path == str(out_wav)
    assert retry_attempts == 2
    assert len(captured_scripts) == 2
    assert str(video_path) in captured_cmds[0]
    assert str(video_path) not in captured_cmds[1]
    assert "anullsrc" in captured_scripts[1]
    # Temp script & decoded bleep files cleaned up after call
    assert len(retry_adapter.captured_filter_scripts) >= 1

    # 3. Non-recoverable FFmpeg error returns graceful fallback and cleans partial output
    def boom_side_effect(_args):
        raise RuntimeError("FFmpeg Error: disk full")

    boom_adapter = FakeMediaAdapter(ffmpeg_side_effect=boom_side_effect)
    boom_transcoder = MediaTranscoder(adapter=boom_adapter)
    res_fallback = boom_transcoder.render_censored_audio_track(
        str(video_path),
        str(out_wav),
        total_duration_sec=2.0,
        fps=30.0,
        base_volume=0.6,
        censored_segments=[{"start": 0.5, "duration": 0.5}],
    )
    assert res_fallback.mode == "fallback"


def _wav_interval_rms(wav_path: str, start_sec: float, end_sec: float) -> tuple[float, int, int]:
    with wave.open(wav_path, "rb") as wf:
        rate = wf.getframerate()
        channels = wf.getnchannels()
        total_frames = wf.getnframes()
        raw = wf.readframes(total_frames)
    samples = struct.unpack(f"<{len(raw) // 2}h", raw)
    s_idx = max(0, int(round(start_sec * rate))) * channels
    e_idx = min(total_frames, int(round(end_sec * rate))) * channels
    segment = samples[s_idx:e_idx]
    if not segment:
        return 0.0, total_frames, rate
    sq_sum = sum((v / 32768.0) ** 2 for v in segment)
    return math.sqrt(sq_sum / len(segment)), total_frames, rate


@pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg binary required for RMS parity test")
def test_real_ffmpeg_censored_audio_rms_and_jump_cut_timing_parity(tmp_path):
    from core.media_transcoder import MediaTranscoder

    source_mp4 = tmp_path / "tone_440.mp4"
    bleep_wav = tmp_path / "bleep_1200.wav"

    # Generate 4s stereo 440Hz MP4 (~0.8 peak) & 0.25s stereo 1200Hz WAV (~0.6 peak)
    subprocess.run(
        [
            "ffmpeg", "-y", "-nostdin",
            "-f", "lavfi", "-i", "color=c=black:s=64x64:d=4:r=30",
            "-f", "lavfi", "-i", "aevalsrc=0.8*sin(2*PI*440*t)|0.8*sin(2*PI*440*t):s=48000:d=4",
            "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-b:a", "192k",
            str(source_mp4),
        ],
        check=True,
        capture_output=True,
    )
    subprocess.run(
        [
            "ffmpeg", "-y", "-nostdin",
            "-f", "lavfi", "-i", "aevalsrc=0.6*sin(2*PI*1200*t)|0.6*sin(2*PI*1200*t):s=48000:d=0.25",
            "-c:a", "pcm_s16le", "-ar", "48000", "-ac", "2",
            str(bleep_wav),
        ],
        check=True,
        capture_output=True,
    )

    # Independent source RMS ground truth: 0.6/sqrt(2) ~= 0.424
    source_bleep_rms, _, _ = _wav_interval_rms(str(bleep_wav), 0.02, 0.23)

    transcoder = MediaTranscoder()

    # Case A: Mute-only censorship on full video -> check uncensored RMS, 15ms fade, mute interior
    mute_out = tmp_path / "premix_mute.wav"
    res_mute = transcoder.render_censored_audio_track(
        str(source_mp4),
        str(mute_out),
        total_duration_sec=3.0,
        fps=30.0,
        base_volume=0.5,
        censored_segments=[{"start": 1.0, "duration": 0.6}],
        bleep_path=None,
    )
    assert res_mute.mode == "premixed"
    rms_uncensored, nframes, rate = _wav_interval_rms(str(mute_out), 0.2, 0.8)
    rms_fade_in, _, _ = _wav_interval_rms(str(mute_out), 1.002, 1.013)
    rms_muted_mid, _, _ = _wav_interval_rms(str(mute_out), 1.05, 1.55)
    rms_recovered, _, _ = _wav_interval_rms(str(mute_out), 1.8, 2.5)
    # Expected 0.8 * 0.5 / sqrt(2) ~= 0.283
    assert rate == 48000
    assert abs(nframes - 3 * 48000) <= 2048
    assert 0.24 < rms_uncensored < 0.32
    assert 0.04 < rms_fade_in < rms_uncensored * 0.85
    assert rms_muted_mid < 0.002
    assert abs(rms_recovered - rms_uncensored) < 0.02

    # Case B: Looped bleep (> 0.25s source bleep) + jump-cut gap (segment 2 shifted +0.5s)
    bleep_out = tmp_path / "premix_jump_bleep.wav"
    res_bleep = transcoder.render_censored_audio_track(
        str(source_mp4),
        str(bleep_out),
        total_duration_sec=3.0,
        fps=30.0,
        base_volume=0.5,
        censored_segments=[{"start": 1.7, "duration": 0.9}],
        timeline_video_items=[
            {"id": "s1", "start": 0.0, "duration": 1.0, "mediaStart": 0.0},
            {"id": "s2", "start": 1.5, "duration": 1.5, "mediaStart": 2.0},
        ],
        bleep_path=str(bleep_wav),
    )
    assert res_bleep.mode == "premixed"
    rms_gap, _, _ = _wav_interval_rms(str(bleep_out), 1.05, 1.45)
    rms_seg2_clean, _, _ = _wav_interval_rms(str(bleep_out), 1.55, 1.65)
    rms_bleep_head, _, _ = _wav_interval_rms(str(bleep_out), 1.75, 1.95)
    rms_bleep_looped_tail, _, _ = _wav_interval_rms(str(bleep_out), 2.30, 2.55)
    rms_seg2_after, _, _ = _wav_interval_rms(str(bleep_out), 2.70, 2.95)

    # Gap is silent; proportional bleep scaling matches the active segment volume (0.5)
    assert rms_gap < 0.002
    assert 0.24 < rms_seg2_clean < 0.32
    assert abs(rms_bleep_head - (source_bleep_rms * 0.5)) < 0.02
    assert abs(rms_bleep_looped_tail - (source_bleep_rms * 0.5)) < 0.02
    assert 0.24 < rms_seg2_after < 0.32


def test_coalesce_video_segments_splits_on_volume_difference_and_silences_muted():
    from core.media_transcoder import build_censored_audio_mix_plan, coalesce_video_segments

    has_raw, differing = coalesce_video_segments(
        [
            {"id": "v1", "start": 0.0, "duration": 1.5, "mediaStart": 0.0, "volume": 0.8},
            {"id": "v2", "start": 1.5, "duration": 1.5, "mediaStart": 1.5, "volume": 0.25},
        ],
        fps=30.0,
    )
    assert has_raw is True
    assert len(differing) == 2
    assert differing[0] == pytest.approx((0.0, 1.5, 0.0, 0.8))
    assert differing[1] == pytest.approx((1.5, 1.5, 1.5, 0.25))

    _, matching = coalesce_video_segments(
        [
            {"id": "v1", "start": 0.0, "duration": 1.5, "mediaStart": 0.0, "volume": 0.8},
            {"id": "v2", "start": 1.5, "duration": 1.5, "mediaStart": 1.5, "volume": 0.8},
        ],
        fps=30.0,
    )
    assert len(matching) == 1
    assert matching[0] == pytest.approx((0.0, 3.0, 0.0, 0.8))

    muted_plan = build_censored_audio_mix_plan(
        video_path="/tmp/source.mp4",
        total_duration_sec=3.0,
        fps=30.0,
        base_volume=1.0,
        censored_segments=[{"start": 0.5, "duration": 0.5}],
        timeline_video_items=[{"id": "v1", "start": 0.0, "duration": 3.0, "mediaStart": 0.0, "volume": 0.9}],
        bleep_path="/tmp/bleep.wav",
        has_source_audio=True,
        video_track_muted=True,
    )
    assert muted_plan.mode == "silent"

    zero_seg_plan = build_censored_audio_mix_plan(
        video_path="/tmp/source.mp4",
        total_duration_sec=2.0,
        fps=30.0,
        base_volume=1.0,
        censored_segments=[{"start": 0.5, "duration": 0.5}],
        timeline_video_items=[{"id": "v1", "start": 0.0, "duration": 2.0, "mediaStart": 0.0, "volume": 0.0}],
        bleep_path="/tmp/bleep.wav",
        has_source_audio=True,
    )
    assert zero_seg_plan.mode == "silent"


@pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg binary required for RMS parity test")
def test_real_ffmpeg_per_segment_volume_and_proportional_bleep_scaling(tmp_path):
    from core.media_transcoder import MediaTranscoder

    source_mp4 = tmp_path / "tone_seg.mp4"
    bleep_wav = tmp_path / "bleep_seg.wav"

    subprocess.run(
        [
            "ffmpeg", "-y", "-nostdin",
            "-f", "lavfi", "-i", "color=c=black:s=64x64:d=4:r=30",
            "-f", "lavfi", "-i", "aevalsrc=0.8*sin(2*PI*440*t)|0.8*sin(2*PI*440*t):s=48000:d=4",
            "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-b:a", "192k",
            str(source_mp4),
        ],
        check=True,
        capture_output=True,
    )
    subprocess.run(
        [
            "ffmpeg", "-y", "-nostdin",
            "-f", "lavfi", "-i", "aevalsrc=0.6*sin(2*PI*1200*t)|0.6*sin(2*PI*1200*t):s=48000:d=0.25",
            "-c:a", "pcm_s16le", "-ar", "48000", "-ac", "2",
            str(bleep_wav),
        ],
        check=True,
        capture_output=True,
    )

    source_speech_rms = 0.8 / math.sqrt(2.0)
    source_bleep_rms, _, _ = _wav_interval_rms(str(bleep_wav), 0.02, 0.23)

    out_wav = tmp_path / "per_segment_mix.wav"
    transcoder = MediaTranscoder()
    res = transcoder.render_censored_audio_track(
        str(source_mp4),
        str(out_wav),
        total_duration_sec=4.0,
        fps=30.0,
        base_volume=1.0,
        censored_segments=[
            {"start": 0.4, "duration": 0.3},   # inside seg 1 (0.8)
            {"start": 1.3, "duration": 0.4},   # spans 0.8 -> 0.25 boundary at 1.5s
            {"start": 3.6, "duration": 0.3},   # inside seg 3 (0.0 -> silent)
        ],
        timeline_video_items=[
            {"id": "s1", "start": 0.0, "duration": 1.5, "mediaStart": 0.0, "volume": 0.8},
            {"id": "s2", "start": 1.5, "duration": 2.0, "mediaStart": 1.5, "volume": 0.25},
            {"id": "s3", "start": 3.5, "duration": 0.5, "mediaStart": 3.5, "volume": 0.0},
        ],
        bleep_path=str(bleep_wav),
    )
    assert res.mode == "premixed"

    rms_seg1_speech, _, _ = _wav_interval_rms(str(out_wav), 0.05, 0.35)
    rms_seg1_bleep, _, _ = _wav_interval_rms(str(out_wav), 0.45, 0.65)
    rms_span_left, _, _ = _wav_interval_rms(str(out_wav), 1.34, 1.46)
    rms_span_right, _, _ = _wav_interval_rms(str(out_wav), 1.54, 1.66)
    rms_seg2_speech, _, _ = _wav_interval_rms(str(out_wav), 2.0, 3.0)
    rms_seg3_bleep, _, _ = _wav_interval_rms(str(out_wav), 3.65, 3.85)

    assert abs(rms_seg1_speech - (source_speech_rms * 0.8)) < 0.04
    assert abs(rms_seg1_bleep - (source_bleep_rms * 0.8)) < 0.03
    assert abs(rms_span_left - (source_bleep_rms * 0.8)) < 0.03
    assert abs(rms_span_right - (source_bleep_rms * 0.25)) < 0.025
    assert abs(rms_seg2_speech - (source_speech_rms * 0.25)) < 0.03
    assert rms_seg3_bleep < 0.002
