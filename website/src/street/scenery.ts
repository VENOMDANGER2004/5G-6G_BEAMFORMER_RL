import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { rng } from "@/lib/physics";
import { file } from "@/lib/utils";

/** Everything on the street that is not a person or a radio wave. Metres; the road runs along x. */

export const MAST = 7.4;
/** The line on the far pavement where the man walks. */
export const WALK = -13.9;
export const LAMPS = [-19, -9.5, 0, 9.5, 19].map((x, i) => new THREE.Vector3(i === 2 ? 1.1 : x, 6.6, i === 2 ? -1.4 : -14.6));

const WALLS = [0x8d7a68, 0x6f7f82, 0x9a8f7c, 0x7a5a4c, 0x84908c, 0xa08a70, 0x5d6b70, 0x92705a];

export function houses(material: THREE.Material): THREE.Mesh {
  const random = rng(77);
  const parts: THREE.BufferGeometry[] = [];
  const add = (x: number, w: number, h: number, z: number, side: number, shop: number, depth = 10) => {
    const g = new THREE.BoxGeometry(w, h, depth);
    g.translate(x + w / 2, h / 2, z - side * (depth / 2));
    const n = g.attributes.position.count;
    const size = new Float32Array(n * 2);
    const house = new Float32Array(n * 4);
    const wall = new Float32Array(n * 3);
    const seed = Math.floor(random() * 90) + 1;
    const step = 2.3 + random() * 0.9;
    const floor = 3.1 + random() * 0.4;
    const c = new THREE.Color(WALLS[Math.floor(random() * WALLS.length)]);
    for (let i = 0; i < n; i++) {
      size.set(Math.abs(g.attributes.normal.getX(i)) > 0.5 ? [depth, h] : [w, h], i * 2);
      house.set([seed, step, floor, shop], i * 4);
      wall.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute("aSize", new THREE.BufferAttribute(size, 2));
    g.setAttribute("aHouse", new THREE.BufferAttribute(house, 4));
    g.setAttribute("aWall", new THREE.BufferAttribute(wall, 3));
    parts.push(g);
  };
  const row = (z: number, side: number, from: number, to: number, gap: [number, number]) => {
    for (let x = from; x < to; ) {
      const w = 7 + random() * 6;
      if (x + w > gap[0] && x < gap[1]) {
        x = gap[1];
        continue;
      }
      const h = 11 + Math.floor(random() * 4) * 3.2;
      add(x, w, h, z, side, 1);
      x += w;
    }
  };
  row(-18, 1, -78, 78, [30, 36]);
  row(5, -1, -78, 78, [-31, -25]);
  // Taller houses behind, for the skyline.
  for (let x = -90; x < 90; x += 17) {
    add(x + random() * 6, 11 + random() * 6, 24 + random() * 20, -34 - random() * 10, 1, 0, 12);
    add(x + random() * 6, 11 + random() * 6, 22 + random() * 20, 21 + random() * 10, -1, 0, 12);
  }
  const mesh = new THREE.Mesh(mergeGeometries(parts), material);
  for (const p of parts) p.dispose();
  return mesh;
}

const glowTexture = () => {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, "rgba(255,255,255,1)");
  r.addColorStop(0.08, "rgba(255,255,255,.6)");
  r.addColorStop(0.3, "rgba(255,255,255,.13)");
  r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
};

const SIGNS: [string, string, string, number][] = [
  ["Tea & Samosa", "#5b1f17", "#ffd9a0", -17.2],
  ["Books", "#123c3f", "#e8f1ef", -9.6],
  ["Bakery", "#6a3b12", "#fff0d6", -2.2],
  ["Mobile repair", "#0f2f55", "#e8f1ef", 5.3],
  ["Flowers", "#3d4d1c", "#f6ffe0", 13.2],
  ["Pharmacy", "#0e5a41", "#eafff5", 20.5],
];

/** One shop sign or poster drawn on a canvas. */
function sign(text: string, back: string, front: string) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 80;
  const g = c.getContext("2d")!;
  g.fillStyle = back;
  g.fillRect(0, 0, 512, 80);
  g.fillStyle = front;
  g.font = '600 46px "Shippori Mincho", Georgia, serif';
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, 256, 43);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export interface Panel {
  group: THREE.Group;
  /** The plastic front, which can be lifted off. */
  cover: THREE.Mesh;
  /** The eight antennas in use, left to right as the phone sees them from -x to +x. */
  patches: THREE.MeshStandardMaterial[];
}

export function furniture(): { group: THREE.Group; panel: Panel } {
  const group = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: 0x26343a, roughness: 0.55, metalness: 0.6 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x12191c, roughness: 0.7, metalness: 0.3 });
  const stone = new THREE.MeshStandardMaterial({ color: 0x6d6f6b, roughness: 0.95 });
  const lampLight = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 2.3, 1.35) });
  const glow = glowTexture();
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, parent: THREE.Object3D = group) => {
    const o = new THREE.Mesh(g, m);
    o.position.set(x, y, z);
    parent.add(o);
    return o;
  };
  const halo = (p: THREE.Vector3, size: number, color: THREE.ColorRepresentation, strength: number) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color, blending: THREE.AdditiveBlending, depthWrite: false, opacity: strength, fog: false }));
    s.position.copy(p);
    s.scale.setScalar(size);
    group.add(s);
  };

  // Kerbs.
  for (const z of [-3, -12.5]) mesh(new THREE.BoxGeometry(170, 0.14, 0.22), stone, 0, 0.05, z);

  // Street lamps. The one in the middle carries the antenna.
  LAMPS.forEach((p, i) => {
    const far = i !== 2;
    const foot = far ? -12.95 : -0.0;
    const top = far ? p.y + 0.35 : 9.1;
    const x = far ? p.x : 0;
    mesh(new THREE.CylinderGeometry(0.055, 0.1, top, 12), metal, x, top / 2, foot);
    mesh(new THREE.CylinderGeometry(0.15, 0.18, 0.6, 12), metal, x, 0.3, foot);
    const arm = new THREE.CatmullRomCurve3([new THREE.Vector3(x, top - 0.05, foot), new THREE.Vector3(x + (p.x - x) * 0.4, p.y + (far ? 0.42 : 2.55), foot + (p.z - foot) * 0.45), new THREE.Vector3(p.x, p.y + (far ? 0.3 : 2.4), p.z)]);
    mesh(new THREE.TubeGeometry(arm, 14, 0.04, 8), metal);
    const y = p.y + (far ? 0.26 : 2.36);
    const head = mesh(new THREE.BoxGeometry(0.28, 0.1, 0.62), metal, p.x, y, p.z);
    head.lookAt(p.x, y, p.z + 1);
    mesh(new THREE.PlaneGeometry(0.2, 0.5).rotateX(Math.PI / 2), lampLight, p.x, y - 0.055, p.z);
    halo(new THREE.Vector3(p.x, y - 0.1, p.z), 3.4, 0xffb067, 0.55);
  });

  // The 5G antenna: a flat box with a square field of small antennas behind a plastic cover.
  const box = new THREE.Group();
  box.position.set(0, MAST, -0.26);
  box.rotation.x = 0.16;
  group.add(box);
  const white = new THREE.MeshStandardMaterial({ color: 0xcfd6d4, roughness: 0.5, metalness: 0.05 });
  mesh(new THREE.BoxGeometry(0.66, 0.74, 0.14), white, 0, 0, 0.03, box);
  for (let i = -5; i <= 5; i++) mesh(new THREE.BoxGeometry(0.018, 0.68, 0.07), white, i * 0.055, 0, 0.13, box);
  mesh(new THREE.BoxGeometry(0.6, 0.68, 0.012), new THREE.MeshStandardMaterial({ color: 0x1c4a45, roughness: 0.6, metalness: 0.25 }), 0, 0, -0.045, box);
  const gold = new THREE.MeshStandardMaterial({ color: 0x9a7038, roughness: 0.35, metalness: 0.9 });
  const patches: THREE.MeshStandardMaterial[] = [];
  const spot = new THREE.BoxGeometry(0.046, 0.046, 0.008);
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const own = r === 4;
      const m = own ? new THREE.MeshStandardMaterial({ color: 0xc98d3f, roughness: 0.35, metalness: 0.8, emissive: 0x9ff5e6, emissiveIntensity: 0 }) : gold;
      if (own) patches.push(m);
      mesh(spot, m, (c - 3.5) * 0.07, (r - 3.5) * 0.078, -0.055, box);
    }
  }
  const cover = mesh(new THREE.BoxGeometry(0.64, 0.72, 0.035), new THREE.MeshPhysicalMaterial({ color: 0xdfe5e3, roughness: 0.38, transparent: true }), 0, 0, -0.078, box);
  for (const y of [0.24, -0.24]) mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.3, 8).rotateX(Math.PI / 2), metal, 0, y, 0.2, box);
  for (const x of [-0.16, 0, 0.16]) {
    const cable = new THREE.CatmullRomCurve3([new THREE.Vector3(x, MAST - 0.4, -0.17), new THREE.Vector3(x * 0.8, MAST - 0.95, -0.1), new THREE.Vector3(x * 0.25, MAST - 1.5, 0.09)]);
    mesh(new THREE.TubeGeometry(cable, 12, 0.012, 6), dark);
  }
  mesh(new THREE.BoxGeometry(0.34, 0.6, 0.24), white, 0, 2.6, 0.2);

  // Shop signs and awnings.
  const cloth = [0x7c2f22, 0x174a4d, 0x8a5a1f, 0x1a3f63, 0x55652a, 0x1b5f49];
  SIGNS.forEach(([text, back, front, x], i) => {
    const map = sign(text, back, front);
    mesh(new THREE.BoxGeometry(4.6, 0.72, 0.12), new THREE.MeshBasicMaterial({ map, color: new THREE.Color(1.15, 1.15, 1.15) }), x, 3.72, -17.92);
    const shape = new THREE.PlaneGeometry(4.6, 1.35, 1, 1).rotateX(-Math.PI / 2 + 0.42);
    mesh(shape, new THREE.MeshStandardMaterial({ color: cloth[i], roughness: 0.95, side: THREE.DoubleSide }), x, 3.02, -17.35);
    mesh(new THREE.BoxGeometry(4.6, 0.2, 0.02), new THREE.MeshStandardMaterial({ color: cloth[i], roughness: 0.95 }), x, 2.66, -16.74);
  });

  // A bus stop with a light box.
  const stop = new THREE.Group();
  stop.position.set(-20.5, 0.12, -15.4);
  group.add(stop);
  const pane = new THREE.MeshPhysicalMaterial({ color: 0x9fc4c4, transparent: true, opacity: 0.16, roughness: 0.08, metalness: 0.1, side: THREE.DoubleSide, depthWrite: false });
  for (const x of [-1.9, 1.9]) for (const z of [-0.75, 0.75]) mesh(new THREE.BoxGeometry(0.07, 2.5, 0.07), metal, x, 1.25, z, stop);
  mesh(new THREE.BoxGeometry(4.1, 0.1, 1.8), metal, 0, 2.52, 0, stop);
  mesh(new THREE.PlaneGeometry(3.7, 1.9), pane, 0, 1.35, -0.75, stop);
  mesh(new THREE.BoxGeometry(2.6, 0.06, 0.4), stone, -0.3, 0.48, -0.45, stop);
  const poster = new THREE.TextureLoader().load(file("img/lake-view.webp"));
  poster.colorSpace = THREE.SRGBColorSpace;
  poster.repeat.set(0.48, 1);
  poster.offset.x = 0.26;
  mesh(new THREE.BoxGeometry(0.16, 1.95, 1.3), metal, 1.98, 1.3, 0, stop);
  for (const s of [-1, 1]) mesh(new THREE.PlaneGeometry(1.14, 1.72).rotateY((s * Math.PI) / 2), new THREE.MeshBasicMaterial({ map: poster, color: new THREE.Color(1.9, 1.9, 1.9) }), 1.98 + s * 0.085, 1.32, 0, stop);

  // Bollards, bins, planters.
  for (let x = -15; x <= 18; x += 3) if (Math.abs(x + 5.6) > 2 && Math.abs(x) > 2 && !LAMPS.some((l) => Math.abs(l.x - x) < 1)) mesh(new THREE.CylinderGeometry(0.06, 0.075, 0.85, 10), dark, x, 0.55, -12.95);
  const random = rng(5);
  const spots = [-13.4, 1.9, 9.4, 17];
  const leaves = new THREE.InstancedMesh(new THREE.CircleGeometry(0.05, 5).scale(0.55, 1.5, 1), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, side: THREE.DoubleSide }), spots.length * 420);
  const at = new THREE.Object3D();
  const green = new THREE.Color();
  spots.forEach((x, s) => {
    mesh(new THREE.BoxGeometry(1.5, 0.5, 0.5), dark, x, 0.38, -17.5);
    for (let i = 0; i < 420; i++) {
      const up = random();
      at.position.set(x + (random() - 0.5) * 1.5, 0.62 + up * 0.42 * (0.7 + 0.3 * Math.sin(x + i)), -17.5 + (random() - 0.5) * 0.5);
      at.rotation.set((random() - 0.5) * 1.8, random() * 6.3, (random() - 0.5) * 1.6);
      at.scale.setScalar(0.7 + random() * 0.8);
      at.updateMatrix();
      leaves.setMatrixAt(s * 420 + i, at.matrix);
      leaves.setColorAt(s * 420 + i, green.setHSL(0.3 + random() * 0.08, 0.35, 0.05 + 0.16 * up * random() + 0.03));
    }
  });
  group.add(leaves);

  // Wires across the street.
  const wire = new THREE.LineBasicMaterial({ color: 0x05090b });
  for (const [a, b, h, k] of [[-14, -11, 10.2, 9.4], [6.5, 9, 11, 9.8], [21, 17, 10, 10.6], [-30, -33, 10.4, 9.6]]) {
    const pts = Array.from({ length: 17 }, (_, i) => {
      const t = i / 16;
      return new THREE.Vector3(a + (b - a) * t, h + (k - h) * t - 0.7 * Math.sin(Math.PI * t), 5 - 23 * t);
    });
    group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), wire));
  }
  return { group, panel: { group: box, cover, patches } };
}

/** A small hatchback, from its outline seen from the side. */
export function car(color: number): THREE.Group {
  const g = new THREE.Group();
  const outline = (pts: number[][]) => new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  const solid = (s: THREE.Shape, width: number, bevel: number, m: THREE.Material) => {
    const e = new THREE.ExtrudeGeometry(s, { depth: width - bevel * 2, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 6 });
    e.translate(0, 0, -(width - bevel * 2) / 2);
    g.add(new THREE.Mesh(e, m));
  };
  const paint = new THREE.MeshPhysicalMaterial({ color, roughness: 0.35, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.12 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x0a1215, roughness: 0.08, metalness: 0.2 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x0a0c0d, roughness: 0.9 });
  solid(outline([[-1.9, 0.42], [-1.94, 0.8], [-1.8, 0.94], [-1.05, 1.0], [1.35, 0.98], [1.78, 0.84], [1.92, 0.62], [1.88, 0.36], [-1.8, 0.34]]), 1.68, 0.07, paint);
  solid(outline([[-1.72, 0.98], [-1.42, 1.38], [-1.0, 1.5], [0.05, 1.5], [0.45, 1.38], [1.05, 0.98]]), 1.46, 0.08, glass);
  solid(outline([[-1.35, 1.44], [-1.0, 1.52], [0.05, 1.52], [0.3, 1.46]]), 1.3, 0.04, paint);
  for (const x of [-1.2, 1.18]) for (const z of [-0.74, 0.74]) {
    const w = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.2, 20).rotateX(Math.PI / 2), rubber);
    w.position.set(x, 0.32, z);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.21, 10).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x8a9294, roughness: 0.4, metalness: 0.8 }));
    hub.position.copy(w.position);
    g.add(w, hub);
  }
  const light = (x: number, z: number, c: THREE.Color, w: number) => {
    const l = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.13, w), new THREE.MeshBasicMaterial({ color: c }));
    l.position.set(x, 0.72, z);
    g.add(l);
  };
  for (const z of [-0.6, 0.6]) {
    light(1.9, z, new THREE.Color(2.6, 2.5, 2.2), 0.32);
    light(-1.95, z, new THREE.Color(1.5, 0.07, 0.04), 0.3);
  }
  return g;
}
