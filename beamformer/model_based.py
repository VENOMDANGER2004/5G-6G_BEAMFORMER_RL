"""Belief planner: a model-based RL agent for the beamformer tasks.

Three parts:

* **Learn the world** (training). `learn_world_model` starts from vague guesses about the user's
  speed, the transmit powers and the report noise, plays training episodes, and refines the guesses
  from what each episode's SINR reports reveal. It never reads an angle or a task setting.
* **Infer the scene** (every step). `SceneBelief` turns the reports of the current episode into a
  cloud of hypotheses about where the user and the interferers are.
* **Plan the beam** (every step). `plan` picks the eight phases with the highest expected reward
  over that cloud. Beams that suit many hypotheses are chosen while the scene is unclear; nulls on
  the interferers appear by themselves once their angles are known well enough to be worth it.
"""

from __future__ import annotations

from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple

import numpy as np

from .agents import Agent, run_episode
from .belief import FilterConfig, SceneBelief, WorldModel
from .env import BeamformerEnv
from .physics import weights
from .planner import plan

MODELS = Path(__file__).resolve().parent.parent / "models"


class BeliefPlanner(Agent):
    """Uses only what the environment reports: the beam sent, the reported SINR and the number of
    interferers. The reward is ignored, because it is computed from the true, noise-free SINR."""

    name = "Belief planner (model-based RL)"

    def __init__(self, model: Optional[WorldModel] = None, config: FilterConfig = FilterConfig(),
                 hypotheses: int = 128, beta: float = 0.05, phase_bits: int = 0, seed: int = 0):
        self.model, self.config = model or WorldModel(), config
        self.hypotheses, self.beta, self.phase_bits, self.seed = hypotheses, beta, phase_bits, seed

    @classmethod
    def for_task(cls, task_name: str, **kwargs) -> "BeliefPlanner":
        """The agent with the world model that `train.py` learned for this task."""
        return cls(WorldModel.load(MODELS / f"world_model_{task_name}.json"), **kwargs)

    def begin(self, obs, env=None):
        self.belief = SceneBelief(self.model, obs.num_interferers, self.config, self.seed)
        self.moves = 0
        self.belief.update(weights(obs.phases), 0, obs.sinr_db)

    def act(self, obs) -> List[int]:
        response, power = self.belief.sample(self.hypotheses, self.moves)
        phases = plan(response, power, self.belief.sigma, self.beta, np.asarray(obs.phases), self.belief.rng,
                      self.phase_bits)
        return [int(p) for p in phases]

    def observe(self, obs, reward):
        self.belief.update(weights(obs.phases), self.moves, obs.sinr_db)
        self.moves += 1


def _episode_summary(args) -> Dict[str, object]:
    """Play one training episode and report what the final belief says about the world."""
    task, seed, model, config = args
    agent = BeliefPlanner(model, config, seed=seed)
    result = run_episode(BeamformerEnv(task), agent, seed)
    belief = agent.belief
    speed, power = belief.x.speed, belief.x.power
    out = {"score": result.score, "noise": belief.residual_db() ** 2,
           "speed": (speed.mean(), speed.var()), "user_power": (power[:, 0].mean(), power[:, 0].var())}
    if belief.n_int:
        out["interferer_power"] = (power[:, 1:].mean(), power[:, 1:].var())
    return out


def _pool_moments(pairs) -> Tuple[float, float]:
    """Mean and spread over episodes; episodes whose belief went astray are left out."""
    mean, var = np.array(pairs).T
    mid = np.median(mean)
    keep = np.abs(mean - mid) <= 4.5 * np.median(np.abs(mean - mid)) + 1e-9
    return float(mean[keep].mean()), float(np.sqrt(var[keep].mean() + mean[keep].var()))


def learn_world_model(task: str, rounds: int = 6, episodes: int = 60, seed: int = 0,
                      config: FilterConfig = FilterConfig(), run_map: Callable = map,
                      ) -> Tuple[WorldModel, List[Dict[str, float]]]:
    """Empirical-Bayes training: play, infer, refit the prior, repeat.

    Returns the learned model and one record per round (mean score with the model used in that
    round, and the refitted values). The spreads keep a floor so that the agent never becomes
    certain of its own model; the 15 % on the speed is what lets it follow users who move faster
    or slower than in training (see `stress_test.py`).
    """
    model, history = WorldModel(), []
    for k in range(rounds):
        jobs = [(task, seed + k * episodes + e, model, config) for e in range(episodes)]
        out = list(run_map(_episode_summary, jobs))
        new = WorldModel()
        new.speed, spread = _pool_moments([o["speed"] for o in out])
        new.speed_std = max(spread, 0.05, 0.15 * new.speed)
        new.user_power_db, spread = _pool_moments([o["user_power"] for o in out])
        new.user_power_std = max(spread, 0.3)
        if "interferer_power" in out[0]:
            new.interferer_power_db, spread = _pool_moments([o["interferer_power"] for o in out])
            new.interferer_power_std = max(spread, 0.3)
        new.noise_db = float(np.sqrt(np.median([o["noise"] for o in out])))
        history.append({"round": k + 1, "score": float(np.mean([o["score"] for o in out])),
                        "speed": new.speed, "user_power_db": new.user_power_db,
                        "interferer_power_db": new.interferer_power_db if "interferer_power" in out[0] else float("nan"),
                        "noise_db": new.noise_db})
        model = new
    return model, history
