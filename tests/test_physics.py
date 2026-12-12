import numpy as np
import pytest

from beamformer.physics import array_gain, beam_peak_deg, best_phases, db, sinr_db, steering_phases


@pytest.mark.parametrize("angle", [-60, -25, 0, 17, 45])
def test_steering_points_the_beam(angle):
    phases = steering_phases(angle)
    assert all(0 <= p <= 359 for p in phases)
    assert array_gain(phases, angle) == pytest.approx(8.0, rel=1e-3)  # full array gain, 9 dB
    assert beam_peak_deg(phases) == pytest.approx(angle, abs=0.5)


def test_beam_falls_off_away_from_target():
    phases = steering_phases(0)
    assert db(array_gain(phases, 6.4) / 8) == pytest.approx(-3.0, abs=0.2)  # half-power edge
    assert array_gain(phases, 30) < 0.5


def test_sinr_without_interference_is_snr_plus_array_gain():
    assert sinr_db(steering_phases(10), 10, 10.0) == pytest.approx(10 + 10 * np.log10(8), abs=0.01)


def test_interferer_in_main_beam_hurts():
    clean = sinr_db(steering_phases(0), 0, 10.0)
    jammed = sinr_db(steering_phases(0), 0, 10.0, [(2.0, 10.0)])
    assert jammed < clean - 10


def test_best_phases_beat_plain_steering_with_interference():
    interferers = [(-30.0, 10.0), (40.0, 10.0)]
    steer = sinr_db(steering_phases(12), 12, 10.0, interferers)
    best = sinr_db(best_phases(12, 10.0, interferers), 12, 10.0, interferers)
    assert best > steer + 2
    assert best > 15
