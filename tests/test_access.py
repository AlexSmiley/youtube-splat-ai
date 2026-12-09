from fastapi.testclient import TestClient
from backend import main
from backend.access import denial

KEY = "k" * 24


def test_reads_and_local_posts_are_open(monkeypatch):
    monkeypatch.delenv("WORKER_ACCESS_KEY", raising=False)
    monkeypatch.delenv("ALLOW_UNAUTHENTICATED", raising=False)
    assert denial("GET", "/jobs/abc", {}, "203.0.113.9") is None
    assert denial("POST", "/jobs", {}, "127.0.0.1") is None


def test_remote_posts_need_a_key(monkeypatch):
    monkeypatch.delenv("WORKER_ACCESS_KEY", raising=False)
    monkeypatch.delenv("ALLOW_UNAUTHENTICATED", raising=False)
    assert denial("POST", "/jobs/upload", {}, "203.0.113.9")[0] == 403
    monkeypatch.setenv("WORKER_ACCESS_KEY", KEY)
    assert denial("POST", "/jobs", {}, "127.0.0.1")[0] == 401
    assert denial("POST", "/jobs", {"x-access-key": "wrong"}, "203.0.113.9")[0] == 401
    assert denial("POST", "/jobs", {"x-access-key": KEY}, "203.0.113.9") is None
    monkeypatch.setenv("WORKER_ACCESS_KEY", "short")
    assert denial("POST", "/jobs", {"x-access-key": "short"}, "203.0.113.9")[0] == 503


def test_api_rejects_missing_key_before_reading_upload(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "ROOT", tmp_path)
    monkeypatch.setenv("WORKER_ACCESS_KEY", KEY)
    r = TestClient(main.app).post("/jobs/upload", files={"video": ("clip.mp4", b"x", "video/mp4")})
    assert r.status_code == 401
    assert not list(tmp_path.iterdir())


def test_queue_is_bounded(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "ROOT", tmp_path)
    monkeypatch.setattr(main, "MAX_QUEUED", 1)
    monkeypatch.setattr(main, "pending", 0)
    monkeypatch.setattr(
        main.threading, "Thread", lambda **kw: type("Stub", (), {"start": lambda self: None})()
    )
    c = TestClient(main.app)
    body = {"url": "https://youtu.be/oxxucX4dr5k", "engine": "gsplat"}
    assert c.post("/jobs", json=body).status_code == 202
    assert c.post("/jobs", json=body).status_code == 429
    main.release_slot()
    assert c.post("/jobs", json=body).status_code == 202
