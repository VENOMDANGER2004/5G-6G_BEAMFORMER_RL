/**
 * The page has its own copy of the antenna equations. This recomputes every recorded wave with it and
 * compares the result with what the Python environment measured.
 *
 *   npm test
 */
import { readFile } from "node:fs/promises";
import { sinr } from "../src/lib/physics.ts";

const data = JSON.parse(await readFile(new URL("../src/data/episodes.json", import.meta.url), "utf8"));
const runs = [data.story, ...Object.values(data.game).flat()];
let worst = 0;
let waves = 0;
for (const run of runs) {
  for (const step of run.steps) {
    // The stored angles and phases are rounded, which matters a little inside deep nulls.
    worst = Math.max(worst, Math.abs(sinr(step.phases, step.user, run.interferers) - step.sinr));
    waves++;
  }
}
console.log(`${waves} waves from ${runs.length} runs, largest difference ${worst.toFixed(2)} dB`);
if (!(worst < 0.25)) {
  console.error("The website's physics no longer matches beamformer/physics.py.");
  process.exit(1);
}
