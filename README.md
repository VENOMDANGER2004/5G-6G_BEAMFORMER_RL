# 6G Beamformer RL Environment

An OpenEnv-style reinforcement learning environment in which an agent steers an **8-element antenna array** by setting phase shifts, with the goal of raising a mobile user's **SINR** (Signal-to-Interference-plus-Noise Ratio) to **15 dB**. The environment has three difficulty levels, is served through a **FastAPI** HTTP API, runs in **Docker**, and was evaluated with an **LLM agent (Llama 3 8B Instruct)**.

**Author:** Vaibhav Sharma (B.E. ECE, CS Minor, Thapar Institute of Engineering & Technology)

---

## Highlights

- **Typed environment:** Pydantic models for actions (exactly 8 phase angles) and observations (SINR and user mobility).
- **Three tasks with increasing difficulty:** stationary, slow-moving and fast-moving users.
- **Programmatic grader:** reward between 0.0 and 1.0, measured as progress toward the 15 dB SINR target.
- **HTTP API:** `/reset`, `/step` and `/state` endpoints, with several episodes able to run at once.
- **Containerised:** a single Docker image runs the API on port 8000.
- **LLM agent baseline:** Llama 3 8B Instruct (through the Hugging Face router) reached the SINR target on all three tasks.

---

## Environment Design

| Element | Definition |
|---------|------------|
| Action | Command string `set_phases_p1_p2_p3_p4_p5_p6_p7_p8`: 8 integer phase angles |
| Observation | `sinr` (current SINR) and `user_velocity` (stationary, slow or fast) |
| Reward | `min(SINR / 15, 1.0)`, rounded to 2 decimals |
| Episode end | Reward reaches 1.0, or 25 steps |
| Invalid action | No SINR gain; the parsing error is returned in `info["last_action_error"]` |

### Tasks

| Task | User mobility | Difficulty factor |
|------|---------------|-------------------|
| `6g_beamformer_easy` | Stationary | 1.0 |
| `6g_beamformer_medium` | Slow | 0.7 |
| `6g_beamformer_hard` | Fast | 0.4 |

Each episode starts with an SINR between 0.5 and 1.5 dB. Every valid phase command raises the SINR by a random amount between 1.0 and 3.5 dB, multiplied by the task's difficulty factor, so harder tasks need more steps.

---

## Results (LLM Agent)

Llama 3 8B Instruct, prompted to output one phase command per step:

| Task | Steps to reach reward 1.0 |
|------|---------------------------|
| Easy | 7 |
| Medium | 11 |
| Hard | 19 |

Step-by-step rewards are saved in `6g_beamformer_*_results.csv`. `visualization.py` turns them into an animated dashboard of learning curves and the 8-element array's beam pattern.

![Easy task results](6g_beamformer_easy_graph.png)

---

## Architecture

```
LLM agent (inference.py) ──► BeamformerEnv (beamformer_env.py) ──► rewards ──► *_results.csv ──► visualization.py
                                     ▲
HTTP clients ──► FastAPI server (server/app.py) ──┘    /reset  /step  /state  /tasks  /health
                         │
                     Docker image (port 8000)
```

---

## API Endpoints

| Method | Endpoint | Body | Purpose |
|--------|----------|------|---------|
| GET | `/health` | – | Service status |
| GET | `/tasks` | – | List the three tasks |
| POST | `/reset` | `{"task_name": "6g_beamformer_easy"}` | Start an episode; returns `episode_id` and the first observation |
| POST | `/step` | `{"episode_id": "...", "phases": [0, 45, 90, 135, 180, 225, 270, 315]}` | Apply an action; returns observation, reward, done and info |
| GET | `/state/{episode_id}` | – | Current observation and step count |

`/step` also accepts the command string instead of a list: `{"episode_id": "...", "action": "set_phases_0_45_90_135_180_225_270_315"}`.

Interactive API docs: `http://localhost:8000/docs`

---

## Tech Stack

Python · NumPy · Pydantic · FastAPI · Uvicorn · Docker · OpenEnv · OpenAI-compatible client (Hugging Face router, Llama 3 8B Instruct) · pandas · Matplotlib

---

## Repository Structure

| File | Purpose |
|------|---------|
| `beamformer_env.py` | Environment: action and observation models, `reset()`, `step()`, `state()` and the grader |
| `server/app.py` | FastAPI server exposing the environment over HTTP |
| `inference.py` | LLM agent that plays all three tasks and saves results to CSV |
| `visualization.py` | Animated dashboard of rewards and the beam pattern |
| `openenv.yaml` | OpenEnv environment and task definitions |
| `pyproject.toml` | Project metadata and the `server` command |
| `Dockerfile` | Container image for the API server |
| `requirements.txt` | Python dependencies |
| `6g_beamformer_*_results.csv`, `6g_beamformer_easy_graph.png` | Saved results |

---

## Getting Started

### Run the API with Docker

```bash
git clone https://github.com/VENOMDANGER2004/5G-6G_BEAMFORMER_RL.git
cd 5G-6G_BEAMFORMER_RL
docker build -t beamformer-env .
docker run -p 8000:8000 beamformer-env
```

Then open `http://localhost:8000/docs`.

### Run the API locally

```bash
pip install -r requirements.txt
python server/app.py          # or: uvicorn server.app:app --reload
```

### Try an episode

```bash
curl -X POST http://localhost:8000/reset -H "Content-Type: application/json" -d '{"task_name": "6g_beamformer_hard"}'
curl -X POST http://localhost:8000/step  -H "Content-Type: application/json" -d '{"episode_id": "<episode_id>", "phases": [0, 45, 90, 135, 180, 225, 270, 315]}'
```

### Run the LLM agent

```bash
export HF_TOKEN=<your Hugging Face token>
python inference.py           # plays easy, medium and hard; writes the results CSV files
python visualization.py       # opens the animated results dashboard
```

---

## Limitations and Next Steps

- The current simulation rewards any valid 8-phase command with a random SINR gain; it does not yet calculate how the chosen phase values shape the beam. The next step is to compute SINR from the array factor of the chosen phases, so the agent has to learn the right steering angles.
- The 25-step limit and the difficulty factors are fixed; user movement during an episode could be added for the medium and hard tasks.
