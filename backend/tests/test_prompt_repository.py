import json
import os
import shutil
import sys
import tempfile
import pytest

# Dynamic path resolution to backend root
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from core.prompt_repository import (
    MAX_FOLDER_NAME_LENGTH,
    MIGRATED_DEFAULT_FOLDER_NAME,
    PROMPT_STORE_VERSION,
    FilePromptRepository,
    InMemoryPromptRepository,
    PromptDTO,
    PromptFolderDTO,
)


def test_in_memory_prompt_repository_folders_and_prompts():
    """Verify InMemoryPromptRepository folder CRUD, prompt CRUD, move, and preset guards."""
    initial_folder = PromptFolderDTO(id="folder-1", name="Podcast")
    initial_prompt = PromptDTO(
        id="prompt-1",
        name="Initial Hook",
        description="Initial plain-text description",
        prompt="Initial prompt template",
        num_hooks=3,
        auto_hooks=False,
        folder_id="folder-1",
    )
    repo = InMemoryPromptRepository([initial_prompt], initial_folders=[initial_folder])

    # 1. Presets catalog
    presets = repo.list_presets()
    assert len(presets) == 9
    assert [p["id"] for p in presets] == [
        "auto",
        "humor",
        "educational",
        "storytelling",
        "debate",
        "gaming_all",
        "gaming_clutch",
        "gaming_funny",
        "gaming_rage",
    ]
    assert all(p["content_mode"] in ("podcast", "gaming") for p in presets)

    # 2. Folders & prompts list
    assert [f.name for f in repo.list_folders()] == ["Podcast"]
    prompts = repo.list_prompts()
    assert len(prompts) == 1
    assert prompts[0].folder_id == "folder-1"
    dto_dict = prompts[0].to_dict()
    assert dto_dict["description"] == "Initial plain-text description"
    assert dto_dict["folderId"] == "folder-1"
    assert "suitableFor" not in dto_dict

    # 3. Get Text
    assert repo.get_prompt_text("prompt-1") == "Initial prompt template"
    assert repo.get_prompt_text("nonexistent") is None

    # 4. Create folder + alphabetical ordering
    alpha = repo.create_folder("  Alpha Shows ")
    assert alpha.name == "Alpha Shows"
    assert [f.name for f in repo.list_folders()] == ["Alpha Shows", "Podcast"]

    # 5. Add prompt requires valid folder_id and returns PromptDTO
    with pytest.raises(ValueError, match="folder"):
        repo.add_prompt(name="Orphan", description="", prompt="Body")
    with pytest.raises(ValueError, match="folder"):
        repo.add_prompt(name="Bad Folder", description="", prompt="Body", folder_id="missing")

    created = repo.add_prompt(
        name="Added Hook",
        description="Line 1\nLine 2  ",
        prompt="Added prompt template",
        num_hooks=5,
        auto_hooks=True,
        folder_id=alpha.id,
    )
    assert created.id
    assert created.folder_id == alpha.id
    assert created.description == "Line 1 Line 2"
    assert created.auto_hooks is True

    # 6. Edit prompt (including changing folder)
    updated = repo.edit_prompt(
        id=created.id,
        name="Edited Hook",
        description="  Updated single line\r\nwith humor  ",
        prompt="Edited prompt template",
        num_hooks=7,
        auto_hooks=False,
        folder_id="folder-1",
    )
    assert updated.name == "Edited Hook"
    assert updated.description == "Updated single line with humor"
    assert updated.folder_id == "folder-1"
    assert updated.num_hooks == 7
    assert updated.auto_hooks is False

    # 7. Move prompt
    moved = repo.move_prompt(created.id, alpha.id)
    assert moved.folder_id == alpha.id
    fetched = repo.get_prompt(created.id)
    assert fetched is not None
    assert fetched.folder_id == alpha.id

    # 8. Invalid edit/move/delete & read-only preset guards
    with pytest.raises(KeyError):
        repo.edit_prompt("invalid_id", "Name", "", "Prompt")
    with pytest.raises(PermissionError, match="preset"):
        repo.edit_prompt("auto", "Hacked", "", "Prompt")
    with pytest.raises(PermissionError, match="preset"):
        repo.move_prompt("humor", alpha.id)
    with pytest.raises(PermissionError, match="preset"):
        repo.delete_prompt("educational")
    for gaming_preset_id in ("gaming_all", "gaming_clutch", "gaming_funny", "gaming_rage"):
        with pytest.raises(PermissionError, match="preset"):
            repo.edit_prompt(gaming_preset_id, "Hacked", "", "Prompt")
        with pytest.raises(PermissionError, match="preset"):
            repo.move_prompt(gaming_preset_id, alpha.id)
        with pytest.raises(PermissionError, match="preset"):
            repo.delete_prompt(gaming_preset_id)

    # 9. Delete prompt
    repo.delete_prompt(created.id)
    assert len(repo.list_prompts()) == 1
    with pytest.raises(KeyError):
        repo.delete_prompt(created.id)


def test_file_prompt_repository_v2_fresh_install_and_crud(tmp_path):
    """Verify clean fresh install ignores prompt.example.json and supports full v2 folder + prompt CRUD."""
    example_file = tmp_path / "prompt.example.json"
    example_file.write_text(
        json.dumps(
            [
                {
                    "id": "legacy-personal",
                    "promptName": "DR.Tirta Personal",
                    "description": "Should not auto-seed",
                    "prompt": "Personal text",
                }
            ]
        ),
        encoding="utf-8",
    )

    repo = FilePromptRepository(str(tmp_path))

    # Fresh install starts clean with only read-only presets, zero custom folders/prompts
    assert len(repo.list_presets()) == 9
    assert repo.list_folders() == []
    assert repo.list_prompts() == []
    assert not (tmp_path / "prompt.json").exists()

    # Create folders (sorted A-Z)
    podcast = repo.create_folder("Podcast")
    health = repo.create_folder("Health")
    assert [f.name for f in repo.list_folders()] == ["Health", "Podcast"]

    # Add prompts requiring folder_id
    with pytest.raises(ValueError, match="folder"):
        repo.add_prompt(name="No Folder", description="", prompt="Body")

    p1 = repo.add_prompt(
        name="Education Hook",
        description="Sharp health breakdown clips",
        prompt="Debunk the health myths using {num_hooks} hooks.",
        num_hooks=10,
        auto_hooks=False,
        folder_id=health.id,
    )
    p2 = repo.add_prompt(
        name="Story Hook",
        description="   ",
        prompt="Tell a story.",
        num_hooks=5,
        auto_hooks=True,
        folder_id=podcast.id,
    )

    # Rename folder preserves stable UUID associations
    renamed = repo.rename_folder(health.id, "Medical & Health")
    assert renamed.id == health.id
    assert renamed.name == "Medical & Health"
    fetched_after_rename = repo.get_prompt(p1.id)
    assert fetched_after_rename is not None
    assert fetched_after_rename.folder_id == health.id

    # Edit prompt
    repo.edit_prompt(
        id=p1.id,
        name="Updated Education Hook",
        description="Line one\nLine two",
        prompt="Debunk science myths.",
        num_hooks=8,
        auto_hooks=True,
    )
    fetched_after_edit = repo.get_prompt(p1.id)
    assert fetched_after_edit is not None
    assert fetched_after_edit.folder_id == health.id
    assert fetched_after_edit.description == "Line one Line two"

    # Move prompt across folders
    repo.move_prompt(p1.id, podcast.id)
    fetched_after_move = repo.get_prompt(p1.id)
    assert fetched_after_move is not None
    assert fetched_after_move.folder_id == podcast.id

    # Verify v2 envelope on disk
    disk = json.loads((tmp_path / "prompt.json").read_text(encoding="utf-8"))
    assert disk["version"] == PROMPT_STORE_VERSION
    assert {f["id"]: f["name"] for f in disk["folders"]} == {
        health.id: "Medical & Health",
        podcast.id: "Podcast",
    }
    assert len(disk["prompts"]) == 2
    assert disk["prompts"][0]["folderId"] == podcast.id
    assert "suitableFor" not in disk["prompts"][0]

    # Empty folder deletes immediately
    res_empty = repo.delete_folder(health.id)
    assert res_empty["deletedFolderId"] == health.id
    assert res_empty["movedCount"] == 0
    assert res_empty["deletedPromptIds"] == []
    assert [f.id for f in repo.list_folders()] == [podcast.id]

    # Deleting last prompt keeps v2 envelope and empty folder intact
    repo.delete_prompt(p1.id)
    repo.delete_prompt(p2.id)
    assert repo.list_prompts() == []
    assert [f.id for f in repo.list_folders()] == [podcast.id]
    assert (tmp_path / "prompt.json").exists()

    # Read-only preset guards
    with pytest.raises(PermissionError, match="preset"):
        repo.edit_prompt("auto", "Nope", "", "Body")
    with pytest.raises(PermissionError, match="preset"):
        repo.move_prompt("debate", podcast.id)
    with pytest.raises(PermissionError, match="preset"):
        repo.delete_prompt("storytelling")


def test_folder_validation_and_non_empty_delete_options(tmp_path):
    """Verify folder name rules and move-vs-cascade non-empty folder deletion."""
    repo = FilePromptRepository(str(tmp_path))

    # Validation rules
    with pytest.raises(ValueError, match="empty"):
        repo.create_folder("   ")
    with pytest.raises(ValueError, match=str(MAX_FOLDER_NAME_LENGTH)):
        repo.create_folder("x" * (MAX_FOLDER_NAME_LENGTH + 1))
    with pytest.raises(ValueError, match="reserved"):
        repo.create_folder("presets")
    with pytest.raises(ValueError, match="reserved"):
        repo.create_folder("  PRESETS ")

    podcast = repo.create_folder("Podcast")
    with pytest.raises(ValueError, match="already exists"):
        repo.create_folder("podcast")

    # Same-folder rename (including casing tweak) is allowed
    same = repo.rename_folder(podcast.id, "Podcast")
    assert same.name == "Podcast"

    archive = repo.create_folder("Archive")
    with pytest.raises(ValueError, match="already exists"):
        repo.rename_folder(archive.id, "  PODCAST ")
    p1 = repo.add_prompt("Ep 1", "", "Body 1", folder_id=podcast.id)
    p2 = repo.add_prompt("Ep 2", "", "Body 2", folder_id=podcast.id)

    # Non-empty delete requires move target OR delete_prompts=True
    with pytest.raises(ValueError, match="Move"):
        repo.delete_folder(podcast.id)
    with pytest.raises(ValueError, match="both"):
        repo.delete_folder(podcast.id, move_to_folder_id=archive.id, delete_prompts=True)
    with pytest.raises(ValueError, match="different"):
        repo.delete_folder(podcast.id, move_to_folder_id=podcast.id)
    with pytest.raises(ValueError, match="not found"):
        repo.delete_folder(podcast.id, move_to_folder_id="missing")

    # Move prompts to another folder and delete old folder
    moved_result = repo.delete_folder(podcast.id, move_to_folder_id=archive.id)
    assert moved_result["deletedFolderId"] == podcast.id
    assert moved_result["movedCount"] == 2
    assert moved_result["deletedPromptIds"] == []
    assert [f.id for f in repo.list_folders()] == [archive.id]
    assert {p.id: p.folder_id for p in repo.list_prompts()} == {
        p1.id: archive.id,
        p2.id: archive.id,
    }

    # Cascade delete folder and all prompts inside it
    cascade_result = repo.delete_folder(archive.id, delete_prompts=True)
    assert cascade_result["deletedFolderId"] == archive.id
    assert cascade_result["movedCount"] == 0
    assert set(cascade_result["deletedPromptIds"]) == {p1.id, p2.id}
    assert repo.list_folders() == []
    assert repo.list_prompts() == []

    # Deleting missing folder raises KeyError
    with pytest.raises(KeyError):
        repo.delete_folder("missing")


def test_file_prompt_repository_migrates_legacy_array_and_dict_into_general(tmp_path, monkeypatch):
    """Verify legacy flat list and single dict migrate once into 'General', stripping suitableFor."""
    list_file = tmp_path / "prompt.json"
    list_file.write_text(
        json.dumps(
            [
                {
                    "id": "legacy-list-1",
                    "promptName": "Legacy List Prompt",
                    "suitableFor": ["tag1", "tag2"],
                    "prompt": "Prompt body",
                }
            ]
        ),
        encoding="utf-8",
    )
    dict_file = tmp_path / "single.json"
    dict_file.write_text(
        json.dumps(
            {
                "id": "legacy-dict-1",
                "promptName": "Legacy Dict Prompt",
                "suitableFor": ["dict-tag"],
                "prompt": "Dict body",
            }
        ),
        encoding="utf-8",
    )

    repo = FilePromptRepository(str(tmp_path))
    folders = repo.list_folders()
    assert len(folders) == 1
    assert folders[0].name == MIGRATED_DEFAULT_FOLDER_NAME
    general_id = folders[0].id

    prompts = repo.list_prompts()
    assert {p.id for p in prompts} == {"legacy-list-1", "legacy-dict-1"}
    assert all(p.folder_id == general_id for p in prompts)
    assert all(p.description == "" for p in prompts)

    # Disk prompt.json is now v2 envelope with suitableFor removed
    saved = json.loads(list_file.read_text(encoding="utf-8"))
    assert saved["version"] == 2
    assert len(saved["folders"]) == 1
    assert saved["folders"][0]["id"] == general_id
    assert saved["folders"][0]["name"] == "General"
    assert len(saved["prompts"]) == 2
    for item in saved["prompts"]:
        assert "suitableFor" not in item
        assert item["folderId"] == general_id
    # Extra legacy file was consolidated cleanly and removed
    assert not dict_file.exists()

    # Subsequent reads must NOT rewrite unchanged v2 prompt.json
    dump_calls = 0
    original_dump = json.dump

    def counting_dump(*args, **kwargs):
        nonlocal dump_calls
        dump_calls += 1
        return original_dump(*args, **kwargs)

    monkeypatch.setattr(json, "dump", counting_dump)
    assert len(repo.list_prompts()) == 2
    assert len(repo.list_folders()) == 1
    assert dump_calls == 0


def test_file_prompt_repository_migrates_legacy_html_prompt_text_once(tmp_path, monkeypatch):
    """Verify TipTap HTML prompt text migrates to plain text once without altering plain prompts."""
    store = tmp_path / "prompt.json"
    plain_prompt = "Allow scores <75 with <custom_token> intact.\n\nKeep blank line."
    store.write_text(
        json.dumps(
            {
                "version": 2,
                "folders": [{"id": "f-1", "name": "General"}],
                "prompts": [
                    {
                        "id": "html-1",
                        "promptName": "Legacy HTML Prompt",
                        "description": "Migrated",
                        "prompt": (
                            "<p><strong>Focus:</strong> Bold takes &amp; stories.</p>"
                            "<ul><li>Line one<br/>line two&nbsp;here</li></ul><p></p>"
                        ),
                        "numHooks": 10,
                        "autoHooks": True,
                        "folderId": "f-1",
                    },
                    {
                        "id": "plain-1",
                        "promptName": "Plain Prompt",
                        "description": "",
                        "prompt": plain_prompt,
                        "numHooks": 10,
                        "autoHooks": False,
                        "folderId": "f-1",
                    },
                ],
            }
        ),
        encoding="utf-8",
    )

    repo = FilePromptRepository(str(tmp_path))
    prompts = {p.id: p for p in repo.list_prompts()}
    assert prompts["html-1"].prompt == (
        "Focus: Bold takes & stories.\n\n- Line one\nline two here"
    )
    assert prompts["plain-1"].prompt == plain_prompt

    saved = json.loads(store.read_text(encoding="utf-8"))
    saved_by_id = {p["id"]: p for p in saved["prompts"]}
    assert "<p>" not in saved_by_id["html-1"]["prompt"]
    assert "<strong>" not in saved_by_id["html-1"]["prompt"]
    assert "&amp;" not in saved_by_id["html-1"]["prompt"]
    assert saved_by_id["plain-1"]["prompt"] == plain_prompt

    dump_calls = 0
    original_dump = json.dump

    def counting_dump(*args, **kwargs):
        nonlocal dump_calls
        dump_calls += 1
        return original_dump(*args, **kwargs)

    monkeypatch.setattr(json, "dump", counting_dump)
    assert len(repo.list_prompts()) == 2
    assert dump_calls == 0


def test_file_prompt_repository_repairs_orphaned_v2_prompt(tmp_path):
    """Verify a v2 prompt referencing a missing folderId is auto-reassigned to General."""
    store = tmp_path / "prompt.json"
    store.write_text(
        json.dumps(
            {
                "version": 2,
                "folders": [],
                "prompts": [
                    {
                        "id": "orphan-1",
                        "promptName": "Orphan Prompt",
                        "description": "",
                        "prompt": "Keep me safe",
                        "folderId": "deleted-folder-id",
                    }
                ],
            }
        ),
        encoding="utf-8",
    )

    repo = FilePromptRepository(str(tmp_path))
    folders = repo.list_folders()
    prompts = repo.list_prompts()
    assert len(folders) == 1
    assert folders[0].name == "General"
    assert prompts[0].folder_id == folders[0].id


def test_prompt_validation():
    """Verify validate_prompt rejects invalid prompt parameters."""
    repo = InMemoryPromptRepository([])
    folder = repo.create_folder("General")

    with pytest.raises(ValueError, match="Prompt name cannot be empty"):
        repo.add_prompt(name="", description="", prompt="Valid prompt text", folder_id=folder.id)

    with pytest.raises(ValueError, match="Prompt template text cannot be empty"):
        repo.add_prompt(name="Valid Name", description="", prompt="   ", folder_id=folder.id)

    with pytest.raises(ValueError, match="160 characters or fewer"):
        repo.add_prompt(
            name="Valid Name",
            description="x" * 161,
            prompt="Valid prompt text",
            folder_id=folder.id,
        )

    created = repo.add_prompt(
        name="Max Length",
        description="x" * 160,
        prompt="Valid prompt text",
        folder_id=folder.id,
    )
    assert len(created.description) == 160

    with pytest.raises(ValueError, match="num_hooks must be between 1 and 50"):
        repo.add_prompt(
            name="Valid Name",
            description="",
            prompt="Valid prompt",
            num_hooks=0,
            folder_id=folder.id,
        )

    with pytest.raises(ValueError, match="num_hooks must be between 1 and 50"):
        repo.add_prompt(
            name="Valid Name",
            description="",
            prompt="Valid prompt",
            num_hooks=100,
            folder_id=folder.id,
        )


def test_get_prompt_and_format_prompt():
    """Verify get_prompt and format_prompt on FilePromptRepository."""
    temp_dir = tempfile.mkdtemp()
    try:
        repo = FilePromptRepository(temp_dir)
        folder = repo.create_folder("Testing")
        created = repo.add_prompt(
            name="Template Test",
            description="Testing formatting helpers",
            prompt="Generate {num_hooks} hooks for topic {topic} from: {transcript}",
            num_hooks=5,
            folder_id=folder.id,
        )

        dto = repo.get_prompt(created.id)
        assert dto is not None
        assert dto.name == "Template Test"
        assert dto.description == "Testing formatting helpers"
        assert dto.folder_id == folder.id
        assert dto.num_hooks == 5

        formatted = repo.format_prompt(
            created.id,
            {"num_hooks": 3, "topic": "AI", "transcript": "sample transcript"},
        )
        assert formatted == "Generate 3 hooks for topic AI from: sample transcript"

        assert repo.get_prompt("non_existent_id") is None
        assert repo.format_prompt("non_existent_id", {}) is None
    finally:
        shutil.rmtree(temp_dir)


def test_in_memory_prompt_repository_list_catalog():
    """Verify InMemoryPromptRepository.list_catalog returns presets, sorted folders, and prompts."""
    repo = InMemoryPromptRepository(
        initial_prompts=[
            PromptDTO(
                id="p-1",
                name="Sample",
                description="Desc",
                prompt="Body",
                num_hooks=6,
                auto_hooks=True,
                folder_id="f-b",
            )
        ],
        initial_folders=[
            PromptFolderDTO(id="f-b", name="Zeta"),
            PromptFolderDTO(id="f-a", name="Alpha"),
        ],
    )
    catalog = repo.list_catalog()
    assert len(catalog["presets"]) == 9
    assert [f["name"] for f in catalog["folders"]] == ["Alpha", "Zeta"]
    assert [p["id"] for p in catalog["prompts"]] == ["p-1"]
    assert catalog["prompts"][0]["folderId"] == "f-b"


def test_file_prompt_repository_stat_cache_hits_and_detects_external_updates(tmp_path, monkeypatch):
    """Verify stat+inode caching avoids repeat JSON loads, isolates mutations, and catches atomic swaps."""
    store = tmp_path / "prompt.json"
    store.write_text(
        json.dumps(
            {
                "version": PROMPT_STORE_VERSION,
                "folders": [{"id": "f-1", "name": "General"}],
                "prompts": [
                    {
                        "id": "p-1",
                        "promptName": "AlphaOne",
                        "description": "Initial",
                        "prompt": "Find bold hooks.",
                        "numHooks": 10,
                        "autoHooks": False,
                        "folderId": "f-1",
                    }
                ],
            }
        ),
        encoding="utf-8",
    )

    repo = FilePromptRepository(str(tmp_path))
    load_calls = 0
    original_load = json.load

    def counting_load(*args, **kwargs):
        nonlocal load_calls
        load_calls += 1
        return original_load(*args, **kwargs)

    monkeypatch.setattr(json, "load", counting_load)

    first = repo.list_catalog()
    repo.list_folders()
    repo.list_prompts()
    second = repo.list_catalog()
    assert load_calls == 1
    assert first == second

    # Mutating returned snapshot must not corrupt cached state
    first["folders"][0]["name"] = "CORRUPTED"
    first["prompts"][0]["name"] = "CORRUPTED"
    after_mutation = repo.list_catalog()
    assert after_mutation["folders"][0]["name"] == "General"
    assert after_mutation["prompts"][0]["name"] == "AlphaOne"
    assert load_calls == 1

    # Post-write cache is refreshed directly without re-reading disk
    created = repo.add_prompt(
        name="BetaTwo",
        description="Added",
        prompt="Another prompt.",
        folder_id="f-1",
    )
    after_write = repo.list_catalog()
    assert {p["id"] for p in after_write["prompts"]} == {"p-1", created.id}
    assert load_calls == 1

    # External equal-byte-length atomic replace must invalidate via inode/mtime fingerprint
    payload_text = json.dumps(
        {
            "version": PROMPT_STORE_VERSION,
            "folders": [{"id": "f-1", "name": "General"}],
            "prompts": [
                {
                    "id": "p-1",
                    "promptName": "GammaOne",
                    "description": "Initial",
                    "prompt": "Find bold hooks.",
                    "numHooks": 10,
                    "autoHooks": False,
                    "folderId": "f-1",
                }
            ],
        }
    )
    assert len("AlphaOne") == len("GammaOne")
    tmp_swap = tmp_path / ".swap.tmp"
    tmp_swap.write_text(payload_text, encoding="utf-8")
    os.replace(tmp_swap, store)

    after_external = repo.list_catalog()
    assert load_calls == 2
    assert len(after_external["prompts"]) == 1
    assert after_external["prompts"][0]["name"] == "GammaOne"


def test_file_prompt_repository_concurrent_reads_and_writes_are_safe(tmp_path):
    """Verify RLock serializes concurrent mutations and keeps snapshot reads referentially valid."""
    from concurrent.futures import ThreadPoolExecutor

    repo = FilePromptRepository(str(tmp_path))
    base_folder = repo.create_folder("Base")

    def run_add_prompt(idx: int):
        return repo.add_prompt(
            name=f"Prompt {idx}",
            description=f"Desc {idx}",
            prompt=f"Body {idx}",
            folder_id=base_folder.id,
        )

    def run_create_folder(idx: int):
        return repo.create_folder(f"Folder {idx}")

    def run_list_catalog(_: int):
        return repo.list_catalog()

    with ThreadPoolExecutor(max_workers=8) as executor:
        futures = []
        for i in range(12):
            futures.append(("prompt", executor.submit(run_add_prompt, i)))
            futures.append(("read", executor.submit(run_list_catalog, i)))
            futures.append(("read", executor.submit(run_list_catalog, i + 100)))
            if i < 4:
                futures.append(("folder", executor.submit(run_create_folder, i)))

        for kind, fut in futures:
            result = fut.result()
            if kind == "read":
                folder_ids = {f["id"] for f in result["folders"]}
                for p in result["prompts"]:
                    assert p["folderId"] in folder_ids

    final = repo.list_catalog()
    assert len(final["folders"]) == 5
    assert len(final["prompts"]) == 12
