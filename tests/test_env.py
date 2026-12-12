import numpy as np
import pytest

from beamformer.env import MAX_STEPS, TASKS, BeamformerEnv, grade, parse_action
from beamformer.physics import steering_phases


def test_unknown_task_is_rejected():
    with pytest.raises(ValueError):
        BeamformerEnv("6g_beamformer_eazy")


@pytest.mark.parametrize(
    "text, expected",
    [
        ("set_phases_0_45_90_135_180_225_270_315", [0, 45, 90, 135, 180, 225, 270, 315]),
        ("Sure! set_phases_0_45_90_135_180_225_270_315.", [0, 45, 90, 135, 180, 225, 270, 315]),
        ("steer_0", [0] * 8),
        ("STEER_-30", steering_phases(-30)),
    ],
)
def test_parse_valid(text, expected):
    assert parse_action(text).phases == expected


@pytest.mark.parametrize(
    "bad", ["set_phases_999_0_0_0_0_0_0_0", "set_phases_-5_0_0_0_0_0_0_0", "set_phases_1_2_3", "steer_120", "hello", [0] * 9]
)
def test_parse_invalid(bad):
    with pytest.raises(ValueError):
        parse_action(bad)


def test_action_changes_sinr():
    env = BeamformerEnv("6g_beamformer_easy")
    env.reset(seed=5)
    on_user = env.step(f"steer_{env.user_deg:.1f}")[0].sinr_db
    env.reset(seed=5)
    away = env.step(f"steer_{np.clip(env.user_deg + 40, -60, 60):.1f}")[0].sinr_db
    assert on_user > 18 and away < on_user - 10


def test_same_seed_same_episode():
    a, b = BeamformerEnv("6g_beamformer_hard"), BeamformerEnv("6g_beamformer_hard")
    assert a.reset(seed=3) == b.reset(seed=3)
    for _ in range(5):
        assert a.step("steer_10") == b.step("steer_10")


def test_invalid_action_keeps_beam_and_costs_a_step():
    env = BeamformerEnv("6g_beamformer_easy")
    env.reset(seed=1)
    env.step("steer_20")
    before = list(env.phases)
    obs, reward, done, info = env.step("api_error: 429")
    assert info["last_action_error"]
    assert obs.phases == before and obs.step == 2


def test_episode_length_reward_range_and_grade():
    for task in TASKS:
        env = BeamformerEnv(task)
        env.reset(seed=0)
        rewards, done, info = [], False, {}
        while not done:
            _, r, done, info = env.step(env.oracle_phases())
            assert 0.0 <= r <= 1.0
            rewards.append(r)
        assert len(rewards) == MAX_STEPS
        assert info["score"] == pytest.approx(grade(rewards))
        assert info["success"] is True  # the oracle reaches the target on every task
        with pytest.raises(RuntimeError):
            env.step("steer_0")


def test_user_moves_on_harder_tasks():
    for task, moves in [("6g_beamformer_easy", False), ("6g_beamformer_medium", True), ("6g_beamformer_hard", True)]:
        env = BeamformerEnv(task)
        env.reset(seed=2)
        start = env.user_deg
        env.step("steer_0")
        assert (env.user_deg != start) == moves


def test_interferers_stay_clear_of_user_path():
    for seed in range(50):
        env = BeamformerEnv("6g_beamformer_hard")
        env.reset(seed=seed)
        path = env._path()
        assert len(env.interferers) == 2
        for a, _ in env.interferers:
            assert min(abs(a - p) for p in path) >= 15.0
