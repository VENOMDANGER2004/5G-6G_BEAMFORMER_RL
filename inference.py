"""LLM agent for the 6G beamformer environment (OpenEnv hackathon format).

Environment variables
    API_BASE_URL   OpenAI-compatible endpoint   (default: https://router.huggingface.co/v1)
    MODEL_NAME     model id                     (default: meta-llama/Meta-Llama-3-8B-Instruct)
    HF_TOKEN       API key (API_KEY also works); not needed with --dry-run
    ENV_BASE_URL   optional URL of a running server, e.g. http://localhost:8000; without it
                   the environment runs in this process

Usage
    python inference.py                      # all three tasks, one episode each
    python inference.py --task 6g_beamformer_hard --episodes 3
    python inference.py --dry-run            # no LLM: a classical tracker plays, to check the logs
    python inference.py --agent belief       # no LLM: the trained belief planner plays

Stdout, one block per episode:
    [START] task=<task_name> env=<benchmark> model=<model_name>
    [STEP] step=<n> action=<action_str> reward=<0.00> done=<true|false> error=<msg|null>
    [END] success=<true|false> steps=<n> score=<score> rewards=<r1,r2,...,rn>
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import re
import time
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from beamformer.env import _SET, _STEER, TASKS, BeamformerEnv, BeamformerObservation, grade

API_BASE_URL = os.getenv("API_BASE_URL", "https://router.huggingface.co/v1")
MODEL_NAME = os.getenv("MODEL_NAME", "meta-llama/Meta-Llama-3-8B-Instruct")
HF_TOKEN = os.getenv("HF_TOKEN") or os.getenv("API_KEY")
ENV_BASE_URL = os.getenv("ENV_BASE_URL")
BENCHMARK = "telecom_array"
HISTORY = 8  # past steps shown to the model
SEED_BASE = 2026

SYSTEM_PROMPT = """You control the phase shifters of an 8-element linear antenna array (half-wavelength spacing).
Goal: keep the mobile user's SINR at or above 15 dB on every step.

Reply with exactly one command and nothing else:
  steer_<angle>          point the main beam at <angle> degrees (-60 to 60; 0 is straight ahead, positive is to the right)
  set_phases_p1_..._p8   set the eight element phases directly, whole degrees 0-359 (use this to shape the beam
                         around interferers; steer_<angle> equals phase_n = -180 * n * sin(angle), n = 0..7)

You never see the user's angle, only the SINR it reports for your last beam (in dB, possibly noisy).
The main beam is about 13 degrees wide. First search the angle range, then follow the user as it moves:
if the SINR falls, try a small step to each side and keep the better one."""


# --------------------------------------------------------------------------------------------
# Logging in the required format
# --------------------------------------------------------------------------------------------
def log_start(task: str, model: str) -> None:
    print(f"[START] task={task} env={BENCHMARK} model={model}", flush=True)


def log_step(step: int, action: str, reward: float, done: bool, error: Optional[str]) -> None:
    action = re.sub(r"\s+", "_", action.strip()) or "<empty>"
    err = re.sub(r"\s+", " ", error).strip() if error else "null"
    print(f"[STEP] step={step} action={action} reward={reward:.2f} done={str(done).lower()} error={err}", flush=True)


def log_end(success: bool, steps: int, score: float, rewards: List[float]) -> None:
    score = min(max(score, 0.0), 1.0)
    print(
        f"[END] success={str(success).lower()} steps={steps} score={score:.3f} "
        f"rewards={','.join(f'{r:.2f}' for r in rewards)}",
        flush=True,
    )


def command_of(reply: str) -> str:
    """The command inside an LLM reply, for logging; chatty text around it is dropped."""
    m = _SET.search(reply) or _STEER.search(reply)
    if m:
        return m.group(0)
    return re.sub(r"\s+", "_", reply.strip())[:60] or "<empty>"


# --------------------------------------------------------------------------------------------
# Environment access: in-process, or over HTTP when ENV_BASE_URL is set
# --------------------------------------------------------------------------------------------
class LocalEnv:
    def __init__(self, task: str):
        self.env = BeamformerEnv(task)

    def reset(self, seed: int) -> BeamformerObservation:
        return self.env.reset(seed=seed)

    def step(self, action: str) -> Tuple[BeamformerObservation, float, bool, Dict[str, Any]]:
        return self.env.step(action)

    def close(self) -> None:
        pass


class RemoteEnv:
    def __init__(self, task: str, base_url: str):
        self.task, self.base = task, base_url.rstrip("/")
        self.episode_id: Optional[str] = None

    def _post(self, path: str, body: dict) -> dict:
        req = urllib.request.Request(
            self.base + path, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"}
        )
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read())

    def reset(self, seed: int) -> BeamformerObservation:
        out = self._post("/reset", {"task_name": self.task, "seed": seed})
        self.episode_id = out["episode_id"]
        return BeamformerObservation(**out["observation"])

    def step(self, action: str):
        out = self._post("/step", {"episode_id": self.episode_id, "action": action})
        return BeamformerObservation(**out["observation"]), out["reward"], out["done"], out["info"]

    def close(self) -> None:
        pass


# --------------------------------------------------------------------------------------------
# Policies
# --------------------------------------------------------------------------------------------
def make_client():
    from openai import OpenAI

    if not HF_TOKEN:
        raise ValueError("HF_TOKEN (or API_KEY) is required. Use --dry-run to test without an LLM.")
    return OpenAI(base_url=API_BASE_URL, api_key=HF_TOKEN)


class LLMPolicy:
    def __init__(self, client, model: str, retries: int = 3, delay_s: float = 0.0):
        self.client, self.model, self.retries, self.delay_s = client, model, retries, delay_s

    def __call__(self, obs: BeamformerObservation, history: List[Tuple[str, float]]) -> str:
        past = "\n".join(f"  {a} -> {s:.1f} dB" for a, s in history[-HISTORY:]) or "  (none yet)"
        user = (
            f"Task difficulty: user is {obs.user_velocity}, {obs.num_interferers} interferer(s).\n"
            f"Step {obs.step + 1} of {obs.max_steps}. SINR now: {obs.sinr_db:.1f} dB (target {obs.target_sinr_db:.0f} dB).\n"
            f"Your recent commands and the SINR they gave (oldest first):\n{past}\n"
            "Command:"
        )
        for attempt in range(self.retries):
            try:
                res = self.client.chat.completions.create(
                    model=self.model,
                    messages=[{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": user}],
                    temperature=0.2,
                    max_tokens=40,
                )
                if self.delay_s:
                    time.sleep(self.delay_s)
                return (res.choices[0].message.content or "").strip()
            except Exception as exc:  # rate limit or network: back off and try again
                if attempt == self.retries - 1:
                    raise RuntimeError(f"LLM call failed: {exc}") from exc
                time.sleep(2 ** attempt)
        return ""


class TrackerPolicy:
    """Lets an agent from the `beamformer` package play in place of the LLM. It gets the same
    observations, so it also works against a remote server. Default: the classical tracker."""

    def __init__(self, agent=None):
        from beamformer.agents import SweepAndTrack

        self.agent = agent or SweepAndTrack()
        self.started = False

    def __call__(self, obs: BeamformerObservation, history: List[Tuple[str, float]]) -> str:
        if not self.started:
            self.agent.begin(obs)
            self.started = True
        elif history:
            self.agent.observe(obs, 0.0)
        return "set_phases_" + "_".join(map(str, self.agent.act(obs)))


# --------------------------------------------------------------------------------------------
# Episode loop
# --------------------------------------------------------------------------------------------
def run_episode(task: str, policy, model_label: str, seed: int, out_dir: Optional[Path]) -> float:
    env = RemoteEnv(task, ENV_BASE_URL) if ENV_BASE_URL else LocalEnv(task)
    rewards: List[float] = []
    rows: List[list] = []
    steps, success, score = 0, False, 0.0
    log_start(task, model_label)
    try:
        obs = env.reset(seed)
        history: List[Tuple[str, float]] = []
        done = False
        while not done:
            try:
                action = policy(obs, history)
                call_error = None
            except Exception as exc:
                action, call_error = "", str(exc)
            obs, reward, done, info = env.step(action)
            steps = obs.step
            rewards.append(reward)
            command = command_of(action)
            history.append((command, obs.sinr_db))
            log_step(steps, command, reward, done, call_error or info.get("last_action_error"))
            rows.append([steps, command, obs.sinr_db, round(reward, 4)])
            if done:
                score = float(info.get("score", grade(rewards)))
                success = bool(info.get("success", False))
    finally:
        env.close()
        if not rewards:
            score = 0.0
        log_end(success, steps, score, rewards)
        if out_dir is not None and rows:
            out_dir.mkdir(parents=True, exist_ok=True)
            with open(out_dir / f"{task}_seed{seed}.csv", "w", newline="") as f:
                w = csv.writer(f)
                w.writerow(["step", "action", "reported_sinr_db", "reward"])
                w.writerows(rows)
    return score


def main() -> None:
    ap = argparse.ArgumentParser(description="Run an LLM agent on the beamformer tasks.")
    ap.add_argument("--task", choices=list(TASKS), help="run one task (default: all three)")
    ap.add_argument("--episodes", type=int, default=1, help="episodes per task (different seeds)")
    ap.add_argument("--agent", choices=["llm", "tracker", "belief"], default="llm",
                    help="who plays: the LLM, the classical tracker or the trained belief planner")
    ap.add_argument("--dry-run", action="store_true", help="same as --agent tracker")
    ap.add_argument("--delay", type=float, default=float(os.getenv("LLM_DELAY_S", "0")),
                    help="seconds to wait after each LLM call (rate limits)")
    ap.add_argument("--out", default="results/llm", help="folder for per-episode CSV files ('' to skip)")
    args = ap.parse_args()

    if args.dry_run or args.agent == "tracker":
        policy_factory, label = (lambda task: TrackerPolicy()), "dry-run-tracker"
    elif args.agent == "belief":
        from beamformer.model_based import BeliefPlanner

        policy_factory, label = (lambda task: TrackerPolicy(BeliefPlanner.for_task(task))), "belief-planner"
    else:
        client = make_client()
        policy_factory, label = (lambda task: LLMPolicy(client, MODEL_NAME, delay_s=args.delay)), MODEL_NAME

    out_dir = Path(args.out) if args.out else None
    for task in [args.task] if args.task else list(TASKS):
        for k in range(args.episodes):
            run_episode(task, policy_factory(task), label, SEED_BASE + k, out_dir)


if __name__ == "__main__":
    main()
