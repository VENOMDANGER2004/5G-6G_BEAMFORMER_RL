/** Shaders of the street. Distances are in metres, the antenna hangs at (0, uMast, 0) and faces -z. */

/**
 * What the eight antennas add up to in one direction, as a point whose distance from zero is the strength (0 to 1).
 * The sum is worked out once per frame for 512 directions (see Street.ts), so that no pixel has to add up waves.
 */
const beam = /* glsl */ `
  uniform sampler2D uFan;
  uniform float uSee;    // 0: what eyes see, 1: radio made visible
  uniform float uTime;
  uniform float uMast;
  uniform float uForce;  // how bright the beam is drawn, for the picture only
  vec2 fan(float s) { return texture2D(uFan, vec2(s * 0.5 + 0.5, 0.5)).rg; }
  // The wave at a distance, -1 to 1.
  float crest(vec2 f, float r) {
    float a = r * 5.2 - uTime * 5.5;
    return (cos(a) * f.x - sin(a) * f.y) / max(length(f), 1e-3);
  }
`;

const noise = /* glsl */ `
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float value(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  float cloud(vec2 p) { return 0.5 * value(p) + 0.3 * value(p * 2.1 + 7.0) + 0.2 * value(p * 4.3 + 3.0); }
`;

/** Evening haze; everything ends in it. */
const haze = /* glsl */ `
  uniform vec3 uHaze;
  uniform float uDim;
  uniform float uAir;
  vec3 air(vec3 c, float d) { return mix(c * uDim, uHaze * uDim, 1.0 - exp(-pow(d * uAir, 1.5))); }
`;

export const skyVertex = /* glsl */ `
  varying vec3 vDir;
  void main() { vDir = normalize(position); vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }
`;
export const skyFragment = /* glsl */ `
  varying vec3 vDir;
  ${haze}
  ${noise}
  void main() {
    float h = max(vDir.y, 0.0);
    vec3 c = mix(uHaze, vec3(0.035, 0.085, 0.135), smoothstep(0.0, 0.42, h));
    c = mix(c, vec3(0.012, 0.034, 0.066), smoothstep(0.3, 1.0, h));
    float cl = cloud(vDir.xz / (h + 0.18) * 1.4);
    c += vec3(0.045, 0.055, 0.06) * smoothstep(0.45, 0.85, cl) * smoothstep(0.02, 0.3, h) * (1.0 - h);
    gl_FragColor = vec4(c * uDim, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** Fronts of houses. Behind every window is a small room, found by following the line of sight into it. */
export const houseVertex = /* glsl */ `
  attribute vec2 aSize;
  attribute vec4 aHouse; // seed, window step, floor height, shop
  attribute vec3 aWall;
  varying vec2 vAt; varying vec2 vSize; varying vec4 vHouse; varying vec3 vWall; varying vec3 vView; varying vec3 vWorld; varying vec3 vNormalW;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz; vNormalW = normal;
    vAt = uv * aSize; vSize = aSize; vHouse = aHouse; vWall = aWall;
    vec3 t = normalize(cross(vec3(0.0, 1.0, 0.0), normal) + vec3(1e-5, 0.0, 0.0));
    vec3 d = w.xyz - cameraPosition;
    vView = vec3(dot(d, t), d.y, dot(d, -normal));
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;
export const houseFragment = /* glsl */ `
  varying vec2 vAt; varying vec2 vSize; varying vec4 vHouse; varying vec3 vWall; varying vec3 vView; varying vec3 vWorld; varying vec3 vNormalW;
  ${noise}
  ${haze}
  uniform vec3 uLamps[5];

  vec3 room(vec2 at, vec2 size, vec3 dir, float seed, float depth, bool shop) {
    // The first wall, floor or ceiling that the line of sight meets.
    vec3 d = vec3(dir.xy, max(dir.z, 0.02));
    vec3 t = vec3(((d.x > 0.0 ? size.x : 0.0) - at.x) / (abs(d.x) < 1e-4 ? 1e-4 : d.x), ((d.y > 0.0 ? size.y : 0.0) - at.y) / (abs(d.y) < 1e-4 ? 1e-4 : d.y), depth / d.z);
    float k = min(t.x, min(t.y, t.z));
    vec3 hit = vec3(at, 0.0) + d * k;
    vec3 warm = mix(vec3(1.0, 0.72, 0.42), vec3(0.95, 0.88, 0.74), hash(vec2(seed, 3.1)));
    vec3 paint = mix(vec3(0.75, 0.6, 0.45), vec3(0.5, 0.62, 0.62), hash(vec2(seed, 8.7)));
    vec3 c = paint;
    vec2 wallAt = k == t.z ? hit.xy : vec2(hit.z + 3.0, hit.y);
    if (k == t.y) {
      c = d.y > 0.0 ? vec3(0.7) : vec3(0.2, 0.13, 0.085);
      if (shop && d.y > 0.0) c += vec3(2.2, 1.9, 1.5) * smoothstep(0.16, 0.1, length(fract(hit.xz / vec2(1.0, 1.25)) - 0.5) * 1.1);
    } else if (shop) {
      // Shelves full of things, on all three walls.
      vec2 g = vec2(wallAt.x, wallAt.y / size.y);
      float kind = hash(vec2(seed, 2.9));
      float shelf = 3.0 + floor(kind * 4.0);
      float dense = 1.6 + 5.0 * hash(vec2(seed, 4.4));
      float gx = g.x * dense + 0.35 * hash(vec2(floor(g.y * shelf), seed));
      vec2 cell = vec2(floor(gx), floor(g.y * shelf));
      float inX = fract(gx);
      float tall = 0.35 + 0.5 * hash(cell + seed + 2.0);
      vec3 tone = mix(vec3(0.7, 0.46, 0.22), vec3(0.3, 0.52, 0.52), step(0.5, hash(vec2(seed, 7.3))));
      vec3 goods = mix(vec3(0.42, 0.24, 0.12), mix(tone, vec3(0.8, 0.74, 0.62), hash(cell + seed + 5.0)), hash(cell + seed)) * (0.75 + 0.5 * hash(cell + 3.0));
      c = mix(vec3(0.12, 0.075, 0.045), goods, step(fract(g.y * shelf), tall) * step(0.1, inX) * step(g.y, 0.88));
      c = mix(c, vec3(0.3, 0.19, 0.11), step(fract(g.y * shelf), 0.07));
    } else if (k == t.z) {
      // A picture or a cupboard on the back wall.
      vec2 g = hit.xy / size;
      float side = hash(vec2(seed, 5.5));
      c *= 1.0 - 0.55 * step(abs(g.x - 0.25 - 0.5 * side), 0.13) * step(g.y, 0.72);
    }
    vec3 lamp = vec3(size.x * 0.5, size.y * 0.92, depth * 0.55);
    float near = 1.0 / (0.35 + dot(hit - lamp, hit - lamp) * 0.32);
    return c * warm * (0.16 + near);
  }

  void main() {
    float d = length(vWorld - cameraPosition);
    if (vNormalW.y > 0.5) {
      // Roofs are only seen from above.
      gl_FragColor = vec4(air(vWall * vec3(0.07, 0.095, 0.12) * (0.7 + 0.5 * value(vWorld.xz * 0.8)), d), 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      return;
    }
    vec3 dir = normalize(vView);
    float seed = floor(vHouse.x + 0.5), stepX = vHouse.y, floorH = vHouse.z;
    float ground = vHouse.w > 0.5 ? 4.2 : 0.0;
    bool shop = vAt.y < ground;
    vec2 cellSize = shop ? vec2(vSize.x / max(1.0, floor(vSize.x / 4.2)), ground) : vec2(vSize.x / max(1.0, floor(vSize.x / stepX)), floorH);
    vec2 p = vec2(vAt.x, shop ? vAt.y : vAt.y - ground);
    vec2 cell = floor(p / cellSize);
    vec2 at = p - cell * cellSize;
    float id = hash(cell + seed * 17.0);
    // Window opening inside the cell.
    vec4 frame = shop ? vec4(0.22, 0.55, cellSize.x - 0.22, 3.15) : vec4(cellSize.x * 0.24, floorH * 0.24, cellSize.x * 0.76, floorH * 0.86);
    vec2 aa = fwidth(vAt) * 0.75 + 0.002;
    vec2 in0 = smoothstep(frame.xy - aa, frame.xy + aa, at) * (1.0 - smoothstep(frame.zw - aa, frame.zw + aa, at));
    float glass = in0.x * in0.y * step(0.5, abs(vNormalW.x) + abs(vNormalW.z)) * step(vAt.y, vSize.y - 0.8);

    // The wall, with light from the street lamps.
    float grain = cloud(vAt * vec2(0.9, 1.4) + seed * 31.0);
    vec3 wall = vWall * (0.72 + 0.4 * grain);
    // Bricks on every other house, plaster on the rest.
    if (hash(vec2(seed, 6.6)) > 0.45 && !shop) {
      vec2 b = vAt / vec2(0.26, 0.085); b.x += 0.5 * mod(floor(b.y), 2.0);
      vec2 e = abs(fract(b) - 0.5);
      float show = exp(-d * 0.05);
      wall *= 1.0 + show * (0.3 * (hash(floor(b)) - 0.5) - 0.3 * smoothstep(0.42, 0.49, max(e.x, e.y * 0.92)));
    }
    float ledge = shop ? smoothstep(ground - 0.5, ground - 0.42, vAt.y) : smoothstep(0.1, 0.05, at.y);
    wall *= 1.0 - 0.25 * ledge;
    wall *= 1.0 - 0.18 * smoothstep(0.03, 0.0, abs(at.x - frame.x) - 0.05) * float(!shop);
    vec3 light = vec3(0.1, 0.135, 0.17) * (0.7 + 0.5 * smoothstep(0.0, 18.0, vWorld.y));
    for (int i = 0; i < 5; i++) {
      vec3 l = uLamps[i] - vWorld;
      float q = dot(l, l);
      light += vec3(1.0, 0.66, 0.36) * 5.5 * max(dot(vNormalW, l) / sqrt(q), 0.0) / (3.0 + q);
    }
    // Light that falls out of the shop windows, onto the wall around them.
    light += vec3(0.9, 0.6, 0.34) * 0.3 * exp(-max(vWorld.y - 3.0, 0.0) * 0.7) * vHouse.w;
    vec3 c = wall * light;

    // The window: a lit or dark room, a curtain, and the sky in the glass.
    float on = shop ? 0.55 + 0.45 * hash(vec2(seed + cell.x, 1.7)) : step(0.56, id);
    vec3 inside = room(at - frame.xy, frame.zw - frame.xy, dir, id + seed, shop ? 5.0 : 3.6, shop) * (shop ? 0.85 : 0.62 * (0.5 + 0.8 * hash(cell + seed + 2.0)));
    float open = 0.12 + 0.3 * hash(cell * 1.7 + seed);
    float cx = (at.x - frame.x) / (frame.z - frame.x);
    float curtain = shop ? 0.0 : step(min(cx, 1.0 - cx), open) * step(0.3, hash(cell + seed + 4.0));
    inside = mix(inside, vec3(0.62, 0.42, 0.25) * (0.75 + 0.25 * sin(cx * 90.0)), curtain * 0.85);
    float graze = pow(1.0 - clamp(dir.z, 0.0, 1.0), 4.0);
    vec3 sky = vec3(0.05, 0.095, 0.13);
    vec3 pane = mix(vec3(0.012, 0.022, 0.03), inside, on) + sky * (0.25 + 0.9 * graze);
    float bar = shop ? smoothstep(0.045, 0.03, abs(at.x - cellSize.x * 0.36)) + smoothstep(0.04, 0.025, abs(at.y - 2.55)) : smoothstep(0.035, 0.02, abs(cx - 0.5) * (frame.z - frame.x)) + smoothstep(0.035, 0.02, abs(at.y - mix(frame.y, frame.w, 0.66)));
    pane = mix(pane, vWall * light * 1.3, clamp(bar, 0.0, 1.0));
    c = mix(c, pane, glass);
    gl_FragColor = vec4(air(c, d), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** The wet road and the pavements. They mirror the street and show where the signal lands. */
export const groundVertex = /* glsl */ `
  uniform mat4 uMirrorAt;
  varying vec3 vWorld; varying vec4 vMirror;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    vMirror = uMirrorAt * vec4(w.x, 0.0, w.z, 1.0);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;
export const groundFragment = /* glsl */ `
  varying vec3 vWorld; varying vec4 vMirror;
  uniform sampler2D uMirror;
  uniform vec3 uLamps[5];
  uniform vec4 uFeet[3];
  ${beam}
  ${noise}
  ${haze}
  float line(float x, float w) { float a = fwidth(x) + 0.004; return 1.0 - smoothstep(w - a, w + a, abs(x)); }
  void main() {
    vec2 g = vWorld.xz;
    vec3 look = vWorld - cameraPosition;
    float d = length(look);
    bool road = g.y < -3.0 && g.y > -12.5;
    float rough = cloud(g * 0.55);
    float fine = value(g * 38.0) * exp(-d * 0.08);
    vec3 stone; float wet;
    if (road) {
      stone = vec3(0.05, 0.054, 0.058) * (0.8 + 0.35 * rough + 0.25 * fine);
      float dash = line(g.y + 7.75, 0.07) * step(0.45, fract(g.x / 5.0));
      float edge = line(g.y + 3.35, 0.05) + line(g.y + 12.15, 0.05);
      float zebra = step(abs(g.x + 5.6), 1.7) * step(0.5, fract(g.y / 1.05)) * step(-12.0, g.y) * step(g.y, -3.5);
      stone = mix(stone, vec3(0.42, 0.43, 0.41) * (0.65 + 0.4 * rough), clamp(max(dash + edge, zebra), 0.0, 1.0) * 0.8);
      wet = 0.25 + 0.75 * smoothstep(0.42, 0.62, cloud(g * vec2(0.22, 0.34) + 11.0));
    } else {
      vec2 tile = g / vec2(0.8, 0.5); tile.x += 0.5 * mod(floor(tile.y), 2.0);
      vec2 gap = abs(fract(tile) - 0.5);
      float joint = smoothstep(0.47, 0.495, max(gap.x, gap.y)) * exp(-d * 0.07);
      stone = vec3(0.115, 0.11, 0.1) * (0.75 + 0.3 * rough + 0.18 * hash(floor(tile)) + 0.12 * fine) * (1.0 - 0.55 * joint);
      wet = 0.12 + 0.5 * smoothstep(0.5, 0.7, cloud(g * 0.3 + 4.0));
    }
    vec3 light = vec3(0.17, 0.23, 0.29);
    for (int i = 0; i < 5; i++) {
      vec3 l = uLamps[i] - vWorld;
      float q = dot(l, l);
      light += vec3(1.0, 0.68, 0.38) * 26.0 * max(l.y, 0.0) / sqrt(q) / (4.0 + q);
    }
    light += vec3(1.0, 0.66, 0.38) * (0.75 * exp(-max(g.y + 18.0, 0.0) * 0.55) + 0.35 * exp(-max(4.0 - g.y, 0.0) * 0.55));
    for (int i = 0; i < 3; i++) {
      vec2 f = (g - uFeet[i].xy) / vec2(0.34, 0.26);
      light *= 1.0 - uFeet[i].z * 0.75 * exp(-dot(f, f));
    }
    vec3 c = stone * light;

    float fres = 0.04 + 0.96 * pow(1.0 - clamp(-look.y / d, 0.0, 1.0), 5.0);
    vec2 wob = (vec2(value(g * 7.0 + 3.0), value(g * 7.0 + 19.0)) - 0.5) * mix(0.05, 0.012, wet) + (fine - 0.25) * 0.006;
    vec2 at = vMirror.xy / vMirror.w + wob;
    vec3 seen = vec3(0.0);
    for (int i = -2; i <= 2; i++) seen += texture2D(uMirror, at + vec2(0.0, float(i) * mix(0.022, 0.005, wet))).rgb * 0.2;
    c += seen * wet * (0.12 + fres * 0.95);

    // Where the signal lands.
    float r = length(vec2(g.x, g.y));
    if (uSee > 0.001 && g.y < -0.5) {
      vec2 f = fan(g.x / r);
      float ring = 0.5 + 0.5 * crest(f, r);
      float power = dot(f, f);
      vec3 tint = mix(vec3(0.18, 0.62, 0.66), vec3(0.62, 1.0, 0.94), power);
      c += tint * uSee * uForce * power * (0.05 + 0.2 * ring * ring) * exp(-max(r - 15.0, 0.0) * 0.16) * smoothstep(0.5, 5.0, r);
    }
    gl_FragColor = vec4(air(c, d), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** The beam itself: wave fronts that leave the antenna and slope down to the height of a phone. */
export const beamVertex = /* glsl */ `
  attribute vec2 aPolar; // sine of the angle, distance
  uniform float uLift;
  uniform float uReach;
  varying vec2 vPolar; varying vec3 vWorld;
  ${beam}
  void main() {
    vPolar = aPolar;
    float s = aPolar.x, r = aPolar.y, c = sqrt(max(0.0, 1.0 - s * s));
    vec2 f = fan(s);
    vec3 p = vec3(r * s, 0.0, -r * c);
    p.y = uMast - (uMast - 1.38) * (r * c) / uReach + uLift * (0.05 + r * 0.035);
    p.y += 0.1 * dot(f, f) * crest(f, r) * smoothstep(0.0, 3.0, r);
    vWorld = p;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;
export const beamFragment = /* glsl */ `
  varying vec2 vPolar; varying vec3 vWorld;
  uniform float uLift;
  uniform float uReach;
  uniform float uGain;
  ${beam}
  void main() {
    float s = vPolar.x, r = vPolar.y;
    vec2 f = fan(s);
    float wave = 0.5 + 0.5 * crest(f, r);
    float power = dot(f, f);
    float body = power * (0.03 + 0.3 * pow(wave, 4.0)) * (0.55 + 0.45 * smoothstep(0.0, 9.0, r));
    float ends = uForce * smoothstep(0.15, 0.9, r) * (1.0 - smoothstep(uReach + 0.1, uReach + 2.4, -vWorld.z)) * (1.0 - smoothstep(17.0, 21.0, r)) * smoothstep(0.02, 0.4, vWorld.y) * smoothstep(-17.95, -17.2, vWorld.z);
    float close = smoothstep(0.6, 3.2, length(vWorld - cameraPosition));
    vec3 c = mix(vec3(0.2, 0.68, 0.72), vec3(0.62, 1.0, 0.93), power);
    gl_FragColor = vec4(c * 0.72 * uGain * body * ends * close * uSee * (1.0 - 0.45 * abs(uLift)), 1.0);
    #include <colorspace_fragment>
  }
`;

/** Rings around somebody else's phone. */
export const ringVertex = /* glsl */ `
  varying vec2 vAt;
  void main() { vAt = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
export const ringFragment = /* glsl */ `
  varying vec2 vAt; uniform float uTime; uniform float uOn;
  void main() {
    float r = length(vAt);
    float w = pow(0.5 + 0.5 * cos(r * 7.0 - uTime * 6.0), 5.0);
    float a = w * smoothstep(0.12, 0.4, r) * exp(-r * 0.85) * (1.0 - smoothstep(2.6, 3.2, r));
    gl_FragColor = vec4(vec3(1.0, 0.42, 0.58) * a * 0.9 * uOn, 1.0);
    #include <colorspace_fragment>
  }
`;

/** Something travelling from a phone to the antenna: a report, or noise. */
export const pathVertex = /* glsl */ `
  varying vec2 vUv; uniform float uThick;
  void main() {
    // Equally thick on the screen, near and far.
    vUv = uv;
    vec4 middle = modelViewMatrix * vec4(0.0, position.y, 0.0, 1.0);
    vec3 out_ = normalize(normalMatrix * vec3(normal.x, 0.0, normal.z));
    middle.xyz += out_ * uThick * max(0.4, -middle.z);
    gl_Position = projectionMatrix * middle;
  }
`;
export const pathFragment = /* glsl */ `
  varying vec2 vUv; uniform float uTime; uniform float uOn; uniform vec3 uColor; uniform float uCount;
  void main() {
    float t = fract(vUv.y * uCount - uTime * 0.7);
    float dot_ = smoothstep(0.72, 0.9, t) * (1.0 - smoothstep(0.96, 1.0, t));
    float ends = smoothstep(0.0, 0.05, vUv.y) * (1.0 - smoothstep(0.95, 1.0, vUv.y));
    gl_FragColor = vec4(uColor * (dot_ * 1.5 + 0.035) * uOn * ends, 1.0);
    #include <colorspace_fragment>
  }
`;
