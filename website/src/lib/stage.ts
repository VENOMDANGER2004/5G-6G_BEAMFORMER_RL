import type { Lake, LakeInput } from "@/lake/Lake";
import { fit, type ShotName, type Shot, TALL, WIDE } from "@/lake/shots";
import { steer } from "./physics";

/**
 * The page and the lake share this object: sections write what they want to see, the lake reads it
 * on every frame. Keeping it outside React means scrolling never re-renders anything.
 */
export const input: LakeInput = {
  shot: WIDE.hero,
  phases: steer(-14),
  active: new Array(8).fill(1),
  lantern: 0,
  lanternAngle: 0,
  boats: 0,
  boatAngles: [],
  flies: 0,
  spread: 1,
  crest: 0,
  pointer: true,
};

export const stage: { lake: Lake | null; owner: "story" | "play" } = { lake: null, owner: "story" };

let framed: Record<ShotName, Shot> = WIDE;
let framedFor = "";
/** The camera shots for this window, reframed so that text and lake never fight for the same place. */
export function shots(): Record<ShotName, Shot> {
  const key = `${innerWidth}x${innerHeight}`;
  if (key !== framedFor) {
    framedFor = key;
    framed = fit(innerWidth / innerHeight < 0.8 ? TALL : WIDE, innerWidth, innerHeight);
  }
  return framed;
}

type Listener = (lake: Lake) => void;
const listeners = new Set<Listener>();

/** Run something on every drawn frame, before the frame is drawn. */
export function onFrame(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export const emitFrame: Listener = (lake) => {
  for (const fn of listeners) fn(lake);
};
