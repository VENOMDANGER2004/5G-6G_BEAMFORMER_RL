# 6G Beamformer RL Environment

An OpenEnv-style reinforcement learning environment in which an agent steers an **8-element antenna
array** by setting its phase shifts. The user's **SINR** (signal to interference plus noise ratio)
is computed from those phases with array physics, so the agent has to point the beam at a user it
cannot see, follow it as it moves, and, on the hard task, shape the beam around interferers.

The repository includes the environment, a FastAPI server, Docker image, five baseline agents, a
**Q-learning agent trained from reward alone**, an LLM agent script in the OpenEnv hackathon log
format, and tests.

**Author:** Vaibhav Sharma (B.E. ECE, CS Minor, Thapar Institute of Engineering & Technology)

![Trained agent tracking a moving user on the medium task](results/beam_tracking_medium.gif)

---

## Results

Mean episode score (0 to 1) and, in brackets, success rate, over 200 held-out episodes per task
(seeds never used in training). Produced by `python train.py`.

| Agent | Easy | Medium | Hard |
|---|---|---|---|
| Random phases | 0.19 (0 %) | 0.04 (0 %) | 0.00 (0 %) |
| Fixed broadside beam | 0.18 (14 %) | 0.17 (7 %) | 0.11 (1 %) |
| Beam sweep, then hold | 0.64 (100 %) | 0.27 (6 %) | 0.12 (2 %) |
| Sweep + dither tracking | 0.64 (100 %) | 0.59 (88 %) | 0.27 (1 %) |
| **Q-learning tracker (RL)** | **0.92 (98 %)** | **0.81 (86 %)** | **0.60 (4 %)** |
| Oracle (knows the true angles) | 1.00 (100 %) | 1.00 (100 %) | 1.00 (100 %) |

* The **Q-learning tracker** learns where to move the beam from the SINR reports alone. It beats
  every baseline on score, because it finds the user faster than a full sweep and follows it as it
  moves.
* The **hard task is not solved yet.** Because of its two strong interferers, a beam pointed exactly
  at the user reaches 15 dB on only 43 % of steps; the beam also has to place nulls on the
  interferers. The oracle shows this is always possible with phase-only weights. No agent here
  does it without knowing the angles; that is the next step (see below).

![Scores by agent and task](results/comparison.png)
![Q-learning training progress](results/learning_curves.png)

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
| Q-learning tracker (RL) | tabular Q-learning. State: SINR band, whether SINR rose or fell, last move, pointing zone. Actions: move the beam by -16, -6, -2, 0, +2, +6 or +16 deg. 20,000 training episodes per task. |
| Oracle | reads the hidden angles and applies the best phase-only beam (upper bound) |

Trained Q-tables are in `models/`.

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

python train.py           # train the Q-learning agent and compare all agents (about 3 minutes)
python visualization.py   # charts and beam-tracking GIFs in results/
pytest                    # tests
```

Server:

```bash
uvicorn server.app:app --port 8000          # or: python server/app.py

# or with Docker
docker build -t beamformer-env .
docker run -p 8000:8000 beamformer-env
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
| `server/app.py` | FastAPI server |
| `inference.py` | LLM agent in the OpenEnv hackathon log format |
| `train.py` | trains the Q-learning agent and writes `results/` |
| `visualization.py` | charts and GIFs from the saved results |
| `tests/` | physics, environment, API and log-format tests |
| `openenv.yaml`, `pyproject.toml`, `Dockerfile` | OpenEnv spec, packaging, container |
| `beamformer_env.py` | old import path, kept so existing code still works |

---

## Limitations and next steps

* **Interference nulling.** The hard task needs a beam shaped around the interferers, learned from
  SINR feedback alone. Candidates: per-element phase perturbation (SPSA), or a policy-gradient agent
  (PPO) acting on all 8 phases.
* **Deep RL.** The Q-learning agent works on a small hand-made state. A neural agent (DQN or PPO)
  through a Gymnasium wrapper could use the full SINR history.
* **Channel model.** Line of sight only, one user, a linear array in one plane. Multipath, fading and
  a 2-D array (azimuth and elevation) would make it closer to a real 6G cell.
* **LLM results.** Run `inference.py` over several seeds and add the scores to the table.
