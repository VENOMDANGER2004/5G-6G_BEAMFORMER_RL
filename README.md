# 6G Beamformer RL: Interference Nulling from SINR Feedback Alone

An OpenEnv-style reinforcement learning environment in which an agent steers an **8-element antenna
array** by setting its phase shifts, and a **model-based RL agent that solves all three tasks**. The
agent never sees an angle. Each step it gets one number, the user's reported **SINR** (signal to
interference plus noise ratio). From those reports it works out where the user and the interferers
are, follows the user, and shapes the beam so that the interferers fall into its nulls.

The repository includes the environment, a FastAPI server, Docker image, seven agents, an LLM agent
script in the OpenEnv hackathon log format, a stress test in altered worlds, and tests.

[![tests](https://github.com/VENOMDANGER2004/5G-6G_BEAMFORMER_RL/actions/workflows/tests.yml/badge.svg)](https://github.com/VENOMDANGER2004/5G-6G_BEAMFORMER_RL/actions/workflows/tests.yml)

**Author:** Vaibhav Sharma (B.E. ECE, CS Minor, Thapar Institute of Engineering & Technology)

![The belief planner on the hard task](results/beam_tracking_hard.gif)

*One held-out episode of the hard task. Shaded arcs show where the agent believes the user (blue) and
the interferers (red) to be; the dot and the crosses are the true positions, which it never sees.*

**New to beamforming? [Open the live website](https://website-seven-chi-76.vercel.app).** It explains the project without
formulas: eight letters on a foggy lake are the antennas, and you can play the agent's job yourself.
The source is in [`website/`](website).

[![Eight letters standing in a foggy lake. Opens the live website](website/public/img/og.jpg)](https://website-seven-chi-76.vercel.app)

---

## Results

Mean episode score (0 to 1) and, in brackets, success rate, over 200 held-out episodes per task. The
seeds were not used for training or for choosing settings. Produced by `python train.py`.

| Agent | Easy | Medium | Hard |
|---|---|---|---|
| Random phases | 0.18 (0 %) | 0.03 (0 %) | 0.00 (0 %) |
| Fixed broadside beam | 0.18 (14.5 %) | 0.17 (7 %) | 0.11 (1 %) |
| Beam sweep, then hold | 0.64 (100 %) | 0.27 (6 %) | 0.12 (2.5 %) |
| Sweep + dither tracking | 0.64 (100 %) | 0.59 (88.5 %) | 0.27 (1 %) |
| Q-learning tracker (model-free RL) | 0.92 (98 %) | 0.81 (86 %) | 0.60 (4.5 %) |
| **Belief planner (model-based RL)** | **0.98 (100 %)** | **0.97 (100 %)** | **0.92 (100 %)** |
| Oracle (knows the true angles) | 1.00 (100 %) | 1.00 (100 %) | 1.00 (100 %) |

* The **belief planner** raises the hard task from 0.60 (4.5 % success) to 0.92 (100 % success). The
  Q-learning tracker can only move a beam; it has no way to know where the interferers are, so it
  cannot null them.
* The remaining gap to the oracle is almost all in the first ten steps, when the agent still has to find
  out where everyone is.
* Planning takes about 45 ms per step on one CPU core, in plain NumPy. That is fine for simulation; a
  real 5G/6G beam-management loop would need a faster implementation.

![Scores by agent and task](results/comparison.png)

### Does it survive a world it was not trained in?

A model-based agent can look good only because its model matches the simulator. So the hard task was
also run in altered worlds, without retraining any agent (`python stress_test.py`, 100 held-out
episodes each). The third column is the same planner with its doubts removed: it assumes a perfect
array, no reflections and exactly the learned noise level.

| World | Q-learning tracker | Planner that trusts its array model | **Belief planner** |
|---|---|---|---|
| The task as defined | 0.58 (4 %) | 0.89 (98 %) | **0.92 (100 %)** |
| User speed off by up to 30 % | 0.62 (5 %) | 0.87 (93 %) | **0.91 (97 %)** |
| User also wanders by 0.5 deg rms per step | 0.60 (3 %) | 0.89 (95 %) | **0.90 (93 %)** |
| SINR reports twice as noisy | 0.55 (5 %) | 0.83 (74 %) | **0.87 (85 %)** |
| Interferer powers off by up to 3 dB | 0.56 (5 %) | 0.89 (97 %) | **0.90 (97 %)** |
| Uncalibrated array, 10 deg rms per element | 0.52 (1 %) | 0.75 (53 %) | **0.84 (86 %)** |
| 4-bit phase shifters (22.5 deg steps) | 0.53 (3 %) | 0.90 (99 %) | **0.91 (100 %)** |
| Two reflections of the user, 10 dB below the direct path in total | 0.56 (4 %) | 0.75 (79 %) | **0.85 (91 %)** |

Keeping doubts about its own array model costs nothing on the normal task and helps clearly when the
array has phase errors, when there are reflections and when the reports are noisy. Earlier runs of
this test on the same episodes are what exposed the weak spots that this version fixes, so read the
table as a comparison rather than as untouched test data. All settings were chosen on separate
validation seeds.

![Scores in altered worlds](results/stress.png)

### What each part contributes

Hard task, 200 held-out episodes, one part removed at a time.

| Variant | Score | Success |
|---|---|---|
| Full agent | 0.920 ± 0.006 | 100 % |
| No global re-scan | 0.907 ± 0.008 | 96 % |
| No exploration bonus | 0.918 ± 0.006 | 97 % |
| Untrained world model | 0.861 ± 0.011 | 92.5 % |
| Plans on one hypothesis | 0.876 ± 0.007 | 100 % |

---

## How the belief planner works

1. **Learn the world (training).** The agent starts with vague guesses about the user's speed, the
   transmit powers and the report noise. It plays episodes, looks at what the SINR reports say about
   these values, refines the guesses and repeats (empirical Bayes). It does not read the task
   settings. This is what it has learned after 360 episodes per task (a few starting guesses happen to
   equal the true value; the speeds, the hard task's interferer power and the lower noise levels do not):

   | Learned from SINR reports (true value) | Starting guess | Easy | Medium | Hard |
   |---|---|---|---|---|
   | User speed, deg per step | 1.0 ± 1.0 | 0.00 (0) | 0.80 (0.8) | 1.51 (1.5) |
   | User power, dB | 10 ± 3 | 10.0 (10) | 10.0 (10) | 10.0 (10) |
   | Interferer power, dB | 5 ± 5 | none | 5.1 (5) | 10.1 (10) |
   | Report noise, dB | 1.0 | 0.03 (0) | 0.61 (0.5) | 1.08 (1.0) |

2. **Infer the scene (every step).** A cloud of 2,000 hypotheses, each a complete scene (user position,
   direction, speed, interferer angles, powers), is re-weighted by how well it explains *all* reports
   so far. A sector-wide re-scan of single angles gets the cloud out of wrong explanations. Each
   hypothesis also carries its own guess of what is imperfect: phase errors of the eight elements, the
   strength of reflections and the report noise. So the agent works out during the episode how far
   its array model can be trusted.
3. **Plan the beam (every step).** The eight phases are chosen to maximise the expected reward over 128
   of those hypotheses, plus a small bonus for beams whose report will be informative. Nothing tells
   the agent to place nulls; they appear once it is sure enough where the interferers are. If the phase
   shifters have few bits, it plans only with phases they can set.

**What it is given:** the array geometry, the reward formula, the number of interferers, the ±60 deg
sector, the resolution of the phase shifters, and that a user moves steadily and turns around at the
sector edge. **What it is not given:**
any angle, the speed, the powers, the noise level, the array errors, or the reward during an episode
(which would leak the noise-free SINR).

### What is new here, and what is not

Both halves of the idea have been studied separately:

* Choosing beams from a Bayesian belief about the user's angle, without interferers:
  [Ronquillo and Javidi, 2021](https://arxiv.org/abs/2106.11281). Particle filters for beam tracking:
  [Chung and Kim, 2019](https://arxiv.org/abs/1907.08753).
* Learning beams that null interference with deep RL and no channel knowledge:
  [Zhang, Osman and Alkhateeb, 2022](https://arxiv.org/abs/2209.04509).

This project joins them: one belief over the moving user, the unknown interferers **and** the array's
own imperfections, inferred from a single noisy SINR value per step, with a learned world model, and
used to synthesise phase-only nulling beams within one 30-step episode. A short literature search did
not turn up earlier work with this combination, but it was not a systematic review, so this is not a
claim to be first.

---

## How the environment works

### Physics

* 8 elements spaced half a wavelength apart. Angles are measured from broadside (0 deg = straight
  ahead), positive to the right.
* The agent sets phases `p_n` (whole degrees). Weights are `w_n = exp(j p_n) / sqrt(8)`.
* Gain toward angle θ: `G(θ) = |Σ w_n · exp(j π n sin θ)|²`. A beam steered at the user gives the
  full array gain of 8 (9 dB).
* `SINR = P_user · G(θ_user) / (Σ P_i · G(θ_i) + 1)`, with powers relative to the noise. The user's
  power is 10 dB, so the best possible SINR is about 19 dB.
* To point the beam at angle θ: `p_n = -180 · n · sin(θ)` degrees.

### Tasks

| Task | User | Interferers | SINR reports | What it takes |
|---|---|---|---|---|
| `6g_beamformer_easy` | stationary | none | exact | find the user |
| `6g_beamformer_medium` | moves 0.8 deg per step | 1 at 5 dB | noise σ 0.5 dB | find and follow |
| `6g_beamformer_hard` | moves 1.5 deg per step | 2 at 10 dB | noise σ 1 dB | follow and null the interferers |

The user starts at a random angle between -50 and +50 deg and turns around at ±60 deg. Interferers
are placed at least 15 deg from every point of the user's path, so 15 dB is always reachable.

### Episode, reward and grade

| Element | Definition |
|---|---|
| Action | `set_phases_p1_p2_p3_p4_p5_p6_p7_p8` (whole degrees 0 to 359) or `steer_<angle>` (-90 to 90). A list of 8 phases also works through the API. |
| Observation | reported SINR (dB), step, target, user mobility, number of interferers, phases applied |
| Step order | phases applied, SINR measured, reward given, then the user moves |
| Reward | `clip((SINR − 10 dB) / (15 dB − 10 dB), 0, 1)`: 0 at what a single antenna gets, 1 at the 15 dB target |
| Episode | always 30 steps, so holding the beam on the user counts, not just finding it once |
| Score | mean reward over the episode, 0.0 to 1.0 |
| Success | SINR ≥ 15 dB on at least 8 of the last 10 steps |
| Invalid action | the previous beam stays, the step still counts, the error is in `info["last_action_error"]` |

The grade always uses the true SINR, even when the agent sees a noisy report.

---

## Agents

| Agent | How it works |
|---|---|
| Random phases | new random phases every step |
| Fixed broadside beam | all phases 0, beam straight ahead |
| Beam sweep, then hold | tries 13 beams from -60 to +60 deg, keeps the best |
| Sweep + dither tracking | the sweep, then probes ±3 deg around the beam and moves toward the stronger side, with a velocity estimate |
| Q-learning tracker (model-free RL) | tabular Q-learning. State: SINR band, whether SINR rose or fell, last move, pointing zone. Actions: move the beam by -16, -6, -2, 0, +2, +6 or +16 deg. 20,000 training episodes per task. |
| **Belief planner (model-based RL)** | learned world model, belief over the hidden scene, beam planned over that belief (see above). 360 training episodes per task. |
| Oracle | reads the hidden angles and applies the best phase-only beam (upper bound) |

Trained Q-tables and world models are in `models/`.

### LLM agent

`inference.py` runs an OpenAI-compatible LLM on the tasks and prints the OpenEnv hackathon log
format (`[START]`, `[STEP]`, `[END]` with score). The model gets the array geometry, the steering
formula and its last 8 commands with the SINR each one produced. Replies can contain extra text;
the command is extracted. Calls are retried with backoff, and the `[END]` line is always printed.

```bash
export HF_TOKEN=<your token>              # API_KEY also works
export MODEL_NAME=meta-llama/Meta-Llama-3-8B-Instruct   # optional
python inference.py --episodes 3          # writes per-episode CSV files to results/llm/
python inference.py --dry-run             # no LLM: a classical tracker plays, to check the setup
python inference.py --agent belief        # no LLM: the trained belief planner plays
```

LLM scores are not in the table above: they need a token and should be run over several seeds.

---

## API

| Method | Endpoint | Body | Purpose |
|---|---|---|---|
| GET | `/health` | | service status |
| GET | `/tasks` | | the three tasks and their settings |
| POST | `/reset` | `{"task_name": "6g_beamformer_hard", "seed": 7}` | start an episode (seed optional) |
| POST | `/step` | `{"episode_id": "...", "action": "steer_-20"}` or `{"episode_id": "...", "phases": [0, 45, 90, 135, 180, 225, 270, 315]}` | apply an action |
| GET | `/state/{episode_id}` | | current observation; score and success once done |

Interactive docs at `http://localhost:8000/docs`. Episodes expire after an hour; at most 256 are
kept at once.

---

## Getting started

```bash
git clone https://github.com/VENOMDANGER2004/5G-6G_BEAMFORMER_RL.git
cd 5G-6G_BEAMFORMER_RL
pip install -r requirements.txt

python inference.py --agent belief --task 6g_beamformer_hard   # watch the trained agent play

python train.py           # train both learning agents and compare all agents (about 25 minutes on 2 cores)
python train.py --quick   # the same in about 8 minutes, written to results/quick/
python stress_test.py     # altered worlds and ablations (about 35 minutes on 2 cores)
python visualization.py   # charts and beam-tracking GIFs in results/
pytest                    # tests
```

Server:

```bash
uvicorn server.app:app --port 8000          # or: python server/app.py

# or with Docker
docker build -t beamformer-env .
docker run --rm -p 8000:8000 beamformer-env

# the image also contains the trained agent
docker run --rm beamformer-env python inference.py --agent belief --task 6g_beamformer_hard --out ""
```

Try an episode:

```bash
curl -X POST localhost:8000/reset -H "Content-Type: application/json" -d '{"task_name": "6g_beamformer_medium", "seed": 1}'
curl -X POST localhost:8000/step  -H "Content-Type: application/json" -d '{"episode_id": "<episode_id>", "action": "steer_-20"}'
```

---

## Repository structure

| Path | Purpose |
|---|---|
| `beamformer/physics.py` | array gain, SINR, steering phases, best phase-only beam |
| `beamformer/env.py` | the environment, tasks, action parsing, reward and grade |
| `beamformer/agents.py` | baselines, Q-learning agent and trainer, oracle, evaluation |
| `beamformer/belief.py` | the belief over the hidden scene (resample-move particle filter) and the world model |
| `beamformer/planner.py` | chooses the eight phases from the belief |
| `beamformer/model_based.py` | the belief planner agent and world-model training |
| `beamformer/stress.py` | altered worlds for the stress test |
| `server/app.py` | FastAPI server |
| `inference.py` | LLM agent in the OpenEnv hackathon log format; can also run the trained agent |
| `train.py` | trains both learning agents and writes `models/` and `results/` |
| `stress_test.py` | altered worlds and ablations |
| `visualization.py` | charts and GIFs from the saved results |
| `website/` | the [live website](https://website-seven-chi-76.vercel.app) (Vite, React, Three.js), deployed on Vercel |
| `tests/` | physics, environment, belief, planner, API and log-format tests |
| `openenv.yaml`, `pyproject.toml`, `Dockerfile` | OpenEnv spec, packaging, container |
| `beamformer_env.py` | old import path, kept so existing code still works |

---

## Limitations and next steps

* **Simulation only.** The results come from this simulator, not from radio hardware or measured channels.
* **What still hurts.** Success on the hard task is 86 % with 10 deg rms phase errors, 91 % with
  reflections and 85 % with reports twice as noisy. Phase errors belong to the hardware, not to the
  episode, so learning them across episodes is the natural next step. Tracking the reflections as paths
  of their own, instead of as a disturbance, is another.
* **Scale.** One user, up to two interferers, and a linear array in one plane. More interferers need more
  hypotheses; a 2-D array adds elevation.
* **Learned planner.** A neural policy trained to imitate the belief planner could run much faster.
* **LLM results.** Run `inference.py` over several seeds and add the scores to the table.
