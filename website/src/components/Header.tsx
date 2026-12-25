import { Menu, Smartphone, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { input } from "@/lib/stage";
import { reducedMotion } from "@/lib/utils";

const REPO = "https://github.com/VENOMDANGER2004/5G-6G_BEAMFORMER_RL";
const LINKS = [
  ["#story", "Story"],
  ["#play", "Play"],
  ["#words", "Real names"],
  ["#run", "The run"],
  ["#results", "Results"],
  ["#code", "Code"],
];

/** Eight bars, one per letter, at the heights of the timings the letters use right now. */
function Mark() {
  const bars = useRef<SVGGElement>(null);
  useEffect(() => {
    if (reducedMotion()) return;
    let raf = 0;
    const height = new Array(8).fill(10);
    const draw = () => {
      raf = requestAnimationFrame(draw);
      if (document.hidden) return;
      bars.current?.childNodes.forEach((node, i) => {
        height[i] += (6 + 12 * (0.5 + 0.5 * Math.cos((input.phases[i] * Math.PI) / 180)) - height[i]) * 0.08;
        (node as SVGRectElement).setAttribute("y", String(20 - height[i]));
        (node as SVGRectElement).setAttribute("height", String(height[i]));
      });
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <svg viewBox="0 0 31 20" width="31" height="20" aria-hidden="true">
      <g ref={bars} fill="currentColor">
        {Array.from({ length: 8 }, (_, i) => (
          <rect key={i} x={i * 4} y={8} width="3" height="12" />
        ))}
      </g>
    </svg>
  );
}

export function Header() {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    addEventListener("keydown", close);
    return () => removeEventListener("keydown", close);
  }, [open]);

  return (
    <header className="header">
      <a className="brand" href="#top" aria-label="Beamform, back to the top">
        <Mark />
        <span>Beamform</span>
      </a>
      <nav className="nav-wide" aria-label="Sections">
        {LINKS.map(([href, label]) => (
          <a key={href} href={href}>
            {label}
          </a>
        ))}
      </nav>
      <a className="nav-repo" href={REPO}>
        GitHub
      </a>
      <a className="nav-street" href="#in-real-life">
        <Smartphone size={16} aria-hidden="true" />
        In real life
      </a>
      <button ref={button} className="nav-button" type="button" aria-expanded={open} aria-controls="menu" onClick={() => setOpen((v) => !v)}>
        {open ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
        <span className="sr-only">{open ? "Close menu" : "Open menu"}</span>
      </button>
      <AnimatePresence>
        {open && (
          <motion.nav
            id="menu"
            className="menu"
            aria-label="Sections"
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
          >
            {[...LINKS, ["#in-real-life", "In real life"], [REPO, "GitHub"]].map(([href, label]) => (
              <a key={href} href={href} onClick={() => setOpen(false)}>
                {label}
              </a>
            ))}
          </motion.nav>
        )}
      </AnimatePresence>
    </header>
  );
}
