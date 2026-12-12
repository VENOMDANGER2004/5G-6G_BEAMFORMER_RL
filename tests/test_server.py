import pytest

pytest.importorskip("fastapi")
pytest.importorskip("httpx")
from fastapi.testclient import TestClient  # noqa: E402

from server.app import app  # noqa: E402

client = TestClient(app)


def test_health_and_tasks():
    assert client.get("/health").json()["status"] == "ok"
    names = [t["name"] for t in client.get("/tasks").json()["tasks"]]
    assert names == ["6g_beamformer_easy", "6g_beamformer_medium", "6g_beamformer_hard"]


def test_episode_round_trip():
    r = client.post("/reset", json={"task_name": "6g_beamformer_medium", "seed": 7}).json()
    eid = r["episode_id"]
    assert r["observation"]["step"] == 0
    s = client.post("/step", json={"episode_id": eid, "action": "steer_-10"}).json()
    assert s["step"] == 1 and 0.0 <= s["reward"] <= 1.0 and s["info"]["last_action_error"] is None
    s = client.post("/step", json={"episode_id": eid, "phases": [0, 45, 90, 135, 180, 225, 270, 315]}).json()
    assert s["observation"]["phases"] == [0, 45, 90, 135, 180, 225, 270, 315]
    bad = client.post("/step", json={"episode_id": eid, "phases": [999] * 8}).json()
    assert "0 to 359" in bad["info"]["last_action_error"]
    st = client.get(f"/state/{eid}").json()
    assert st["step"] == 3 and st["done"] is False


def test_seeded_reset_is_reproducible():
    a = client.post("/reset", json={"task_name": "6g_beamformer_hard", "seed": 11}).json()["observation"]
    b = client.post("/reset", json={"task_name": "6g_beamformer_hard", "seed": 11}).json()["observation"]
    assert a == b


def test_finished_episode_and_errors():
    eid = client.post("/reset", json={"task_name": "6g_beamformer_easy", "seed": 1}).json()["episode_id"]
    for _ in range(30):
        last = client.post("/step", json={"episode_id": eid, "action": "steer_0"}).json()
    assert last["done"] is True and "score" in last["info"]
    assert client.post("/step", json={"episode_id": eid, "action": "steer_0"}).status_code == 409
    assert client.post("/step", json={"episode_id": "nope", "action": "steer_0"}).status_code == 404
    assert client.post("/step", json={"episode_id": eid}).status_code == 422
    assert client.post("/reset", json={"task_name": "bad"}).status_code == 400
