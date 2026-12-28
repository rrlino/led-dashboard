"""Exercise the public HTTP contract in a temporary, hardware-free workspace."""
import importlib
from pathlib import Path
import pytest


@pytest.fixture(scope="module")
def service(tmp_path_factory):
    with pytest.MonkeyPatch.context() as patch:
        patch.chdir(tmp_path_factory.mktemp("panel"))
        patch.delenv("LED_DEVICE", raising=False)
        patch.delenv("LED_GUEST", raising=False)
        module = importlib.import_module("server.app")
        assert isinstance(module.display, module.MockDisplay)
        assert module.engine.display is module.display
        yield module


def test_fresh_install(service):
    client = service.app.test_client()
    assert client.get("/healthz").json["mode"] == "simulator"
    ops = client.get("/api/v1/ops").json["data"]
    assert ops["simulated"]
    assert ops["digest"]["metrics"] == ["builds", "disk"]
    assert service._store.path == Path("data/simulator/events.json")
    assert "rocket.png" in client.get("/api/v1/images").json["data"]["images"]
    assert client.get("/api/v1/openapi.json").status_code == 200


def test_examples(service):
    client = service.app.test_client()
    def event(kind, payload):
        return client.post("/api/v1/event", json={"type": kind, "source": "cli",
                                                 "payload": payload}).json
    assert event("kpi", {"metric": "builds", "value": 42})["data"]["accepted"]
    slots = service.engine.preview_digest(None)["slots"]
    assert any(s.get("hero") == "42" for s in slots)
    alert = dict(system="LAB", headline="Check fan", severity="warn", ref="demo:fan")
    assert event("alert", alert)["ok"]
    assert "demo:fan" in service._store.active_incidents()
    assert event("alert", dict(alert, resolved=True))["ok"]
    assert not service._store.active_incidents()


def test_studio_slides_and_gallery(service):
    client = service.app.test_client()
    slides = [{"type": "text", "data": {"text": "Hello"}, "duration": 4},
              {"type": "image", "file": "rocket.png", "duration": 8}]
    assert client.post("/api/v1/queue", json={"items": slides}).json["ok"]
    first = service.queue.pop()
    assert first.data["text"] == "Hello" and first.duration == 4
    assert client.post("/api/v1/queue", json={"items": [{"type": "image", "file": "missing.png"}]}).status_code == 400
    assert client.post("/api/v1/qr", json={"text": "hello"}).status_code == 200
