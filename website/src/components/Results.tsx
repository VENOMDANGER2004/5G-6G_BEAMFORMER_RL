import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { lazy, Suspense, useEffect, useRef } from "react";
import { NEW_AGENT, OLD_AGENT, stressRows, taskRows } from "@/lib/data";
import { useVisible } from "@/lib/useVisible";
import { reducedMotion } from "@/lib/utils";
import { Progress } from "./vendor/horizon/progress";
import { NumberTicker } from "./vendor/magicui/number-ticker";

const Shatter = lazy(() => import("./vendor/canvasui/Shatter/Shatter"));

const LAKES = [
  ["6g_beamformer_easy", "Calm lake"],
  ["6g_beamformer_medium", "One boat"],
  ["6g_beamformer_hard", "Two boats"],
] as const;
const task = (name: string, agent: string) => taskRows.find((r) => r.task === name && r.agent === agent)!.success_rate;
const stress = (world: string, agent: string) => stressRows.find((r) => r.world === world && r.agent === agent)!.success_rate;
const pc = (x: number) => `${Number((x * 100).toFixed(1))}%`;

const BROKEN: [world: string, name: string, detail: string][] = [
  ["phase_bits", "The letters can only use 16 different timings", "4-bit phase shifters"],
  ["speed", "The lantern is up to 30% faster or slower", "User speed off by up to 30%"],
  ["power", "The boats are louder or quieter than expected", "Interferer power off by up to 3 dB"],
  ["wander", "The lantern also wobbles off course", "Random motion, 0.5° per step"],
  ["multipath", "The signal echoes off the shore", "Two reflections, 10 dB down"],
  ["phase_error", "The letters’ timing is slightly wrong", "Uncalibrated array, 10° per element"],
  ["noise", "The numbers are twice as unreliable", "Twice the report noise"],
];

export function Results() {
  const root = useRef<HTMLElement>(null);
  const near = useVisible(root, "300px", true);
  const hard = task("6g_beamformer_hard", OLD_AGENT) * 100;

  useEffect(() => {
    if (reducedMotion()) return;
    const ctx = gsap.context(() => {
      for (const bar of gsap.utils.toArray<HTMLElement>(".lake-bar i, .progress-fill")) {
        gsap.from(bar, { scaleX: 0, duration: 1.1, ease: "power3.out", scrollTrigger: { trigger: bar, start: "top 92%", once: true } });
      }
    }, root);
    ScrollTrigger.refresh();
    return () => ctx.revert();
  }, []);

  const old = (
    <div className="old-agent">
      <p>The old agent could only point a beam. It never knew the boats were there.</p>
      <p className="big">{pc(hard / 100)}</p>
      <p>of its hard rounds were a success.</p>
    </div>
  );

  return (
    <section className="sheet-section results" id="results" aria-labelledby="results-title" ref={root}>
      <div className="section-head">
        <h2 id="results-title">Did it work?</h2>
        <p>Each agent played 200 test rounds on every lake, on rounds it had never trained on. A round is a success if the lantern is clear on at least 8 of the last 10 waves.</p>
      </div>
      <div className="versus">
        <div className="new-agent">
          <p>The new agent guesses where everyone is, then shapes its waves.</p>
          <p className="big">
            <NumberTicker value={task("6g_beamformer_hard", NEW_AGENT) * 100} />%
          </p>
          <p>of its hard rounds were a success.</p>
        </div>
        {near ? (
          <Suspense fallback={old}>
            <Shatter className="shatter" radius={0.55} strength={1} baseStrength={0.16} tileSize={92} lift={26} tilt={1.6} scatter={6} refraction={1.2} dispersion={0.15} shadow={0.5} gapColor={[0.043, 0.165, 0.208]}>
              {old}
            </Shatter>
          </Suspense>
        ) : (
          <div className="shatter">{old}</div>
        )}
      </div>
      <div className="lakes" role="table" aria-label="Success on each lake">
        <div className="lakes-key" role="row">
          <span role="columnheader">Lake</span>
          <span role="columnheader" className="key-new">
            New agent
          </span>
          <span role="columnheader" className="key-old">
            Old agent
          </span>
        </div>
        {LAKES.map(([id, name]) => (
          <div className="lake-row" role="row" key={id}>
            <span role="rowheader">{name}</span>
            {[NEW_AGENT, OLD_AGENT].map((a, i) => (
              <div className={i ? "lake-bar old" : "lake-bar"} role="cell" key={a}>
                <i style={{ transform: `scaleX(${task(id, a)})` }} />
                <b>{pc(task(id, a))}</b>
              </div>
            ))}
          </div>
        ))}
      </div>
      <p className="note">
        All of this happens in a simulation, not on radio hardware. The new agent needs about 45 ms of computing per wave, which is too slow for a real network as it stands.
      </p>

      <div className="broken">
        <div className="section-head">
          <h2>Then the lake was broken on purpose</h2>
          <p>Real antennas are never perfect. So the hard lake was spoiled in seven ways, 100 rounds each, without training anyone again.</p>
        </div>
        <div className="broken-rows">
          {BROKEN.map(([world, name, detail]) => (
            <div key={world}>
              <p>
                <strong>{name}</strong>
                <span>{detail}</span>
              </p>
              <b>{pc(stress(world, NEW_AGENT))}</b>
              <Progress value={stress(world, NEW_AGENT)} before={stress(world, OLD_AGENT)} label={`New agent ${pc(stress(world, NEW_AGENT))}, old agent ${pc(stress(world, OLD_AGENT))}`} />
            </div>
          ))}
        </div>
        <p className="note">The bar is the new agent’s success. The dark mark at the start of each bar is the old agent, at 1 to 5%.</p>
      </div>
    </section>
  );
}
