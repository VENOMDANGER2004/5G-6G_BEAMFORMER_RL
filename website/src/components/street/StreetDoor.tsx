import { useState } from "react";
import { file } from "@/lib/utils";

/** The same corner twice, as eyes see it and with the signal made visible. Pull the edge across, or walk in. */
export function StreetDoor() {
  const [edge, setEdge] = useState(46);
  const picture = (name: string, alt: string) => (
    <picture>
      <source media="(max-aspect-ratio: 4/5)" srcSet={file(`img/street-${name}-tall.webp`)} width={900} height={1200} />
      <img src={file(`img/street-${name}-wide.webp`)} width={1760} height={880} alt={alt} loading="lazy" />
    </picture>
  );
  return (
    <section className="sheet-section door" id="real-life" aria-labelledby="door-title">
      <div className="door-text">
        <h2 id="door-title">The same thing, on your street</h2>
        <p>Every evening, antennas on lamp posts and rooftops do what the letters did in the lake. Pull the line to see what a street would look like if signals were visible.</p>
        <a className="button" href="#in-real-life">
          Walk into the street
        </a>
      </div>
      <div className="door-view" style={{ ["--edge-at" as string]: `${edge}%` }}>
        {picture("plain", "A man on a wet street in the evening, looking at his phone. Shops are lit behind the road.")}
        <div className="door-over">{picture("beam", "The same street with the signal drawn in: a beam runs from an antenna on a lamp post to the man's phone.")}</div>
        <i className="door-edge" aria-hidden="true" />
        <input type="range" min={0} max={100} value={edge} onChange={(e) => setEdge(Number(e.target.value))} aria-label="Pull the line between the ordinary street and the visible signal" />
        <span aria-hidden="true">What you see</span>
        <span aria-hidden="true">What is there</span>
      </div>
    </section>
  );
}
