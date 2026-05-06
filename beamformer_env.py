import numpy as np
from pydantic import BaseModel, Field
from typing import List, Tuple, Dict, Any


# [span_3](start_span)RULE: Typed Observation, Action, and Reward models using Pydantic[span_3](end_span)
class BeamformerAction(BaseModel):
    phases: List[int] = Field(..., min_length=8, max_length=8)


class BeamformerObservation(BaseModel):
    sinr: float = Field(..., description="Signal-to-Interference-plus-Noise Ratio")
    user_velocity: str = Field(..., description="Mobility profile of the user")


class BeamformerEnv:
    def __init__(self, task_name: str = "6g_beamformer_easy"):
        self.task_name = task_name
        self.max_steps = 25
        self.step_count = 0
        self.target_sinr = 15.0  # Objective threshold
        self.current_sinr = 0.0

        # [span_4](start_span)RULE: Minimum of three tasks with increasing difficulty[span_4](end_span)
        if "easy" in task_name:
            self.user_velocity, self.difficulty = "stationary", 1.0
        elif "medium" in task_name:
            self.user_velocity, self.difficulty = "slow", 0.7
        else:
            self.user_velocity, self.difficulty = "fast", 0.4

    def reset(self) -> BeamformerObservation:
        self.step_count = 0
        self.current_sinr = np.random.uniform(0.5, 1.5)
        return self.state()

    def state(self) -> BeamformerObservation:
        return BeamformerObservation(
            sinr=round(self.current_sinr, 2),
            user_velocity=self.user_velocity
        )

    # [span_5](start_span)RULE: step(action) returns (observation, reward, done, info)[span_5](end_span)
    def step(self, action_str: str) -> Tuple[BeamformerObservation, float, bool, Dict[str, Any]]:
        self.step_count += 1
        error_msg = "null"
        try:
            # Parse and validate using Pydantic
            parts = action_str.replace("set_phases_", "").split("_")
            action = BeamformerAction(phases=[int(p) for p in parts])
            # [span_6](start_span)Simulation: incremental progress toward objective[span_6](end_span)
            self.current_sinr += np.random.uniform(1.0, 3.5) * self.difficulty
        except Exception as e:
            error_msg = str(e)

        # [span_7](start_span)RULE: Programmatic grader assigns score between 0.0 and 1.0[span_7](end_span)
        reward = round(min(self.current_sinr / self.target_sinr, 1.0), 2)
        done = bool(self.step_count >= self.max_steps or reward >= 1.0)

        return self.state(), reward, done, {"last_action_error": error_msg}

    def calculate_reward(self, sinr_achieved):
        # Rule 3: Must assign a score between 0.0 and 1.0
        # Rule 4: Reward incremental progress toward the objective

        target = 15.0  # Our goal SINR

        # Deterministic normalization
        score = min(sinr_achieved / target, 1.0)

        # Rule 4: Penalize undesirable behaviors (like taking too many steps)
        # We subtract a small 'step penalty' to encourage efficiency
        step_penalty = self.step_count * 0.01

        final_reward = max(score - step_penalty, 0.0)
        return round(final_reward, 2)