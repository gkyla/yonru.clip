import unittest
import numpy as np
import os
import sys

# Path resolution
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from core.frame_source import InMemoryFrameSource
from core.face_detector_seam import MockFaceDetector
from core.scene_detector_seam import MockSceneDetector
from core.face_tracker import (
    FaceTracker,
    FaceTrackingPolicy,
    resolve_face_tracking_policy,
)

class TestFaceTracker(unittest.TestCase):
    def test_backfill_first_face(self):
        source = InMemoryFrameSource(total_frames=10, width=1000, height=1000, fps=10.0)
        
        # Processed frames: 0, 2, 4, 6, 8
        # None at start, then 500.0
        mock_coordinates = [None, 500.0, 500.0, 500.0, 500.0]
        detector = MockFaceDetector(mock_coordinates)
        
        tracker = FaceTracker(frame_source=source, face_detector=detector)
        crop_map = tracker.analyze_video("dummy_path")
        
        # Backfill must establish 0.0s time at the first detected face's position (500)
        self.assertEqual(crop_map[0]["time"], 0.0)
        self.assertEqual(crop_map[0]["x"], 500)

    def test_persistence_camera_freezes(self):
        source = InMemoryFrameSource(total_frames=10, width=1000, height=1000, fps=10.0)
        
        # Coordinate sequence: 500.0, None, None, 500.0, 500.0
        mock_coordinates = [500.0, None, None, 500.0, 500.0]
        detector = MockFaceDetector(mock_coordinates)
        
        tracker = FaceTracker(frame_source=source, face_detector=detector)
        crop_map = tracker.analyze_video("dummy_path")
        
        # The crop map should freeze at 500 because face loss triggers freezing/persistence
        for point in crop_map:
            self.assertEqual(point["x"], 500)

    def test_hard_cut_verification_requires_two_frames(self):
        source = InMemoryFrameSource(total_frames=14, width=1000, height=1000, fps=10.0)
        
        # Processed frames: 0, 2, 4, 6, 8, 10, 12
        # frame 0: 500.0 (First face - Backfill)
        # frame 2: 500.0 (Same)
        # frame 4: 800.0 (Potential Snap - wait 1 confirmation)
        # frame 6: 800.0 (Confirmed Snap! commits -> 800)
        # frame 8: 800.0 (Same)
        # frame 10: 200.0 (Potential Snap)
        # frame 12: 800.0 (Verification failed! Snap aborted; stays at 800)
        mock_coordinates = [500.0, 500.0, 800.0, 800.0, 800.0, 200.0, 800.0]
        detector = MockFaceDetector(mock_coordinates)
        
        tracker = FaceTracker(frame_source=source, face_detector=detector)
        crop_map = tracker.analyze_video("dummy_path")
        
        # The crop map should confirm the snap to 800
        snap_points = [p for p in crop_map if p["x"] == 800]
        self.assertTrue(len(snap_points) > 0)
        
        # Verify that the unconfirmed snap to 200 was successfully aborted
        aborted_points = [p for p in crop_map if p["x"] == 200]
        self.assertEqual(len(aborted_points), 0)

    def test_responsive_smoothing_faster_convergence(self):
        # 10 frames at 10 fps (5 samples: 0, 2, 4, 6, 8)
        # Start at 500, then target moves to 600
        source = InMemoryFrameSource(total_frames=10, width=1000, height=1000, fps=10.0)
        mock_coordinates = [500.0, 600.0, 600.0, 600.0, 600.0]
        detector = MockFaceDetector(mock_coordinates)
        tracker = FaceTracker(frame_source=source, face_detector=detector)
        crop_map = tracker.analyze_video("dummy_path")

        # With 0.3 factor (move_amt - DEADZONE(25)) * 0.3:
        # Step 1: 500
        # Step 2: move_amt = 100 - 25 = 75 * 0.3 = 22.5 -> 522
        # After 4 steps, x should be well above 550 (much faster than 0.1 which would be ~515)
        last_point = crop_map[-1]
        self.assertGreater(last_point["x"], 540)
        self.assertEqual(last_point["mode"], "single")

    def test_dual_speaker_split_and_hysteresis_hold(self):
        # 24 frames at 10 fps -> 12 samples (0.2s each)
        # STABLE_HOLD_SAMPLES for 10fps = max(2, int(1.0 * 5)) = 5 samples
        source = InMemoryFrameSource(total_frames=24, width=1000, height=1000, fps=10.0)
        
        # 5 samples of single face, then 6 samples of dual faces, then 1 sample single face (transient drop)
        mock_coordinates = [
            500.0, 500.0, 500.0, 500.0, 500.0,          # 5 single
            [250.0, 750.0], [250.0, 750.0], [250.0, 750.0], # 3 dual
            [250.0, 750.0], [250.0, 750.0], [250.0, 750.0], # 3 dual (total 6 dual >= 5 hold)
            500.0                                            # 1 transient single
        ]
        detector = MockFaceDetector(mock_coordinates)
        tracker = FaceTracker(frame_source=source, face_detector=detector)
        crop_map = tracker.analyze_video("dummy_path")

        # Verify that split mode was triggered
        split_points = [p for p in crop_map if p.get("mode") == "split"]
        self.assertTrue(len(split_points) > 0)
        
        # Verify top_x and bottom_x are populated
        first_split = split_points[0]
        self.assertEqual(first_split["mode"], "split")
        self.assertEqual(first_split["top_x"], 250)
        self.assertEqual(first_split["bottom_x"], 750)

        # The last sample was a 1-frame transient single drop.
        # Because 1 frame < STABLE_HOLD_SAMPLES (5), hysteresis should keep it in split mode!
        self.assertEqual(crop_map[-1]["mode"], "split")

    def test_fast_revert_to_single_on_scene_cut_without_ghost_panning(self):
        # 20 frames at 10 fps -> 10 samples (0.2s each)
        source = InMemoryFrameSource(total_frames=20, width=1000, height=1000, fps=10.0)
        
        # 6 samples of dual faces [200.0, 800.0] (enters split after 5 samples)
        # followed by camera cut to single face in center 500.0 for 4 samples (0.8s)
        mock_coordinates = [
            [200.0, 800.0], [200.0, 800.0], [200.0, 800.0], 
            [200.0, 800.0], [200.0, 800.0], [200.0, 800.0],
            500.0, 500.0, 500.0, 500.0
        ]
        detector = MockFaceDetector(mock_coordinates)
        tracker = FaceTracker(frame_source=source, face_detector=detector)
        crop_map = tracker.analyze_video("dummy_path")

        # 1. No ghost tracking: while in split mode, top_x must NOT drift towards 500.0
        split_points = [p for p in crop_map if p.get("mode") == "split"]
        self.assertTrue(len(split_points) > 0, "Split mode should have been activated")
        for sp in split_points:
            self.assertLess(sp.get("top_x", 0), 250, f"top_x ghost-tracked towards center during split: {sp}")

        # 2. Fast revert on cut: by 0.4s after cut (time >= 1.6s), mode MUST be single (not hold 1.0s)
        late_points = [p for p in crop_map if p["time"] >= 1.6]
        self.assertTrue(len(late_points) > 0)
        for lp in late_points:
            self.assertEqual(lp.get("mode"), "single", f"Expected single mode after cut at time {lp['time']}, got {lp.get('mode')}")

    def test_speaker_blink_dropout_does_not_collapse_split_mode(self):
        # 16 frames at 10 fps -> 8 samples (0.2s each)
        source = InMemoryFrameSource(total_frames=16, width=1000, height=1000, fps=10.0)
        
        # Enters split mode with dual faces [200.0, 800.0]
        # Then top speaker (200.0) blinks / drops out for 2 samples (t = 0.6, 0.8), only bottom speaker (800.0) visible
        # Then top speaker reappears at t = 1.0
        mock_coordinates = [
            [200.0, 800.0], [200.0, 800.0], [200.0, 800.0],
            800.0, 800.0,  # Top speaker blinks for ~0.4s (2 samples)
            [200.0, 800.0], [200.0, 800.0], [200.0, 800.0]
        ]
        detector = MockFaceDetector(mock_coordinates)
        tracker = FaceTracker(frame_source=source, face_detector=detector)
        crop_map = tracker.analyze_video("dummy_path")

        # The system must remain in split mode throughout the blink, not collapse to single
        for p in crop_map:
            self.assertEqual(p.get("mode"), "split", f"Falsely reverted to single mode during speaker blink at t={p['time']}: {p}")

    def test_fast_cut_bypass_into_split_with_backfill(self):
        # 20 frames at 10 fps -> 10 samples (0.2s each, t = 0.0, 0.2, 0.4, 0.6, 0.8, 1.0, 1.2, 1.4, 1.6, 1.8)
        source = InMemoryFrameSource(total_frames=20, width=1000, height=1000, fps=10.0)
        
        # 5 samples single face 500.0 (t = 0.0 to 0.8)
        # sample 5 (t = 1.0): camera cut to dual separated faces [200.0, 800.0] (separation 600 >= 200)
        # sample 6 (t = 1.2): confirmed cut to dual faces [200.0, 800.0]
        # sample 7-9 (t = 1.4..1.8): continuous dual faces
        mock_coordinates = [
            500.0, 500.0, 500.0, 500.0, 500.0,
            [200.0, 800.0], [200.0, 800.0], [200.0, 800.0], [200.0, 800.0], [200.0, 800.0]
        ]
        detector = MockFaceDetector(mock_coordinates)
        tracker = FaceTracker(frame_source=source, face_detector=detector)
        crop_map = tracker.analyze_video("dummy_path")

        # Split mode must be activated
        split_points = [p for p in crop_map if p.get("mode") == "split"]
        self.assertTrue(len(split_points) > 0, "Split mode should have activated via fast cut bypass")

        # The first split keyframe must be backfilled to time: 1.0 (the cut point), NOT delayed to 1.2
        first_split = split_points[0]
        self.assertEqual(first_split["time"], 1.0, f"Expected backfilled cut at 1.0s, got {first_split['time']}")
        self.assertEqual(first_split["top_x"], 200)
        self.assertEqual(first_split["bottom_x"], 800)

        # No single-mode entry should exist at or after 1.0s
        for p in crop_map:
            if p["time"] >= 1.0:
                self.assertEqual(p.get("mode"), "split", f"Found lingering single-mode keyframe at t={p['time']}: {p}")

    def test_dense_faces_requires_hold_and_no_cut_bypass(self):
        # 20 fps -> samples_per_sec = 10.0 -> SPLIT_ENTER_HOLD_SAMPLES = max(2, int(0.35 * 10)) = 3 samples
        source = InMemoryFrameSource(total_frames=20, width=1000, height=1000, fps=20.0)
        
        # 4 samples single face 500.0 (t = 0.0, 0.1, 0.2, 0.3)
        # 2 samples dual faces closely positioned [480.0, 520.0] (separation 40 < 200 = 20% width)
        # 4 samples single face 500.0 (t = 0.6..0.9)
        mock_coordinates = [
            500.0, 500.0, 500.0, 500.0,
            [480.0, 520.0], [480.0, 520.0],
            500.0, 500.0, 500.0, 500.0
        ]
        detector = MockFaceDetector(mock_coordinates)
        tracker = FaceTracker(frame_source=source, face_detector=detector)
        crop_map = tracker.analyze_video("dummy_path")

        # Since separation is < 20% and 2 samples < 3 hold samples, split mode should NOT activate
        split_points = [p for p in crop_map if p.get("mode") == "split"]
        self.assertEqual(len(split_points), 0, "Dense faces without spatial separation should not trigger fast cut bypass")

    def test_mediapipe_face_detector_prominence_filter(self):
        from unittest.mock import MagicMock
        from core.face_detector_seam import MediaPipeFaceDetector

        detector = MediaPipeFaceDetector.__new__(MediaPipeFaceDetector)
        detector.face_detection = MagicMock()

        # Mock two detections: one with height 0.085 (>= 0.08, kept), one with 0.075 (< 0.08, filtered)
        d1 = MagicMock()
        d1.location_data.relative_bounding_box.height = 0.085
        d1.location_data.relative_bounding_box.width = 0.06
        d1.location_data.relative_bounding_box.xmin = 0.2

        d2 = MagicMock()
        d2.location_data.relative_bounding_box.height = 0.075
        d2.location_data.relative_bounding_box.width = 0.05
        d2.location_data.relative_bounding_box.xmin = 0.7

        results = MagicMock()
        results.detections = [d1, d2]
        detector.face_detection.process.return_value = results

        dummy_frame = np.zeros((100, 100, 3), dtype=np.uint8)
        faces = detector.locate_faces(dummy_frame, width=1000, height=1000)

        # Only d1 should be recognized as prominent
        self.assertEqual(len(faces), 1)
        expected_x = (0.2 + 0.06 / 2) * 1000
        self.assertAlmostEqual(faces[0], expected_x)

    def test_mediapipe_face_detector_initialization(self):
        from core.face_detector_seam import MediaPipeFaceDetector
        detector = MediaPipeFaceDetector()
        self.assertIsNotNone(detector.face_detection)
        self.assertIsNotNone(detector.mp_face_detection)


    def test_shot_anchored_snap_locks_exactly_to_scene_cut(self):
        # 16 frames at 10 fps -> 8 samples (t = 0.0, 0.2, 0.4, 0.6, 0.8, 1.0, 1.2, 1.4)
        # Visual cut occurs at t = 0.5s (between sample 2 (0.4s) and sample 3 (0.6s))
        source = InMemoryFrameSource(total_frames=16, width=1000, height=1000, fps=10.0)
        
        # Samples 0, 1, 2 (t = 0.0, 0.2, 0.4): single face 500.0
        # Samples 3..7 (t = 0.6..1.4): dual faces [200.0, 800.0]
        mock_coordinates = [
            500.0, 500.0, 500.0,
            [200.0, 800.0], [200.0, 800.0], [200.0, 800.0], [200.0, 800.0], [200.0, 800.0]
        ]
        detector = MockFaceDetector(mock_coordinates)
        scene_detector = MockSceneDetector(cut_timestamps=[0.5])
        tracker = FaceTracker(frame_source=source, face_detector=detector, scene_detector=scene_detector)
        crop_map = tracker.analyze_video("dummy_path")

        split_points = [p for p in crop_map if p.get("mode") == "split"]
        self.assertTrue(len(split_points) > 0, "Split mode should have activated via shot-anchored snap")

        # The first split keyframe MUST snap exactly to the visual cut point at 0.5s!
        # It must NOT be delayed to sample time 0.6s, and MUST NOT be prematurely backfilled to 0.4s.
        first_split = split_points[0]
        self.assertEqual(first_split["time"], 0.5, f"Expected split keyframe exactly at cut time 0.5s, got {first_split['time']}")
        self.assertEqual(first_split["top_x"], 200)
        self.assertEqual(first_split["bottom_x"], 800)

        # No single-mode keyframe should exist at or after 0.5s
        for p in crop_map:
            if p["time"] >= 0.5:
                self.assertEqual(p.get("mode"), "split", f"Found single mode at or after cut time: {p}")

    def test_shot_anchored_revert_to_single_snaps_instantly_at_cut_point(self):
        # 16 frames at 10 fps -> 8 samples
        source = InMemoryFrameSource(total_frames=16, width=1000, height=1000, fps=10.0)
        
        # Starts in split mode (4 samples of dual faces)
        # Visual cut occurs at t = 0.7s to a single face 500.0
        # Sample at t = 0.8s detects single face 500.0
        mock_coordinates = [
            [200.0, 800.0], [200.0, 800.0], [200.0, 800.0], [200.0, 800.0],
            500.0, 500.0, 500.0, 500.0
        ]
        detector = MockFaceDetector(mock_coordinates)
        scene_detector = MockSceneDetector(cut_timestamps=[0.7])
        tracker = FaceTracker(frame_source=source, face_detector=detector, scene_detector=scene_detector)
        crop_map = tracker.analyze_video("dummy_path")

        # Reversion to single mode should snap exactly to 0.7s
        single_reverts = [p for p in crop_map if p.get("mode") == "single" and p["time"] > 0.0]
        self.assertTrue(len(single_reverts) > 0, "Single mode should have reverted via shot-anchored snap")
        self.assertEqual(single_reverts[0]["time"], 0.7, f"Expected single keyframe at 0.7s, got {single_reverts[0]['time']}")
        self.assertEqual(single_reverts[0]["x"], 500)

    def test_consumed_cut_not_reused_during_partial_dropout(self):
        # 16 frames at 10 fps -> 8 samples (t = 0.0, 0.2, 0.4, 0.6, 0.8, 1.0, 1.2, 1.4)
        source = InMemoryFrameSource(total_frames=16, width=1000, height=1000, fps=10.0)
        
        # Single face at start (t = 0.0, 0.2, 0.4)
        # Visual cut at t = 0.5s into dual faces
        # At t = 0.6s: dual faces [200.0, 800.0] -> enters split mode snapped to 0.5s
        # At t = 0.8s: Helmy Yahya blinks! Only Ade Rai (200.0) detected (within 0.25s of the cut at 0.5s)
        # At t = 1.0s..1.4s: dual faces [200.0, 800.0] continue
        mock_coordinates = [
            500.0, 500.0, 500.0,
            [200.0, 800.0],
            200.0,          # Partial dropout matching top speaker!
            [200.0, 800.0], [200.0, 800.0], [200.0, 800.0]
        ]
        detector = MockFaceDetector(mock_coordinates)
        scene_detector = MockSceneDetector(cut_timestamps=[0.5])
        tracker = FaceTracker(frame_source=source, face_detector=detector, scene_detector=scene_detector)
        crop_map = tracker.analyze_video("dummy_path")

        # Split mode should activate at 0.5s and stay in split mode despite the partial dropout at 0.8s
        split_entries = [p for p in crop_map if p.get("mode") == "split"]
        self.assertTrue(len(split_entries) > 0)
        self.assertEqual(split_entries[0]["time"], 0.5)

        # There must be NO single-mode entry at or after 0.5s
        bad_single = [p for p in crop_map if p.get("mode") == "single" and p["time"] >= 0.5]
        self.assertEqual(len(bad_single), 0, f"Unexpected single mode keyframe after cut: {bad_single}")

    def test_no_duplicate_timestamps_in_crop_map(self):
        source = InMemoryFrameSource(total_frames=20, width=1000, height=1000, fps=10.0)
        mock_coordinates = [
            500.0, 500.0, 500.0,
            [200.0, 800.0], [200.0, 800.0],
            500.0, 500.0,
            [200.0, 800.0], [200.0, 800.0], [200.0, 800.0]
        ]
        detector = MockFaceDetector(mock_coordinates)
        scene_detector = MockSceneDetector(cut_timestamps=[0.5, 1.1])
        tracker = FaceTracker(frame_source=source, face_detector=detector, scene_detector=scene_detector)
        crop_map = tracker.analyze_video("dummy_path")

        timestamps = [p["time"] for p in crop_map]
        self.assertEqual(len(timestamps), len(set(timestamps)), f"Found duplicate timestamps in crop_map: {timestamps}")

    def test_single_pass_reads_each_frame_once_and_removes_reset_and_dead_helper(self):
        import core.frame_source as frame_source_module
        from core.frame_source import FrameSource, OpenCVFrameSource

        class CountingInMemoryFrameSource(InMemoryFrameSource):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, **kwargs)
                self.read_calls = 0
                self.closed = False

            def read(self):
                self.read_calls += 1
                return super().read()

            def close(self):
                self.closed = True

        source = CountingInMemoryFrameSource(total_frames=10, width=1000, height=1000, fps=10.0)
        detector = MockFaceDetector([500.0] * 5)
        scene_detector = MockSceneDetector([0.5])

        tracker = FaceTracker(frame_source=source, face_detector=detector, scene_detector=scene_detector)
        crop_map = tracker.analyze_video("dummy_path")

        self.assertTrue(len(crop_map) > 0)
        self.assertEqual(source.read_calls, 11)
        self.assertTrue(source.closed)
        self.assertFalse(hasattr(FrameSource, "reset"))
        self.assertFalse(hasattr(OpenCVFrameSource, "reset"))
        self.assertFalse(hasattr(InMemoryFrameSource, "reset"))
        self.assertFalse(hasattr(frame_source_module, "get_video_start_time"))

    def test_analyze_video_closes_frame_source_on_detector_exception(self):
        from core.face_detector_seam import FaceDetectorSeam

        class ClosingFrameSource(InMemoryFrameSource):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, **kwargs)
                self.closed = False

            def close(self):
                self.closed = True

        class FailingFaceDetector(FaceDetectorSeam):
            def locate_face(self, frame, width):
                raise RuntimeError("detector failure")

            def locate_faces(self, frame, width, height):
                raise RuntimeError("detector failure")

        source = ClosingFrameSource(total_frames=6, width=1000, height=1000, fps=10.0)
        tracker = FaceTracker(
            frame_source=source,
            face_detector=FailingFaceDetector(),
            scene_detector=MockSceneDetector(),
        )

        with self.assertRaises(RuntimeError):
            tracker.analyze_video("dummy_path")
        self.assertTrue(source.closed)

    def test_mediapipe_face_detector_downscales_large_frame_before_rgb_and_preserves_width_scale(self):
        from unittest.mock import MagicMock, patch
        from core.face_detector_seam import MediaPipeFaceDetector

        mock_fd = MagicMock()
        detection = MagicMock()
        detection.location_data.relative_bounding_box.xmin = 0.2
        detection.location_data.relative_bounding_box.width = 0.1
        detection.location_data.relative_bounding_box.height = 0.2
        results = MagicMock()
        results.detections = [detection]
        mock_fd.process.return_value = results

        with patch("mediapipe.solutions.face_detection.FaceDetection", return_value=mock_fd):
            detector = MediaPipeFaceDetector()

        self.assertEqual(detector.max_width, 640)

        large_frame = np.zeros((1080, 1920, 3), dtype=np.uint8)
        faces = detector.locate_faces(large_frame, width=1920, height=1080)
        passed_large = mock_fd.process.call_args_list[0].args[0]
        self.assertEqual(passed_large.shape, (360, 640, 3))
        self.assertEqual(len(faces), 1)
        self.assertAlmostEqual(faces[0], 480.0)

        small_frame = np.zeros((180, 320, 3), dtype=np.uint8)
        detector.locate_faces(small_frame, width=320, height=180)
        passed_small = mock_fd.process.call_args_list[1].args[0]
        self.assertEqual(passed_small.shape, (180, 320, 3))

    def test_mediapipe_face_detector_serializes_concurrent_calls_and_closes_idempotently(self):
        import threading
        import time
        from unittest.mock import MagicMock, patch
        from core.face_detector_seam import MediaPipeFaceDetector

        state_lock = threading.Lock()
        active = 0
        max_active = 0

        def fake_process(rgb_frame):
            nonlocal active, max_active
            with state_lock:
                active += 1
                if active > max_active:
                    max_active = active
            time.sleep(0.05)
            with state_lock:
                active -= 1
            res = MagicMock()
            res.detections = []
            return res

        fake_fd = MagicMock()
        fake_fd.process.side_effect = fake_process

        with patch("mediapipe.solutions.face_detection.FaceDetection", return_value=fake_fd):
            detector = MediaPipeFaceDetector()

        barrier = threading.Barrier(2)
        errors = []
        frame = np.zeros((100, 100, 3), dtype=np.uint8)

        def worker():
            try:
                barrier.wait(timeout=2.0)
                detector.locate_faces(frame, width=100, height=100)
            except Exception as exc:
                errors.append(exc)

        t1 = threading.Thread(target=worker)
        t2 = threading.Thread(target=worker)
        t1.start()
        t2.start()
        t1.join(timeout=5.0)
        t2.join(timeout=5.0)

        self.assertEqual(errors, [])
        self.assertEqual(max_active, 1)

        detector.close()
        detector.close()
        self.assertEqual(fake_fd.close.call_count, 1)
        self.assertEqual(detector.locate_faces(frame, width=100, height=100), [])

        mock_detector = MockFaceDetector([500.0])
        mock_detector.close()

    def test_face_tracker_lazily_caches_detector_reuses_across_clips_and_closes(self):
        from unittest.mock import MagicMock, patch

        mock_detector = MagicMock()
        mock_detector.locate_faces.return_value = [500.0]

        with patch("core.face_tracker.MediaPipeFaceDetector", return_value=mock_detector) as mock_cls, \
             patch("core.face_tracker.OpenCVFrameSource", side_effect=[
                 InMemoryFrameSource(total_frames=4, width=1000, height=1000, fps=10.0),
                 InMemoryFrameSource(total_frames=4, width=1000, height=1000, fps=10.0),
             ]):
            tracker = FaceTracker()
            self.assertEqual(mock_cls.call_count, 0)

            crop_map_1 = tracker.analyze_video("clip1.mp4")
            crop_map_2 = tracker.analyze_video("clip2.mp4")

            self.assertTrue(len(crop_map_1) > 0)
            self.assertTrue(len(crop_map_2) > 0)
            self.assertEqual(mock_cls.call_count, 1)
            self.assertEqual(mock_detector.locate_faces.call_count, 4)

            tracker.close()
            tracker.close()
            self.assertEqual(mock_detector.close.call_count, 1)

    def test_face_tracker_resets_scene_detector_state_between_clips(self):
        from core.frame_source import FrameSource
        from core.scene_detector_seam import OpenCVSceneDetector

        class SolidColorFrameSource(FrameSource):
            def __init__(self, bgr, total_frames=4, fps=10.0):
                self._bgr = bgr
                self._total_frames = total_frames
                self._fps = fps
                self._idx = 0

            def read(self):
                if self._idx >= self._total_frames:
                    return False, None
                self._idx += 1
                return True, np.full((100, 100, 3), self._bgr, dtype=np.uint8)

            @property
            def width(self):
                return 1000

            @property
            def height(self):
                return 1000

            @property
            def fps(self):
                return self._fps

            @property
            def start_time(self):
                return 0.0

            def close(self):
                pass

        shared_scene = OpenCVSceneDetector(threshold=0.65, min_refractory_sec=0.5)
        tracker = FaceTracker(
            frame_source=SolidColorFrameSource((0, 0, 255)),
            face_detector=MockFaceDetector([500.0, 500.0]),
            scene_detector=shared_scene,
        )
        tracker.analyze_video("clip1.mp4")

        # Clip 2 starts immediately with solid blue and 1 frame of dense faces (< hold threshold).
        # If clip 1's red histogram leaked into frame 0 of clip 2, it would trigger a false cut at t=0.0
        # and snap straight into split mode.
        tracker.frame_source = SolidColorFrameSource((255, 0, 0))
        tracker.face_detector = MockFaceDetector([[480.0, 520.0], 500.0])
        crop_map_2 = tracker.analyze_video("clip2.mp4")

        split_entries = [p for p in crop_map_2 if p.get("mode") == "split"]
        self.assertEqual(split_entries, [])

    def test_resolve_face_tracking_policy_fps_matrix(self):
        cases = [
            (0.0, 30.0, 2, 15.0, 5, 12),
            (10.0, 10.0, 2, 5.0, 2, 4),
            (20.0, 20.0, 2, 10.0, 3, 8),
            (23.976, 23.976, 2, 11.988, 4, 9),
            (24.0, 24.0, 2, 12.0, 4, 9),
            (29.97, 29.97, 2, 14.985, 5, 11),
            (30.0, 30.0, 2, 15.0, 5, 12),
            (50.0, 50.0, 3, 50.0 / 3.0, 5, 13),
            (59.94, 59.94, 4, 59.94 / 4.0, 5, 11),
            (60.0, 60.0, 4, 15.0, 5, 12),
            (120.0, 120.0, 8, 15.0, 5, 12),
        ]
        for raw_fps, exp_fps, exp_stride, exp_hz, exp_enter, exp_revert in cases:
            policy = resolve_face_tracking_policy(raw_fps)
            self.assertIsInstance(policy, FaceTrackingPolicy)
            self.assertEqual(policy.fps, exp_fps)
            self.assertEqual(policy.face_stride, exp_stride, f"fps={raw_fps}")
            self.assertAlmostEqual(policy.samples_per_sec, exp_hz, places=4)
            self.assertEqual(policy.split_enter_hold_samples, exp_enter, f"fps={raw_fps}")
            self.assertEqual(policy.split_revert_hold_samples, exp_revert, f"fps={raw_fps}")

    def test_60fps_face_tracker_strides_every_4th_frame_and_snaps_every_frame_cut(self):
        from core.face_detector_seam import FaceDetectorSeam
        from core.scene_detector_seam import SceneDetectorSeam

        class CountingFaceDetector(FaceDetectorSeam):
            def __init__(self, coords):
                self._inner = MockFaceDetector(coords)
                self.calls = 0

            def locate_faces(self, frame, width, height):
                self.calls += 1
                return self._inner.locate_faces(frame, width, height)

            def locate_face(self, frame, width):
                return self._inner.locate_face(frame, width)

        cut_t = round(31 / 60.0, 3)

        class CountingSceneDetector(SceneDetectorSeam):
            def __init__(self):
                self._inner = MockSceneDetector([cut_t])
                self.eval_calls = 0

            def reset(self):
                self._inner.reset()

            def evaluate_frame(self, frame, t_sec):
                self.eval_calls += 1
                return self._inner.evaluate_frame(frame, t_sec)

        # 60 frames at 60fps -> stride 4 -> 15 face samples (indices 0, 4, ..., 56; cut at index 31)
        coords = [500.0] * 8 + [[250.0, 750.0]] * 7
        source = InMemoryFrameSource(total_frames=60, width=1000, height=1000, fps=60.0)
        detector = CountingFaceDetector(coords)
        scene_detector = CountingSceneDetector()

        tracker = FaceTracker(
            frame_source=source, face_detector=detector, scene_detector=scene_detector
        )
        crop_map = tracker.analyze_video("60fps_cut.mp4")

        self.assertEqual(scene_detector.eval_calls, 60)
        self.assertEqual(detector.calls, 15)
        split_points = [p for p in crop_map if p.get("mode") == "split"]
        self.assertTrue(len(split_points) > 0)
        self.assertAlmostEqual(split_points[0]["time"], cut_t, places=3)

    def test_mediapipe_face_detector_resizes_with_inter_linear(self):
        from unittest.mock import patch
        import cv2
        from core.face_detector_seam import MediaPipeFaceDetector

        detector = MediaPipeFaceDetector(max_width=640)
        large_frame = np.zeros((1080, 1920, 3), dtype=np.uint8)
        with patch("cv2.resize", wraps=cv2.resize) as spy_resize:
            try:
                faces = detector.locate_faces(large_frame, width=1920, height=1080)
                self.assertEqual(faces, [])
            finally:
                detector.close()

        spy_resize.assert_called_once()
        self.assertEqual(spy_resize.call_args.kwargs.get("interpolation"), cv2.INTER_LINEAR)

if __name__ == '__main__':
    unittest.main()


