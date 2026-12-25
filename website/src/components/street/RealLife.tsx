import { ArrowLeft, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { type PointerEvent as ReactPointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { db, sinr, shape, steer } from "@/lib/physics";
import { stage } from "@/lib/stage";
import { cover } from "@/lib/useVisible";
import { clamp, file, inWords, reducedMotion } from "@/lib/utils";
import { Call } from "@/street/call";
import type { Street, StreetInput, View } from "@/street/Street";
import { WaveSlider } from "../vendor/beui/wave-slider";
import { AndroidFrame } from "../vendor/magicui/android-frame";
import { type Mode, STEPS } from "./steps";

/** How far he can walk to either side, in metres. */
const END = 12.5;
const MODES: [Mode, string][] = [
  ["single", "One antenna"],
  ["point", "Beam"],
  ["calm", "Beam and quiet"],
];

interface Props {
  /** Where the view opens from, in pixels. */
  origin: [number, number];
  onClose: () => void;
}

export default function RealLife({ origin, onClose }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  const tags = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const panel = useRef<HTMLElement>(null);
  const [progress, setProgress] = useState(0.08);
  const [ready, setReady] = useState(false);
  const [flat, setFlat] = useState(false);
  const [at, setAt] = useState(0);
  const step = STEPS[at];
  const [mode, setMode] = useState<Mode>(step.mode);
  const [view, setView] = useState<View>(step.view);
  const [x, setX] = useState(step.x);
  const [touched, setTouched] = useState(false);

  // The street module brings the two other people along; until then the page only needs their angles.
  const [scene, setScene] = useState<typeof import("@/street/Street") | null>(null);
  const others = useMemo(() => (step.others && scene ? scene.OTHERS : []), [step, scene]);
  /** Where he really is while he walks to x. The beam and the numbers follow this. */
  const [here, setHere] = useState(step.x);
  const angle = scene ? scene.angleAt(here) : 0;
  const phases = useMemo(() => (mode === "calm" && others.length ? shape(angle, others) : steer(angle)), [angle, others, mode]);
  const single = db(10 / (1 + others.length * 10));
  const signal = mode === "single" ? single : sinr(phases, angle, others);
  const more = Math.log2(1 + 10 ** (signal / 10)) / Math.log2(1 + 10 ** (single / 10));

  const input = useRef<StreetInput>({ view: "face", see: 0, force: 1, single: false, phases, others: false, report: 0, open: 0, covered: 0.42, target: 0 });
  const live = useRef({ street: null as Street | null, call: null as Call | null, stroll: false, here });
  live.current.here = here;
  live.current.stroll = step.tool === "walk" && !touched;
  Object.assign(input.current, {
    view,
    see: step.see,
    force: view === "report" ? 0.3 : view === "beam" && innerWidth / innerHeight < 0.8 ? 0.6 : 1,
    single: mode === "single",
    phases,
    others: step.others,
    report: view === "report" ? 1 : 0,
    open: view === "panel" ? 1 : 0,
    target: x,
  });
  if (live.current.call) live.current.call.signal = step.see ? signal : 19;

  const go = useCallback((to: number) => {
    const s = STEPS[to];
    setAt(to);
    setMode(s.mode);
    setView(s.view);
    setX(s.x);
    setTouched(false);
    live.current.call?.play();
  }, []);

  // Everything below stops while the street is open.
  useEffect(() => {
    const lake = stage.lake;
    if (lake) lake.covered = true;
    cover(true);
    const before = document.activeElement as HTMLElement | null;
    const below = [...document.querySelectorAll<HTMLElement>(".header, main, .footer, .skip")];
    for (const el of below) el.inert = true;
    document.documentElement.style.overflow = "hidden";
    title.current?.focus({ preventScroll: true });
    const escape = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", escape);
    return () => {
      if (lake) lake.covered = false;
      cover(false);
      for (const el of below) el.inert = false;
      document.documentElement.style.overflow = "";
      removeEventListener("keydown", escape);
      before?.focus({ preventScroll: true });
    };
  }, [onClose]);

  useEffect(() => {
    let gone = false;
    const calm = reducedMotion();
    const call = new Call(calm);
    live.current.call = call;
    screen.current?.append(call.canvas);
    let street: Street | null = null;
    let last = performance.now();
    let told = 0;
    (async () => {
      const [module, { CanvasTexture, SRGBColorSpace }] = await Promise.all([import("@/street/Street"), import("three")]);
      if (gone || !canvas.current) return;
      setScene(module);
      setProgress(0.3);
      const texture = new CanvasTexture(call.canvas);
      texture.colorSpace = SRGBColorSpace;
      street = new module.Street(canvas.current, input.current, texture, calm);
      await street.load((share) => !gone && setProgress(0.3 + 0.6 * share));
      if (gone) return street.destroy();
      live.current.street = street;
      call.onDraw = () => {
        texture.needsUpdate = true;
      };
      street.onFrame = (s) => {
        const now = performance.now();
        call.update(Math.min(0.1, (now - last) / 1000));
        last = now;
        if (now - told > 90 && Math.abs(s.x - live.current.here) > 0.03) {
          told = now;
          setHere(+s.x.toFixed(2));
        }
        // Until somebody takes over, he strolls a little by himself.
        if (live.current.stroll && !calm) setX(+(3.6 * Math.sin((now / 1000) * 0.32) + 0.4).toFixed(2));
        // On a wide screen the text stands on the left; no label may lie under it.
        const beside = innerWidth / innerHeight < 0.8 ? -1e4 : (panel.current?.getBoundingClientRect().right ?? 0) + 20;
        for (const node of tags.current?.children ?? []) {
          const el = node as HTMLElement;
          const [px, py, pz] = el.dataset.at!.split(",").map(Number);
          const p = s.project(el.dataset.man === undefined ? px : s.x, py, pz);
          // Labels stop at the edge of the screen instead of leaving it.
          const half = el.offsetWidth / 2 + 8;
          el.style.transform = `translate(-50%, -100%) translate(${clamp(p.x, half, innerWidth - half).toFixed(1)}px, ${Math.max(p.y, 100).toFixed(1)}px)`;
          el.style.visibility = p.ahead && p.x > beside ? "visible" : "hidden";
        }
      };
      street.start();
      setProgress(1);
      setTimeout(() => !gone && setReady(true), calm ? 0 : 450);
    })().catch(() => {
      if (gone) return;
      setFlat(true);
      setReady(true);
    });
    return () => {
      gone = true;
      call.stop();
      live.current.street?.destroy();
      live.current.street = null;
    };
  }, []);

  // The phone on the page sits on top of the panel, however tall that is.
  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    const tall = new ResizeObserver(() => {
      root.current?.style.setProperty("--panel", `${el.offsetHeight}px`);
      input.current.covered = clamp(el.offsetHeight / innerHeight, 0.2, 0.66);
    });
    tall.observe(el);
    return () => tall.disconnect();
  }, []);

  // Dragging anywhere on the picture walks him along.
  const grab = useRef<{ from: number; x: number } | null>(null);
  const canWalk = step.tool === "walk" || step.tool === "free";
  const drag = {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      live.current.call?.play();
      if (!canWalk || !live.current.street) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      grab.current = { from: e.clientX, x: live.current.street.x };
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      const street = live.current.street;
      if (!grab.current || !street || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
      if (Math.abs(e.clientX - grab.current.from) < 3) return;
      setTouched(true);
      setX(clamp(+(grab.current.x + (e.clientX - grab.current.from) * street.metresPerPixel).toFixed(2), -END, END));
    },
    onPointerUp: () => {
      grab.current = null;
    },
  };

  const last = at === STEPS.length - 1;
  const [ox, oy] = origin;
  const quick = reducedMotion();
  const walk = (
    <label className="street-walk">
      <span>Walk him</span>
      <WaveSlider
        aria-label="Walk him along the street"
        min={-END * 10}
        max={END * 10}
        // At street level the camera looks at the antenna, so left and right swap.
        value={Math.round(x * (view === "above" ? 10 : -10))}
        formatValueText={() => `${Math.abs(x).toFixed(0)} metres to the ${x < 0 ? "left" : "right"} of the antenna`}
        onValueChange={(v) => {
          setTouched(true);
          setX((view === "above" ? v : -v) / 10);
        }}
      />
    </label>
  );

  return (
    <motion.div
      className="street"
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-labelledby="street-title"
      data-view={view}
      data-drag={canWalk}
      data-tool={step.tool}
      initial={quick ? { opacity: 0 } : { clipPath: `circle(0px at ${ox}px ${oy}px)` }}
      animate={quick ? { opacity: 1 } : { clipPath: `circle(${Math.hypot(Math.max(ox, innerWidth - ox), Math.max(oy, innerHeight - oy)) + 20}px at ${ox}px ${oy}px)`, transitionEnd: { clipPath: "none" } }}
      exit={{ opacity: 0 }}
      transition={{ duration: quick ? 0.2 : 0.75, ease: [0.65, 0, 0.2, 1] }}
    >
      {flat ? <img className="street-picture" src={file(`img/street-${step.see ? "beam" : "plain"}-${innerWidth / innerHeight < 0.8 ? "tall" : "wide"}.webp`)} alt="" /> : <canvas ref={canvas} className="street-picture" aria-hidden="true" {...drag} />}

      <div className="street-tags" ref={tags} aria-hidden="true" data-on={ready && !flat && step.see > 0 && view !== "panel"}>
        {view !== "panel" && <span data-at="0,8.1,0">{view === "above" ? "Antenna" : "5G antenna"}</span>}
        {view !== "report" && (
          <span data-at="0,2.05,-13.9" data-man="">
            His phone
          </span>
        )}
        {step.others &&
          scene?.OTHERS.map(([a], i) => (
            <span key={a} className="pink" data-at={`${Math.tan((a * Math.PI) / 180) * (i ? 16.1 : 16.2)},2.05,${i ? -16.1 : -16.2}`}>
              Another call
            </span>
          ))}
      </div>

      <header className="street-top">
        <p>In real life</p>
        <button type="button" onClick={onClose}>
          <X size={18} aria-hidden="true" />
          Back to the lake
        </button>
      </header>

      <div className="street-phone" data-on={ready && view !== "panel"}>
        <div className="street-call" ref={screen}>
          <AndroidFrame className="street-frame" />
        </div>
        {step.see > 0 && (
          <p aria-live="off">
            <strong>{signal.toFixed(0)} dB</strong>
            <span>{inWords(signal)}</span>
          </p>
        )}
      </div>

      <section className="street-panel" ref={panel}>
        <ol className="street-steps" aria-label="Steps">
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <button type="button" aria-current={i === at ? "step" : undefined} aria-label={`Step ${i + 1}: ${s.title}`} onClick={() => go(i)} />
            </li>
          ))}
        </ol>
        <div aria-live="polite">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={at} className="street-text" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}>
            <h2 id="street-title" ref={title} tabIndex={-1}>
              {step.title}
            </h2>
            <p>{step.text}</p>
          </motion.div>
        </AnimatePresence>
        </div>
        {step.tool === "walk" && walk}
        {step.tool === "calm" && (
          <div className="switch" role="group" aria-label="What the antenna does">
            <button type="button" aria-pressed={mode === "point"} onClick={() => setMode("point")}>
              Just point
            </button>
            <button type="button" aria-pressed={mode === "calm"} onClick={() => setMode("calm")}>
              Point and go quiet
            </button>
          </div>
        )}
        {step.tool === "free" && (
          <>
            {walk}
            <div className="switch" role="group" aria-label="What the antenna does">
              {MODES.map(([id, name]) => (
                <button key={id} type="button" aria-pressed={mode === id} onClick={() => setMode(id)}>
                  {name}
                </button>
              ))}
            </div>
            <p className="street-more" aria-live="polite">
              {mode === "single" ? "One antenna, sending and hearing in every direction." : more >= 1.05 ? `Room for ${more >= 3 ? Math.round(more) : more.toFixed(1)} times the data of one antenna.` : "No better than one antenna here."}{" "}
              <button type="button" className="street-look" onClick={() => setView(view === "above" ? "beam" : "above")}>
                {view === "above" ? "Go down to the street" : "See it from above"}
              </button>
            </p>
          </>
        )}
        <div className="street-nav">
          {at > 0 && (
            <button type="button" className="street-back" onClick={() => go(at - 1)}>
              <ArrowLeft size={18} aria-hidden="true" />
              <span className="sr-only">Previous step</span>
            </button>
          )}
          <button type="button" className="button" onClick={() => go(last ? 0 : at + 1)}>
            {step.next}
          </button>
        </div>
        {(at === 1 || at === 4) && (
          <p className="street-note">
            {at === 1
              ? "Not to scale: real 5G waves are a few centimetres long, and most antennas hang further away."
              : "5G antennas already form beams, often by picking from a list of ready-made ones. The agent in this project shapes its own, which is one idea for 6G."}
          </p>
        )}
      </section>

      <AnimatePresence>
        {!ready && (
          <motion.div className="loader street-loader" role="status" aria-label="Loading the street" exit={{ opacity: 0 }} transition={{ duration: 0.6 }}>
            <div className="loader-row">
              {Array.from({ length: 8 }, (_, i) => (
                <span className="loader-bar" key={i}>
                  <i style={{ transform: `scaleY(${progress})`, transitionDelay: `${i * 45}ms` }} />
                </span>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
