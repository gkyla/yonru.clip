from collections import OrderedDict
from dataclasses import dataclass
import hashlib
import io
import json
import os
import re
import struct
import threading
import time
from typing import Any, BinaryIO, Callable, Dict, FrozenSet, List, Literal, Optional, Tuple
import uuid

MediaKind = Literal["audio", "image"]
DuplicateHandlingMode = Literal["prompt", "use_existing", "replace"]
AssetReferencePredicate = Callable[[MediaKind, str, str], bool]

ALLOWED_AUDIO_EXTENSIONS: FrozenSet[str] = frozenset({".mp3", ".wav", ".ogg", ".aac", ".m4a", ".flac"})
ALLOWED_IMAGE_EXTENSIONS: FrozenSet[str] = frozenset({".png", ".jpg", ".jpeg", ".webp"})
MAX_IMAGE_FILE_BYTES = 20 * 1024 * 1024

_EXTENSION_TO_MIME: Dict[str, str] = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
}

_JPEG_SOF_MARKERS: FrozenSet[int] = frozenset({
    0xC0, 0xC1, 0xC2, 0xC3,
    0xC5, 0xC6, 0xC7,
    0xC9, 0xCA, 0xCB,
    0xCD, 0xCE, 0xCF,
})


def resolve_default_static_audio_dir() -> str:
    """Resolve the frontend static audio directory (dev public/ with Nuxt .output fallback)."""
    repo_root = os.path.abspath(os.path.join(os.path.dirname(__file__), "../.."))
    primary = os.path.join(repo_root, "frontend", "public", "audio")
    if os.path.isdir(primary):
        return primary
    built_fallback = os.path.join(repo_root, "frontend", ".output", "public", "audio")
    if os.path.isdir(built_fallback):
        return built_fallback
    return primary


def _read_exact(stream: BinaryIO, size: int) -> bytes:
    data = stream.read(size)
    if len(data) != size:
        raise ValueError("Could not decode image pixels.")
    return data


def _probe_png_stream(stream: BinaryIO, total_size: int) -> Tuple[int, int]:
    if total_size < 29 or _read_exact(stream, 8) != b"\x89PNG\r\n\x1a\n":
        raise ValueError("Invalid PNG file header.")
    ihdr_len_bytes = _read_exact(stream, 4)
    ihdr_type = _read_exact(stream, 4)
    ihdr_len = struct.unpack(">I", ihdr_len_bytes)[0]
    if ihdr_type != b"IHDR" or ihdr_len != 13:
        raise ValueError("Invalid PNG IHDR chunk.")
    ihdr = _read_exact(stream, 13)
    width, height, bit_depth, color_type, compression, filter_method, interlace = struct.unpack(">IIBBBBB", ihdr)
    if (
        width <= 0
        or height <= 0
        or bit_depth not in {1, 2, 4, 8, 16}
        or color_type not in {0, 2, 3, 4, 6}
        or compression != 0
        or filter_method != 0
        or interlace not in {0, 1}
    ):
        raise ValueError("Invalid PNG image dimensions or header.")
    return width, height


def _parse_exif_orientation(payload: bytes) -> Optional[int]:
    if not payload.startswith(b"Exif\x00\x00") or len(payload) < 14:
        return None
    tiff = payload[6:]
    byte_order = tiff[:2]
    if byte_order == b"II":
        endian = "<"
    elif byte_order == b"MM":
        endian = ">"
    else:
        return None
    magic, ifd_offset = struct.unpack(f"{endian}HI", tiff[2:8])
    if magic != 42 or ifd_offset < 8 or ifd_offset + 2 > len(tiff):
        return None
    entry_count = struct.unpack(f"{endian}H", tiff[ifd_offset : ifd_offset + 2])[0]
    cursor = ifd_offset + 2
    for _ in range(entry_count):
        if cursor + 12 > len(tiff):
            break
        tag, field_type, count = struct.unpack(f"{endian}HHI", tiff[cursor : cursor + 8])
        if tag == 0x0112 and field_type == 3 and count >= 1:
            return struct.unpack(f"{endian}H", tiff[cursor + 8 : cursor + 10])[0]
        cursor += 12
    return None


def _probe_jpeg_stream(stream: BinaryIO, total_size: int) -> Tuple[int, int]:
    if total_size < 4 or _read_exact(stream, 3) != b"\xff\xd8\xff":
        raise ValueError("Invalid JPEG file header.")
    stream.seek(2)

    width = 0
    height = 0
    exif_orientation: Optional[int] = None

    while stream.tell() < total_size:
        b = stream.read(1)
        if not b:
            break
        if b[0] != 0xFF:
            continue
        marker_b = stream.read(1)
        while marker_b == b"\xff":
            marker_b = stream.read(1)
        if not marker_b:
            break
        marker = marker_b[0]
        if marker == 0x00 or marker == 0xD9 or marker == 0xDA:
            break
        if marker == 0x01 or (0xD0 <= marker <= 0xD8):
            continue
        len_bytes = stream.read(2)
        if len(len_bytes) != 2:
            raise ValueError("Could not decode image pixels.")
        seg_len = struct.unpack(">H", len_bytes)[0]
        payload_len = seg_len - 2
        pos = stream.tell()
        if seg_len < 2 or pos + payload_len > total_size:
            raise ValueError("Could not decode image pixels.")

        if marker == 0xE1 and exif_orientation is None and payload_len >= 6:
            payload = _read_exact(stream, payload_len)
            exif_orientation = _parse_exif_orientation(payload)
        elif marker in _JPEG_SOF_MARKERS:
            if payload_len < 5:
                raise ValueError("Could not decode image pixels.")
            sof_head = _read_exact(stream, 5)
            _, h, w = struct.unpack(">BHH", sof_head)
            width, height = w, h
            if payload_len > 5:
                stream.seek(pos + payload_len)
        else:
            stream.seek(pos + payload_len)

    if width <= 0 or height <= 0:
        raise ValueError("Could not decode image pixels.")
    if exif_orientation in (5, 6, 7, 8):
        return height, width
    return width, height


def _probe_webp_stream(stream: BinaryIO, total_size: int) -> Tuple[int, int]:
    if total_size < 12:
        raise ValueError("Invalid WebP file header.")
    riff_header = _read_exact(stream, 12)
    if riff_header[:4] != b"RIFF" or riff_header[8:12] != b"WEBP":
        raise ValueError("Invalid WebP file header.")

    width = 0
    height = 0

    while stream.tell() + 8 <= total_size:
        chunk_header = _read_exact(stream, 8)
        chunk_id = chunk_header[:4]
        chunk_size = struct.unpack("<I", chunk_header[4:8])[0]
        data_start = stream.tell()
        if chunk_size > total_size - data_start:
            raise ValueError("Could not decode image pixels.")

        if chunk_id in (b"ANIM", b"ANMF"):
            raise ValueError("Animated WebP images are not supported. Use PNG, JPG, or static WebP.")
        if chunk_id == b"VP8X":
            if chunk_size < 10:
                raise ValueError("Could not decode image pixels.")
            payload = _read_exact(stream, 10)
            if (payload[0] & 0x02) != 0:
                raise ValueError("Animated WebP images are not supported. Use PNG, JPG, or static WebP.")
            width = int.from_bytes(payload[4:7], "little") + 1
            height = int.from_bytes(payload[7:10], "little") + 1
        elif chunk_id == b"VP8 " and width == 0:
            if chunk_size < 10:
                raise ValueError("Could not decode image pixels.")
            payload = _read_exact(stream, 10)
            if (payload[0] & 0x01) != 0 or payload[3:6] != b"\x9d\x01\x2a":
                raise ValueError("Could not decode image pixels.")
            raw_w, raw_h = struct.unpack("<HH", payload[6:10])
            width = raw_w & 0x3FFF
            height = raw_h & 0x3FFF
        elif chunk_id == b"VP8L" and width == 0:
            if chunk_size < 5:
                raise ValueError("Could not decode image pixels.")
            payload = _read_exact(stream, 5)
            if payload[0] != 0x2F:
                raise ValueError("Could not decode image pixels.")
            bits = struct.unpack("<I", payload[1:5])[0]
            width = (bits & 0x3FFF) + 1
            height = ((bits >> 14) & 0x3FFF) + 1

        next_pos = data_start + chunk_size + (chunk_size & 1)
        if next_pos <= data_start:
            break
        stream.seek(min(total_size, next_pos))

    if width <= 0 or height <= 0:
        raise ValueError("Image must have positive dimensions.")
    return width, height


def _probe_static_image_stream(stream: BinaryIO, total_size: int, ext: str) -> Tuple[int, int, str]:
    norm_ext = ext.lower()
    if norm_ext not in ALLOWED_IMAGE_EXTENSIONS:
        raise ValueError(
            f"Unsupported image format '{ext}'. Supported formats: {', '.join(sorted(ALLOWED_IMAGE_EXTENSIONS))}"
        )
    if total_size <= 0:
        raise ValueError("Image file is empty.")
    if total_size > MAX_IMAGE_FILE_BYTES:
        raise ValueError("Image file exceeds the 20 MB limit.")

    if norm_ext == ".png":
        width, height = _probe_png_stream(stream, total_size)
    elif norm_ext in (".jpg", ".jpeg"):
        width, height = _probe_jpeg_stream(stream, total_size)
    else:
        width, height = _probe_webp_stream(stream, total_size)

    return width, height, _EXTENSION_TO_MIME[norm_ext]


def probe_static_image_bytes(content_bytes: bytes, ext: str) -> Tuple[int, int, str]:
    """
    Validate static PNG, JPG/JPEG, or WebP bytes and extract natural dimensions
    from headers/chunks in pure Python without importing OpenCV or NumPy.
    """
    stream = io.BytesIO(content_bytes)
    return _probe_static_image_stream(stream, len(content_bytes), ext)


def probe_static_image_file(file_path: str, ext: Optional[str] = None) -> Tuple[int, int, str]:
    """
    Validate static PNG, JPG/JPEG, or WebP file on disk using seek-based header probing
    without loading pixel arrays or OpenCV/NumPy into memory.
    """
    resolved_ext = ext if ext is not None else os.path.splitext(file_path)[1]
    file_size = os.path.getsize(file_path)
    with open(file_path, "rb") as f:
        return _probe_static_image_stream(f, file_size, resolved_ext)


@dataclass(frozen=True)
class ResolvedMediaAsset:
    """Resolved workspace library or static preset asset ready for render staging."""

    kind: MediaKind
    filename: str
    local_path: str
    source: Literal["library", "static_preset"]
    width: Optional[int] = None
    height: Optional[int] = None
    mime_type: Optional[str] = None


def reconcile_image_layer(item: Dict[str, Any], asset: ResolvedMediaAsset) -> Dict[str, Any]:
    """Reconcile a timeline image item's proportions against actual probed image dimensions."""
    item_copy = dict(item)
    actual_w = asset.width or 0
    actual_h = asset.height or 0
    if actual_w > 0 and actual_h > 0 and (
        actual_w != item_copy.get("naturalWidth")
        or actual_h != item_copy.get("naturalHeight")
    ):
        raw_crop = item_copy.get("crop")
        crop = raw_crop if isinstance(raw_crop, dict) else None
        cw = float(crop.get("width", 1.0)) if crop else 1.0
        ch = float(crop.get("height", 1.0)) if crop else 1.0
        cw = cw if 0.0 < cw <= 1.0 else 1.0
        ch = ch if 0.0 < ch <= 1.0 else 1.0
        aspect = (actual_w * cw) / (actual_h * ch)
        cur_width = item_copy.get("width")
        if (
            isinstance(cur_width, (int, float))
            and not isinstance(cur_width, bool)
            and cur_width > 0
            and aspect > 0
        ):
            item_copy["height"] = round(float(cur_width) / aspect)
        item_copy["naturalWidth"] = actual_w
        item_copy["naturalHeight"] = actual_h
    return item_copy


@dataclass(frozen=True)
class _LibraryKindSpec:
    kind: MediaKind
    root_dir: str
    catalog_path: str
    url_prefix: str
    allowed_extensions: FrozenSet[str]
    default_stem: str


class WorkspaceMediaLibrary:
    """
    Deep leaf module managing workspace Audio Library and Image Library catalogs,
    pure-stdlib image probing, stat-cached catalogs/dimensions, symlink-confined asset
    resolution, and 2-phase unlocked safe deletion.
    """

    _IMAGE_DIMS_CACHE_MAX_SIZE = 1024

    def __init__(
        self,
        output_dir: str = "temp_assets",
        *,
        audio_dir: Optional[str] = None,
        image_dir: Optional[str] = None,
        static_audio_dir: Optional[str] = None,
        ensure_dirs: bool = True,
    ):
        self.output_dir = output_dir
        self.audio_dir = os.path.abspath(
            audio_dir if audio_dir is not None else os.path.join(output_dir, "audio_library")
        )
        self.image_dir = os.path.abspath(
            image_dir if image_dir is not None else os.path.join(output_dir, "image_library")
        )
        self.static_audio_dir = (
            os.path.abspath(static_audio_dir)
            if static_audio_dir
            else resolve_default_static_audio_dir()
        )
        self._specs: Dict[MediaKind, _LibraryKindSpec] = {
            "audio": _LibraryKindSpec(
                kind="audio",
                root_dir=self.audio_dir,
                catalog_path=os.path.join(self.audio_dir, "audio_library.json"),
                url_prefix="/assets/audio_library/",
                allowed_extensions=ALLOWED_AUDIO_EXTENSIONS,
                default_stem="audio",
            ),
            "image": _LibraryKindSpec(
                kind="image",
                root_dir=self.image_dir,
                catalog_path=os.path.join(self.image_dir, "image_library.json"),
                url_prefix="/assets/image_library/",
                allowed_extensions=ALLOWED_IMAGE_EXTENSIONS,
                default_stem="image",
            ),
        }
        self._locks: Dict[MediaKind, threading.Lock] = {
            "audio": threading.Lock(),
            "image": threading.Lock(),
        }
        self._catalog_cache: Dict[MediaKind, Tuple[Optional[Tuple[int, int]], List[Dict[str, Any]]]] = {}
        self._dims_lock = threading.Lock()
        self._image_dims_cache: OrderedDict[Tuple[str, int, int], Tuple[int, int, str]] = OrderedDict()

        if ensure_dirs:
            os.makedirs(self.audio_dir, exist_ok=True)
            os.makedirs(self.image_dir, exist_ok=True)

    def _get_spec(self, kind: MediaKind) -> _LibraryKindSpec:
        spec = self._specs.get(kind)
        if spec is None:
            raise ValueError(f"Unsupported media library kind '{kind}'")
        return spec

    @staticmethod
    def _sanitize_filename(filename: str, default_stem: str) -> str:
        base, ext = os.path.splitext(os.path.basename(filename))
        ext = ext.lower()
        clean_base = re.sub(r"[^\w\s.-]", "_", base).strip()
        clean_base = re.sub(r"\s+", "_", clean_base)
        clean_base = re.sub(r"_+", "_", clean_base).strip("_.")[:60]
        if not clean_base:
            clean_base = default_stem
        return f"{clean_base}{ext}"

    @staticmethod
    def _resolve_confined_existing_file(root_dir: str, rel_filename: str) -> Optional[str]:
        base_dir = os.path.abspath(root_dir)
        filename = os.path.basename(rel_filename)
        if not rel_filename or filename != rel_filename or filename in {".", ".."}:
            return None
        local_path = os.path.abspath(os.path.join(base_dir, filename))
        if (
            os.path.commonpath([base_dir, local_path]) != base_dir
            or not os.path.isfile(local_path)
        ):
            return None
        real_root = os.path.realpath(base_dir)
        real_local = os.path.realpath(local_path)
        if os.path.commonpath([real_root, real_local]) != real_root:
            return None
        return real_local

    @staticmethod
    def _resolve_safe_write_path(root_dir: str, filename: str) -> str:
        base_dir = os.path.abspath(root_dir)
        resolved = os.path.abspath(os.path.join(base_dir, os.path.basename(filename)))
        if os.path.commonpath([base_dir, resolved]) != base_dir:
            raise ValueError("Invalid media filename path")
        real_root = os.path.realpath(base_dir)
        if os.path.lexists(resolved):
            real_resolved = os.path.realpath(resolved)
            if os.path.commonpath([real_root, real_resolved]) != real_root:
                raise ValueError("Invalid media filename symlink target")
        return resolved

    def _read_catalog_unlocked(self, spec: _LibraryKindSpec) -> List[Dict[str, Any]]:
        try:
            st = os.stat(spec.catalog_path)
            sig = (st.st_mtime_ns, st.st_size)
        except OSError:
            self._catalog_cache.pop(spec.kind, None)
            return []

        cached = self._catalog_cache.get(spec.kind)
        if cached is not None and cached[0] == sig:
            return [dict(item) for item in cached[1]]

        try:
            with open(spec.catalog_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            parsed = [dict(i) for i in data if isinstance(i, dict)] if isinstance(data, list) else []
        except Exception:
            parsed = []

        self._catalog_cache[spec.kind] = (sig, [dict(item) for item in parsed])
        return parsed

    def _write_catalog_unlocked(self, spec: _LibraryKindSpec, items: List[Dict[str, Any]]) -> None:
        os.makedirs(spec.root_dir, exist_ok=True)
        tmp_path = f"{spec.catalog_path}.tmp.{uuid.uuid4().hex}"
        snapshot = [dict(item) for item in items]
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(snapshot, f, indent=2)
        os.replace(tmp_path, spec.catalog_path)
        try:
            st = os.stat(spec.catalog_path)
            self._catalog_cache[spec.kind] = ((st.st_mtime_ns, st.st_size), snapshot)
        except OSError:
            self._catalog_cache.pop(spec.kind, None)

    def _get_cached_image_dims(self, real_path: str, ext: str) -> Tuple[int, int, str]:
        st = os.stat(real_path)
        cache_key = (real_path, st.st_mtime_ns, st.st_size)
        with self._dims_lock:
            cached = self._image_dims_cache.get(cache_key)
            if cached is not None:
                self._image_dims_cache.move_to_end(cache_key)
                return cached

        dims = probe_static_image_file(real_path, ext=ext)
        with self._dims_lock:
            self._image_dims_cache[cache_key] = dims
            self._image_dims_cache.move_to_end(cache_key)
            while len(self._image_dims_cache) > self._IMAGE_DIMS_CACHE_MAX_SIZE:
                self._image_dims_cache.popitem(last=False)
        return dims

    def _evict_image_dims_cache(self, path: str) -> None:
        real_target = os.path.realpath(path)
        with self._dims_lock:
            stale = [k for k in self._image_dims_cache if k[0] == real_target]
            for key in stale:
                del self._image_dims_cache[key]

    def list_items(self, kind: MediaKind) -> List[Dict[str, Any]]:
        """List catalog items for the requested media kind sorted newest first."""
        spec = self._get_spec(kind)
        with self._locks[kind]:
            items = self._read_catalog_unlocked(spec)
            return sorted(items, key=lambda x: x.get("created_at", 0), reverse=True)

    @staticmethod
    def _build_catalog_item(
        spec: _LibraryKindSpec,
        *,
        item_id: str,
        display_name: str,
        filename: str,
        size: int,
        sha256_hash: str,
        created_at: float,
        updated_at: float,
        duration: float,
        probed_dims: Optional[Tuple[int, int, str]],
    ) -> Dict[str, Any]:
        entry: Dict[str, Any] = {
            "id": item_id,
            "name": display_name,
            "filename": filename,
            "url": f"{spec.url_prefix}{filename}",
            "size": size,
            "sha256": sha256_hash,
            "created_at": created_at,
            "updated_at": updated_at,
        }
        if spec.kind == "audio":
            entry["duration"] = duration
        elif probed_dims is not None:
            entry["width"] = probed_dims[0]
            entry["height"] = probed_dims[1]
            entry["mime_type"] = probed_dims[2]
        return entry

    def save_item(
        self,
        kind: MediaKind,
        filename: str,
        content_bytes: bytes,
        *,
        duration: float = 0.0,
        on_duplicate: DuplicateHandlingMode = "prompt",
    ) -> Dict[str, Any]:
        """Validate, deduplicate, persist bytes, and update catalog atomically."""
        spec = self._get_spec(kind)
        if on_duplicate not in ("prompt", "use_existing", "replace"):
            raise ValueError(f"Unsupported on_duplicate mode '{on_duplicate}'")

        _, ext = os.path.splitext(filename)
        if kind == "audio":
            if ext.lower() not in spec.allowed_extensions:
                raise ValueError(
                    f"Unsupported audio format '{ext}'. Supported formats: {', '.join(sorted(spec.allowed_extensions))}"
                )
            probed_dims: Optional[Tuple[int, int, str]] = None
        else:
            probed_dims = probe_static_image_bytes(content_bytes, ext)

        sha256_hash = hashlib.sha256(content_bytes).hexdigest()
        safe_filename = self._sanitize_filename(filename, spec.default_stem)
        display_name = os.path.basename(filename) or safe_filename
        stored_name = filename if kind == "audio" else display_name

        with self._locks[kind]:
            items = self._read_catalog_unlocked(spec)
            existing_idx = next(
                (
                    idx
                    for idx, item in enumerate(items)
                    if str(item.get("filename", "")).lower() == safe_filename.lower()
                    or str(item.get("name", "")).lower() == display_name.lower()
                    or item.get("sha256") == sha256_hash
                ),
                None,
            )

            if existing_idx is not None:
                existing_item = items[existing_idx]
                if on_duplicate == "prompt":
                    return {"status": "duplicate", "item": existing_item}
                if on_duplicate == "use_existing":
                    return {"status": "existing", "item": existing_item}

                target_filename = str(existing_item.get("filename") or safe_filename)
                os.makedirs(spec.root_dir, exist_ok=True)
                file_path = self._resolve_safe_write_path(spec.root_dir, target_filename)
                with open(file_path, "wb") as f:
                    f.write(content_bytes)
                if kind == "image":
                    self._evict_image_dims_cache(file_path)
                now = time.time()
                updated_item = {
                    **existing_item,
                    **self._build_catalog_item(
                        spec,
                        item_id=str(existing_item.get("id") or ""),
                        display_name=stored_name,
                        filename=target_filename,
                        size=len(content_bytes),
                        sha256_hash=sha256_hash,
                        created_at=float(existing_item.get("created_at") or now),
                        updated_at=now,
                        duration=float(duration or existing_item.get("duration") or 0.0),
                        probed_dims=probed_dims,
                    ),
                }
                items[existing_idx] = updated_item
                self._write_catalog_unlocked(spec, items)
                return {"status": "replaced", "item": updated_item}

            item_id = uuid.uuid4().hex[:12]
            os.makedirs(spec.root_dir, exist_ok=True)
            file_path = self._resolve_safe_write_path(spec.root_dir, safe_filename)
            if os.path.lexists(file_path):
                base_part, ext_part = os.path.splitext(safe_filename)
                safe_filename = f"{base_part}_{item_id[:6]}{ext_part}"
                file_path = self._resolve_safe_write_path(spec.root_dir, safe_filename)

            with open(file_path, "wb") as f:
                f.write(content_bytes)

            now = time.time()
            new_item = self._build_catalog_item(
                spec,
                item_id=item_id,
                display_name=stored_name,
                filename=safe_filename,
                size=len(content_bytes),
                sha256_hash=sha256_hash,
                created_at=now,
                updated_at=now,
                duration=float(duration or 0.0),
                probed_dims=probed_dims,
            )
            items.append(new_item)
            self._write_catalog_unlocked(spec, items)
            return {"status": "created", "item": new_item}

    def delete_item(
        self,
        kind: MediaKind,
        item_id: str,
        *,
        is_referenced: Optional[AssetReferencePredicate] = None,
    ) -> Dict[str, Any]:
        """
        Delete a catalog entry and safely clean up its disk file using 2-phase unlocked checking
        so external reference scans never block concurrent saves or risk lock inversions.
        """
        spec = self._get_spec(kind)
        with self._locks[kind]:
            items = self._read_catalog_unlocked(spec)
            target_item = next((i for i in items if i.get("id") == item_id), None)
            if not target_item:
                label = "Audio" if kind == "audio" else "Image"
                raise FileNotFoundError(f"{label} library item '{item_id}' not found")

            remaining = [i for i in items if i.get("id") != item_id]
            self._write_catalog_unlocked(spec, remaining)

            filename = str(target_item.get("filename") or "")
            url = str(target_item.get("url") or f"{spec.url_prefix}{filename}")
            still_in_catalog = bool(filename and any(i.get("filename") == filename for i in remaining))

        referenced_by_clips = False
        if not still_in_catalog and filename and is_referenced is not None:
            referenced_by_clips = bool(is_referenced(kind, filename, url))

        with self._locks[kind]:
            current_items = self._read_catalog_unlocked(spec)
            still_in_catalog_now = bool(filename and any(i.get("filename") == filename for i in current_items))
            file_retained = still_in_catalog or still_in_catalog_now or referenced_by_clips

            if not file_retained and filename:
                resolved = self._resolve_confined_existing_file(spec.root_dir, filename)
                if resolved is not None:
                    try:
                        os.remove(resolved)
                        if kind == "image":
                            self._evict_image_dims_cache(resolved)
                    except OSError:
                        pass

        return {
            "status": "deleted",
            "id": item_id,
            "file_retained": file_retained,
        }

    def resolve_asset(
        self,
        kind: MediaKind,
        raw_src: Optional[str],
        *,
        allow_static_presets: bool = False,
    ) -> Optional[ResolvedMediaAsset]:
        """
        Resolve a library URL or static audio preset path safely against directory traversal
        and symlink escape, attaching stat-cached natural dimensions for image assets.
        """
        if not raw_src:
            return None
        src = str(raw_src).strip()
        if not src:
            return None

        spec = self._get_spec(kind)
        candidate: Optional[Tuple[str, str, Literal["library", "static_preset"]]] = None

        if kind == "audio" and allow_static_presets and src.startswith("/audio/"):
            rel_part = src[len("/audio/") :].split("?", 1)[0].split("#", 1)[0]
            resolved = self._resolve_confined_existing_file(self.static_audio_dir, rel_part)
            if resolved is not None:
                candidate = (os.path.basename(rel_part), resolved, "static_preset")
        else:
            idx = src.find(spec.url_prefix)
            if idx >= 0:
                rel_part = src[idx + len(spec.url_prefix) :].split("?", 1)[0].split("#", 1)[0]
                resolved = self._resolve_confined_existing_file(spec.root_dir, rel_part)
                if resolved is not None:
                    candidate = (os.path.basename(rel_part), resolved, "library")

        if candidate is None:
            return None

        filename, real_local_path, source = candidate
        if kind == "audio":
            return ResolvedMediaAsset(
                kind="audio",
                filename=filename,
                local_path=real_local_path,
                source=source,
            )

        _, ext = os.path.splitext(filename)
        try:
            width, height, mime_type = self._get_cached_image_dims(real_local_path, ext)
        except (ValueError, OSError) as exc:
            print(
                f"[media-library] Warning: Invalid or unreadable library image '{filename}': {exc}",
                flush=True,
            )
            return None

        return ResolvedMediaAsset(
            kind="image",
            filename=filename,
            local_path=real_local_path,
            source=source,
            width=width,
            height=height,
            mime_type=mime_type,
        )
