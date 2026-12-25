// Draws the agent as a machine on a bench, with the isometric kit from Anatomy
// (https://github.com/wheresryan22/anatomy, MIT licence, see scripts/vendor/anatomy).
//   node scripts/make-machine.mjs
// A gauge for the report, a rack of rods for the guesses, eight slides for the timings.
import { writeFileSync } from "node:fs";
import * as k from "./vendor/anatomy/iso-kit.mjs";

const W = 1000;
const H = 560;
const PLATE = { x: -196, y: -66, w: 392, d: 132, r: 8 };
const P = k.fitProjection([...k.boxCorners(PLATE, -22, 0), [-20, -30, 92], [150, -40, 40]], W, H, { pad: 14, azimuth: 40, elevation: 32 });
const at = (p) => k.iso(p, P);
const S = (paths, style) => k.solidSvg(paths, style);
const L = (d, style) => k.lineSvg(d, style);
const D = (points, style) => k.dotsSvg(points, style);
const vec = ([dx, dy, dz]) => { const a = at([0, 0, 0]); const b = at([dx, dy, dz]); return [b[0] - a[0], b[1] - a[1]]; };
const n1 = (v) => Math.round(v * 100) / 100;
const deeper = (a, b) => k.depthOf([a[0], a[1], 0], P) - k.depthOf([b[0], b[1], 0], P);
const out = [];

// ----- bench: feet, plate, screws, engraved border, cable ducts -----
out.push(`<path class="iso-halo" d="${k.haloOf(PLATE, -20, 12, P)}"/>`);
for (const [x, y] of k.corners(PLATE, 24).sort(deeper)) {
  out.push(S(k.cylinder(x, y, 9, -22, 3, P), { tone: "lo" }), S(k.cylinder(x, y, 7, -19, 8, P), { tone: "mid" }));
}
out.push(S(k.slabOf(PLATE, -12, 12, P, 8, 1.6), { tone: "mid" }), L(k.planOutline(k.insetPlan(PLATE, 5), 0, P), { tone: "lo" }));
const screws = k.corners(PLATE, 11);
out.push(L(screws.map(([x, y]) => k.ring(x, y, 2.6, 0, P, 16)).join(""), { tone: "lo" }), L(screws.map(([x, y]) => k.lineOnTop([x - 1.7, y - 1.7], [x + 1.7, y + 1.7], 0, P)).join(""), { tone: "mid" }));
const strip = { x: -186, y: 55, w: 372, d: 6, r: 1 };
out.push(S(k.slabOf(strip, 0, 0.6, P, 3), { tone: "lo", crease: "none" }));
const ticks = k.topTicks(-182, 182, 4, 5, 55.6, 0.6, [2, 4], P);
out.push(L(ticks.minor, { tone: "lo" }), L(ticks.major, { tone: "mid" }));
for (const [x, w] of [[-103, 36], [66, 34]]) {
  for (const y of [-14, 0, 14]) out.push(S(k.slabOf({ x, y: y - 2.5, w, d: 5, r: 2 }, 0, 3, P, 4, 0.5), { tone: "mid" }));
  out.push(D([x + 5, x + w - 5].flatMap((u) => [-14, 0, 14].map((y) => at([u, y, 3]))), { size: 0.6 }));
  out.push(L(k.lineOnTop([x + 8, 0], [x + w - 8, 0], 3.2, P), { tone: "hi", className: "m-flow" }));
}

// ----- 1. the gauge: one number comes back -----
const G = [-146, 0];
const BOX = { x: G[0] - 38, y: -38, w: 76, d: 76, r: 5 };
out.push(S(k.slabOf(BOX, 0, 5, P, 6, 0.8), { tone: "mid" }), S(k.slabOf(k.insetPlan(BOX, 3), 5, 22, P, 6, 1), { tone: "mid" }));
for (let i = 0; i < 6; i++) out.push(L(k.segment([BOX.x + 12 + i * 5, BOX.y + BOX.d - 3, 11], [BOX.x + 12 + i * 5, BOX.y + BOX.d - 3, 21], P), { tone: "mid" }));
out.push(L(k.planOutline(k.insetPlan(BOX, 6), 27, P), { tone: "faint" }), D(k.corners(BOX, 9).map(([x, y]) => at([x, y, 27])), { size: 0.7 }));
out.push(S(k.cylinder(...G, 30, 27, 4, P, 56), { tone: "mid" }), L(k.knurl(...G, 30, 27, 31, 90, P), { tone: "lo" }));
out.push(S(k.cylinder(...G, 28, 31, 4, P, 56), { tone: "hi", className: "m-dial" }), L(k.ring(...G, 25.5, 35, P, 56), { tone: "lo" }));
const FROM = Math.PI * 0.86; // where -25 dB sits on the dial, turning clockwise to +20 dB
const SPAN = Math.PI * 1.45;
const spot = (t, r) => [G[0] + r * Math.cos(FROM + t * SPAN), G[1] + r * Math.sin(FROM + t * SPAN)];
let minor = "", major = "", goal = "";
for (let i = 0; i <= 45; i++) {
  const t = i / 45;
  const d = k.lineOnTop(spot(t, 24.5), spot(t, i % 5 ? 22 : 19), 35, P);
  if (i % 5) minor += d; else major += d;
}
for (let i = 40; i < 45; i++) goal += k.onTop([spot(i / 45, 26.8), spot((i + 1) / 45, 26.8)], 35, P);
out.push(L(minor, { tone: "lo" }), L(major, { tone: "hi" }), L(goal, { tone: "hi", className: "m-goal" }));
out.push(`<path class="iso-line m-needle" data-tone="hi" d="${k.lineOnTop(G, spot(0, 21), 36, P)}"/>`);
out.push(S(k.cylinder(...G, 3.4, 35, 3, P, 24), { tone: "hi" }));

// ----- 2. the rack: 40 rods, one for every 3 degrees; a rod stands as high as the share of guesses there -----
const RODS = 40;
const R = { x: -62, y: -42, w: 124, d: 84, r: 5 };
out.push(S(k.slabOf(R, 0, 5, P, 6, 0.8), { tone: "mid" }), S(k.slabOf(k.insetPlan(R, 4), 5, 17, P, 6, 1), { tone: "mid" }));
out.push(L(k.planOutline(k.insetPlan(R, 8), 22, P), { tone: "faint" }), D(k.corners(R, 9).map(([x, y]) => at([x, y, 22])), { size: 0.7 }));
const plate = { x: -52, y: 26, w: 104, d: 7, r: 1 };
out.push(S(k.slabOf(plate, 22, 0.6, P, 3), { tone: "lo", crease: "none" }));
const scale = k.topTicks(-48, 48, 2.4, 5, 26.6, 22.6, [2, 4.5], P);
out.push(L(scale.minor, { tone: "lo" }), L(scale.major, { tone: "mid" }));
const TALL = 62;
const LINES = [[-22, "b"], [-2, "a"], [16, "c"]]; // boats behind and in front, the lantern in the middle
for (const [y, name] of LINES) {
  const slot = { x: -51, y: y - 3.2, w: 102, d: 6.4, r: 2 };
  out.push(S(k.slabOf(slot, 22, 1.4, P, 4, 0.4), { tone: "mid" }));
  const [ax, ay] = at([-54, y, 23.4]);
  const [bx, by] = at([54, y, 23.4]);
  out.push(`<clipPath id="m-clip-${name}"><path d="M${n1(ax)} ${n1(ay)}L${n1(bx)} ${n1(by)}V-200H${n1(ax)}Z"/></clipPath><g clip-path="url(#m-clip-${name})">`);
  for (let i = 0; i < RODS; i++) {
    const x = -48.75 + i * 2.5;
    out.push(S(k.cylinder(x, y, 0.95, 23.4, TALL, P, 10), { tone: "mid", crease: "none", className: `m-rod m-rod-${name}` }));
  }
  out.push("</g>");
}

// ----- 3. the slides: eight timings, 0 to 360 degrees -----
const C = { x: 100, y: -44, w: 90, d: 88, r: 5 };
out.push(S(k.slabOf(C, 0, 5, P, 6, 0.8), { tone: "mid" }), S(k.slabOf(k.insetPlan(C, 3), 5, 9, P, 6, 1), { tone: "mid" }));
out.push(L(k.planOutline(k.insetPlan(C, 6), 14, P), { tone: "faint" }), D(k.corners(C, 8).map(([x, y]) => at([x, y, 14])), { size: 0.7 }));
const TRAVEL = 56;
for (let i = 0; i < 8; i++) {
  const x = 109.5 + i * 10;
  out.push(S(k.slabOf({ x: x - 1.1, y: -34, w: 2.2, d: 68, r: 1 }, 14, 1.6, P, 3), { tone: "lo", crease: "none" }));
  const t = k.topTicks(-28, 28, 7, 4, x + 2.4, 14, [1.4, 2.6], P, "y");
  out.push(L(t.minor, { tone: "faint" }), L(t.major, { tone: "lo" }));
}
for (let i = 0; i < 8; i++) {
  const x = 109.5 + i * 10;
  const y = -28;
  out.push(k.groupSvg([
    S(k.slabOf({ x: x - 3.4, y: y - 5, w: 6.8, d: 10, r: 1.6 }, 15.6, 2.6, P, 4, 0.4), { tone: "mid" }),
    S(k.cylinder(x, y, 2.5, 18.2, 11, P, 20), { tone: "hi", className: "m-knob" }),
    S(k.cylinder(x, y, 3.3, 29.2, 2.6, P, 20), { tone: "hi", className: "m-knob" }),
  ], { class: "m-slide" }));
}

const svg = k.figureSvg({ width: W, height: H, label: "The agent drawn as a machine: a gauge, a rack of rods and eight slides on one bench", body: out.join("") });
const [a, b] = [vec([1, 0, 0]), vec([0, 1, 0])];
const centre = at([G[0], G[1], 36]);
const data = {
  svg,
  rod: n1(-vec([0, 0, TALL])[1]),
  slide: vec([0, TRAVEL, 0]).map(n1),
  // The dial lies flat, so its needle turns in the plane of the bench: M * rotation * M^-1.
  dial: { centre: centre.map(n1), m: [...a, ...b].map((v) => Math.round(v * 1e4) / 1e4), span: SPAN },
};
writeFileSync(new URL("../src/assets/machine.json", import.meta.url), JSON.stringify(data) + "\n");
console.log("machine:", (JSON.stringify(data).length / 1024).toFixed(0), "kB", (svg.match(/iso-solid/g) || []).length, "solids");
