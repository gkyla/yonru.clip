import os
import json
import re
import shutil
import uuid
from abc import ABC, abstractmethod
from typing import List, Dict, Optional, Any

MAX_PROMPT_DESCRIPTION_LENGTH = 160


def normalize_prompt_description(description: Optional[str]) -> str:
    """Normalize a template description into a single trimmed paragraph."""
    if description is None:
        return ""
    if not isinstance(description, str):
        raise ValueError("Prompt description must be a string.")
    return re.sub(r"\s*[\r\n]+\s*", " ", description).strip()


class PromptDTO:
    def __init__(self, id: str, name: str, description: str = "", prompt: str = "", num_hooks: int = 10, auto_hooks: bool = False):
        self.id = id
        self.name = name
        self.description = description
        self.prompt = prompt
        self.num_hooks = num_hooks
        self.auto_hooks = auto_hooks

    def to_dict(self) -> Dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "description": self.description,
            "prompt": self.prompt,
            "numHooks": self.num_hooks,
            "autoHooks": self.auto_hooks
        }


class PromptRepository(ABC):
    @abstractmethod
    def list_prompts(self) -> List[PromptDTO]:
        """List all available prompts."""
        pass

    @abstractmethod
    def get_prompt_text(self, prompt_file: str) -> Optional[str]:
        """
        Load the raw template text for a given prompt identifier.
        Supports both direct filename (e.g. "prompt.json") and index-split (e.g. "prompt.json::1").
        """
        pass

    @abstractmethod
    def get_prompt(self, id: str) -> Optional[PromptDTO]:
        """Fetch a specific PromptDTO by its unique identifier."""
        pass

    def format_prompt(self, prompt_id: str, variables: Optional[Dict[str, Any]] = None) -> Optional[str]:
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

    def validate_prompt(self, name: str, prompt: str, num_hooks: int = 10, description: str = "") -> bool:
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
    def add_prompt(self, name: str, description: str, prompt: str, num_hooks: int = 10, auto_hooks: bool = False) -> None:
        """Add a new prompt template to the default prompt store file."""
        pass

    @abstractmethod
    def edit_prompt(self, id: str, name: str, description: str, prompt: str, num_hooks: int = 10, auto_hooks: bool = False) -> None:
        """Edit an existing prompt template by its unique ID."""
        pass

    @abstractmethod
    def delete_prompt(self, id: str) -> None:
        """Delete an existing prompt template by its unique ID."""
        pass


class FilePromptRepository(PromptRepository):
    def __init__(self, base_dir: str):
        self.base_dir = os.path.abspath(base_dir)
        self._seed_default_prompts_if_missing()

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
        return sorted(
            f for f in os.listdir(self.base_dir) if self._is_prompt_store_file(f)
        )

    def _seed_default_prompts_if_missing(self) -> None:
        """Seed prompt.json from prompt.example.json on first boot when no local prompt store exists."""
        if not os.path.isdir(self.base_dir):
            return
        if self._iter_prompt_files():
            return
        example_path = self._get_file_path("prompt.example.json")
        target_path = self._get_file_path("prompt.json")
        if os.path.isfile(example_path) and not os.path.exists(target_path):
            shutil.copy2(example_path, target_path)

    def _get_file_path(self, filename: str) -> str:
        safe_filename = os.path.basename(filename)
        base = os.path.realpath(self.base_dir)
        target = os.path.realpath(os.path.join(self.base_dir, safe_filename))
        if os.path.commonpath([base, target]) != base:
            raise ValueError(f"Path traversal detected: {filename}")
        return target


    @staticmethod
    def _coerce_entry_to_dto(entry: Dict[str, Any], fallback_name: str) -> tuple[PromptDTO, bool]:
        """Build a PromptDTO from a raw JSON dict while stripping legacy fields cleanly."""
        entry_modified = False
        p_id = entry.get("id")
        if not p_id:
            p_id = str(uuid.uuid4())
            entry["id"] = p_id
            entry_modified = True

        if "suitableFor" in entry:
            entry.pop("suitableFor", None)
            entry_modified = True

        raw_desc = entry.get("description")
        desc = normalize_prompt_description(raw_desc) if isinstance(raw_desc, str) else ""
        if "description" not in entry or entry.get("description") != desc:
            entry["description"] = desc
            entry_modified = True

        name = entry.get("promptName", fallback_name)
        dto = PromptDTO(
            id=p_id,
            name=name,
            description=desc,
            prompt=entry.get("prompt", ""),
            num_hooks=entry.get("numHooks", 10),
            auto_hooks=entry.get("autoHooks", False),
        )
        return dto, entry_modified

    @staticmethod
    def _write_entry_fields(
        entry: Dict[str, Any],
        name: str,
        normalized_desc: str,
        prompt: str,
        num_hooks: int,
        auto_hooks: bool,
    ) -> None:
        """Apply validated prompt fields onto a JSON entry dict and strip legacy keys."""
        entry["promptName"] = name
        entry["description"] = normalized_desc
        entry["prompt"] = prompt
        entry["numHooks"] = num_hooks
        entry["autoHooks"] = auto_hooks
        entry.pop("suitableFor", None)

    def list_prompts(self) -> List[PromptDTO]:
        prompt_list = []
        for f in self._iter_prompt_files():
            path_str = os.path.join(self.base_dir, f)
            try:
                with open(path_str, "r", encoding="utf-8") as file:
                    data = json.load(file)

                modified = False

                if isinstance(data, list):
                    for idx, item in enumerate(data):
                        if not isinstance(item, dict):
                            continue
                        dto, item_modified = self._coerce_entry_to_dto(item, f"{f} - {idx + 1}")
                        prompt_list.append(dto)
                        if item_modified:
                            modified = True
                elif isinstance(data, dict):
                    dto, modified = self._coerce_entry_to_dto(data, f)
                    prompt_list.append(dto)

                if modified:
                    with open(path_str, "w", encoding="utf-8") as file:
                        json.dump(data, file, indent=4, ensure_ascii=False)

            except Exception as e:
                print(f"[FilePromptRepository] Failed to load {f}: {e}")
        return prompt_list

    def get_prompt_text(self, prompt_file: str) -> Optional[str]:
        # Try finding by UUID first
        for f in self._iter_prompt_files():
            path_str = os.path.join(self.base_dir, f)
            try:
                with open(path_str, "r", encoding="utf-8") as file:
                    data = json.load(file)
                    if isinstance(data, list):
                        for item in data:
                            if isinstance(item, dict) and item.get("id") == prompt_file:
                                return item.get("prompt", "")
                    elif isinstance(data, dict):
                        if data.get("id") == prompt_file:
                            return data.get("prompt", "")
            except Exception:
                pass

        # Fallback to old filename / index-based ID resolution
        if "::" in prompt_file:
            filename, idx_str = prompt_file.split("::", 1)
            try:
                idx = int(idx_str)
            except ValueError:
                idx = -1
        else:
            filename = prompt_file
            idx = -1

        prompt_path = self._get_file_path(filename)
        if not os.path.exists(prompt_path):
            print(f"[FilePromptRepository] Prompt file not found: {prompt_path}")
            return None

        try:
            with open(prompt_path, "r", encoding="utf-8") as f:
                data = json.load(f)
                if isinstance(data, list) and idx >= 0 and idx < len(data):
                    return data[idx].get("prompt", "")
                elif isinstance(data, dict):
                    return data.get("prompt", "")
                return ""
        except Exception as e:
            print(f"[FilePromptRepository] Failed to read prompt from {filename}: {e}")
            return None

    def get_prompt(self, id: str) -> Optional[PromptDTO]:
        prompts = self.list_prompts()
        for p in prompts:
            if p.id == id:
                return p
        return None

    def add_prompt(self, name: str, description: str, prompt: str, num_hooks: int = 10, auto_hooks: bool = False) -> None:
        self.validate_prompt(name=name, prompt=prompt, num_hooks=num_hooks, description=description)
        normalized_desc = normalize_prompt_description(description)
        os.makedirs(self.base_dir, exist_ok=True)
        prompt_file = self._get_file_path("prompt.json")
        
        data = []
        if os.path.exists(prompt_file):
            try:
                with open(prompt_file, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    if not isinstance(data, list):
                        data = [data]
            except Exception:
                data = []

        new_uuid = str(uuid.uuid4())
        data.append({
            "id": new_uuid,
            "promptName": name,
            "description": normalized_desc,
            "prompt": prompt,
            "numHooks": num_hooks,
            "autoHooks": auto_hooks
        })

        with open(prompt_file, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=4, ensure_ascii=False)

    def edit_prompt(self, id: str, name: str, description: str, prompt: str, num_hooks: int = 10, auto_hooks: bool = False) -> None:
        self.validate_prompt(name=name, prompt=prompt, num_hooks=num_hooks, description=description)
        normalized_desc = normalize_prompt_description(description)
        found = False
        for f in self._iter_prompt_files():
            path_str = os.path.join(self.base_dir, f)
            try:
                with open(path_str, "r", encoding="utf-8") as file:
                    data = json.load(file)

                modified = False
                if isinstance(data, list):
                    for item in data:
                        if isinstance(item, dict) and item.get("id") == id:
                            self._write_entry_fields(item, name, normalized_desc, prompt, num_hooks, auto_hooks)
                            modified = True
                            found = True
                            break
                elif isinstance(data, dict):
                    if data.get("id") == id:
                        self._write_entry_fields(data, name, normalized_desc, prompt, num_hooks, auto_hooks)
                        modified = True
                        found = True

                if modified:
                    with open(path_str, "w", encoding="utf-8") as file:
                        json.dump(data, file, indent=4, ensure_ascii=False)
                    break
            except Exception as e:
                print(f"[FilePromptRepository] Failed to read/write {f} in edit_prompt: {e}")
        
        # If not found by UUID, fallback to old index-based ID editing
        if not found:
            if "::" not in id:
                raise ValueError("Prompt not found or invalid ID")

            filename, idx_str = id.split("::")
            try:
                idx = int(idx_str)
            except ValueError:
                raise ValueError("Invalid prompt index in ID")

            prompt_file = self._get_file_path(filename)
            if not os.path.exists(prompt_file):
                raise FileNotFoundError("Prompt file not found")

            with open(prompt_file, "r", encoding="utf-8") as f:
                data = json.load(f)

            if isinstance(data, list) and 0 <= idx < len(data):
                self._write_entry_fields(data[idx], name, normalized_desc, prompt, num_hooks, auto_hooks)
            elif isinstance(data, dict) and idx == -1:
                self._write_entry_fields(data, name, normalized_desc, prompt, num_hooks, auto_hooks)
            else:
                raise IndexError("Prompt index not found in file")

            with open(prompt_file, "w", encoding="utf-8") as f:
                json.dump(data, f, indent=4, ensure_ascii=False)

    def delete_prompt(self, id: str) -> None:
        found = False
        for f in self._iter_prompt_files():
            path_str = os.path.join(self.base_dir, f)
            try:
                with open(path_str, "r", encoding="utf-8") as file:
                    data = json.load(file)

                modified = False
                if isinstance(data, list):
                    new_data = []
                    for item in data:
                        if isinstance(item, dict) and item.get("id") == id:
                            modified = True
                            found = True
                        else:
                            new_data.append(item)
                    data = new_data
                elif isinstance(data, dict):
                    if data.get("id") == id:
                        modified = True
                        found = True
                        data = None

                if modified:
                    if data is None or (isinstance(data, list) and len(data) == 0):
                        abs_path = os.path.abspath(path_str)
                        if os.path.commonpath([self.base_dir, abs_path]) == self.base_dir:
                            os.remove(abs_path)
                        else:
                            raise PermissionError("Attempted deletion outside base directory")
                    else:
                        with open(path_str, "w", encoding="utf-8") as file:
                            json.dump(data, file, indent=4, ensure_ascii=False)
                    break
            except Exception as e:
                print(f"[FilePromptRepository] Failed to read/write/delete {f} in delete_prompt: {e}")
                raise e
        
        # If not found by UUID, fallback to old index-based ID deletion
        if not found:
            if "::" not in id:
                raise ValueError("Prompt not found or invalid ID")

            filename, idx_str = id.split("::")
            try:
                idx = int(idx_str)
            except ValueError:
                raise ValueError("Invalid prompt index in ID")

            prompt_file = self._get_file_path(filename)
            if not os.path.exists(prompt_file):
                raise FileNotFoundError("Prompt file not found")

            with open(prompt_file, "r", encoding="utf-8") as f:
                data = json.load(f)

            if isinstance(data, list) and 0 <= idx < len(data):
                data.pop(idx)
                modified = True
            elif isinstance(data, dict) and idx == -1:
                data = None
                modified = True
            else:
                raise IndexError("Prompt index not found in file")

            if modified:
                if data is None or (isinstance(data, list) and len(data) == 0):
                    abs_path = os.path.abspath(prompt_file)
                    if os.path.commonpath([self.base_dir, abs_path]) == self.base_dir:
                        os.remove(abs_path)
                    else:
                        raise PermissionError("Attempted deletion outside base directory")
                else:
                    with open(prompt_file, "w", encoding="utf-8") as f:
                        json.dump(data, f, indent=4, ensure_ascii=False)


class InMemoryPromptRepository(PromptRepository):
    def __init__(self, initial_prompts: Optional[List[PromptDTO]] = None):
        self.prompts = {p.id: p for p in (initial_prompts or [])}

    def list_prompts(self) -> List[PromptDTO]:
        return list(self.prompts.values())

    def get_prompt_text(self, prompt_file: str) -> Optional[str]:
        if prompt_file in self.prompts:
            return self.prompts[prompt_file].prompt
        
        for p_id, p_dto in self.prompts.items():
            if p_id == prompt_file:
                return p_dto.prompt
        return None

    def get_prompt(self, id: str) -> Optional[PromptDTO]:
        return self.prompts.get(id)

    def add_prompt(self, name: str, description: str, prompt: str, num_hooks: int = 10, auto_hooks: bool = False) -> None:
        self.validate_prompt(name=name, prompt=prompt, num_hooks=num_hooks, description=description)
        normalized_desc = normalize_prompt_description(description)
        new_uuid = str(uuid.uuid4())
        self.prompts[new_uuid] = PromptDTO(
            id=new_uuid,
            name=name,
            description=normalized_desc,
            prompt=prompt,
            num_hooks=num_hooks,
            auto_hooks=auto_hooks
        )

    def edit_prompt(self, id: str, name: str, description: str, prompt: str, num_hooks: int = 10, auto_hooks: bool = False) -> None:
        self.validate_prompt(name=name, prompt=prompt, num_hooks=num_hooks, description=description)
        if id not in self.prompts:
            raise KeyError("Prompt not found")
        self.prompts[id].name = name
        self.prompts[id].description = normalize_prompt_description(description)
        self.prompts[id].prompt = prompt
        self.prompts[id].num_hooks = num_hooks
        self.prompts[id].auto_hooks = auto_hooks

    def delete_prompt(self, id: str) -> None:
        if id not in self.prompts:
            raise KeyError("Prompt not found")
        del self.prompts[id]

