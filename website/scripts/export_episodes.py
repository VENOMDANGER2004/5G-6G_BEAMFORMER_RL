"""Record real runs of the trained belief planner for the website.

    python website/scripts/export_episodes.py        (from the repository root)

Writes
    website/src/data/episodes.json    scenes, beams and scores for the story and the game
    website/src/data/results.json     the numbers behind the charts, from results/*.csv
    website/public/data/belief.bin    the 2,000 hypotheses after every report of the story episode
"""

import csv
import json
import os
import sys
from pathlib import Path

for _var in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS"):
    os.environ.setdefault(_var, "1")
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

import numpy as np  # noqa: E402

from beamformer.env import BeamformerEnv  # noqa: E402
from beamformer.model_based import BeliefPlanner  # noqa: E402
from beamformer.physics import sinr_db, steering_phases  # noqa: E402

WEB = ROOT / "website"
STORY = ("6g_beamformer_hard", int(os.environ.get("STORY_SEED", 100_024)))
GAME = {"easy": range(100_000, 100_005), "medium": range(100_010, 100_015), "hard": range(100_025, 100_030)}


def play(task: str, seed: int, keep_belief: bool = False):
    env, agent = BeamformerEnv(task), BeliefPlanner.for_task(task)
    obs = env.reset(seed=seed)
    agent.begin(obs, None)
    scene = {"task": task, "seed": seed, "start": round(env.user_deg, 3), "direction": env._direction,
             "speed": env.task.speed_deg_per_step, "noise": env.task.feedback_noise_db,
             "interferers": [[round(a, 3), p] for a, p in env.interferers]}
    steps, clouds, done = [], [cloud(agent)], False
    while not done:
        user = env.user_deg
        obs, reward, done, info = env.step(agent.act(obs))
        agent.observe(obs, reward)
        steps.append({"user": round(user, 2), "phases": list(obs.phases), "report": round(obs.sinr_db, 1),
                      "sinr": round(env.true_sinr_db, 2), "reward": round(reward, 3),
                      "point": round(sinr_db(steering_phases(user), user, 10.0, env.interferers), 2),
                      "spread": round(float(np.std(agent.belief.user_now(agent.moves))), 1)})
        clouds.append(cloud(agent))
    scene.update(steps=steps, score=round(info["score"], 3), success=bool(info["success"]))
    return (scene, clouds) if keep_belief else scene


def cloud(agent) -> np.ndarray:
    """Angles of every hypothesis (user, interferers), in half degrees from -60, sorted by user angle."""
    b = agent.belief
    angles = np.column_stack([b.user_now(agent.moves), b.x.inter])
    angles = angles[np.argsort(angles[:, 0])]
    return np.clip(np.rint((angles + 60) * 2), 0, 240).astype(np.uint8)


def table(name: str) -> list:
    with open(ROOT / "results" / name, newline="") as f:
        return [{k: (float(v) if k.startswith(("score", "success", "mean")) else v) for k, v in r.items()}
                for r in csv.DictReader(f)]


def main() -> None:
    story, clouds = play(*STORY, keep_belief=True)
    (WEB / "public/data/belief.bin").write_bytes(np.stack(clouds).transpose(0, 2, 1).tobytes())
    game = {level: [play(f"6g_beamformer_{level}", s) for s in seeds] for level, seeds in GAME.items()}
    data = {"story": {**story, "hypotheses": len(clouds[0]), "columns": clouds[0].shape[1]}, "game": game}
    (WEB / "src/data/episodes.json").write_text(json.dumps(data, separators=(",", ":")) + "\n")
    results = {"tasks": table("results.csv"), "stress": table("stress.csv")}
    (WEB / "src/data/results.json").write_text(json.dumps(results, separators=(",", ":")) + "\n")
    print("story", story["seed"], "score", story["score"], [s["sinr"] for s in story["steps"]])


if __name__ == "__main__":
    main()
