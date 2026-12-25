"""Bayesian belief over the hidden scene, inferred from scalar SINR reports only.

The agent never sees an angle. After every beam it gets one number, the reported SINR, and that
number depends on where the user is *and* on where every interferer is. `SceneBelief` keeps a
cloud of hypotheses ("particles") about the whole scene

    user start angle, travel direction, speed, interferer angles, transmit powers

and re-weights it with the array physics after each report. A scene is described by start values
plus a motion rule, so one hypothesis explains *all* past reports at once. After each report the
cloud is refreshed in three steps (resample-move sequential Monte Carlo):

1. resample in proportion to how well each hypothesis explains the new report;
2. re-scan: for a few particles, one angle at a time is tried at every position in the sector and
   redrawn in proportion to its fit. This is what gets the cloud out of a wrong explanation;
3. local Metropolis-Hastings moves that follow the shape of the cloud.

Old reports are slowly forgotten, so the belief stays usable when the real motion does not follow
the rule exactly. `WorldModel` holds the prior (typical speed, powers, report noise). It is learned
from training episodes, see `beamformer.model_based`.
"""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Tuple

import numpy as np

from .env import SECTOR_DEG
from .physics import N_ELEMENTS, steering_matrix

_GRID = 4096  # table resolution over u = sin(angle) in [-1, 1]
_GRID_STEER = np.exp(1j * np.pi * np.outer(np.linspace(-1, 1, _GRID + 1), np.arange(N_ELEMENTS)))
_NU = 8.0  # Student-t degrees of freedom: near Gaussian, but one odd report cannot rule out the truth
_JUMP_PENALTY = 3.0  # nats a re-scanned hypothesis must win by before the whole cloud moves to it


@dataclass
class WorldModel:
    """What the agent believes about a task before an episode starts (means and spreads)."""

    speed: float = 1.0  # deg per step
    speed_std: float = 1.0
    user_power_db: float = 10.0
    user_power_std: float = 3.0
    interferer_power_db: float = 5.0
    interferer_power_std: float = 5.0
    noise_db: float = 1.0  # standard deviation of the SINR reports

    def save(self, path: Path) -> None:
        Path(path).write_text(json.dumps({k: round(v, 4) for k, v in asdict(self).items()}, indent=2) + "\n")

    @classmethod
    def load(cls, path: Path) -> "WorldModel":
        return cls(**json.loads(Path(path).read_text()))


@dataclass(frozen=True)
class FilterConfig:
    particles: int = 3000
    moves: int = 3  # Metropolis-Hastings passes per report
    rescan: int = 200  # particles whose angles are re-scanned over the whole sector per report
    forgetting: float = 0.98  # weight of a report that is one step older


Scene = Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]


class SceneBelief:
    """Particle approximation of p(scene | beams sent, SINR reported)."""

    def __init__(self, model: WorldModel, n_interferers: int, config: FilterConfig = FilterConfig(), seed: int = 0):
        self.model, self.cfg, self.n_int = model, config, n_interferers
        self.rng = rng = np.random.default_rng(seed)
        self.sigma = max(model.noise_db, 0.2)
        n = config.particles
        self.power_mean = np.array([model.user_power_db] + [model.interferer_power_db] * n_interferers)
        self.power_std = np.array([model.user_power_std] + [model.interferer_power_std] * n_interferers)
        self.x: Scene = (
            rng.uniform(-SECTOR_DEG, SECTOR_DEG, n),  # user angle at the start
            rng.choice([-1.0, 1.0], n),  # direction of travel
            np.abs(model.speed + model.speed_std * rng.standard_normal(n)),
            np.sort(rng.uniform(-SECTOR_DEG, SECTOR_DEG, (n, n_interferers)), axis=1),
            self.power_mean + self.power_std * rng.standard_normal((n, 1 + n_interferers)),  # dB
        )
        self.tables = np.zeros((0, _GRID + 1))  # gain of every past beam over the angle grid
        self.times = np.zeros(0)  # how many times the user had moved at each report
        self.reports = np.zeros(0)
        self.loglik = np.zeros(n)

    # ----- posterior density -----
    def _loglik(self, sinr: np.ndarray) -> np.ndarray:
        """Log-likelihood of the reports given predicted SINR (..., reports)."""
        age = len(self.reports) - 1 - np.arange(len(self.reports))
        err = (sinr - self.reports) / self.sigma
        return -0.5 * (_NU + 1) * (np.log1p(err ** 2 / _NU) @ self.cfg.forgetting ** age)

    def _signal(self, start, direction, speed, power) -> np.ndarray:
        user = user_path(start[:, None], direction[:, None], speed[:, None], self.times)
        return undb10(power[:, :1]) * self._gain(user)

    def _interference(self, inter, power) -> np.ndarray:
        """Received power of each interferer for every past beam: (particles, interferers, reports)."""
        ang = np.broadcast_to(inter[:, :, None], inter.shape + (len(self.times),))
        return undb10(power[:, 1:, None]) * self._gain(ang)

    def _gain(self, angle_deg: np.ndarray) -> np.ndarray:
        """Gain of past beam t toward angle_deg[..., t], linearly interpolated from the tables."""
        pos = (np.sin(np.radians(angle_deg)) + 1.0) * (_GRID / 2)
        i = np.clip(pos.astype(np.int64), 0, _GRID - 1)
        f = pos - i
        flat, i = self.tables.ravel(), i + np.arange(len(self.times)) * (_GRID + 1)
        return flat[i] * (1 - f) + flat[i + 1] * f

    def _log_posterior(self, x: Scene) -> Tuple[np.ndarray, np.ndarray]:
        start, direction, speed, inter, power = x
        s = self._signal(start, direction, speed, power)
        ll = self._loglik(_db(s / (1.0 + self._interference(inter, power).sum(1))))
        m = self.model
        lp = -0.5 * (((power - self.power_mean) / self.power_std) ** 2).sum(1)
        lp -= 0.5 * ((speed - m.speed) / m.speed_std) ** 2
        bad = (np.abs(start) > SECTOR_DEG) | (np.abs(inter) > SECTOR_DEG).any(1) | (speed < 0)
        return ll, np.where(bad, -np.inf, lp)

    # ----- filtering -----
    def update(self, weights: np.ndarray, moves_done: int, report_db: float) -> None:
        """Condition on one report: the beam `weights` gave `report_db` after `moves_done` moves."""
        self.tables = np.vstack([self.tables, np.abs(_GRID_STEER @ weights) ** 2])
        self.times = np.append(self.times, float(moves_done))
        self.reports = np.append(self.reports, report_db)
        ll, lp = self._log_posterior(self.x)
        w = np.exp((ll - self.loglik) - (ll - self.loglik).max())
        idx = _systematic(w / w.sum(), self.rng)
        x, ll, lp = tuple(a[idx] for a in self.x), ll[idx], lp[idx]
        if self.cfg.rescan:
            x, ll, lp = self._rescan(x, ll, lp)
        for _ in range(self.cfg.moves):
            x, ll, lp = self._accept(x, ll, lp, self._propose(x))
        self.x, self.loglik = x, ll

    def _rescan(self, x: Scene, ll: np.ndarray, lp: np.ndarray):
        """Redraw each angle of a few particles from a scan of the whole sector, then let the rest
        of the cloud jump to those particles if they explain the reports clearly better."""
        rng, g = self.rng, min(self.cfg.rescan, len(ll))
        pick = rng.choice(len(ll), g, replace=False)
        start, direction, speed, inter, power = (a[pick].copy() for a in x)
        grid = np.clip(np.arange(-SECTOR_DEG, SECTOR_DEG + 1) + rng.uniform(-0.5, 0.5), -SECTOR_DEG, SECTOR_DEG)
        rows, nt = np.arange(g), len(self.times)

        each = self._interference(inter, power)
        for j in range(self.n_int):
            gains = self._gain(np.broadcast_to(grid[:, None], (len(grid), nt)))  # (grid, reports)
            cand = undb10(power[:, 1 + j])[:, None, None] * gains[None]
            cand = np.concatenate([each[:, j:j + 1], cand], axis=1)  # entry 0 keeps the old angle
            rest = 1.0 + each.sum(1) - each[:, j]
            s = self._signal(start, direction, speed, power)
            pickj = _draw(self._loglik(_db(s[:, None] / (rest[:, None] + cand))), rng)
            inter[:, j] = np.where(pickj > 0, grid[np.maximum(pickj - 1, 0)], inter[:, j])
            each[:, j] = cand[rows, pickj]

        both = np.concatenate([grid, grid])
        dirs = np.repeat([1.0, -1.0], len(grid))
        starts = np.concatenate([start[:, None], np.broadcast_to(both, (g, len(both)))], axis=1)
        dirs = np.concatenate([direction[:, None], np.broadcast_to(dirs, (g, len(dirs)))], axis=1)
        user = user_path(starts[..., None], dirs[..., None], speed[:, None, None], self.times)
        s = undb10(power[:, 0])[:, None, None] * self._gain(user)
        pickj = _draw(self._loglik(_db(s / (1.0 + each.sum(1))[:, None])), rng)
        start, direction = starts[rows, pickj], dirs[rows, pickj]

        new = _sorted((start, direction, speed, inter, power))
        ll_new, lp_new = self._log_posterior(new)
        x = tuple(a.copy() for a in x)
        ll, lp = ll.copy(), lp.copy()
        for a, b in zip(x, new):
            a[pick] = b
        ll[pick], lp[pick] = ll_new, lp_new

        src = pick[rng.integers(g, size=len(ll))]
        jump = np.log(rng.random(len(ll))) < (ll + lp)[src] - (ll + lp) - _JUMP_PENALTY
        return tuple(np.where(jump.reshape((-1,) + (1,) * (a.ndim - 1)), a[src], a) for a in x), \
            np.where(jump, ll[src], ll), np.where(jump, lp[src], lp)

    def _propose(self, x: Scene) -> Scene:
        """Differential-evolution steps: move along the difference of two other particles."""
        rng, n = self.rng, len(x[0])
        a, b = rng.integers(n, size=(2, n))
        gamma = np.where(rng.random(n) < 0.1, 1.0, rng.uniform(0.1, 0.7, n))
        start, direction, speed, inter, power = x
        g2 = gamma[:, None]
        same = direction[a] == direction[b]  # start angles are only comparable within a direction
        start = start + gamma * np.where(same, start[a] - start[b], 0.0) + 0.1 * rng.standard_normal(n)
        speed = speed + gamma * (speed[a] - speed[b]) + 0.01 * self.model.speed_std * rng.standard_normal(n)
        inter = inter + g2 * (inter[a] - inter[b]) + 0.2 * rng.standard_normal(inter.shape)
        power = power + g2 * (power[a] - power[b]) + 0.05 * self.power_std * rng.standard_normal(power.shape)
        # Now and then: reverse the direction of travel about the user's current position.
        flip = rng.random(n) < 0.05
        k = self.times[-1]
        now = user_path(x[0], direction, x[2], k)
        start = np.where(flip, now + direction * x[2] * k, start)
        direction = np.where(flip, -direction, direction)
        return _sorted((start, direction, speed, inter, power))

    def _accept(self, x: Scene, ll, lp, new: Scene):
        ll2, lp2 = self._log_posterior(new)
        ok = np.log(self.rng.random(len(ll))) < (ll2 + lp2) - (ll + lp)
        x = tuple(np.where(ok.reshape((-1,) + (1,) * (a.ndim - 1)), b, a) for a, b in zip(x, new))
        return x, np.where(ok, ll2, ll), np.where(ok, lp2, lp)

    # ----- reading the belief -----
    def user_now(self, moves_done: int) -> np.ndarray:
        """User angle of every hypothesis after `moves_done` moves."""
        return user_path(self.x[0], self.x[1], self.x[2], float(moves_done))

    def sample(self, m: int, moves_done: int) -> Tuple[np.ndarray, np.ndarray]:
        """m hypotheses: angles (m, 1 + interferers) with the user first, and linear powers."""
        idx = self.rng.choice(len(self.x[0]), min(m, len(self.x[0])), replace=False)
        angles = np.column_stack([self.user_now(moves_done)[idx], self.x[3][idx]])
        return angles, undb10(self.x[4][idx])

    def residual_db(self) -> float:
        """RMS gap between the reports and what the hypotheses predict."""
        start, direction, speed, inter, power = self.x
        s = _db(self._signal(start, direction, speed, power) / (1.0 + self._interference(inter, power).sum(1)))
        return float(np.sqrt(np.mean((s - self.reports) ** 2)))


def user_path(start, direction, speed, k) -> np.ndarray:
    """User angle after k moves: straight travel that turns around at the edge of the sector."""
    speed = np.maximum(speed, 1e-6)
    until_edge = np.floor((SECTOR_DEG - direction * start) / speed)
    return start + direction * speed * np.where(k <= until_edge, k, 2 * until_edge - k)


def undb10(x_db: np.ndarray) -> np.ndarray:
    return 10.0 ** (x_db / 10.0)


def _db(x: np.ndarray) -> np.ndarray:
    return 10.0 * np.log10(np.maximum(x, 1e-9))


def _sorted(x: Scene) -> Scene:
    """Interferers are interchangeable; keep them ordered by angle."""
    start, direction, speed, inter, power = x
    order = np.argsort(inter, axis=1)
    power = np.concatenate([power[:, :1], np.take_along_axis(power[:, 1:], order, axis=1)], axis=1)
    return start, direction, speed, np.take_along_axis(inter, order, axis=1), power


def _systematic(w: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    n = len(w)
    return np.minimum(np.searchsorted(np.cumsum(w), (rng.random() + np.arange(n)) / n), n - 1)


def _draw(logp: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """One index per row, drawn in proportion to exp(logp) (Gumbel trick)."""
    return np.argmax(logp + rng.gumbel(size=logp.shape), axis=1)


__all__ = ["FilterConfig", "SceneBelief", "WorldModel", "steering_matrix", "undb10", "user_path"]
