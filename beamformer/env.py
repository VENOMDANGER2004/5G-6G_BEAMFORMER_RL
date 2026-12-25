"""BeamformerEnv: steer an 8-element antenna array toward a mobile user.

Every step the agent sets eight phase shifts. The SINR the user gets is computed from those
phases with the array physics in `beamformer.physics`, so a beam pointed at the user scores
high, a beam pointed elsewhere scores low, and interferers in a sidelobe pull the SINR down.

Episode flow
------------
reset(seed)  -> user at a random angle, interferers placed at least 15 deg from the
                user's path, beam at broadside
step(action) -> phases applied, SINR measured at the user's current angle, reward given,
                then the user moves for the next step (by 0, 0.8 or 1.5 deg depending on the task)
The episode always lasts `max_steps`, so holding the beam on a moving user matters, not only
finding it once.

Reward and grade
----------------
reward per step = clip((true SINR - 10 dB) / (15 dB - 10 dB), 0, 1)
                  0 at 10 dB, what a single antenna already gets with no interference,
                  1 at the 15 dB target, which needs the beam pointed at the user
episode score   = mean of the per-step rewards (0.0 to 1.0)
success         = SINR at or above 15 dB on at least 8 of the last 10 steps
On medium and hard the agent sees a noisy SINR measurement; the grade always uses the true SINR.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Sequence, Tuple, Union

import numpy as np
from pydantic import BaseModel, Field, field_validator

from .physics import N_ELEMENTS, best_phases, sinr_db, steering_phases

TARGET_SINR_DB = 15.0
USER_POWER_DB = 10.0  # user signal per element, relative to noise; best possible SINR is about 19 dB
MAX_STEPS = 30
SECTOR_DEG = 60.0  # the user moves within -60..60 deg of broadside
MIN_SEPARATION_DEG = 15.0  # interferers stay this far from every point of the user's path
REWARD_FLOOR_DB = USER_POWER_DB  # SINR of a single antenna without interference


@dataclass(frozen=True)
class TaskConfig:
    name: str
    difficulty: str
    user_velocity: str
    speed_deg_per_step: float
    num_interferers: int
    interferer_power_db: float
    feedback_noise_db: float
    description: str


# The single source of truth for tasks: the server, openenv.yaml and the agents read this.
TASKS: Dict[str, TaskConfig] = {
    "6g_beamformer_easy": TaskConfig(
        "6g_beamformer_easy", "easy", "stationary", 0.0, 0, 0.0, 0.0,
        "Stationary user, no interference. Find the user and point the beam at it.",
    ),
    "6g_beamformer_medium": TaskConfig(
        "6g_beamformer_medium", "medium", "slow", 0.8, 1, 5.0, 0.5,
        "User moves 0.8 deg per step, one weak interferer, slightly noisy SINR reports.",
    ),
    "6g_beamformer_hard": TaskConfig(
        "6g_beamformer_hard", "hard", "fast", 1.5, 2, 10.0, 1.0,
        "User moves 1.5 deg per step, two strong interferers, noisy SINR reports. "
        "Pointing the beam at the user reaches 15 dB on fewer than half of the steps: the beam "
        "must also be shaped to put the interferers in nulls.",
    ),
}


class BeamformerAction(BaseModel):
    """Eight phase shifts in whole degrees, 0 to 359, one per antenna element."""

    phases: List[int] = Field(..., min_length=N_ELEMENTS, max_length=N_ELEMENTS)

    @field_validator("phases")
    @classmethod
    def _in_range(cls, v: List[int]) -> List[int]:
        bad = [p for p in v if not 0 <= p <= 359]
        if bad:
            raise ValueError(f"phases must be whole degrees from 0 to 359, got {bad}")
        return v


class BeamformerObservation(BaseModel):
    task_name: str
    step: int
    max_steps: int
    sinr_db: float = Field(..., description="SINR reported by the user for the last beam, in dB")
    target_sinr_db: float = TARGET_SINR_DB
    user_velocity: str = Field(..., description="stationary, slow or fast")
    num_interferers: int
    phases: List[int] = Field(..., description="Phases currently applied, in degrees")


_SET = re.compile(r"set_phases((?:_-?\d+)+)", re.IGNORECASE)
_STEER = re.compile(r"steer_(-?\d+(?:\.\d+)?)", re.IGNORECASE)


def parse_action(action: Union[str, Sequence[int], BeamformerAction]) -> BeamformerAction:
    """Turn a command into a validated action.

    Accepts a BeamformerAction, a list of 8 phases, or text containing either
    `set_phases_p1_p2_p3_p4_p5_p6_p7_p8` or `steer_<angle>` (angle in degrees, -90 to 90).
    Extra words around the command are ignored, so chatty LLM replies still work.
    """
    if isinstance(action, BeamformerAction):
        return action
    if isinstance(action, str):
        m = _SET.search(action)
        if m:
            return BeamformerAction(phases=[int(p) for p in m.group(1).strip("_").split("_")])
        m = _STEER.search(action)
        if m:
            angle = float(m.group(1))
            if not -90.0 <= angle <= 90.0:
                raise ValueError(f"steer angle must be between -90 and 90 degrees, got {angle}")
            return BeamformerAction(phases=steering_phases(angle))
        raise ValueError(
            "no command found; send set_phases_p1_p2_p3_p4_p5_p6_p7_p8 or steer_<angle>"
        )
    return BeamformerAction(phases=[int(p) for p in action])


def grade(rewards: Sequence[float]) -> float:
    """Episode score from 0.0 to 1.0: the mean per-step reward."""
    return float(np.clip(np.mean(rewards), 0.0, 1.0)) if len(rewards) else 0.0


class BeamformerEnv:
    """Phase-only beamforming toward a mobile user. Gym-style API: reset() and step()."""

    def __init__(self, task_name: str = "6g_beamformer_easy", max_steps: int = MAX_STEPS):
        if task_name not in TASKS:
            raise ValueError(f"unknown task {task_name!r}; choose one of {list(TASKS)}")
        self.task: TaskConfig = TASKS[task_name]
        self.task_name = task_name
        self.max_steps = max_steps
        self.target_sinr_db = TARGET_SINR_DB
        self._rng = np.random.default_rng()
        self.step_count = 0
        self.phases: List[int] = [0] * N_ELEMENTS
        self.user_deg = 0.0
        self._direction = 1.0
        self.interferers: List[Tuple[float, float]] = []
        self.true_sinr_db = 0.0
        self.measured_sinr_db = 0.0
        self.rewards: List[float] = []
        self.sinr_history: List[float] = []
        self.done = False

    # ----- user-facing API -----
    def reset(self, seed: Optional[int] = None) -> BeamformerObservation:
        if seed is not None:
            self._rng = np.random.default_rng(seed)
        rng = self._rng
        self.step_count = 0
        self.done = False
        self.rewards, self.sinr_history = [], []
        # Draw the user's path first, then put interferers well away from all of it, so the
        # target stays reachable for the whole episode.
        for _ in range(1000):
            self.user_deg = float(rng.uniform(-50.0, 50.0))
            self._direction = float(rng.choice([-1.0, 1.0]))
            path = self._path()
            self.interferers = []
            for _ in range(200):
                if len(self.interferers) == self.task.num_interferers:
                    break
                a = float(rng.uniform(-SECTOR_DEG, SECTOR_DEG))
                taken = path + [i[0] for i in self.interferers]
                if min(abs(a - b) for b in taken) >= MIN_SEPARATION_DEG:
                    self.interferers.append((a, self.task.interferer_power_db))
            if len(self.interferers) == self.task.num_interferers:
                break
        self.phases = [0] * N_ELEMENTS  # start at broadside
        self._measure()
        return self.state()

    def state(self) -> BeamformerObservation:
        return BeamformerObservation(
            task_name=self.task_name,
            step=self.step_count,
            max_steps=self.max_steps,
            sinr_db=round(self.measured_sinr_db, 2),
            user_velocity=self.task.user_velocity,
            num_interferers=self.task.num_interferers,
            phases=list(self.phases),
        )

    def step(
        self, action: Union[str, Sequence[int], BeamformerAction]
    ) -> Tuple[BeamformerObservation, float, bool, Dict[str, Any]]:
        if self.done:
            raise RuntimeError("episode has finished; call reset()")
        self.step_count += 1
        error: Optional[str] = None
        try:
            self.phases = list(parse_action(action).phases)
        except Exception as exc:  # invalid command: the previous beam stays in place
            error = _short_error(exc)

        self._measure()
        reward = float(np.clip((self.true_sinr_db - REWARD_FLOOR_DB) / (self.target_sinr_db - REWARD_FLOOR_DB), 0.0, 1.0))
        self.rewards.append(reward)
        self.sinr_history.append(self.true_sinr_db)
        self._move_user()

        self.done = self.step_count >= self.max_steps
        info: Dict[str, Any] = {"last_action_error": error}
        if self.done:
            info.update(score=self.score(), success=self.success())
        return self.state(), reward, self.done, info

    def score(self) -> float:
        return grade(self.rewards)

    def success(self) -> bool:
        last = self.sinr_history[-10:]
        return len(last) == 10 and sum(s >= self.target_sinr_db for s in last) >= 8

    # ----- hidden state, used by the oracle baseline and tests -----
    def oracle_phases(self) -> List[int]:
        """Best phase-only beam for the user's current position (needs the hidden geometry)."""
        return best_phases(self.user_deg, USER_POWER_DB, self.interferers)

    # ----- internals -----
    def _measure(self) -> None:
        self.true_sinr_db = sinr_db(self.phases, self.user_deg, USER_POWER_DB, self.interferers)
        noise = self._rng.normal(0.0, self.task.feedback_noise_db) if self.task.feedback_noise_db else 0.0
        self.measured_sinr_db = self.true_sinr_db + noise

    def _move_user(self) -> None:
        self.user_deg, self._direction = _advance(self.user_deg, self._direction, self.task.speed_deg_per_step)

    def _path(self) -> List[float]:
        pos, d, out = self.user_deg, self._direction, [self.user_deg]
        for _ in range(self.max_steps):
            pos, d = _advance(pos, d, self.task.speed_deg_per_step)
            out.append(pos)
        return out


def _advance(pos: float, direction: float, speed: float) -> Tuple[float, float]:
    """Move one step; turn around at the edge of the sector."""
    if not speed:
        return pos, direction
    nxt = pos + direction * speed
    if abs(nxt) > SECTOR_DEG:
        direction = -direction
        nxt = pos + direction * speed
    return nxt, direction


def _short_error(exc: Exception) -> str:
    msg = str(exc).splitlines()
    if hasattr(exc, "errors"):  # pydantic ValidationError: keep the human-readable part
        try:
            return "; ".join(e["msg"] for e in exc.errors())
        except Exception:
            pass
    return msg[0] if msg else exc.__class__.__name__
