import type { Episode } from "./data";

/** Uniforms for contact-sheet.wgsl; shared by the browser and the Node script. */
export function sheetUniforms(run: Episode, size: [number, number], grid: [number, number], time: number, chosen: number) {
  const rad = Math.PI / 180;
  return {
    sheet: { size, grid, time, chosen },
    phases: run.steps.flatMap((s) => [0, 4].map((k) => s.phases.slice(k, k + 4).map((p) => p * rad))),
    lantern: run.steps.map((s) => [s.user * rad, s.reward, 0, 0]),
    boats: [run.interferers[0][0] * rad, run.interferers[1][0] * rad, 0, 0],
  };
}
