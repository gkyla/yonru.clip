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


def _setup_font_workspace(tmp_path, fonts, mock_responses=None):
    """Create an isolated font workspace with manifest and FontManager."""
    font_dir = tmp_path / "shared" / "remotion" / "src" / "assets" / "fonts"
    remotion_src = tmp_path / "shared" / "remotion" / "src"
    ui_css = remotion_src / "ui-fonts.css"
    editor_css = remotion_src / "editor-fonts.css"
    remotion_css = remotion_src / "fonts.css"
    manifest_file = tmp_path / "shared" / "fonts_manifest.json"

    os.makedirs(font_dir, exist_ok=True)
    os.makedirs(manifest_file.parent, exist_ok=True)
    manifest_file.write_text(json.dumps({"fonts": fonts}), encoding="utf-8")

    mock_downloader = MockFontDownloaderClient(mock_responses)
    manager = download_fonts.FontManager(
        manifest_path=str(manifest_file),
        font_dir=str(font_dir),
        ui_css=str(ui_css),
        editor_css=str(editor_css),
        remotion_css=str(remotion_css),
        downloader=mock_downloader,
    )
    return {
        "manager": manager,
        "downloader": mock_downloader,
        "font_dir": font_dir,
        "ui_css": ui_css,
        "editor_css": editor_css,
        "remotion_css": remotion_css,
    }


def test_font_manager_sync_downloads_missing_and_compiles_split_css(tmp_path):
    """
    TDD Test: Verify FontManager downloads into canonical shared/remotion/src/assets/fonts
    and emits split ui-fonts.css (Outfit only), editor-fonts.css (remaining fonts),
    and barrel fonts.css without creating legacy frontend/app/assets/css/fonts.css.
    """
    assert download_fonts.DEFAULT_FONT_DIR == "shared/remotion/src/assets/fonts"
    assert download_fonts.DEFAULT_UI_CSS == "shared/remotion/src/ui-fonts.css"
    assert download_fonts.DEFAULT_EDITOR_CSS == "shared/remotion/src/editor-fonts.css"
    assert download_fonts.DEFAULT_REMOTION_CSS == "shared/remotion/src/fonts.css"
    assert "outfit" in download_fonts.DEFAULT_UI_FONT_IDS

    legacy_frontend_css = tmp_path / "frontend" / "app" / "assets" / "css" / "fonts.css"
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
    workspace = _setup_font_workspace(
        tmp_path,
        fonts=[
            {"name": "Bebas Neue", "id": "bebas-neue"},
            {"name": "Outfit", "id": "outfit"},
        ],
        mock_responses=mock_responses,
    )
    font_dir = workspace["font_dir"]
    ui_css = workspace["ui_css"]
    editor_css = workspace["editor_css"]
    remotion_css = workspace["remotion_css"]
    mock_downloader = workspace["downloader"]
    manager = workspace["manager"]

    # Pre-create Outfit font to simulate an existing canonical asset
    outfit_font_file = font_dir / "outfit" / "outfit-400-normal.woff2"
    os.makedirs(outfit_font_file.parent, exist_ok=True)
    outfit_font_file.write_bytes(b"existing-asset")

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


def test_font_manager_sync_skips_italics_and_prunes_stale_woff2(tmp_path):
    """
    TDD Test: Verify FontManager defaults to normal-only font styles,
    skips downloading or emitting italic @font-face variants, and prunes
    stale non-expected .woff2 files (such as legacy *-italic.woff2) per font.
    """
    assert download_fonts.DEFAULT_FONT_STYLES == frozenset({"normal"})

    mock_responses = {
        "montserrat": {
            "variants": [
                {
                    "fontWeight": "400",
                    "fontStyle": "normal",
                    "woff2": "https://fonts.gwfh.com/montserrat-400-normal.woff2",
                },
                {
                    "fontWeight": "400",
                    "fontStyle": "italic",
                    "woff2": "https://fonts.gwfh.com/montserrat-400-italic.woff2",
                },
                {
                    "fontWeight": "700",
                    "fontStyle": "normal",
                    "woff2": "https://fonts.gwfh.com/montserrat-700-normal.woff2",
                },
                {
                    "fontWeight": "700",
                    "fontStyle": "italic",
                    "woff2": "https://fonts.gwfh.com/montserrat-700-italic.woff2",
                },
            ]
        },
        "outfit": {
            "variants": [
                {
                    "fontWeight": "400",
                    "fontStyle": "normal",
                    "woff2": "https://fonts.gwfh.com/outfit-400-normal.woff2",
                },
                {
                    "fontWeight": "400",
                    "fontStyle": "italic",
                    "woff2": "https://fonts.gwfh.com/outfit-400-italic.woff2",
                },
            ]
        },
    }
    workspace = _setup_font_workspace(
        tmp_path,
        fonts=[
            {"name": "Montserrat", "id": "montserrat"},
            {"name": "Outfit", "id": "outfit"},
        ],
        mock_responses=mock_responses,
    )
    font_dir = workspace["font_dir"]
    ui_css = workspace["ui_css"]
    editor_css = workspace["editor_css"]
    mock_downloader = workspace["downloader"]
    manager = workspace["manager"]

    os.makedirs(font_dir / "montserrat", exist_ok=True)
    existing_normal = font_dir / "montserrat" / "montserrat-400-normal.woff2"
    stale_italic = font_dir / "montserrat" / "montserrat-400-italic.woff2"
    existing_normal.write_bytes(b"existing-normal")
    stale_italic.write_bytes(b"stale-italic")

    assert manager.sync() is True

    # Downloaded only missing normal variants, never italic variants or existing normal
    assert "https://fonts.gwfh.com/montserrat-700-normal.woff2" in mock_downloader.downloaded_urls
    assert "https://fonts.gwfh.com/outfit-400-normal.woff2" in mock_downloader.downloaded_urls
    assert "https://fonts.gwfh.com/montserrat-400-normal.woff2" not in mock_downloader.downloaded_urls
    assert not any("italic" in url for url in mock_downloader.downloaded_urls)

    # Normal asset kept, stale italic asset pruned from disk
    assert existing_normal.is_file()
    assert not stale_italic.exists()

    # Emitted CSS contains normal @font-face declarations only
    editor_content = editor_css.read_text(encoding="utf-8")
    ui_content = ui_css.read_text(encoding="utf-8")
    assert "font-style: italic" not in editor_content
    assert "font-style: italic" not in ui_content
    assert "montserrat-400-normal.woff2" in editor_content
    assert "montserrat-700-normal.woff2" in editor_content
    assert "outfit-400-normal.woff2" in ui_content


def test_font_manager_sync_preserves_existing_files_when_fetch_fails(tmp_path):
    """
    TDD Test: When fetching variants for a font fails, FontManager must not prune
    pre-existing .woff2 files in that font's directory.
    """
    workspace = _setup_font_workspace(
        tmp_path,
        fonts=[{"name": "Montserrat", "id": "montserrat"}],
        mock_responses={},
    )
    font_dir = workspace["font_dir"]
    manager = workspace["manager"]

    os.makedirs(font_dir / "montserrat", exist_ok=True)
    existing_normal = font_dir / "montserrat" / "montserrat-400-normal.woff2"
    existing_italic = font_dir / "montserrat" / "montserrat-400-italic.woff2"
    existing_normal.write_bytes(b"existing-normal")
    existing_italic.write_bytes(b"existing-italic")

    assert manager.sync() is True
    assert existing_normal.is_file()
    assert existing_italic.is_file()


def test_font_manager_sync_blocks_font_id_path_traversal_and_preserves_symlink_targets(tmp_path):
    """
    TDD Test: FontManager.sync must block font_id path traversal outside font_dir
    and unlink symlinks during pruning without deleting their external target files.
    """
    outside_dir = tmp_path / "outside_secret"
    outside_dir.mkdir(parents=True)
    keep_outside = outside_dir / "keep-400-italic.woff2"
    symlink_target = outside_dir / "target-400-italic.woff2"
    keep_outside.write_bytes(b"keep-outside")
    symlink_target.write_bytes(b"target")

    font_dir = tmp_path / "shared" / "remotion" / "src" / "assets" / "fonts"
    rel_traversal = os.path.relpath(outside_dir, font_dir)

    mock_responses = {
        "montserrat": {
            "variants": [
                {
                    "fontWeight": "400",
                    "fontStyle": "normal",
                    "woff2": "https://fonts.gwfh.com/montserrat-400-normal.woff2",
                }
            ]
        },
        "outfit": {
            "variants": [
                {
                    "fontWeight": "400",
                    "fontStyle": "normal",
                    "woff2": "https://fonts.gwfh.com/outfit-400-normal.woff2",
                }
            ]
        },
    }
    workspace = _setup_font_workspace(
        tmp_path,
        fonts=[
            {"name": "Evil Escape", "id": rel_traversal},
            {"name": "Montserrat", "id": "montserrat"},
            {"name": "Outfit", "id": "outfit"},
        ],
        mock_responses=mock_responses,
    )
    os.makedirs(font_dir / "montserrat", exist_ok=True)
    stale_symlink = font_dir / "montserrat" / "montserrat-400-italic.woff2"
    os.symlink(symlink_target, stale_symlink)

    assert workspace["manager"].sync() is True
    assert keep_outside.is_file()
    assert symlink_target.is_file()
    assert symlink_target.read_bytes() == b"target"
    assert not os.path.lexists(stale_symlink)
    assert not any(str(outside_dir) in p for p in workspace["downloader"].written_files)
    assert "font-family: 'Montserrat';" in workspace["editor_css"].read_text(encoding="utf-8")
    assert "font-family: 'Outfit';" in workspace["ui_css"].read_text(encoding="utf-8")


def test_font_manager_sync_prints_indexed_progress(tmp_path, capsys):
    """FontManager.sync emits [i/N] progress lines for live launcher sub-progress tracking."""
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
    workspace = _setup_font_workspace(
        tmp_path,
        fonts=[
            {"name": "Bebas Neue", "id": "bebas-neue"},
            {"name": "Outfit", "id": "outfit"},
        ],
        mock_responses=mock_responses,
    )
    assert workspace["manager"].sync() is True
    out = capsys.readouterr().out
    assert "Processing [1/2] Bebas Neue (bebas-neue)..." in out
    assert "Processing [2/2] Outfit (outfit)..." in out
