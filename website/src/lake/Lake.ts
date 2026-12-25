import * as THREE from "three";
import letters from "@/data/letters.json";
import { Pace } from "@/lib/pace";
import { N, steer } from "@/lib/physics";
import { flyFragment, flyVertex, skyFragment, skyVertex, waterFragment, waterVertex } from "./shaders";
import type { Shot } from "./shots";

const WORD = "BEAMFORM";
/** Where the lantern and the boats float. The real agent only deals in angles; the distance is for show. */
export const RADIUS = 20;
export const place = (angle: number, r = RADIUS): [number, number] => [
  r * Math.sin((angle * Math.PI) / 180),
  -r * Math.cos((angle * Math.PI) / 180),
];

/** Everything the page can change about the scene. The lake eases toward it on every frame. */
export interface LakeInput {
  shot: Shot;
  phases: number[];
  /** Which letters send waves, 0 to 1 each. */
  active: number[];
  lantern: number;
  lanternAngle: number;
  boats: number;
  boatAngles: number[];
  flies: number;
  spread: number;
  crest: number;
  /** Follow the pointer with the beam. */
  pointer: boolean;
}

const damp = THREE.MathUtils.damp;

export class Lake {
  input: LakeInput;
  onFrame?: (lake: Lake) => void;
  /** 0: letters under water, 1: standing. */
  rise = new Array<number>(N).fill(0);
  visible = true;
  /** True while the street view lies on top. */
  covered = false;
  private asleep = false;

  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(35, 1, 0.1, 400);
  private mirrorCamera = new THREE.PerspectiveCamera();
  private mirror: THREE.WebGLRenderTarget;
  private water: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private skyMaterial: THREE.ShaderMaterial;
  private letterMeshes: THREE.Mesh[] = [];
  private lantern = new THREE.Group();
  private lampGlow!: THREE.Sprite;
  private paper!: THREE.MeshBasicMaterial;
  private boats: THREE.Group[] = [];
  private flyMaterials: THREE.ShaderMaterial[] = [];
  private flyPoints: THREE.Points[] = [];
  private belief: Uint8Array[][] | null = null;
  private wave = -1;
  private sun = new THREE.DirectionalLight(0xffffff, 1.6);
  private ambient = new THREE.HemisphereLight(0xdfeae8, 0x28454a, 1.6);
  private clock = 0;
  private last = 0;
  private raf = 0;
  private size = { w: 1, h: 1, ratio: 1 };
  private pace = new Pace();
  private now = { phase: new Array<number>(N).fill(0), amp: new Array<number>(N).fill(0), lantern: 0, boats: 0, flies: 0, spread: 1, crest: 0, angle: 0, boatAngle: [-40, 40], touch: 0 };
  private eye = new THREE.Vector3();
  private look = new THREE.Vector3();
  private air = { mood: 0, fog: 1, fov: 35, sx: 0, sy: 0 };
  private started = false;
  private pointerAngle = 0;
  private pointerWorld = new THREE.Vector2(0, -8);
  private pointerActive = 0;
  private uniforms = {
    uTime: { value: 0 }, uMood: { value: 0 }, uFog: { value: 1 },
    uGlowDir: { value: new THREE.Vector3(-0.2, 0.135, -1).normalize() },
    uPhase: { value: new Array<number>(N).fill(0) }, uAmp: { value: new Array<number>(N).fill(0) },
    uWave: { value: 0.075 }, uCrest: { value: 0 },
    uBoat: { value: [new THREE.Vector3(), new THREE.Vector3()] }, uLamp: { value: new THREE.Vector3() },
    uMirror: { value: null as THREE.Texture | null },
    uPointer: { value: new THREE.Vector2(0, -8) }, uTouch: { value: 0 },
  };
  private fogColor = new THREE.Color();
  readonly calm: boolean;

  constructor(private canvas: HTMLCanvasElement, input: LakeInput, reducedMotion: boolean) {
    this.input = input;
    this.calm = reducedMotion;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.autoClear = false;
    this.mirror = new THREE.WebGLRenderTarget(512, 512, { type: THREE.HalfFloatType, samples: 4 });
    this.uniforms.uMirror.value = this.mirror.texture;
    this.scene.fog = new THREE.FogExp2(0xffffff, 0.02);

    this.skyMaterial = new THREE.ShaderMaterial({ vertexShader: skyVertex, fragmentShader: skyFragment, uniforms: this.uniforms, side: THREE.BackSide, depthWrite: false });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 24), this.skyMaterial);
    dome.renderOrder = -2;
    dome.frustumCulled = false;
    dome.layers.set(1);
    this.water = new THREE.Mesh(
      new THREE.PlaneGeometry(360, 360).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({ vertexShader: waterVertex, fragmentShader: waterFragment, uniforms: this.uniforms }),
    );
    this.water.layers.set(1);
    this.scene.add(dome, this.water, this.sun, this.ambient);
    this.sun.position.set(-6, 9, 7);
    this.camera.layers.enable(1);
    this.sun.layers.enableAll();
    this.ambient.layers.enableAll();

    this.buildLetters();
    this.buildLantern();
    this.buildBoats();
    this.resize();
    addEventListener("resize", this.resize);
    addEventListener("pointermove", this.onPointer, { passive: true });
    addEventListener("pointerdown", this.onPointer, { passive: true });
  }

  start() {
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    removeEventListener("resize", this.resize);
    removeEventListener("pointermove", this.onPointer);
    removeEventListener("pointerdown", this.onPointer);
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      if (m.material) for (const x of [m.material].flat()) x.dispose();
    });
    this.mirror.dispose();
    this.renderer.dispose();
  }

  get portrait() {
    return this.size.w / this.size.h < 0.8;
  }

  /** Screen position, in CSS pixels, of a point on the water. */
  project(angle: number, r = RADIUS, height = 0): { x: number; y: number; ahead: boolean } {
    const [x, z] = place(angle, r);
    const v = new THREE.Vector3(x, height, z).project(this.camera);
    return { x: ((v.x + 1) / 2) * this.size.w, y: ((1 - v.y) / 2) * this.size.h, ahead: v.z < 1 };
  }

  /** The direction, in degrees, of the water under a screen position. */
  angleAt(clientX: number, clientY: number): number | null {
    const p = this.onWater(clientX, clientY);
    return p ? THREE.MathUtils.clamp((Math.atan2(p.x, -p.z) * 180) / Math.PI, -60, 60) : null;
  }

  setBelief(belief: Uint8Array[][]) {
    this.belief = belief;
    const n = belief[0][0].length;
    const seeds = new Float32Array(n * 4).map(() => Math.random());
    const make = (color: THREE.Color, column: number, count: number) => {
      const g = new THREE.BufferGeometry();
      const pick = Uint32Array.from({ length: count }, (_, i) => Math.floor((i * n) / count));
      g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
      g.setAttribute("aSeed", new THREE.BufferAttribute(seeds.slice(column * 7, column * 7 + count * 4), 4));
      for (const name of ["aFrom", "aTo"]) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(count), 1).setUsage(THREE.DynamicDrawUsage));
      const m = new THREE.ShaderMaterial({
        vertexShader: flyVertex, fragmentShader: flyFragment, transparent: true, depthWrite: false,
        blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
        uniforms: { uTime: this.uniforms.uTime, uMix: { value: 1 }, uSpread: { value: 1 }, uReveal: { value: 0 }, uScale: { value: 260 }, uRadius: { value: RADIUS }, uColor: { value: color } },
      });
      const points = new THREE.Points(g, m);
      points.frustumCulled = false;
      points.userData = { column, pick };
      this.scene.add(points);
      this.flyMaterials.push(m);
      this.flyPoints.push(points);
    };
    make(new THREE.Color(1.0, 0.62, 0.22), 0, n);
    for (let c = 1; c < belief[0].length; c++) make(new THREE.Color(0.95, 0.36, 0.46), c, 500);
    this.setWave(0, true);
  }

  /** Move the guesses to where they were after wave k of the recorded run. */
  setWave(k: number, instant = false) {
    if (!this.belief || k === this.wave) return;
    this.flyPoints.forEach((points, i) => {
      const from = points.geometry.getAttribute("aFrom") as THREE.BufferAttribute;
      const to = points.geometry.getAttribute("aTo") as THREE.BufferAttribute;
      const mix = this.flyMaterials[i].uniforms.uMix.value as number;
      const { column, pick } = points.userData as { column: number; pick: Uint32Array };
      const target = this.belief![k][column];
      // The file is ordered by the lantern guess; order the boats' guesses too, so no dot crosses the lake for nothing.
      const sorted = column ? Uint8Array.from(target).sort() : target;
      for (let j = 0; j < pick.length; j++) {
        from.array[j] = instant ? sorted[pick[j]] : from.array[j] + (to.array[j] - from.array[j]) * mix;
        to.array[j] = sorted[pick[j]];
      }
      from.needsUpdate = to.needsUpdate = true;
      this.flyMaterials[i].uniforms.uMix.value = instant ? 1 : 0;
    });
    this.wave = k;
  }

  /** Draws one frame at a fixed moment; used for the still pictures. */
  still(time: number) {
    this.clock = time;
    this.step(0, true);
  }

  // ----- building the scene -----
  private buildLetters() {
    const material = new THREE.MeshStandardMaterial({ color: 0x0d2a2c, roughness: 0.34, metalness: 0.15 });
    const height = 1.22;
    [...WORD].forEach((ch, i) => {
      const glyph = (letters as unknown as Record<string, { w: number; d: [string, ...number[]][] }>)[ch];
      const path = new THREE.ShapePath();
      for (const [op, ...a] of glyph.d) {
        if (op === "m") path.moveTo(a[0], a[1]);
        else if (op === "l") path.lineTo(a[0], a[1]);
        else if (op === "q") {
          // TrueType curves may leave out the points between two control points.
          for (let k = 0; k < a.length - 2; k += 2) {
            const end = k + 4 >= a.length ? [a[a.length - 2], a[a.length - 1]] : [(a[k] + a[k + 2]) / 2, (a[k + 1] + a[k + 3]) / 2];
            path.quadraticCurveTo(a[k], a[k + 1], end[0], end[1]);
          }
        }
      }
      const scale = height / 0.7;
      const g = new THREE.ExtrudeGeometry(path.toShapes(), { depth: 0.15, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.006, bevelSegments: 2, curveSegments: 10 });
      const fit = Math.min(1, 0.93 / (glyph.w * scale * 0.94));
      g.translate(-glyph.w / 2, 0, -0.075).scale(scale * fit, scale, scale);
      const mesh = new THREE.Mesh(g, material);
      mesh.position.set(i - 3.5, -2, 0);
      this.letterMeshes.push(mesh);
      this.scene.add(mesh);
    });
  }

  private buildLantern() {
    this.paper = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.72, 0.26), fog: false });
    const wood = new THREE.MeshStandardMaterial({ color: 0x2a1712, roughness: 0.8 });
    const box = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.44, 1.15, 6), this.paper);
    box.position.y = 0.82;
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.12, 1.5), wood);
    base.position.y = 0.1;
    this.lantern.add(box, base);
    for (let i = 0; i < 6; i++) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.2, 0.05), wood);
      const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
      rib.position.set(Math.sin(a) * 0.49, 0.82, Math.cos(a) * 0.49);
      this.lantern.add(rib);
    }
    for (const y of [0.24, 1.4]) {
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.56, 0.06, 6), wood);
      ring.position.y = y;
      this.lantern.add(ring);
    }
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const ctx = c.getContext("2d")!;
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.25, "rgba(255,255,255,.42)");
    g.addColorStop(0.6, "rgba(255,255,255,.09)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    this.lampGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), color: 0xff8a3a, transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }));
    this.lampGlow.position.y = 0.9;
    this.lantern.add(this.lampGlow);
    this.scene.add(this.lantern);
  }

  private buildBoats() {
    const hull = new THREE.MeshStandardMaterial({ color: 0x3a1526, roughness: 0.5 });
    const deck = new THREE.MeshStandardMaterial({ color: 0xb9aeb0, roughness: 0.7 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x15242b, roughness: 0.15, metalness: 0.4 });
    const plan = new THREE.Shape();
    plan.moveTo(-1.5, -0.55);
    plan.lineTo(0.5, -0.6);
    plan.quadraticCurveTo(1.4, -0.45, 1.95, 0);
    plan.quadraticCurveTo(1.4, 0.45, 0.5, 0.6);
    plan.lineTo(-1.5, 0.55);
    plan.closePath();
    for (let i = 0; i < 2; i++) {
      const boat = new THREE.Group();
      const body = new THREE.Mesh(new THREE.ExtrudeGeometry(plan, { depth: 0.55, bevelEnabled: true, bevelSize: 0.08, bevelThickness: 0.08, bevelSegments: 2 }).rotateX(-Math.PI / 2), hull);
      const top = new THREE.Mesh(new THREE.ExtrudeGeometry(plan, { depth: 0.04, bevelEnabled: false }).rotateX(-Math.PI / 2).scale(0.92, 1, 0.86), deck);
      top.position.y = 0.64;
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.62, 0.78), deck);
      cabin.position.set(-0.05, 0.98, 0);
      const screen = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.3, 0.82), glass);
      screen.position.set(0.28, 1.06, 0);
      const engine = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.75, 0.42), glass);
      engine.position.set(-1.62, 0.66, 0);
      boat.add(body, top, cabin, screen, engine);
      boat.rotation.y = i ? 0.5 : -2.5;
      boat.visible = false;
      this.boats.push(boat);
      this.scene.add(boat);
    }
  }

  // ----- input -----
  private resize = () => {
    const w = this.canvas.clientWidth || innerWidth;
    const h = this.canvas.clientHeight || innerHeight;
    const cap = w < 800 ? 1.6 : 1.5;
    const ratio = Math.min(devicePixelRatio, cap) * this.pace.quality;
    if (w === this.size.w && h === this.size.h && ratio === this.size.ratio) return;
    this.size = { w, h, ratio };
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    const scale = w < 800 ? 0.5 : 0.45;
    this.mirror.setSize(Math.max(64, Math.round(w * ratio * scale)), Math.max(64, Math.round(h * ratio * scale)));
    this.camera.aspect = w / h;
  };

  private onWater(clientX: number, clientY: number): THREE.Vector3 | null {
    const box = this.canvas.getBoundingClientRect();
    const v = new THREE.Vector3(((clientX - box.left) / box.width) * 2 - 1, 1 - ((clientY - box.top) / box.height) * 2, 0.5).unproject(this.camera);
    const dir = v.sub(this.camera.position);
    if (dir.y > -0.0001) return null;
    return dir.multiplyScalar(-this.camera.position.y / dir.y).add(this.camera.position);
  }

  private onPointer = (e: PointerEvent) => {
    if (!this.visible) return;
    this.pointerAngle = (e.clientX / innerWidth - 0.5) * 96;
    this.pointerActive = 1;
    const p = this.onWater(e.clientX, e.clientY);
    if (p && p.length() < 60) this.pointerWorld.set(p.x, p.z);
  };

  // ----- one frame -----
  private tick = (t: number) => {
    this.raf = requestAnimationFrame(this.tick);
    const gap = (t - this.last) / 1000;
    const dt = Math.min(gap, 0.1);
    this.last = t;
    this.onFrame?.(this);
    if (!this.visible || this.covered || document.hidden) {
      this.asleep = true;
      return;
    }
    if (this.asleep) {
      // Back after a pause: start in the scene that is wanted now, not in the one from before.
      this.asleep = false;
      this.step(0, true);
    }
    // Lower the resolution if the device cannot keep up, once it has had time to settle.
    if (this.clock > 2 && this.pace.frame(gap)) this.resize();
    this.clock += dt;
    this.step(dt, false);
  };

  private step(dt: number, snap: boolean) {
    const { input, now, uniforms: u } = this;
    const ease = (a: number, b: number, speed: number) => (snap || !this.started ? b : damp(a, b, speed, dt));
    const s = input.shot;

    // Camera and air.
    if (snap || !this.started) {
      this.eye.fromArray(s.eye);
      this.look.fromArray(s.look);
      Object.assign(this.air, { mood: s.mood, fog: s.fog, fov: s.fov, sx: s.shift[0], sy: s.shift[1] });
    } else {
      const k = this.calm ? 30 : 4;
      s.eye.forEach((v, i) => this.eye.setComponent(i, damp(this.eye.getComponent(i), v, k, dt)));
      s.look.forEach((v, i) => this.look.setComponent(i, damp(this.look.getComponent(i), v, k, dt)));
      this.air.mood = damp(this.air.mood, s.mood, 3, dt);
      this.air.fog = damp(this.air.fog, s.fog, 3, dt);
      this.air.fov = damp(this.air.fov, s.fov, k, dt);
      this.air.sx = damp(this.air.sx, s.shift[0], k, dt);
      this.air.sy = damp(this.air.sy, s.shift[1], k, dt);
    }
    const sway = this.calm ? 0 : 1;
    this.camera.position.copy(this.eye);
    this.camera.position.x += Math.sin(this.clock * 0.21) * 0.12 * sway;
    this.camera.position.y += Math.sin(this.clock * 0.33) * 0.05 * sway;
    this.camera.fov = this.air.fov;
    const { w, h } = this.size;
    this.camera.setViewOffset(w, h, this.air.sx * w, this.air.sy * h, w, h);
    this.camera.lookAt(this.look);
    this.camera.updateMatrixWorld();

    // Phases turn the short way round.
    const target = input.pointer && this.pointerActive ? steer(this.pointerAngle) : input.phases;
    for (let i = 0; i < N; i++) {
      const goal = (target[i] * Math.PI) / 180;
      const d = Math.atan2(Math.sin(goal - now.phase[i]), Math.cos(goal - now.phase[i]));
      now.phase[i] += snap || !this.started ? d : d * (1 - Math.exp(-5 * dt));
      now.amp[i] = ease(now.amp[i], input.active[i] * this.rise[i], 5);
      u.uPhase.value[i] = now.phase[i];
      u.uAmp.value[i] = now.amp[i];
      const m = this.letterMeshes[i];
      m.position.y = -1.6 + this.rise[i] * 1.46 + 0.07 * now.amp[i] * Math.cos(this.clock * 3.2 + now.phase[i]) * sway;
    }

    now.lantern = ease(now.lantern, input.lantern, 3);
    now.boats = ease(now.boats, input.boats, 3);
    now.flies = ease(now.flies, input.flies, 2.2);
    now.spread = ease(now.spread, input.spread, 2);
    now.crest = ease(now.crest, input.crest, 3);
    now.angle = ease(now.angle, input.lanternAngle, 4);
    now.touch = ease(now.touch, input.pointer ? this.pointerActive : 0, 3);

    const [lx, lz] = place(now.angle);
    const flicker = 0.93 + 0.07 * Math.sin(this.clock * 7.3) * Math.sin(this.clock * 3.1);
    this.lantern.position.set(lx, 0.05 * Math.sin(this.clock * 1.3), lz);
    this.lantern.rotation.set(0.04 * Math.sin(this.clock), this.clock * 0.1, 0.04 * Math.cos(this.clock * 0.8));
    this.lantern.visible = now.lantern > 0.01;
    const through = Math.exp(-this.air.fog * 0.55);
    this.paper.color.setRGB(1.5 * flicker, 0.66 * flicker, 0.24 * flicker).multiplyScalar(0.35 + 0.65 * through);
    this.lampGlow.material.opacity = now.lantern * flicker * (0.55 + 0.45 * this.air.fog);
    this.lampGlow.scale.setScalar(3.4 + 7 * this.air.fog);
    this.lantern.scale.setScalar(0.35 + 0.65 * Math.min(1, now.lantern * 1.2));
    u.uLamp.value.set(lx, lz, now.lantern * through);

    this.boats.forEach((boat, i) => {
      const angle = input.boatAngles[i];
      const on = angle === undefined ? 0 : now.boats;
      if (angle !== undefined) now.boatAngle[i] = ease(now.boatAngle[i], angle, 5);
      const [x, z] = place(now.boatAngle[i]);
      boat.position.set(x, -0.18 - (1 - on) * 2 + 0.05 * Math.sin(this.clock * 9 + i) * sway, z);
      boat.rotation.z = 0.035 * Math.sin(this.clock * 6 + i * 2) * sway;
      boat.visible = on > 0.02;
      u.uBoat.value[i].set(x, z, on);
    });

    this.flyMaterials.forEach((m, i) => {
      m.uniforms.uReveal.value = now.flies * (i ? 0.8 : 1);
      m.uniforms.uSpread.value = i ? 0.25 : now.spread;
      m.uniforms.uMix.value = snap ? 1 : damp(m.uniforms.uMix.value, 1, 4, dt);
      m.uniforms.uScale.value = (this.portrait ? 170 : 210) * this.size.ratio * (this.size.h / 900 + 0.35);
      this.flyPoints[i].visible = now.flies > 0.01;
    });

    u.uTime.value = this.calm ? this.clock * 0.35 : this.clock;
    u.uMood.value = this.air.mood;
    u.uFog.value = this.air.fog;
    u.uCrest.value = now.crest;
    u.uTouch.value = now.touch * (this.calm ? 0 : 1);
    u.uPointer.value.lerp(this.pointerWorld, snap ? 1 : 1 - Math.exp(-6 * dt));
    this.fogColor.setRGB(0.735, 0.8, 0.79).lerp(NIGHT, this.air.mood);
    const fog = this.scene.fog as THREE.FogExp2;
    fog.color.copy(this.fogColor);
    fog.density = 0.004 + 0.036 * this.air.fog;
    this.sun.intensity = 2.2 - 1.3 * this.air.mood;
    this.ambient.intensity = 2.0 - 0.9 * this.air.mood;
    this.started = true;

    // The reflection: the same scene from below the surface, without what is under water.
    const m = this.mirrorCamera;
    m.fov = this.camera.fov;
    m.aspect = this.camera.aspect;
    m.near = this.camera.near;
    m.far = this.camera.far;
    m.position.set(this.camera.position.x, -this.camera.position.y, this.camera.position.z);
    m.up.set(0, -1, 0);
    m.setViewOffset(w, h, -this.air.sx * w, this.air.sy * h, w, h);
    m.lookAt(this.look.x, -this.look.y, this.look.z);
    m.updateMatrixWorld();
    m.projectionMatrix.elements[0] *= -1; // looking up from below flips left and right
    m.projectionMatrix.elements[8] *= -1;
    m.projectionMatrixInverse.copy(m.projectionMatrix).invert();
    this.renderer.setRenderTarget(this.mirror);
    this.renderer.clear();
    this.renderer.clippingPlanes = [CLIP];
    this.flip(true);
    this.renderer.render(this.scene, m);
    this.flip(false);
    this.renderer.clippingPlanes = [];
    this.renderer.setRenderTarget(null);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
  }

  /** Mirroring the picture turns triangles inside out, so draw the other side of them. */
  private flip(on: boolean) {
    for (const m of this.letterMeshes) (m.material as THREE.Material).side = on ? THREE.BackSide : THREE.FrontSide;
    for (const g of [this.lantern, ...this.boats]) {
      g.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) (mesh.material as THREE.Material).side = on ? THREE.BackSide : THREE.FrontSide;
      });
    }
  }
}

const NIGHT = new THREE.Color(0.05, 0.112, 0.145);
const CLIP = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
