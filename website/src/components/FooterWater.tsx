import { CursorTrail, LinearGradient, Shader } from "shaders/react";

/** A cursor trail over a gradient, from the Shaders library. */
export default function FooterWater() {
  return (
    // The library reports performance figures to its makers for some visitors. This page does not take part.
    <Shader className="footer-water" disableTelemetry>
      <LinearGradient colorA="#0b2a35" colorB="#03141b" angle={90} />
      <CursorTrail colorA="#7fc4c4" colorB="#ffa04d" />
    </Shader>
  );
}
