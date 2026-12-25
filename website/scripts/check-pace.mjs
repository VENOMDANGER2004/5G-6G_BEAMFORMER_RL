/** Plays frame times into the sharpness control and checks what it decides. Part of `npm test`. */
import { Pace } from "../src/lib/pace.ts";

/** Runs for some seconds; `cost` gives the seconds one frame takes at a quality. */
const run = (pace, seconds, cost) => {
  for (let t = 0; t < seconds; ) {
    const gap = cost(pace.quality);
    pace.frame(gap);
    t += gap;
  }
  return pace.quality;
};
const screen = (work, tick = 1 / 60) => (q) => Math.ceil((work * q * q) / tick - 1e-9) * tick;

const throttled = new Pace();
run(throttled, 5, screen(0.008));
const held = new Pace();
const recovers = new Pace();
run(recovers, 20, screen(0.008, 1 / 30));

const cases = [
  ["fast device stays sharp", run(new Pace(), 30, screen(0.008)), (q) => q === 1],
  ["background window at 1 frame a second stays sharp", run(throttled, 60, () => 1.007), (q) => q === 1],
  ["battery saver at 30 frames a second ends sharp", run(held, 30, screen(0.008, 1 / 30)), (q) => q === 1],
  ["and stays sharp", run(held, 60, screen(0.008, 1 / 30)), (q) => q === 1],
  ["slightly slow device goes down", run(new Pace(), 30, screen(0.03)), (q) => q < 1],
  ["slow device goes to the lowest step and stays", run(new Pace(), 60, screen(0.09)), (q) => q === 0.55],
  ["very slow device also goes down", run(new Pace(), 60, screen(0.3)), (q) => q === 0.55],
  ["battery saver, then a heavy scene, goes down", run(recovers, 40, screen(0.12, 1 / 30)), (q) => q < 1],
];
let failed = 0;
for (const [name, quality, good] of cases) {
  if (!good(quality)) failed++;
  console.log(`${good(quality) ? "ok  " : "FAIL"} ${name} (${quality})`);
}
if (failed) process.exit(1);
