import * as THREE from "three";
import { Pace } from "@/lib/pace";
import { type Interferer, N, steer } from "@/lib/physics";
import { load, Person } from "./people";
import { car, furniture, houses, LAMPS, MAST, type Panel, WALK } from "./scenery";
import { beamFragment, beamVertex, groundFragment, groundVertex, houseFragment, houseVertex, pathFragment, pathVertex, ringFragment, ringVertex, skyFragment, skyVertex } from "./shaders";

const DEG = Math.PI / 180;
const FAN = 512;
/** The man walks along a straight line, so his angle and his place on it say the same thing. */
export const angleAt = (x: number) => Math.atan2(x, -WALK) / DEG;
export const placeAt = (angle: number) => Math.tan(angle * DEG) * -WALK;

/** Two other people whose phones use the same channel: angle from the antenna, strength, and where they stand. */
export const OTHERS: Interferer[] = [
  [-35, 10],
  [41, 10],
];
const STANDS = [-16.2, -16.1];

export type View = "face" | "wide" | "panel" | "beam" | "report" | "above";
interface Camera {
  eye: [number, number, number];
  look: [number, number, number];
  fov: number;
  /** How much the camera moves along with the man, 0 to 1. */
  follow: number;
  shift: [number, number];
}
const cam = (eye: Camera["eye"], look: Camera["look"], fov: number, follow = 0, shift: Camera["shift"] = [0, 0]): Camera => ({ eye, look, fov, follow, shift });

const WIDE: Record<View, Camera> = {
  face: cam([-1.5, 1.52, -11.5], [0.05, 1.4, -14.1], 33, 1, [-0.16, 0]),
  wide: cam([-13, 9.8, -16.4], [2.2, 0.8, -6.9], 53, 0, [-0.13, -0.05]),
  panel: cam([-0.62, 7.3, -2.0], [0.02, 7.46, -0.26], 34, 0, [-0.17, 0]),
  beam: cam([-6.2, 4.8, -17.1], [1.5, 2.9, -8.4], 57, 0.85, [-0.15, -0.02]),
  report: cam([-0.66, 1.46, -14.35], [0.32, 1.82, -12.1], 55, 1, [-0.11, -0.03]),
  above: cam([1.4, 36, -9.3], [1.4, 0, -9.7], 42, 0, [-0.13, 0]),
};
const TALL: Record<View, Camera> = {
  face: cam([-1.25, 1.52, -11.6], [0, 1.4, -14.1], 52, 1, [0, 0.03]),
  wide: cam([-0.85, 3.2, -16.6], [0.8, 2.2, -6.6], 86, 1, [0, 0.02]),
  panel: cam([-0.5, 7.25, -2.3], [0, 7.44, -0.26], 44, 0),
  beam: cam([-0.85, 3.2, -16.6], [0.8, 2.2, -6.6], 86, 1, [0, 0.02]),
  report: cam([-0.74, 1.56, -14.6], [0.34, 1.8, -11.6], 84, 1),
  above: cam([1.3, 64, -9.2], [1.3, 0, -9.7], 56, 0, [0, 0.03]),
};

/** What the page can change. The street eases toward it. */
export interface StreetInput {
  view: View;
  /** 0: what eyes see. 1: radio made visible. */
  see: number;
  /** How strongly the beam is drawn, 0 to 1. */
  force: number;
  /** One ordinary antenna instead of eight working together. */
  single: boolean;
  phases: number[];
  others: boolean;
  /** Reports travelling back from the phone. */
  report: number;
  /** The plastic cover lifts off the antenna. */
  open: number;
  /** How much of a tall screen the text panel covers, 0 to 1. */
  covered: number;
  /** Where the man is heading, in metres along the pavement. */
  target: number;
}

const damp = THREE.MathUtils.damp;
const widen = (fov: number, by: number) => (2 * Math.atan(Math.tan((fov * DEG) / 2) * by)) / DEG;

export class Street {
  onFrame?: (street: Street) => void;
  /** The man's place on the pavement right now. */
  x = 0;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(45, 1, 0.08, 260);
  private mirrorCamera = new THREE.PerspectiveCamera();
  private mirror: THREE.WebGLRenderTarget;
  private people: Person[] = [];
  private panel: Panel;
  private cars: { group: THREE.Group; speed: number; lane: number }[] = [];
  private key = new THREE.SpotLight(0xffc48a, 0, 14, 0.42, 0.7, 1.6);
  private touch = new THREE.SpotLight(0x9ff5e6, 0, 40, 0.09, 1, 0);
  private glow = new THREE.PointLight(0xbfe6ff, 0, 1.6, 2);
  private beams: THREE.Mesh[] = [];
  private rings: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[] = [];
  private paths: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[] = [];
  private uniforms = {
    uTime: { value: 0 }, uSee: { value: 0 }, uFan: { value: null as THREE.DataTexture | null }, uMast: { value: MAST }, uForce: { value: 1 }, uReach: { value: -WALK }, uDim: { value: 1 }, uAir: { value: 0.0135 },
    uHaze: { value: new THREE.Color(0.055, 0.105, 0.14) },
    uLamps: { value: LAMPS }, uFeet: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
    uMirror: { value: null as THREE.Texture | null }, uMirrorAt: { value: new THREE.Matrix4() },
  };
  /** The sum of the eight antennas in 512 directions, from -90 to 90 degrees by their sine. */
  private fan = new THREE.DataTexture(new Float32Array(FAN * 4), FAN, 1, THREE.RGBAFormat, THREE.FloatType);
  private phase = new Array<number>(N).fill(0);
  private gain = { value: 1 };
  private now = { wide: 0, others: 0, report: 0, open: 0, speed: 0, turn: 0 };
  private at = { eye: new THREE.Vector3(), look: new THREE.Vector3(), fov: 45, sx: 0, sy: 0 };
  private size = { w: 1, h: 1, ratio: 1 };
  private pace = new Pace();
  private clock = 0;
  private last = 0;
  private raf = 0;
  private started = false;

  constructor(private canvas: HTMLCanvasElement, public input: StreetInput, private screen: THREE.CanvasTexture, private calm: boolean) {
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" }));
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.25;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    this.mirror = new THREE.WebGLRenderTarget(256, 256, { type: THREE.HalfFloatType });
    this.uniforms.uMirror.value = this.mirror.texture;
    this.uniforms.uFan.value = this.fan;
    if (r.extensions.has("OES_texture_float_linear")) this.fan.minFilter = this.fan.magFilter = THREE.LinearFilter;
    this.scene.fog = new THREE.FogExp2(0x0e1b24, 0.012);

    const u = this.uniforms;
    const sky = new THREE.Mesh(new THREE.SphereGeometry(200, 24, 16), new THREE.ShaderMaterial({ vertexShader: skyVertex, fragmentShader: skyFragment, uniforms: u, side: THREE.BackSide, depthWrite: false }));
    sky.frustumCulled = false;
    sky.renderOrder = -1;
    this.scene.add(sky, houses(new THREE.ShaderMaterial({ vertexShader: houseVertex, fragmentShader: houseFragment, uniforms: u })));

    // Three strips of ground, seen by the camera but not by the mirror.
    const wet = new THREE.ShaderMaterial({ vertexShader: groundVertex, fragmentShader: groundFragment, uniforms: u });
    const strip = (from: number, to: number, y: number) => {
      const g = new THREE.Mesh(new THREE.PlaneGeometry(170, to - from).rotateX(-Math.PI / 2).translate(0, y, (from + to) / 2), wet);
      g.layers.set(1);
      this.scene.add(g);
    };
    strip(-46, -12.5, 0.12);
    strip(-12.5, -3, 0);
    strip(-3, 34, 0.12);
    this.camera.layers.enable(1);

    const { group, panel } = furniture();
    this.panel = panel;
    this.scene.add(group);

    // Light on people and things: evening sky, the shops, the street lamp above the man.
    this.scene.add(new THREE.HemisphereLight(0x6f97ad, 0x2a2420, 1.5));
    for (const x of [-12, 0, 12]) {
      const shop = new THREE.PointLight(0xffb673, 14, 13, 1.6);
      shop.position.set(x, 2.7, -17.6);
      this.scene.add(shop);
    }
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(1024, 1024);
    this.key.shadow.camera.near = 1;
    this.key.shadow.camera.far = 9;
    this.key.shadow.bias = -0.0006;
    this.key.shadow.normalBias = 0.015;
    this.touch.position.set(0, MAST, 0);
    this.scene.add(this.key, this.key.target, this.touch, this.touch.target, this.glow);

    this.surroundings();
    this.radio();
    this.resize();
    addEventListener("resize", this.resize);
  }

  /** A soft picture of the street for reflections in paint, glass and metal. */
  private surroundings() {
    const s = new THREE.Scene();
    const box = (color: THREE.Color, x: number, y: number, z: number, w: number, h: number, d: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
      m.position.set(x, y, z);
      s.add(m);
    };
    box(new THREE.Color(0.05, 0.1, 0.15), 0, 12, 0, 60, 0.1, 60);
    box(new THREE.Color(0.03, 0.035, 0.04), 0, -2, 0, 60, 0.1, 60);
    for (let i = -3; i <= 3; i++) {
      box(new THREE.Color(1.5, 0.95, 0.5), i * 6, 1, -12, 3.6, 2, 0.1);
      box(new THREE.Color(0.8, 0.55, 0.32), i * 6 + 2, 1.5, 12, 3, 2, 0.1);
      box(new THREE.Color(4, 2.8, 1.5), i * 8, 7, -5, 0.8, 0.1, 0.8);
    }
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(s, 0.03).texture;
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();
  }

  private radio() {
    const u = this.uniforms;
    // A fan of points; the shader gives every point its height and strength.
    const [A, R] = [128, 96];
    const polar = new Float32Array((A + 1) * (R + 1) * 2);
    const index: number[] = [];
    for (let a = 0; a <= A; a++) {
      for (let r = 0; r <= R; r++) {
        const i = a * (R + 1) + r;
        polar.set([Math.sin((-78 + (156 * a) / A) * DEG), 0.12 + (21 * r) / R], i * 2);
        if (a < A && r < R) index.push(i, i + 1, i + R + 1, i + 1, i + R + 2, i + R + 1);
      }
    }
    const fan = new THREE.BufferGeometry();
    fan.setAttribute("position", new THREE.BufferAttribute(new Float32Array((A + 1) * (R + 1) * 3), 3));
    fan.setAttribute("aPolar", new THREE.BufferAttribute(polar, 2));
    fan.setIndex(index);
    const light = { blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide };
    for (const lift of [-1, 0, 1]) {
      const m = new THREE.Mesh(fan, new THREE.ShaderMaterial({ vertexShader: beamVertex, fragmentShader: beamFragment, uniforms: { ...u, uLift: { value: lift }, uGain: this.gain }, ...light }));
      m.frustumCulled = false;
      m.renderOrder = 3;
      this.beams.push(m);
      this.scene.add(m);
    }
    for (let i = 0; i < 2; i++) {
      const ring = new THREE.Mesh(new THREE.CircleGeometry(3.2, 48), new THREE.ShaderMaterial({ vertexShader: ringVertex, fragmentShader: ringFragment, uniforms: { uTime: u.uTime, uOn: { value: 0 } }, ...light }));
      ring.rotation.x = -Math.PI / 2;
      ring.renderOrder = 4;
      this.rings.push(ring);
      this.scene.add(ring);
    }
    for (let i = 0; i < 3; i++) {
      const color = i ? new THREE.Color(1, 0.42, 0.58) : new THREE.Color(1, 0.68, 0.32);
      const path = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 8, 1, true), new THREE.ShaderMaterial({ vertexShader: pathVertex, fragmentShader: pathFragment, uniforms: { uTime: u.uTime, uOn: { value: 0 }, uColor: { value: color }, uCount: { value: i ? 5 : 7 }, uThick: { value: i ? 0.0028 : 0.0034 } }, ...light }));
      path.renderOrder = 5;
      path.frustumCulled = false;
      this.paths.push(path);
      this.scene.add(path);
    }
  }

  async load(onProgress: (share: number) => void) {
    const [man, woman, caller] = await load(onProgress);
    const make = (g: typeof man, screen: THREE.Texture | null, start: number, x: number, z: number, turn: number) => {
      const p = new Person(g.scene, g.animations, screen, start);
      p.root.position.set(x, 0.12, z);
      p.root.rotation.y = turn;
      this.people.push(p);
      this.scene.add(p.root);
    };
    make(man, this.screen, 0, 0, WALK, 0);
    OTHERS.forEach(([angle], i) => make(i ? caller : woman, null, 2 + i * 3, Math.tan(angle * DEG) * -STANDS[i], STANDS[i], i ? -0.5 : 0.35));
    const parked = car(0x24505a);
    parked.position.set(-9.6, 0, -4.1);
    const passing = car(0x7a1f18);
    this.cars = [{ group: parked, speed: 0, lane: -4.1 }, { group: passing, speed: 7.5, lane: -5.9 }];
    this.scene.add(parked, passing);
    // Compile while the curtain is still down.
    this.step(0, true);
    await this.renderer.compileAsync(this.scene, this.camera).catch(() => undefined);
  }

  start() {
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    removeEventListener("resize", this.resize);
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      for (const x of [m.material ?? []].flat()) {
        for (const t of Object.values(x)) if (t instanceof THREE.Texture) t.dispose();
        x.dispose();
      }
    });
    this.scene.environment?.dispose();
    this.fan.dispose();
    this.mirror.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  /** Where something is on the screen, in CSS pixels. */
  project(x: number, y: number, z: number): { x: number; y: number; ahead: boolean } {
    const p = new THREE.Vector3(x, y, z).project(this.camera);
    return { x: ((p.x + 1) / 2) * this.size.w, y: ((1 - p.y) / 2) * this.size.h, ahead: p.z < 1 };
  }

  /** How many metres along the pavement one pixel is, negative when the street is seen from behind. */
  get metresPerPixel(): number {
    const d = this.project(this.x + 0.5, 1, WALK).x - this.project(this.x - 0.5, 1, WALK).x;
    return Math.abs(d) < 4 ? 0.02 * Math.sign(d || 1) : 1 / d;
  }

  /** Draws one frame without the clock, for pictures. */
  still(seconds: number) {
    this.clock = seconds;
    this.step(0, true);
  }

  private resize = () => {
    const w = this.canvas.clientWidth || innerWidth;
    const h = this.canvas.clientHeight || innerHeight;
    // At most 1.7 million pixels: a full-screen laptop would otherwise draw three times what a phone does.
    const ratio = Math.min(devicePixelRatio, 1.4, Math.sqrt(1.7e6 / (w * h))) * this.pace.quality;
    if (w === this.size.w && h === this.size.h && ratio === this.size.ratio) return;
    this.size = { w, h, ratio };
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    const k = ratio * 0.4;
    this.mirror.setSize(Math.max(64, Math.round(w * k)), Math.max(64, Math.round(h * k)));
    this.camera.aspect = w / h;
  };

  private tick = (t: number) => {
    this.raf = requestAnimationFrame(this.tick);
    const gap = (t - this.last) / 1000;
    this.last = t;
    if (document.hidden) return;
    if (this.clock > 2 && this.pace.frame(gap)) this.resize();
    this.onFrame?.(this);
    const dt = Math.min(gap, 0.1);
    this.clock += dt;
    this.step(dt, false);
  };

  private shot(): Camera {
    const { w, h } = this.size;
    const tall = w / h < 0.8;
    const c = (tall ? TALL : WIDE)[this.input.view];
    if (tall) {
      // The panel covers the lower part of a phone. Keep the scene inside what is left.
      const free = 0.92 - this.input.covered;
      const back = Math.min(1.45, Math.max(0.9, 0.5 / free));
      return { ...c, fov: Math.min(104, widen(c.fov, back)), shift: [c.shift[0], 0.42 - free / 2 + c.shift[1]] };
    }
    // A squarer window needs a wider lens, or the sides get cut off.
    const wide = Math.max(1, 1.62 / (w / h));
    return { ...c, fov: widen(c.fov, wide), shift: [c.shift[0] * Math.min(1.35, Math.max(1, 1440 / w)), c.shift[1]] };
  }

  private step(dt: number, snap: boolean) {
    const { input, now, uniforms: u, at } = this;
    const cut = snap || !this.started;
    const ease = (a: number, b: number, speed: number) => (cut ? b : damp(a, b, speed, dt));

    // The man walks to where he is wanted.
    const way = input.target - this.x;
    const wish = Math.sign(way) * Math.min(2.6, Math.abs(way) * 2.2);
    now.speed = cut ? 0 : damp(now.speed, wish, 7, dt);
    this.x = cut ? input.target : this.x + now.speed * dt;
    const stride = Math.abs(now.speed);
    now.turn = ease(now.turn, stride > 0.25 ? Math.sign(now.speed) * 1.25 : 0, 6);
    this.people.forEach((p, i) => {
      if (!i) {
        p.root.position.x = this.x;
        p.root.rotation.y = now.turn;
      }
      p.update(this.calm ? dt * 0.25 : dt, i ? 0 : stride);
      u.uFeet.value[i].set(p.root.position.x, p.root.position.z, 1, 0);
    });

    now.others = ease(now.others, input.others ? 1 : 0, 3);
    now.report = ease(now.report, input.report, 3);
    now.open = ease(now.open, input.open, 2.6);
    u.uSee.value = ease(u.uSee.value, input.see, 1.8);
    u.uForce.value = ease(u.uForce.value, input.force, 3);
    now.wide = ease(now.wide, input.single ? 1 : 0, 4);
    u.uDim.value = 1 - 0.42 * u.uSee.value;
    u.uTime.value = this.calm ? this.clock * 0.3 : this.clock;
    const goal = input.single ? steer(0) : input.phases;
    for (let i = 0; i < N; i++) {
      const g = goal[i] * DEG;
      const d = Math.atan2(Math.sin(g - this.phase[i]), Math.cos(g - this.phase[i]));
      this.phase[i] += cut ? d : d * (1 - Math.exp(-6 * dt));
      this.panel.patches[i].emissiveIntensity = u.uSee.value * (input.single && i !== 3 ? 0.02 : 0.25 + 1.6 * (0.5 + 0.5 * Math.cos(u.uTime.value * 4 - this.phase[i])) ** 3);
    }
    this.panel.cover.position.y = now.open * 0.62;
    this.panel.cover.position.z = -0.078 - 0.12 * Math.sin(Math.min(1, now.open * 1.6) * Math.PI * 0.5);
    (this.panel.cover.material as THREE.Material).opacity = 1 - 0.75 * now.open;
    this.spread();
    // The beam is three thin sheets. A phone draws two, a little brighter.
    const phone = this.size.w < 800;
    this.gain.value = phone ? 1.35 : 1;
    this.beams.forEach((b, i) => {
      b.visible = u.uSee.value > 0.01 && !(phone && i === 0);
    });

    // Light follows him: lamp from above, the phone on his face, and the beam.
    const seen = this.strength(angleAt(this.x));
    this.key.position.set(this.x + 1.5, 5.6, WALK + 1.7);
    this.key.target.position.set(this.x, 1.05, WALK);
    this.key.intensity = 62 * (1 - 0.35 * u.uSee.value);
    this.touch.target.position.set(this.x, 1.2, WALK);
    this.touch.intensity = 1.5 * seen * u.uSee.value;
    const man = this.people[0];
    if (man) {
      man.phone.getWorldPosition(this.glow.position);
      this.glow.position.y += 0.12;
      this.glow.position.z -= 0.05;
      this.glow.intensity = 0.35;
      this.connect(this.paths[0], man, now.report * u.uSee.value);
      OTHERS.forEach(([angle], i) => {
        const p = this.people[i + 1];
        const on = now.others * u.uSee.value;
        p.phone.getWorldPosition(this.rings[i].position);
        this.rings[i].material.uniforms.uOn.value = on;
        this.rings[i].visible = on > 0.01;
        this.connect(this.paths[i + 1], p, on * Math.min(1, this.strength(angle) * 2.2 + 0.03));
      });
    }
    for (const c of this.cars) {
      if (c.speed) c.group.position.set(((this.clock * c.speed + 60) % 150) - 75, 0, c.lane);
    }

    // Camera.
    const s = this.shot();
    const k = this.calm ? 30 : 2.6;
    const goTo = (v: THREE.Vector3, to: [number, number, number]) => {
      const x = to[0] + this.x * s.follow;
      if (cut) v.set(x, to[1], to[2]);
      else v.set(damp(v.x, x, k, dt), damp(v.y, to[1], k, dt), damp(v.z, to[2], k, dt));
    };
    goTo(at.eye, s.eye);
    goTo(at.look, s.look);
    at.fov = ease(at.fov, s.fov, k);
    // Seen from high above, the haze would swallow the street.
    u.uAir.value = ease(u.uAir.value, input.view === "above" ? 0.005 : 0.0135, k);
    (this.scene.fog as THREE.FogExp2).density = u.uAir.value * 0.9;
    at.sx = ease(at.sx, s.shift[0], k);
    at.sy = ease(at.sy, s.shift[1], k);
    const sway = this.calm ? 0 : 1;
    this.camera.position.copy(at.eye);
    this.camera.position.x += Math.sin(this.clock * 0.31) * 0.035 * sway;
    this.camera.position.y += Math.sin(this.clock * 0.43) * 0.022 * sway;
    this.camera.fov = at.fov;
    const { w, h } = this.size;
    this.camera.setViewOffset(w, h, at.sx * w, at.sy * h, w, h);
    this.camera.lookAt(at.look);
    this.camera.updateMatrixWorld();
    this.started = true;
    this.draw();
  }

  /** Adds up the eight antennas toward one side; `s` is the sine of the angle. A single antenna is equally weak everywhere. */
  private sum(s: number): [number, number] {
    let re = 0;
    let im = 0;
    for (let n = 0; n < N; n++) {
      const a = this.phase[n] + Math.PI * n * s;
      re += Math.cos(a);
      im += Math.sin(a);
    }
    const { wide } = this.now;
    return [(re / N) * (1 - wide) + 0.3536 * wide, (im / N) * (1 - wide)];
  }

  private spread() {
    if (this.uniforms.uSee.value < 0.001) return;
    const data = this.fan.image.data as Float32Array;
    for (let i = 0; i < FAN; i++) data.set(this.sum(((i + 0.5) / FAN) * 2 - 1), i * 4);
    this.fan.needsUpdate = true;
  }

  private strength(angle: number): number {
    return Math.hypot(...this.sum(Math.sin(angle * DEG)));
  }

  private connect(path: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>, from: Person, on: number) {
    path.visible = on > 0.01;
    path.material.uniforms.uOn.value = on;
    if (!path.visible) return;
    const a = from.phone.getWorldPosition(new THREE.Vector3());
    const b = this.panel.group.getWorldPosition(new THREE.Vector3());
    const d = b.clone().sub(a);
    path.position.copy(a).addScaledVector(d, 0.5);
    path.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
    path.scale.set(1, d.length(), 1);
  }

  private draw() {
    const { renderer: r, camera: c, mirrorCamera: m } = this;
    // The wet ground: the same street, seen from below the surface.
    const target = this.at.look;
    m.position.set(c.position.x, -c.position.y, c.position.z);
    m.up.set(0, -1, 0);
    m.lookAt(target.x, -target.y, target.z);
    m.near = c.near;
    m.far = c.far;
    m.projectionMatrix.copy(c.projectionMatrix);
    m.projectionMatrixInverse.copy(c.projectionMatrixInverse);
    m.updateMatrixWorld();
    this.uniforms.uMirrorAt.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(m.projectionMatrix).multiply(m.matrixWorldInverse);
    for (const b of this.beams) b.layers.set(1);
    r.setRenderTarget(this.mirror);
    r.render(this.scene, m);
    r.setRenderTarget(null);
    r.render(this.scene, c);
  }
}
