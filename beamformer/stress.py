"""The same tasks in worlds that break the agents' assumptions.

The belief planner reasons with a clean model: line of sight, perfect phase shifters, steady motion.
Real links are not clean, so every agent is also tested, without retraining, in these variants.
The grade is unchanged: it always uses the true SINR of the altered world.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Dict

import numpy as np

from .env import MAX_STEPS, SECTOR_DEG, USER_POWER_DB, BeamformerEnv
from .physics import N_ELEMENTS, db, steering_matrix, undb, weights


@dataclass(frozen=True)
class Stress:
    description: str
    speed_range: float = 0.0  # user speed drawn within +/- this fraction of the task's speed
    wander_deg: float = 0.0  # std of random extra motion per step
    noise_factor: float = 1.0  # multiplies the report noise
    power_range_db: float = 0.0  # each interferer's power drawn within +/- this range
    phase_error_deg: float = 0.0  # std of a fixed, unknown phase error per element
    multipath_db: float = -np.inf  # power of two reflected user paths relative to the direct path
    phase_bits: int = 0  # resolution of the phase shifters; 0 means whole degrees


STRESS: Dict[str, Stress] = {
    "nominal": Stress("The task as defined"),
    "speed": Stress("User speed off by up to 30 %", speed_range=0.3),
    "wander": Stress("User also wanders by 0.5 deg rms per step", wander_deg=0.5),
    "noise": Stress("SINR reports twice as noisy", noise_factor=2.0),
    "power": Stress("Interferer powers off by up to 3 dB", power_range_db=3.0),
    "phase_error": Stress("Uncalibrated array, 10 deg rms per element", phase_error_deg=10.0),
    "phase_bits": Stress("4-bit phase shifters (22.5 deg steps)", phase_bits=4),
    "multipath": Stress("Two reflections of the user, 10 dB below the direct path in total", multipath_db=-10.0),
}


class StressEnv(BeamformerEnv):
    """BeamformerEnv with one `Stress` applied. Hidden values are drawn from the episode seed."""

    def __init__(self, task_name: str, stress: str = "nominal", max_steps: int = MAX_STEPS):
        super().__init__(task_name, max_steps)
        self.stress = STRESS[stress]
        self._set_hidden(np.random.default_rng(0))

    def reset(self, seed=None):
        # A separate generator keeps the scene identical to the nominal episode with this seed.
        self._set_hidden(np.random.default_rng(None if seed is None else [seed, 1]))
        return super().reset(seed)

    def _set_hidden(self, rng: np.random.Generator) -> None:
        s = self.stress
        self._hidden = rng
        self._speed = self.task.speed_deg_per_step * (1.0 + s.speed_range * rng.uniform(-1, 1))
        self._element_error = np.exp(1j * np.radians(s.phase_error_deg * rng.standard_normal(N_ELEMENTS)))
        self._power_shift = s.power_range_db * rng.uniform(-1, 1, self.task.num_interferers)
        self._echo_deg = rng.uniform(-SECTOR_DEG, SECTOR_DEG, 2)
        self._echo_amp = np.sqrt(10 ** (s.multipath_db / 10) / 2) * np.exp(2j * np.pi * rng.random(2))

    def _measure(self) -> None:
        s = self.stress
        phases = np.asarray(self.phases, dtype=float)
        if s.phase_bits:
            step = 360.0 / 2 ** s.phase_bits
            phases = np.mod(np.rint(phases / step) * step, 360.0)
            self.phases = [int(round(p)) for p in phases]  # the observation reports what was applied
        w = weights(phases) * self._element_error
        channel = steering_matrix(np.array(self.user_deg)) + self._echo_amp @ steering_matrix(self._echo_deg)
        signal = undb(USER_POWER_DB) * np.abs(channel @ w) ** 2
        interference = sum(undb(p + d) * np.abs(steering_matrix(np.array(a)) @ w) ** 2
                           for (a, p), d in zip(self.interferers, self._power_shift))
        self.true_sinr_db = float(db(signal / (interference + 1.0)))
        sigma = self.task.feedback_noise_db * s.noise_factor
        self.measured_sinr_db = self.true_sinr_db + (self._rng.normal(0.0, sigma) if sigma else 0.0)

    def _move_user(self) -> None:
        if not self._speed:
            return
        step = self._direction * self._speed + self.stress.wander_deg * self._hidden.standard_normal()
        if abs(self.user_deg + step) > SECTOR_DEG:
            self._direction, step = -self._direction, -step
        self.user_deg += step
