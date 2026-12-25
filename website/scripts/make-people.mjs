/**
 * Makes the people of the street scene: one mesh, small textures and short looping motions per person.
 *
 *   git clone https://github.com/microsoft/Microsoft-Rocketbox    (large, MIT licence)
 *   npm install --no-save fbx2gltf meshoptimizer @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions
 *   node scripts/make-people.mjs path/to/Microsoft-Rocketbox      -> public/street/*.glb
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization } from "@gltf-transform/extensions";
import { dedup, meshopt, prune, weld } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import sharp from "sharp";

const library = process.argv[2];
if (!library) throw new Error("Give the folder of the Rocketbox library");
const out = path.resolve(import.meta.dirname, "../public/street");
const work = mkdtempSync(path.join(tmpdir(), "people-"));
mkdirSync(out, { recursive: true });
const converter = path.resolve(import.meta.dirname, "../node_modules/fbx2gltf/bin", { linux: "Linux", darwin: "Darwin", win32: "Windows_NT" }[process.platform], "FBX2glTF");
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const io = new NodeIO().registerExtensions([EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization]).registerDependencies({ "meshopt.encoder": MeshoptEncoder, "meshopt.decoder": MeshoptDecoder });

const FPS = 12;
/** start and length in seconds; the end is blended into the beginning so that the loop has no jump. */
const PEOPLE = [
  { file: "man", avatar: "Male_Adult_17", id: "m022", motions: { text: ["static/m_cell_phone_textmessage", 6, 10], walk: ["xy/m_walk_neutral_01", 0, 0] } },
  { file: "woman", avatar: "Female_Adult_05", id: "f005", motions: { call: ["xyz/f_cell_phone_talk_01", 8, 8] } },
  { file: "caller", avatar: "Male_Adult_02", id: "m003", motions: { call: ["static/m_cell_phone_talk_01", 6, 8] } },
];

const convert = async (fbx) => {
  const target = path.join(work, path.basename(fbx, ".fbx"));
  execFileSync(converter, ["-b", "-i", fbx, "-o", target], { stdio: "ignore" });
  return io.read(`${target}.glb`);
};

/** Reads an uncompressed or run-length encoded TGA, the only two kinds the library uses. */
async function tga(file) {
  const { readFile } = await import("node:fs/promises");
  const b = await readFile(file);
  const [skip, , kind] = b;
  const width = b.readUInt16LE(12);
  const height = b.readUInt16LE(14);
  const channels = b[16] / 8;
  const fromTop = (b[17] & 0x20) !== 0;
  const px = Buffer.alloc(width * height * channels);
  let at = 18 + skip;
  if (kind === 2 || kind === 3) b.copy(px, 0, at, at + px.length);
  else if (kind === 10 || kind === 11) {
    for (let o = 0; o < px.length; ) {
      const head = b[at++];
      const n = ((head & 127) + 1) * channels;
      if (head & 128) {
        for (let i = 0; i < n; i++) px[o + i] = b[at + (i % channels)];
        at += channels;
      } else {
        b.copy(px, o, at, at + n);
        at += n;
      }
      o += n;
    }
  } else throw new Error(`${file}: TGA type ${kind}`);
  if (channels > 2) for (let i = 0; i < px.length; i += channels) [px[i], px[i + 2]] = [px[i + 2], px[i]];
  const image = sharp(px, { raw: { width, height, channels } });
  return fromTop ? image : sharp(await image.flip().raw().toBuffer(), { raw: { width, height, channels } });
}

const slerp = (a, b, t) => {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const s = d < 0 ? -1 : 1;
  d = Math.min(1, Math.abs(d));
  const w = Math.acos(d);
  const k = w < 1e-4 ? [1 - t, t] : [Math.sin((1 - t) * w) / Math.sin(w), Math.sin(t * w) / Math.sin(w)];
  const q = a.map((v, i) => v * k[0] + s * b[i] * k[1]);
  const n = Math.hypot(...q);
  return q.map((v) => v / n);
};
const lerp = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

function sampler(channel) {
  const times = channel.getSampler().getInput().getArray();
  const values = channel.getSampler().getOutput();
  const mix = channel.getTargetPath() === "rotation" ? slerp : lerp;
  return (t) => {
    let i = 0;
    while (i < times.length - 1 && times[i + 1] <= t) i++;
    const j = Math.min(i + 1, times.length - 1);
    const u = j === i ? 0 : Math.min(1, Math.max(0, (t - times[i]) / (times[j] - times[i])));
    return mix(values.getElement(i, []), values.getElement(j, []), u);
  };
}

for (const person of PEOPLE) {
  const folder = path.join(library, "Assets/Avatars/Adults", person.avatar);
  const doc = await convert(path.join(folder, "Export", `${person.avatar}.fbx`));
  const root = doc.getRoot();
  const buffer = root.listBuffers()[0];
  const bones = new Map(root.listNodes().map((n) => [n.getName(), n]));
  doc.createExtension(EXTTextureWebP).setRequired(true);

  for (const texture of root.listTextures()) texture.dispose();
  for (const material of root.listMaterials()) {
    const part = material.getName().split("_").pop().toLowerCase();
    const source = (kind) => path.join(folder, "Textures", `${person.id}_${part}_${kind}.tga`);
    const add = async (kind, size, quality) => {
      const image = (await tga(source(kind))).resize(size, size, { fit: "fill" });
      const data = await image.webp({ quality, alphaQuality: 70, smartSubsample: true }).toBuffer();
      return doc.createTexture(`${part}-${kind}`).setImage(data).setMimeType("image/webp");
    };
    const main = person === PEOPLE[0];
    material.setBaseColorFactor([1, 1, 1, 1]).setMetallicFactor(0).setRoughnessFactor(part === "head" ? 0.62 : 0.86).setEmissiveFactor([0, 0, 0]);
    material.setBaseColorTexture(await add("color", main ? 1024 : 512, 78));
    if (existsSync(source("normal"))) material.setNormalTexture(await add("normal", main ? 1024 : 512, 60));
    material.setAlphaMode(part === "opacity" ? "MASK" : "OPAQUE").setAlphaCutoff(0.35).setDoubleSided(part === "opacity");
  }

  for (const [name, [file, start, length]] of Object.entries(person.motions)) {
    const source = await convert(path.join(library, `Assets/Animations/all_animations_max_motextr_${file}.max.fbx`));
    const clip = source.getRoot().listAnimations()[0];
    const end = Math.max(...clip.listSamplers().map((s) => s.getInput().getMax([])[0]));
    const seconds = length || end;
    const frames = Math.round(seconds * (length ? FPS : 24));
    const times = doc.createAccessor().setType("SCALAR").setBuffer(buffer).setArray(Float32Array.from({ length: frames + 1 }, (_, i) => (i / frames) * seconds));
    const animation = doc.createAnimation(name);
    for (const channel of clip.listChannels()) {
      const bone = bones.get(channel.getTargetNode().getName());
      const kind = channel.getTargetPath();
      // Bone lengths belong to the person, so only the hips take over a position.
      if (!bone || !(kind === "rotation" || (kind === "translation" && bone.getName() === "Bip01"))) continue;
      const at = sampler(channel);
      const mix = kind === "rotation" ? slerp : lerp;
      const blend = length ? 1.5 : 0;
      const values = [];
      for (let i = 0; i <= frames; i++) {
        const t = (i / frames) * seconds;
        values.push(...(blend && t > seconds - blend ? mix(at(start + t), at(start + t - seconds), (t - seconds + blend) / blend) : at(start + t)));
      }
      if (!length && kind === "translation") {
        // A walk cycle that moves forward: take the way out, so that he steps on the spot.
        const n = values.length / 3 - 1;
        const way = [0, 1, 2].map((k) => values[n * 3 + k] - values[k]);
        for (let i = 0; i <= n; i++) for (let k = 0; k < 3; k++) values[i * 3 + k] -= (way[k] * i) / n;
        console.log(`  ${name}: ${(Math.hypot(...way) / seconds).toFixed(2)} metres a second`);
      }
      const output = doc.createAccessor().setType(kind === "rotation" ? "VEC4" : "VEC3").setBuffer(buffer).setArray(Float32Array.from(values));
      const s = doc.createAnimationSampler().setInput(times).setOutput(output).setInterpolation("LINEAR");
      animation.addSampler(s).addChannel(doc.createAnimationChannel().setSampler(s).setTargetNode(bone).setTargetPath(kind));
    }
  }

  await doc.transform(dedup(), weld(), prune({ keepLeaves: true }), meshopt({ encoder: MeshoptEncoder, level: "high" }));
  const target = path.join(out, `${person.file}.glb`);
  await io.write(target, doc);
  console.log(`${person.file}.glb ${(statSync(target).size / 1024).toFixed(0)} kB`);
}
