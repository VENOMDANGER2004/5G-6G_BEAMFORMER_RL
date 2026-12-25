import { type RefObject, useEffect, useState } from "react";

/** True while the element is near the screen; `once` keeps it true, for loading heavy parts only when needed. */
export function useVisible(ref: RefObject<Element | null>, margin = "0px", once = false): boolean {
  const [visible, setVisible] = useState(false);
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
    return () => seen.disconnect();
  }, [ref, margin, once]);
  return visible;
}
