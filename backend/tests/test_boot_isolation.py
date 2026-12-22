import json
import os
import subprocess
import sys

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))


def _run_clean_python(code: str) -> str:
    """Execute Python snippet in a clean subprocess under backend/ and return stdout."""
    proc = subprocess.run(
        [sys.executable, "-c", code],
        cwd=BACKEND_DIR,
        capture_output=True,
        text=True,
        check=True,
    )
    return proc.stdout.strip()


def _import_and_probe_modules(code: str, targets: tuple[str, ...]) -> list[str]:
    """Run import statements in an isolated interpreter and return loaded target module names."""
    probe = (
        f"{code}\n"
        "import json, sys\n"
        f"targets = {targets!r}\n"
        "loaded = [name for name in targets if name in sys.modules]\n"
        "print(json.dumps(loaded))\n"
    )
    return json.loads(_run_clean_python(probe))


def test_vision_and_image_modules_import_without_heavy_libraries():
    loaded = _import_and_probe_modules(
        "\n".join(
            [
                "from core.face_tracker import FaceTracker",
                "import core.face_detector_seam",
                "import core.frame_source",
                "from core.scene_detector_seam import OpenCVSceneDetector",
                "import core.media_library",
                "from core.media_library import probe_static_image_bytes",
                "import struct",
                "FaceTracker()",
                "OpenCVSceneDetector()",
                "ihdr = struct.pack('>IIBBBBB', 16, 12, 8, 6, 0, 0, 0)",
                "png = b'\\x89PNG\\r\\n\\x1a\\n' + struct.pack('>I', 13) + b'IHDR' + ihdr + struct.pack('>I', 0)",
                "assert probe_static_image_bytes(png, '.png') == (16, 12, 'image/png')",
            ]
        ),
        ("mediapipe", "matplotlib", "cv2", "numpy"),
    )
    assert loaded == []


def test_genai_and_hook_discovery_import_without_google_genai():
    loaded = _import_and_probe_modules(
        "\n".join(
            [
                "import core.genai_client as genai_client",
                "import core.hook_discovery_engine",
                "genai_client.GeminiGenAIClient(api_key='key1')",
            ]
        ),
        ("google.genai", "google.genai.types"),
    )
    assert loaded == []

    schema_identity_ok = _run_clean_python(
        "\n".join(
            [
                "import core.genai_client as genai_client",
                "s1 = genai_client.get_hook_discovery_response_schema()",
                "s2 = genai_client.HOOK_DISCOVERY_RESPONSE_SCHEMA",
                "print('ok' if s1 is s2 else 'mismatch')",
            ]
        )
    )
    assert schema_identity_ok == "ok"


def test_system_repository_health_check_does_not_import_google_genai():
    output = _run_clean_python(
        "\n".join(
            [
                "import json, sys",
                "from core.config_store import InMemoryConfigStore",
                "from core.system_repository import SystemRepository",
                "health = SystemRepository(config_store=InMemoryConfigStore()).check_system_health()",
                "print(json.dumps({'status': health['python_env']['status'], 'loaded': 'google.genai' in sys.modules}))",
            ]
        )
    )
    payload = json.loads(output)
    assert payload == {"status": "OK", "loaded": False}


def test_youtube_client_imports_without_yt_dlp():
    loaded = _import_and_probe_modules(
        "\n".join(
            [
                "from core.youtube_client import YouTubeClient",
                "client = YouTubeClient()",
                "assert client.extract_video_id('https://www.youtube.com/watch?v=abc123def45') == 'abc123def45'",
            ]
        ),
        ("yt_dlp",),
    )
    assert loaded == []


def test_import_main_loads_no_heavy_adapters():
    loaded = _import_and_probe_modules(
        "import main",
        (
            "mediapipe",
            "matplotlib",
            "cv2",
            "numpy",
            "google.genai",
            "yt_dlp",
            "faster_whisper",
            "ctranslate2",
        ),
    )
    assert loaded == []


def test_main_lifespan_closes_face_tracker_and_isolates_cleanup_failures():
    from unittest.mock import MagicMock, patch
    from fastapi.testclient import TestClient
    import main

    mock_render_engine = MagicMock()
    mock_transcriber = MagicMock()
    mock_face_tracker = MagicMock()

    with patch.object(main, "render_engine", mock_render_engine), patch.object(
        main, "speech_transcriber", mock_transcriber
    ), patch.object(main, "face_tracker", mock_face_tracker):
        with TestClient(main.app):
            pass

    mock_render_engine.terminate_all.assert_called_once()
    mock_transcriber.unload_all.assert_called_once()
    mock_face_tracker.close.assert_called_once()

    mock_render_engine = MagicMock()
    mock_render_engine.terminate_all.side_effect = RuntimeError("boom")
    mock_transcriber = MagicMock()
    mock_face_tracker = MagicMock()

    with patch.object(main, "render_engine", mock_render_engine), patch.object(
        main, "speech_transcriber", mock_transcriber
    ), patch.object(main, "face_tracker", mock_face_tracker):
        with TestClient(main.app):
            pass

    mock_render_engine.terminate_all.assert_called_once()
    mock_transcriber.unload_all.assert_called_once()
    mock_face_tracker.close.assert_called_once()


def test_main_lifespan_exit_does_not_load_mediapipe_when_face_tracker_unused():
    loaded = _import_and_probe_modules(
        "\n".join(
            [
                "from fastapi.testclient import TestClient",
                "import main",
                "with TestClient(main.app):",
                "    pass",
            ]
        ),
        ("mediapipe", "cv2"),
    )
    assert loaded == []


def test_storyboard_extractor_extract_frames_avoids_cv2_and_numpy(tmp_path):
    loaded_on_import = _import_and_probe_modules(
        "from core.storyboard_extractor import StoryboardExtractor",
        ("PIL", "cv2", "numpy"),
    )
    assert loaded_on_import == []

    out_path = str(tmp_path / "thumb.jpg")
    loaded_on_extract = _import_and_probe_modules(
        "\n".join(
            [
                "import io",
                "from PIL import Image",
                "from core.storyboard_extractor import StoryboardExtractor",
                "buf = io.BytesIO()",
                "Image.new('RGB', (160, 90), (20, 180, 90)).save(buf, format='JPEG', quality=95)",
                "raw = buf.getvalue()",
                "storyboards = [{'format_id': 'sb0', 'width': 80, 'height': 45, 'rows': 2, 'columns': 2, 'fps': 0.5, 'fragments': [{'url': 'https://i.ytimg.com/sb/s0.jpg', 'duration': 8.0}]}]",
                f"out_path = {out_path!r}",
                "res = StoryboardExtractor(fetch_bytes=lambda _u: raw).extract_frames(storyboards, [(1.0, out_path)])",
                "assert res == {out_path: True}",
                "with Image.open(out_path) as cropped:",
                "    assert cropped.size == (80, 45)",
            ]
        ),
        ("cv2", "numpy"),
    )
    assert loaded_on_extract == []


def test_is_thumbnail_hd_uses_stdlib_without_pil_or_cv2(tmp_path):
    import struct

    def _minimal_jpeg(width: int, height: int) -> bytes:
        sof0_payload = struct.pack(">BHHBBBB", 8, height, width, 1, 1, 0x11, 0)
        return b"\xff\xd8\xff\xc0" + struct.pack(">H", len(sof0_payload) + 2) + sof0_payload + b"\xff\xd9"

    sd_path = tmp_path / "sd.jpg"
    hd_path = tmp_path / "hd.jpg"
    portrait_hd_path = tmp_path / "portrait_hd.jpg"
    corrupt_path = tmp_path / "corrupt.jpg"
    missing_path = tmp_path / "missing.jpg"

    sd_path.write_bytes(_minimal_jpeg(320, 180))
    hd_path.write_bytes(_minimal_jpeg(1280, 720))
    portrait_hd_path.write_bytes(_minimal_jpeg(360, 640))
    corrupt_path.write_bytes(b"not-a-jpeg")

    loaded = _import_and_probe_modules(
        "\n".join(
            [
                "from core.hook_discovery_engine import is_thumbnail_hd",
                f"assert is_thumbnail_hd({str(sd_path)!r}) is False",
                f"assert is_thumbnail_hd({str(hd_path)!r}) is True",
                f"assert is_thumbnail_hd({str(portrait_hd_path)!r}) is True",
                f"assert is_thumbnail_hd({str(corrupt_path)!r}) is False",
                f"assert is_thumbnail_hd({str(missing_path)!r}) is False",
            ]
        ),
        ("PIL", "PIL.Image", "cv2", "numpy"),
    )
    assert loaded == []
