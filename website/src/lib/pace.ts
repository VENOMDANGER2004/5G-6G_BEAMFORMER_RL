/**
 * Chooses how sharp the lake is drawn. A device that cannot keep up gets fewer pixels. But a browser can
 * also hold the page back itself, in a background window or in battery saver, and then fewer pixels only
 * make the picture blurry. So the pace checks whether going down helped, and undoes it if it did not.
 */
const STEPS = [1, 0.85, 0.7, 0.55];
/** Longer than this between two frames, and the page was held back or away. No device is this slow. */
const PAUSE = 0.6;
/** Seconds of frames to look at before judging the lowest step. */
const TRIAL = 1.5;

export class Pace {
  private at = 0;
  private slow = 0;
  private mean = 0;
  private full = 0;
  private limit = 0.026;
  private trial = 0;

  get quality() {
    return STEPS[this.at];
  }

  /** Call once per frame with the seconds since the last one. True when the quality has changed. */
  frame(gap: number): boolean {
    if (gap > PAUSE) return false;
    this.mean += (gap - this.mean) * (this.mean ? 1 - Math.exp(-3 * gap) : 1);
    if (this.trial > 0) {
      this.trial -= gap;
      if (this.trial > 0 || this.mean < this.full * 0.85) return false;
      // A third of the pixels and no faster: something else sets the pace. Only react to worse than this.
      this.limit = this.mean * 1.3;
      this.at = 0;
      this.slow = 0;
      return true;
    }
    if (this.at === STEPS.length - 1) return false;
    this.slow += ((gap > this.limit ? 1 : 0) - this.slow) * (1 - Math.exp(-1.2 * gap));
    if (this.slow < 0.75) return false;
    if (this.at === 0) this.full = this.mean;
    this.at++;
    this.slow = 0;
    if (this.at === STEPS.length - 1) this.trial = TRIAL;
    return true;
  }
}
