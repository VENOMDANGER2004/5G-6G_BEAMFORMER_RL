"""FastAPI server for the 6G beamformer environment (OpenEnv-style HTTP API).

Endpoints
    GET  /                     Short description and links
    GET  /health               Service status
    GET  /tasks                The three tasks and their settings
    POST /reset                Start an episode (optional seed) and get its episode_id
    POST /step                 Apply an action to an episode
    GET  /state/{episode_id}   Current observation of an episode

Run locally:   uvicorn server.app:app --port 8000      (or: python server/app.py)
Run in Docker: docker build -t beamformer . && docker run -p 8000:8000 beamformer
Interactive docs: http://localhost:8000/docs
"""

from __future__ import annotations

import os
import sys
import threading
import time
import uuid
from collections import OrderedDict
from dataclasses import asdict
from typing import List, Optional

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

# Allow `python server/app.py` from a source checkout without installing the package.
ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

from beamformer.env import MAX_STEPS, TARGET_SINR_DB, TASKS, BeamformerEnv  # noqa: E402

MAX_EPISODES = int(os.getenv("MAX_EPISODES", "256"))
EPISODE_TTL_S = int(os.getenv("EPISODE_TTL_S", "3600"))

app = FastAPI(
    title="6G Beamformer Environment API",
    version="3.0.0",
    description=(
        "Steer an 8-element antenna array with phase shifts to keep a mobile user's SINR at or "
        f"above {TARGET_SINR_DB:.0f} dB. SINR is computed from the phases you send."
    ),
)


class _Episode:
    def __init__(self, task_name: str, env: BeamformerEnv):
        self.task_name = task_name
        self.env = env
        self.lock = threading.Lock()
        self.touched = time.monotonic()


_episodes: "OrderedDict[str, _Episode]" = OrderedDict()
_registry_lock = threading.Lock()


class ResetRequest(BaseModel):
    task_name: str = Field("6g_beamformer_easy", description="One of the names returned by GET /tasks")
    seed: Optional[int] = Field(None, description="Seed for a reproducible episode")


class StepRequest(BaseModel):
    episode_id: str
    action: Optional[str] = Field(
        None,
        description='Command text: "set_phases_0_45_90_135_180_225_270_315" or "steer_-20"',
    )
    phases: Optional[List[int]] = Field(None, description="Alternative to action: 8 phases in degrees, 0 to 359")


def _evict_locked() -> None:
    now = time.monotonic()
    for key in [k for k, e in _episodes.items() if now - e.touched > EPISODE_TTL_S]:
        del _episodes[key]
    while len(_episodes) >= MAX_EPISODES:
        _episodes.popitem(last=False)  # least recently used


def _get(episode_id: str) -> _Episode:
    with _registry_lock:
        ep = _episodes.get(episode_id)
        if ep is None:
            raise HTTPException(status_code=404, detail="Unknown or expired episode_id. Call POST /reset first.")
        ep.touched = time.monotonic()
        _episodes.move_to_end(episode_id)
        return ep


@app.get("/")
def root() -> dict:
    return {"name": "telecom_array", "docs": "/docs", "tasks": "/tasks", "health": "/health"}


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "environment": "telecom_array", "active_episodes": len(_episodes)}


@app.get("/tasks")
def list_tasks() -> dict:
    return {
        "target_sinr_db": TARGET_SINR_DB,
        "max_steps": MAX_STEPS,
        "tasks": [asdict(t) for t in TASKS.values()],
    }


@app.post("/reset")
def reset(request: Optional[ResetRequest] = None) -> dict:
    request = request or ResetRequest()
    if request.task_name not in TASKS:
        raise HTTPException(status_code=400, detail=f"Unknown task. Choose one of: {list(TASKS)}")
    env = BeamformerEnv(task_name=request.task_name)
    observation = env.reset(seed=request.seed)
    episode_id = uuid.uuid4().hex
    with _registry_lock:
        _evict_locked()
        _episodes[episode_id] = _Episode(request.task_name, env)
    return {
        "episode_id": episode_id,
        "task_name": request.task_name,
        "observation": observation.model_dump(),
        "reward": 0.0,
        "done": False,
        "max_steps": env.max_steps,
    }


@app.post("/step")
def step(request: StepRequest) -> dict:
    ep = _get(request.episode_id)
    if request.phases is not None:
        action = request.phases
    elif request.action:
        action = request.action
    else:
        raise HTTPException(status_code=422, detail="Provide either 'action' or 'phases'.")
    with ep.lock:
        if ep.env.done:
            raise HTTPException(status_code=409, detail="Episode has finished. Call POST /reset to start a new one.")
        observation, reward, done, info = ep.env.step(action)
    return {
        "episode_id": request.episode_id,
        "step": observation.step,
        "observation": observation.model_dump(),
        "reward": reward,
        "done": done,
        "info": info,
    }


@app.get("/state/{episode_id}")
def state(episode_id: str) -> dict:
    ep = _get(episode_id)
    with ep.lock:
        env = ep.env
        out = {
            "episode_id": episode_id,
            "task_name": ep.task_name,
            "step": env.step_count,
            "max_steps": env.max_steps,
            "observation": env.state().model_dump(),
            "done": env.done,
        }
        if env.done:
            out.update(score=env.score(), success=env.success())
    return out


def main() -> None:
    import uvicorn

    uvicorn.run(app, host=os.getenv("HOST", "0.0.0.0"), port=int(os.getenv("PORT", "8000")))


if __name__ == "__main__":
    main()
