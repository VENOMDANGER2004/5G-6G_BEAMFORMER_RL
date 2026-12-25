import gsap from "gsap";
import { useEffect, useRef } from "react";
import { stage } from "@/lib/stage";
import { reducedMotion } from "@/lib/utils";

interface Props {
  progress: number;
  ready: boolean;
  onDone: () => void;
}

/** Eight bars fill while the lake loads. Then the fog opens and the eight letters rise from the water. */
export function Loader({ progress, ready, onDone }: Props) {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const bars = root.current?.querySelectorAll(".loader-bar i");
    if (bars) gsap.to(bars, { scaleY: ready ? 1 : progress, duration: 0.7, stagger: 0.05, ease: "power2.out" });
  }, [progress, ready]);

  useEffect(() => {
    if (!ready || !root.current) return;
    const rise = stage.lake?.rise;
    const quick = reducedMotion();
    const t = gsap.timeline({ onComplete: onDone });
    t.to(".loader-bar", { yPercent: 60, opacity: 0, duration: quick ? 0.01 : 0.5, stagger: quick ? 0 : 0.045, ease: "power2.in" }, quick ? 0 : 0.45);
    t.to(root.current, { opacity: 0, duration: quick ? 0.2 : 1.4, ease: "power1.inOut" }, "-=0.25");
    if (rise) t.to(rise, { endArray: new Array(8).fill(1), duration: quick ? 0.01 : 2.2, ease: "power3.out" }, "<0.1");
    t.from(".hero-copy > *", { opacity: 0, y: quick ? 0 : 18, duration: 0.8, stagger: 0.12, ease: "power2.out", clearProps: "all" }, "<0.9");
    return () => {
      t.progress(1).kill();
    };
  }, [ready, onDone]);

  return (
    <div className="loader" ref={root} role="status" aria-label="Loading the lake">
      <div className="loader-row">
        {Array.from({ length: 8 }, (_, i) => (
          <span className="loader-bar" key={i}>
            <i />
          </span>
        ))}
      </div>
    </div>
  );
}
