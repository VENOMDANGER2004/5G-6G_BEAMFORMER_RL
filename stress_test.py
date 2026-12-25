"""How the trained agents hold up when the world differs from the one they were trained in, and
what each part of the belief planner contributes. Run `python train.py` first.

    python stress_test.py            # about 40 minutes on 2 CPU cores

Writes
    results/stress.csv      every agent in every altered world (hard task, 100 held-out episodes)
    results/ablation.csv    the belief planner with one part removed (hard task, 200 held-out episodes)
"""

from __future__ import annotations

import argparse
import os
from dataclasses import replace
from multiprocessing import Pool

from train import ROOT, TEST_SEEDS, write_csv  # sets one thread per process before numpy loads

from beamformer.agents import QLearningTracker, QTable, SweepAndTrack, evaluate
from beamformer.belief import FilterConfig, WorldModel
from beamformer.model_based import BeliefPlanner
from beamformer.stress import STRESS, StressEnv

TASK = "6g_beamformer_hard"
# A planner that assumes a perfect array, no reflections and exactly the learned noise level.
TRUSTING = FilterConfig(array_error_deg=0.0, noise_spread=0.0, scatter_db=-90.0, scatter_spread_db=0.0)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--tests", type=int, default=100, help="episodes per altered world")
    ap.add_argument("--ablation-tests", type=int, default=200, help="episodes per ablation")
    ap.add_argument("--workers", type=int, default=os.cpu_count() or 1)
    args = ap.parse_args()

    q_agent = QLearningTracker(QTable.load(ROOT / "models" / f"q_learning_{TASK}.json"))
    with Pool(args.workers) as pool:
        rows = []
        for name, stress in STRESS.items():
            # The resolution of a phase shifter is on its data sheet, so the planner is told about it.
            planner = BeliefPlanner.for_task(TASK, phase_bits=stress.phase_bits)
            naive = BeliefPlanner.for_task(TASK, phase_bits=stress.phase_bits, config=TRUSTING)
            naive.name = "Belief planner, trusts its array model"
            for agent in (SweepAndTrack(), q_agent, naive, planner):
                r = evaluate(agent, TASK, list(TEST_SEEDS)[: args.tests], env=StressEnv(TASK, name), run_map=pool.map)
                rows.append({"world": name, "description": stress.description, "agent": agent.name,
                             "episodes": args.tests, **r})
                print(f"{name:12s} {agent.name:40s} score {r['score_mean']:.3f} +/- {r['score_ci95']:.3f}  "
                      f"success {100 * r['success_rate']:5.1f}%", flush=True)
        write_csv(ROOT / "results" / "stress.csv", rows)

        base = FilterConfig()
        variants = {
            "Full agent": BeliefPlanner.for_task(TASK),
            "No global re-scan": BeliefPlanner.for_task(TASK, config=replace(base, rescan=0)),
            "No exploration bonus": BeliefPlanner.for_task(TASK, beta=0.0),
            "Untrained world model": BeliefPlanner(WorldModel()),
            "Plans on one hypothesis": BeliefPlanner.for_task(TASK, hypotheses=1),
        }
        rows = []
        for name, agent in variants.items():
            r = evaluate(agent, TASK, list(TEST_SEEDS)[: args.ablation_tests], run_map=pool.map)
            rows.append({"variant": name, "episodes": args.ablation_tests, **r})
            print(f"{name:26s} score {r['score_mean']:.3f} +/- {r['score_ci95']:.3f}  "
                  f"success {100 * r['success_rate']:5.1f}%", flush=True)
        write_csv(ROOT / "results" / "ablation.csv", rows)


if __name__ == "__main__":
    main()
