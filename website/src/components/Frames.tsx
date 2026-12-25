import { lazy, type PointerEvent as ReactPointerEvent, Suspense, useEffect, useRef, useState } from "react";
import { sheetUniforms } from "@/lib/contact-sheet";
import { story } from "@/lib/data";
import { useVisible } from "@/lib/useVisible";
import { clamp, file, inWords, reducedMotion } from "@/lib/utils";

const FlutedGlass = lazy(() => import("@paper-design/shaders-react").then((m) => ({ default: m.FlutedGlass })));

const gridFor = (): [number, number] => (innerWidth < 720 ? [3, 10] : [6, 5]);

/** The recorded run as a sheet of film. vgpu draws it live with WebGPU; elsewhere the same shader, run in Node, is a picture. */
export function Frames() {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const near = useVisible(box, "400px", true);
  const visible = useVisible(box);
  const [grid, setGrid] = useState<[number, number]>(gridFor);
  const [chosen, setChosen] = useState(2);
  const [live, setLive] = useState(false);
  const now = useRef({ chosen, visible });
  now.current = { chosen, visible };

  useEffect(() => {
    const change = () => setGrid((g) => (gridFor()[0] === g[0] ? g : gridFor()));
    addEventListener("resize", change);
    return () => removeEventListener("resize", change);
  }, []);

  useEffect(() => {
    if (!near || !canvas.current || !("gpu" in navigator)) return;
    let stop: (() => void) | undefined;
    let gone = false;
    (async () => {
      const [{ clock, effect, frameLoop, init, surface }, { default: shader }] = await Promise.all([import("vgpu"), import("@/shaders/contact-sheet.wgsl")]);
      const gpu = await init();
      if (gone || !canvas.current) return gpu.dispose();
      const screen = surface(gpu, canvas.current, { dpr: [1, 1.5] });
      // Any trouble with the graphics card puts the picture back.
      gpu.onError(() => setLive(false));
      const calm = reducedMotion();
      const time = clock(gpu);
      const uniforms = () => sheetUniforms(story, [screen.size[0], screen.size[1]], grid, calm ? 0.4 : time.time, now.current.chosen);
      const sheet = effect(gpu, shader, { set: uniforms() });
      const loop = frameLoop(gpu, (frame) => {
        if (!now.current.visible) return;
        sheet.set({ sheet: uniforms().sheet });
        frame.pass(screen, sheet);
      });
      stop = () => {
        loop.stop();
        gpu.dispose();
      };
      if (gone) stop();
      else setLive(true);
    })().catch(() => setLive(false));
    return () => {
      gone = true;
      stop?.();
      setLive(false);
    };
  }, [near, grid]);

  const at = (e: ReactPointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = Math.floor(((e.clientX - r.left) / r.width) * grid[0]);
    const y = Math.floor(((e.clientY - r.top) / r.height) * grid[1]);
    setChosen(clamp(y * grid[0] + x, 0, 29));
  };
  const step = story.steps[chosen];
  // How blurred the agent's view was: the spread of its guesses before this wave was sent.
  const doubt = clamp((chosen ? story.steps[chosen - 1].spread : 34) / 14, 0, 1);

  return (
    <section className="sheet-section frames" id="run" aria-labelledby="run-title">
      <div className="section-head">
        <h2 id="run-title">One whole run, frame by frame</h2>
        <p>Thirty waves from a test run, seen from above. Two misses, three near misses, and then the beam stays on the lantern and clear of both boats until the end.</p>
      </div>
      <div className="sheet-film" ref={box} style={{ aspectRatio: `${grid[0] * 4} / ${grid[1] * 3}` }} onPointerMove={(e) => e.pointerType === "mouse" && at(e)} onPointerDown={at}>
        <img src={file(`img/contact-sheet-${grid[0] === 3 ? "tall" : "wide"}.webp`)} alt="Thirty small pictures of the lake from above. The beam first points at a boat, then at the wrong shore, then finds the lantern and follows it." loading="lazy" style={{ opacity: live ? 0 : 1 }} />
        <canvas ref={canvas} key={grid.join()} aria-hidden="true" style={{ opacity: live ? 1 : 0 }} />
        {!live && <i className="film-mark" style={{ width: `${100 / grid[0]}%`, height: `${100 / grid[1]}%`, transform: `translate(${(chosen % grid[0]) * 100}%, ${Math.floor(chosen / grid[0]) * 100}%)` }} />}
      </div>
      <div className="frame-detail">
        <div className="glass">
          {near && (
            <Suspense fallback={null}>
            <FlutedGlass
              image={file("img/lake-view.webp")}
              style={{ width: "100%", height: "100%" }}
              fit="cover"
              colorBack="#0b2a35"
              colorShadow="#04141a"
              colorHighlight="#dff1ee"
              size={0.35 + 0.45 * doubt}
              distortion={0.95 * doubt}
              blur={0.55 * doubt}
              edges={0.35 * doubt}
              shadows={0.45 * doubt}
              highlights={0.16 * doubt}
              angle={0}
              maxPixelCount={900 * 600}
            />
            </Suspense>
          )}
        </div>
        <div className="frame-text">
          <label className="sr-only" htmlFor="frame">
            Choose a wave
          </label>
          <input id="frame" type="range" min={1} max={30} value={chosen + 1} onChange={(e) => setChosen(Number(e.target.value) - 1)} aria-valuetext={`Wave ${chosen + 1}`} />
          <h3>
            Before wave {chosen + 1}, the agent’s view was {doubt > 0.8 ? "almost blind" : doubt > 0.25 ? "still blurred" : "clear"}
          </h3>
          <p>
            Its guesses about the lantern were spread over about {Math.round(chosen ? story.steps[chosen - 1].spread : 34)}°. The wave it sent came through at {step.sinr.toFixed(1)} dB:{" "}
            {inWords(step.sinr).toLowerCase()}.
          </p>
          <p className="note">The glass shows how sure the agent was. The picture behind it is only an illustration: the agent never gets a picture.</p>
        </div>
      </div>
    </section>
  );
}
