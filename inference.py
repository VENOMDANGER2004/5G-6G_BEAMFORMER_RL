import os
import time  # NEW: Required for pacing API requests
from openai import OpenAI
from beamformer_env import BeamformerEnv

API_BASE_URL = "https://router.huggingface.co/v1"
MODEL_NAME = "meta-llama/Meta-Llama-3-8B-Instruct"

HF_TOKEN = os.getenv("HF_TOKEN")

if not HF_TOKEN:
    raise ValueError("HF_TOKEN environment variable is required.")

client = OpenAI(base_url=API_BASE_URL, api_key=HF_TOKEN)


def run_task(task_name):
    env = BeamformerEnv(task_name=task_name)
    obs = env.reset()

    print(f"[START] task={task_name} env=telecom_array model={MODEL_NAME}", flush=True)

    done, rewards_history = False, []

    # FIX 1: Add a hard cap of 20 steps to prevent infinite loops from draining tokens
    MAX_STEPS = 20

    while not done and env.step_count < MAX_STEPS:
        system_instruction = (
            "You are a low-level 6G antenna controller API. "
            "Your ONLY purpose is to output phase shift commands to maximize SINR to 15.0. "
            "You must output EXACTLY one line in this format: set_phases_0_45_90_135_180_225_270_315 "
            "where the numbers are your chosen integer phase angles. "
            "CRITICAL: Do not provide explanations. Do not talk. Do not use markdown."
        )

        user_input = f"SINR: {obs.sinr}. Mobility: {obs.user_velocity}. Output command:"

        try:
            res = client.chat.completions.create(
                model=MODEL_NAME,
                messages=[
                    {"role": "system", "content": system_instruction},
                    {"role": "user", "content": user_input}
                ],
                temperature=0.1,
                max_tokens=30
            )
            action = res.choices[0].message.content.strip()
        except Exception as e:
            action = f"api_error: {str(e)}"

        obs, reward, done, info = env.step(action)
        rewards_history.append(f"{reward:.2f}")

        print(
            f"[STEP] step={env.step_count} action={action} reward={reward:.2f} done={'true' if done else 'false'} error={info['last_action_error']}",
            flush=True)

        # FIX 2: Pause for 2 seconds to prevent Hugging Face from blocking your token
        time.sleep(5)

        # Even if it didn't finish, we record the final reward score as the baseline
    success = "true" if reward >= 1.0 else "false"
    print(f"[END] success={success} steps={env.step_count} rewards={','.join(rewards_history)}", flush=True)
    import csv
    with open(f"{task_name}_results.csv", "w", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["Step", "Reward"])
        for i, r in enumerate(rewards_history):
            writer.writerow([i + 1, r])


if __name__ == "__main__":
    for t in ["6g_beamformer_easy", "6g_beamformer_medium", "6g_beamformer_hard"]:
        run_task(t)