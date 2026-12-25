import unittest
import os
import sys
import json

# Dynamic path resolution to root of backend
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from core.asset_repository import AssetRepository, AssetStore, MockAssetStore
from core.media_transcoder import FakeMediaAdapter, MediaTranscoder
from core.youtube_client import YouTubeClient

class DummyYouTubeClient(YouTubeClient):
    """A test double for YouTubeClient that avoids hitting the network."""
    def __init__(self):
        super().__init__()
        self.info_calls = 0
        self.title = "Test Video Title"
        self.channel = "Test Channel"

    def extract_video_id(self, url: str) -> str:
        return "abc12345678"

    def get_video_info_fast(self, url: str) -> dict:
        self.info_calls += 1
        return {
            "title": self.title,
            "id": "abc12345678",
            "channel": self.channel,
            "duration": None,
        }

    def fetch_transcript(self, video_id: str) -> list:
        return [
            {"start": 0.0, "duration": 1.5, "text": "hello"},
            {"start": 1.5, "duration": 2.0, "text": "world"}
        ]

    def download_video(self, url: str, target_dir: str, quality: str = "1080p", progress_callback = None, cancel_event = None) -> None:
        # Create a dummy full.mp4 or preview.mp4 so the repository can run its metadata checks
        os.makedirs(target_dir, exist_ok=True)
        filename = "preview.mp4" if quality == "360p" else "full.mp4"
        with open(os.path.join(target_dir, filename), "w") as f:
            f.write("dummy video data")


class TestAssetRepository(unittest.TestCase):
    def setUp(self):
        self.output_dir = "temp_test_assets"
        self.mock_client = DummyYouTubeClient()
        self.media_adapter = FakeMediaAdapter()
        self.transcoder = MediaTranscoder(adapter=self.media_adapter)
        self.repo = AssetRepository(
            output_dir=self.output_dir,
            youtube_client=self.mock_client,
            media_transcoder=self.transcoder
        )

    def tearDown(self):
        import shutil
        if os.path.exists(self.output_dir):
            shutil.rmtree(self.output_dir)

    def test_get_or_create_source_downloads_and_caches(self):
        source_dir = os.path.join(self.output_dir, "sources", "[Test Channel] Test_Video_Title_abc12345678")
        full_video_path = os.path.join(source_dir, "full.mp4")
        self.media_adapter.probe_overrides[full_video_path] = {
            "streams": [{"codec_type": "video", "width": 1920, "height": 1080, "avg_frame_rate": "30/1"}],
            "format": {"duration": "60.0"}
        }

        url = "https://youtube.com/watch?v=abc12345678"
        source = self.repo.get_or_create_source(url)

        self.assertEqual(source["video_id"], "abc12345678")
        self.assertEqual(source["width"], 1920)
        self.assertEqual(source["height"], 1080)
        self.assertEqual(source["duration"], 60.0)
        self.assertEqual(source["fps"], 30.0)
        probe_calls = [c for c in self.media_adapter.calls if c[0] == "ffprobe_info"]
        self.assertEqual(len(probe_calls), 1)

        # Check files were created in local output directory structure with bracket format
        self.assertTrue(os.path.exists(full_video_path))
        self.assertTrue(os.path.exists(os.path.join(source_dir, "thumb.jpg")))
        self.assertEqual(source["thumbnail_url"], "/assets/sources/[Test Channel] Test_Video_Title_abc12345678/thumb.jpg")
        meta_file = os.path.join(source_dir, "metadata.json")
        self.assertTrue(os.path.exists(meta_file))
        with open(meta_file, "r", encoding="utf-8") as f:
            meta = json.load(f)
        self.assertEqual(meta["channel"], "Test Channel")
        self.assertEqual(meta["title"], "Test Video Title")
        self.assertEqual(meta["raw_title"], "Test Video Title")
        self.assertIn("media_specs", meta)
        st = os.stat(full_video_path)
        self.assertEqual(meta["media_specs"], {
            "filename": "full.mp4",
            "mtime_ns": st.st_mtime_ns,
            "size": st.st_size,
            "duration": 60.0,
            "width": 1920,
            "height": 1080,
            "fps": 30.0,
            "has_audio": False,
        })

    def test_get_or_create_source_preserves_added_at_across_quality_upgrade(self):
        url = "https://youtube.com/watch?v=abc12345678"
        preview = self.repo.get_or_create_source(url, quality="360p")
        original_added_at = preview["added_at"]

        upgraded = self.repo.get_or_create_source(url, quality="1080p")
        self.assertTrue(upgraded["hd_ready"])
        self.assertEqual(upgraded["added_at"], original_added_at)

        source_dir = os.path.dirname(upgraded["file_path"])
        with open(os.path.join(source_dir, "metadata.json"), "r", encoding="utf-8") as f:
            meta = json.load(f)
        self.assertEqual(meta["added_at"], original_added_at)
        self.assertEqual(meta["media_specs"]["filename"], "full.mp4")

    def test_get_or_create_source_upgrade_reuses_cached_folder_without_extra_info_fetch(self):
        url = "https://youtube.com/watch?v=abc12345678"
        preview = self.repo.get_or_create_source(url, quality="360p")
        original_added_at = preview["added_at"]
        original_folder = preview["folder_name"]
        source_dir = preview["folder_path"]

        # Simulate sidecar hooks cached in the 360p folder and upstream title/channel rename before 1080p upgrade
        hooks_path = os.path.join(source_dir, "hooks.json")
        with open(hooks_path, "w", encoding="utf-8") as f:
            json.dump([{"start": 1.0, "end": 16.0, "theme": "Saved Hook"}], f)

        self.assertEqual(self.mock_client.info_calls, 1)
        self.mock_client.title = "Updated Upstream Title?!"
        self.mock_client.channel = "Renamed Channel"

        # Background prefetch path uses force_download=True, quality="1080p"
        upgraded = self.repo.get_or_create_source(url, force_download=True, quality="1080p")

        self.assertEqual(self.mock_client.info_calls, 1)
        self.assertEqual(upgraded["folder_name"], original_folder)
        self.assertEqual(os.path.dirname(upgraded["file_path"]), source_dir)
        self.assertTrue(upgraded["hd_ready"])
        self.assertFalse(os.path.exists(os.path.join(source_dir, "preview.mp4")))
        self.assertTrue(os.path.exists(hooks_path))
        self.assertEqual(upgraded["title"], "Test Video Title")
        self.assertEqual(upgraded["channel"], "Test Channel")
        self.assertEqual(upgraded["added_at"], original_added_at)

        with open(os.path.join(source_dir, "metadata.json"), "r", encoding="utf-8") as f:
            meta = json.load(f)
        self.assertEqual(meta["title"], "Test Video Title")
        self.assertEqual(meta["raw_title"], "Test Video Title")
        self.assertEqual(meta["channel"], "Test Channel")
        self.assertEqual(meta["added_at"], original_added_at)
        self.assertEqual(meta["media_specs"]["filename"], "full.mp4")

        # Subsequent non-forced 1080p call hits already-upgraded cache with 0 info calls
        cached_hd = self.repo.get_or_create_source(url, force_download=False, quality="1080p")
        self.assertEqual(self.mock_client.info_calls, 1)
        self.assertEqual(cached_hd["folder_name"], original_folder)

    def test_get_or_create_source_non_forced_upgrade_also_reuses_cached_folder(self):
        url = "https://youtube.com/watch?v=abc12345678"
        preview = self.repo.get_or_create_source(url, quality="360p")
        original_folder = preview["folder_name"]
        self.mock_client.title = "Completely Different Title"

        upgraded = self.repo.get_or_create_source(url, force_download=False, quality="1080p")
        self.assertEqual(self.mock_client.info_calls, 1)
        self.assertEqual(upgraded["folder_name"], original_folder)
        self.assertTrue(upgraded["hd_ready"])

    def test_invalid_path_traversal_throws_error(self):
        with self.assertRaises(ValueError):
            self.repo.delete_cached_video("../../unsafe_path")


    def test_hooks_saving_and_deletion(self):
        folder_name = "test_video_123"
        folder_path = os.path.join(self.output_dir, "sources", folder_name)
        os.makedirs(folder_path, exist_ok=True)
        
        # Add a hook
        hook = {"start": 10.0, "end": 20.0, "text": "test hook text"}
        hooks = self.repo.add_saved_hook(folder_name, hook)
        
        self.assertEqual(len(hooks), 1)
        self.assertEqual(hooks[0]["start"], 10.0)
        self.assertTrue("_id" in hooks[0])
        
        # Fetch hooks
        fetched = self.repo.get_saved_hooks(folder_name)
        self.assertEqual(len(fetched), 1)
        
        # Delete hook
        hook_id = hooks[0]["_id"]
        cleared = self.repo.delete_saved_hook(folder_name, hook_id)
        self.assertEqual(len(cleared), 0)

    def test_list_cached_videos_includes_mtime_and_stays_readonly_without_thumb(self):
        folder_name = "Test_Video_Title_abc12345678"
        folder_path = os.path.join(self.output_dir, "sources", folder_name)
        os.makedirs(folder_path, exist_ok=True)
        video_path = os.path.join(folder_path, "full.mp4")
        with open(video_path, "w") as f:
            f.write("content")

        videos = self.repo.list_cached_videos()
        self.assertEqual(len(videos), 1)
        self.assertEqual(videos[0]["video_id"], "abc12345678")
        self.assertEqual(videos[0]["resolution"], "1920x1080")
        self.assertEqual(videos[0]["duration"], 60.0)
        self.assertIn("mtime", videos[0])
        self.assertIsInstance(videos[0]["mtime"], float)
        self.assertIsNone(videos[0]["thumbnail_url"])
        self.assertFalse(os.path.exists(os.path.join(folder_path, "thumb.jpg")))
        ffmpeg_calls = [c for c in self.media_adapter.calls if c[0] == "run_ffmpeg"]
        self.assertEqual(ffmpeg_calls, [])

    def test_list_cached_videos_search_and_pagination(self):
        # Create three fake source folders
        for title, vid in [("Alpha Video", "aaaa1111111"), ("Beta Video", "bbbb2222222"), ("Gamma Video", "cccc3333333")]:
            folder_path = os.path.join(self.output_dir, "sources", f"{title}_{vid}")
            os.makedirs(folder_path, exist_ok=True)
            with open(os.path.join(folder_path, "full.mp4"), "w") as f:
                f.write("content")
            with open(os.path.join(folder_path, "thumb.jpg"), "wb") as tf:
                tf.write(b"\xff\xd8\xff")

        # Give Alpha Video a metadata.json with custom channel and added_at (no media_specs yet)
        alpha_meta = os.path.join(self.output_dir, "sources", "Alpha Video_aaaa1111111", "metadata.json")
        with open(alpha_meta, "w") as f:
            json.dump({"channel": "Fireship", "added_at": 1720000000.0, "title": "Alpha Video", "video_id": "aaaa1111111"}, f)

        # Verify paginated search only probes the matched legacy slice once and runs 0 ffmpeg
        self.media_adapter.calls.clear()
        search_res = self.repo.list_cached_videos(page=1, limit=10, search="beta")
        self.assertEqual(search_res["total"], 1)
        self.assertEqual(search_res["videos"][0]["video_id"], "bbbb2222222")
        self.assertEqual(search_res["videos"][0]["thumbnail_url"], "/assets/sources/Beta Video_bbbb2222222/thumb.jpg")
        probe_calls = [c for c in self.media_adapter.calls if c[0] == "ffprobe_info"]
        ffmpeg_calls = [c for c in self.media_adapter.calls if c[0] == "run_ffmpeg"]
        self.assertEqual(len(probe_calls), 1)
        self.assertEqual(len(ffmpeg_calls), 0)

        # Test search by channel name (preserves channel and added_at after backfill)
        channel_search = self.repo.list_cached_videos(page=1, limit=10, search="fireship")
        self.assertEqual(channel_search["total"], 1)
        self.assertEqual(channel_search["videos"][0]["channel"], "Fireship")
        self.assertEqual(channel_search["videos"][0]["added_at"], 1720000000.0)

        # Test fallback for video originally without metadata.json
        beta_search = self.repo.list_cached_videos(page=1, limit=10, search="bbbb2222222")
        self.assertEqual(beta_search["videos"][0]["channel"], "Unknown Channel")
        self.assertIsNotNone(beta_search["videos"][0]["added_at"])

        # Test pagination
        page1 = self.repo.list_cached_videos(page=1, limit=2, sort_by="title", order="asc")
        self.assertEqual(len(page1["videos"]), 2)
        self.assertEqual(page1["total"], 3)
        self.assertTrue(page1["has_more"])
        self.assertEqual(page1["videos"][0]["title"], "Alpha Video")
        self.assertEqual(page1["videos"][1]["title"], "Beta Video")

        page2 = self.repo.list_cached_videos(page=2, limit=2, sort_by="title", order="asc")
        self.assertEqual(len(page2["videos"]), 1)
        self.assertFalse(page2["has_more"])
        self.assertEqual(page2["videos"][0]["title"], "Gamma Video")

    def test_cold_restart_reads_persisted_media_specs_with_zero_ffprobe(self):
        # 1. Ingest a source so metadata.json persists fingerprinted media_specs
        source_dir = os.path.join(self.output_dir, "sources", "[Test Channel] Test_Video_Title_abc12345678")
        full_video_path = os.path.join(source_dir, "full.mp4")
        self.media_adapter.probe_overrides[full_video_path] = {
            "streams": [{"codec_type": "video", "width": 1920, "height": 1080, "avg_frame_rate": "60/1"}],
            "format": {"duration": "95.5"},
        }
        url = "https://youtube.com/watch?v=abc12345678"
        self.repo.get_or_create_source(url)

        # 2. Simulate brand-new cold process: new FakeMediaAdapter + MediaTranscoder + AssetRepository
        cold_adapter = FakeMediaAdapter()
        cold_transcoder = MediaTranscoder(adapter=cold_adapter)
        cold_repo = AssetRepository(
            output_dir=self.output_dir,
            youtube_client=self.mock_client,
            media_transcoder=cold_transcoder,
        )

        listed = cold_repo.list_cached_videos(page=1, limit=100)
        by_url = cold_repo.get_cached_video(url)
        by_folder = cold_repo.get_cached_video_by_folder("[Test Channel] Test_Video_Title_abc12345678")

        self.assertEqual(listed["total"], 1)
        self.assertEqual(listed["videos"][0]["duration"], 95.5)
        self.assertEqual(listed["videos"][0]["resolution"], "1920x1080")
        assert by_url is not None and by_folder is not None
        self.assertEqual(by_url["fps"], 60.0)
        self.assertEqual(by_folder["duration"], 95.5)
        self.assertFalse(cold_transcoder.probe_video(full_video_path).has_audio)
        self.assertEqual(cold_adapter.calls, [])

        # 3. Replacing full.mp4 with new size/mtime invalidates catalog + persisted fingerprint and re-probes once
        with open(full_video_path, "wb") as f:
            f.write(b"new upgraded 1080p stream payload with different size")
        cold_adapter.probe_overrides[full_video_path] = {
            "streams": [{"codec_type": "video", "width": 3840, "height": 2160, "avg_frame_rate": "24/1"}],
            "format": {"duration": "120.0"},
        }
        updated_list = cold_repo.list_cached_videos(page=1, limit=100)
        self.assertEqual(updated_list["videos"][0]["resolution"], "3840x2160")
        self.assertEqual(updated_list["videos"][0]["duration"], 120.0)
        self.assertEqual(len([c for c in cold_adapter.calls if c[0] == "ffprobe_info"]), 1)

    def test_delete_cached_video(self):
        source_dir = os.path.join(self.output_dir, "sources", "Test_Video_12345678901")
        os.makedirs(source_dir, exist_ok=True)
        with open(os.path.join(source_dir, "full.mp4"), "w") as f:
            f.write("content")

        listed_before = self.repo.list_cached_videos(page=1, limit=10)
        self.assertEqual(listed_before["total"], 1)

        self.assertTrue(os.path.exists(source_dir))
        success = self.repo.delete_cached_video("Test_Video_12345678901")
        self.assertTrue(success)
        self.assertFalse(os.path.exists(source_dir))
        self.assertEqual(self.repo.list_cached_videos(page=1, limit=10)["total"], 0)

        # Deleting non-existent returns False
        self.assertFalse(self.repo.delete_cached_video("Non_Existent"))

    def test_deprecated_shallow_passthroughs_removed(self):
        self.assertFalse(hasattr(AssetStore, "sanitize_and_prepare_hooks"))
        self.assertFalse(hasattr(self.repo, "_run_ffmpeg"))
        self.assertFalse(hasattr(self.repo, "_generate_thumbnail"))
        self.assertFalse(hasattr(self.repo, "extract_clip_screenshot"))

    def test_sanitize_channel_and_filename(self):
        # Channel name sanitization
        self.assertEqual(self.repo._sanitize_channel_name("Raditya Dika"), "Raditya Dika")
        self.assertEqual(self.repo._sanitize_channel_name("Channel [Official] / 100%"), "Channel Official 100")
        self.assertEqual(self.repo._sanitize_channel_name(""), "Unknown Channel")
        self.assertEqual(self.repo._sanitize_channel_name(None), "Unknown Channel")
        self.assertEqual(self.repo._sanitize_channel_name("   🔥✨   "), "Unknown Channel")

        # Filename sanitization
        self.assertEqual(self.repo._sanitize_filename("Yang Merasa Sehat?!"), "Yang_Merasa_Sehat")
        self.assertEqual(self.repo._sanitize_filename("Video / Part 1 : Intro"), "Video_Part_1_Intro")
        self.assertEqual(self.repo._sanitize_filename("   🔥✨   "), "Video")

    def test_list_cached_videos_with_bracket_format_and_raw_title(self):
        self.media_adapter.default_duration = 120.0

        # 1. Folder with brackets and metadata.json (with raw title containing special characters)
        folder_1 = "[Raditya Dika] Yang_merasa_sehat_lihat_ini_abc12345678"
        p1 = os.path.join(self.output_dir, "sources", folder_1)
        os.makedirs(p1, exist_ok=True)
        with open(os.path.join(p1, "full.mp4"), "w") as f:
            f.write("content")
        with open(os.path.join(p1, "metadata.json"), "w", encoding="utf-8") as f:
            json.dump({
                "video_id": "abc12345678",
                "title": "Yang Merasa Sehat Coba Nonton Ini?! #shorts",
                "raw_title": "Yang Merasa Sehat Coba Nonton Ini?! #shorts",
                "channel": "Raditya Dika",
                "added_at": 1725000000.0
            }, f)

        # 2. Folder with brackets but NO metadata.json (fallback title stripping channel)
        folder_2 = "[Fireship] 100_Seconds_of_Code_xyz98765432"
        p2 = os.path.join(self.output_dir, "sources", folder_2)
        os.makedirs(p2, exist_ok=True)
        with open(os.path.join(p2, "full.mp4"), "w") as f:
            f.write("content")

        videos = self.repo.list_cached_videos()
        v1 = next(v for v in videos if v["video_id"] == "abc12345678")
        self.assertEqual(v1["channel"], "Raditya Dika")
        self.assertEqual(v1["title"], "Yang Merasa Sehat Coba Nonton Ini?! #shorts")
        self.assertEqual(v1["folder_name"], folder_1)

        v2 = next(v for v in videos if v["video_id"] == "xyz98765432")
        self.assertEqual(v2["channel"], "Unknown Channel")
        self.assertEqual(v2["title"], "100 Seconds of Code")
        self.assertEqual(v2["folder_name"], folder_2)

        # Test get_cached_video finds it by URL and reads metadata.json
        cached_res = self.repo.get_cached_video("https://youtube.com/watch?v=abc12345678")
        self.assertIsNotNone(cached_res)
        assert cached_res is not None
        self.assertEqual(cached_res["title"], "Yang Merasa Sehat Coba Nonton Ini?! #shorts")
        self.assertEqual(cached_res["channel"], "Raditya Dika")

        # Test get_cached_video_by_folder
        folder_res = self.repo.get_cached_video_by_folder(folder_1)
        self.assertIsNotNone(folder_res)
        assert folder_res is not None
        self.assertEqual(folder_res["title"], "Yang Merasa Sehat Coba Nonton Ini?! #shorts")
        self.assertEqual(folder_res["channel"], "Raditya Dika")

    def test_legacy_or_non_bool_has_audio_media_specs_reprobes_and_self_heals(self):
        folder_name = "[Channel] Silent_Clip_abc12345678"
        source_dir = os.path.join(self.output_dir, "sources", folder_name)
        os.makedirs(source_dir, exist_ok=True)
        full_video_path = os.path.join(source_dir, "full.mp4")
        with open(full_video_path, "wb") as f:
            f.write(b"silent source bytes")
        st = os.stat(full_video_path)

        # Case 1: Legacy metadata.json missing has_audio must NOT hit cache with default has_audio=True
        meta_path = os.path.join(source_dir, "metadata.json")
        with open(meta_path, "w", encoding="utf-8") as f:
            json.dump({
                "video_id": "abc12345678",
                "title": "Silent Clip",
                "channel": "Channel",
                "media_specs": {
                    "filename": "full.mp4",
                    "mtime_ns": st.st_mtime_ns,
                    "size": st.st_size,
                    "duration": 42.0,
                    "width": 1920,
                    "height": 1080,
                    "fps": 30.0,
                },
            }, f)

        self.media_adapter.probe_overrides[full_video_path] = {
            "streams": [{"codec_type": "video", "width": 1920, "height": 1080, "avg_frame_rate": "30/1"}],
            "format": {"duration": "42.0"},
        }
        info = self.repo.get_cached_video_by_folder(folder_name)
        self.assertIsNotNone(info)
        self.assertEqual(len([c for c in self.media_adapter.calls if c[0] == "ffprobe_info"]), 1)
        self.assertFalse(self.transcoder.probe_video(full_video_path).has_audio)
        with open(meta_path, "r", encoding="utf-8") as f:
            healed = json.load(f)
        self.assertIs(healed["media_specs"]["has_audio"], False)

        # Cold restart now reads healed media_specs with has_audio=False and 0 ffprobe calls
        cold_adapter = FakeMediaAdapter()
        cold_transcoder = MediaTranscoder(adapter=cold_adapter)
        cold_repo = AssetRepository(
            output_dir=self.output_dir,
            youtube_client=self.mock_client,
            media_transcoder=cold_transcoder,
        )
        cold_info = cold_repo.get_cached_video_by_folder(folder_name)
        self.assertIsNotNone(cold_info)
        self.assertFalse(cold_transcoder.probe_video(full_video_path).has_audio)
        self.assertEqual(cold_adapter.calls, [])

        # Case 2: Non-bool has_audio (e.g., 1 or "true") must also be rejected and re-probed
        with open(meta_path, "w", encoding="utf-8") as f:
            json.dump({
                "video_id": "abc12345678",
                "title": "Silent Clip",
                "channel": "Channel",
                "media_specs": {
                    "filename": "full.mp4",
                    "mtime_ns": st.st_mtime_ns,
                    "size": st.st_size,
                    "duration": 42.0,
                    "width": 1920,
                    "height": 1080,
                    "fps": 30.0,
                    "has_audio": 1,
                },
            }, f)
        self.media_adapter.calls.clear()
        self.repo.invalidate_catalog(folder_name)
        self.transcoder.invalidate_probe_cache(full_video_path)
        self.repo.get_cached_video_by_folder(folder_name)
        self.assertEqual(len([c for c in self.media_adapter.calls if c[0] == "ffprobe_info"]), 1)

    def test_get_or_create_source_forwards_cancel_event_and_skips_post_download_work(self):
        import threading
        from core.youtube_errors import YouTubeDownloadCancelledError

        url = "https://www.youtube.com/watch?v=cnclsrc1234"
        seen_events = []
        download_calls = []

        class CancellingYouTubeClient(DummyYouTubeClient):
            def extract_video_id(self, url: str) -> str:
                return "cnclsrc1234"

            def get_video_info_fast(self, url: str) -> dict:
                return {
                    "id": "cnclsrc1234",
                    "title": "Cancel Source",
                    "channel": "Chan",
                    "duration": 60.0,
                }

            def download_video(
                self,
                url: str,
                target_dir: str,
                quality: str = "1080p",
                progress_callback=None,
                cancel_event=None,
            ) -> None:
                download_calls.append(url)
                seen_events.append(cancel_event)
                # Simulate cancellation happening right as download returns
                assert cancel_event is not None
                cancel_event.set()
                os.makedirs(target_dir, exist_ok=True)
                with open(os.path.join(target_dir, "preview.mp4"), "w", encoding="utf-8") as f:
                    f.write("partial")

        repo = AssetRepository(
            output_dir=self.output_dir,
            youtube_client=CancellingYouTubeClient(),
            media_transcoder=self.transcoder,
        )
        cancel_event = threading.Event()
        with self.assertRaises(YouTubeDownloadCancelledError):
            repo.get_or_create_source(url, quality="360p", cancel_event=cancel_event)

        self.assertEqual(seen_events, [cancel_event])
        self.assertEqual(download_calls, [url])
        self.assertEqual(self.media_adapter.calls, [])
        # metadata.json should not be written after cancellation
        meta_matches = [
            os.path.join(root, name)
            for root, _, files in os.walk(self.output_dir)
            for name in files
            if name == "metadata.json"
        ]
        self.assertEqual(meta_matches, [])

        # Pre-cancelled event skips download entirely
        download_calls.clear()
        with self.assertRaises(YouTubeDownloadCancelledError):
            repo.get_or_create_source(url, quality="360p", cancel_event=cancel_event)
        self.assertEqual(download_calls, [])

    def test_ensure_source_entry_creates_metadata_backed_entry_and_prunes_legacy_previews(self):
        class MetadataYouTubeClient(DummyYouTubeClient):
            def get_video_metadata(self, url: str) -> dict:
                return {
                    "id": "abc12345678",
                    "title": "Streamed Source Video?!",
                    "channel": "Stream Channel",
                    "duration": 420.0,
                    "width": 1920,
                    "height": 1080,
                    "fps": 60.0,
                    "thumbnail": "https://i.ytimg.com/vi/abc12345678/maxresdefault.jpg",
                    "storyboards": [],
                }

            def download_video(self, *args, **kwargs):
                raise AssertionError("ensure_source_entry must not download video files")

        fetched_thumbs = []

        def fake_thumb_fetcher(thumb_url: str) -> bytes:
            fetched_thumbs.append(thumb_url)
            return b"\xff\xd8\xff\xe0MOCKJPEG"

        repo = AssetRepository(
            output_dir=self.output_dir,
            youtube_client=MetadataYouTubeClient(),
            media_transcoder=self.transcoder,
            thumbnail_fetcher=fake_thumb_fetcher,
        )

        url = "https://youtube.com/watch?v=abc12345678"
        entry = repo.ensure_source_entry(url)

        self.assertEqual(entry["video_id"], "abc12345678")
        self.assertEqual(entry["title"], "Streamed Source Video?!")
        self.assertEqual(entry["channel"], "Stream Channel")
        self.assertEqual(entry["duration"], 420.0)
        self.assertEqual(entry["width"], 1920)
        self.assertEqual(entry["height"], 1080)
        self.assertEqual(entry["fps"], 60.0)
        self.assertFalse(entry["has_local_video"])
        self.assertIsNone(entry["file_path"])
        self.assertIsNone(entry["asset_url"])
        self.assertEqual(fetched_thumbs, ["https://i.ytimg.com/vi/abc12345678/maxresdefault.jpg"])
        self.assertEqual(self.media_adapter.calls, [])

        # Cold restart discovers metadata-backed folder with zero ffprobe calls
        cold_adapter = FakeMediaAdapter()
        cold_repo = AssetRepository(
            output_dir=self.output_dir,
            youtube_client=MetadataYouTubeClient(),
            media_transcoder=MediaTranscoder(adapter=cold_adapter),
        )
        listed = cold_repo.list_cached_videos(page=1, limit=10)
        self.assertEqual(listed["total"], 1)
        self.assertFalse(listed["videos"][0]["has_local_video"])
        self.assertEqual(listed["videos"][0]["duration"], 420.0)
        self.assertEqual(listed["videos"][0]["resolution"], "1920x1080")
        self.assertIsNone(listed["videos"][0]["asset_url"])
        self.assertEqual(cold_adapter.calls, [])

        # Legacy preview.mp4 folders (both preview-only and preview+full) get auto-pruned
        legacy_preview_only = os.path.join(self.output_dir, "sources", "[Legacy] Old_Preview_only12345678")
        os.makedirs(legacy_preview_only, exist_ok=True)
        old_preview_path = os.path.join(legacy_preview_only, "preview.mp4")
        with open(old_preview_path, "wb") as f:
            f.write(b"old-360p-bytes")
        cold_adapter.probe_overrides[old_preview_path] = {
            "streams": [{"codec_type": "video", "width": 640, "height": 360, "avg_frame_rate": "30/1"}],
            "format": {"duration": "75.0"},
        }

        legacy_both = os.path.join(self.output_dir, "sources", "[Legacy] Both_both12345678")
        os.makedirs(legacy_both, exist_ok=True)
        with open(os.path.join(legacy_both, "preview.mp4"), "wb") as f:
            f.write(b"redundant-360p")
        with open(os.path.join(legacy_both, "full.mp4"), "wb") as f:
            f.write(b"real-1080p")

        stats = cold_repo.prune_legacy_previews()
        self.assertEqual(stats["deleted_files"], 2)
        self.assertGreater(stats["reclaimed_bytes"], 0)
        self.assertFalse(os.path.exists(old_preview_path))
        self.assertFalse(os.path.exists(os.path.join(legacy_both, "preview.mp4")))
        self.assertTrue(os.path.exists(os.path.join(legacy_both, "full.mp4")))
        # Preview-only folder remains visible in catalog via migrated metadata.json
        migrated = cold_repo.get_cached_video_by_folder("[Legacy] Old_Preview_only12345678")
        self.assertIsNotNone(migrated)
        assert migrated is not None
        self.assertFalse(migrated["has_local_video"])
        self.assertEqual(migrated["duration"], 75.0)

    def test_prune_preview_file_blocks_symlink_and_traversal(self):
        outside_dir = os.path.join(self.output_dir, "outside")
        os.makedirs(outside_dir, exist_ok=True)
        outside_file = os.path.join(outside_dir, "secret.mp4")
        with open(outside_file, "wb") as f:
            f.write(b"keep-me")

        # 1. Folder path outside sources/ must be ignored (even if preview.mp4 exists)
        outside_preview_direct = os.path.join(outside_dir, "preview.mp4")
        with open(outside_preview_direct, "wb") as f:
            f.write(b"keep-direct")
        removed = self.repo._prune_preview_file_in_folder(outside_dir, "outside", "outside1234")
        self.assertEqual(removed, 0)
        self.assertTrue(os.path.exists(outside_preview_direct))

        # 2. Symlink preview.mp4 inside a valid source folder must NOT be removed or delete target
        source_folder = os.path.join(self.output_dir, "sources", "[Test] Sym_sym12345678")
        os.makedirs(source_folder, exist_ok=True)
        symlink_preview = os.path.join(source_folder, "preview.mp4")
        os.symlink(outside_file, symlink_preview)
        removed_sym = self.repo._prune_preview_file_in_folder(source_folder, "[Test] Sym_sym12345678", "sym12345678")
        self.assertEqual(removed_sym, 0)
        self.assertTrue(os.path.islink(symlink_preview))
        self.assertTrue(os.path.exists(outside_file))

        # 3. Symlinked folder inside sources/ pointing outside must be skipped by prune_legacy_previews
        outside_source = os.path.join(outside_dir, "linked_src")
        os.makedirs(outside_source, exist_ok=True)
        outside_preview = os.path.join(outside_source, "preview.mp4")
        with open(outside_preview, "wb") as f:
            f.write(b"keep-folder-preview")
        os.symlink(outside_source, os.path.join(self.output_dir, "sources", "[Test] Link_lnk12345678"))
        self.repo.prune_legacy_previews()
        self.assertTrue(os.path.exists(outside_preview))

    def test_get_cached_video_falls_back_to_media_specs_when_top_level_duration_missing(self):
        folder_name = "[Legacy] MediaSpecs_Only_mspec123456"
        folder_path = os.path.join(self.output_dir, "sources", folder_name)
        os.makedirs(folder_path, exist_ok=True)
        with open(os.path.join(folder_path, "metadata.json"), "w", encoding="utf-8") as mf:
            json.dump(
                {
                    "video_id": "mspec123456",
                    "title": "MediaSpecs Only Video",
                    "channel": "Legacy",
                    "added_at": 1700000000.0,
                    "media_specs": {
                        "filename": "preview.mp4",
                        "duration": 3832.917,
                        "width": 640,
                        "height": 322,
                        "fps": 24.0,
                        "has_audio": True,
                    },
                },
                mf,
            )

        cached = self.repo.get_cached_video_by_folder(folder_name)
        self.assertIsNotNone(cached)
        assert cached is not None
        self.assertFalse(cached["has_local_video"])
        self.assertEqual(cached["duration"], 3832.917)
        self.assertEqual(cached["width"], 640)
        self.assertEqual(cached["height"], 322)
        self.assertEqual(cached["fps"], 24.0)

    def test_prune_legacy_previews_backfills_existing_metadata_from_media_specs(self):
        folder_a = "[Legacy] Meta_With_Specs_metaA123456"
        path_a = os.path.join(self.output_dir, "sources", folder_a)
        os.makedirs(path_a, exist_ok=True)
        preview_a = os.path.join(path_a, "preview.mp4")
        with open(preview_a, "wb") as f:
            f.write(b"preview-a-bytes")
        with open(os.path.join(path_a, "metadata.json"), "w", encoding="utf-8") as mf:
            json.dump(
                {
                    "video_id": "metaA123456",
                    "title": "Custom Title A",
                    "channel": "Custom Channel A",
                    "added_at": 1700000001.0,
                    "media_specs": {
                        "filename": "preview.mp4",
                        "duration": 120.5,
                        "width": 640,
                        "height": 360,
                        "fps": 24.0,
                        "has_audio": True,
                    },
                },
                mf,
            )

        stats = self.repo.prune_legacy_previews()
        self.assertEqual(stats["deleted_files"], 1)
        self.assertFalse(os.path.exists(preview_a))
        self.assertEqual(self.media_adapter.calls, [])

        cold_repo = AssetRepository(
            output_dir=self.output_dir,
            youtube_client=self.mock_client,
            media_transcoder=MediaTranscoder(adapter=FakeMediaAdapter()),
        )
        cached_a = cold_repo.get_cached_video_by_folder(folder_a)
        assert cached_a is not None
        self.assertEqual(cached_a["title"], "Custom Title A")
        self.assertEqual(cached_a["channel"], "Custom Channel A")
        self.assertEqual(cached_a["duration"], 120.5)
        self.assertEqual(cached_a["width"], 640)
        self.assertEqual(cached_a["height"], 360)
        self.assertEqual(cached_a["fps"], 24.0)

    def test_prune_legacy_previews_probes_when_existing_metadata_lacks_specs(self):
        folder_b = "[Legacy] Meta_No_Specs_metaB123456"
        path_b = os.path.join(self.output_dir, "sources", folder_b)
        os.makedirs(path_b, exist_ok=True)
        preview_b = os.path.join(path_b, "preview.mp4")
        with open(preview_b, "wb") as f:
            f.write(b"preview-b-bytes")
        with open(os.path.join(path_b, "metadata.json"), "w", encoding="utf-8") as mf:
            json.dump(
                {
                    "video_id": "metaB123456",
                    "title": "Custom Title B",
                    "channel": "Custom Channel B",
                    "added_at": 1700000002.0,
                },
                mf,
            )
        self.media_adapter.probe_overrides[preview_b] = {
            "streams": [{"codec_type": "video", "width": 640, "height": 360, "avg_frame_rate": "30/1"}],
            "format": {"duration": "85.0"},
        }

        stats = self.repo.prune_legacy_previews()
        self.assertEqual(stats["deleted_files"], 1)
        self.assertFalse(os.path.exists(preview_b))

        cold_adapter = FakeMediaAdapter()
        cold_repo = AssetRepository(
            output_dir=self.output_dir,
            youtube_client=self.mock_client,
            media_transcoder=MediaTranscoder(adapter=cold_adapter),
        )
        cached_b = cold_repo.get_cached_video_by_folder(folder_b)
        assert cached_b is not None
        self.assertEqual(cached_b["title"], "Custom Title B")
        self.assertEqual(cached_b["channel"], "Custom Channel B")
        self.assertEqual(cached_b["duration"], 85.0)
        self.assertEqual(cached_b["width"], 640)
        self.assertEqual(cached_b["height"], 360)
        self.assertEqual(cached_b["fps"], 30.0)
        self.assertEqual(cold_adapter.calls, [])

    def test_ensure_source_entry_falls_back_to_existing_media_specs_when_info_lacks_duration(self):
        folder_name = "[Test Channel] Test_Video_Title_abc12345678"
        folder_path = os.path.join(self.output_dir, "sources", folder_name)
        os.makedirs(folder_path, exist_ok=True)
        with open(os.path.join(folder_path, "metadata.json"), "w", encoding="utf-8") as mf:
            json.dump(
                {
                    "video_id": "abc12345678",
                    "title": "Existing Specs Video",
                    "channel": "Test Channel",
                    "added_at": 1700000003.0,
                    "media_specs": {
                        "filename": "preview.mp4",
                        "duration": 410.25,
                        "width": 640,
                        "height": 360,
                        "fps": 25.0,
                        "has_audio": True,
                    },
                },
                mf,
            )

        url = "https://youtube.com/watch?v=abc12345678"
        entry = self.repo.ensure_source_entry(
            url,
            prefetched_info={"id": "abc12345678", "title": "Existing Specs Video", "duration": None},
            download_thumbnail=False,
        )

        self.assertEqual(entry["duration"], 410.25)
        self.assertEqual(entry["width"], 640)
        self.assertEqual(entry["height"], 360)
        self.assertEqual(entry["fps"], 25.0)

        cold_repo = AssetRepository(
            output_dir=self.output_dir,
            youtube_client=self.mock_client,
            media_transcoder=MediaTranscoder(adapter=FakeMediaAdapter()),
        )
        reloaded = cold_repo.get_cached_video_by_folder(folder_name)
        assert reloaded is not None
        self.assertEqual(reloaded["duration"], 410.25)
        self.assertEqual(reloaded["width"], 640)
        self.assertEqual(reloaded["height"], 360)
        self.assertEqual(reloaded["fps"], 25.0)

    def test_mark_video_analyzed_persists_timestamp_and_rejects_unsafe_paths(self):
        folder_name = "[Test Channel] Analyzed_Video_ana12345678"
        folder_path = os.path.join(self.output_dir, "sources", folder_name)
        os.makedirs(folder_path, exist_ok=True)
        meta_path = os.path.join(folder_path, "metadata.json")
        with open(meta_path, "w", encoding="utf-8") as mf:
            json.dump(
                {
                    "video_id": "ana12345678",
                    "title": "Analyzed Video",
                    "channel": "Test Channel",
                    "added_at": 1700000100.0,
                    "duration": 90.0,
                    "width": 1280,
                    "height": 720,
                    "fps": 30.0,
                },
                mf,
            )

        # Warm catalog cache before marking analyzed
        initial = self.repo.list_cached_videos(page=1, limit=10)
        self.assertEqual(initial["total"], 1)
        self.assertIsNone(initial["videos"][0]["last_analyzed_at"])
        self.assertFalse(initial["videos"][0]["has_hooks"])

        # Missing folder returns None without throwing
        self.assertIsNone(self.repo.mark_video_analyzed("missing_folder_zzz99999999", 1700000500.0))

        # Unsafe folder names are rejected
        with self.assertRaises(ValueError):
            self.repo.mark_video_analyzed("../escape", 1700000500.0)
        with self.assertRaises(ValueError):
            self.repo.mark_video_analyzed("bad/folder", 1700000500.0)

        # Reject bool and non-finite timestamps
        self.assertIsNone(self.repo.mark_video_analyzed(folder_name, True))
        self.assertIsNone(self.repo.mark_video_analyzed(folder_name, float("nan")))

        saved_ts = self.repo.mark_video_analyzed(folder_name, 1700000500.5)
        self.assertEqual(saved_ts, 1700000500.5)

        listed = self.repo.list_cached_videos(page=1, limit=10)
        self.assertEqual(listed["videos"][0]["last_analyzed_at"], 1700000500.5)
        self.assertEqual(listed["videos"][0]["added_at"], 1700000100.0)

        info = self.repo.get_cached_video_by_folder(folder_name)
        assert info is not None
        self.assertEqual(info["last_analyzed_at"], 1700000500.5)

    def test_list_cached_videos_sort_by_analyzed_ranks_hooks_first_with_tie_breakers(self):
        sources_root = os.path.join(self.output_dir, "sources")
        specs = [
            # Unanalyzed newer folder (no hooks.json) -> MUST rank behind all hooks.json folders
            ("Unanalyzed_New_uuuu1111111", {"title": "Unanalyzed New", "added_at": 9000.0, "last_analyzed_at": 9999.0}, False),
            # Unanalyzed older folders tie on added_at -> folder name asc
            ("Unanalyzed_B_ubbb1111111", {"title": "Unanalyzed B", "added_at": 8000.0}, False),
            ("Unanalyzed_A_uaaa1111111", {"title": "Unanalyzed A", "added_at": 8000.0}, False),
            # Analyzed with explicit newest last_analyzed_at -> #1
            ("Analyzed_Top_tttt1111111", {"title": "Analyzed Top", "added_at": 1000.0, "last_analyzed_at": 7000.0}, True),
            # Legacy analyzed without last_analyzed_at uses added_at=6000.0 -> #2
            ("Legacy_Hooks_llll1111111", {"title": "Legacy Hooks", "added_at": 6000.0}, True),
            # Tie on effective timestamp 5000.0 -> higher added_at wins
            ("Tie_Added_High_thhh1111111", {"title": "Tie Added High", "added_at": 5000.0}, True),
            ("Tie_Added_Low_tlll1111111", {"title": "Tie Added Low", "added_at": 4000.0, "last_analyzed_at": 5000.0}, True),
            # Tie on both effective timestamp 3000.0 and added_at 3000.0 -> folder name asc
            ("Tie_Name_B_tnbb1111111", {"title": "Tie Name B", "added_at": 3000.0, "last_analyzed_at": 3000.0}, True),
            ("Tie_Name_A_tnaa1111111", {"title": "Tie Name A", "added_at": 3000.0, "last_analyzed_at": 3000.0}, True),
        ]

        for folder_name, meta, has_hooks in specs:
            folder_path = os.path.join(sources_root, folder_name)
            os.makedirs(folder_path, exist_ok=True)
            payload = {
                "video_id": folder_name[-11:],
                "channel": "Test Channel",
                "duration": 60.0,
                "width": 1280,
                "height": 720,
                "fps": 30.0,
                **meta,
            }
            with open(os.path.join(folder_path, "metadata.json"), "w", encoding="utf-8") as mf:
                json.dump(payload, mf)
            if has_hooks:
                with open(os.path.join(folder_path, "hooks.json"), "w", encoding="utf-8") as hf:
                    json.dump([{"start": 0.0, "end": 30.0, "title": "H1"}], hf)

        res = self.repo.list_cached_videos(page=1, limit=20, sort_by="analyzed", order="desc")
        ordered_folders = [v["folder_name"] for v in res["videos"]]
        self.assertEqual(
            ordered_folders,
            [
                "Analyzed_Top_tttt1111111",
                "Legacy_Hooks_llll1111111",
                "Tie_Added_High_thhh1111111",
                "Tie_Added_Low_tlll1111111",
                "Tie_Name_A_tnaa1111111",
                "Tie_Name_B_tnbb1111111",
                "Unanalyzed_New_uuuu1111111",
                "Unanalyzed_A_uaaa1111111",
                "Unanalyzed_B_ubbb1111111",
            ],
        )
        # has_hooks flag is reflected accurately
        self.assertTrue(res["videos"][0]["has_hooks"])
        self.assertTrue(res["videos"][1]["has_hooks"])
        self.assertIsNone(res["videos"][1]["last_analyzed_at"])
        self.assertFalse(res["videos"][6]["has_hooks"])

        # Adding hooks.json later refreshes the catalog fingerprint automatically
        new_hooks_path = os.path.join(sources_root, "Unanalyzed_New_uuuu1111111", "hooks.json")
        with open(new_hooks_path, "w", encoding="utf-8") as hf:
            json.dump([{"start": 0.0, "end": 20.0, "title": "H1"}], hf)

        refreshed = self.repo.list_cached_videos(page=1, limit=20, sort_by="analyzed", order="desc")
        self.assertEqual(refreshed["videos"][0]["folder_name"], "Unanalyzed_New_uuuu1111111")
        self.assertTrue(refreshed["videos"][0]["has_hooks"])

    def test_update_source_hooks_and_ensure_source_entry_preserve_last_analyzed_at(self):
        folder_name = "[Test Channel] Test_Video_Title_abc12345678"
        folder_path = os.path.join(self.output_dir, "sources", folder_name)
        os.makedirs(folder_path, exist_ok=True)
        with open(os.path.join(folder_path, "metadata.json"), "w", encoding="utf-8") as mf:
            json.dump(
                {
                    "video_id": "abc12345678",
                    "title": "Test Video Title",
                    "channel": "Test Channel",
                    "added_at": 1700000000.0,
                    "last_analyzed_at": 1700001234.0,
                    "duration": 120.0,
                    "width": 1280,
                    "height": 720,
                    "fps": 30.0,
                },
                mf,
            )
        with open(os.path.join(folder_path, "hooks.json"), "w", encoding="utf-8") as hf:
            json.dump([{"start": 10.0, "end": 40.0, "title": "Original Hook"}], hf)

        self.assertTrue(
            self.repo.update_source_hooks(folder_name, [{"start": 10.0, "end": 45.0, "title": "Edited Hook"}])
        )
        entry = self.repo.ensure_source_entry(
            "https://youtube.com/watch?v=abc12345678",
            prefetched_info={"id": "abc12345678", "title": "Test Video Title", "duration": 120.0},
            download_thumbnail=False,
        )
        self.assertEqual(entry["last_analyzed_at"], 1700001234.0)
        self.assertTrue(entry["has_hooks"])

        listed = self.repo.list_cached_videos(page=1, limit=10)
        self.assertEqual(listed["videos"][0]["last_analyzed_at"], 1700001234.0)

    def test_prune_preview_file_skips_realpath_when_preview_absent(self):
        from unittest.mock import patch

        folder_name = "[Test] Fast_Path_fast1234567"
        folder_path = os.path.join(self.output_dir, "sources", folder_name)
        os.makedirs(folder_path, exist_ok=True)
        with open(os.path.join(folder_path, "metadata.json"), "w", encoding="utf-8") as mf:
            json.dump(
                {
                    "video_id": "fast1234567",
                    "title": "Fast Path Video",
                    "channel": "Test",
                    "added_at": 1700000000.0,
                    "duration": 60.0,
                    "width": 1280,
                    "height": 720,
                    "fps": 30.0,
                },
                mf,
            )

        real_realpath = os.path.realpath
        realpath_calls = 0

        def counting_realpath(path):
            nonlocal realpath_calls
            realpath_calls += 1
            return real_realpath(path)

        with patch("core.asset_repository.os.path.realpath", side_effect=counting_realpath):
            listed = self.repo.list_cached_videos(page=1, limit=10)
            pruned = self.repo.prune_legacy_previews()

        self.assertEqual(listed["total"], 1)
        self.assertEqual(pruned["deleted_files"], 0)
        self.assertEqual(realpath_calls, 0)

        # ADR-0045 scan-time pruning must still remove preview.mp4 when present
        preview_path = os.path.join(folder_path, "preview.mp4")
        with open(preview_path, "wb") as pf:
            pf.write(b"legacy-preview")

        with patch("core.asset_repository.os.path.realpath", side_effect=counting_realpath):
            self.repo.list_cached_videos(page=1, limit=10)

        self.assertFalse(os.path.exists(preview_path))
        self.assertGreater(realpath_calls, 0)

    def test_list_cached_video_ids_runs_zero_ffprobe_and_skips_empty_folders(self):
        sources_root = os.path.join(self.output_dir, "sources")
        local_dir = os.path.join(sources_root, "[Ch] Local_Only_loc12345678")
        meta_dir = os.path.join(sources_root, "[Ch] Meta_Only_met12345678")
        empty_dir = os.path.join(sources_root, "[Ch] Empty_Dir_emp12345678")
        non_source_dir = os.path.join(sources_root, "not_a_source_dir")
        os.makedirs(local_dir, exist_ok=True)
        os.makedirs(meta_dir, exist_ok=True)
        os.makedirs(empty_dir, exist_ok=True)
        os.makedirs(non_source_dir, exist_ok=True)

        with open(os.path.join(local_dir, "full.mp4"), "wb") as lf:
            lf.write(b"raw-video")
        with open(os.path.join(meta_dir, "metadata.json"), "w", encoding="utf-8") as mf:
            json.dump({"video_id": "met12345678", "title": "Meta Only"}, mf)

        cold_adapter = FakeMediaAdapter()
        cold_transcoder = MediaTranscoder(adapter=cold_adapter)
        cold_repo = AssetRepository(
            output_dir=self.output_dir,
            youtube_client=self.mock_client,
            media_transcoder=cold_transcoder,
        )

        ids = cold_repo.list_cached_video_ids()
        self.assertEqual(ids, {"loc12345678", "met12345678"})
        self.assertEqual([c for c in cold_adapter.calls if c[0] == "ffprobe_info"], [])

    def test_main_lifespan_startup_prune_uses_list_cached_video_ids(self):
        import threading
        from unittest.mock import AsyncMock, MagicMock, patch
        from fastapi.testclient import TestClient
        import main

        done_event = threading.Event()
        captured_ids = None

        def capture_prune(valid_video_ids=None):
            nonlocal captured_ids
            captured_ids = valid_video_ids
            done_event.set()

        mock_store = MockAssetStore(
            cached_videos=[
                {"video_id": "vid12345678"},
                {"video_id": "vid87654321"},
            ]
        )

        mock_stream_proxy = MagicMock()
        mock_stream_proxy.prune_cache.side_effect = capture_prune
        mock_stream_proxy.aclose = AsyncMock()

        with patch.object(main, "asset_repository", mock_store), patch.object(
            main, "stream_proxy", mock_stream_proxy
        ), patch.object(main, "render_engine", MagicMock()), patch.object(
            main, "speech_transcriber", MagicMock()
        ), patch.object(main, "face_tracker", MagicMock()):
            with TestClient(main.app):
                self.assertTrue(done_event.wait(timeout=3.0))

        self.assertEqual(captured_ids, {"vid12345678", "vid87654321"})
        self.assertIn(("list_cached_video_ids",), mock_store.calls)
        self.assertFalse(any(c[0] == "list_cached_videos" for c in mock_store.calls))

    def test_warm_get_cached_video_avoids_scandir_and_recovers_on_rename_or_delete(self):
        from unittest.mock import patch

        url = "https://youtube.com/watch?v=abc12345678"
        original_folder = "[Test Channel] Original_Title_abc12345678"
        renamed_folder = "[Test Channel] Renamed_Title_abc12345678"
        original_path = os.path.join(self.output_dir, "sources", original_folder)
        renamed_path = os.path.join(self.output_dir, "sources", renamed_folder)
        os.makedirs(original_path, exist_ok=True)
        meta_path = os.path.join(original_path, "metadata.json")
        with open(meta_path, "w", encoding="utf-8") as mf:
            json.dump(
                {
                    "video_id": "abc12345678",
                    "title": "Original Title",
                    "channel": "Test Channel",
                    "added_at": 1700000000.0,
                    "duration": 60.0,
                    "width": 1280,
                    "height": 720,
                    "fps": 30.0,
                },
                mf,
            )

        # Warm the secondary video_id -> folder_name index
        first = self.repo.get_cached_video(url)
        self.assertIsNotNone(first)
        assert first is not None
        self.assertEqual(first["title"], "Original Title")

        real_scandir = os.scandir
        scandir_count = 0

        def counting_scandir(path="."):
            nonlocal scandir_count
            scandir_count += 1
            return real_scandir(path)

        with patch("core.asset_repository.os.scandir", side_effect=counting_scandir):
            warm = self.repo.get_cached_video(url)
            self.assertIsNotNone(warm)
            assert warm is not None
            self.assertEqual(warm["title"], "Original Title")
            self.assertEqual(scandir_count, 0)

            # Updating metadata.json refreshes via stat without directory scan
            with open(meta_path, "w", encoding="utf-8") as mf:
                json.dump(
                    {
                        "video_id": "abc12345678",
                        "title": "Updated Longer Title",
                        "channel": "Test Channel",
                        "added_at": 1700000000.0,
                        "duration": 60.0,
                        "width": 1280,
                        "height": 720,
                        "fps": 30.0,
                    },
                    mf,
                )
            refreshed = self.repo.get_cached_video(url)
            self.assertIsNotNone(refreshed)
            assert refreshed is not None
            self.assertEqual(refreshed["title"], "Updated Longer Title")
            self.assertEqual(scandir_count, 0)

            # External folder rename falls back to scandir once, then re-indexes
            os.rename(original_path, renamed_path)
            recovered = self.repo.get_cached_video(url)
            self.assertIsNotNone(recovered)
            assert recovered is not None
            self.assertEqual(recovered["folder_name"], renamed_folder)
            self.assertEqual(scandir_count, 1)

            warm_after_rename = self.repo.get_cached_video(url)
            self.assertIsNotNone(warm_after_rename)
            assert warm_after_rename is not None
            self.assertEqual(warm_after_rename["folder_name"], renamed_folder)
            self.assertEqual(scandir_count, 1)

        # Deleting removes the folder and evicts the secondary index entry
        self.assertEqual(self.repo.delete_cached_video(renamed_folder), 1)
        self.assertIsNone(self.repo.get_cached_video(url))

    def test_hook_writes_are_atomic_and_reject_traversal(self):
        from unittest.mock import patch

        folder_name = "[Test] Atomic_Hooks_atm12345678"
        folder_path = os.path.join(self.output_dir, "sources", folder_name)
        os.makedirs(folder_path, exist_ok=True)
        hooks_path = os.path.join(folder_path, "hooks.json")
        initial_hooks = [{"start": 1.0, "end": 5.0, "title": "Init"}]
        with open(hooks_path, "w", encoding="utf-8") as hf:
            json.dump(initial_hooks, hf)

        real_replace = os.replace
        replaced_targets = []

        def spy_replace(src, dst):
            replaced_targets.append(os.path.basename(dst))
            return real_replace(src, dst)

        with patch("core.asset_repository.os.replace", side_effect=spy_replace):
            updated = self.repo.update_source_hooks(
                folder_name, [{"start": 2.0, "end": 8.0, "title": "Updated"}]
            )
            self.assertTrue(updated)
            saved = self.repo.add_saved_hook(
                folder_name, {"start": 2.0, "end": 8.0, "text": "Saved"}
            )
            hook_id = saved[0]["_id"]
            cleared = self.repo.delete_saved_hook(folder_name, hook_id)
            self.assertEqual(cleared, [])

        self.assertEqual(replaced_targets, ["hooks.json", "saved_hooks.json", "saved_hooks.json"])
        self.assertEqual([n for n in os.listdir(folder_path) if n.endswith(".tmp")], [])

        # Failure mid-write leaves original hooks.json intact and cleans up temp file
        before_fail = json.loads(open(hooks_path, "r", encoding="utf-8").read())
        with patch("core.asset_repository.json.dump", side_effect=RuntimeError("disk full")):
            with self.assertRaises(RuntimeError):
                self.repo.update_source_hooks(
                    folder_name, [{"start": 9.0, "end": 12.0, "title": "Corrupt"}]
                )
        after_fail = json.loads(open(hooks_path, "r", encoding="utf-8").read())
        self.assertEqual(after_fail, before_fail)
        self.assertEqual([n for n in os.listdir(folder_path) if n.endswith(".tmp")], [])

        # Traversal rejected across all hook operations
        for bad_folder in ("../escape", "bad/folder", ".."):
            with self.assertRaises(ValueError):
                self.repo.update_source_hooks(bad_folder, [])
            with self.assertRaises(ValueError):
                self.repo.get_saved_hooks(bad_folder)
            with self.assertRaises(ValueError):
                self.repo.add_saved_hook(bad_folder, {"start": 0.0, "end": 1.0})
            with self.assertRaises(ValueError):
                self.repo.delete_saved_hook(bad_folder, "id-1")

        # Cross-folder symlink inside source_dir must be rejected
        sibling_name = "[Test] Sibling_Hooks_sib12345678"
        sibling_path = os.path.join(self.output_dir, "sources", sibling_name)
        os.makedirs(sibling_path, exist_ok=True)
        sibling_hooks = os.path.join(sibling_path, "hooks.json")
        with open(sibling_hooks, "w", encoding="utf-8") as sf:
            json.dump([{"start": 0.0, "end": 1.0, "title": "Sibling"}], sf)
        cross_folder = "[Test] Cross_Link_crs12345678"
        cross_path = os.path.join(self.output_dir, "sources", cross_folder)
        os.makedirs(cross_path, exist_ok=True)
        os.symlink(sibling_hooks, os.path.join(cross_path, "hooks.json"))
        with self.assertRaises(ValueError):
            self.repo.update_source_hooks(cross_folder, [])

        # Intra-folder symlink pointing to another file inside the same folder must be rejected
        intra_folder = "[Test] Intra_Link_int12345678"
        intra_path = os.path.join(self.output_dir, "sources", intra_folder)
        os.makedirs(intra_path, exist_ok=True)
        intra_meta = os.path.join(intra_path, "metadata.json")
        original_meta = {"video_id": "int12345678", "title": "Keep Me"}
        with open(intra_meta, "w", encoding="utf-8") as mf:
            json.dump(original_meta, mf)
        os.symlink(intra_meta, os.path.join(intra_path, "hooks.json"))
        with self.assertRaises(ValueError):
            self.repo.update_source_hooks(intra_folder, [])
        with open(intra_meta, "r", encoding="utf-8") as mf:
            self.assertEqual(json.load(mf), original_meta)

    def test_update_hook_bounds_syncs_hooks_and_saved_hooks_and_preserves_originals(self):
        folder_name = "[Test] Bounds_Sync_bnd12345678"
        folder_path = os.path.join(self.output_dir, "sources", folder_name)
        os.makedirs(folder_path, exist_ok=True)
        hooks_path = os.path.join(folder_path, "hooks.json")
        saved_path = os.path.join(folder_path, "saved_hooks.json")
        meta_path = os.path.join(folder_path, "metadata.json")

        original_analyzed_at = 1700000123.5
        with open(meta_path, "w", encoding="utf-8") as mf:
            json.dump({"video_id": "bnd12345678", "title": "Bounds Test", "last_analyzed_at": original_analyzed_at}, mf)

        with open(hooks_path, "w", encoding="utf-8") as hf:
            json.dump([
                {"start": 10.0, "end": 25.0, "duration": 15.0, "duration_seconds": 15.0, "theme": "Main Hook"},
                {"start": 50.0, "end": 70.0, "duration": 20.0, "theme": "Other Hook"},
            ], hf)

        with open(saved_path, "w", encoding="utf-8") as sf:
            json.dump([
                {"_id": "saved-main", "start": 10.0, "end": 25.0, "duration": 15.0, "duration_seconds": 15.0, "theme": "Main Hook"},
                {"_id": "saved-only", "start": 80.0, "end": 95.0, "duration": 15.0, "theme": "Orphan Saved Hook"},
            ], sf)

        # First edit sets originalStart/originalEnd and updates both hooks.json and saved_hooks.json
        res1 = self.repo.update_hook_bounds(
            folder_name,
            previous_start=10.0,
            previous_end=25.0,
            new_start=12.0,
            new_end=28.0,
            theme="Main Hook",
        )
        self.assertIsNotNone(res1["hooks"])
        self.assertIsNotNone(res1["saved_hooks"])
        hooks_after_1 = json.loads(open(hooks_path, "r", encoding="utf-8").read())
        saved_after_1 = json.loads(open(saved_path, "r", encoding="utf-8").read())
        self.assertEqual(hooks_after_1[0]["start"], 12.0)
        self.assertEqual(hooks_after_1[0]["end"], 28.0)
        self.assertEqual(hooks_after_1[0]["duration"], 16.0)
        self.assertEqual(hooks_after_1[0]["duration_seconds"], 16.0)
        self.assertEqual(hooks_after_1[0]["originalStart"], 10.0)
        self.assertEqual(hooks_after_1[0]["originalEnd"], 25.0)
        self.assertEqual(hooks_after_1[1]["start"], 50.0)
        self.assertEqual(saved_after_1[0]["start"], 12.0)
        self.assertEqual(saved_after_1[0]["end"], 28.0)
        self.assertEqual(saved_after_1[0]["duration"], 16.0)
        self.assertEqual(saved_after_1[0]["duration_seconds"], 16.0)
        self.assertEqual(saved_after_1[0]["originalStart"], 10.0)
        self.assertEqual(saved_after_1[0]["originalEnd"], 25.0)

        # Second edit preserves originalStart/originalEnd even if caller passes different originals
        self.repo.update_hook_bounds(
            folder_name,
            previous_start=12.0,
            previous_end=28.0,
            new_start=14.0,
            new_end=30.0,
            original_start=12.0,
            original_end=28.0,
            theme="Main Hook",
            hook_id="saved-main",
        )
        hooks_after_2 = json.loads(open(hooks_path, "r", encoding="utf-8").read())
        saved_after_2 = json.loads(open(saved_path, "r", encoding="utf-8").read())
        self.assertEqual(hooks_after_2[0]["start"], 14.0)
        self.assertEqual(hooks_after_2[0]["end"], 30.0)
        self.assertEqual(hooks_after_2[0]["originalStart"], 10.0)
        self.assertEqual(hooks_after_2[0]["originalEnd"], 25.0)
        self.assertEqual(saved_after_2[0]["start"], 14.0)
        self.assertEqual(saved_after_2[0]["end"], 30.0)
        self.assertEqual(saved_after_2[0]["originalStart"], 10.0)
        self.assertEqual(saved_after_2[0]["originalEnd"], 25.0)

        # Hook existing only in saved_hooks.json updates cleanly without failing
        res_saved_only = self.repo.update_hook_bounds(
            folder_name,
            previous_start=80.0,
            previous_end=95.0,
            new_start=82.0,
            new_end=97.0,
            hook_id="saved-only",
        )
        self.assertIsNone(res_saved_only["hooks"])
        self.assertIsNotNone(res_saved_only["saved_hooks"])
        saved_after_3 = json.loads(open(saved_path, "r", encoding="utf-8").read())
        self.assertEqual(saved_after_3[1]["start"], 82.0)
        self.assertEqual(saved_after_3[1]["end"], 97.0)
        self.assertEqual(saved_after_3[1]["originalStart"], 80.0)
        self.assertEqual(saved_after_3[1]["originalEnd"], 95.0)

        # last_analyzed_at in metadata.json must remain untouched
        meta_after = json.loads(open(meta_path, "r", encoding="utf-8").read())
        self.assertEqual(meta_after["last_analyzed_at"], original_analyzed_at)

        # Hook existing only in hooks.json updates when saved_hooks.json does not exist
        only_gen_folder = "[Test] Only_Gen_gen12345678"
        only_gen_path = os.path.join(self.output_dir, "sources", only_gen_folder)
        os.makedirs(only_gen_path, exist_ok=True)
        with open(os.path.join(only_gen_path, "hooks.json"), "w", encoding="utf-8") as hf:
            json.dump([{"start": 5.0, "end": 20.0, "theme": "Gen Only"}], hf)
        res_gen_only = self.repo.update_hook_bounds(
            only_gen_folder,
            previous_start=5.0,
            previous_end=20.0,
            new_start=6.0,
            new_end=22.0,
            theme="Gen Only",
        )
        self.assertIsNotNone(res_gen_only["hooks"])
        self.assertIsNone(res_gen_only["saved_hooks"])

        # Path traversal must raise ValueError
        for bad_folder in ("../escape", "bad/folder", ".."):
            with self.assertRaises(ValueError):
                self.repo.update_hook_bounds(
                    bad_folder,
                    previous_start=1.0,
                    previous_end=2.0,
                    new_start=2.0,
                    new_end=3.0,
                )

    def test_content_mode_defaults_legacy_metadata_and_persists_updates(self):
        legacy_folder = "[Test] Legacy_Mode_leg12345678"
        legacy_dir = os.path.join(self.output_dir, "sources", legacy_folder)
        os.makedirs(legacy_dir, exist_ok=True)
        with open(os.path.join(legacy_dir, "metadata.json"), "w", encoding="utf-8") as mf:
            json.dump(
                {
                    "video_id": "leg12345678",
                    "title": "Legacy Video",
                    "channel": "Test Channel",
                    "added_at": 1700000100.0,
                    "duration": 120.0,
                    "width": 1280,
                    "height": 720,
                    "fps": 30.0,
                },
                mf,
            )

        by_folder = self.repo.get_cached_video_by_folder(legacy_folder)
        assert by_folder is not None
        self.assertEqual(by_folder["content_mode"], "podcast")

        self.mock_client.extract_video_id = lambda url: url.split("v=")[-1]
        by_url = self.repo.get_cached_video("https://youtube.com/watch?v=leg12345678")
        assert by_url is not None
        self.assertEqual(by_url["content_mode"], "podcast")

        listed = self.repo.list_cached_videos(page=1, limit=10)
        self.assertEqual(listed["videos"][0]["content_mode"], "podcast")

        # Update mode to gaming via set_source_content_mode and verify persistence via cold repository
        updated_mode = self.repo.set_source_content_mode(legacy_folder, "gaming")
        self.assertEqual(updated_mode, "gaming")
        refreshed = self.repo.get_cached_video_by_folder(legacy_folder)
        assert refreshed is not None
        self.assertEqual(refreshed["content_mode"], "gaming")
        cold_repo = AssetRepository(
            output_dir=self.output_dir,
            youtube_client=self.mock_client,
            media_transcoder=self.repo.transcoder,
        )
        cold_refreshed = cold_repo.get_cached_video_by_folder(legacy_folder)
        assert cold_refreshed is not None
        self.assertEqual(cold_refreshed["content_mode"], "gaming")

        # Invalid mode and path traversal fail loudly
        with self.assertRaises(ValueError):
            self.repo.set_source_content_mode(legacy_folder, "sports")
        with self.assertRaises(ValueError):
            self.repo.set_source_content_mode("../escape", "gaming")

        # Missing folder returns None
        self.assertIsNone(self.repo.set_source_content_mode("missing_folder_zzz99999999", "gaming"))

        # ensure_source_entry persists explicit content_mode across a cold repository reload
        created = self.repo.ensure_source_entry(
            "https://youtube.com/watch?v=gam12345678",
            prefetched_info={
                "id": "gam12345678",
                "title": "Gaming Match",
                "channel": "Gamer",
                "duration": 240.0,
                "width": 1920,
                "height": 1080,
                "fps": 60.0,
            },
            download_thumbnail=False,
            content_mode="gaming",
        )
        self.assertEqual(created["content_mode"], "gaming")
        cold_created = cold_repo.get_cached_video_by_folder(created["folder_name"])
        assert cold_created is not None
        self.assertEqual(cold_created["content_mode"], "gaming")

    def test_heatmap_chapters_and_discovery_signals_persist_across_reload(self):
        self.mock_client.extract_video_id = lambda url: url.split("v=")[-1]
        created = self.repo.ensure_source_entry(
            "https://youtube.com/watch?v=sig12345678",
            prefetched_info={
                "id": "sig12345678",
                "title": "Signal VOD",
                "channel": "Gamer",
                "duration": 240.0,
                "width": 1920,
                "height": 1080,
                "fps": 60.0,
                "heatmap": [
                    {"start_time": 40.0, "end_time": 50.0, "value": 1.5},
                    {"start_time": 10.0, "end_time": 20.0, "value": 0.3},
                ],
                "chapters": [
                    {"start_time": 0.0, "end_time": 60.0, "title": "Round 1"},
                ],
            },
            download_thumbnail=False,
            content_mode="gaming",
        )
        folder = created["folder_name"]
        self.assertEqual(
            created["heatmap"],
            [
                {"start_time": 10.0, "end_time": 20.0, "value": 0.2},
                {"start_time": 40.0, "end_time": 50.0, "value": 1.0},
            ],
        )
        self.assertEqual(
            created["chapters"],
            [{"start_time": 0.0, "end_time": 60.0, "title": "Round 1"}],
        )

        cold_repo = AssetRepository(
            output_dir=self.output_dir,
            youtube_client=self.mock_client,
            media_transcoder=self.repo.transcoder,
        )
        reloaded = cold_repo.get_cached_video_by_folder(folder)
        assert reloaded is not None
        self.assertEqual(reloaded["heatmap"], created["heatmap"])
        self.assertEqual(reloaded["chapters"], created["chapters"])
        listed = cold_repo.list_cached_videos(page=1, limit=10)
        matched = next(v for v in listed["videos"] if v["folder_name"] == folder)
        self.assertTrue(matched["has_heatmap"])

        # Missing discovery_signals.json returns None
        self.assertIsNone(cold_repo.load_discovery_signals(folder))

        # Round-trip compact discovery signals atomically
        saved = cold_repo.save_discovery_signals(
            folder,
            {
                "content_mode": "gaming",
                "heatmap": created["heatmap"],
                "chapters": created["chapters"],
                "audio_peaks": [
                    {
                        "time": 44.5,
                        "start": 43.0,
                        "end": 46.0,
                        "score": 0.91,
                        "energy": 0.9,
                        "onset": 0.7,
                        "silence_to_spike": 0.8,
                        "kind": "silence_to_spike",
                    }
                ],
                "audio_analyzed": True,
                "transcript_checked": True,
            },
        )
        self.assertTrue(saved)
        loaded = self.repo.load_discovery_signals(folder)
        assert loaded is not None
        self.assertEqual(loaded["content_mode"], "gaming")
        self.assertEqual(loaded["heatmap"], created["heatmap"])
        self.assertEqual(loaded["chapters"], created["chapters"])
        self.assertEqual(len(loaded["audio_peaks"]), 1)
        self.assertEqual(loaded["audio_peaks"][0]["time"], 44.5)
        self.assertTrue(loaded["audio_analyzed"])
        self.assertTrue(loaded["transcript_checked"])

        # Corrupt JSON returns None cleanly
        signals_path = os.path.join(self.output_dir, "sources", folder, "discovery_signals.json")
        with open(signals_path, "w", encoding="utf-8") as sf:
            sf.write("{not valid json")
        self.assertIsNone(self.repo.load_discovery_signals(folder))

        # Path traversal fails loudly and missing folder returns False
        with self.assertRaises(ValueError):
            self.repo.save_discovery_signals("../escape", {"content_mode": "gaming"})
        with self.assertRaises(ValueError):
            self.repo.load_discovery_signals("../escape")
        self.assertFalse(self.repo.save_discovery_signals("missing_folder_zzz99999999", {"content_mode": "gaming"}))






