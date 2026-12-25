"""Train the learning agents and compare every agent on held-out episodes.

    python train.py                 # full run, about 25 minutes on 2 CPU cores
    python train.py --quick         # smaller run for a fast check (writes to results/quick/)

Writes
    models/world_model_<task>.json  what the belief planner learned about each task
    models/q_learning_<task>.json   trained Q-tables
    results/results.csv             score, success rate and mean SINR for every agent and task
    results/world_model.csv         the learned values after every training round
    results/learning_curves.csv     Q-learning training score per episode
    results/episodes/<task>.csv     one test episode of the belief planner, step by step
"""

from __future__ import annotations

import argparse
import csv
import os
import time
from multiprocessing import Pool
from pathlib import Path

# One thread per process: the matrices are small and the episodes already run in parallel.
for _var in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ.setdefault(_var, "1")

import numpy as np  # noqa: E402

from beamformer.agents import (  # noqa: E402
    ALL_TASKS,
    BeamSweep,
    Broadside,
    OracleAgent,
    RandomPhases,
    SweepAndTrack,
    evaluate,
    train_q_learning,
)
from beamformer.belief import WorldModel  # noqa: E402
from beamformer.env import BeamformerEnv  # noqa: E402
from beamformer.model_based import BeliefPlanner, learn_world_model  # noqa: E402

ROOT = Path(__file__).resolve().parent
TEST_SEEDS = range(100_000, 100_200)  # never used in training or for choosing settings
DEMO_SEED = 100_007


def write_csv(path: Path, rows: list) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows([{k: round(v, 4) if isinstance(v, float) else v for k, v in r.items()} for r in rows])


def record_episode(task: str, agent: BeliefPlanner, seed: int) -> list:
    """Play one episode and keep, for every step, the beam and what the agent believed."""
    env = BeamformerEnv(task)
    obs, done, rows = env.reset(seed=seed), False, []
    agent.begin(obs)
    while not done:
        user = np.percentile(agent.belief.user_now(agent.moves), [5, 50, 95])
        inter = np.percentile(agent.belief.x.inter, [5, 50, 95], axis=0).T
        user_deg = env.user_deg
        obs, reward, done, _ = env.step(agent.act(obs))
        agent.observe(obs, reward)
        rows.append({"step": obs.step, "user_deg": round(user_deg, 2), "sinr_db": round(env.true_sinr_db, 2),
                     "reward": round(reward, 3), "phases": " ".join(map(str, obs.phases)),
                     "interferers_deg": " ".join(f"{a:.1f}" for a, _ in sorted(env.interferers)),
                     "belief_user_p5_p50_p95": " ".join(f"{v:.1f}" for v in user),
                     "belief_interferers_p5_p50_p95": "|".join(" ".join(f"{v:.1f}" for v in b) for b in inter)})
    return rows


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--episodes", type=int, default=20_000, help="Q-learning training episodes per task")
    ap.add_argument("--rounds", type=int, default=6, help="world-model training rounds of 60 episodes")
    ap.add_argument("--tests", type=int, default=200, help="held-out test episodes per task")
    ap.add_argument("--workers", type=int, default=os.cpu_count() or 1, help="parallel processes")
    ap.add_argument("--quick", action="store_true", help="2,000 and 2 x 60 training, 20 test episodes")
    args = ap.parse_args()
    models, results = ROOT / "models", ROOT / "results"
    if args.quick:
        args.episodes, args.rounds, args.tests = 2_000, 2, 20
        models, results = results / "quick" / "models", results / "quick"
    seeds = list(TEST_SEEDS)[: args.tests]
    models.mkdir(parents=True, exist_ok=True)

    rows, curves, world = [], {}, []
    with Pool(args.workers) as pool:
        for task in ALL_TASKS:
            t0 = time.time()
            q_agent, curves[task] = train_q_learning(task, episodes=args.episodes, seed=1)
            q_agent.table.save(models / f"q_learning_{task}.json")
            model, history = learn_world_model(task, rounds=args.rounds, run_map=pool.map)
            model.save(models / f"world_model_{task}.json")
            world += [{"task": task, **h} for h in history]
            planner = BeliefPlanner(WorldModel.load(models / f"world_model_{task}.json"))  # test what is saved

            agents = [RandomPhases(), Broadside(), BeamSweep(), SweepAndTrack(), q_agent, planner, OracleAgent()]
            for agent in agents:
                r = evaluate(agent, task, seeds, run_map=pool.map)
                rows.append({"task": task, "agent": agent.name, "episodes": len(seeds), **r})
                print(f"{task:22s} {agent.name:32s} score {r['score_mean']:.3f} +/- {r['score_ci95']:.3f}  "
                      f"success {100 * r['success_rate']:5.1f}%  mean SINR {r['mean_sinr_db']:6.2f} dB", flush=True)
            write_csv(results / "episodes" / f"{task}.csv", record_episode(task, planner, DEMO_SEED))
            print(f"  ({time.time() - t0:.0f} s)", flush=True)

    write_csv(results / "results.csv", rows)
    write_csv(results / "world_model.csv", world)
    write_csv(results / "learning_curves.csv",
              [{"episode": i + 1, **{t: curves[t][i] for t in ALL_TASKS}} for i in range(args.episodes)])
    print(f"Saved {models.relative_to(ROOT)}/ and {results.relative_to(ROOT)}/")


if __name__ == "__main__":
    main()
