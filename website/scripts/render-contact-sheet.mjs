// Runs src/shaders/contact-sheet.wgsl in Node with vgpu, for browsers without WebGPU.
//   node --experimental-strip-types scripts/render-contact-sheet.mjs
import { readFileSync } from "node:fs";
import { prepareShader } from "@vgpu/wgsl/prepare";
import sharp from "sharp";
import { effect, init, target } from "vgpu/node";
import { sheetUniforms } from "../src/lib/contact-sheet.ts";

const root = new URL("..", import.meta.url);
const run = JSON.parse(readFileSync(new URL("src/data/episodes.json", root))).story;
const shader = prepareShader(readFileSync(new URL("src/shaders/contact-sheet.wgsl", root), "utf8"));
const gpu = await init();
for (const [name, grid, frame] of [["wide", [6, 5], [240, 180]], ["tall", [3, 10], [260, 195]]]) {
  const size = [grid[0] * frame[0], grid[1] * frame[1]];
  const sheet = target(gpu, { size });
  effect(gpu, shader, { set: sheetUniforms(run, size, grid, 0.4, -1) }).draw(sheet);
  const pixels = await sheet.color.read({ mipLevel: 0, region: "all" });
  await sharp(Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength), { raw: { width: size[0], height: size[1], channels: 4 } })
    .webp({ quality: 82 })
    .toFile(new URL(`public/img/contact-sheet-${name}.webp`, root).pathname);
  console.log("wrote", name, size.join(" x "));
}
gpu.dispose();
