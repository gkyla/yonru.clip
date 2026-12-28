from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
import math
import os
import statistics
import threading
from typing import Any, Dict, List, Literal, Optional, Sequence, Tuple

from core.facecam_region import validate_facecam_box

CornerQuadrant = Literal["tl", "tr", "bl", "br"]

MIN_FACECAM_BOX_W = 0.08
MIN_FACECAM_BOX_H = 0.08
MAX_FACECAM_BOX_W = 0.40
MAX_FACECAM_BOX_H = 0.45
MIN_FACECAM_PIXEL_ASPECT = 1.0
DEFAULT_TOP_PANE_ASPECT = 1080.0 / round(1920.0 * 0.35)

_CORNER_CROP_REGIONS: Dict[CornerQuadrant, Tuple[float, float, float, float]] = {
    "tl": (0.0, 0.0, 0.40, 0.45),
    "tr": (0.60, 0.0, 0.40, 0.45),
    "bl": (0.0, 0.55, 0.40, 0.45),
    "br": (0.60, 0.55, 0.40, 0.45),
}


def _crop_frame_to_region(
    frame: SampledFrame, region: Tuple[float, float, float, float]
) -> Optional[Tuple[SampledFrame, Tuple[float, float, float, float]]]:
    img = frame.image
    if img is None:
        return None
    shape = getattr(img, "shape", None)
    if shape is None or len(shape) < 2:
        return None
    img_h = int(shape[0])
    img_w = int(shape[1])
    if img_w <= 1 or img_h <= 1:
        return None

    rx, ry, rw, rh = region
    x0 = max(0, min(img_w - 1, int(round(rx * img_w))))
    y0 = max(0, min(img_h - 1, int(round(ry * img_h))))
    x1 = max(x0 + 1, min(img_w, int(round((rx + rw) * img_w))))
    y1 = max(y0 + 1, min(img_h, int(round((ry + rh) * img_h))))
    if x1 <= x0 or y1 <= y0:
        return None

    try:
        cropped = img[y0:y1, x0:x1]
    except (TypeError, IndexError):
        return None

    crop_w = x1 - x0
    crop_h = y1 - y0
    actual_region = (
        x0 / float(img_w),
        y0 / float(img_h),
        crop_w / float(img_w),
        crop_h / float(img_h),
    )
    cropped_frame = SampledFrame(
        timestamp=frame.timestamp,
        width=crop_w,
        height=crop_h,
        image=cropped,
    )
    return cropped_frame, actual_region


@dataclass(frozen=True)
class FaceBoundingBox:
    """Normalized face bounding box inside [0..1] source frame coordinates."""

    x: float
    y: float
    w: float
    h: float
    confidence: float = 1.0

    @property
    def cx(self) -> float:
        return self.x + self.w / 2.0

    @property
    def cy(self) -> float:
        return self.y + self.h / 2.0

    @property
    def area(self) -> float:
        return self.w * self.h


@dataclass(frozen=True)
class SampledFrame:
    """Single frame sampled from a source video or clip for facecam detection."""

    timestamp: float
    width: int
    height: int
    image: Optional[Any] = None


class FrameSamplerSeam(ABC):
    """Seam for sampling a bounded sequence of frames from a video file."""

    @abstractmethod
    def sample_frames(self, video_path: str, max_frames: int = 12) -> List[SampledFrame]:
        """Return up to max_frames sampled frames from video_path."""


class OpenCVFrameSampler(FrameSamplerSeam):
    """Production frame sampler backed by lazy-imported OpenCV VideoCapture."""

    @staticmethod
    def _build_sampled_frame(
        img: Any, frame_idx: int, fps: float, default_w: int, default_h: int
    ) -> SampledFrame:
        h, w = (
            img.shape[:2]
            if hasattr(img, "shape") and len(img.shape) >= 2
            else (default_h, default_w)
        )
        return SampledFrame(
            timestamp=round(frame_idx / fps, 3),
            width=int(w) if w > 0 else default_w,
            height=int(h) if h > 0 else default_h,
            image=img,
        )

    def sample_frames(self, video_path: str, max_frames: int = 12) -> List[SampledFrame]:
        if max_frames <= 0 or not video_path or not os.path.isfile(video_path):
            return []

        import cv2

        cap = cv2.VideoCapture(video_path)
        frames: List[SampledFrame] = []
        try:
            if not cap.isOpened():
                return []

            total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
            fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
            if not math.isfinite(fps) or fps <= 0.0:
                fps = 30.0
            default_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0) or 1920
            default_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0) or 1080
            limit = max(1, int(max_frames))

            if total_frames > 0:
                if total_frames <= limit:
                    indices = list(range(total_frames))
                else:
                    start_idx = int(total_frames * 0.05)
                    end_idx = max(start_idx, int(total_frames * 0.95) - 1)
                    if end_idx == start_idx:
                        indices = [start_idx]
                    else:
                        step = (end_idx - start_idx) / float(limit - 1)
                        indices = sorted({int(round(start_idx + i * step)) for i in range(limit)})
                for idx in indices[:limit]:
                    cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
                    ok, img = cap.read()
                    if not ok or img is None:
                        continue
                    frames.append(
                        self._build_sampled_frame(img, idx, fps, default_w, default_h)
                    )
                return frames

            # Fallback when container metadata lacks total frame count.
            max_raw_reads = limit * 30
            stride = 30
            raw_idx = 0
            while len(frames) < limit and raw_idx < max_raw_reads:
                ok, img = cap.read()
                if not ok:
                    break
                if raw_idx % stride == 0 and img is not None:
                    frames.append(
                        self._build_sampled_frame(img, raw_idx, fps, default_w, default_h)
                    )
                raw_idx += 1
            return frames
        finally:
            cap.release()


class FakeFrameSampler(FrameSamplerSeam):
    """Deterministic in-memory FrameSamplerSeam for unit tests."""

    def __init__(self, frames: Sequence[SampledFrame] = ()):
        self.frames = list(frames)
        self.calls: List[Tuple[str, int]] = []

    def sample_frames(self, video_path: str, max_frames: int = 12) -> List[SampledFrame]:
        limit = max(0, int(max_frames))
        self.calls.append((video_path, limit))
        return list(self.frames[:limit])


class FaceBoxDetectorSeam(ABC):
    """Seam for detecting normalized face bounding boxes within a single frame."""

    @abstractmethod
    def detect_faces(self, frame: SampledFrame) -> List[FaceBoundingBox]:
        """Return normalized FaceBoundingBox items found in frame."""

    def close(self) -> None:
        """Release any detector resources held by the implementation."""
        return None


class MediaPipeFaceBoxDetector(FaceBoxDetectorSeam):
    """Lazy-initialized MediaPipe face bounding box detector."""

    def __init__(self, min_detection_confidence: float = 0.4, max_width: int = 960):
        self.min_detection_confidence = min_detection_confidence
        self.max_width = max_width
        self._lock = threading.Lock()
        self._closed = False
        self._detector: Any = None
        self._cv2: Any = None

    def _ensure_detector(self) -> Any:
        if self._closed:
            return None
        if self._detector is None:
            import mediapipe as mp

            solutions: Any = getattr(mp, "solutions")
            self._detector = solutions.face_detection.FaceDetection(
                model_selection=1,
                min_detection_confidence=self.min_detection_confidence,
            )
        return self._detector

    def _get_cv2(self) -> Any:
        if self._cv2 is None:
            import cv2 as cv2_mod

            self._cv2 = cv2_mod
        return self._cv2

    def detect_faces(self, frame: SampledFrame) -> List[FaceBoundingBox]:
        if frame.image is None or self._closed:
            return []

        cv2 = self._get_cv2()
        input_frame = frame.image
        if self.max_width > 0 and hasattr(input_frame, "shape") and input_frame.shape[1] > self.max_width:
            scale = self.max_width / float(input_frame.shape[1])
            resized_h = max(1, int(round(input_frame.shape[0] * scale)))
            input_frame = cv2.resize(input_frame, (self.max_width, resized_h), interpolation=cv2.INTER_LINEAR)

        rgb_frame = cv2.cvtColor(input_frame, cv2.COLOR_BGR2RGB)
        rgb_frame.flags.writeable = False

        with self._lock:
            detector = self._ensure_detector()
            if detector is None:
                return []
            results = detector.process(rgb_frame)

        if results is None or not getattr(results, "detections", None):
            return []

        boxes: List[FaceBoundingBox] = []
        for detection in results.detections:
            bbox = detection.location_data.relative_bounding_box
            raw_x = float(bbox.xmin)
            raw_y = float(bbox.ymin)
            raw_w = float(bbox.width)
            raw_h = float(bbox.height)
            if not all(math.isfinite(v) for v in (raw_x, raw_y, raw_w, raw_h)):
                continue
            clamped_x = max(0.0, min(1.0, raw_x))
            clamped_y = max(0.0, min(1.0, raw_y))
            clamped_w = max(0.0, min(1.0 - clamped_x, raw_w))
            clamped_h = max(0.0, min(1.0 - clamped_y, raw_h))
            if clamped_w <= 0.0 or clamped_h <= 0.0:
                continue
            scores = getattr(detection, "score", None)
            score = float(scores[0]) if scores else 1.0
            if not math.isfinite(score):
                score = 1.0
            boxes.append(
                FaceBoundingBox(
                    x=clamped_x,
                    y=clamped_y,
                    w=clamped_w,
                    h=clamped_h,
                    confidence=score,
                )
            )
        return boxes

    def close(self) -> None:
        with self._lock:
            if self._closed:
                return
            self._closed = True
            detector = self._detector
            self._detector = None
            if detector is not None and hasattr(detector, "close"):
                detector.close()


class FakeFaceBoxDetector(FaceBoxDetectorSeam):
    """Deterministic in-memory FaceBoxDetectorSeam for unit tests."""

    def __init__(self, detections_per_frame: Sequence[Sequence[FaceBoundingBox]] = ()):
        self.detections_per_frame = [list(items) for items in detections_per_frame]
        self.call_count = 0

    def detect_faces(self, frame: SampledFrame) -> List[FaceBoundingBox]:
        idx = self.call_count
        self.call_count += 1
        if idx >= len(self.detections_per_frame):
            return []
        return list(self.detections_per_frame[idx])


class AbstractFacecamDetector(ABC):
    """Public contract for detecting a persistent corner webcam region in a video."""

    @abstractmethod
    def detect_facecam(self, video_path: str) -> Optional[Dict[str, float]]:
        """Return a validated normalized {x, y, w, h} Facecam Region or None."""

    def close(self) -> None:
        """Release any underlying detector resources."""
        return None


class MockFacecamDetector(AbstractFacecamDetector):
    """Test double returning a fixed box, sequence of boxes, or None."""

    def __init__(
        self,
        result: Optional[Dict[str, float]] = None,
        results: Optional[Sequence[Optional[Dict[str, float]]]] = None,
    ):
        self._result = result
        self._results = list(results) if results is not None else None
        self._index = 0
        self.calls: List[str] = []

    def detect_facecam(self, video_path: str) -> Optional[Dict[str, float]]:
        self.calls.append(video_path)
        if self._results is not None:
            if self._index >= len(self._results):
                return None
            raw = self._results[self._index]
            self._index += 1
        else:
            raw = self._result
        return None if raw is None else validate_facecam_box(raw)


@dataclass
class _CandidateObservation:
    frame_idx: int
    box: FaceBoundingBox
    width: int
    height: int


def _population_std(values: Sequence[float]) -> float:
    if len(values) <= 1:
        return 0.0
    mean = sum(values) / float(len(values))
    variance = sum((v - mean) ** 2 for v in values) / float(len(values))
    return math.sqrt(variance)


def _assign_corner_quadrant(box: FaceBoundingBox) -> Optional[CornerQuadrant]:
    is_left = box.cx <= 0.36
    is_right = box.cx >= 0.64
    is_top = box.cy <= 0.45
    is_bottom = box.cy >= 0.55

    if not ((is_left or is_right) and (is_top or is_bottom)):
        return None
    if is_left and is_top:
        return "tl"
    if is_right and is_top:
        return "tr"
    if is_left and is_bottom:
        return "bl"
    return "br"


class FacecamDetector(AbstractFacecamDetector):
    """
    Samples a bounded set of frames and finds a persistent corner webcam region
    (boxed camera or corner green-screen) using spatial and temporal clustering.
    """

    def __init__(
        self,
        frame_sampler: Optional[FrameSamplerSeam] = None,
        face_detector: Optional[FaceBoxDetectorSeam] = None,
        *,
        max_frames: int = 12,
        min_persistence_ratio: float = 0.45,
        min_hits: int = 3,
        min_confidence: float = 0.4,
        target_aspect: float = 16.0 / 9.0,
        min_pixel_aspect: float = MIN_FACECAM_PIXEL_ASPECT,
        stage2_min_confidence: float = 0.55,
        stage2_min_persistence_ratio: float = 0.60,
        stage2_min_hits: int = 4,
    ):
        self.frame_sampler: FrameSamplerSeam = frame_sampler or OpenCVFrameSampler()
        self.face_detector: FaceBoxDetectorSeam = face_detector or MediaPipeFaceBoxDetector(
            min_detection_confidence=min_confidence
        )
        self.max_frames = max(1, int(max_frames))
        self.min_persistence_ratio = min_persistence_ratio
        self.min_hits = max(1, int(min_hits))
        self.min_confidence = min_confidence
        self.target_aspect = target_aspect if target_aspect > 0 else (16.0 / 9.0)
        self.max_pixel_aspect = self.target_aspect
        self.min_pixel_aspect = (
            min(min_pixel_aspect, self.max_pixel_aspect)
            if min_pixel_aspect > 0
            else MIN_FACECAM_PIXEL_ASPECT
        )
        self.stage2_min_confidence = stage2_min_confidence
        self.stage2_min_persistence_ratio = stage2_min_persistence_ratio
        self.stage2_min_hits = max(1, int(stage2_min_hits))

    def _is_valid_corner_face(
        self, box: FaceBoundingBox, min_confidence: Optional[float] = None
    ) -> Optional[CornerQuadrant]:
        if not all(
            math.isfinite(v) for v in (box.x, box.y, box.w, box.h, box.confidence)
        ):
            return None
        conf_threshold = self.min_confidence if min_confidence is None else min_confidence
        if box.confidence < conf_threshold:
            return None
        if box.x < 0.0 or box.y < 0.0 or box.x >= 1.0 or box.y >= 1.0:
            return None
        if box.w <= 0.0 or box.h <= 0.0 or box.x + box.w > 1.0001 or box.y + box.h > 1.0001:
            return None
        # Reject tiny HUD/minimap portraits and oversized cutscene close-ups.
        if not (0.018 <= box.w <= 0.28 and 0.03 <= box.h <= 0.42):
            return None
        return _assign_corner_quadrant(box)

    def _build_corner_clusters(
        self, observations: List[_CandidateObservation]
    ) -> List[List[_CandidateObservation]]:
        clusters: List[List[_CandidateObservation]] = []
        for obs in observations:
            matched: Optional[List[_CandidateObservation]] = None
            for cluster in clusters:
                mean_cx = sum(item.box.cx for item in cluster) / float(len(cluster))
                mean_cy = sum(item.box.cy for item in cluster) / float(len(cluster))
                if abs(obs.box.cx - mean_cx) <= 0.08 and abs(obs.box.cy - mean_cy) <= 0.09:
                    matched = cluster
                    break
            if matched is None:
                clusters.append([obs])
            else:
                matched.append(obs)

        deduped_clusters: List[List[_CandidateObservation]] = []
        for cluster in clusters:
            by_frame: Dict[int, _CandidateObservation] = {}
            for item in cluster:
                prev = by_frame.get(item.frame_idx)
                if prev is None or item.box.confidence > prev.box.confidence:
                    by_frame[item.frame_idx] = item
            deduped_clusters.append(list(by_frame.values()))
        return deduped_clusters

    def _build_facecam_box(self, cluster: List[_CandidateObservation]) -> Dict[str, float]:
        med_x = float(statistics.median(item.box.x for item in cluster))
        med_y = float(statistics.median(item.box.y for item in cluster))
        med_w = float(statistics.median(item.box.w for item in cluster))
        med_h = float(statistics.median(item.box.h for item in cluster))
        med_cx = float(statistics.median(item.box.cx for item in cluster))
        med_cy = float(statistics.median(item.box.cy for item in cluster))

        src_w = float(statistics.median(item.width for item in cluster if item.width > 0)) if any(
            item.width > 0 for item in cluster
        ) else 1920.0
        src_h = float(statistics.median(item.height for item in cluster if item.height > 0)) if any(
            item.height > 0 for item in cluster
        ) else 1080.0

        src_aspect = src_w / src_h
        if not math.isfinite(src_aspect) or src_aspect <= 0.0:
            src_aspect = 16.0 / 9.0

        # Edge-aware symmetric horizontal width so very-corner faces stay centered.
        desired_w = med_w * 3.0
        dist_x = min(med_cx, 1.0 - med_cx)
        symmetric_max_w = 2.0 * dist_x
        face_min_w = min(1.0, max(MIN_FACECAM_BOX_W, med_w * 1.35))
        max_w = min(
            MAX_FACECAM_BOX_W,
            (MAX_FACECAM_BOX_H * self.max_pixel_aspect) / src_aspect,
            1.0,
        )
        effective_min_w = min(face_min_w, max_w)
        w = max(effective_min_w, min(max_w, min(desired_w, symmetric_max_w)))

        # Independent height bounded to pixel aspect [min_pixel_aspect, max_pixel_aspect]
        # and kept safe for central cover-cropping into the default 35/65 upper pane.
        min_h_by_aspect = (w * src_aspect) / self.max_pixel_aspect
        max_h_by_aspect = (w * src_aspect) / self.min_pixel_aspect
        visible_h = min(max_h_by_aspect, (w * src_aspect) / DEFAULT_TOP_PANE_ASPECT)
        safe_top_h = visible_h + 2.0 * max(0.0, med_y)
        safe_bottom_h = visible_h + 2.0 * max(0.0, 1.0 - (med_y + med_h))
        h_upper = min(MAX_FACECAM_BOX_H, max_h_by_aspect, 1.0)
        h_lower = min(h_upper, max(MIN_FACECAM_BOX_H, min_h_by_aspect, med_h * 1.2))
        h_edge_cap = max(h_lower, min(h_upper, safe_top_h, safe_bottom_h))
        desired_h = med_h * 2.2
        h = min(1.0, max(h_lower, min(h_edge_cap, desired_h)))

        # Center horizontally on the face and vertically within the default pane's visible slice.
        x = med_cx - w * 0.50
        actual_visible_h = min(h, (w * src_aspect) / DEFAULT_TOP_PANE_ASPECT)
        trim = max(0.0, (h - actual_visible_h) / 2.0)
        y = med_cy - 0.50 * h + 0.06 * actual_visible_h
        x = max(0.0, min(1.0 - w, x))
        y = max(0.0, min(1.0 - h, y))

        if med_x < x:
            x = max(0.0, med_x - 0.01)
        if med_x + med_w > x + w:
            x = min(1.0 - w, med_x + med_w - w + 0.01)
        if med_y < y + trim:
            y = max(0.0, med_y - trim)
        elif med_y + med_h > y + h - trim:
            y = min(1.0 - h, med_y + med_h - (h - trim))

        x = max(0.0, min(1.0 - w, x))
        y = max(0.0, min(1.0 - h, y))

        if med_y < y:
            y = max(0.0, med_y)
        if med_y + med_h > y + h:
            y = min(1.0 - h, med_y + med_h - h)

        x = max(0.0, min(1.0 - w, x))
        y = max(0.0, min(1.0 - h, y))

        return validate_facecam_box({"x": x, "y": y, "w": w, "h": h})

    def _select_best_cluster(
        self,
        by_quadrant: Dict[CornerQuadrant, List[_CandidateObservation]],
        num_frames: int,
        *,
        min_persistence_ratio: float,
        min_hits: int,
        max_std_cx: float,
        max_std_cy: float,
    ) -> Optional[List[_CandidateObservation]]:
        required_hits = max(
            1,
            min(num_frames, max(min_hits, math.ceil(num_frames * min_persistence_ratio))),
        )

        best_key: Optional[Tuple[int, float, float]] = None
        best_cluster: Optional[List[_CandidateObservation]] = None

        for quadrant_obs in by_quadrant.values():
            if not quadrant_obs:
                continue
            for cluster in self._build_corner_clusters(quadrant_obs):
                if len(cluster) < required_hits:
                    continue
                std_cx = _population_std([item.box.cx for item in cluster])
                std_cy = _population_std([item.box.cy for item in cluster])
                if std_cx > max_std_cx or std_cy > max_std_cy:
                    continue
                mean_conf = sum(item.box.confidence for item in cluster) / float(len(cluster))
                score_key = (len(cluster), -(std_cx + std_cy), mean_conf)
                if best_key is None or score_key > best_key:
                    best_key = score_key
                    best_cluster = cluster

        return best_cluster

    def detect_facecam(self, video_path: str) -> Optional[Dict[str, float]]:
        limit = max(1, int(self.max_frames))
        frames = list(self.frame_sampler.sample_frames(video_path, max_frames=limit))[:limit]
        if not frames:
            return None

        by_quadrant: Dict[CornerQuadrant, List[_CandidateObservation]] = {
            "tl": [],
            "tr": [],
            "bl": [],
            "br": [],
        }

        for frame_idx, frame in enumerate(frames):
            faces = self.face_detector.detect_faces(frame)
            for box in faces:
                quadrant = self._is_valid_corner_face(box)
                if quadrant is not None:
                    by_quadrant[quadrant].append(
                        _CandidateObservation(
                            frame_idx=frame_idx,
                            box=box,
                            width=frame.width if frame.width > 0 else 1920,
                            height=frame.height if frame.height > 0 else 1080,
                        )
                    )

        best_cluster = self._select_best_cluster(
            by_quadrant,
            len(frames),
            min_persistence_ratio=self.min_persistence_ratio,
            min_hits=self.min_hits,
            max_std_cx=0.035,
            max_std_cy=0.04,
        )
        if best_cluster is not None:
            return self._build_facecam_box(best_cluster)

        # Stage 2: 4-corner quadrant zoom fallback for small webcams missed full-frame.
        stage2_by_quadrant: Dict[CornerQuadrant, List[_CandidateObservation]] = {
            "tl": [],
            "tr": [],
            "bl": [],
            "br": [],
        }
        stage2_frame_count = 0

        for frame_idx, frame in enumerate(frames):
            cropped_any = False
            for quadrant, region in _CORNER_CROP_REGIONS.items():
                cropped_result = _crop_frame_to_region(frame, region)
                if cropped_result is None:
                    continue
                cropped_any = True
                cropped_frame, (rx, ry, rw, rh) = cropped_result
                faces = self.face_detector.detect_faces(cropped_frame)
                for box in faces:
                    remapped_box = FaceBoundingBox(
                        x=rx + box.x * rw,
                        y=ry + box.y * rh,
                        w=box.w * rw,
                        h=box.h * rh,
                        confidence=box.confidence,
                    )
                    detected_quadrant = self._is_valid_corner_face(
                        remapped_box,
                        min_confidence=self.stage2_min_confidence,
                    )
                    if detected_quadrant == quadrant:
                        stage2_by_quadrant[quadrant].append(
                            _CandidateObservation(
                                frame_idx=frame_idx,
                                box=remapped_box,
                                width=frame.width if frame.width > 0 else 1920,
                                height=frame.height if frame.height > 0 else 1080,
                            )
                        )
            if cropped_any:
                stage2_frame_count += 1

        if stage2_frame_count == 0:
            return None

        stage2_cluster = self._select_best_cluster(
            stage2_by_quadrant,
            stage2_frame_count,
            min_persistence_ratio=self.stage2_min_persistence_ratio,
            min_hits=self.stage2_min_hits,
            max_std_cx=0.03,
            max_std_cy=0.035,
        )
        if stage2_cluster is None:
            return None

        return self._build_facecam_box(stage2_cluster)

    def close(self) -> None:
        self.face_detector.close()
