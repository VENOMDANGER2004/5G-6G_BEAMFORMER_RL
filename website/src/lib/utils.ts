import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (t: number) => t * t * (3 - 2 * t);
export const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A clarity in dB, in words a beginner can use. */
export const inWords = (sinr: number) =>
  sinr >= 15 ? "Clear" : sinr >= 10 ? "Muffled" : sinr >= 0 ? "Barely there" : "Lost in the noise";

/** Address of a file from public/, also when the site does not live at the root of its domain. */
export const file = (path: string) => new URL(`${import.meta.env.BASE_URL}${path}`, document.baseURI).href;
