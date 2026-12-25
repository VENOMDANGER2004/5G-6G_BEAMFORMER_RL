import { AnimatePresence, motion } from "motion/react";
import { type PointerEvent as ReactPointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Episode, game, type Level } from "@/lib/data";
import { gaussian, type Interferer, reward, rng, shape, sinr, steer, userAt } from "@/lib/physics";
import { input, onFrame, shots, stage } from "@/lib/stage";
import { clamp, inWords } from "@/lib/utils";
import { WaveSlider } from "./vendor/beui/wave-slider";

const WAVES = 12;
const LEVELS: { id: Level; name: string; hint: string; boatDb: number }[] = [
  { id: "easy", name: "Calm lake", hint: "The lantern floats still and there are no boats. Find it.", boatDb: 0 },
  { id: "medium", name: "One boat", hint: "The lantern drifts, and one boat makes noise. Put the Calm pin where you think the boat is.", boatDb: 5 },
  { id: "hard", name: "Two boats", hint: "The lantern drifts fast between two loud boats. This is the lake the old agent failed on.", boatDb: 10 },
];

interface Sent {
  aim: number;
  report: number;
  truth: number;
  reward: number;
}

const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / Math.max(1, x.length);
const percent = (x: number) => `${Math.round(x * 100)}%`;

export function Game() {
  const [level, setLevel] = useState<Level>("easy");
  const [round, setRound] = useState(0);
  const [aim, setAim] = useState(0);
  const [calm, setCalm] = useState<number[]>([-40, 40]);
  const [sent, setSent] = useState<Sent[]>([]);
  const lake: Episode = game[level][round % game[level].length];
  const setup = LEVELS.find((l) => l.id === level)!;
  const boats = lake.interferers.length;
  const over = sent.length >= WAVES;
  const root = useRef<HTMLElement>(null);
  const marks = useRef<HTMLDivElement>(null);
  const random = useMemo(() => rng(lake.seed * 7 + boats), [lake, boats]);

  const pins = useMemo<Interferer[]>(() => calm.slice(0, boats).map((a) => [a, setup.boatDb]), [calm, boats, setup]);
  const phases = useMemo(() => (pins.length ? shape(aim, pins) : steer(aim)), [aim, pins]);

  const live = useRef({ phases, aim, calm, sent, over, lake, boats });
  live.current = { phases, aim, calm, sent, over, lake, boats };

  const restart = useCallback((next: Level, r: number) => {
    setLevel(next);
    setRound(r);
    setSent([]);
    setAim(0);
    setCalm(next === "medium" ? [40, 40] : [-40, 40]);
  }, []);

  const send = () => {
    if (over) return;
    const k = sent.length;
    const truth = sinr(phases, userAt(lake.start, lake.direction, lake.speed, k), lake.interferers);
    const report = truth + (lake.noise ? lake.noise * gaussian(random) : 0);
    setSent([...sent, { aim, report, truth, reward: reward(truth) }]);
  };

  // While the game is on screen, the lake shows the player's waves.
  useEffect(
    () =>
      onFrame((view) => {
        const el = root.current;
        const layer = marks.current;
        if (!el || !layer) return;
        const on = stage.owner === "play";
        const box = el.getBoundingClientRect();
        layer.style.opacity = on && box.top < innerHeight * 0.25 && box.bottom > innerHeight * 0.75 ? "1" : "0";
        layer.style.visibility = on ? "visible" : "hidden";
        if (!on) return;
        const now = live.current;
        input.shot = shots().play;
        input.pointer = false;
        input.active.fill(1);
        input.phases = now.phases;
        input.flies = 0;
        input.crest = 1;
        input.lantern = now.over ? 1 : 0;
        input.lanternAngle = userAt(now.lake.start, now.lake.direction, now.lake.speed, WAVES - 1);
        input.boats = now.over && now.boats ? 1 : 0;
        input.boatAngles = now.lake.interferers.map(([a]) => a);
        for (const node of layer.querySelectorAll<HTMLElement>("[data-angle]")) {
          const p = view.project(Number(node.dataset.angle), Number(node.dataset.radius ?? 20));
          node.style.transform = `translate(-50%, -50%) translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`;
        }
      }),
    [],
  );

  const drag = (set: (angle: number) => void) => ({
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => e.currentTarget.setPointerCapture(e.pointerId),
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
      const angle = stage.lake?.angleAt(e.clientX, e.clientY);
      if (angle !== null && angle !== undefined) set(Math.round(angle));
    },
  });
  const moveCalm = (i: number) => (a: number) => setCalm((c) => c.map((v, k) => (k === i ? a : v)));
  const spoken = (v: number) => (v === 0 ? "straight ahead" : `${Math.abs(v)} degrees ${v < 0 ? "left" : "right"}`);

  const last = sent.at(-1);
  const mine = mean(sent.map((s) => s.reward));
  const agent = lake.steps.slice(0, WAVES).map((s) => s.reward);

  return (
    <section className="play" id="play" ref={root} aria-labelledby="play-title">
      <div className="play-stage">
        <div className="play-panel">
          <h2 id="play-title">Your turn to find it</h2>
          <div className="switch" role="group" aria-label="Choose a lake">
            {LEVELS.map((l) => (
              <button key={l.id} type="button" aria-pressed={level === l.id} onClick={() => restart(l.id, 0)}>
                {l.name}
              </button>
            ))}
          </div>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={over ? "over" : "on"} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>
              {over ? (
                <div className="play-result" aria-live="polite">
                  <p>
                    You heard the lantern clearly for <strong>{percent(mine)}</strong> of the round. The agent, on the same lake, managed <strong>{percent(mean(agent))}</strong>.
                  </p>
                  <div className="duel" aria-hidden="true">
                    {[sent.map((s) => s.reward), agent].map((row, r) => (
                      <div key={r}>
                        <span>{r ? "Agent" : "You"}</span>
                        {row.map((v, i) => (
                          <i key={i} style={{ transform: `scaleY(${Math.max(0.05, v)})` }} data-full={v >= 1} />
                        ))}
                      </div>
                    ))}
                  </div>
                  <div className="actions">
                    <button className="button" type="button" onClick={() => restart(level, round + 1)}>
                      Play another round
                    </button>
                    {level !== "hard" && (
                      <button className="link" type="button" onClick={() => restart(level === "easy" ? "medium" : "hard", 0)}>
                        Try a harder lake
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="play-controls">
                  <p className="play-hint">
                    {last ? (
                      <>
                        Wave {sent.length} came back at <strong>{last.report.toFixed(1)} dB</strong>: {inWords(last.report).toLowerCase()}.
                      </>
                    ) : (
                      <>{setup.hint} The goal is 15 dB.</>
                    )}
                  </p>
                  <div className="play-sliders">
                    <label>
                      <span>Aim</span>
                      <WaveSlider aria-label="Aim the beam" min={-60} max={60} value={aim} formatValueText={spoken} onValueChange={setAim} />
                    </label>
                    {calm.slice(0, boats).map((v, i) => (
                      <label key={i} className="calm">
                        <span>{boats > 1 ? `Calm ${i + 1}` : "Calm"}</span>
                        <WaveSlider aria-label={`Calm the water, pin ${i + 1}`} min={-60} max={60} value={v} formatValueText={spoken} onValueChange={moveCalm(i)} />
                      </label>
                    ))}
                  </div>
                  <button className="button send" type="button" onClick={send}>
                    Send wave {sent.length + 1} of {WAVES}
                  </button>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
      <div className="marks" ref={marks}>
        {sent.map((s, i) => (
          <span
            key={`${round}-${i}`}
            className="mark"
            data-angle={s.aim}
            data-radius={over ? 23 : 17.5 - (sent.length - 1 - i) * 1.15}
            style={{ opacity: over ? 0 : clamp(1 - (sent.length - 1 - i) * 0.09, 0.15, 1) }}
            data-level={s.report >= 15 ? "clear" : s.report >= 10 ? "muffled" : "lost"}
          >
            {s.report.toFixed(0)}
          </span>
        ))}
        {!over && (
          <>
            <button type="button" tabIndex={-1} className="pin aim" data-angle={aim} {...drag(setAim)}>
              Aim
            </button>
            {calm.slice(0, boats).map((v, i) => (
              <button key={i} type="button" tabIndex={-1} className="pin calm" data-angle={v} data-radius={22} {...drag(moveCalm(i))}>
                Calm
              </button>
            ))}
          </>
        )}
      </div>
    </section>
  );
}
