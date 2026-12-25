"""Figures from the saved results (run `python train.py` and `python stress_test.py` first).

    python visualization.py            # writes PNG and GIF files into results/
    python visualization.py --show     # also opens the charts in a window

Writes
    results/comparison.png              mean episode score of every agent on every task
    results/learning_curves.png         Q-learning training score, averaged over 500 episodes
    results/stress.png                  scores in altered worlds (needs results/stress.csv)
    results/beam_tracking_<task>.gif    the beam the belief planner formed at each step of one test
                                        episode, drawn from the phases it actually sent, and where
                                        it believed the user and the interferers to be
"""

from __future__ import annotations

import argparse
import csv
from pathlib import Path

import matplotlib

if __name__ == "__main__":
    _show = "--show" in __import__("sys").argv
    if not _show:
        matplotlib.use("Agg")  # no window needed; works in Docker, CI and on servers
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
from matplotlib.animation import FuncAnimation, PillowWriter  # noqa: E402

from beamformer.env import TARGET_SINR_DB, TASKS  # noqa: E402
from beamformer.physics import array_gain, db  # noqa: E402

ROOT = Path(__file__).resolve().parent
RESULTS = ROOT / "results"
# Fixed categorical order (one hue per task), validated for colour-blind separation.
TASK_COLORS = {"easy": "#257de0", "medium": "#f47230", "hard": "#00b894"}
INK, MUTED, GRID = "#1f2328", "#59636e", "#d8dee4"


def _style(ax):
    for side in ("top", "right"):
        ax.spines[side].set_visible(False)
    for side in ("left", "bottom"):
        ax.spines[side].set_color(GRID)
    ax.tick_params(colors=MUTED, labelsize=10)
    ax.grid(color=GRID, linewidth=0.6)
    ax.set_axisbelow(True)


def _read(path: Path) -> list:
    with open(path, newline="") as f:
        return list(csv.DictReader(f))


def comparison_chart() -> Path:
    rows = _read(RESULTS / "results.csv")
    agents = list(dict.fromkeys(r["agent"] for r in rows))
    tasks = list(TASKS)
    fig, ax = plt.subplots(figsize=(9, 6))
    h = 0.26
    y = np.arange(len(agents))[::-1]
    for k, task in enumerate(tasks):
        level = TASKS[task].difficulty
        vals = [float(next(r for r in rows if r["agent"] == a and r["task"] == task)["score_mean"]) for a in agents]
        bars = ax.barh(y + (1 - k) * h, vals, height=h - 0.04, color=TASK_COLORS[level], label=level.capitalize())
        for b, v in zip(bars, vals):
            ax.text(v + 0.01, b.get_y() + b.get_height() / 2, f"{v:.2f}", va="center", fontsize=8, color=MUTED)
    ax.set_yticks(y, agents, color=INK)
    ax.set_xlim(0, 1.12)
    n = rows[0].get("episodes", "")
    ax.set_xlabel(f"Mean episode score (0 to 1){f', {n} held-out episodes' if n else ''}", color=MUTED)
    ax.legend(frameon=False, loc="lower left", bbox_to_anchor=(0, 1.0), ncol=3, fontsize=9)
    ax.set_title("Score by agent and task", loc="left", color=INK, fontsize=13, pad=26)
    _style(ax)
    ax.grid(axis="y", visible=False)
    fig.tight_layout()
    out = RESULTS / "comparison.png"
    fig.savefig(out, dpi=150)
    return out


def learning_curves(window: int = 500) -> Path:
    data = _read(RESULTS / "learning_curves.csv")
    fig, ax = plt.subplots(figsize=(9, 4.6))
    for task in TASKS:
        level = TASKS[task].difficulty
        s = np.array([float(r[task]) for r in data])
        avg = np.convolve(s, np.ones(window) / window, mode="valid")
        x = np.arange(window, len(s) + 1)
        ax.plot(x, avg, color=TASK_COLORS[level], linewidth=2)
        ax.text(x[-1] + len(s) * 0.01, avg[-1], f"{level.capitalize()} {avg[-1]:.2f}", va="center",
                color=INK, fontsize=10)
    ax.set_xlim(0, len(data) * 1.14)
    ax.set_ylim(0, 1)
    ax.set_xlabel("Training episode", color=MUTED)
    ax.set_ylabel(f"Episode score, mean of last {window}", color=MUTED)
    ax.set_title("Q-learning beam tracker: training progress", loc="left", color=INK, fontsize=13)
    _style(ax)
    fig.tight_layout()
    out = RESULTS / "learning_curves.png"
    fig.savefig(out, dpi=150)
    return out


def stress_chart() -> Path:
    """One row per altered world; one marker per agent, so the gaps between agents can be read."""
    rows = _read(RESULTS / "stress.csv")
    worlds = list(dict.fromkeys(r["world"] for r in rows))
    text = {r["world"]: r["description"] for r in rows}
    agents = list(dict.fromkeys(r["agent"] for r in rows))
    styles = [("#a5afb9", "s"), (MUTED, "D"), ("#8fbdf0", "v"), ("#257de0", "o")]  # grey baselines, one accent
    y = np.arange(len(worlds))[::-1]
    fig, ax = plt.subplots(figsize=(9.5, 5.2))
    for agent, (color, marker) in zip(agents, styles):
        got = [next(r for r in rows if r["world"] == w and r["agent"] == agent) for w in worlds]
        x = [float(r["score_mean"]) for r in got]
        ax.errorbar(x, y, xerr=[float(r["score_ci95"]) for r in got], fmt=marker, markersize=8, color=color,
                    ecolor=color, elinewidth=1.5, label=agent)
        if agent == agents[-1]:
            for v, r, yy in zip(x, got, y):
                ax.text(v + float(r["score_ci95"]) + 0.012, yy, f"{v:.2f}", va="center", fontsize=9, color=INK)
    ax.set_yticks(y, [text[w] for w in worlds], color=INK)
    ax.set_xlim(0, 1.05)
    ax.set_xlabel(f"Mean episode score, 95 % interval, {rows[0]['episodes']} held-out episodes", color=MUTED)
    _style(ax)
    fig.subplots_adjust(left=0.45, right=0.97, top=0.84, bottom=0.12)
    fig.text(0.02, 0.94, "Hard task in altered worlds, agents not retrained", color=INK, fontsize=13)
    fig.legend(frameon=False, loc="upper left", bbox_to_anchor=(0.01, 0.93), ncol=4, fontsize=8.5, handletextpad=0.3,
               columnspacing=1.2)
    out = RESULTS / "stress.png"
    fig.savefig(out, dpi=150)
    return out


def beam_gif(task: str) -> Path:
    rows = _read(RESULTS / "episodes" / f"{task}.csv")
    theta = np.linspace(-90, 90, 721)
    interferers = [float(a) for a in rows[0]["interferers_deg"].split()]
    n_int = len(interferers)
    blue, red = "#257de0", "#ec4647"

    fig = plt.figure(figsize=(6.6, 4.5))
    ax = fig.add_axes((0.02, -0.02, 0.96, 1.04), projection="polar")
    ax.set_theta_zero_location("N")
    ax.set_theta_direction(-1)
    ax.set_thetamin(-90)
    ax.set_thetamax(90)
    ax.set_ylim(0, 48)
    ax.set_yticks([10, 20, 30, 40], ["-20 dB", "-10", "0", "+10"], color=MUTED, fontsize=8)
    ax.tick_params(colors=MUTED, labelsize=8)
    ax.grid(color=GRID, linewidth=0.6)
    (beam,) = ax.plot([], [], color=INK, linewidth=2, label="Beam gain")
    # Where the agent believes the user and the interferers are: arcs from the 5th to 95th percentile.
    (user_arc,) = ax.plot([], [], color=blue, linewidth=7, alpha=0.35, solid_capstyle="round",
                         label="Believed user position")
    inter_arcs = [ax.plot([], [], color=red, linewidth=7, alpha=0.35, solid_capstyle="round",
                          label="Believed interferer position" if k == 0 else None)[0] for k in range(n_int)]
    (user,) = ax.plot([], [], marker="o", markersize=9, color=blue, linestyle="none", label="True user")
    if n_int:
        ax.plot(np.radians(interferers), [44] * n_int, marker="x", markersize=9, markeredgewidth=2.2,
                color=red, linestyle="none", label="True interferer")
    fill = [None]
    title = fig.text(0.03, 0.94, "", fontsize=11, color=INK)
    ax.legend(loc="upper center", bbox_to_anchor=(0.5, 0.17), frameon=False, fontsize=9, ncol=2)

    def arc(line, lo, hi, radius):
        t = np.linspace(lo, max(hi, lo + 0.5), 40)
        line.set_data(np.radians(t), np.full(40, radius))

    def frame(i):
        r = rows[i]
        g = np.clip(db(array_gain([int(p) for p in r["phases"].split()], theta)), -30, 10) + 30
        beam.set_data(np.radians(theta), g)
        if fill[0] is not None:
            fill[0].remove()
        fill[0] = ax.fill_between(np.radians(theta), 0, g, color=INK, alpha=0.08, linewidth=0)
        user.set_data([np.radians(float(r["user_deg"]))], [44])
        lo, _, hi = map(float, r["belief_user_p5_p50_p95"].split())
        arc(user_arc, lo, hi, 44)
        for line, part in zip(inter_arcs, r["belief_interferers_p5_p50_p95"].split("|")):
            lo, _, hi = map(float, part.split())
            arc(line, lo, hi, 44)
        sinr = float(r["sinr_db"])
        mark = "at target" if sinr >= TARGET_SINR_DB else "below target"
        title.set_text(f"{TASKS[task].difficulty.capitalize()} task, step {r['step']} of {len(rows)}: "
                       f"SINR {sinr:.1f} dB, {mark}")
        return beam, user

    anim = FuncAnimation(fig, frame, frames=len(rows), interval=400, blit=False)
    out = RESULTS / f"beam_tracking_{task.split('_')[-1]}.gif"
    anim.save(out, writer=PillowWriter(fps=2.5), dpi=80)
    plt.close(fig)
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--show", action="store_true", help="open the charts in a window as well")
    args = ap.parse_args()
    if not (RESULTS / "results.csv").exists():
        raise SystemExit("results/results.csv not found. Run `python train.py` first.")
    jobs = [comparison_chart, learning_curves, lambda: beam_gif("6g_beamformer_medium"),
            lambda: beam_gif("6g_beamformer_hard")]
    if (RESULTS / "stress.csv").exists():
        jobs.append(stress_chart)
    else:
        print("results/stress.csv not found, skipping stress.png. Run `python stress_test.py` for it.")
    for job in jobs:
        print("wrote", job().relative_to(ROOT))
    if args.show:
        plt.show()


if __name__ == "__main__":
    main()
