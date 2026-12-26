import os
import sys
import pytest

backend_path = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if backend_path not in sys.path:
    sys.path.insert(0, backend_path)

from core.facecam_region import validate_facecam_box


def _frames(count: int, width: int = 1920, height: int = 1080):
    from core.facecam_detector import SampledFrame

    return [
        SampledFrame(timestamp=float(i), width=width, height=height, image=None)
        for i in range(count)
    ]


def test_persistent_top_left_boxed_webcam_returns_valid_corner_box():
    from core.facecam_detector import (
        FaceBoundingBox,
        FacecamDetector,
        FakeFaceBoxDetector,
        FakeFrameSampler,
    )

    jitter = [0.0, 0.004, -0.003, 0.002, -0.004, 0.003, 0.0, -0.002, 0.005, -0.001, 0.002, -0.003]
    detections = [
        [FaceBoundingBox(x=0.08 + dx, y=0.07 + dx * 0.5, w=0.06, h=0.10, confidence=0.92)]
        for dx in jitter
    ]
    sampler = FakeFrameSampler(_frames(12))
    detector_seam = FakeFaceBoxDetector(detections)
    detector = FacecamDetector(frame_sampler=sampler, face_detector=detector_seam)

    box = detector.detect_facecam("fake_vod.mp4")
    assert box is not None
    assert validate_facecam_box(box) == box
    # Encloses median face (x=0.08..0.14, y=0.07..0.17) in top-left corner
    assert box["x"] <= 0.08
    assert box["y"] <= 0.07
    assert box["x"] + box["w"] >= 0.14
    assert box["y"] + box["h"] >= 0.17
    assert box["x"] < 0.20
    assert box["y"] < 0.20
    assert box["w"] == pytest.approx(box["h"], abs=0.01)


def test_persistent_bottom_right_green_screen_returns_corner_box():
    from core.facecam_detector import (
        FaceBoundingBox,
        FacecamDetector,
        FakeFaceBoxDetector,
        FakeFrameSampler,
    )

    detections = [
        [FaceBoundingBox(x=0.83, y=0.73 + (i % 3) * 0.004, w=0.07, h=0.12, confidence=0.88)]
        for i in range(12)
    ]
    detector = FacecamDetector(
        frame_sampler=FakeFrameSampler(_frames(12)),
        face_detector=FakeFaceBoxDetector(detections),
    )

    box = detector.detect_facecam("greenscreen_vod.mp4")
    assert box is not None
    assert validate_facecam_box(box) == box
    assert box["x"] + box["w"] >= 0.90
    assert box["y"] + box["h"] >= 0.85
    assert box["x"] >= 0.60
    assert box["y"] >= 0.60


def test_no_cam_gameplay_returns_none():
    from core.facecam_detector import FacecamDetector, FakeFaceBoxDetector, FakeFrameSampler

    detector = FacecamDetector(
        frame_sampler=FakeFrameSampler(_frames(12)),
        face_detector=FakeFaceBoxDetector([[] for _ in range(12)]),
    )
    assert detector.detect_facecam("no_cam.mp4") is None


def test_center_screen_npc_is_rejected():
    from core.facecam_detector import (
        FaceBoundingBox,
        FacecamDetector,
        FakeFaceBoxDetector,
        FakeFrameSampler,
    )

    # Persistent face right in the center (cx=0.50, cy=0.45)
    detections = [
        [FaceBoundingBox(x=0.46, y=0.38, w=0.08, h=0.14, confidence=0.95)]
        for _ in range(12)
    ]
    detector = FacecamDetector(
        frame_sampler=FakeFrameSampler(_frames(12)),
        face_detector=FakeFaceBoxDetector(detections),
    )
    assert detector.detect_facecam("center_npc.mp4") is None


def test_wandering_npc_in_corner_fails_spatial_persistence():
    from core.facecam_detector import (
        FaceBoundingBox,
        FacecamDetector,
        FakeFaceBoxDetector,
        FakeFrameSampler,
    )

    # Moves steadily across top-left quadrant so it does not stay anchored
    detections = [
        [FaceBoundingBox(x=0.02 + i * 0.026, y=0.02 + i * 0.028, w=0.05, h=0.09, confidence=0.9)]
        for i in range(12)
    ]
    detector = FacecamDetector(
        frame_sampler=FakeFrameSampler(_frames(12)),
        face_detector=FakeFaceBoxDetector(detections),
    )
    assert detector.detect_facecam("wandering_npc.mp4") is None


def test_brief_cutscene_face_fails_temporal_persistence():
    from core.facecam_detector import (
        FaceBoundingBox,
        FacecamDetector,
        FakeFaceBoxDetector,
        FakeFrameSampler,
    )

    detections = [[] for _ in range(12)]
    detections[2] = [FaceBoundingBox(x=0.06, y=0.05, w=0.07, h=0.11, confidence=0.95)]
    detections[3] = [FaceBoundingBox(x=0.06, y=0.05, w=0.07, h=0.11, confidence=0.95)]
    detector = FacecamDetector(
        frame_sampler=FakeFrameSampler(_frames(12)),
        face_detector=FakeFaceBoxDetector(detections),
    )
    assert detector.detect_facecam("cutscene.mp4") is None


def test_frame_sampling_is_bounded_by_max_frames():
    from core.facecam_detector import (
        FaceBoundingBox,
        FacecamDetector,
        FakeFaceBoxDetector,
        FakeFrameSampler,
    )

    sampler = FakeFrameSampler(_frames(50))
    face_detector = FakeFaceBoxDetector(
        [[FaceBoundingBox(x=0.05, y=0.05, w=0.06, h=0.10, confidence=0.9)] for _ in range(50)]
    )
    detector = FacecamDetector(
        frame_sampler=sampler,
        face_detector=face_detector,
        max_frames=10,
    )

    box = detector.detect_facecam("long_vod.mp4")
    assert box is not None
    assert sampler.calls == [("long_vod.mp4", 10)]
    assert face_detector.call_count == 10


def test_non_16x9_source_preserves_16x9_pixel_aspect_ratio():
    from core.facecam_detector import (
        FaceBoundingBox,
        FacecamDetector,
        FakeFaceBoxDetector,
        FakeFrameSampler,
    )

    detections = [
        [FaceBoundingBox(x=0.06, y=0.06, w=0.07, h=0.10, confidence=0.9)]
        for _ in range(12)
    ]
    detector = FacecamDetector(
        frame_sampler=FakeFrameSampler(_frames(12, width=1440, height=1080)),
        face_detector=FakeFaceBoxDetector(detections),
    )

    box = detector.detect_facecam("retro_4x3.mp4")
    assert box is not None
    assert validate_facecam_box(box) == box
    # On 4:3 source, 16:9 pixel ratio means normalized h / w == (4/3)/(16/9) == 0.75
    assert box["h"] / box["w"] == pytest.approx(0.75, abs=0.01)


def test_mock_facecam_detector_returns_sequence_and_validates():
    from core.facecam_detector import MockFacecamDetector

    expected = {"x": 0.02, "y": 0.03, "w": 0.25, "h": 0.25}
    mock = MockFacecamDetector(results=[expected, None])
    assert mock.detect_facecam("a.mp4") == expected
    assert mock.detect_facecam("b.mp4") is None
    assert mock.detect_facecam("c.mp4") is None
    assert mock.calls == ["a.mp4", "b.mp4", "c.mp4"]


def test_tiny_hud_icon_and_oversized_cutscene_face_are_rejected():
    from core.facecam_detector import (
        FaceBoundingBox,
        FacecamDetector,
        FakeFaceBoxDetector,
        FakeFrameSampler,
    )

    tiny_detections = [
        [FaceBoundingBox(x=0.04, y=0.04, w=0.015, h=0.025, confidence=0.95)]
        for _ in range(12)
    ]
    huge_detections = [
        [FaceBoundingBox(x=0.01, y=0.01, w=0.35, h=0.50, confidence=0.95)]
        for _ in range(12)
    ]
    for dets in (tiny_detections, huge_detections):
        detector = FacecamDetector(
            frame_sampler=FakeFrameSampler(_frames(12)),
            face_detector=FakeFaceBoxDetector(dets),
        )
        assert detector.detect_facecam("hud_or_closeup.mp4") is None
