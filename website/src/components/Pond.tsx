import type p5 from "p5";
import { useEffect, useRef, useState } from "react";
import { useVisible } from "@/lib/useVisible";
import { reducedMotion } from "@/lib/utils";
import { WaveSlider } from "./vendor/beui/wave-slider";

interface Stone {
  x: number;
  y: number;
}

const CELL = 5; // the pond is computed on a coarse grid and scaled up, which is light enough for any phone
const LAMBDA = 13; // wavelength in grid cells
const MAX = 8;

const row = (count: number, w: number, h: number): Stone[] =>
  Array.from({ length: count }, (_, i) => ({ x: w / 2 + (i - (count - 1) / 2) * (LAMBDA / 2), y: h - 9 }));

/** A pond to experiment in, drawn with p5.js: drop stones, line them up, delay them. */
export function Pond() {
  const box = useRef<HTMLDivElement>(null);
  const near = useVisible(box, "500px", true);
  const visible = useVisible(box);
  const [count, setCount] = useState(1);
  const [delay, setDelay] = useState(0);
  const state = useRef({ stones: [] as Stone[], delay: 0, visible: false, grid: [0, 0] });
  state.current.delay = delay;
  state.current.visible = visible;

  useEffect(() => {
    if (!near || !box.current) return;
    const host = box.current;
    let sketch: p5 | undefined;
    let gone = false;
    import("@/lib/p5-lite").then(({ default: P5 }) => {
      if (gone) return;
      sketch = new P5((p: p5) => {
        const s = state.current;
        let image: p5.Image;
        const calm = reducedMotion();
        const fit = () => {
          const [w, h] = [Math.ceil(host.clientWidth / CELL), Math.ceil(host.clientHeight / CELL)];
          s.grid = [w, h];
          image = p.createImage(w, h);
          image.loadPixels();
          for (let i = 3; i < image.pixels.length; i += 4) image.pixels[i] = 255;
        };
        p.setup = () => {
          p.pixelDensity(1);
          const c = p.createCanvas(host.clientWidth, host.clientHeight);
          c.elt.setAttribute("aria-hidden", "true");
          p.frameRate(calm ? 12 : 40);
          fit();
          s.stones = [{ x: s.grid[0] / 2, y: s.grid[1] / 2 }];
        };
        p.windowResized = () => {
          p.resizeCanvas(host.clientWidth, host.clientHeight);
          const [w, h] = s.grid;
          fit();
          s.stones = s.stones.map((q) => ({ x: (q.x / w) * s.grid[0], y: (q.y / h) * s.grid[1] }));
        };
        p.draw = () => {
          if (!s.visible) return;
          const [w, h] = s.grid;
          const k = (2 * Math.PI) / LAMBDA;
          const t = p.millis() * (calm ? 0.0012 : 0.0042);
          const step = (s.delay * Math.PI) / 180;
          const n = s.stones.length;
          const px = image.pixels;
          for (let y = 0, at = 0; y < h; y++) {
            for (let x = 0; x < w; x++, at += 4) {
              let v = 0;
              for (let i = 0; i < n; i++) {
                const dx = x - s.stones[i].x;
                const dy = y - s.stones[i].y;
                const r = Math.sqrt(dx * dx + dy * dy);
                v += Math.cos(k * r - t - i * step) / (1 + r * 0.012);
              }
              v /= 0.9 * Math.sqrt(n) + 0.35 * n;
              const up = v > 0 ? v * v * (1.6 + v) : 0;
              const down = v < 0 ? -v * 26 : 0;
              px[at] = 14 + up * 150 - down * 0.4;
              px[at + 1] = 52 + up * 175 - down;
              px[at + 2] = 64 + up * 165 - down;
            }
          }
          image.updatePixels();
          p.image(image, 0, 0, w * CELL, h * CELL);
          p.noStroke();
          for (const q of s.stones) {
            p.fill(255, 190, 110);
            p.circle((q.x + 0.5) * CELL, (q.y + 0.5) * CELL, 12);
          }
        };
      }, host);
    });
    return () => {
      gone = true;
      sketch?.remove();
    };
  }, [near]);

  const drop = (x: number, y: number) => {
    const s = state.current;
    s.stones = [...s.stones, { x: x / CELL, y: y / CELL }].slice(-MAX);
    setCount(s.stones.length);
  };
  const line = (n: number) => {
    const s = state.current;
    s.stones = row(n, s.grid[0], s.grid[1]);
    setCount(n);
  };

  return (
    <section className="sheet-section pond" id="pond" aria-labelledby="pond-title">
      <div className="section-head">
        <h2 id="pond-title">Try it in a pond</h2>
        <p>Tap the water to drop a stone. Two stones already make stripes: calm lines where one wave’s crest meets the other’s dip. Then line up eight and change the delay.</p>
      </div>
      <div
        className="pond-water"
        ref={box}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          drop(e.clientX - r.left, e.clientY - r.top);
        }}
      />
      <div className="pond-tools">
        <div className="switch" role="group" aria-label="Stones in a row">
          {[1, 2, 4, 8].map((n) => (
            <button key={n} type="button" onClick={() => line(n)}>
              {n === 1 ? "1 stone" : `${n} in a row`}
            </button>
          ))}
        </div>
        <div className="control">
          <span>Delay</span>
          <WaveSlider aria-label="Delay between neighbouring stones" min={-150} max={150} step={5} value={delay} formatValueText={(v) => `${v} degrees`} onValueChange={setDelay} />
        </div>
        <p aria-live="polite">
          {count} {count === 1 ? "stone" : "stones"}.{" "}
          {count === 1 ? "Rings in every direction." : count < 5 ? "Stripes: strong here, calm there." : delay ? "The delay turns the beam." : "Most of the wave goes one way."}
        </p>
      </div>
    </section>
  );
}
