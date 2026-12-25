import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { blend, type ShotName } from "@/lake/shots";
import { story } from "@/lib/data";
import { N, steer } from "@/lib/physics";
import { input, onFrame, shots, stage } from "@/lib/stage";
import { clamp, inWords, mix, reducedMotion, smooth } from "@/lib/utils";
import { WaveSlider } from "./vendor/beui/wave-slider";

gsap.registerPlugin(ScrollTrigger);

/** The wave the last scene stops at. */
const STILL = 30;
const HALF = STILL - 1;
const degrees = story.interferers.map(([a]) => a);
const pointOnly = Math.round((story.steps.filter((s) => s.point < 15).length / story.steps.length) * 100);

interface Beat {
  id: ShotName;
  title?: string;
  height: number;
  body: ReactNode;
}

/** Scroll position to scene. Every number the lake shows in here comes from the recorded run. */
function direct(beat: number, q: number, t: number, clock: number, aim: number, shaped: boolean): number {
  const order: ShotName[] = ["hero", "one", "eight", "someone", "noise", "guesses", "lifts", "still"];
  const s = shots();
  const next = Math.min(beat + 1, order.length - 1);
  const e = smooth(t);
  input.shot = blend(s[order[beat]], s[order[next]], e);
  const at = beat + e; // 0 hero ... 7 still water
  const near = (from: number, to = from + 1) => clamp((at - from) / (to - from), 0, 1);

  // How many letters are sending.
  const single = near(0.25, 0.9) * (1 - near(1.15, 1.9));
  for (let i = 0; i < N; i++) input.active[i] = mix(1, i === 3 ? 2.4 : 0, single);

  let wave = 0;
  if (beat >= 5) wave = beat === 5 ? Math.round(mix(0, 5, q)) : beat === 6 ? Math.round(mix(5, 30, q)) : STILL;
  if (beat === 4 && t > 0.5) wave = 0;
  const step = story.steps[clamp(wave - 1, 0, 29)];

  input.pointer = at < 0.4 && matchMedia("(hover: hover)").matches;
  if (at < 1.5) input.phases = steer(at < 0.5 ? 22 * Math.sin(clock * 0.35) - 8 : 0);
  else if (at < 2.6) input.phases = steer(aim);
  else if (at < 3.6) input.phases = steer(26 * Math.sin(clock * 0.4));
  else if (beat < 5) input.phases = steer(story.start);
  else input.phases = beat === 7 && !shaped ? steer(step.user) : step.phases;

  input.lantern = near(2.3, 2.9);
  input.lanternAngle = wave ? step.user : story.start;
  input.boats = near(3.3, 3.8);
  input.boatAngles = degrees;
  input.flies = near(4.2, 4.8) * (1 - near(6.35, 6.8));
  input.spread = clamp((wave ? step.spread : 34) / 20, 0, 1);
  input.crest = Math.max(0.35 * near(0.3, 1) * (1 - near(2.4, 3)), 0.3 * near(4.5, 5), near(6.3, 7));
  stage.lake?.setWave(wave);
  return wave;
}

export function Story() {
  const root = useRef<HTMLElement>(null);
  const [aim, setAim] = useState(-24);
  const [touched, setTouched] = useState(false);
  const [shaped, setShaped] = useState(true);
  const [wave, setWave] = useState(0);
  const [hud, setHud] = useState(false);
  const live = useRef({ aim: -24, touched: false, shaped: true });
  live.current = { aim, touched, shaped };

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const beats = [...el.querySelectorAll<HTMLElement>(".beat")];
    let tops: number[] = [];
    let ends: number[] = [];
    let vh = innerHeight;
    const measure = () => {
      vh = innerHeight;
      tops = beats.map((b) => b.getBoundingClientRect().top + scrollY);
      ends = beats.map((b, i) => tops[i] + b.offsetHeight);
    };
    measure();
    const trigger = ScrollTrigger.create({ trigger: el, start: "top top", end: "bottom top", onRefresh: measure });

    // Captions clear as they arrive and dissolve as they leave.
    const quick = reducedMotion();
    const captions = gsap.context(() => {
      for (const c of gsap.utils.toArray<HTMLElement>(".caption")) {
        gsap.fromTo(c, { opacity: 0, y: quick ? 0 : 36 }, { opacity: 1, y: 0, ease: "none", scrollTrigger: { trigger: c.closest(".beat"), start: "top 62%", end: "top 18%", scrub: true } });
        gsap.fromTo(c, { opacity: 1 }, { opacity: 0, ease: "none", immediateRender: false, scrollTrigger: { trigger: c.closest(".beat"), start: "bottom 88%", end: "bottom 62%", scrub: true } });
      }
    }, el);

    let shown = -1;
    let tone = "";
    const start = performance.now();
    const stop = onFrame((lake) => {
      const y = scrollY;
      const last = beats.length - 1;
      lake.visible = y < ends[last] + (document.getElementById("play")?.offsetHeight ?? 0);
      if (y > ends[last] - vh * 0.35) {
        if (stage.owner !== "play") {
          stage.owner = "play";
          setHud(false);
        }
        if (tone !== "night") document.documentElement.dataset.tone = tone = "night";
        return;
      }
      stage.owner = "story";
      let i = beats.findIndex((_, k) => y < ends[k] - 1);
      if (i < 0) i = last;
      const hold = Math.max(1, ends[i] - vh - tops[i]);
      const q = clamp((y - tops[i]) / hold, 0, 1);
      const t = i === last ? 0 : clamp((y - (ends[i] - vh)) / vh, 0, 1);
      const { aim: a, touched: hand, shaped: sh } = live.current;
      const w = direct(i, q, t, (performance.now() - start) / 1000, hand ? a : mix(0, -24, i === 1 ? 0 : clamp(q * 1.6, 0, 1)), sh);
      if (w !== shown) setWave((shown = w));
      setHud(i + t > 4.6 && i + t < 6.6);
      const now = input.shot.mood > 0.4 ? "night" : "day";
      if (now !== tone) document.documentElement.dataset.tone = tone = now;
    });
    return () => {
      stop();
      trigger.kill();
      captions.revert();
    };
  }, []);

  const step = story.steps[clamp(wave - 1, 0, 29)];
  const still = story.steps[HALF];

  const beats: Beat[] = [
    {
      id: "one",
      title: "One letter makes rings",
      height: 170,
      body: <p>A single antenna sends its signal everywhere at once, like a stone dropped in a pond. Most of it goes where nobody is listening.</p>,
    },
    {
      id: "eight",
      title: "Eight letters make a beam",
      height: 220,
      body: (
        <>
          <p>Let each letter start a moment after its neighbour. The waves add up in one direction and cancel out in the others. Nothing turns. Only the timing changes.</p>
          <div className="control">
            <span id="steer-label">Steer it</span>
            <WaveSlider
              aria-label="Steer the beam"
              min={-50}
              max={50}
              value={aim}
              formatValueText={(v) => `${Math.abs(v)} degrees ${v < 0 ? "left" : "right"}`}
              onValueChange={(v) => {
                setTouched(true);
                setAim(v);
              }}
            />
          </div>
        </>
      ),
    },
    {
      id: "someone",
      title: "Someone is out there",
      height: 170,
      body: <p>The lantern is a person with a phone. The letters can’t see where they are. After every wave, one number comes back: how clearly the lantern was heard.</p>,
    },
    {
      id: "noise",
      title: "And the lake is noisy",
      height: 170,
      body: <p>Two motorboats drown the lantern out. In real life they are other transmitters on the same frequency. Nobody tells the letters where the boats are either.</p>,
    },
    {
      id: "guesses",
      title: "So it makes 2,000 guesses",
      height: 260,
      body: <p>Each golden firefly is one guess about where the lantern is. The pink ones are guesses about the boats. Guesses that explain the numbers so far stay. The others move.</p>,
    },
    {
      id: "lifts",
      title: "Wave by wave, the fog lifts",
      height: 340,
      body: (
        <p>
          This is a real recorded run, replayed as you scroll. The lantern drifts the whole time, and the guesses follow it. After {wave || 1} {wave === 1 ? "wave" : "waves"} they agree to within
          about {Math.max(1, Math.round(step.spread))}°.
        </p>
      ),
    },
    {
      id: "still",
      title: "Still water",
      height: 240,
      body: (
        <>
          <p>
            Pointing at the lantern isn’t enough. The boats would still win on {pointOnly}% of the waves in this run. So the letters also calm the water around the boats. Where the water is still, the
            letters are deaf, and the noise can’t reach them.
          </p>
          <div className="switch" role="group" aria-label="How the letters send">
            <button type="button" aria-pressed={!shaped} onClick={() => setShaped(false)}>
              Just point
            </button>
            <button type="button" aria-pressed={shaped} onClick={() => setShaped(true)}>
              Point and calm
            </button>
          </div>
          <p className="readout" aria-live="polite">
            <strong>{(shaped ? still.sinr : still.point).toFixed(1)} dB</strong> {inWords(shaped ? still.sinr : still.point)}
            {shaped ? ". The goal is 15." : ". Not enough: the goal is 15."}
          </p>
        </>
      ),
    },
  ];

  return (
    <section id="story" ref={root} aria-label="The story">
      <div className="beat hero" id="top" style={{ height: "150svh" }}>
        <div className="hero-copy">
          <h1>
            <span className="sr-only">Beamform. </span>
            An antenna that finds a phone it can’t see
          </h1>
          <p>Eight letters stand in a foggy lake. Each one is a small antenna, and together they are a 6G beamformer.</p>
          <div className="actions">
            <a className="button" href="#one">
              Watch the story
            </a>
            <a className="link" href="#in-real-life">
              See it in real life
            </a>
          </div>
        </div>
      </div>
      {beats.map((b) => (
        <div className="beat" id={b.id} key={b.id} style={{ height: `${b.height}svh` }}>
          <div className="caption" data-shade={["noise", "guesses", "lifts", "still"].includes(b.id)}>
            <h2>{b.title}</h2>
            {b.body}
          </div>
        </div>
      ))}
      <div className="hud" data-on={hud} aria-hidden="true">
        <span>{wave ? `Wave ${wave} of 30` : "Before the first wave"}</span>
        <strong>{wave ? `${step.sinr.toFixed(1)} dB` : "No idea yet"}</strong>
        <span>{wave ? inWords(step.sinr) : "2,000 guesses, all over the lake"}</span>
        <div className="meter">
          <i style={{ transform: `scaleX(${wave ? clamp((step.sinr + 5) / 25, 0.01, 1) : 0})` }} />
          <b />
        </div>
      </div>
    </section>
  );
}
