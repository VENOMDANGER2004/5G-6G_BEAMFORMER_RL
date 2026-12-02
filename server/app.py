"""
FastAPI server for the 6G Beamformer environment (OpenEnv-style HTTP API).

Endpoints
    GET  /health               Service status
    GET  /tasks                Available tasks and their difficulty
    POST /reset                Start a new episode and get its episode_id
    POST /step                 Apply a phase-shift action to an episode
    GET  /state/{episode_id}   Current observation of an episode

Run locally:   python server/app.py          (or: uvicorn server.app:app)
Run in Docker: docker build -t beamformer . && docker run -p 8000:8000 beamformer
Interactive docs: http://localhost:8000/docs
"""

import os
import sys
import uuid
from typing import Dict, List, Optional

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

# Make the project root importable when the server is started as `python server/app.py`
ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

from beamformer_env import BeamformerEnv  # noqa: E402

TASKS = {
    "6g_beamformer_easy": {"difficulty": "easy", "user_velocity": "stationary"},
    "6g_beamformer_medium": {"difficulty": "medium", "user_velocity": "slow"},
    "6g_beamformer_hard": {"difficulty": "hard", "user_velocity": "fast"},
}
MAX_ACTIVE_EPISODES = 100

app = FastAPI(
    title="6G Beamformer Environment API",
    version="1.0.0",
    description="Steer an 8-element antenna array with phase-shift commands to raise the user's SINR to 15 dB.",
)

# episode_id -> {"task_name": str, "env": BeamformerEnv, "done": bool}
_episodes: Dict[str, dict] = {}


class ResetRequest(BaseModel):
    task_name: str = Field("6g_beamformer_easy", description="One of the names returned by GET /tasks")


class StepRequest(BaseModel):
    episode_id: str
    action: Optional[str] = Field(
        None, description='Command string, for example "set_phases_0_45_90_135_180_225_270_315"'
    )
    phases: Optional[List[int]] = Field(
        None, description="Alternative to action: a list of 8 integer phase angles"
    )


def _get_episode(episode_id: str) -> dict:
    episode = _episodes.get(episode_id)
    if episode is None:
        raise HTTPException(status_code=404, detail="Unknown episode_id. Call POST /reset first.")
    return episode


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "environment": "telecom_array", "active_episodes": len(_episodes)}


@app.get("/tasks")
def list_tasks() -> dict:
    return {"tasks": [{"name": name, **info} for name, info in TASKS.items()]}


@app.post("/reset")
def reset(request: Optional[ResetRequest] = None) -> dict:
    request = request or ResetRequest()
    if request.task_name not in TASKS:
        raise HTTPException(status_code=400, detail=f"Unknown task. Choose one of: {list(TASKS)}")

    # Keep memory bounded: drop the oldest episode when the limit is reached
    if len(_episodes) >= MAX_ACTIVE_EPISODES:
        _episodes.pop(next(iter(_episodes)))

    env = BeamformerEnv(task_name=request.task_name)
    observation = env.reset()
    episode_id = uuid.uuid4().hex
    _episodes[episode_id] = {"task_name": request.task_name, "env": env, "done": False}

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
    episode = _get_episode(request.episode_id)
    if episode["done"]:
        raise HTTPException(status_code=400, detail="Episode has finished. Call POST /reset to start a new one.")

    if request.phases is not None:
        action = "set_phases_" + "_".join(str(p) for p in request.phases)
    elif request.action:
        action = request.action
    else:
        raise HTTPException(status_code=422, detail="Provide either 'action' or 'phases'.")

    env: BeamformerEnv = episode["env"]
    observation, reward, done, info = env.step(action)
    episode["done"] = done

    return {
        "episode_id": request.episode_id,
        "step": env.step_count,
        "observation": observation.model_dump(),
        "reward": float(reward),
        "done": done,
        "info": info,
    }


@app.get("/state/{episode_id}")
def state(episode_id: str) -> dict:
    episode = _get_episode(episode_id)
    env: BeamformerEnv = episode["env"]
    return {
        "episode_id": episode_id,
        "task_name": episode["task_name"],
        "step": env.step_count,
        "max_steps": env.max_steps,
        "observation": env.state().model_dump(),
        "done": episode["done"],
    }


def main() -> None:
    import uvicorn

    uvicorn.run(app, host=os.getenv("HOST", "0.0.0.0"), port=int(os.getenv("PORT", "8000")))


if __name__ == "__main__":
    main()
