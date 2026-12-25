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
from dataclasses import asdict, dataclass, fields, replace
from pathlib import Path
from typing import Tuple

import numpy as np

from .env import SECTOR_DEG
from .physics import N_ELEMENTS, steering_matrix

_SECTOR = np.arange(-SECTOR_DEG, SECTOR_DEG + 0.01, 0.25)  # angles tried by the re-scan
_ELEMENT = np.arange(N_ELEMENTS)
_SECTOR_STEER = steering_matrix(_SECTOR).T.astype(np.complex64)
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
    particles: int = 2000
    moves: int = 4  # rounds of Metropolis-Hastings moves per report (each: scene, then imperfections)
    rescan: int = 100  # particles whose angles are re-scanned over the whole sector per report
    forgetting: float = 0.98  # weight of a report that is one step older
    # How imperfect the real link may be. Each hypothesis carries its own values, so the agent works
    # out during the episode how far the clean array model can be trusted.
    array_error_deg: float = 6.0  # typical size of unknown phase errors in the array (half-normal scale)
    noise_spread: float = 0.35  # log-spread of the report noise around the learned value
    scatter_db: float = -24.0  # typical power of unmodelled reflections relative to the direct path
    scatter_spread_db: float = 8.0


@dataclass
class Scene:
    """One row per hypothesis."""

    start: np.ndarray  # user angle at the start, deg
    direction: np.ndarray  # +1 or -1
    speed: np.ndarray  # deg per step
    inter: np.ndarray  # interferer angles, deg: (n, interferers)
    power: np.ndarray  # transmit powers, dB, user first: (n, 1 + interferers)
    error: np.ndarray  # standardised phase error of every element: (n, elements)
    error_scale: np.ndarray  # multiplies `error`, in units of FilterConfig.array_error_deg
    noise: np.ndarray  # log of the noise factor, in units of FilterConfig.noise_spread
    scatter: np.ndarray  # reflected power, standardised

    def take(self, idx) -> "Scene":
        return Scene(*(getattr(self, f.name)[idx] for f in fields(self)))

    def where(self, mask: np.ndarray, other: "Scene") -> "Scene":
        """Rows of `other` where mask is true, rows of self elsewhere."""
        def pick(a, b):
            return np.where(mask.reshape((-1,) + (1,) * (a.ndim - 1)), b, a)
        return Scene(*(pick(getattr(self, f.name), getattr(other, f.name)) for f in fields(self)))


class SceneBelief:
    """Particle approximation of p(scene | beams sent, SINR reported)."""

    def __init__(self, model: WorldModel, n_interferers: int, config: FilterConfig = FilterConfig(), seed: int = 0):
        self.model, self.cfg, self.n_int = model, config, n_interferers
        self.rng = rng = np.random.default_rng(seed)
        self.sigma = max(model.noise_db, 0.2)
        n = config.particles
        self.power_mean = np.array([model.user_power_db] + [model.interferer_power_db] * n_interferers)
        self.power_std = np.array([model.user_power_std] + [model.interferer_power_std] * n_interferers)
        self.x = Scene(
            start=rng.uniform(-SECTOR_DEG, SECTOR_DEG, n),
            direction=rng.choice([-1.0, 1.0], n),
            speed=np.abs(model.speed + model.speed_std * rng.standard_normal(n)),
            inter=np.sort(rng.uniform(-SECTOR_DEG, SECTOR_DEG, (n, n_interferers)), axis=1),
            power=self.power_mean + self.power_std * rng.standard_normal((n, 1 + n_interferers)),
            error=rng.standard_normal((n, N_ELEMENTS)),
            error_scale=np.abs(rng.standard_normal(n)),
            noise=rng.standard_normal(n),
            scatter=rng.standard_normal(n),
        )
        self.beams = np.zeros((0, N_ELEMENTS), np.complex64)  # weights of every past beam
        self.times = np.zeros(0)  # how many times the user had moved at each report
        self.reports = np.zeros(0)
        self.loglik = np.zeros(n)

    # ----- physics under each hypothesis -----
    def element_response(self, x: Scene) -> np.ndarray:
        """Unknown phase error of each element as a complex factor: (n, elements)."""
        deg = self.cfg.array_error_deg * x.error_scale[:, None] * x.error
        return _phasor(np.radians(deg))

    def scatter_power(self, x: Scene) -> np.ndarray:
        return undb10(np.minimum(self.cfg.scatter_db + self.cfg.scatter_spread_db * x.scatter, -3.0))

    def _user_gain(self, x: Scene, c: np.ndarray) -> np.ndarray:
        """Gain of every past beam toward the user's position at that time: (n, reports)."""
        user = user_path(x.start[:, None], x.direction[:, None], x.speed[:, None], self.times)
        z = _phasor(np.pi * np.sin(np.radians(user)))  # phase step between neighbouring elements
        f = c[:, -1:] * self.beams[None, :, -1]
        for k in range(N_ELEMENTS - 2, -1, -1):  # Horner evaluation of the array sum
            f *= z
            f += c[:, k:k + 1] * self.beams[None, :, k]
        return f.real ** 2 + f.imag ** 2

    def _interferer_gain(self, x: Scene, c: np.ndarray) -> np.ndarray:
        """(n, interferers, reports)."""
        f = (_phasor(np.pi * np.sin(np.radians(x.inter))[..., None] * _ELEMENT) * c[:, None, :]) @ self.beams.T
        return f.real ** 2 + f.imag ** 2

    def _loglik(self, user_gain, interference, x: Scene, extra: int = 0) -> np.ndarray:
        """Log-likelihood of all reports. `user_gain` and `interference` have the reports on the
        last axis; `extra` counts candidate axes between the particles and the reports."""
        def col(v):
            return v.reshape((-1,) + (1,) * (extra + 1)).astype(np.float32)
        kappa = col(self.scatter_power(x))
        g = user_gain + kappa
        sinr = _db(col(undb10(x.power[:, 0])) * g / (1.0 + interference.astype(np.float32)))
        # Reflections disturb the reports most where the direct path is weak: 6.1 dB is the spread of
        # a level whose amplitude is perturbed by an equally strong random echo.
        var = col(self.sigma * np.exp(self.cfg.noise_spread * x.noise)) ** 2 + 6.14 ** 2 * kappa / g
        age = len(self.reports) - 1 - np.arange(len(self.reports))
        err2 = (sinr - self.reports.astype(np.float32)) ** 2
        ll = -0.5 * np.log(var) - 0.5 * (_NU + 1) * np.log1p(err2 / (_NU * var))
        return (ll @ (self.cfg.forgetting ** age).astype(np.float32)).astype(float)

    def _log_posterior(self, x: Scene) -> Tuple[np.ndarray, np.ndarray]:
        c = self.element_response(x)
        interference = (undb10(x.power[:, 1:, None]) * self._interferer_gain(x, c)).sum(1)
        ll = self._loglik(self._user_gain(x, c), interference, x)
        lp = -0.5 * (((x.power - self.power_mean) / self.power_std) ** 2).sum(1)
        lp -= 0.5 * ((x.speed - self.model.speed) / self.model.speed_std) ** 2
        lp -= 0.5 * ((x.error ** 2).sum(1) + x.error_scale ** 2 + x.noise ** 2 + x.scatter ** 2)
        bad = (np.abs(x.start) > SECTOR_DEG) | (np.abs(x.inter) > SECTOR_DEG).any(1) | (x.speed < 0)
        return ll, np.where(bad, -np.inf, lp)

    # ----- filtering -----
    def update(self, weights: np.ndarray, moves_done: int, report_db: float) -> None:
        """Condition on one report: the beam `weights` gave `report_db` after `moves_done` moves."""
        self.beams = np.vstack([self.beams, np.asarray(weights, np.complex64)])
        self.times = np.append(self.times, float(moves_done))
        self.reports = np.append(self.reports, report_db)
        ll, lp = self._log_posterior(self.x)
        w = np.exp((ll - self.loglik) - (ll - self.loglik).max())
        idx = _systematic(w / w.sum(), self.rng)
        x, ll, lp = self.x.take(idx), ll[idx], lp[idx]
        if self.cfg.rescan:
            x, ll, lp = self._rescan(x, ll, lp)
        for _ in range(self.cfg.moves):
            x, ll, lp = self._accept(x, ll, lp, self._move_scene(x))
            x, ll, lp = self._accept(x, ll, lp, self._move_imperfections(x))
        self.x, self.loglik = x, ll

    def _rescan(self, x: Scene, ll: np.ndarray, lp: np.ndarray):
        """Redraw each angle of a few particles from a scan of the whole sector, then let the rest
        of the cloud jump to those particles if they explain the reports clearly better."""
        rng, g = self.rng, min(self.cfg.rescan, len(ll))
        pick = rng.choice(len(ll), g, replace=False)
        s = x.take(pick)
        rows, nt = np.arange(g), len(self.times)
        c = self.element_response(s)
        # Gain of every past beam over a 0.25 deg grid, for every picked hypothesis.
        f = (c[:, None, :] * self.beams[None]).reshape(-1, N_ELEMENTS) @ _SECTOR_STEER
        table = (f.real ** 2 + f.imag ** 2).reshape(g, nt, -1).transpose(0, 2, 1)  # (g, grid, reports)
        user = self._user_gain(s, c)
        each = undb10(s.power[:, 1:, None]) * self._interferer_gain(s, c)
        power = undb10(s.power)

        for j in range(self.n_int):
            sub = slice(int(rng.integers(4)), None, 4)  # 1 deg steps
            cand = np.concatenate([each[:, j:j + 1], power[:, 1 + j, None, None] * table[:, sub]], axis=1)
            rest = each.sum(1) - each[:, j]  # entry 0 of `cand` keeps the old angle
            k = _draw(self._loglik(user[:, None], rest[:, None] + cand, s, extra=1), rng)
            s.inter[:, j] = np.where(k > 0, _SECTOR[sub][np.maximum(k - 1, 0)], s.inter[:, j])
            each[:, j] = cand[rows, k]

        sub = slice(int(rng.integers(4)), None, 4)
        grid = _SECTOR[sub]
        starts, dirs = np.tile(grid, 2), np.repeat([1.0, -1.0], len(grid))
        path = user_path(starts[None, :, None], dirs[None, :, None], s.speed[:, None, None], self.times)
        at = np.clip(np.rint((path + SECTOR_DEG) * 4).astype(int), 0, len(_SECTOR) - 1)
        cand = np.concatenate([user[:, None], np.take_along_axis(table, at, axis=1)], axis=1)
        k = _draw(self._loglik(cand, each.sum(1)[:, None], s, extra=1), rng)
        s.start = np.where(k > 0, starts[np.maximum(k - 1, 0)], s.start)
        s.direction = np.where(k > 0, dirs[np.maximum(k - 1, 0)], s.direction)

        s = _sorted(s)
        ll_new, lp_new = self._log_posterior(s)
        for f_ in fields(x):
            getattr(x, f_.name)[pick] = getattr(s, f_.name)
        ll[pick], lp[pick] = ll_new, lp_new
        src = pick[rng.integers(g, size=len(ll))]
        jump = np.log(rng.random(len(ll))) < (ll + lp)[src] - (ll + lp) - _JUMP_PENALTY
        return x.where(jump, x.take(src)), np.where(jump, ll[src], ll), np.where(jump, lp[src], lp)

    def _move_scene(self, x: Scene) -> Scene:
        """Differential-evolution steps: move along the difference of two other particles."""
        rng, n = self.rng, len(x.start)
        a, b = rng.integers(n, size=(2, n))
        gamma = np.where(rng.random(n) < 0.1, 1.0, rng.uniform(0.1, 0.7, n))
        g2 = gamma[:, None]
        same = x.direction[a] == x.direction[b]  # start angles are only comparable within a direction
        start = x.start + gamma * np.where(same, x.start[a] - x.start[b], 0.0) + 0.1 * rng.standard_normal(n)
        speed = x.speed + gamma * (x.speed[a] - x.speed[b]) + 0.01 * self.model.speed_std * rng.standard_normal(n)
        inter = x.inter + g2 * (x.inter[a] - x.inter[b]) + 0.2 * rng.standard_normal(x.inter.shape)
        power = x.power + g2 * (x.power[a] - x.power[b])
        power += 0.05 * self.power_std * rng.standard_normal(power.shape)
        # Now and then: reverse the direction of travel about the user's current position.
        flip = rng.random(n) < 0.05
        k = self.times[-1]
        now = user_path(x.start, x.direction, x.speed, k)
        start = np.where(flip, now + x.direction * x.speed * k, start)
        direction = np.where(flip, -x.direction, x.direction)
        return _sorted(replace(x, start=start, direction=direction, speed=speed, inter=inter, power=power))

    def _move_imperfections(self, x: Scene) -> Scene:
        """Random steps in the array errors, the noise level and the reflected power."""
        rng, n = self.rng, len(x.start)
        size = np.exp(rng.uniform(np.log(0.05), np.log(0.8), n))
        return replace(
            x,
            error=x.error + size[:, None] * rng.standard_normal(x.error.shape),
            error_scale=np.abs(x.error_scale + size * rng.standard_normal(n)),
            noise=x.noise + size * rng.standard_normal(n),
            scatter=x.scatter + size * rng.standard_normal(n),
        )

    def _accept(self, x: Scene, ll, lp, new: Scene):
        ll2, lp2 = self._log_posterior(new)
        ok = np.log(self.rng.random(len(ll))) < (ll2 + lp2) - (ll + lp)
        return x.where(ok, new), np.where(ok, ll2, ll), np.where(ok, lp2, lp)

    # ----- reading the belief -----
    def user_now(self, moves_done: int) -> np.ndarray:
        """User angle of every hypothesis after `moves_done` moves."""
        return user_path(self.x.start, self.x.direction, self.x.speed, float(moves_done))

    def sample(self, m: int, moves_done: int) -> Tuple[np.ndarray, np.ndarray]:
        """m hypotheses for the planner: the array response toward the user (first) and every
        interferer, array errors and random reflections included, and the linear powers."""
        x = self.x
        idx = self.rng.choice(len(x.start), min(m, len(x.start)), replace=False)
        angles = np.column_stack([self.user_now(moves_done)[idx], x.inter[idx]])
        x = x.take(idx)
        response = steering_matrix(angles) * self.element_response(x)[:, None, :]
        echo = self.rng.standard_normal((2, len(idx), N_ELEMENTS)) * np.sqrt(self.scatter_power(x) / 2)[:, None]
        response[:, 0] += echo[0] + 1j * echo[1]
        return response, undb10(x.power)

    def residual_db(self) -> float:
        """RMS gap between the reports and what the hypotheses predict."""
        x, c = self.x, self.element_response(self.x)
        i = (undb10(x.power[:, 1:, None]) * self._interferer_gain(x, c)).sum(1)
        s = _db(undb10(x.power[:, :1]) * self._user_gain(x, c) / (1.0 + i))
        return float(np.sqrt(np.mean((s - self.reports) ** 2)))


def _phasor(radians: np.ndarray) -> np.ndarray:
    """exp(j * radians) in single precision, which is plenty here and several times faster."""
    r = radians.astype(np.float32)
    out = np.empty(r.shape, np.complex64)
    out.real, out.imag = np.cos(r), np.sin(r)
    return out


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
    order = np.argsort(x.inter, axis=1)
    power = np.concatenate([x.power[:, :1], np.take_along_axis(x.power[:, 1:], order, axis=1)], axis=1)
    return replace(x, inter=np.take_along_axis(x.inter, order, axis=1), power=power)


def _systematic(w: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    n = len(w)
    return np.minimum(np.searchsorted(np.cumsum(w), (rng.random() + np.arange(n)) / n), n - 1)


def _draw(logp: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """One index per row, drawn in proportion to exp(logp) (Gumbel trick)."""
    return np.argmax(logp + rng.gumbel(size=logp.shape), axis=1)


__all__ = ["FilterConfig", "Scene", "SceneBelief", "WorldModel", "undb10", "user_path"]
