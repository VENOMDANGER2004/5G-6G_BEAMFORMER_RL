import { lazy, Suspense, useRef } from "react";
import { useVisible } from "@/lib/useVisible";
import { reducedMotion } from "@/lib/utils";

const CREDITS: [name: string, href: string, use: string][] = [
  ["Three.js", "https://threejs.org", "the lake, the letters and the fireflies"],
  ["GSAP", "https://gsap.com", "the opening and the scroll story"],
  ["vgpu", "https://vgpu.sh", "the film sheet, in the browser and in Node.js"],
  ["Paper Shaders", "https://shaders.paper.design", "the fluted glass"],
  ["Shaders", "https://github.com/shader-effects-inc/shaders", "the water you are looking at now"],
  ["Canvas UI", "https://canvasui.dev", "the shattering card"],
  ["p5.js", "https://p5js.org", "the pond"],
  ["Motion", "https://motion.dev", "menus and small changes"],
  ["beUI", "https://beui.dev", "the wave sliders"],
  ["Magic UI", "https://magicui.design", "the counting number and the phone"],
  ["Horizon UI", "https://horizon-ui.com", "the progress bars"],
  ["Anatomy", "https://github.com/wheresryan22/anatomy", "the drawing of the machine"],
  ["Rocketbox", "https://github.com/microsoft/Microsoft-Rocketbox", "the people on the street, by Microsoft"],
  ["Unslop", "https://github.com/heydamir/unslop", "the design review"],
];

const FooterWater = lazy(() => import("./FooterWater"));

export function Footer() {
  const root = useRef<HTMLElement>(null);
  const near = useVisible(root, "300px", true);
  // It needs WebGPU. Without it, the still gradient underneath stays.
  const live = near && "gpu" in navigator && !reducedMotion();
  return (
    <footer className="footer" ref={root}>
      {live && (
        <Suspense fallback={null}>
          <FooterWater />
        </Suspense>
      )}
      <div className="footer-in">
        <p className="footer-line">Listen for one voice. Let the rest go still.</p>
        <div className="footer-cols">
          <div>
            <h2>The project</h2>
            <p>
              A 6G beamformer that learns from signal reports alone. Built by Vaibhav Sharma, Electronics and Communication Engineering, Thapar Institute, Patiala.
            </p>
            <p className="footer-links">
              <a href="https://github.com/VENOMDANGER2004/5G-6G_BEAMFORMER_RL">Source code</a>
              <a href="https://github.com/VENOMDANGER2004">More projects</a>
              <a href="https://www.linkedin.com/in/vaibhav-sharma-59598a286">LinkedIn</a>
              <a href="#top">Back to the fog</a>
            </p>
          </div>
          <div>
            <h2>Made with</h2>
            <ul>
              {CREDITS.map(([name, href, use]) => (
                <li key={name}>
                  <a href={href}>{name}</a> <span>{use}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </footer>
  );
}
