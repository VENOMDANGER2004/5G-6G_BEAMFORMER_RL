"""Physics of an 8-element uniform linear array (ULA) with phase-only beamforming.

Conventions
-----------
* Elements are spaced half a wavelength apart along one axis.
* Angles are in degrees, measured from broadside (0 deg = straight ahead), positive to the right.
  The array covers -90 to +90 deg; a linear array cannot tell an angle from its mirror behind it.
* The agent sets one phase per element, in whole degrees 0..359. The weights are
  w_n = exp(j * phase_n) / sqrt(N), so every beam uses the same total power.
* Gain toward angle theta: G(theta) = |sum_n w_n * exp(j * pi * n * sin(theta))|^2.
  Its maximum is N (= 8, about 9.03 dB), reached by steering the beam at theta.
* Powers are relative to the receiver noise (noise power = 1):
      SINR = P_user * G(theta_user) / (sum_i P_i * G(theta_i) + 1)
"""

from __future__ import annotations

from typing import Iterable, Sequence

import numpy as np

N_ELEMENTS = 8


def db(x: float | np.ndarray) -> float | np.ndarray:
    """Linear power ratio to decibels."""
    return 10.0 * np.log10(np.maximum(x, 1e-12))


def undb(x_db: float | np.ndarray) -> float | np.ndarray:
    """Decibels to a linear power ratio."""
    return 10.0 ** (np.asarray(x_db) / 10.0)


def steering_phases(theta_deg: float, n: int = N_ELEMENTS) -> list[int]:
    """Phases (whole degrees, 0..359) that point the main beam at theta_deg.

    Progressive phase shift for a half-wavelength ULA: phase_n = -180 * n * sin(theta).
    """
    phases = -180.0 * np.arange(n) * np.sin(np.radians(theta_deg))
    return [int(p) for p in np.mod(np.rint(phases), 360).astype(int)]


def weights(phases_deg: Sequence[float]) -> np.ndarray:
    """Complex element weights for a list of phases in degrees (unit total power)."""
    p = np.radians(np.asarray(phases_deg, dtype=float))
    return np.exp(1j * p) / np.sqrt(len(p))


def steering_matrix(angles_deg: np.ndarray, n: int = N_ELEMENTS) -> np.ndarray:
    """Array response toward each angle: shape (..., n)."""
    return np.exp(1j * np.pi * np.sin(np.radians(angles_deg))[..., None] * np.arange(n))


def array_gain(phases_deg: Sequence[float], theta_deg: float | np.ndarray) -> np.ndarray:
    """Power gain of the beam set by `phases_deg` toward one or many angles (linear, max N)."""
    w = weights(phases_deg)
    theta = np.radians(np.atleast_1d(np.asarray(theta_deg, dtype=float)))
    n = np.arange(len(w))
    a = np.exp(1j * np.pi * np.outer(np.sin(theta), n))  # (angles, elements)
    g = np.abs(a @ w) ** 2
    return g if np.ndim(theta_deg) else g[0]


def sinr_db(
    phases_deg: Sequence[float],
    user_deg: float,
    user_power_db: float,
    interferers: Iterable[tuple[float, float]] = (),
) -> float:
    """SINR in dB at the user. `interferers` holds (angle_deg, power_db) pairs."""
    signal = undb(user_power_db) * array_gain(phases_deg, user_deg)
    interference = sum(undb(p) * array_gain(phases_deg, a) for a, p in interferers)
    return float(db(signal / (interference + 1.0)))


def _sinr_batch(phase_rows: np.ndarray, user_deg: float, user_power_db: float,
                interferers: Sequence[tuple[float, float]]) -> np.ndarray:
    """SINR in dB for many candidate phase vectors at once (rows of degrees)."""
    w = np.exp(1j * np.radians(phase_rows)) / np.sqrt(phase_rows.shape[1])
    n = np.arange(phase_rows.shape[1])

    def gain(deg: float) -> np.ndarray:
        return np.abs(w @ np.exp(1j * np.pi * n * np.sin(np.radians(deg)))) ** 2

    signal = undb(user_power_db) * gain(user_deg)
    interference = sum(undb(p) * gain(a) for a, p in interferers) if interferers else 0.0
    return db(signal / (interference + 1.0))


def best_phases(
    user_deg: float,
    user_power_db: float,
    interferers: Sequence[tuple[float, float]] = (),
    sweeps: int = 4,
) -> list[int]:
    """Phase-only weights (whole degrees) that maximise SINR. Used as the oracle upper bound.

    Starts from the max-SINR (MVDR) solution, keeps only its phases, then improves one element
    at a time over all 360 whole-degree phases (coordinate ascent).
    """
    interferers = list(interferers)
    if not interferers:
        return steering_phases(user_deg)
    n = np.arange(N_ELEMENTS)
    steer = lambda deg: np.exp(1j * np.pi * n * np.sin(np.radians(deg)))  # noqa: E731
    r = np.eye(N_ELEMENTS, dtype=complex)
    for a, p in interferers:
        v = steer(a)
        r += undb(p) * np.outer(v, v.conj())
    w = np.linalg.solve(r, steer(user_deg))
    # The MVDR filter is applied as w^H x; our gain sums w_n * x_n, so use the conjugate phases.
    phases = np.mod(np.rint(np.degrees(np.angle(w.conj()))), 360)

    grid = np.arange(360, dtype=float)
    best = float(_sinr_batch(phases[None, :], user_deg, user_power_db, interferers)[0])
    for _ in range(sweeps):
        improved = False
        for k in range(N_ELEMENTS):
            candidates = np.repeat(phases[None, :], 360, axis=0)
            candidates[:, k] = grid
            scores = _sinr_batch(candidates, user_deg, user_power_db, interferers)
            j = int(np.argmax(scores))
            if scores[j] > best + 1e-9:
                best, phases[k], improved = float(scores[j]), grid[j], True
        if not improved:
            break
    return [int(p) for p in phases]


def beam_peak_deg(phases_deg: Sequence[float]) -> float:
    """Direction (deg) in which a set of phases has its strongest gain, searched over -90..90."""
    grid = np.linspace(-90, 90, 721)
    return float(grid[int(np.argmax(array_gain(phases_deg, grid)))])
