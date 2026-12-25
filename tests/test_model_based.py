import numpy as np
import pytest

from beamformer.agents import OracleAgent, SweepAndTrack, run_episode
from beamformer.belief import FilterConfig, SceneBelief, WorldModel, user_path
from beamformer.env import SECTOR_DEG, TASKS, BeamformerEnv
from beamformer.model_based import MODELS, BeliefPlanner, learn_world_model
from beamformer.physics import best_phases, sinr_db, steering_phases, weights
from beamformer.planner import plan
from beamformer.stress import STRESS, StressEnv

HARD = "6g_beamformer_hard"
SMALL = FilterConfig(particles=600, rescan=60)  # fast enough for tests


@pytest.mark.parametrize("task", list(TASKS))
def test_user_path_matches_the_environment(task):
    env = BeamformerEnv(task)
    for seed in range(30):
        env.reset(seed=seed)
        start, direction = np.array([env.user_deg]), np.array([env._direction])
        speed = np.array([TASKS[task].speed_deg_per_step])
        got = [user_path(start, direction, speed, k)[0] for k in range(31)]
        assert got == pytest.approx(env._path(), abs=1e-3)


def test_belief_predicts_sinr_like_the_physics():
    rng = np.random.default_rng(0)
    b = SceneBelief(WorldModel(speed=1.5, speed_std=0.05), 2, FilterConfig(particles=20), seed=1)
    for k in range(4):
        phases = rng.integers(0, 360, 8)
        b.update(weights(phases), k, 5.0)
        start, direction, speed, inter, power = b.x
        s = b._signal(start, direction, speed, power)[:, -1] / (1 + b._interference(inter, power).sum(1)[:, -1])
        for i in range(20):
            user = user_path(start[i], direction[i], speed[i], k)
            want = sinr_db(phases, user, power[i, 0], list(zip(inter[i], power[i, 1:])))
            assert 10 * np.log10(s[i]) == pytest.approx(want, abs=0.1) or want < -15


def test_belief_finds_user_and_interferers():
    """Random beams in a known scene: the cloud must settle on the true angles."""
    user, inter = 12.0, [(-35.0, 10.0), (48.0, 10.0)]
    rng = np.random.default_rng(3)
    model = WorldModel(speed=0.0, speed_std=0.05, interferer_power_db=10, interferer_power_std=0.5, noise_db=0.5)
    b = SceneBelief(model, 2, SMALL, seed=0)
    for k in range(25):
        phases = rng.integers(0, 360, 8)
        b.update(weights(phases), k, sinr_db(phases, user, 10.0, inter) + 0.5 * rng.standard_normal())
    assert np.median(b.user_now(24)) == pytest.approx(user, abs=1.5)
    assert np.median(b.x[3], axis=0) == pytest.approx([-35.0, 48.0], abs=2.5)


def test_plan_nulls_interferers_when_the_scene_is_known():
    user, inter = 12.0, [(-30.0, 10.0), (40.0, 10.0)]
    angles, power = np.array([[12.0, -30.0, 40.0]]), np.full((1, 3), 10.0)
    phases = plan(angles, power, 1.0, 0.0, np.zeros(8), np.random.default_rng(0))
    got = sinr_db(phases, user, 10.0, inter)
    assert got > sinr_db(steering_phases(user), user, 10.0, inter) + 2
    assert got > sinr_db(best_phases(user, 10.0, inter), user, 10.0, inter) - 1.0


def test_agent_sees_only_the_observation():
    """Same reports, same beams, whatever the reward says and without access to the environment."""
    env = BeamformerEnv(HARD)
    a, b = BeliefPlanner.for_task(HARD, config=SMALL), BeliefPlanner.for_task(HARD, config=SMALL)
    obs = env.reset(seed=4)
    a.begin(obs, env)
    b.begin(obs, None)
    for _ in range(5):
        action = a.act(obs)
        assert action == b.act(obs)
        obs, reward, _, _ = env.step(action)
        a.observe(obs, reward)
        b.observe(obs, -123.0)


@pytest.mark.parametrize("task, floor", [("6g_beamformer_easy", 0.95), ("6g_beamformer_medium", 0.88), (HARD, 0.80)])
def test_trained_agent_scores(task, floor):
    agent = BeliefPlanner.for_task(task)
    results = [run_episode(BeamformerEnv(task), agent, seed) for seed in range(8)]
    assert np.mean([r.score for r in results]) > floor
    assert all(0 <= p <= 359 for r in results for beam in r.phases for p in beam)


def test_world_model_is_learned_from_vague_guesses(tmp_path):
    model, history = learn_world_model("6g_beamformer_medium", rounds=2, episodes=8, config=SMALL)
    assert model.speed == pytest.approx(0.8, abs=0.15)
    assert model.user_power_db == pytest.approx(10.0, abs=0.6)
    assert len(history) == 2
    model.save(tmp_path / "m.json")
    assert WorldModel.load(tmp_path / "m.json").speed == pytest.approx(model.speed, abs=1e-3)


def test_committed_world_models_match_the_tasks():
    for name, task in TASKS.items():
        m = WorldModel.load(MODELS / f"world_model_{name}.json")
        assert m.speed == pytest.approx(task.speed_deg_per_step, abs=0.1)
        assert m.user_power_db == pytest.approx(10.0, abs=0.5)
        if task.num_interferers:
            assert m.interferer_power_db == pytest.approx(task.interferer_power_db, abs=0.7)
            assert m.noise_db == pytest.approx(task.feedback_noise_db, abs=0.15)


@pytest.mark.parametrize("task", list(TASKS))
def test_nominal_stress_env_equals_the_task(task):
    a = run_episode(BeamformerEnv(task), SweepAndTrack(), 5)
    b = run_episode(StressEnv(task), SweepAndTrack(), 5)
    assert a.sinr_db == pytest.approx(b.sinr_db)


@pytest.mark.parametrize("name", [n for n in STRESS if n != "nominal"])
def test_every_stress_changes_the_reports_and_is_reproducible(name):
    def reports(stress):
        env = StressEnv(HARD, stress)
        env.reset(seed=9)
        out = []
        for angle in range(-50, 51, 10):
            out.append(env.step(f"steer_{angle}")[0].sinr_db)
            assert abs(env.user_deg) <= SECTOR_DEG
        return out

    assert reports(name) == reports(name)
    assert reports(name) != reports("nominal")


def test_oracle_still_solves_the_nominal_stress_env():
    assert run_episode(StressEnv(HARD), OracleAgent(), 1).success
