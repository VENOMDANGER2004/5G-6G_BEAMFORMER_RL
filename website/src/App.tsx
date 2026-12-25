import { ScrollTrigger } from "gsap/ScrollTrigger";
import { AnimatePresence } from "motion/react";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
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
import { StreetDoor } from "./components/street/StreetDoor";
import { Words } from "./components/Words";

const RealLife = lazy(() => import("./components/street/RealLife"));
const STREET = "#in-real-life";

/** The street view has an address of its own, so it can be linked to and the back button closes it. */
function useStreet() {
  const [open, setOpen] = useState(location.hash === STREET);
  const [origin, setOrigin] = useState<[number, number]>([innerWidth / 2, innerHeight / 2]);
  const inside = useRef(false);
  useEffect(() => {
    const press = (e: PointerEvent) => setOrigin([e.clientX, e.clientY]);
    const change = () => {
      inside.current = location.hash === STREET;
      setOpen(inside.current);
    };
    addEventListener("pointerdown", press, { passive: true });
    addEventListener("hashchange", change);
    return () => {
      removeEventListener("pointerdown", press);
      removeEventListener("hashchange", change);
    };
  }, []);
  const close = useCallback(() => {
    if (inside.current) return history.back();
    // Opened straight from a link: there is no page to go back to.
    history.replaceState(null, "", location.pathname);
    setOpen(false);
  }, []);
  return { open, origin, close };
}

export function App() {
  const street = useStreet();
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
          <StreetDoor />
          <Machine />
          <Pond />
          <Frames />
          <Results />
          <Code />
        </div>
      </main>
      <Footer />
      <AnimatePresence>
        {street.open && (
          <Suspense key="street" fallback={null}>
            <RealLife origin={street.origin} onClose={street.close} />
          </Suspense>
        )}
      </AnimatePresence>
      {!open && <Loader progress={progress} ready={ready} onDone={onDone} />}
    </>
  );
}
