import re
from types import SimpleNamespace

import inference

START = re.compile(r"^\[START\] task=\S+ env=telecom_array model=\S+$")
STEP = re.compile(r"^\[STEP\] step=\d+ action=\S+ reward=\d\.\d\d done=(true|false) error=.+$")
END = re.compile(r"^\[END\] success=(true|false) steps=\d+ score=\d\.\d{3} rewards=(\d\.\d\d,)*\d\.\d\d$")


class FakeClient:
    """Stands in for the OpenAI client: replies with chatty text, then fails once."""

    def __init__(self):
        self.calls = 0
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self.create))

    def create(self, **kwargs):
        self.calls += 1
        if self.calls == 3:
            raise RuntimeError("429 rate limited")
        text = "Sure, here you go: steer_-20" if self.calls % 2 else "set_phases_0_45_90_135_180_225_270_315"
        return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=text))])


def test_log_format_with_llm(capsys, monkeypatch):
    monkeypatch.setattr(inference.time, "sleep", lambda s: None)
    policy = inference.LLMPolicy(FakeClient(), "fake-model", retries=2)
    inference.run_episode("6g_beamformer_medium", policy, "fake-model", seed=1, out_dir=None)
    lines = capsys.readouterr().out.strip().splitlines()
    assert START.match(lines[0])
    assert all(STEP.match(line) for line in lines[1:-1]), lines[1:4]
    assert END.match(lines[-1])
    assert len(lines) == 32


def test_end_line_printed_even_on_crash(capsys):
    def broken_policy(obs, history):
        raise KeyboardInterrupt

    try:
        inference.run_episode("6g_beamformer_easy", broken_policy, "m", seed=1, out_dir=None)
    except KeyboardInterrupt:
        pass
    out = capsys.readouterr().out.strip().splitlines()
    assert out[-1].startswith("[END] success=false steps=0 score=0.000")


def test_dry_run_policy(capsys):
    inference.run_episode("6g_beamformer_easy", inference.TrackerPolicy(), "dry", seed=3, out_dir=None)
    assert END.match(capsys.readouterr().out.strip().splitlines()[-1])


def test_belief_planner_plays_through_the_public_interface(capsys):
    from beamformer.model_based import BeliefPlanner

    task = "6g_beamformer_easy"
    score = inference.run_episode(task, inference.TrackerPolicy(BeliefPlanner.for_task(task)), "belief", seed=3, out_dir=None)
    assert score > 0.9
    assert END.match(capsys.readouterr().out.strip().splitlines()[-1])
