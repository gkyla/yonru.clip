import hashlib
import json
import os
import re
import struct
import threading
import time
import uuid
from abc import ABC, abstractmethod
from typing import Any, Dict, List, Literal, Optional, Tuple

from core.clip_session_store import ClipSessionStore

ALLOWED_IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp"}
MAX_IMAGE_FILE_BYTES = 20 * 1024 * 1024
DuplicateHandlingMode = Literal["prompt", "use_existing", "replace"]

_EXTENSION_TO_MIME = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
}


def probe_static_image_bytes(content_bytes: bytes, ext: str) -> Tuple[int, int, str]:
    """
    Validate static PNG, JPG/JPEG, or WebP image bytes against size, signature,
    animation flags, and pixel decoding, returning (width, height, mime_type).
    """
    norm_ext = ext.lower()
    if norm_ext not in ALLOWED_IMAGE_EXTENSIONS:
        raise ValueError(
            f"Unsupported image format '{ext}'. Supported formats: {', '.join(sorted(ALLOWED_IMAGE_EXTENSIONS))}"
        )
    if not content_bytes:
        raise ValueError("Image file is empty.")
    if len(content_bytes) > MAX_IMAGE_FILE_BYTES:
        raise ValueError("Image file exceeds the 20 MB limit.")

    if norm_ext == ".png":
        if not content_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
            raise ValueError("Invalid PNG file header.")
    elif norm_ext in (".jpg", ".jpeg"):
        if not content_bytes.startswith(b"\xff\xd8\xff"):
            raise ValueError("Invalid JPEG file header.")
    elif norm_ext == ".webp":
        if (
            len(content_bytes) < 12
            or content_bytes[:4] != b"RIFF"
            or content_bytes[8:12] != b"WEBP"
        ):
            raise ValueError("Invalid WebP file header.")
        offset = 12
        total_len = len(content_bytes)
        while offset + 8 <= total_len:
            chunk_id = content_bytes[offset : offset + 4]
            chunk_size = struct.unpack("<I", content_bytes[offset + 4 : offset + 8])[0]
            if chunk_id in (b"ANIM", b"ANMF"):
                raise ValueError("Animated WebP images are not supported. Use PNG, JPG, or static WebP.")
            if chunk_id == b"VP8X" and chunk_size >= 4 and offset + 12 <= total_len:
                vp8x_flags = content_bytes[offset + 8]
                if (vp8x_flags & 0x02) != 0:
                    raise ValueError("Animated WebP images are not supported. Use PNG, JPG, or static WebP.")
            step = 8 + chunk_size + (chunk_size & 1)
            if step <= 8:
                break
            offset += step

    import cv2
    import numpy as np

    buf = np.frombuffer(content_bytes, dtype=np.uint8)
    decoded = cv2.imdecode(buf, cv2.IMREAD_COLOR)
    if decoded is None or decoded.ndim < 2:
        raise ValueError("Could not decode image pixels.")
    height, width = int(decoded.shape[0]), int(decoded.shape[1])
    if width <= 0 or height <= 0:
        raise ValueError("Image must have positive dimensions.")

    return width, height, _EXTENSION_TO_MIME[norm_ext]


class ImageLibraryStore(ABC):
    """Abstract port for workspace-wide Image Library storage."""

    @abstractmethod
    def list_items(self) -> List[Dict[str, Any]]:
        pass

    @abstractmethod
    def save_item(
        self,
        filename: str,
        content_bytes: bytes,
        on_duplicate: DuplicateHandlingMode = "prompt",
    ) -> Dict[str, Any]:
        pass

    @abstractmethod
    def delete_item(self, item_id: str) -> Dict[str, Any]:
        pass


class ImageLibraryRepository(ImageLibraryStore):
    """
    Deep module managing workspace-wide persistent static image assets in
    temp_assets/image_library/ and image_library.json catalog.
    """

    def __init__(
        self,
        output_dir: str = "temp_assets",
        clip_session_store: Optional[ClipSessionStore] = None,
    ):
        self.output_dir = output_dir
        self.image_dir = os.path.abspath(os.path.join(output_dir, "image_library"))
        self.catalog_path = os.path.join(self.image_dir, "image_library.json")
        self.clip_session_store = clip_session_store
        self._lock = threading.Lock()
        os.makedirs(self.image_dir, exist_ok=True)

    def _sanitize_filename(self, filename: str) -> str:
        base, ext = os.path.splitext(os.path.basename(filename))
        ext = ext.lower()
        clean_base = re.sub(r"[^\w\s.-]", "_", base).strip()
        clean_base = re.sub(r"\s+", "_", clean_base)
        clean_base = re.sub(r"_+", "_", clean_base).strip("_.")[:60]
        if not clean_base:
            clean_base = "image"
        return f"{clean_base}{ext}"

    def _resolve_safe_image_path(self, filename: str) -> str:
        base_dir = os.path.abspath(self.image_dir)
        resolved = os.path.abspath(os.path.join(base_dir, os.path.basename(filename)))
        if os.path.commonpath([base_dir, resolved]) != base_dir:
            raise ValueError("Invalid image filename path")
        return resolved

    def _read_catalog(self) -> List[Dict[str, Any]]:
        if not os.path.isfile(self.catalog_path):
            return []
        try:
            with open(self.catalog_path, "r", encoding="utf-8") as f:
                data = json.load(f)
                return data if isinstance(data, list) else []
        except Exception:
            return []

    def _write_catalog(self, items: List[Dict[str, Any]]) -> None:
        os.makedirs(self.image_dir, exist_ok=True)
        tmp_path = f"{self.catalog_path}.tmp"
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(items, f, indent=2)
        os.replace(tmp_path, self.catalog_path)

    def list_items(self) -> List[Dict[str, Any]]:
        with self._lock:
            items = self._read_catalog()
            return sorted(items, key=lambda x: x.get("created_at", 0), reverse=True)

    def save_item(
        self,
        filename: str,
        content_bytes: bytes,
        on_duplicate: DuplicateHandlingMode = "prompt",
    ) -> Dict[str, Any]:
        if on_duplicate not in ("prompt", "use_existing", "replace"):
            raise ValueError(f"Unsupported on_duplicate mode '{on_duplicate}'")

        _, ext = os.path.splitext(filename)
        width, height, mime_type = probe_static_image_bytes(content_bytes, ext)
        sha256_hash = hashlib.sha256(content_bytes).hexdigest()

        with self._lock:
            items = self._read_catalog()
            safe_filename = self._sanitize_filename(filename)
            display_name = os.path.basename(filename) or safe_filename

            existing_idx = next(
                (
                    idx
                    for idx, item in enumerate(items)
                    if item.get("filename", "").lower() == safe_filename.lower()
                    or item.get("name", "").lower() == display_name.lower()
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

                target_filename = existing_item.get("filename") or safe_filename
                file_path = self._resolve_safe_image_path(target_filename)
                with open(file_path, "wb") as f:
                    f.write(content_bytes)
                now = time.time()
                updated_item = {
                    **existing_item,
                    "name": display_name,
                    "filename": target_filename,
                    "url": f"/assets/image_library/{target_filename}",
                    "width": width,
                    "height": height,
                    "mime_type": mime_type,
                    "size": len(content_bytes),
                    "sha256": sha256_hash,
                    "updated_at": now,
                }
                items[existing_idx] = updated_item
                self._write_catalog(items)
                return {"status": "replaced", "item": updated_item}

            item_id = uuid.uuid4().hex[:12]
            file_path = self._resolve_safe_image_path(safe_filename)
            if os.path.isfile(file_path):
                base_part, ext_part = os.path.splitext(safe_filename)
                safe_filename = f"{base_part}_{item_id[:6]}{ext_part}"
                file_path = self._resolve_safe_image_path(safe_filename)

            with open(file_path, "wb") as f:
                f.write(content_bytes)

            now = time.time()
            new_item = {
                "id": item_id,
                "name": os.path.basename(filename) or safe_filename,
                "filename": safe_filename,
                "url": f"/assets/image_library/{safe_filename}",
                "width": width,
                "height": height,
                "mime_type": mime_type,
                "size": len(content_bytes),
                "sha256": sha256_hash,
                "created_at": now,
                "updated_at": now,
            }
            items.append(new_item)
            self._write_catalog(items)
            return {"status": "created", "item": new_item}

    def delete_item(self, item_id: str) -> Dict[str, Any]:
        with self._lock:
            items = self._read_catalog()
            target_item = next((i for i in items if i.get("id") == item_id), None)
            if not target_item:
                raise FileNotFoundError(f"Image library item '{item_id}' not found")

            remaining = [i for i in items if i.get("id") != item_id]
            self._write_catalog(remaining)

            filename = target_item.get("filename", "")
            url = target_item.get("url", f"/assets/image_library/{filename}")

            still_in_catalog = any(
                i.get("filename") == filename for i in remaining
            )
            referenced_by_clips = (
                self.clip_session_store.is_image_asset_referenced(filename, url)
                if self.clip_session_store is not None
                else False
            )
            file_retained = still_in_catalog or referenced_by_clips

            if not file_retained and filename:
                file_path = self._resolve_safe_image_path(filename)
                if os.path.isfile(file_path):
                    try:
                        os.remove(file_path)
                    except OSError:
                        pass

            return {
                "status": "deleted",
                "id": item_id,
                "file_retained": file_retained,
            }
