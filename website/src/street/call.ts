import { file } from "@/lib/utils";

/**
 * The video call on his phone. The clearer the signal, the sharper the picture: below 15 dB it breaks into
 * blocks and skips, below 0 dB it stops. One canvas feeds both the phone in the scene and the phone on the page.
 */
export class Call {
  readonly canvas = document.createElement("canvas");
  /** Signal in dB; the picture eases toward it. */
  signal = 17;
  /** Called after every new picture. */
  onDraw?: () => void;
  private g: CanvasRenderingContext2D;
  private small = document.createElement("canvas");
  private s: CanvasRenderingContext2D;
  private video = document.createElement("video");
  private poster = new Image();
  private shown = 17;
  private since = 9;

  constructor(private calm: boolean) {
    this.canvas.width = 225;
    this.canvas.height = 500;
    this.g = this.canvas.getContext("2d")!;
    this.s = this.small.getContext("2d")!;
    this.poster.onload = () => this.draw();
    this.poster.src = file("street/call.webp");
    if (calm) return;
    Object.assign(this.video, { muted: true, loop: true, playsInline: true, preload: "auto", src: file("street/call.mp4") });
    this.play();
  }

  /** Browsers may refuse to start a video before the first tap, so this is called again on taps. */
  play() {
    if (!this.calm && this.video.paused) this.video.play().catch(() => undefined);
  }

  stop() {
    this.video.pause();
    this.video.removeAttribute("src");
    this.video.load();
  }

  update(dt: number) {
    this.shown += (this.signal - this.shown) * (1 - Math.exp(-2.5 * dt));
    this.since += dt;
    const wait = this.shown >= 14.5 ? 0.05 : this.shown >= 9 ? 0.16 : this.shown >= 0 ? 0.6 : 2.4;
    if (this.since < wait) return;
    this.since = 0;
    this.draw();
  }

  private draw() {
    const { g, s, small, canvas } = this;
    const [w, h] = [canvas.width, canvas.height];
    const live = this.video.readyState >= 2;
    const source: CanvasImageSource = live ? this.video : this.poster;
    const [sw, sh] = live ? [this.video.videoWidth, this.video.videoHeight] : [this.poster.naturalWidth, this.poster.naturalHeight];
    if (!sw) return;
    const cut = Math.min(sw, (sh * w) / h);
    const block = this.shown >= 14.5 ? 1 : Math.round(3 + (14.5 - Math.max(-4, this.shown)) * 1.15);
    small.width = Math.max(8, Math.round(w / block));
    small.height = Math.max(16, Math.round(h / block));
    s.drawImage(source, (sw - cut) / 2, 0, cut, sh, 0, 0, small.width, small.height);
    g.imageSmoothingEnabled = block === 1;
    g.drawImage(small, 0, 0, w, h);
    // Lost pieces of the picture stay where they were or slip sideways.
    const lost = block === 1 ? 0 : Math.round((14.5 - this.shown) * 0.9);
    for (let i = 0; i < lost; i++) {
      const y = Math.floor((Math.random() * h) / block) * block;
      const tall = block * (1 + Math.floor(Math.random() * 2));
      g.drawImage(canvas, 0, y, w, tall, (Math.random() - 0.5) * block * 4, y, w, tall);
    }
    if (this.shown < 0) {
      g.fillStyle = "rgba(6, 20, 26, .55)";
      g.fillRect(0, 0, w, h);
    }
    this.onDraw?.();
  }
}
