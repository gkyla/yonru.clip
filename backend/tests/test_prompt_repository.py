import pytest
import tempfile
import json
import shutil
import sys
import os

# Dynamic path resolution to backend root
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from core.prompt_repository import (
    PromptDTO,
    FilePromptRepository,
    InMemoryPromptRepository
)


def test_in_memory_prompt_repository():
    """Verify InMemoryPromptRepository listing, retrieving, adding, editing, and deleting."""
    initial_prompt = PromptDTO(
        id="prompt.json::0",
        name="Initial Hook",
        description="Initial plain-text description",
        prompt="Initial prompt template",
        num_hooks=3,
        auto_hooks=False
    )
    repo = InMemoryPromptRepository([initial_prompt])

    # 1. List
    prompts = repo.list_prompts()
    assert len(prompts) == 1
    assert prompts[0].id == "prompt.json::0"
    assert prompts[0].name == "Initial Hook"
    assert prompts[0].description == "Initial plain-text description"
    dto_dict = prompts[0].to_dict()
    assert dto_dict["description"] == "Initial plain-text description"
    assert "suitableFor" not in dto_dict

    # 2. Get Text
    assert repo.get_prompt_text("prompt.json::0") == "Initial prompt template"
    assert repo.get_prompt_text("nonexistent") is None

    # 3. Add
    repo.add_prompt(
        name="Added Hook",
        description="Line 1\nLine 2  ",
        prompt="Added prompt template",
        num_hooks=5,
        auto_hooks=True
    )
    prompts = repo.list_prompts()
    assert len(prompts) == 2
    added_uuid = prompts[1].id
    assert added_uuid != "prompt.json::1"
    assert len(added_uuid) > 10  # is a generated UUID
    assert prompts[1].name == "Added Hook"
    assert prompts[1].description == "Line 1 Line 2"
    assert prompts[1].auto_hooks is True

    # 4. Edit
    repo.edit_prompt(
        id=added_uuid,
        name="Edited Hook",
        description="  Updated single line\r\nwith humor  ",
        prompt="Edited prompt template",
        num_hooks=7,
        auto_hooks=False
    )
    prompts = repo.list_prompts()
    assert len(prompts) == 2
    assert prompts[1].name == "Edited Hook"
    assert prompts[1].description == "Updated single line with humor"
    assert prompts[1].num_hooks == 7
    assert prompts[1].auto_hooks is False

    # 5. Invalid Edit raising error
    with pytest.raises(KeyError):
        repo.edit_prompt("invalid_id", "Name", "", "Prompt")

    # 6. Delete
    repo.delete_prompt(added_uuid)
    prompts = repo.list_prompts()
    assert len(prompts) == 1
    assert prompts[0].id == "prompt.json::0"

    with pytest.raises(KeyError):
        repo.delete_prompt(added_uuid)


def test_file_prompt_repository():
    """Verify FilePromptRepository against temporary directory file mutations."""
    temp_dir = tempfile.mkdtemp()
    try:
        repo = FilePromptRepository(temp_dir)

        # 1. Empty List
        assert len(repo.list_prompts()) == 0

        # 2. Add prompt (creates prompt.json)
        repo.add_prompt(
            name="Education Hook",
            description="Sharp health breakdown clips",
            prompt="Debunk the health myths using {num_hooks} hooks.",
            num_hooks=10,
            auto_hooks=False
        )

        prompts = repo.list_prompts()
        assert len(prompts) == 1
        uuid1 = prompts[0].id
        assert len(uuid1) > 10
        assert prompts[0].name == "Education Hook"
        assert prompts[0].description == "Sharp health breakdown clips"

        # 3. Get raw prompt text
        text = repo.get_prompt_text(uuid1)
        assert text == "Debunk the health myths using {num_hooks} hooks."

        # 4. Add another prompt (appends to prompt.json) with empty/whitespace description
        repo.add_prompt(
            name="Story Hook",
            description="   ",
            prompt="Tell a story.",
            num_hooks=5,
            auto_hooks=True
        )
        prompts = repo.list_prompts()
        assert len(prompts) == 2
        uuid2 = prompts[1].id
        assert uuid2 != uuid1
        assert prompts[1].description == ""

        # 5. Edit prompt
        repo.edit_prompt(
            id=uuid1,
            name="Updated Education Hook",
            description="Line one\nLine two",
            prompt="Debunk sciences myths.",
            num_hooks=8,
            auto_hooks=True
        )

        prompts = repo.list_prompts()
        assert len(prompts) == 2
        assert prompts[0].name == "Updated Education Hook"
        assert prompts[0].description == "Line one Line two"
        assert prompts[0].prompt == "Debunk sciences myths."
        assert prompts[0].num_hooks == 8
        assert prompts[0].auto_hooks is True

        # 6. Verify file contents on disk
        with open(os.path.join(temp_dir, "prompt.json"), "r", encoding="utf-8") as f:
            data = json.load(f)
            assert len(data) == 2
            assert data[0]["promptName"] == "Updated Education Hook"
            assert data[0]["description"] == "Line one Line two"
            assert "suitableFor" not in data[0]
            assert data[0]["id"] == uuid1
            assert data[1]["promptName"] == "Story Hook"
            assert data[1]["description"] == ""
            assert data[1]["id"] == uuid2

        # 7. Delete prompt
        repo.delete_prompt(uuid1)
        prompts = repo.list_prompts()
        assert len(prompts) == 1
        assert prompts[0].id == uuid2
        assert prompts[0].name == "Story Hook"

        # Verify on disk
        with open(os.path.join(temp_dir, "prompt.json"), "r", encoding="utf-8") as f:
            data = json.load(f)
            assert len(data) == 1
            assert data[0]["id"] == uuid2

        # Delete the last prompt (file should be removed/deleted)
        repo.delete_prompt(uuid2)
        assert len(repo.list_prompts()) == 0
        assert not os.path.exists(os.path.join(temp_dir, "prompt.json"))

    finally:
        shutil.rmtree(temp_dir)


def test_prompt_validation():
    """Verify validate_prompt rejects invalid prompt parameters."""
    repo = InMemoryPromptRepository([])

    # Empty name
    with pytest.raises(ValueError, match="Prompt name cannot be empty"):
        repo.add_prompt(name="", description="", prompt="Valid prompt text")

    # Empty prompt
    with pytest.raises(ValueError, match="Prompt template text cannot be empty"):
        repo.add_prompt(name="Valid Name", description="", prompt="   ")

    # Description exceeding 160 chars
    with pytest.raises(ValueError, match="160 characters or fewer"):
        repo.add_prompt(
            name="Valid Name",
            description="x" * 161,
            prompt="Valid prompt text",
        )

    # Exactly 160 chars is allowed
    repo.add_prompt(name="Max Length", description="x" * 160, prompt="Valid prompt text")
    assert len(repo.list_prompts()[0].description) == 160

    # Invalid hook counts
    with pytest.raises(ValueError, match="num_hooks must be between 1 and 50"):
        repo.add_prompt(name="Valid Name", description="", prompt="Valid prompt", num_hooks=0)

    with pytest.raises(ValueError, match="num_hooks must be between 1 and 50"):
        repo.add_prompt(name="Valid Name", description="", prompt="Valid prompt", num_hooks=100)


def test_get_prompt_and_format_prompt():
    """Verify get_prompt and format_prompt on InMemory and FilePromptRepository."""
    temp_dir = tempfile.mkdtemp()
    try:
        repo = FilePromptRepository(temp_dir)
        repo.add_prompt(
            name="Template Test",
            description="Testing formatting helpers",
            prompt="Generate {num_hooks} hooks for topic {topic} from: {transcript}",
            num_hooks=5
        )
        prompts = repo.list_prompts()
        p_id = prompts[0].id

        # get_prompt
        dto = repo.get_prompt(p_id)
        assert dto is not None
        assert dto.name == "Template Test"
        assert dto.description == "Testing formatting helpers"
        assert dto.num_hooks == 5

        # format_prompt
        formatted = repo.format_prompt(p_id, {"num_hooks": 3, "topic": "AI", "transcript": "sample transcript"})
        assert formatted == "Generate 3 hooks for topic AI from: sample transcript"

        # Non-existent prompt
        assert repo.get_prompt("non_existent_id") is None
        assert repo.format_prompt("non_existent_id", {}) is None
    finally:
        shutil.rmtree(temp_dir)


def test_file_prompt_repository_seeds_from_example_without_duplicating_or_overwriting(tmp_path):
    """Verify prompt.example.json seeds missing prompt.json once, is ignored during queries, and preserves edits."""
    example_file = tmp_path / "prompt.example.json"
    example_payload = [
        {
            "id": "starter-1",
            "promptName": "Starter Prompt",
            "description": "General starter summary",
            "prompt": "Starter text",
            "numHooks": 5,
            "autoHooks": False,
        }
    ]
    example_file.write_text(json.dumps(example_payload, indent=2), encoding="utf-8")

    # 1. Missing prompt.json should be seeded from prompt.example.json
    repo = FilePromptRepository(str(tmp_path))
    prompts = repo.list_prompts()
    assert len(prompts) == 1
    assert prompts[0].id == "starter-1"
    assert prompts[0].name == "Starter Prompt"
    assert prompts[0].description == "General starter summary"
    assert (tmp_path / "prompt.json").is_file()

    # 2. Editing prompt mutates prompt.json, never prompt.example.json
    repo.edit_prompt(
        id="starter-1",
        name="Creator Custom Prompt",
        description="High-energy gaming commentary",
        prompt="Custom text",
        num_hooks=8,
        auto_hooks=True,
    )
    assert json.loads(example_file.read_text(encoding="utf-8"))[0]["promptName"] == "Starter Prompt"

    # 3. Re-opening repository preserves local prompt.json edits without overwriting
    reloaded = FilePromptRepository(str(tmp_path))
    reloaded_prompts = reloaded.list_prompts()
    assert len(reloaded_prompts) == 1
    assert reloaded_prompts[0].name == "Creator Custom Prompt"
    assert reloaded_prompts[0].description == "High-energy gaming commentary"
    assert reloaded_prompts[0].prompt == "Custom text"


def test_file_prompt_repository_drops_legacy_suitable_for_cleanly(tmp_path, monkeypatch):
    """Verify legacy suitableFor is stripped on load without joining tags, and removed cleanly on edit."""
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
    prompts = repo.list_prompts()
    assert [p.description for p in prompts] == ["", ""]

    saved_list = json.loads(list_file.read_text(encoding="utf-8"))
    assert "suitableFor" not in saved_list[0]
    assert saved_list[0]["description"] == ""

    saved_dict = json.loads(dict_file.read_text(encoding="utf-8"))
    assert "suitableFor" not in saved_dict
    assert saved_dict["description"] == ""

    # Subsequent list_prompts must not rewrite unchanged files
    dump_calls = 0
    original_dump = json.dump

    def counting_dump(*args, **kwargs):
        nonlocal dump_calls
        dump_calls += 1
        return original_dump(*args, **kwargs)

    monkeypatch.setattr(json, "dump", counting_dump)
    assert [p.description for p in repo.list_prompts()] == ["", ""]
    assert dump_calls == 0

    # Editing an entry that still has suitableFor also cleans it
    list_file.write_text(
        json.dumps(
            [
                {
                    "id": "legacy-list-1",
                    "promptName": "Legacy List Prompt",
                    "suitableFor": ["stale"],
                    "prompt": "Prompt body",
                }
            ]
        ),
        encoding="utf-8",
    )
    repo.edit_prompt(
        id="legacy-list-1",
        name="Cleaned Prompt",
        description="Fresh summary",
        prompt="Updated body",
    )
    edited_list = json.loads(list_file.read_text(encoding="utf-8"))
    assert "suitableFor" not in edited_list[0]
    assert edited_list[0]["description"] == "Fresh summary"


