import json
import os
import re
import tempfile
import threading
import uuid
from abc import ABC, abstractmethod
from typing import Any, Dict, List, Optional

from core.modular_prompt_builder import (
    PROMPT_PRESET_IDS,
    ModularCompositePromptBuilder,
)

MAX_PROMPT_DESCRIPTION_LENGTH = 160
MAX_FOLDER_NAME_LENGTH = 40
PROMPT_STORE_VERSION = 2
MIGRATED_DEFAULT_FOLDER_NAME = "General"
RESERVED_FOLDER_NAMES: frozenset[str] = frozenset({"presets"})

_StoreFileFingerprint = tuple[str, Optional[int], Optional[int], Optional[int]]
_StoreFingerprint = tuple[_StoreFileFingerprint, ...]

_RE_RICH_TEXT_HTML_TAG = re.compile(
    r"</?(?:p|div|br|span|strong|b|em|i|u|s|code|pre|ul|ol|li|h[1-6]|blockquote|hr|a|tr|td|th)(?:\s[^>]*)?/?>",
    re.IGNORECASE,
)


def normalize_prompt_template_text(prompt: Optional[str]) -> str:
    """Convert legacy rich-text HTML prompt templates into clean plain text."""
    if not isinstance(prompt, str):
        return ""
    if _RE_RICH_TEXT_HTML_TAG.search(prompt):
        return ModularCompositePromptBuilder.sanitize_archetype_text(prompt)
    return prompt


def normalize_prompt_description(description: Optional[str]) -> str:
    """Normalize a template description into a single trimmed paragraph."""
    if description is None:
        return ""
    if not isinstance(description, str):
        raise ValueError("Prompt description must be a string.")
    return re.sub(r"\s*[\r\n]+\s*", " ", description).strip()


def _sort_folders(folders: List["PromptFolderDTO"]) -> List["PromptFolderDTO"]:
    return sorted(folders, key=lambda f: (f.name.casefold(), f.name))


class PromptFolderDTO:
    def __init__(self, id: str, name: str):
        self.id = id
        self.name = name

    def to_dict(self) -> Dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
        }


class PromptDTO:
    def __init__(
        self,
        id: str,
        name: str,
        description: str = "",
        prompt: str = "",
        num_hooks: int = 10,
        auto_hooks: bool = False,
        folder_id: str = "",
    ):
        self.id = id
        self.name = name
        self.description = description
        self.prompt = prompt
        self.num_hooks = num_hooks
        self.auto_hooks = auto_hooks
        self.folder_id = folder_id

    def to_dict(self) -> Dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "description": self.description,
            "prompt": self.prompt,
            "numHooks": self.num_hooks,
            "autoHooks": self.auto_hooks,
            "folderId": self.folder_id,
        }


class PromptRepository(ABC):
    def list_presets(self) -> List[Dict[str, Any]]:
        """Return canonical read-only built-in Prompt Presets."""
        return ModularCompositePromptBuilder.list_presets()

    @staticmethod
    def ensure_not_preset_id(prompt_id: str) -> None:
        """Reject mutations or deletions targeting built-in read-only preset IDs."""
        if (prompt_id or "").strip().lower() in PROMPT_PRESET_IDS:
            raise PermissionError("Built-in presets are read-only and cannot be modified.")

    @staticmethod
    def validate_folder_name(
        name: str,
        existing_folders: List[PromptFolderDTO],
        exclude_folder_id: Optional[str] = None,
    ) -> str:
        """Validate and return a trimmed custom folder name."""
        if not isinstance(name, str) or not name.strip():
            raise ValueError("Folder name cannot be empty.")
        trimmed = name.strip()
        if len(trimmed) > MAX_FOLDER_NAME_LENGTH:
            raise ValueError(
                f"Folder name must be {MAX_FOLDER_NAME_LENGTH} characters or fewer."
            )
        folded = trimmed.casefold()
        if folded in RESERVED_FOLDER_NAMES:
            raise ValueError('"Presets" is a reserved folder name.')
        for folder in existing_folders:
            if exclude_folder_id and folder.id == exclude_folder_id:
                continue
            if folder.name.casefold() == folded:
                raise ValueError("A folder with this name already exists.")
        return trimmed

    def list_catalog(self) -> Dict[str, Any]:
        """Return canonical presets, sorted custom folders, and custom prompts."""
        return {
            "presets": self.list_presets(),
            "folders": [f.to_dict() for f in self.list_folders()],
            "prompts": [p.to_dict() for p in self.list_prompts()],
        }

    @abstractmethod
    def list_folders(self) -> List[PromptFolderDTO]:
        """List all user-created custom prompt folders sorted alphabetically."""
        pass

    @abstractmethod
    def get_folder(self, folder_id: str) -> Optional[PromptFolderDTO]:
        """Fetch a specific PromptFolderDTO by its unique ID."""
        pass

    @abstractmethod
    def create_folder(self, name: str) -> PromptFolderDTO:
        """Create a new custom prompt folder."""
        pass

    @abstractmethod
    def rename_folder(self, folder_id: str, name: str) -> PromptFolderDTO:
        """Rename an existing custom prompt folder while keeping its stable ID."""
        pass

    @abstractmethod
    def delete_folder(
        self,
        folder_id: str,
        *,
        move_to_folder_id: Optional[str] = None,
        delete_prompts: bool = False,
    ) -> Dict[str, Any]:
        """Delete a custom folder, moving or deleting its prompts when non-empty."""
        pass

    @abstractmethod
    def list_prompts(self) -> List[PromptDTO]:
        """List all available custom prompts."""
        pass

    @abstractmethod
    def get_prompt_text(self, prompt_file: str) -> Optional[str]:
        """Load the raw template text for a given prompt identifier."""
        pass

    @abstractmethod
    def get_prompt(self, id: str) -> Optional[PromptDTO]:
        """Fetch a specific PromptDTO by its unique identifier."""
        pass

    def format_prompt(
        self, prompt_id: str, variables: Optional[Dict[str, Any]] = None
    ) -> Optional[str]:
        """Interpolate runtime variables (e.g. transcript, num_hooks) into prompt template."""
        raw_text = self.get_prompt_text(prompt_id)
        if raw_text is None:
            return None
        if not variables:
            return raw_text
        formatted = raw_text
        for k, v in variables.items():
            formatted = formatted.replace(f"{{{k}}}", str(v))
        return formatted

    def validate_prompt(
        self,
        name: str,
        prompt: str,
        num_hooks: int = 10,
        description: str = "",
    ) -> bool:
        """Validate that prompt parameters conform to requirements."""
        if not name or not str(name).strip():
            raise ValueError("Prompt name cannot be empty.")
        if not prompt or not str(prompt).strip():
            raise ValueError("Prompt template text cannot be empty.")
        normalized_desc = normalize_prompt_description(description)
        if len(normalized_desc) > MAX_PROMPT_DESCRIPTION_LENGTH:
            raise ValueError(
                f"Prompt description must be {MAX_PROMPT_DESCRIPTION_LENGTH} characters or fewer."
            )
        if not isinstance(num_hooks, int) or num_hooks <= 0 or num_hooks > 50:
            raise ValueError("num_hooks must be between 1 and 50.")
        return True

    @abstractmethod
    def add_prompt(
        self,
        name: str,
        description: str,
        prompt: str,
        num_hooks: int = 10,
        auto_hooks: bool = False,
        folder_id: Optional[str] = None,
    ) -> PromptDTO:
        """Add a new custom prompt template inside an existing custom folder."""
        pass

    @abstractmethod
    def edit_prompt(
        self,
        id: str,
        name: str,
        description: str,
        prompt: str,
        num_hooks: int = 10,
        auto_hooks: bool = False,
        folder_id: Optional[str] = None,
    ) -> PromptDTO:
        """Edit an existing custom prompt template by its unique ID."""
        pass

    @abstractmethod
    def move_prompt(self, id: str, folder_id: str) -> PromptDTO:
        """Move an existing custom prompt template into another custom folder."""
        pass

    @abstractmethod
    def delete_prompt(self, id: str) -> None:
        """Delete an existing custom prompt template by its unique ID."""
        pass


class FilePromptRepository(PromptRepository):
    def __init__(self, base_dir: str):
        self.base_dir = os.path.abspath(base_dir)
        self._lock = threading.RLock()
        self._cache_fingerprint: Optional[_StoreFingerprint] = None
        self._cached_folders: Optional[List[Dict[str, Any]]] = None
        self._cached_prompts: Optional[List[Dict[str, Any]]] = None

    def _compute_store_fingerprint(self, files: List[str]) -> _StoreFingerprint:
        sig: List[_StoreFileFingerprint] = []
        for filename in files:
            path_str = os.path.join(self.base_dir, filename)
            try:
                st = os.stat(path_str)
                sig.append((filename, st.st_ino, st.st_mtime_ns, st.st_size))
            except OSError:
                sig.append((filename, None, None, None))
        return tuple(sig)

    def _clear_cache_locked(self) -> None:
        self._cache_fingerprint = None
        self._cached_folders = None
        self._cached_prompts = None

    def _set_cache_locked(
        self,
        fingerprint: _StoreFingerprint,
        folders: List[Dict[str, Any]],
        prompts: List[Dict[str, Any]],
    ) -> None:
        self._cache_fingerprint = fingerprint
        self._cached_folders = [dict(f) for f in folders]
        self._cached_prompts = [dict(p) for p in prompts]

    @staticmethod
    def _is_prompt_store_file(filename: str) -> bool:
        return (
            not filename.startswith(".")
            and filename.endswith(".json")
            and not filename.endswith(".example.json")
        )

    def _iter_prompt_files(self) -> List[str]:
        if not os.path.isdir(self.base_dir):
            return []
        files = [f for f in os.listdir(self.base_dir) if self._is_prompt_store_file(f)]
        files.sort(key=lambda name: (0 if name == "prompt.json" else 1, name))
        return files

    def _get_file_path(self, filename: str) -> str:
        safe_filename = os.path.basename(filename)
        base = os.path.realpath(self.base_dir)
        target = os.path.realpath(os.path.join(self.base_dir, safe_filename))
        if os.path.commonpath([base, target]) != base:
            raise ValueError(f"Path traversal detected: {filename}")
        return target

    @staticmethod
    def _coerce_entry_to_dict(
        entry: Dict[str, Any],
        fallback_name: str,
    ) -> tuple[Dict[str, Any], bool]:
        """Normalize a raw JSON prompt dict into canonical v2 shape."""
        modified = False
        p_id = entry.get("id")
        if not isinstance(p_id, str) or not p_id.strip():
            p_id = str(uuid.uuid4())
            modified = True

        if "suitableFor" in entry:
            modified = True

        raw_desc = entry.get("description")
        desc = normalize_prompt_description(raw_desc) if isinstance(raw_desc, str) else ""
        if "description" not in entry or entry.get("description") != desc:
            modified = True

        raw_name = entry.get("promptName")
        name = raw_name if isinstance(raw_name, str) and raw_name.strip() else fallback_name
        if "promptName" not in entry or entry.get("promptName") != name:
            modified = True

        raw_prompt = entry.get("prompt")
        prompt_text = normalize_prompt_template_text(raw_prompt)
        if "prompt" not in entry or entry.get("prompt") != prompt_text:
            modified = True

        num_hooks = entry.get("numHooks", 10)
        if not isinstance(num_hooks, int) or num_hooks <= 0 or num_hooks > 50:
            num_hooks = 10
            modified = True

        auto_hooks = bool(entry.get("autoHooks", False))
        if "autoHooks" not in entry or entry.get("autoHooks") is not auto_hooks:
            modified = True

        folder_id = entry.get("folderId")
        if not isinstance(folder_id, str):
            folder_id = ""
            modified = True

        normalized: Dict[str, Any] = {
            "id": p_id,
            "promptName": name,
            "description": desc,
            "prompt": prompt_text,
            "numHooks": num_hooks,
            "autoHooks": auto_hooks,
            "folderId": folder_id,
        }
        return normalized, modified

    @staticmethod
    def _entry_to_dto(entry: Dict[str, Any]) -> PromptDTO:
        return PromptDTO(
            id=entry["id"],
            name=entry["promptName"],
            description=entry.get("description", ""),
            prompt=entry.get("prompt", ""),
            num_hooks=entry.get("numHooks", 10),
            auto_hooks=bool(entry.get("autoHooks", False)),
            folder_id=entry.get("folderId", ""),
        )

    @staticmethod
    def _folder_dict_to_dto(folder: Dict[str, Any]) -> PromptFolderDTO:
        return PromptFolderDTO(id=folder["id"], name=folder["name"])

    @staticmethod
    def _ensure_general_folder(folders: List[Dict[str, Any]]) -> tuple[str, bool]:
        for folder in folders:
            if folder["name"].casefold() == MIGRATED_DEFAULT_FOLDER_NAME.casefold():
                return folder["id"], False
        general_id = str(uuid.uuid4())
        folders.append({"id": general_id, "name": MIGRATED_DEFAULT_FOLDER_NAME})
        return general_id, True

    def _write_store(
        self,
        folders: List[Dict[str, Any]],
        prompts: List[Dict[str, Any]],
    ) -> None:
        with self._lock:
            os.makedirs(self.base_dir, exist_ok=True)
            target_path = self._get_file_path("prompt.json")
            payload = {
                "version": PROMPT_STORE_VERSION,
                "folders": folders,
                "prompts": prompts,
            }
            fd, tmp_path = tempfile.mkstemp(
                prefix=".prompt_store_",
                suffix=".tmp",
                dir=self.base_dir,
            )
            try:
                with os.fdopen(fd, "w", encoding="utf-8") as f:
                    json.dump(payload, f, indent=4, ensure_ascii=False)
                os.replace(tmp_path, target_path)
            except Exception:
                self._clear_cache_locked()
                if os.path.exists(tmp_path):
                    os.remove(tmp_path)
                raise
            files = self._iter_prompt_files()
            if files == ["prompt.json"]:
                self._set_cache_locked(
                    self._compute_store_fingerprint(files), folders, prompts
                )
            else:
                self._clear_cache_locked()

    def _load_store(self) -> tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
        with self._lock:
            files = self._iter_prompt_files()
            if not files:
                self._set_cache_locked((), [], [])
                return [], []

            fingerprint = self._compute_store_fingerprint(files)
            if (
                self._cache_fingerprint == fingerprint
                and self._cached_folders is not None
                and self._cached_prompts is not None
            ):
                return (
                    [dict(f) for f in self._cached_folders],
                    [dict(p) for p in self._cached_prompts],
                )

            folders: List[Dict[str, Any]] = []
            prompts: List[Dict[str, Any]] = []
            seen_folder_ids: set[str] = set()
            seen_prompt_ids: set[str] = set()
            legacy_files_to_remove: List[str] = []
            needs_write = False
            had_read_error = False

            for filename in files:
                path_str = os.path.join(self.base_dir, filename)
                try:
                    with open(path_str, "r", encoding="utf-8") as f:
                        data = json.load(f)
                except Exception as e:
                    had_read_error = True
                    print(f"[FilePromptRepository] Failed to load {filename}: {e}")
                    continue

                is_v2_envelope = (
                    isinstance(data, dict)
                    and data.get("version") == PROMPT_STORE_VERSION
                    and isinstance(data.get("folders"), list)
                    and isinstance(data.get("prompts"), list)
                )

                if is_v2_envelope:
                    if filename != "prompt.json":
                        needs_write = True
                        legacy_files_to_remove.append(path_str)
                    for raw_folder in data["folders"]:
                        if not isinstance(raw_folder, dict):
                            needs_write = True
                            continue
                        f_id = raw_folder.get("id")
                        f_name = raw_folder.get("name")
                        if not isinstance(f_id, str) or not f_id.strip():
                            f_id = str(uuid.uuid4())
                            needs_write = True
                        if not isinstance(f_name, str) or not f_name.strip():
                            needs_write = True
                            continue
                        trimmed = f_name.strip()
                        if trimmed != f_name:
                            needs_write = True
                        if f_id in seen_folder_ids:
                            needs_write = True
                            continue
                        seen_folder_ids.add(f_id)
                        folders.append({"id": f_id, "name": trimmed})

                    for idx, raw_prompt in enumerate(data["prompts"]):
                        if not isinstance(raw_prompt, dict):
                            needs_write = True
                            continue
                        normalized, modified = self._coerce_entry_to_dict(
                            raw_prompt, f"{filename} - {idx + 1}"
                        )
                        if modified:
                            needs_write = True
                        if normalized["id"] in seen_prompt_ids:
                            needs_write = True
                            continue
                        seen_prompt_ids.add(normalized["id"])
                        prompts.append(normalized)
                else:
                    # Legacy flat list or single-dict prompt file
                    needs_write = True
                    if filename != "prompt.json":
                        legacy_files_to_remove.append(path_str)
                    raw_items: List[Dict[str, Any]] = []
                    if isinstance(data, list):
                        raw_items = [item for item in data if isinstance(item, dict)]
                    elif isinstance(data, dict):
                        raw_items = [data]

                    for idx, item in enumerate(raw_items):
                        normalized, _ = self._coerce_entry_to_dict(
                            item, f"{filename} - {idx + 1}" if isinstance(data, list) else filename
                        )
                        if normalized["id"] in seen_prompt_ids:
                            continue
                        seen_prompt_ids.add(normalized["id"])
                        prompts.append(normalized)

            # Ensure every prompt belongs to a valid custom folder (migrate/repair orphans into General)
            valid_folder_ids = {f["id"] for f in folders}
            general_id: Optional[str] = None
            for entry in prompts:
                if not entry.get("folderId") or entry["folderId"] not in valid_folder_ids:
                    if general_id is None:
                        general_id, created = self._ensure_general_folder(folders)
                        if created:
                            valid_folder_ids.add(general_id)
                    entry["folderId"] = general_id
                    needs_write = True

            if needs_write:
                self._write_store(folders, prompts)
                base = os.path.realpath(self.base_dir)
                for legacy_path in legacy_files_to_remove:
                    resolved = os.path.realpath(legacy_path)
                    if os.path.commonpath([base, resolved]) == base and os.path.isfile(resolved):
                        os.remove(resolved)
                files = self._iter_prompt_files()
                fingerprint = self._compute_store_fingerprint(files)

            if not had_read_error:
                self._set_cache_locked(fingerprint, folders, prompts)
            else:
                self._clear_cache_locked()

            return [dict(f) for f in folders], [dict(p) for p in prompts]

    def list_catalog(self) -> Dict[str, Any]:
        """Return presets, sorted folders, and prompts from a single locked store snapshot."""
        with self._lock:
            folders, prompts = self._load_store()
            sorted_folders = _sort_folders([self._folder_dict_to_dto(f) for f in folders])
            prompt_dtos = [self._entry_to_dto(p) for p in prompts]
            return {
                "presets": self.list_presets(),
                "folders": [f.to_dict() for f in sorted_folders],
                "prompts": [p.to_dict() for p in prompt_dtos],
            }

    def list_folders(self) -> List[PromptFolderDTO]:
        with self._lock:
            folders, _ = self._load_store()
            return _sort_folders([self._folder_dict_to_dto(f) for f in folders])

    def get_folder(self, folder_id: str) -> Optional[PromptFolderDTO]:
        with self._lock:
            for folder in self.list_folders():
                if folder.id == folder_id:
                    return folder
            return None

    def create_folder(self, name: str) -> PromptFolderDTO:
        with self._lock:
            folders, prompts = self._load_store()
            folder_dtos = [self._folder_dict_to_dto(f) for f in folders]
            trimmed = self.validate_folder_name(name, folder_dtos)
            new_folder = {"id": str(uuid.uuid4()), "name": trimmed}
            folders.append(new_folder)
            self._write_store(folders, prompts)
            return self._folder_dict_to_dto(new_folder)

    def rename_folder(self, folder_id: str, name: str) -> PromptFolderDTO:
        with self._lock:
            folders, prompts = self._load_store()
            target = next((f for f in folders if f["id"] == folder_id), None)
            if target is None:
                raise KeyError("Folder not found")
            folder_dtos = [self._folder_dict_to_dto(f) for f in folders]
            trimmed = self.validate_folder_name(name, folder_dtos, exclude_folder_id=folder_id)
            target["name"] = trimmed
            self._write_store(folders, prompts)
            return self._folder_dict_to_dto(target)

    def delete_folder(
        self,
        folder_id: str,
        *,
        move_to_folder_id: Optional[str] = None,
        delete_prompts: bool = False,
    ) -> Dict[str, Any]:
        with self._lock:
            folders, prompts = self._load_store()
            target = next((f for f in folders if f["id"] == folder_id), None)
            if target is None:
                raise KeyError("Folder not found")

            contained = [p for p in prompts if p.get("folderId") == folder_id]
            moved_count = 0
            deleted_prompt_ids: List[str] = []

            if contained:
                if move_to_folder_id and delete_prompts:
                    raise ValueError("Choose either moving prompts or deleting them, not both.")
                if not move_to_folder_id and not delete_prompts:
                    raise ValueError(
                        "Move the prompts to another folder or choose delete_prompts=True before deleting a non-empty folder."
                    )
                if move_to_folder_id:
                    if move_to_folder_id == folder_id:
                        raise ValueError("Target folder must be different from the deleted folder.")
                    if not any(f["id"] == move_to_folder_id for f in folders):
                        raise ValueError("Target folder not found.")
                    for p in contained:
                        p["folderId"] = move_to_folder_id
                        moved_count += 1
                else:
                    deleted_prompt_ids = [p["id"] for p in contained]
                    deleted_set = set(deleted_prompt_ids)
                    prompts = [p for p in prompts if p["id"] not in deleted_set]

            folders = [f for f in folders if f["id"] != folder_id]
            self._write_store(folders, prompts)
            return {
                "deletedFolderId": folder_id,
                "movedCount": moved_count,
                "deletedPromptIds": deleted_prompt_ids,
            }

    def list_prompts(self) -> List[PromptDTO]:
        with self._lock:
            _, prompts = self._load_store()
            return [self._entry_to_dto(p) for p in prompts]

    def get_prompt_text(self, prompt_file: str) -> Optional[str]:
        with self._lock:
            _, prompts = self._load_store()
            for item in prompts:
                if item.get("id") == prompt_file:
                    return item.get("prompt", "")

            # Legacy index fallback (e.g. "prompt.json::0")
            if "::" in prompt_file:
                _, idx_str = prompt_file.split("::", 1)
                try:
                    idx = int(idx_str)
                except ValueError:
                    idx = -1
                if 0 <= idx < len(prompts):
                    return prompts[idx].get("prompt", "")
            return None

    def get_prompt(self, id: str) -> Optional[PromptDTO]:
        with self._lock:
            for p in self.list_prompts():
                if p.id == id:
                    return p
            return None

    def add_prompt(
        self,
        name: str,
        description: str,
        prompt: str,
        num_hooks: int = 10,
        auto_hooks: bool = False,
        folder_id: Optional[str] = None,
    ) -> PromptDTO:
        self.validate_prompt(
            name=name, prompt=prompt, num_hooks=num_hooks, description=description
        )
        with self._lock:
            folders, prompts = self._load_store()
            if not folder_id or not any(f["id"] == folder_id for f in folders):
                raise ValueError("Please select a valid custom folder for this prompt.")
            normalized_desc = normalize_prompt_description(description)
            entry = {
                "id": str(uuid.uuid4()),
                "promptName": name,
                "description": normalized_desc,
                "prompt": prompt,
                "numHooks": num_hooks,
                "autoHooks": auto_hooks,
                "folderId": folder_id,
            }
            prompts.append(entry)
            self._write_store(folders, prompts)
            return self._entry_to_dto(entry)

    def edit_prompt(
        self,
        id: str,
        name: str,
        description: str,
        prompt: str,
        num_hooks: int = 10,
        auto_hooks: bool = False,
        folder_id: Optional[str] = None,
    ) -> PromptDTO:
        self.ensure_not_preset_id(id)
        self.validate_prompt(
            name=name, prompt=prompt, num_hooks=num_hooks, description=description
        )
        with self._lock:
            folders, prompts = self._load_store()
            target = next((p for p in prompts if p["id"] == id), None)
            if target is None:
                raise KeyError("Prompt not found")
            if folder_id is not None:
                if not folder_id or not any(f["id"] == folder_id for f in folders):
                    raise ValueError("Please select a valid custom folder for this prompt.")
                target["folderId"] = folder_id
            target["promptName"] = name
            target["description"] = normalize_prompt_description(description)
            target["prompt"] = prompt
            target["numHooks"] = num_hooks
            target["autoHooks"] = auto_hooks
            self._write_store(folders, prompts)
            return self._entry_to_dto(target)

    def move_prompt(self, id: str, folder_id: str) -> PromptDTO:
        self.ensure_not_preset_id(id)
        with self._lock:
            folders, prompts = self._load_store()
            target = next((p for p in prompts if p["id"] == id), None)
            if target is None:
                raise KeyError("Prompt not found")
            if not folder_id or not any(f["id"] == folder_id for f in folders):
                raise ValueError("Target folder not found.")
            target["folderId"] = folder_id
            self._write_store(folders, prompts)
            return self._entry_to_dto(target)

    def delete_prompt(self, id: str) -> None:
        self.ensure_not_preset_id(id)
        with self._lock:
            folders, prompts = self._load_store()
            remaining = [p for p in prompts if p["id"] != id]
            if len(remaining) == len(prompts):
                raise KeyError("Prompt not found")
            self._write_store(folders, remaining)


class InMemoryPromptRepository(PromptRepository):
    def __init__(
        self,
        initial_prompts: Optional[List[PromptDTO]] = None,
        initial_folders: Optional[List[PromptFolderDTO]] = None,
    ):
        self.folders: Dict[str, PromptFolderDTO] = {
            f.id: f for f in (initial_folders or [])
        }
        self.prompts: Dict[str, PromptDTO] = {p.id: p for p in (initial_prompts or [])}

    def list_folders(self) -> List[PromptFolderDTO]:
        return _sort_folders(list(self.folders.values()))

    def get_folder(self, folder_id: str) -> Optional[PromptFolderDTO]:
        return self.folders.get(folder_id)

    def create_folder(self, name: str) -> PromptFolderDTO:
        trimmed = self.validate_folder_name(name, list(self.folders.values()))
        folder = PromptFolderDTO(id=str(uuid.uuid4()), name=trimmed)
        self.folders[folder.id] = folder
        return folder

    def rename_folder(self, folder_id: str, name: str) -> PromptFolderDTO:
        folder = self.folders.get(folder_id)
        if folder is None:
            raise KeyError("Folder not found")
        trimmed = self.validate_folder_name(
            name, list(self.folders.values()), exclude_folder_id=folder_id
        )
        folder.name = trimmed
        return folder

    def delete_folder(
        self,
        folder_id: str,
        *,
        move_to_folder_id: Optional[str] = None,
        delete_prompts: bool = False,
    ) -> Dict[str, Any]:
        if folder_id not in self.folders:
            raise KeyError("Folder not found")
        contained = [p for p in self.prompts.values() if p.folder_id == folder_id]
        moved_count = 0
        deleted_prompt_ids: List[str] = []

        if contained:
            if move_to_folder_id and delete_prompts:
                raise ValueError("Choose either moving prompts or deleting them, not both.")
            if not move_to_folder_id and not delete_prompts:
                raise ValueError(
                    "Move the prompts to another folder or choose delete_prompts=True before deleting a non-empty folder."
                )
            if move_to_folder_id:
                if move_to_folder_id == folder_id:
                    raise ValueError("Target folder must be different from the deleted folder.")
                if move_to_folder_id not in self.folders:
                    raise ValueError("Target folder not found.")
                for p in contained:
                    p.folder_id = move_to_folder_id
                    moved_count += 1
            else:
                deleted_prompt_ids = [p.id for p in contained]
                for pid in deleted_prompt_ids:
                    del self.prompts[pid]

        del self.folders[folder_id]
        return {
            "deletedFolderId": folder_id,
            "movedCount": moved_count,
            "deletedPromptIds": deleted_prompt_ids,
        }

    def list_prompts(self) -> List[PromptDTO]:
        return list(self.prompts.values())

    def get_prompt_text(self, prompt_file: str) -> Optional[str]:
        dto = self.prompts.get(prompt_file)
        return dto.prompt if dto else None

    def get_prompt(self, id: str) -> Optional[PromptDTO]:
        return self.prompts.get(id)

    def add_prompt(
        self,
        name: str,
        description: str,
        prompt: str,
        num_hooks: int = 10,
        auto_hooks: bool = False,
        folder_id: Optional[str] = None,
    ) -> PromptDTO:
        self.validate_prompt(
            name=name, prompt=prompt, num_hooks=num_hooks, description=description
        )
        if not folder_id or folder_id not in self.folders:
            raise ValueError("Please select a valid custom folder for this prompt.")
        normalized_desc = normalize_prompt_description(description)
        new_uuid = str(uuid.uuid4())
        dto = PromptDTO(
            id=new_uuid,
            name=name,
            description=normalized_desc,
            prompt=prompt,
            num_hooks=num_hooks,
            auto_hooks=auto_hooks,
            folder_id=folder_id,
        )
        self.prompts[new_uuid] = dto
        return dto

    def edit_prompt(
        self,
        id: str,
        name: str,
        description: str,
        prompt: str,
        num_hooks: int = 10,
        auto_hooks: bool = False,
        folder_id: Optional[str] = None,
    ) -> PromptDTO:
        self.ensure_not_preset_id(id)
        self.validate_prompt(
            name=name, prompt=prompt, num_hooks=num_hooks, description=description
        )
        if id not in self.prompts:
            raise KeyError("Prompt not found")
        if folder_id is not None:
            if not folder_id or folder_id not in self.folders:
                raise ValueError("Please select a valid custom folder for this prompt.")
            self.prompts[id].folder_id = folder_id
        self.prompts[id].name = name
        self.prompts[id].description = normalize_prompt_description(description)
        self.prompts[id].prompt = prompt
        self.prompts[id].num_hooks = num_hooks
        self.prompts[id].auto_hooks = auto_hooks
        return self.prompts[id]

    def move_prompt(self, id: str, folder_id: str) -> PromptDTO:
        self.ensure_not_preset_id(id)
        if id not in self.prompts:
            raise KeyError("Prompt not found")
        if not folder_id or folder_id not in self.folders:
            raise ValueError("Target folder not found.")
        self.prompts[id].folder_id = folder_id
        return self.prompts[id]

    def delete_prompt(self, id: str) -> None:
        self.ensure_not_preset_id(id)
        if id not in self.prompts:
            raise KeyError("Prompt not found")
        del self.prompts[id]
