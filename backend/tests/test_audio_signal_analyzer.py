import os
import sys
from unittest.mock import patch

import numpy as np
import pytest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from core.audio_signal_analyzer import (
    AudioSignalAnalyzer,
    FakeAudioSignalAnalyzer,
    SyntheticWaveformReader,
)
from core.discovery_signals import (
    build_fused_gaming_timeline,
    compute_signal_badges,
    extract_heatmap_hotspots,
    normalize_audio_peaks,
    normalize_chapters,
    normalize_heatmap,
    normalize_signal_badges,
)


def _tone(duration_s: float, amp: float, *, sr: int = 8000, freq: float = 440.0) -> np.ndarray:
    t = np.arange(int(round(duration_s * sr)), dtype=np.float32) / float(sr)
    return (amp * np.sin(2.0 * np.pi * freq * t)).astype(np.float32)


def test_audio_signal_analyzer_returns_empty_for_silence_and_steady_tone():
    sr = 8000
    analyzer = AudioSignalAnalyzer(sample_rate=sr)

    silence = np.zeros(sr * 20, dtype=np.float32)
    assert analyzer.analyze_samples(silence, sr) == []

    steady = _tone(20.0, 0.15, sr=sr)
    assert analyzer.analyze_samples(steady, sr) == []


def test_audio_signal_analyzer_detects_energy_burst_with_low_silence_to_spike():
    sr = 8000
    samples = np.concatenate([
        _tone(12.0, 0.08, sr=sr),
        _tone(3.0, 0.70, sr=sr),
        _tone(12.0, 0.08, sr=sr),
    ])
    analyzer = AudioSignalAnalyzer(sample_rate=sr)
    peaks = analyzer.analyze_samples(samples, sr)

    assert len(peaks) >= 1
    hit = max(peaks, key=lambda p: p["score"])
    assert 11.5 <= hit["time"] <= 15.5
    assert hit["energy"] >= 0.7
    assert hit["silence_to_spike"] < 0.4


def test_audio_signal_analyzer_detects_sharp_onset_transient():
    sr = 8000
    samples = np.concatenate([
        _tone(10.0, 0.06, sr=sr),
        _tone(0.5, 0.85, sr=sr, freq=880.0),
        _tone(10.0, 0.06, sr=sr),
    ])
    analyzer = AudioSignalAnalyzer(sample_rate=sr)
    peaks = analyzer.analyze_samples(samples, sr)

    assert len(peaks) >= 1
    hit = min(peaks, key=lambda p: abs(p["time"] - 10.25))
    assert 9.75 <= hit["time"] <= 11.0
    assert hit["onset"] >= 0.5


def test_audio_signal_analyzer_detects_silence_to_spike_on_quiet_track_and_dip():
    sr = 8000
    # Case 1: mostly silent track exploding into loud shout
    quiet_track = np.concatenate([
        np.zeros(sr * 10, dtype=np.float32),
        _tone(1.5, 0.75, sr=sr),
        np.zeros(sr * 10, dtype=np.float32),
    ])
    analyzer = AudioSignalAnalyzer(sample_rate=sr)
    quiet_peaks = analyzer.analyze_samples(quiet_track, sr)
    assert len(quiet_peaks) >= 1
    quiet_hit = max(quiet_peaks, key=lambda p: p["silence_to_spike"])
    assert 9.75 <= quiet_hit["time"] <= 12.0
    assert quiet_hit["silence_to_spike"] >= 0.6
    assert quiet_hit["kind"] == "silence_to_spike"

    # Case 2: normal background with a tense quiet dip right before an eruption
    dipped_track = np.concatenate([
        _tone(12.0, 0.10, sr=sr),
        np.zeros(sr * 4, dtype=np.float32),
        _tone(1.5, 0.80, sr=sr),
        _tone(12.0, 0.10, sr=sr),
    ])
    dip_peaks = analyzer.analyze_samples(dipped_track, sr)
    assert len(dip_peaks) >= 1
    dip_hit = max(dip_peaks, key=lambda p: p["silence_to_spike"])
    assert 15.75 <= dip_hit["time"] <= 18.0
    assert dip_hit["silence_to_spike"] >= 0.6
    assert dip_hit["kind"] == "silence_to_spike"


def test_audio_signal_analyzer_streams_chunks_without_ffmpeg_and_fake_records_calls():
    sr = 8000
    samples = np.concatenate([
        _tone(6.0, 0.05, sr=sr),
        _tone(1.5, 0.80, sr=sr),
        _tone(8.0, 0.05, sr=sr),
        np.zeros(sr * 5, dtype=np.float32),
        _tone(1.0, 0.75, sr=sr),
        _tone(6.0, 0.05, sr=sr),
    ])

    with patch("subprocess.Popen", side_effect=AssertionError("FFmpeg must not be spawned")):
        single_chunk = AudioSignalAnalyzer(
            waveform_reader=SyntheticWaveformReader(samples, chunk_seconds=60.0),
            sample_rate=sr,
        ).analyze_file("virtual://single.m4a", duration=len(samples) / sr)

        split_chunk = AudioSignalAnalyzer(
            waveform_reader=SyntheticWaveformReader(samples, chunk_seconds=2.3),
            sample_rate=sr,
        ).analyze_file("virtual://split.m4a", duration=len(samples) / sr)

    assert split_chunk == single_chunk
    assert len(split_chunk) == 2

    fake = FakeAudioSignalAnalyzer(peaks=[{"time": 10.0, "score": 0.9, "kind": "sudden_spike"}])
    res = fake.analyze_file("fake.m4a", duration=60.0)
    assert fake.calls == [("fake.m4a", 60.0)]
    assert res == [{"time": 10.0, "score": 0.9, "kind": "sudden_spike"}]


def test_discovery_signals_normalization_fusion_and_badges():
    heatmap = normalize_heatmap([
        {"start_time": 0.0, "end_time": 10.0, "value": 0.2},
        {"start_time": 10.0, "end_time": 20.0, "value": 0.25},
        {"start_time": 20.0, "end_time": 30.0, "value": 0.3},
        {"start_time": 30.0, "end_time": 40.0, "value": 0.95},
        {"start_time": 40.0, "end_time": 50.0, "value": 0.85},
        {"start_time": 50.0, "end_time": 60.0, "value": 0.2},
    ])
    chapters = normalize_chapters([
        {"start_time": 30.0, "title": "Final Round"},
        {"start_time": 0.0, "title": "Warmup"},
    ])
    peaks = normalize_audio_peaks([
        {"time": 35.0, "start": 34.0, "end": 37.0, "score": 0.92, "energy": 0.9, "onset": 0.8, "silence_to_spike": 0.7, "kind": "silence_to_spike"}
    ])

    assert chapters[0]["end_time"] == 30.0
    hotspots = extract_heatmap_hotspots(heatmap)
    assert len(hotspots) == 1
    assert hotspots[0]["start"] == 30.0
    assert hotspots[0]["end"] == 50.0

    signals = {
        "content_mode": "gaming",
        "heatmap": heatmap,
        "chapters": chapters,
        "audio_peaks": peaks,
        "audio_analyzed": True,
    }
    # Captionless timeline fuses audio peak, Most Replayed hotspot, and chapter markers
    captionless = build_fused_gaming_timeline(
        [],
        signals,
        video_duration=120.0,
        min_duration=15,
        max_duration=60,
    )
    assert captionless.has_transcript is False
    assert len(captionless.entries) == 1
    assert "CHAPTER [0.00s-30.00s]: Warmup" in captionless.timeline_text
    assert "CHAPTER [30.00s-120.00s]: Final Round" in captionless.timeline_text
    assert "AUDIO_PEAK 0.92" in captionless.timeline_text
    assert "MOST_REPLAYED 0.95" in captionless.timeline_text
    assert "(no captions)" in captionless.timeline_text
    assert "none (captionless video)" in captionless.signal_summary

    # Captioned timeline tags speech segments and avoids duplicating covered signals
    captioned = build_fused_gaming_timeline(
        [{"start": 31.0, "duration": 9.0, "text": "Oh my god what a clutch!"}],
        signals,
        video_duration=120.0,
        min_duration=15,
        max_duration=60,
    )
    assert captioned.has_transcript is True
    assert len(captioned.entries) == 1
    assert "[SPEECH | AUDIO_PEAK 0.92" in captioned.timeline_text
    assert "Oh my god what a clutch!" in captioned.timeline_text

    # Chapter-only fallback when no speech, peaks, or hotspots exist
    chapter_only = build_fused_gaming_timeline(
        [],
        {"content_mode": "gaming", "chapters": [{"start_time": 10.0, "end_time": 50.0, "title": "Boss Phase"}]},
        video_duration=60.0,
        min_duration=15,
        max_duration=60,
    )
    assert len(chapter_only.entries) == 1
    assert "[CHAPTER] Boss Phase (no captions)" in chapter_only.timeline_text

    # Deterministic badges ordering & dedup
    assert compute_signal_badges(30.0, 45.0, signals) == ["audio_peak", "most_replayed", "chapter"]
    assert compute_signal_badges(0.0, 10.0, signals) == ["chapter"]
    assert compute_signal_badges(5.0, 10.0, signals) == []
    assert normalize_signal_badges(["Audio Peak", "audio_peak", "most_replayed", ""]) == [
        "audio_peak",
        "most_replayed",
    ]
