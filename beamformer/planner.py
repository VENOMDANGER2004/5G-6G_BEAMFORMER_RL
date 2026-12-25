"""Chooses the eight phases from a belief: expected reward now plus information for later."""

from __future__ import annotations

import numpy as np

from .env import REWARD_FLOOR_DB, TARGET_SINR_DB
from .physics import N_ELEMENTS

_CODEBOOK = np.exp(-1j * np.pi * np.outer(np.sin(np.radians(np.arange(-60, 61, 5))), np.arange(N_ELEMENTS)))


def _objective(gain: np.ndarray, power: np.ndarray, sigma: float, beta: float) -> np.ndarray:
    """gain: (..., m, sources). Returns E[reward] + beta * information, averaged over the belief."""
    p = gain * power
    s = 10 * np.log10(np.maximum(p[..., 0] / (p[..., 1:].sum(-1) + 1.0), 1e-9))
    r = np.clip((s - REWARD_FLOOR_DB) / (TARGET_SINR_DB - REWARD_FLOOR_DB), 0.0, 1.0)
    # A small margin term breaks ties once every hypothesis is already at the target.
    j = r.mean(-1) + 0.002 * np.minimum(s, 20.0).mean(-1)
    if beta > 0:  # Gaussian estimate of the mutual information between the report and the scene
        j = j + beta * 0.5 * np.log1p(s.var(-1) / sigma ** 2)
    return j


def plan(response: np.ndarray, power: np.ndarray, sigma: float, beta: float, previous: np.ndarray,
         rng: np.random.Generator, phase_bits: int = 0, starts: int = 4, sweeps: int = 2) -> np.ndarray:
    """Phases (whole degrees) that maximise the objective over the sampled hypotheses.

    `response` holds the array response toward every source, user first: (m, sources, elements).
    With `phase_bits`, only the phases that such a phase shifter can set are used.
    """
    n = N_ELEMENTS
    a = response.astype(np.complex64)
    power = power.astype(np.float32)
    k = min(24, len(a))
    cands = [_CODEBOOK, np.exp(1j * np.radians(previous))[None], _mvdr(a[:k], power[:k]),
             _mvdr_mean(a, power)[None]]
    if beta > 0:
        cands.append(np.exp(2j * np.pi * rng.random((12, n))))
    step = 360.0 / 2 ** phase_bits if phase_bits else 10.0
    w = np.concatenate(cands)
    if phase_bits:
        w = np.exp(1j * np.radians(np.rint(np.degrees(np.angle(w)) / step) * step))
    w = (w / np.sqrt(n)).astype(np.complex64)
    e = np.einsum("msn,cn->cms", a, w)
    j = _objective(np.abs(e) ** 2, power, sigma, beta)
    top = np.argsort(-j)[:starts]
    w, e, j = w[top], e[top], j[top]
    levels = (np.exp(1j * np.radians(np.arange(0, 360, step))) / np.sqrt(n)).astype(np.complex64)
    for sweep in range(sweeps):
        for el in range(n):
            rest = e - w[:, None, None, el] * a[None, :, :, el]
            if sweep == 0 or phase_bits:
                lv = np.broadcast_to(levels, (len(w), len(levels)))
            else:  # fine search around the current phase
                lv = w[:, el:el + 1] * np.exp(1j * np.radians(np.arange(-9, 10, 1.5))).astype(np.complex64)
            trial = rest[:, None] + lv[:, :, None, None] * a[None, None, :, :, el]
            jt = _objective(trial.real ** 2 + trial.imag ** 2, power, sigma, beta)
            best = jt.argmax(1)
            rows = np.arange(len(w))
            better = jt[rows, best] > j
            new = np.where(better, lv[rows, best], w[:, el])
            e = rest + new[:, None, None] * a[None, :, :, el]
            w[:, el] = new
            j = np.where(better, jt[rows, best], j)
    phase = np.degrees(np.angle(w[int(np.argmax(j))]))
    if phase_bits:
        phase = np.rint(phase / step) * step
    return np.mod(np.rint(phase), 360).astype(int)


def _mvdr(a: np.ndarray, power: np.ndarray) -> np.ndarray:
    """Phase part of the max-SINR weights for every hypothesis (rows)."""
    n = a.shape[-1]
    r = np.eye(n) + np.einsum("mi,mik,mil->mkl", power[:, 1:], a[:, 1:], a[:, 1:].conj())
    w = np.linalg.solve(r, a[:, 0][..., None])[..., 0].conj()
    return np.exp(1j * np.angle(w))


def _mvdr_mean(a: np.ndarray, power: np.ndarray) -> np.ndarray:
    """Same for the belief average: strongest direction of (interference)^-1 (signal)."""
    n, m = a.shape[-1], len(a)
    r = np.eye(n) + np.einsum("mi,mik,mil->kl", power[:, 1:], a[:, 1:], a[:, 1:].conj()) / m
    s = np.einsum("m,mk,ml->kl", power[:, 0], a[:, 0], a[:, 0].conj()) / m
    vals, vecs = np.linalg.eig(np.linalg.solve(r, s))
    return np.exp(1j * np.angle(vecs[:, int(np.argmax(vals.real))].conj()))
