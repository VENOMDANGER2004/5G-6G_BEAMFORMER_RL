import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { file } from "@/lib/utils";

const LEGS = /Bip01$|Pelvis|Thigh|Calf|Foot|Toe/;
const bone = (root: THREE.Object3D, name: string) => root.getObjectByName(`Bip01_${name.replace(/ /g, "_")}`) ?? root.getObjectByName(`Bip01 ${name}`)!;

const v = Array.from({ length: 8 }, () => new THREE.Vector3());
const basis = new THREE.Matrix4();
const inverse = new THREE.Matrix4();

/** A phone the size of a real one. Its screen can show a picture. */
function phone(screen: THREE.Texture | null): THREE.Group {
  const g = new THREE.Group();
  const shape = new THREE.Shape();
  const [w, h, r] = [0.037, 0.077, 0.009];
  shape.moveTo(-w + r, -h).lineTo(w - r, -h).quadraticCurveTo(w, -h, w, -h + r).lineTo(w, h - r).quadraticCurveTo(w, h, w - r, h).lineTo(-w + r, h).quadraticCurveTo(-w, h, -w, h - r).lineTo(-w, -h + r).quadraticCurveTo(-w, -h, -w + r, -h);
  const body = new THREE.ExtrudeGeometry(shape, { depth: 0.006, bevelThickness: 0.001, bevelSize: 0.001, bevelSegments: 1 });
  g.add(new THREE.Mesh(body.translate(0, 0, -0.0075), new THREE.MeshStandardMaterial({ color: 0x0b1012, roughness: 0.35, metalness: 0.5 })));
  if (screen) {
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.068, 0.147), new THREE.MeshBasicMaterial({ map: screen, toneMapped: false }));
    face.position.z = 0.0008;
    g.add(face);
  }
  return g;
}

export class Person {
  readonly root = new THREE.Group();
  readonly phone: THREE.Group;
  private mixer: THREE.AnimationMixer;
  private stand?: THREE.AnimationAction;
  private walk?: THREE.AnimationAction;
  private head: THREE.Object3D;
  private hand: THREE.Object3D;
  private grip: THREE.Object3D[];

  constructor(model: THREE.Object3D, clips: THREE.AnimationClip[], screen: THREE.Texture | null, start: number) {
    this.root.add(model);
    this.phone = phone(screen);
    this.root.add(this.phone);
    model.traverse((o) => {
      o.frustumCulled = false;
      const m = o as THREE.Mesh;
      if (m.isMesh) m.castShadow = m.receiveShadow = !!screen;
    });
    this.mixer = new THREE.AnimationMixer(model);
    const main = clips.find((c) => c.name !== "walk")!;
    const steps = clips.find((c) => c.name === "walk");
    if (steps) {
      // The arms always hold the phone; only the legs change between standing and walking.
      const split = (c: THREE.AnimationClip, legs: boolean) => new THREE.AnimationClip(`${c.name}-${legs}`, c.duration, c.tracks.filter((t) => LEGS.test(t.name.split(".")[0]) === legs));
      this.mixer.clipAction(split(main, false)).play();
      this.stand = this.mixer.clipAction(split(main, true)).play();
      this.walk = this.mixer.clipAction(split(steps, true)).play();
      this.walk.weight = 0;
    } else this.mixer.clipAction(main).play();
    this.mixer.setTime(start);
    this.head = bone(model, "Head");
    this.hand = bone(model, "R Hand");
    this.grip = ["R Finger1", "R Finger12", "R Finger02", "R Finger42"].map((n) => bone(model, n));
  }

  /** `pace` is the walking speed in metres a second. */
  update(dt: number, pace: number) {
    if (this.walk && this.stand) {
      const share = Math.min(1, pace / 0.8);
      this.walk.setEffectiveWeight(share);
      this.stand.setEffectiveWeight(1 - share);
      this.walk.timeScale = Math.min(2.2, Math.max(0.6, pace / 1.02));
    }
    this.mixer.update(dt);
    this.root.updateMatrixWorld(true);
    this.hold();
  }

  /** Puts the phone into the fingers: screen to the face, or flat against the ear. */
  private hold() {
    const [head, hand, middle, up, face, side, p] = v;
    this.head.getWorldPosition(head);
    this.hand.getWorldPosition(hand);
    middle.set(0, 0, 0);
    for (const f of this.grip) middle.add(f.getWorldPosition(p).multiplyScalar(0.25));
    const calling = middle.y > head.y - 0.12;
    head.y += calling ? 0.02 : 0.08;
    up.copy(middle).sub(hand).normalize();
    if (calling) up.y += 0.9;
    face.copy(head).sub(middle).normalize();
    side.crossVectors(up, face).normalize();
    up.crossVectors(face, side).normalize();
    middle.addScaledVector(up, calling ? -0.01 : 0.034).addScaledVector(face, calling ? 0.012 : 0.016);
    basis.makeBasis(side, up, face).setPosition(middle);
    basis.premultiply(inverse.copy(this.root.matrixWorld).invert());
    basis.decompose(this.phone.position, this.phone.quaternion, this.phone.scale);
  }
}

export async function load(onProgress: (share: number) => void) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  let done = 0;
  return Promise.all(
    ["man", "woman", "caller"].map(async (name) => {
      const gltf = await loader.loadAsync(file(`street/${name}.glb`));
      onProgress(++done / 3);
      return gltf;
    }),
  );
}
