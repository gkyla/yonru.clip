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
    pixel_aspect = (box["w"] * 1920.0) / (box["h"] * 1080.0)
    assert 1.0 - 1e-3 <= pixel_aspect <= (16.0 / 9.0) + 1e-3
    assert abs((box["x"] + box["w"] / 2.0) - 0.11) <= 0.01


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


def test_non_16x9_source_keeps_pixel_aspect_within_flexible_bounds():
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
    pixel_aspect = (box["w"] * 1440.0) / (box["h"] * 1080.0)
    assert 1.0 - 1e-3 <= pixel_aspect <= (16.0 / 9.0) + 1e-3
    assert abs((box["x"] + box["w"] / 2.0) - 0.095) <= 0.01


def _default_top_pane_visible_band(box: dict[str, float], src_w: float, src_h: float):
    top_aspect = 1080.0 / round(1920.0 * 0.35)
    box_aspect = (box["w"] * src_w) / (box["h"] * src_h)
    if box_aspect >= top_aspect:
        return box["y"], box["y"] + box["h"]
    vis_h = ((box["w"] * src_w) / top_aspect) / src_h
    trim = (box["h"] - vis_h) / 2.0
    return box["y"] + trim, box["y"] + box["h"] - trim


def test_small_very_corner_facecam_stays_centered_and_head_safe():
    from core.facecam_detector import (
        FaceBoundingBox,
        FacecamDetector,
        FakeFaceBoxDetector,
        FakeFrameSampler,
    )

    detections = [
        [FaceBoundingBox(x=0.035, y=0.04, w=0.035, h=0.065, confidence=0.9)]
        for _ in range(12)
    ]
    detector = FacecamDetector(
        frame_sampler=FakeFrameSampler(_frames(12)),
        face_detector=FakeFaceBoxDetector(detections),
    )

    box = detector.detect_facecam("small_corner.mp4")
    assert box is not None
    assert validate_facecam_box(box) == box
    assert box["w"] <= 0.12
    assert abs((box["x"] + box["w"] / 2.0) - 0.0525) <= 0.01
    pixel_aspect = (box["w"] * 1920.0) / (box["h"] * 1080.0)
    assert 1.0 - 1e-3 <= pixel_aspect <= (16.0 / 9.0) + 1e-3

    vis_top, vis_bottom = _default_top_pane_visible_band(box, 1920.0, 1080.0)
    assert vis_top <= 0.04 + 1e-3
    assert vis_bottom >= 0.105 - 1e-3


def test_near_top_edge_small_corner_face_does_not_clip_forehead_in_default_pane():
    from core.facecam_detector import (
        FaceBoundingBox,
        FacecamDetector,
        FakeFaceBoxDetector,
        FakeFrameSampler,
    )

    detections = [
        [FaceBoundingBox(x=0.02, y=0.015, w=0.04, h=0.06, confidence=0.9)]
        for _ in range(12)
    ]
    detector = FacecamDetector(
        frame_sampler=FakeFrameSampler(_frames(12)),
        face_detector=FakeFaceBoxDetector(detections),
    )

    box = detector.detect_facecam("top_edge_cam.mp4")
    assert box is not None
    assert validate_facecam_box(box) == box
    vis_top, vis_bottom = _default_top_pane_visible_band(box, 1920.0, 1080.0)
    assert vis_top <= 0.015 + 1e-3
    assert vis_bottom >= 0.075 - 1e-3


def test_tall_near_edge_face_preserves_forehead_headroom_in_default_pane():
    from core.facecam_detector import (
        FaceBoundingBox,
        FacecamDetector,
        FakeFaceBoxDetector,
        FakeFrameSampler,
    )

    detections = [
        [FaceBoundingBox(x=0.03, y=0.08, w=0.06, h=0.16, confidence=0.9)]
        for _ in range(12)
    ]
    detector = FacecamDetector(
        frame_sampler=FakeFrameSampler(_frames(12)),
        face_detector=FakeFaceBoxDetector(detections),
    )

    box = detector.detect_facecam("tall_near_edge_cam.mp4")
    assert box is not None
    assert validate_facecam_box(box) == box
    assert box["y"] <= 0.08 + 1e-3
    assert box["y"] + box["h"] >= 0.24 - 1e-3
    vis_top, _vis_bottom = _default_top_pane_visible_band(box, 1920.0, 1080.0)
    assert vis_top <= 0.08 + 1e-3


def test_ultrawide_21x9_source_keeps_pixel_aspect_and_symmetry():
    from core.facecam_detector import (
        FaceBoundingBox,
        FacecamDetector,
        FakeFaceBoxDetector,
        FakeFrameSampler,
    )

    detections = [
        [FaceBoundingBox(x=0.05, y=0.06, w=0.05, h=0.10, confidence=0.9)]
        for _ in range(12)
    ]
    detector = FacecamDetector(
        frame_sampler=FakeFrameSampler(_frames(12, width=2560, height=1080)),
        face_detector=FakeFaceBoxDetector(detections),
    )

    box = detector.detect_facecam("ultrawide_21x9.mp4")
    assert box is not None
    assert validate_facecam_box(box) == box
    pixel_aspect = (box["w"] * 2560.0) / (box["h"] * 1080.0)
    assert 1.0 - 1e-3 <= pixel_aspect <= (16.0 / 9.0) + 1e-3
    assert abs((box["x"] + box["w"] / 2.0) - 0.075) <= 0.01


def test_mediapipe_detector_defaults_to_960_max_width():
    from core.facecam_detector import MediaPipeFaceBoxDetector

    detector = MediaPipeFaceBoxDetector()
    assert detector.max_width == 960


def test_stage1_accepts_lowered_small_face_floor_above_hud_icon_size():
    from core.facecam_detector import (
        FaceBoundingBox,
        FacecamDetector,
        FakeFaceBoxDetector,
        FakeFrameSampler,
    )

    detections = [
        [FaceBoundingBox(x=0.03, y=0.04, w=0.02, h=0.035, confidence=0.88)]
        for _ in range(12)
    ]
    detector = FacecamDetector(
        frame_sampler=FakeFrameSampler(_frames(12)),
        face_detector=FakeFaceBoxDetector(detections),
    )

    box = detector.detect_facecam("tiny_streamer_cam.mp4")
    assert box is not None
    assert validate_facecam_box(box) == box
    assert box["w"] >= 0.08
    assert box["h"] >= 0.08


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


class _FakeSliceableImage:
    """Minimal 2D sliceable image stub that records crop origin without numpy/cv2."""

    def __init__(self, height: int, width: int, x0: int = 0, y0: int = 0):
        self.shape = (height, width, 3)
        self.x0 = x0
        self.y0 = y0

    def __getitem__(self, key):
        y_slice, x_slice = key
        y_start, y_stop, _ = y_slice.indices(self.shape[0])
        x_start, x_stop, _ = x_slice.indices(self.shape[1])
        return _FakeSliceableImage(
            height=max(0, y_stop - y_start),
            width=max(0, x_stop - x_start),
            x0=self.x0 + x_start,
            y0=self.y0 + y_start,
        )


def _sliceable_frames(count: int, width: int = 1920, height: int = 1080):
    from core.facecam_detector import SampledFrame

    return [
        SampledFrame(
            timestamp=float(i),
            width=width,
            height=height,
            image=_FakeSliceableImage(height, width),
        )
        for i in range(count)
    ]


from core.facecam_detector import FaceBoxDetectorSeam


class _StageAwareFaceBoxDetector(FaceBoxDetectorSeam):
    """Returns Stage 1 detections on full frames and Stage 2 detections on quadrant crops."""

    def __init__(self, stage1_fn=None, stage2_fn=None):
        self.stage1_fn = stage1_fn
        self.stage2_fn = stage2_fn
        self.stage1_calls = 0
        self.stage2_calls = 0

    def detect_faces(self, frame):
        img = frame.image
        if img is not None and img.shape[1] == 1920 and img.shape[0] == 1080:
            self.stage1_calls += 1
            return self.stage1_fn(self.stage1_calls - 1, frame) if self.stage1_fn else []
        self.stage2_calls += 1
        return self.stage2_fn(self.stage2_calls - 1, frame) if self.stage2_fn else []

    def close(self) -> None:
        return None


def test_stage2_quadrant_zoom_fallback_remaps_top_right_small_face():
    from core.facecam_detector import FaceBoundingBox, FacecamDetector, FakeFrameSampler

    # Full-frame Stage 1 misses; Stage 2 detects face in top-right quadrant crop (x0=1152, y0=0, w=768, h=486).
    # In full-frame coords, face is at x=0.90, y=0.05, w=0.03, h=0.055.
    def stage2_detect(_idx, frame):
        img = frame.image
        if img.x0 >= 1000 and img.y0 == 0:
            rx, ry, rw, rh = img.x0 / 1920.0, img.y0 / 1080.0, img.shape[1] / 1920.0, img.shape[0] / 1080.0
            return [
                FaceBoundingBox(
                    x=(0.90 - rx) / rw,
                    y=(0.05 - ry) / rh,
                    w=0.03 / rw,
                    h=0.055 / rh,
                    confidence=0.78,
                )
            ]
        return []

    face_detector = _StageAwareFaceBoxDetector(stage2_fn=stage2_detect)
    detector = FacecamDetector(
        frame_sampler=FakeFrameSampler(_sliceable_frames(10)),
        face_detector=face_detector,
    )

    box = detector.detect_facecam("tiny_tr_cam.mp4")
    assert box is not None
    assert validate_facecam_box(box) == box
    assert face_detector.stage1_calls == 10
    assert face_detector.stage2_calls == 40
    # Remapped face center is 0.915, 0.0775 -> top-right centered box
    assert abs((box["x"] + box["w"] / 2.0) - 0.915) <= 0.01
    assert box["x"] >= 0.80
    assert box["y"] <= 0.08
    assert box["x"] + box["w"] >= 0.93


def test_stage2_skips_when_stage1_succeeds():
    from core.facecam_detector import FaceBoundingBox, FacecamDetector, FakeFrameSampler

    face_detector = _StageAwareFaceBoxDetector(
        stage1_fn=lambda _i, _f: [FaceBoundingBox(x=0.06, y=0.05, w=0.06, h=0.10, confidence=0.9)]
    )
    detector = FacecamDetector(
        frame_sampler=FakeFrameSampler(_sliceable_frames(10)),
        face_detector=face_detector,
    )

    assert detector.detect_facecam("normal_cam.mp4") is not None
    assert face_detector.stage1_calls == 10
    assert face_detector.stage2_calls == 0


def test_stage2_rejects_low_confidence_low_persistence_and_tiny_hud_portrait():
    from core.facecam_detector import FaceBoundingBox, FacecamDetector, FakeFrameSampler

    def make_stage2(confidence: float, max_hit_frames: int, full_w: float, full_h: float):
        seen_tl = {"count": 0}

        def stage2_detect(_idx, frame):
            img = frame.image
            if img.x0 == 0 and img.y0 == 0:
                seen_tl["count"] += 1
                if seen_tl["count"] > max_hit_frames:
                    return []
                rx, ry, rw, rh = img.x0 / 1920.0, img.y0 / 1080.0, img.shape[1] / 1920.0, img.shape[0] / 1080.0
                return [
                    FaceBoundingBox(
                        x=(0.05 - rx) / rw,
                        y=(0.05 - ry) / rh,
                        w=full_w / rw,
                        h=full_h / rh,
                        confidence=confidence,
                    )
                ]
            return []

        return stage2_detect

    cases = [
        # Low confidence (0.48 < 0.55)
        make_stage2(confidence=0.48, max_hit_frames=12, full_w=0.03, full_h=0.055),
        # Low persistence (5/12 < 60%)
        make_stage2(confidence=0.80, max_hit_frames=5, full_w=0.03, full_h=0.055),
        # Tiny HUD icon (full_w=0.015 < 0.018, full_h=0.025 < 0.03)
        make_stage2(confidence=0.90, max_hit_frames=12, full_w=0.015, full_h=0.025),
    ]
    for fn in cases:
        detector = FacecamDetector(
            frame_sampler=FakeFrameSampler(_sliceable_frames(12)),
            face_detector=_StageAwareFaceBoxDetector(stage2_fn=fn),
        )
        assert detector.detect_facecam("hud_portrait.mp4") is None
