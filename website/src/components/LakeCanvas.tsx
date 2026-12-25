import { useEffect, useRef, useState } from "react";
import { loadBelief } from "@/lib/data";
import { emitFrame, input, stage } from "@/lib/stage";
import { file, reducedMotion } from "@/lib/utils";

interface Props {
  onProgress: (share: number) => void;
  onReady: () => void;
}

/** The one 3D canvas behind the story and the game. */
export function LakeCanvas({ onProgress, onReady }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let gone = false;
    onProgress(0.25);
    import("@/lake/Lake")
      .then(({ Lake }) => {
        if (gone || !canvas.current) return;
        const lake = new Lake(canvas.current, input, reducedMotion());
        lake.onFrame = emitFrame;
        stage.lake = lake;
        onProgress(0.7);
        lake.start();
        // Two frames compile the shaders; only then is it worth lifting the curtain.
        requestAnimationFrame(() => requestAnimationFrame(() => !gone && onReady()));
        loadBelief().then((b) => !gone && lake.setBelief(b)).catch(() => undefined);
      })
      .catch(() => {
        if (gone) return;
        setFailed(true);
        document.documentElement.dataset.flat = ""; // no 3D here: the story runs over a still picture
        onReady();
      });
    return () => {
      gone = true;
      stage.lake?.destroy();
      stage.lake = null;
    };
  }, [onProgress, onReady]);

  return (
    <div className="lake" aria-hidden="true">
      {failed ? <img src={file("img/lake-hero.webp")} alt="" /> : <canvas ref={canvas} />}
    </div>
  );
}
