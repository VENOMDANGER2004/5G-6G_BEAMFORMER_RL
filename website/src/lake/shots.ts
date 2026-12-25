/** Camera positions and light for every scene of the page, for wide and for tall screens. */

export interface Shot {
  eye: number[];
  look: number[];
  fov: number;
  /** 0: white morning fog, 1: clear blue hour. */
  mood: number;
  fog: number;
  /** Moves the picture inside the screen, as a fraction of its width and height. */
  shift: [number, number];
}

const shot = (eye: number[], look: number[], fov: number, mood: number, fog: number, shift: [number, number] = [0, 0]): Shot => ({ eye, look, fov, mood, fog, shift });

export type ShotName = "hero" | "one" | "eight" | "someone" | "noise" | "guesses" | "lifts" | "still" | "play";

export const WIDE: Record<ShotName, Shot> = {
  hero: shot([-2.0, 1.25, 9.4], [0.35, 0.95, 0], 38, 0, 0.92, [0, -0.09]),
  one: shot([-7, 7.5, 9.5], [0, 0, -5], 38, 0.05, 0.42, [-0.14, 0]),
  eight: shot([-9, 12, 10], [0, 0, -9], 38, 0.12, 0.3, [-0.15, 0]),
  someone: shot([-1.6, 2.6, 11], [0.6, 1.3, -14], 38, 0.22, 0.6, [-0.12, 0]),
  noise: shot([1, 6.8, 18], [2.6, 0.2, -14], 48, 0.68, 0.18, [-0.13, 0]),
  guesses: shot([1, 7.4, 16.5], [2.6, 1.4, -15], 49, 0.9, 0.17, [-0.12, 0.02]),
  lifts: shot([1, 10, 18], [2.6, 0, -14], 48, 0.96, 0.05, [-0.13, 0]),
  still: shot([0, 36, 0.5], [0, 0, -10.6], 42, 1, 0, [-0.14, 0]),
  play: shot([0, 36, 0.5], [0, 0, -10.6], 43, 1, 0, [-0.135, 0]),
};

export const TALL: Record<ShotName, Shot> = {
  hero: shot([-6.4, 2.5, 20], [-0.15, 0.45, 0], 50, 0, 0.6, [0, -0.1]),
  one: shot([-6, 14, 17], [0.4, 0, -4.5], 50, 0.05, 0.34, [0, 0.16]),
  eight: shot([-5, 18, 17], [0.9, 0, -8], 50, 0.12, 0.24, [0, 0.19]),
  someone: shot([-2, 6.5, 23], [-0.6, 0.6, -12], 52, 0.22, 0.42, [0.05, 0.15]),
  noise: shot([0, 24, 38], [0, 0, -12], 64, 0.66, 0.1, [0, 0.17]),
  guesses: shot([0, 20, 38], [0, 1, -13], 64, 0.86, 0.12, [0, 0.17]),
  lifts: shot([0, 27, 37], [0, 0, -12.5], 64, 0.95, 0.04, [0, 0.17]),
  still: shot([0, 76, 1], [0, 0, -10.6], 57, 1, 0, [0.02, 0.21]),
  play: shot([0, 76, 1], [0, 0, -10.6], 52, 1, 0, [0, 0.235]),
};

const mixN = (a: number, b: number, t: number) => a + (b - a) * t;

export const blend = (a: Shot, b: Shot, t: number): Shot => ({
  eye: a.eye.map((v, i) => mixN(v, b.eye[i], t)),
  look: a.look.map((v, i) => mixN(v, b.look[i], t)),
  fov: mixN(a.fov, b.fov, t),
  mood: mixN(a.mood, b.mood, t),
  fog: mixN(a.fog, b.fog, t),
  shift: [mixN(a.shift[0], b.shift[0], t), mixN(a.shift[1], b.shift[1], t)],
});

const DEG = Math.PI / 180;
const widen = (fov: number, by: number) => (2 * Math.atan(Math.tan((fov * DEG) / 2) * by)) / DEG;

/** Adapts the shots to one window size. The shots above were framed at 1440 x 810 and 390 x 844. */
export function fit(shots: Record<ShotName, Shot>, w: number, h: number): Record<ShotName, Shot> {
  const out = { ...shots };
  if (w / h < 0.8) {
    // On a short phone the buttons come closer to the letters, so the letters move down.
    out.hero = { ...shots.hero, shift: [0, shots.hero.shift[1] - Math.max(0, 760 - h) * 0.0011] };
    return out;
  }
  const narrow = Math.max(1, 1.62 / (w / h));
  // Beside the text there is less room on a small window: step back and move the scene further over.
  const beside = Math.min(1.7, Math.max(1, (1440 / w) ** 1.5));
  const back = 1 + 0.25 * Math.min(1, (beside - 1) / 0.7);
  for (const name of Object.keys(shots) as ShotName[]) {
    const s = shots[name];
    out[name] = { ...s, fov: widen(s.fov, narrow * (name === "hero" ? 1 : back)), shift: [s.shift[0] * beside, s.shift[1]] };
  }
  if (h < 620) out.hero = { ...out.hero, shift: [0, -0.22] };
  // Seen from above, the whole fan of 120 degrees has to fit in the space right of the panel.
  const edge = Math.min(80, Math.max(20, w * 0.05));
  const panel = Math.min(w * 0.5, edge + 372);
  const room = w - panel;
  const above = (s: Shot, half: number): Shot => {
    const height = s.eye[1];
    const natural = h / (2 * height * Math.tan((s.fov * DEG) / 2));
    const scale = Math.min(natural, (room / 2 - 30) / half);
    return { ...s, fov: (2 * Math.atan(h / (2 * height * scale))) / DEG, shift: [0.5 - (panel + room / 2) / w, 0] };
  };
  out.still = above(shots.still, 17.5);
  out.play = above(shots.play, 19.4);
  return out;
}
