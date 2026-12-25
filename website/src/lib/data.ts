import episodes from "@/data/episodes.json";
import results from "@/data/results.json";
import type { Interferer } from "./physics";
import { file } from "./utils";

export interface Step {
  user: number;
  phases: number[];
  report: number;
  sinr: number;
  reward: number;
  /** What a beam pointed straight at the user would have reached. */
  point: number;
  /** How far apart the guesses about the user are, in degrees. */
  spread: number;
}

export interface Episode {
  task: string;
  seed: number;
  start: number;
  direction: number;
  speed: number;
  noise: number;
  interferers: Interferer[];
  steps: Step[];
  score: number;
  success: boolean;
}

export type Level = "easy" | "medium" | "hard";

export const story = episodes.story as unknown as Episode & { hypotheses: number; columns: number };
export const game = episodes.game as unknown as Record<Level, Episode[]>;

interface Row {
  score_mean: number;
  success_rate: number;
  score_ci95: number;
}
export const taskRows = results.tasks as unknown as (Row & { task: string; agent: string })[];
export const stressRows = results.stress as unknown as (Row & { world: string; agent: string })[];

export const OLD_AGENT = "Q-learning tracker (RL)";
export const NEW_AGENT = "Belief planner (model-based RL)";

/** The 2,000 guesses after every wave: belief[wave][column][guess], as half degrees from -60. */
export async function loadBelief(): Promise<Uint8Array[][]> {
  const bytes = new Uint8Array(await (await fetch(file("data/belief.bin"))).arrayBuffer());
  const { hypotheses: n, columns } = story;
  return Array.from({ length: story.steps.length + 1 }, (_, k) =>
    Array.from({ length: columns }, (_, c) => bytes.subarray((k * columns + c) * n, (k * columns + c + 1) * n)),
  );
}
