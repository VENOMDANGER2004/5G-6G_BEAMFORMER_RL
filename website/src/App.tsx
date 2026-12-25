import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useCallback, useEffect, useState } from "react";
import { Code } from "./components/Code";
import { Footer } from "./components/Footer";
import { Frames } from "./components/Frames";
import { Game } from "./components/Game";
import { Header } from "./components/Header";
import { LakeCanvas } from "./components/LakeCanvas";
import { Loader } from "./components/Loader";
import { Machine } from "./components/Machine";
import { Pond } from "./components/Pond";
import { Results } from "./components/Results";
import { Story } from "./components/Story";
import { Words } from "./components/Words";

export function App() {
  const [progress, setProgress] = useState(0.1);
  const [ready, setReady] = useState(false);
  const [open, setOpen] = useState(false);
  const onReady = useCallback(() => setReady(true), []);
  const onDone = useCallback(() => setOpen(true), []);

  useEffect(() => {
    // The header gets a solid ground once the page has left the lake.
    const sheet = ScrollTrigger.create({
      trigger: ".sheet",
      start: "top 60px",
      end: "max",
      onEnter: () => document.documentElement.toggleAttribute("data-ashore", true),
      onLeaveBack: () => document.documentElement.toggleAttribute("data-ashore", false),
    });
    document.fonts.ready.then(() => ScrollTrigger.refresh());
    return () => sheet.kill();
  }, []);

  return (
    <>
      <a className="skip" href="#words">
        Skip the animation and read
      </a>
      <Header />
      <LakeCanvas onProgress={setProgress} onReady={onReady} />
      <main>
        <Story />
        <Game />
        <div className="sheet">
          <Words />
          <Machine />
          <Pond />
          <Frames />
          <Results />
          <Code />
        </div>
      </main>
      <Footer />
      {!open && <Loader progress={progress} ready={ready} onDone={onDone} />}
    </>
  );
}
