import { useEffect, useRef, useState } from "react";
import type drawing from "@/assets/machine.json";
import { loadBelief, story } from "@/lib/data";
import { useVisible } from "@/lib/useVisible";
import { clamp } from "@/lib/utils";

type Drawing = typeof drawing;
const RODS = 40;

/** How the guesses are spread, as rod heights from 0 to 1. The square root keeps small groups visible. */
function heights(guesses: Uint8Array): number[] {
  const bins = new Array<number>(RODS).fill(0);
  for (const g of guesses) bins[clamp(Math.floor((g / 241) * RODS), 0, RODS - 1)]++;
  return bins.map((n) => Math.min(1, Math.sqrt(n / guesses.length) * 1.1));
}

/** The agent as a machine. Every moving part follows the recorded run. */
export function Machine() {
  const box = useRef<HTMLDivElement>(null);
  const near = useVisible(box, "600px", true);
  const [art, setArt] = useState<Drawing | null>(null);
  const [belief, setBelief] = useState<Uint8Array[][] | null>(null);
  const [wave, setWave] = useState(1);

  useEffect(() => {
    if (!near) return;
    import("@/assets/machine.json").then((m) => setArt(m.default));
    loadBelief().then(setBelief).catch(() => undefined);
  }, [near]);

  useEffect(() => {
    const root = box.current;
    if (!root || !art) return;
    const step = story.steps[wave - 1];
    const { centre, m, span } = art.dial;
    const turn = clamp((step.report + 25) / 45, 0, 1) * span;
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
    // Turn the needle in the plane of the bench: M * rotation * M^-1.
    const [ax, ay, bx, by] = m;
    const det = ax * by - bx * ay;
    const p = [ax * cos + bx * sin, ay * cos + by * sin, -ax * sin + bx * cos, -ay * sin + by * cos];
    const q = [(p[0] * by - p[2] * ay) / det, (p[1] * by - p[3] * ay) / det, (p[2] * ax - p[0] * bx) / det, (p[3] * ax - p[1] * bx) / det];
    const e = centre[0] - q[0] * centre[0] - q[2] * centre[1];
    const f = centre[1] - q[1] * centre[0] - q[3] * centre[1];
    root.querySelector(".m-needle")?.setAttribute("transform", `matrix(${q.map((v) => v.toFixed(4)).join(" ")} ${e.toFixed(2)} ${f.toFixed(2)})`);
    root.querySelectorAll<SVGGElement>(".m-slide").forEach((g, i) => {
      const t = step.phases[i] / 360;
      g.style.transform = `translate(${art.slide[0] * t}px, ${art.slide[1] * t}px)`;
    });
    if (!belief) return;
    ["a", "b", "c"].forEach((name, column) => {
      const h = heights(belief[wave][column]);
      root.querySelectorAll<SVGGElement>(`.m-rod-${name}`).forEach((g, i) => {
        g.style.transform = `translateY(${(1 - h[i]) * art.rod}px)`;
      });
    });
  }, [art, belief, wave]);

  const step = story.steps[wave - 1];
  return (
    <section className="sheet-section machine" id="agent" aria-labelledby="agent-title">
      <div className="section-head">
        <h2 id="agent-title">If the agent were a machine</h2>
        <p>It is only a program, but this is what it does after every wave. Drag through the recorded run and watch the parts move.</p>
      </div>
      <div className="machine-art" ref={box} dangerouslySetInnerHTML={art ? { __html: art.svg } : undefined} />
      <div className="machine-tools">
        <label htmlFor="machine-wave">Wave {wave} of 30</label>
        <input id="machine-wave" type="range" min={1} max={30} value={wave} onChange={(e) => setWave(Number(e.target.value))} />
      </div>
      <ol className="machine-steps">
        <li>
          <h3>Read one number</h3>
          <p>
            The gauge shows the report: {step.report.toFixed(1)} dB. It isn’t exact, and it is all the agent ever gets.
          </p>
        </li>
        <li>
          <h3>Weigh 2,000 guesses</h3>
          <p>Each rod is a direction. The higher it stands, the more guesses are there: gold for the lantern, pink for the boats.</p>
        </li>
        <li>
          <h3>Set eight timings</h3>
          <p>Eight slides, one per letter. The agent picks the setting that does best on average over its guesses, and sends the next wave.</p>
        </li>
      </ol>
    </section>
  );
}
