"""Backward-compatible import path. The environment now lives in the `beamformer` package."""

from beamformer.env import *  # noqa: F401,F403
from beamformer.env import BeamformerAction, BeamformerEnv, BeamformerObservation  # noqa: F401
