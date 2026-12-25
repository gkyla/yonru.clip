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
        "gaming_all",
        "gaming_clutch",
        "gaming_funny",
        "gaming_rage",
    ]
    assert [p["name"] for p in body["presets"]] == [
        "Virality",
        "Funny & Relatable",
        "Educational & Debunk",
        "Story & Deep Talk",
        "Hot Takes",
        "All Highlights",
        "Clutch & Big Plays",
        "Funny & Fails",
        "Rage & Reactions",
    ]
    assert [p["content_mode"] for p in body["presets"]] == [
        "podcast",
        "podcast",
        "podcast",
        "podcast",
        "podcast",
        "gaming",
        "gaming",
        "gaming",
        "gaming",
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
    assert (
        client.put(
            "/api/prompts/edit",
            json={
                "id": "gaming_all",
                "promptName": "Overwrite",
                "description": "",
                "prompt": "Hack",
                "folderId": podcast_id,
            },
        ).status_code
        == 403
    )
    assert (
        client.patch("/api/prompts/gaming_clutch/move", json={"folderId": podcast_id}).status_code
        == 403
    )
    assert client.delete("/api/prompts/gaming_all").status_code == 403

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


def test_prompts_api_get_performs_single_locked_cached_load(tmp_path, monkeypatch):
    import json

    client = _client_with_repo(tmp_path, monkeypatch)
    folder_id = client.post("/api/prompt-folders", json={"name": "Podcast"}).json()["folder"]["id"]
    client.post(
        "/api/prompts/add",
        json={
            "promptName": "Hook Finder",
            "description": "Sharp hooks",
            "prompt": "Find hooks.",
            "folderId": folder_id,
        },
    )

    cold_repo = FilePromptRepository(str(tmp_path))
    monkeypatch.setattr(main, "prompt_repository", cold_repo)

    load_calls = 0
    original_load = json.load

    def counting_load(*args, **kwargs):
        nonlocal load_calls
        load_calls += 1
        return original_load(*args, **kwargs)

    monkeypatch.setattr(json, "load", counting_load)

    first = client.get("/api/prompts")
    second = client.get("/api/prompts")
    assert first.status_code == 200
    assert second.status_code == 200
    assert first.json() == second.json()
    assert load_calls == 1


def test_prompts_api_handles_concurrent_reads_and_writes_safely(tmp_path, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor

    client = _client_with_repo(tmp_path, monkeypatch)
    folder_id = client.post("/api/prompt-folders", json={"name": "Shared"}).json()["folder"]["id"]

    def add_one(idx: int):
        with TestClient(main.app) as worker_client:
            res = worker_client.post(
                "/api/prompts/add",
                json={
                    "promptName": f"Concurrent {idx}",
                    "description": "",
                    "prompt": f"Body {idx}",
                    "folderId": folder_id,
                },
            )
            assert res.status_code == 200
            return res.json()["id"]

    def read_once(_: int):
        with TestClient(main.app) as worker_client:
            res = worker_client.get("/api/prompts")
            assert res.status_code == 200
            body = res.json()
            folder_ids = {f["id"] for f in body["folders"]}
            for p in body["prompts"]:
                assert p["folderId"] in folder_ids
            return body

    with ThreadPoolExecutor(max_workers=6) as executor:
        write_futs = [executor.submit(add_one, i) for i in range(10)]
        read_futs = [executor.submit(read_once, i) for i in range(15)]
        created_ids = {f.result() for f in write_futs}
        for f in read_futs:
            f.result()

    final = client.get("/api/prompts").json()
    assert {p["id"] for p in final["prompts"]} == created_ids
    assert len(created_ids) == 10
