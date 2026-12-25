import { type RefObject, useEffect, useState } from "react";

const covers = new Set<(covered: boolean) => void>();
let covered = false;
/** The street view lies over the whole page. Everything below it can stop drawing. */
export function cover(on: boolean) {
  covered = on;
  for (const tell of covers) tell(on);
}

/** True while the element is near the screen; `once` keeps it true, for loading heavy parts only when needed. */
export function useVisible(ref: RefObject<Element | null>, margin = "0px", once = false): boolean {
  const [visible, setVisible] = useState(false);
  const [under, setUnder] = useState(covered);
  useEffect(() => {
    if (!ref.current) return;
    const seen = new IntersectionObserver(
      ([entry]) => {
        setVisible(entry.isIntersecting);
        if (entry.isIntersecting && once) seen.disconnect();
      },
      { rootMargin: margin },
    );
    seen.observe(ref.current);
    covers.add(setUnder);
    return () => {
      seen.disconnect();
      covers.delete(setUnder);
    };
  }, [ref, margin, once]);
  return visible && (once || !under);
}
