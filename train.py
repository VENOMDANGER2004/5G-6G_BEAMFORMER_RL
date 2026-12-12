"""Train the Q-learning beam tracker and compare every agent on held-out episodes.

    python train.py                 # full run: 20,000 training episodes per task, 200 test episodes
    python train.py --quick         # smaller run for a fast check

Writes
    models/q_learning_<task>.json   trained Q-tables
    results/results.csv             score, success rate and mean SINR for every agent and task
    results/learning_curves.csv     Q-learning training score per episode
    results/episodes/<task>.csv     one test episode per task, step by step (for the plots)
"""

from __future__ import annotations

import argparse
import csv
import time
from pathlib import Path

import numpy as np

from beamformer.agents import (
    ALL_TASKS,
    BeamSweep,
    Broadside,
    OracleAgent,
    QLearningTracker,
    QTable,
    RandomPhases,
    SweepAndTrack,
    evaluate,
    run_episode,
    train_q_learning,
)
from beamformer.env import BeamformerEnv

ROOT = Path(__file__).resolve().parent
TEST_SEEDS = range(100_000, 100_200)  # never used in training
DEMO_SEED = 100_007


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--episodes", type=int, default=20_000, help="training episodes per task")
    ap.add_argument("--tests", type=int, default=200, help="held-out test episodes per task")
    ap.add_argument("--quick", action="store_true", help="2,000 training and 50 test episodes")
    args = ap.parse_args()
    if args.quick:
        args.episodes, args.tests = 2_000, 50
    seeds = list(TEST_SEEDS)[: args.tests]

    (ROOT / "models").mkdir(exist_ok=True)
    (ROOT / "results" / "episodes").mkdir(parents=True, exist_ok=True)

    rows, curves = [], {}
    for task in ALL_TASKS:
        t0 = time.time()
        q_agent, curve = train_q_learning(task, episodes=args.episodes, seed=1)
        q_agent.table.save(ROOT / "models" / f"q_learning_{task}.json")
        curves[task] = curve

        agents = [RandomPhases(), Broadside(), BeamSweep(), SweepAndTrack(), q_agent, OracleAgent()]
        for agent in agents:
            r = evaluate(agent, task, seeds)
            rows.append({"task": task, "agent": agent.name, "episodes": len(seeds),
                         **{k: round(v, 4) for k, v in r.items()}})
            print(f"{task:22s} {agent.name:32s} score {r['score_mean']:.3f}  "
                  f"success {100 * r['success_rate']:5.1f}%  mean SINR {r['mean_sinr_db']:6.2f} dB")

        # One test episode, step by step, for the beam-pattern animation.
        loaded = QLearningTracker(QTable.load(ROOT / "models" / f"q_learning_{task}.json"))
        ep = run_episode(BeamformerEnv(task), loaded, seed=DEMO_SEED)
        with open(ROOT / "results" / "episodes" / f"{task}.csv", "w", newline="") as f:
            w = csv.writer(f)
            w.writerow(["step", "user_deg", "sinr_db", "reward", "phases", "interferers_deg"])
            for i, (u, s, r, p) in enumerate(zip(ep.user_deg, ep.sinr_db, ep.rewards, ep.phases), 1):
                w.writerow([i, round(u, 2), round(s, 2), round(r, 3), " ".join(map(str, p)),
                            " ".join(f"{a:.1f}" for a, _ in ep.interferers)])
        print(f"  ({time.time() - t0:.0f} s)")

    with open(ROOT / "results" / "results.csv", "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    with open(ROOT / "results" / "learning_curves.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["episode"] + ALL_TASKS)
        for i in range(len(curves[ALL_TASKS[0]])):
            w.writerow([i + 1] + [round(curves[t][i], 4) for t in ALL_TASKS])
    print("Saved models/ and results/")


if __name__ == "__main__":
    np.set_printoptions(precision=3)
    main()
