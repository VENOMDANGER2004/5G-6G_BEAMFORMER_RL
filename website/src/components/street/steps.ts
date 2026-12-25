import type { View } from "@/street/Street";

export type Mode = "single" | "point" | "calm";

export interface StreetStep {
  title: string;
  text: string;
  view: View;
  see: number;
  mode: Mode;
  others: boolean;
  /** Where the man stands, in metres along the pavement. */
  x: number;
  /** What the visitor can do in this step. */
  tool?: "walk" | "calm" | "free";
  next: string;
}

export const STEPS: StreetStep[] = [
  {
    title: "It starts with a video call",
    text: "He is talking to a friend. Her picture reaches his phone through the air, as radio waves. Nobody can see those, so this looks like any other evening.",
    view: "face",
    see: 0,
    mode: "calm",
    others: false,
    x: 0,
    next: "Make the signal visible",
  },
  {
    title: "One antenna fills the whole street",
    text: "An ordinary antenna sends everywhere at once. Most of its signal lands on walls, windows and empty road. Only a little reaches his phone, and the picture breaks up.",
    view: "wide",
    see: 1,
    mode: "single",
    others: false,
    x: 1.5,
    next: "Look inside the box",
  },
  {
    title: "Many small antennas in one box",
    text: "The flat box on the lamp post is a 5G antenna. Under its cover sit rows of small antennas, 64 of them here. One row of eight lights up: the same eight as the letters in the lake.",
    view: "panel",
    see: 1,
    mode: "point",
    others: false,
    x: 1.5,
    next: "Let the eight work together",
  },
  {
    title: "Eight antennas, one beam",
    text: "Each antenna starts a moment after its neighbour. The waves add up toward his phone and cancel out elsewhere. Walk him along the street: nothing on the lamp post turns, but the beam follows.",
    view: "beam",
    see: 1,
    mode: "point",
    others: false,
    x: 1.5,
    tool: "walk",
    next: "How does it find him?",
  },
  {
    title: "His phone sends reports",
    text: "The antenna has no camera. The phone keeps sending back short reports, the orange pulses, that say how well it hears. In this project, the agent works out the direction from those numbers alone.",
    view: "report",
    see: 1,
    mode: "point",
    others: false,
    x: 1.5,
    next: "Add two more phones",
  },
  {
    title: "Two more calls on the same channel",
    text: "Two people nearby are talking through another antenna, on the same frequency. To this one they are only noise. Pointing at him isn’t enough, so it also goes quiet toward the two of them.",
    view: "above",
    see: 1,
    mode: "calm",
    others: true,
    x: 4,
    tool: "calm",
    next: "Try it yourself",
  },
  {
    title: "Now it’s your street",
    text: "Drag him along the pavement. Then try it next to a pink phone: when two phones stand in the same direction, no beam can tell them apart.",
    view: "above",
    see: 1,
    mode: "calm",
    others: true,
    x: 4,
    tool: "free",
    next: "Start again",
  },
];
