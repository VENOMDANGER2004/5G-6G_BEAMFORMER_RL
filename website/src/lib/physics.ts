/** The same array physics as beamformer/physics.py: 8 elements, half a wavelength apart, phase only. */

export const N = 8;
export const USER_DB = 10;
export const TARGET_DB = 15;
export const FLOOR_DB = 10;
export const SECTOR = 60;

export type Interferer = readonly [angle: number, powerDb: number];

const RAD = Math.PI / 180;
export const undb = (x: number) => 10 ** (x / 10);
export const db = (x: number) => 10 * Math.log10(Math.max(x, 1e-12));
const mod360 = (x: number) => ((Math.round(x) % 360) + 360) % 360;

/** Phases (degrees) that point the beam at an angle. */
export const steer = (angle: number): number[] =>
  Array.from({ length: N }, (_, n) => mod360(-180 * n * Math.sin(angle * RAD)));

/** Power gain of a beam toward an angle; the most it can reach is 8. */
export function gain(phases: readonly number[], angle: number): number {
  const u = Math.PI * Math.sin(angle * RAD);
  let re = 0;
  let im = 0;
  for (let n = 0; n < N; n++) {
    const a = phases[n] * RAD + u * n;
    re += Math.cos(a);
    im += Math.sin(a);
  }
  return (re * re + im * im) / N;
}

/** How clearly the user comes through, in dB. */
export function sinr(phases: readonly number[], user: number, interferers: readonly Interferer[]): number {
  let noise = 1;
  for (const [angle, p] of interferers) noise += undb(p) * gain(phases, angle);
  return db((undb(USER_DB) * gain(phases, user)) / noise);
}

export const reward = (db_: number) => Math.min(1, Math.max(0, (db_ - FLOOR_DB) / (TARGET_DB - FLOOR_DB)));

/** Points at `user` and calms the water toward every interferer: one element at a time, over a grid. */
export function shape(user: number, interferers: readonly Interferer[]): number[] {
  if (!interferers.length) return steer(user);
  const sources = [[user, USER_DB] as Interferer, ...interferers].map(([a, p]) => ({
    u: Math.PI * Math.sin(a * RAD),
    p: undb(p) / N,
  }));
  let best: number[] = steer(user);
  let bestScore = -Infinity;
  for (const offset of [0, 4, -4]) {
    const phases = steer(user + offset);
    let score = -Infinity;
    for (let sweep = 0; sweep < 6; sweep++) {
      const step = sweep < 3 ? 6 : 2;
      for (let k = 0; k < N; k++) {
        const rest = sources.map(({ u }) => {
          let re = 0;
          let im = 0;
          for (let n = 0; n < N; n++) {
            if (n === k) continue;
            const a = phases[n] * RAD + u * n;
            re += Math.cos(a);
            im += Math.sin(a);
          }
          return [re, im];
        });
        for (let deg = 0; deg < 360; deg += step) {
          let signal = 0;
          let noise = 1;
          for (let s = 0; s < sources.length; s++) {
            const a = deg * RAD + sources[s].u * k;
            const re = rest[s][0] + Math.cos(a);
            const im = rest[s][1] + Math.sin(a);
            const power = sources[s].p * (re * re + im * im);
            if (s === 0) signal = power;
            else noise += power;
          }
          if (signal / noise > score) {
            score = signal / noise;
            phases[k] = deg;
          }
        }
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = [...phases];
    }
  }
  return best;
}

/** User angle after k steps: straight travel that turns around at the edge of the sector. */
export function userAt(start: number, direction: number, speed: number, k: number): number {
  if (!speed) return start;
  const edge = Math.floor((SECTOR - direction * start) / speed);
  return start + direction * speed * (k <= edge ? k : 2 * edge - k);
}

/** Small seeded random generator, so a round of the game can be replayed. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const gaussian = (random: () => number) =>
  Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
