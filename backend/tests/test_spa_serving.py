import os
import pytest
from fastapi.testclient import TestClient

import sys
backend_path = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if backend_path not in sys.path:
    sys.path.insert(0, backend_path)

from main import app

@pytest.fixture
def client():
    return TestClient(app)

def test_api_index(client):
    """GET /api returns the standard Yonru API v2 status."""
    res = client.get("/api")
    assert res.status_code == 200
    assert res.json() == {"status": "ok", "service": "Yonru API v2"}

def test_spa_root_serves_index(client, tmp_path, monkeypatch):
    """GET / serves index.html if present in frontend build directory."""
    # Point frontend_dist to tmp_path
    index_file = tmp_path / "index.html"
    index_file.write_text("<!DOCTYPE html><html><body>Yonru App</body></html>", encoding="utf-8")
    
    import main
    monkeypatch.setattr(main, "frontend_dist", str(tmp_path))
    
    res = client.get("/")
    assert res.status_code == 200
    assert "Yonru App" in res.text

def test_spa_fallback_for_client_routes(client, tmp_path, monkeypatch):
    """GET /editor or /settings falls back to index.html if route not a static file."""
    index_file = tmp_path / "index.html"
    index_file.write_text("<!DOCTYPE html><html><body>Yonru App SPA</body></html>", encoding="utf-8")
    
    import main
    monkeypatch.setattr(main, "frontend_dist", str(tmp_path))
    
    res = client.get("/editor")
    assert res.status_code == 200
    assert "Yonru App SPA" in res.text
    
    res = client.get("/settings")
    assert res.status_code == 200
    assert "Yonru App SPA" in res.text

def test_spa_serves_exact_static_file_when_present(client, tmp_path, monkeypatch):
    """GET /robots.txt serves the exact file from frontend_dist."""
    robots_file = tmp_path / "robots.txt"
    robots_file.write_text("User-agent: *\nDisallow: /", encoding="utf-8")
    
    import main
    monkeypatch.setattr(main, "frontend_dist", str(tmp_path))
    
    res = client.get("/robots.txt")
    assert res.status_code == 200
    assert "User-agent: *" in res.text

def test_api_and_assets_404_not_intercepted_by_spa(client, tmp_path, monkeypatch):
    """Non-existent API or asset routes return 404 and are NOT intercepted by SPA fallback."""
    index_file = tmp_path / "index.html"
    index_file.write_text("<!DOCTYPE html><html><body>Yonru App SPA</body></html>", encoding="utf-8")
    
    import main
    monkeypatch.setattr(main, "frontend_dist", str(tmp_path))
    
    res = client.get("/api/nonexistent-endpoint")
    assert res.status_code == 404
    assert "Yonru App SPA" not in res.text
    
    res = client.get("/static/nonexistent.mp4")
    assert res.status_code == 404
    assert "Yonru App SPA" not in res.text

    res = client.get("/assets/nonexistent.jpg")
    assert res.status_code == 404
    assert "Yonru App SPA" not in res.text

    res = client.get("/_nuxt")
    assert res.status_code == 404
    assert "Yonru App SPA" not in res.text

    res = client.get("/_nuxt/missing-chunk.js")
    assert res.status_code == 404
    assert "Yonru App SPA" not in res.text


def test_spa_head_304_and_cache_control_no_cache(client, tmp_path, monkeypatch):
    """SPA HTML routes and root static files support HEAD, ETag/304, and Cache-Control: no-cache."""
    (tmp_path / "index.html").write_text("<!DOCTYPE html><html><body>Yonru App</body></html>", encoding="utf-8")
    (tmp_path / "robots.txt").write_text("User-agent: *\nDisallow: /", encoding="utf-8")
    (tmp_path / "editor").mkdir()
    (tmp_path / "editor" / "index.html").write_text(
        "<!DOCTYPE html><html><body>Yonru Editor</body></html>", encoding="utf-8"
    )

    import main
    monkeypatch.setattr(main, "frontend_dist", str(tmp_path))

    for path in ["/", "/editor", "/settings", "/robots.txt"]:
        get_res = client.get(path)
        assert get_res.status_code == 200
        assert get_res.headers.get("cache-control") == "no-cache"
        etag = get_res.headers.get("etag")
        assert etag

        head_res = client.head(path)
        assert head_res.status_code == 200
        assert head_res.content == b""
        assert head_res.headers.get("cache-control") == "no-cache"
        assert head_res.headers.get("etag") == etag

        not_mod = client.get(path, headers={"If-None-Match": etag})
        assert not_mod.status_code == 304
        assert not_mod.content == b""
        assert not_mod.headers.get("cache-control") == "no-cache"
        assert not_mod.headers.get("etag") == etag


def test_spa_traversal_returns_404(client, tmp_path, monkeypatch):
    """Path traversal attempts return 404 and never fall back to index.html."""
    (tmp_path / "index.html").write_text("<!DOCTYPE html><html><body>Yonru App SPA</body></html>", encoding="utf-8")

    import main
    monkeypatch.setattr(main, "frontend_dist", str(tmp_path))

    for path in ["/%2e%2e/%2e%2e/package.json", "/..%2f..%2fbackend/.env"]:
        res = client.get(path)
        assert res.status_code == 404
        assert "Yonru App SPA" not in res.text
