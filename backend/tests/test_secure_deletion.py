import os
import sys
import tempfile
import unittest

# Dynamic path resolution to root of backend
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from core.asset_repository import AssetRepository


class TestSecureDeletion(unittest.TestCase):
    def test_invalid_folder_names(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            repo = AssetRepository(output_dir=tmp_dir)

            # Test directory traversal characters
            with self.assertRaises(ValueError):
                repo.delete_cached_video("../../some_folder")

            with self.assertRaises(ValueError):
                repo.delete_cached_video("some_folder/../other")

            # Test invalid characters
            with self.assertRaises(ValueError):
                repo.delete_cached_video("invalid@folder")

            with self.assertRaises(ValueError):
                repo.delete_cached_video("")

    def test_valid_deletion(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            repo = AssetRepository(output_dir=tmp_dir)
            valid_names = [
                "Valid_Title_abc123-456",
                "Valid Title\u00a0abc123-456",
                "[Raditya Dika] Valid_Title_abc123-456",
            ]

            for name in valid_names:
                folder_path = os.path.join(repo.source_dir, name)
                os.makedirs(folder_path, exist_ok=True)
                with open(os.path.join(folder_path, "video.mp4"), "w", encoding="utf-8") as f:
                    f.write("placeholder")

                count = repo.delete_cached_video(name)
                self.assertEqual(count, 1)
                self.assertFalse(os.path.exists(folder_path))


if __name__ == "__main__":
    unittest.main()
