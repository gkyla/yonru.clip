import os
import sys
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

import main
from core.prompt_repository import FilePromptRepository


def _client_with_repo(tmp_path, monkeypatch) -> TestClient:
    repo = FilePromptRepository(str(tmp_path))
    monkeypatch.setattr(main, "prompt_repository", repo)
    return TestClient(main.app)


def test_prompts_api_returns_presets_folders_and_prompts(tmp_path, monkeypatch):
    client = _client_with_repo(tmp_path, monkeypatch)

    res = client.get("/api/prompts")
    assert res.status_code == 200
    body = res.json()
    assert [p["id"] for p in body["presets"]] == [
        "auto",
        "humor",
        "educational",
        "storytelling",
        "debate",
    ]
    assert [p["name"] for p in body["presets"]] == [
        "Virality",
        "Funny & Relatable",
        "Educational & Debunk",
        "Story & Deep Talk",
        "Hot Takes",
    ]
    assert body["folders"] == []
    assert body["prompts"] == []


def test_prompts_api_folder_and_prompt_lifecycle(tmp_path, monkeypatch):
    client = _client_with_repo(tmp_path, monkeypatch)

    # Reserved name rejected
    bad_folder = client.post("/api/prompt-folders", json={"name": "Presets"})
    assert bad_folder.status_code == 400

    # Create two folders
    f_podcast = client.post("/api/prompt-folders", json={"name": "Podcast"})
    assert f_podcast.status_code == 200
    podcast_id = f_podcast.json()["folder"]["id"]

    f_health = client.post("/api/prompt-folders", json={"name": "Health"})
    assert f_health.status_code == 200
    health_id = f_health.json()["folder"]["id"]

    # Add prompt requires valid folderId and returns created id
    missing_folder = client.post(
        "/api/prompts/add",
        json={"promptName": "Orphan", "description": "", "prompt": "Body", "folderId": ""},
    )
    assert missing_folder.status_code == 400

    created_res = client.post(
        "/api/prompts/add",
        json={
            "promptName": "DR tirta v2",
            "description": "High energy myth busting",
            "prompt": "Find bold myth busting clips.",
            "numHooks": 10,
            "autoHooks": True,
            "folderId": podcast_id,
        },
    )
    assert created_res.status_code == 200
    created_id = created_res.json()["id"]
    assert created_id
    assert created_res.json()["prompt"]["folderId"] == podcast_id

    # Edit prompt (including changing folder)
    edit_res = client.put(
        "/api/prompts/edit",
        json={
            "id": created_id,
            "promptName": "DR tirta v3",
            "description": "Updated",
            "prompt": "Updated instructions",
            "numHooks": 10,
            "autoHooks": True,
            "folderId": health_id,
        },
    )
    assert edit_res.status_code == 200
    assert edit_res.json()["prompt"]["folderId"] == health_id

    # Move prompt back to Podcast
    move_res = client.patch(
        f"/api/prompts/{created_id}/move",
        json={"folderId": podcast_id},
    )
    assert move_res.status_code == 200
    assert move_res.json()["prompt"]["folderId"] == podcast_id

    # Rename folder keeps stable UUID
    rename_res = client.put(
        f"/api/prompt-folders/{podcast_id}",
        json={"name": "Deep Talk Podcasts"},
    )
    assert rename_res.status_code == 200
    assert rename_res.json()["folder"]["id"] == podcast_id
    assert rename_res.json()["folder"]["name"] == "Deep Talk Podcasts"

    # Read-only preset guards return 403
    assert (
        client.put(
            "/api/prompts/edit",
            json={
                "id": "auto",
                "promptName": "Overwrite",
                "description": "",
                "prompt": "Hack",
                "folderId": podcast_id,
            },
        ).status_code
        == 403
    )
    assert (
        client.patch("/api/prompts/humor/move", json={"folderId": podcast_id}).status_code
        == 403
    )
    assert client.delete("/api/prompts/debate").status_code == 403

    # Non-empty delete without choice returns 400
    assert client.delete(f"/api/prompt-folders/{podcast_id}").status_code == 400

    # Non-empty delete with moveToFolderId moves prompts and removes old folder
    del_move = client.request(
        "DELETE",
        f"/api/prompt-folders/{podcast_id}",
        json={"moveToFolderId": health_id},
    )
    assert del_move.status_code == 200
    assert del_move.json()["movedCount"] == 1

    listing = client.get("/api/prompts").json()
    assert [f["id"] for f in listing["folders"]] == [health_id]
    assert listing["prompts"][0]["folderId"] == health_id

    # Non-empty cascade delete removes folder and its prompts
    del_cascade = client.request(
        "DELETE",
        f"/api/prompt-folders/{health_id}",
        json={"deletePrompts": True},
    )
    assert del_cascade.status_code == 200
    assert del_cascade.json()["deletedPromptIds"] == [created_id]

    final_listing = client.get("/api/prompts").json()
    assert final_listing["folders"] == []
    assert final_listing["prompts"] == []
