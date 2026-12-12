"""6G beamformer environment: phase-only beam steering of an 8-element antenna array."""

from .env import (
    MAX_STEPS,
    TARGET_SINR_DB,
    TASKS,
    BeamformerAction,
    BeamformerEnv,
    BeamformerObservation,
    TaskConfig,
    grade,
    parse_action,
)
from .physics import array_gain, beam_peak_deg, best_phases, sinr_db, steering_phases

__all__ = [
    "MAX_STEPS",
    "TARGET_SINR_DB",
    "TASKS",
    "BeamformerAction",
    "BeamformerEnv",
    "BeamformerObservation",
    "TaskConfig",
    "array_gain",
    "beam_peak_deg",
    "best_phases",
    "grade",
    "parse_action",
    "sinr_db",
    "steering_phases",
]
