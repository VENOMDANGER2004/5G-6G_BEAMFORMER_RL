"""Agents for BeamformerEnv: simple baselines, a classical tracker, a Q-learning agent and an oracle.
The model-based agent is in `beamformer.model_based`.

Every agent works only from what the environment reports (the measured SINR after each beam),
except `OracleAgent`, which reads the hidden user and interferer angles to give an upper bound.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Dict, List, Optional, Sequence

import numpy as np

from .env import TASKS, BeamformerEnv, BeamformerObservation
from .physics import N_ELEMENTS, steering_phases

ANGLE_LIMIT = 60.0


class Agent:
    """Interface: `begin` at reset, `act` before each step, `observe` after it."""

    name = "agent"

    def begin(self, obs: BeamformerObservation, env: Optional[BeamformerEnv] = None) -> None:
        pass

    def act(self, obs: BeamformerObservation) -> List[int]:
        raise NotImplementedError

    def observe(self, obs: BeamformerObservation, reward: float) -> None:
        pass


class RandomPhases(Agent):
    name = "Random phases"

    def __init__(self, seed: int = 0):
        self.rng = np.random.default_rng(seed)

    def act(self, obs):
        return [int(p) for p in self.rng.integers(0, 360, N_ELEMENTS)]


class Broadside(Agent):
    name = "Fixed broadside beam"

    def act(self, obs):
        return [0] * N_ELEMENTS


class BeamSweep(Agent):
    """Tries 13 beams from -60 to +60 deg once, then keeps the best one. No tracking."""

    name = "Beam sweep, then hold"

    def __init__(self, angles: Sequence[float] = tuple(range(-60, 61, 10))):
        self.angles = list(angles)

    def begin(self, obs, env=None):
        self.i = 0
        self.best_angle, self.best_sinr = 0.0, -np.inf
        self.pending: Optional[float] = None

    def act(self, obs):
        if self.i < len(self.angles):
            self.pending = self.angles[self.i]
            self.i += 1
        else:
            self.pending = None
        return steering_phases(self.pending if self.pending is not None else self.best_angle)

    def observe(self, obs, reward):
        if self.pending is not None and obs.sinr_db > self.best_sinr:
            self.best_angle, self.best_sinr = self.pending, obs.sinr_db


class SweepAndTrack(BeamSweep):
    """Classical beam tracking: coarse sweep, then dither the beam +/- delta around the estimate,
    move toward the stronger side, and carry a velocity estimate so a moving user is followed."""

    name = "Sweep + dither tracking"

    def __init__(self, delta: float = 3.0, gain: float = 0.6, momentum: float = 0.6):
        super().__init__()
        self.delta, self.gain, self.momentum = delta, gain, momentum

    def begin(self, obs, env=None):
        super().begin(obs, env)
        self.center: Optional[float] = None
        self.velocity = 0.0
        self.side = 1.0
        self.last: Dict[float, float] = {}

    def act(self, obs):
        if self.i < len(self.angles):
            return super().act(obs)
        if self.center is None:
            self.center = self.best_angle
        self.center = float(np.clip(self.center + self.velocity, -ANGLE_LIMIT, ANGLE_LIMIT))
        self.pending = self.center + self.side * self.delta
        return steering_phases(self.pending)

    def observe(self, obs, reward):
        if self.center is None or self.pending is None:
            super().observe(obs, reward)
            return
        self.last[self.side] = obs.sinr_db
        if self.side < 0 and 1.0 in self.last:  # both sides measured: correct the estimate
            diff = self.last[1.0] - self.last[-1.0]
            correction = float(np.clip(self.gain * diff, -self.delta, self.delta))
            self.center += correction
            self.velocity = self.momentum * self.velocity + (1 - self.momentum) * correction / 2.0
        self.side *= -1.0


# ----------------------------------------------------------------------------------------------
# Q-learning beam tracker (tabular reinforcement learning)
# ----------------------------------------------------------------------------------------------
MOVES = (-16.0, -6.0, -2.0, 0.0, 2.0, 6.0, 16.0)  # actions: shift the beam by this many degrees
SINR_EDGES = (0.0, 6.0, 10.0, 13.0, 15.0, 17.0)  # SINR buckets in dB: 7 bands, finer near the target
TREND_EDGES = (-1.0, 1.0)  # change since the last report: down, flat, up
ANGLE_EDGES = (-40.0, -20.0, 0.0, 20.0, 40.0)  # where the agent is pointing: 6 zones


@dataclass
class QTable:
    q: np.ndarray = field(
        default_factory=lambda: np.zeros((len(SINR_EDGES) + 1, len(TREND_EDGES) + 1, len(MOVES),
                                          len(ANGLE_EDGES) + 1, len(MOVES)))
    )

    def save(self, path: Path) -> None:
        path.write_text(json.dumps({"moves": MOVES, "sinr_edges": SINR_EDGES, "trend_edges": TREND_EDGES,
                                    "angle_edges": ANGLE_EDGES, "q": self.q.round(4).tolist()}))

    @classmethod
    def load(cls, path: Path) -> "QTable":
        return cls(np.asarray(json.loads(Path(path).read_text())["q"]))


class QLearningTracker(Agent):
    """Learns, from reward alone, how to move the beam given the last SINR report, whether it rose
    or fell, the last move and the current pointing zone. Trained with epsilon-greedy Q-learning."""

    name = "Q-learning tracker (RL)"

    def __init__(self, table: Optional[QTable] = None, epsilon: float = 0.0, alpha: float = 0.15,
                 gamma: float = 0.85, seed: int = 0):
        self.table = table or QTable()
        self.epsilon, self.alpha, self.gamma = epsilon, alpha, gamma
        self.rng = np.random.default_rng(seed)
        self.learning = False

    def _state(self, sinr: float, prev: float, move_idx: int, angle: float):
        return (
            int(np.digitize(sinr, SINR_EDGES)),
            int(np.digitize(sinr - prev, TREND_EDGES)),
            move_idx,
            int(np.digitize(angle, ANGLE_EDGES)),
        )

    def begin(self, obs, env=None):
        self.angle = 0.0
        self.prev = obs.sinr_db
        self.s = self._state(obs.sinr_db, obs.sinr_db, MOVES.index(0.0), self.angle)
        self.a = MOVES.index(0.0)

    def act(self, obs):
        qs = self.table.q[self.s]
        if self.learning and self.rng.random() < self.epsilon:
            self.a = int(self.rng.integers(len(MOVES)))
        else:
            best = np.flatnonzero(qs == qs.max())
            self.a = int(self.rng.choice(best))
        self.angle = float(np.clip(self.angle + MOVES[self.a], -ANGLE_LIMIT, ANGLE_LIMIT))
        return steering_phases(self.angle)

    def observe(self, obs, reward):
        s2 = self._state(obs.sinr_db, self.prev, self.a, self.angle)
        if self.learning:
            target = reward + self.gamma * self.table.q[s2].max()
            idx = self.s + (self.a,)
            self.table.q[idx] += self.alpha * (target - self.table.q[idx])
        self.prev = obs.sinr_db
        self.s = s2


def train_q_learning(task_name: str, episodes: int = 20000, seed: int = 0,
                     eps_start: float = 0.5, eps_end: float = 0.02) -> tuple[QLearningTracker, List[float]]:
    """Train a QLearningTracker on one task. Returns the agent and the score of every episode."""
    agent = QLearningTracker(seed=seed)
    agent.learning = True
    env = BeamformerEnv(task_name)
    scores = []
    for ep in range(episodes):
        agent.epsilon = eps_end + (eps_start - eps_end) * max(0.0, 1 - ep / (0.8 * episodes))
        result = run_episode(env, agent, seed=seed * 1_000_000 + ep)
        scores.append(result.score)
    agent.learning = False
    agent.epsilon = 0.0
    return agent, scores


class OracleAgent(Agent):
    """Upper bound: reads the hidden geometry and applies the best phase-only beam each step."""

    name = "Oracle (knows the true angles)"

    def begin(self, obs, env=None):
        self.env = env

    def act(self, obs):
        return self.env.oracle_phases()


# ----------------------------------------------------------------------------------------------
# Running and evaluating
# ----------------------------------------------------------------------------------------------
@dataclass
class EpisodeResult:
    score: float
    success: bool
    rewards: List[float]
    sinr_db: List[float]
    user_deg: List[float]
    phases: List[List[int]]
    interferers: List[tuple]


def run_episode(env: BeamformerEnv, agent: Agent, seed: int) -> EpisodeResult:
    obs = env.reset(seed=seed)
    agent.begin(obs, env)
    users, phases = [], []
    interferers = list(env.interferers)
    done = False
    while not done:
        users.append(env.user_deg)
        action = agent.act(obs)
        obs, reward, done, _ = env.step(action)
        phases.append(list(env.phases))
        agent.observe(obs, reward)
    return EpisodeResult(env.score(), env.success(), list(env.rewards), list(env.sinr_history),
                         users, phases, interferers)


def _evaluate_chunk(args) -> List[EpisodeResult]:
    agent, env, seeds = args
    return [run_episode(env, agent, s) for s in seeds]


def evaluate(agent: Agent, task_name: str, seeds: Sequence[int], env: Optional[BeamformerEnv] = None,
             run_map: Callable = map) -> Dict[str, float]:
    """Mean score over the episodes `seeds`. Pass a multiprocessing pool's `map` as `run_map` to
    spread the episodes over processes, and `env` to test in an altered world."""
    env, seeds = env or BeamformerEnv(task_name), list(seeds)
    chunks = [(agent, env, seeds[i:i + 5]) for i in range(0, len(seeds), 5)]
    results = [r for part in run_map(_evaluate_chunk, chunks) for r in part]
    scores = np.array([r.score for r in results])
    return {
        "score_mean": float(scores.mean()),
        "score_std": float(scores.std()),
        "score_ci95": float(1.96 * scores.std(ddof=1) / np.sqrt(len(scores))) if len(scores) > 1 else 0.0,
        "success_rate": float(np.mean([r.success for r in results])),
        "mean_sinr_db": float(np.mean([np.mean(r.sinr_db) for r in results])),
    }


ALL_TASKS = list(TASKS)
