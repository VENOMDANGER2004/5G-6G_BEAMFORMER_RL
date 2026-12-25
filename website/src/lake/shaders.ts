/** GLSL for the lake. Everything the water does comes from the eight phases in `uPhase`. */

const SKY = /* glsl */ `
uniform float uMood;   // 0: white morning fog, 1: clear blue hour
uniform float uFog;    // how thick the air is
uniform vec3 uGlowDir;

float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
vec3 fogColor() { return mix(vec3(0.735, 0.800, 0.790), vec3(0.050, 0.112, 0.145), uMood); }

vec3 sky(vec3 d) {
  float h = clamp(d.y, 0.0, 1.0);
  vec3 low = fogColor();
  vec3 high = mix(vec3(0.50, 0.605, 0.610), vec3(0.006, 0.018, 0.042), uMood);
  vec3 c = mix(low, high, pow(h, 0.55));
  // A pale sun behind the fog, a low moon once it lifts.
  float s = max(dot(d, uGlowDir), 0.0);
  c += mix(vec3(0.24, 0.225, 0.19), vec3(0.16, 0.20, 0.21), uMood) * pow(s, mix(9.0, 42.0, uMood));
  c += vec3(0.62, 0.66, 0.60) * smoothstep(0.99955, 0.99972, s) * uMood * 0.9;
  return c;
}
// Three ridges of hills around the lake, each one paler than the one before it.
vec3 land(vec3 d, vec3 c) {
  float az = atan(d.x, -d.z);
  for (int i = 2; i >= 0; i--) {
    float k = float(i);
    float f = 3.0 + k * 1.7;
    float top = 0.018 + k * 0.022 + 0.055 * (noise(vec2(az * f + k * 9.0, k)) * 0.65 + noise(vec2(az * f * 3.1, k + 4.0)) * 0.25 + noise(vec2(az * f * 11.0, k)) * 0.10);
    vec3 tone = mix(fogColor(), mix(vec3(0.22, 0.31, 0.315), vec3(0.012, 0.034, 0.047), uMood), (0.75 - k * 0.22) * (1.0 - uFog * 0.93));
    c = mix(c, tone, smoothstep(top + 0.0022, top - 0.0022, d.y));
  }
  return mix(c, fogColor(), exp(-max(d.y, 0.0) * mix(75.0, 26.0, uFog))); // mist along the far shore
}
`;

export const skyVertex = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

export const skyFragment = /* glsl */ `
varying vec3 vDir;
${SKY}
void main() {
  vec3 d = normalize(vDir);
  gl_FragColor = vec4(land(d, sky(d)), 1.0);
  #include <colorspace_fragment>
}`;

export const waterVertex = /* glsl */ `
varying vec3 vPos;
varying vec4 vClip;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vPos = w.xyz;
  vClip = projectionMatrix * viewMatrix * w;
  gl_Position = vClip;
}`;

export const waterFragment = /* glsl */ `
varying vec3 vPos;
varying vec4 vClip;
uniform float uTime;
uniform float uPhase[8];
uniform float uAmp[8];
uniform float uWave;       // height of the letters' waves
uniform float uCrest;      // draws the crests, for views from above
uniform vec3 uBoat[2];     // x, z, strength
uniform vec3 uLamp;        // x, z, strength
uniform sampler2D uMirror;
uniform vec2 uPointer;
uniform float uTouch;
${SKY}
const float K = 3.14159265; // two units per wavelength, so the letters stand half a wavelength apart

void main() {
  vec2 p = vPos.xz;
  float dist = length(cameraPosition - vPos);
  vec3 V = (cameraPosition - vPos) / dist;
  float px = length(fwidth(p));                     // lake units per pixel: used to fade waves too fine to draw
  float r0 = max(length(p), 0.001);
  vec2 far = p / r0;
  float t = smoothstep(4.0, 12.0, r0);
  float decay = 1.0 / sqrt(1.0 + r0 * 0.30);
  float open = smoothstep(1.7, -0.4, p.y);          // the quay behind the letters keeps the near water calm
  float edge = smoothstep(46.0, 26.0, r0);

  float h = 0.0;
  vec2 g = vec2(0.0);
  for (int n = 0; n < 8; n++) {
    float x = float(n) - 3.5;
    vec2 d = p - vec2(x, 0.0);
    float r = length(d) + 0.0001;
    float path = mix(r, r0 - x * far.x, t);
    float a = K * path - uTime * 3.2 - uPhase[n];
    float amp = uAmp[n] * smoothstep(0.0, 0.5, r);
    h += amp * cos(a);
    g -= amp * K * sin(a) * normalize(mix(d / r, far, t));
  }
  float fine = 1.0 - smoothstep(0.35, 1.0, px * 1.4);
  float k = uWave * decay * open * edge * fine;
  h *= k; g *= k;

  // Boats: short, hard chop that spreads around each hull.
  float chop = 0.0;
  for (int i = 0; i < 2; i++) {
    vec2 d = p - uBoat[i].xy;
    float r = length(d) + 0.001;
    float a = 5.6 * r - uTime * 11.0 + 2.2 * noise(d * 0.9 + uTime * 0.6);
    float amp = uBoat[i].z * 0.050 * exp(-r * 0.17) * (1.0 - smoothstep(0.2, 0.6, px * 1.4));
    chop += amp * cos(a);
    g -= amp * 5.6 * sin(a) * d / r * 0.55;
  }
  // The visitor's finger or cursor.
  { vec2 d = p - uPointer; float r = length(d) + 0.001;
    float amp = uTouch * 0.035 * exp(-r * 0.9);
    g -= amp * 7.0 * sin(7.0 * r - uTime * 9.0) * d / r; }

  // Slow breathing of the lake itself.
  vec2 q = p * 0.55;
  float e = 0.05;
  float n0 = noise(q + uTime * 0.16) + 0.5 * noise(q * 2.3 - uTime * 0.21);
  float nx = noise(q + vec2(e, 0.0) + uTime * 0.16) + 0.5 * noise((q + vec2(e, 0.0)) * 2.3 - uTime * 0.21);
  float ny = noise(q + vec2(0.0, e) + uTime * 0.16) + 0.5 * noise((q + vec2(0.0, e)) * 2.3 - uTime * 0.21);
  g += vec2(nx - n0, ny - n0) / e * 0.018 * (1.0 - smoothstep(0.3, 1.6, px));

  vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
  float facing = max(dot(N, V), 0.0);
  float fresnel = 0.03 + 0.97 * pow(1.0 - facing, 4.0);
  vec3 R = reflect(-V, N);
  R.y = abs(R.y);
  vec3 reflected = land(R, sky(R));
  vec2 uv = vClip.xy / vClip.w * 0.5 + 0.5;
  vec4 mirror = texture2D(uMirror, uv + N.xz * vec2(0.055, 0.11) * (0.35 + 6.0 / (6.0 + dist)));
  reflected = mirror.rgb + reflected * (1.0 - clamp(mirror.a, 0.0, 1.0));

  vec3 deep = mix(vec3(0.085, 0.175, 0.180), vec3(0.003, 0.017, 0.026), uMood);
  vec3 body = deep + mix(vec3(0.10, 0.17, 0.16), vec3(0.012, 0.050, 0.060), uMood) * clamp(0.35 + h * 5.0 - g.y * 0.5, 0.0, 1.4);
  vec3 c = mix(body, reflected, clamp(fresnel + 0.10, 0.0, 1.0));

  // Light through the crests, stronger when seen from above.
  float crest = smoothstep(0.012, 0.13, h) ;
  c += mix(vec3(0.20, 0.24, 0.22), vec3(0.20, 0.36, 0.36), uMood) * crest * uCrest;
  c += mix(vec3(0.05), vec3(0.24, 0.13, 0.15), uMood) * smoothstep(0.004, 0.05, chop) * uCrest * 1.2;

  // The lantern's light on the water.
  float lamp = length(p - uLamp.xy);
  c += vec3(1.0, 0.42, 0.13) * uLamp.z * (0.30 * exp(-lamp * 0.55) + 0.05 * exp(-lamp * 0.12) * clamp(0.5 - g.y * 3.0, 0.0, 2.0));

  float across = length(cameraPosition.xz - p);
  float air = 1.0 - exp(-pow(across * mix(0.0125, 0.075, uFog), 1.5));
  c = mix(c, fogColor(), clamp(air, 0.0, 1.0));
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;

export const flyVertex = /* glsl */ `
attribute float aFrom;
attribute float aTo;
attribute vec4 aSeed;
uniform float uMix;
uniform float uTime;
uniform float uSpread;     // 0: close together, 1: all over the lake
uniform float uReveal;
uniform float uScale;
uniform float uRadius;
varying float vLight;
void main() {
  float angle = radians(mix(aFrom, aTo, uMix) * 0.5 - 60.0);
  float r = uRadius + (aSeed.x - 0.5) * mix(3.2, 25.0, uSpread);
  angle += (aSeed.w - 0.5) * 0.02;
  vec3 p = vec3(r * sin(angle), 0.35 + aSeed.y * mix(2.2, 4.4, uSpread), -r * cos(angle));
  p += 0.35 * vec3(sin(uTime * (0.5 + aSeed.z) + aSeed.x * 40.0), sin(uTime * (0.7 + aSeed.w) + aSeed.y * 30.0), cos(uTime * (0.6 + aSeed.x) + aSeed.z * 50.0));
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float on = smoothstep(aSeed.z, aSeed.z + 0.15, uReveal * 1.15);
  vLight = on * (0.55 + 0.45 * sin(uTime * (1.4 + 2.0 * aSeed.w) + aSeed.x * 60.0));
  gl_PointSize = clamp(uScale * (0.55 + 0.7 * aSeed.y) / -mv.z, 1.6, 22.0) * on;
}`;

export const flyFragment = /* glsl */ `
uniform vec3 uColor;
varying float vLight;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = exp(-d * d * 5.0) * vLight * (1.0 - smoothstep(0.8, 1.0, d));
  gl_FragColor = vec4(uColor * a * 1.5, a * 0.35);
}`;
