import json
import os
import sys

# Enable root imports
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "../..")))

import download_fonts


class MockFontDownloaderClient(download_fonts.FontDownloaderClient):
    """
    Mock downloader client that intercepts HTTP requests and disk writes,
    recording them for zero-flakiness deterministic unit testing.
    """

    def __init__(self, mock_gwfh_responses=None):
        self.mock_gwfh_responses = mock_gwfh_responses or {}
        self.downloaded_urls = []
        self.written_files = {}

    def fetch_json(self, url: str) -> dict:
        font_id = url.split("/")[-1].split("?")[0]
        if font_id in self.mock_gwfh_responses:
            return self.mock_gwfh_responses[font_id]
        raise Exception(f"Unexpected API call to {url}")

    def download_file(self, url: str, dest_path: str) -> None:
        self.downloaded_urls.append(url)
        self.written_files[dest_path] = b"mock-woff2-data"


def test_font_manager_sync_downloads_missing_and_compiles_split_css(tmp_path):
    """
    TDD Test: Verify FontManager downloads into canonical shared/remotion/src/assets/fonts
    and emits split ui-fonts.css (Outfit only), editor-fonts.css (remaining fonts),
    and barrel fonts.css without creating legacy frontend/app/assets/css/fonts.css.
    """
    font_dir = tmp_path / "shared" / "remotion" / "src" / "assets" / "fonts"
    remotion_src = tmp_path / "shared" / "remotion" / "src"
    ui_css = remotion_src / "ui-fonts.css"
    editor_css = remotion_src / "editor-fonts.css"
    remotion_css = remotion_src / "fonts.css"
    legacy_frontend_css = tmp_path / "frontend" / "app" / "assets" / "css" / "fonts.css"
    manifest_file = tmp_path / "shared" / "fonts_manifest.json"

    assert download_fonts.DEFAULT_FONT_DIR == "shared/remotion/src/assets/fonts"
    assert download_fonts.DEFAULT_UI_CSS == "shared/remotion/src/ui-fonts.css"
    assert download_fonts.DEFAULT_EDITOR_CSS == "shared/remotion/src/editor-fonts.css"
    assert download_fonts.DEFAULT_REMOTION_CSS == "shared/remotion/src/fonts.css"
    assert "outfit" in download_fonts.DEFAULT_UI_FONT_IDS

    os.makedirs(font_dir, exist_ok=True)
    os.makedirs(manifest_file.parent, exist_ok=True)

    manifest_data = {
        "fonts": [
            {"name": "Bebas Neue", "id": "bebas-neue"},
            {"name": "Outfit", "id": "outfit"},
        ]
    }
    with open(manifest_file, "w", encoding="utf-8") as f:
        json.dump(manifest_data, f)

    # Pre-create Outfit font to simulate an existing canonical asset
    outfit_font_file = font_dir / "outfit" / "outfit-400-normal.woff2"
    os.makedirs(outfit_font_file.parent, exist_ok=True)
    with open(outfit_font_file, "wb") as f:
        f.write(b"existing-asset")

    mock_responses = {
        "bebas-neue": {
            "variants": [
                {
                    "fontWeight": "400",
                    "fontStyle": "normal",
                    "woff2": "https://fonts.gwfh.com/bebas-neue-400.woff2",
                }
            ]
        },
        "outfit": {
            "variants": [
                {
                    "fontWeight": "400",
                    "fontStyle": "normal",
                    "woff2": "https://fonts.gwfh.com/outfit-400.woff2",
                }
            ]
        },
    }

    mock_downloader = MockFontDownloaderClient(mock_responses)

    manager = download_fonts.FontManager(
        manifest_path=str(manifest_file),
        font_dir=str(font_dir),
        ui_css=str(ui_css),
        editor_css=str(editor_css),
        remotion_css=str(remotion_css),
        downloader=mock_downloader,
    )

    assert manager.sync() is True

    # Should download ONLY missing font ("bebas-neue"), skipping "outfit"
    assert "https://fonts.gwfh.com/bebas-neue-400.woff2" in mock_downloader.downloaded_urls
    assert "https://fonts.gwfh.com/outfit-400.woff2" not in mock_downloader.downloaded_urls

    expected_bebas_dest = os.path.join(
        str(font_dir), "bebas-neue", "bebas-neue-400-normal.woff2"
    )
    assert expected_bebas_dest in mock_downloader.written_files

    # UI CSS contains Outfit only
    assert ui_css.is_file()
    ui_content = ui_css.read_text(encoding="utf-8")
    assert "font-family: 'Outfit';" in ui_content
    assert "url('./assets/fonts/outfit/outfit-400-normal.woff2')" in ui_content
    assert "Bebas Neue" not in ui_content

    # Editor CSS contains Bebas Neue only
    assert editor_css.is_file()
    editor_content = editor_css.read_text(encoding="utf-8")
    assert "font-family: 'Bebas Neue';" in editor_content
    assert "url('./assets/fonts/bebas-neue/bebas-neue-400-normal.woff2')" in editor_content
    assert "Outfit" not in editor_content

    # Remotion barrel CSS imports both split files cleanly
    assert remotion_css.is_file()
    barrel_content = remotion_css.read_text(encoding="utf-8")
    assert "@import './ui-fonts.css';" in barrel_content
    assert "@import './editor-fonts.css';" in barrel_content

    # Legacy duplicate frontend CSS must never be created
    assert not legacy_frontend_css.exists()
