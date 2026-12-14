import os
import requests
import json
from abc import ABC, abstractmethod

# Default Configuration
DEFAULT_MANIFEST_PATH = "shared/fonts_manifest.json"
DEFAULT_FONT_DIR = "shared/remotion/src/assets/fonts"
DEFAULT_UI_CSS = "shared/remotion/src/ui-fonts.css"
DEFAULT_EDITOR_CSS = "shared/remotion/src/editor-fonts.css"
DEFAULT_REMOTION_CSS = "shared/remotion/src/fonts.css"
DEFAULT_UI_FONT_IDS = frozenset({"outfit"})
DEFAULT_FONT_STYLES = frozenset({"normal"})
API_BASE = "https://gwfh.mranftl.com/api/fonts"


class FontDownloaderClient(ABC):
    """
    Abstract port/seam defining Font Downloader I/O operations.
    Allows clean, in-process mocked substitutions during test runs.
    """
    @abstractmethod
    def fetch_json(self, url: str) -> dict:
        pass

    @abstractmethod
    def download_file(self, url: str, dest_path: str) -> None:
        pass


class ProdFontDownloaderClient(FontDownloaderClient):
    """
    Production adapter implementing true network and disk I/O operations.
    """
    def fetch_json(self, url: str) -> dict:
        response = requests.get(url, timeout=10)
        response.raise_for_status()
        return response.json()

    def download_file(self, url: str, dest_path: str) -> None:
        print(f"Downloading {url} to {dest_path}...", flush=True)
        response = requests.get(url, stream=True, timeout=30)
        response.raise_for_status()

        # Absolute path validation to block directory traversals
        dest_abs = os.path.abspath(dest_path)
        base_abs = os.path.abspath(os.path.dirname(dest_path))
        if not dest_abs.startswith(base_abs):
            raise ValueError(f"Path traversal detected: {dest_path}")

        os.makedirs(os.path.dirname(dest_path), exist_ok=True)
        with open(dest_path, 'wb') as f:
            for chunk in response.iter_content(chunk_size=8192):
                f.write(chunk)


class FontManager:
    """
    A deep module that encapsulates the synchronization lifecycle of Google fonts.
    Reads from a single source manifest, stores woff2 binaries once inside the
    canonical Remotion asset store, and emits split UI vs. editor stylesheets.
    """
    def __init__(self,
                 manifest_path: str = DEFAULT_MANIFEST_PATH,
                 font_dir: str = DEFAULT_FONT_DIR,
                 ui_css: str = DEFAULT_UI_CSS,
                 editor_css: str = DEFAULT_EDITOR_CSS,
                 remotion_css: str = DEFAULT_REMOTION_CSS,
                 ui_font_ids: frozenset[str] = DEFAULT_UI_FONT_IDS,
                 allowed_styles: frozenset[str] = DEFAULT_FONT_STYLES,
                 downloader: FontDownloaderClient | None = None):
        self.manifest_path = manifest_path
        self.font_dir = font_dir
        self.ui_css = ui_css
        self.editor_css = editor_css
        self.remotion_css = remotion_css
        self.ui_font_ids = ui_font_ids
        self.allowed_styles = frozenset(s.strip().lower() for s in allowed_styles)
        self.downloader = downloader or ProdFontDownloaderClient()

    def _compile_font_face(self, font_name: str, style: str, weight: str, rel_path: str) -> str:
        """Helper to build a clean standard @font-face CSS declaration block."""
        return f"""@font-face {{
  font-family: '{font_name}';
  font-style: {style};
  font-weight: {weight};
  font-display: swap;
  src: url('{rel_path}') format('woff2');
}}"""

    @staticmethod
    def _relative_css_import(from_css: str, target_css: str) -> str:
        rel = os.path.relpath(target_css, os.path.dirname(os.path.abspath(from_css))).replace("\\", "/")
        return rel if rel.startswith(".") else f"./{rel}"

    @staticmethod
    def _is_strictly_inside(base_dir: str, target_path: str) -> bool:
        """Return True only when resolved target_path stays strictly inside resolved base_dir."""
        real_base = os.path.realpath(base_dir)
        real_target = os.path.realpath(target_path)
        try:
            return os.path.commonpath([real_base, real_target]) == real_base and real_target != real_base
        except ValueError:
            return False

    def _prune_stale_font_files(self, font_subdir: str, expected_filenames: set[str]) -> None:
        """Remove stale .woff2 files from a synced font directory when no longer expected."""
        if not expected_filenames or os.path.islink(font_subdir) or not os.path.isdir(font_subdir):
            return
        if not self._is_strictly_inside(self.font_dir, font_subdir):
            return

        real_subdir = os.path.realpath(font_subdir)
        try:
            entries = os.listdir(real_subdir)
        except OSError:
            return

        for entry in entries:
            if not entry.endswith(".woff2") or entry in expected_filenames:
                continue
            stale_path = os.path.join(real_subdir, entry)
            real_parent = os.path.realpath(os.path.dirname(os.path.abspath(stale_path)))
            try:
                parent_inside = os.path.commonpath([real_subdir, real_parent]) == real_subdir
            except ValueError:
                parent_inside = False
            if not parent_inside:
                continue

            if os.path.islink(stale_path):
                try:
                    os.unlink(stale_path)
                except OSError:
                    pass
                continue

            if self._is_strictly_inside(real_subdir, stale_path) and os.path.isfile(stale_path):
                try:
                    os.unlink(stale_path)
                except OSError:
                    pass

    def sync(self) -> bool:
        """
        Executes the atomic self-healing synchronization sequence.
        Returns True if successful, False otherwise.
        """
        if not os.path.exists(self.manifest_path):
            print(f"Manifest file missing: {self.manifest_path}")
            return False

        try:
            with open(self.manifest_path, 'r', encoding='utf-8') as f:
                manifest_data = json.load(f)
        except Exception as e:
            print(f"Failed to parse manifest: {e}")
            return False

        fonts_list = manifest_data.get("fonts", [])
        total_fonts = sum(1 for f in fonts_list if f.get("id") and f.get("name"))
        font_index = 0
        ui_css_content = []
        editor_css_content = []

        for font in fonts_list:
            font_id = font.get("id")
            font_name = font.get("name")
            if not font_id or not font_name:
                continue

            font_index += 1
            font_subdir = os.path.join(self.font_dir, font_id)
            if os.path.islink(font_subdir) or not self._is_strictly_inside(self.font_dir, font_subdir):
                print(f"Skipping unsafe font id path: {font_id}", flush=True)
                continue

            print(f"\nProcessing [{font_index}/{total_fonts}] {font_name} ({font_id})...", flush=True)
            url = f"{API_BASE}/{font_id}?subsets=latin"

            try:
                data = self.downloader.fetch_json(url)
                variants = data.get('variants', [])
                expected_filenames: set[str] = set()

                for variant in variants:
                    weight = variant.get('fontWeight')
                    style = (variant.get('fontStyle') or '').strip().lower()
                    woff2_url = variant.get('woff2')

                    if style not in self.allowed_styles:
                        continue

                    if not weight or not woff2_url:
                        print(f"No woff2 for {font_id} {weight} {style}")
                        continue

                    filename = f"{font_id}-{weight}-{style}.woff2"
                    if os.path.basename(filename) != filename or "/" in filename or "\\" in filename:
                        print(f"Skipping unsafe font filename: {filename}")
                        continue

                    dest_path = os.path.join(font_subdir, filename)
                    if not self._is_strictly_inside(font_subdir, dest_path):
                        print(f"Skipping unsafe font destination path: {dest_path}")
                        continue

                    expected_filenames.add(filename)
                    if not os.path.exists(dest_path):
                        self.downloader.download_file(woff2_url, dest_path)

                    rel_path = f"./assets/fonts/{font_id}/{filename}"
                    block = self._compile_font_face(font_name, style, weight, rel_path)
                    if font_id in self.ui_font_ids:
                        ui_css_content.append(block)
                    else:
                        editor_css_content.append(block)

                self._prune_stale_font_files(font_subdir, expected_filenames)

            except Exception as e:
                print(f"Error processing {font_id}: {e}")

        try:
            if ui_css_content:
                os.makedirs(os.path.dirname(self.ui_css), exist_ok=True)
                with open(self.ui_css, 'w', encoding='utf-8') as f:
                    f.write("\n".join(ui_css_content) + "\n")
                print(f"Generated UI CSS at {self.ui_css}")

            if editor_css_content:
                os.makedirs(os.path.dirname(self.editor_css), exist_ok=True)
                with open(self.editor_css, 'w', encoding='utf-8') as f:
                    f.write("\n".join(editor_css_content) + "\n")
                print(f"Generated Editor CSS at {self.editor_css}")

            if ui_css_content or editor_css_content:
                os.makedirs(os.path.dirname(self.remotion_css), exist_ok=True)
                imports = []
                if ui_css_content:
                    imports.append(f"@import '{self._relative_css_import(self.remotion_css, self.ui_css)}';")
                if editor_css_content:
                    imports.append(f"@import '{self._relative_css_import(self.remotion_css, self.editor_css)}';")
                with open(self.remotion_css, 'w', encoding='utf-8') as f:
                    f.write("\n".join(imports) + "\n")
                print(f"Generated Barrel CSS at {self.remotion_css}")

            return True
        except Exception as e:
            print(f"Failed to write CSS outputs: {e}")
            return False


def main():
    manager = FontManager()
    success = manager.sync()
    if success:
        print("\nDone! Fonts sync completed successfully.")
    else:
        print("\nFailed! Fonts sync encountered issues.")


if __name__ == "__main__":
    main()
