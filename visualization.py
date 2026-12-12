"""Figures from the saved results (run `python train.py` first).

    python visualization.py            # writes PNG and GIF files into results/
    python visualization.py --show     # also opens the charts in a window

Writes
    results/comparison.png              mean episode score of every agent on every task
    results/learning_curves.png         Q-learning training score, averaged over 500 episodes
    results/beam_tracking_<task>.gif    the beam the trained agent formed at each step of one test
                                        episode, drawn from the phases it actually sent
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


def comparison_chart() -> Path:
    rows = list(csv.DictReader(open(RESULTS / "results.csv")))
    agents = list(dict.fromkeys(r["agent"] for r in rows))
    tasks = list(TASKS)
    fig, ax = plt.subplots(figsize=(9, 5.2))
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
    data = list(csv.DictReader(open(RESULTS / "learning_curves.csv")))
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


def beam_gif(task: str) -> Path:
    rows = list(csv.DictReader(open(RESULTS / "episodes" / f"{task}.csv")))
    theta = np.linspace(-90, 90, 721)
    interferers = [float(a) for a in rows[0]["interferers_deg"].split()] if rows[0]["interferers_deg"] else []
    color = TASK_COLORS[TASKS[task].difficulty]

    fig = plt.figure(figsize=(6.2, 4.6))
    ax = fig.add_subplot(projection="polar")
    ax.set_theta_zero_location("N")
    ax.set_theta_direction(-1)
    ax.set_thetamin(-90)
    ax.set_thetamax(90)
    ax.set_ylim(0, 40)
    ax.set_yticks([10, 20, 30, 40], ["-20 dB", "-10", "0", "+10"], color=MUTED, fontsize=8)
    ax.tick_params(colors=MUTED, labelsize=8)
    (beam,) = ax.plot([], [], color=color, linewidth=2)
    fill = [None]
    (user,) = ax.plot([], [], marker="o", markersize=9, color=INK, linestyle="none", label="User")
    ax.plot(np.radians(interferers), [38] * len(interferers), marker="x", markersize=9, markeredgewidth=2.2,
            color="#ec4647", linestyle="none", label="Interferer")
    title = fig.suptitle("", x=0.03, y=0.97, ha="left", fontsize=11, color=INK)
    ax.legend(loc="lower left", bbox_to_anchor=(-0.08, -0.08), frameon=False, fontsize=9)

    def frame(i):
        r = rows[i]
        phases = [int(p) for p in r["phases"].split()]
        g = np.clip(db(array_gain(phases, theta)), -30, 10) + 30  # gain in dB, shifted to plot radius
        beam.set_data(np.radians(theta), g)
        if fill[0] is not None:
            fill[0].remove()
        fill[0] = ax.fill_between(np.radians(theta), 0, g, color=color, alpha=0.18)
        user.set_data([np.radians(float(r["user_deg"]))], [38])
        sinr = float(r["sinr_db"])
        mark = "at target" if sinr >= TARGET_SINR_DB else "below target"
        title.set_text(f"{TASKS[task].difficulty.capitalize()} task, trained agent. Step {r['step']}/{len(rows)}: "
                       f"SINR {sinr:.1f} dB, {mark}")
        return beam, user

    anim = FuncAnimation(fig, frame, frames=len(rows), interval=350, blit=False)
    out = RESULTS / f"beam_tracking_{task.split('_')[-1]}.gif"
    anim.save(out, writer=PillowWriter(fps=3), dpi=80)
    plt.close(fig)
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--show", action="store_true", help="open the charts in a window as well")
    args = ap.parse_args()
    if not (RESULTS / "results.csv").exists():
        raise SystemExit("results/results.csv not found. Run `python train.py` first.")
    for path in (comparison_chart(), learning_curves(),
                 beam_gif("6g_beamformer_medium"), beam_gif("6g_beamformer_hard")):
        print("wrote", path.relative_to(ROOT))
    if args.show:
        plt.show()


if __name__ == "__main__":
    main()
