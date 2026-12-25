// The 30 waves of one recorded run, each drawn from above as its own frame of film.
// The browser runs this with WebGPU; scripts/render-contact-sheet.mjs runs the same file in Node.

struct Sheet {
  size: vec2f,      // pixels
  grid: vec2f,      // frames across and down
  time: f32,
  chosen: f32,      // frame under the pointer, or -1
}

@group(0) @binding(0) var<uniform> sheet: Sheet;
@group(0) @binding(1) var<uniform> phases: array<vec4f, 60>;   // 30 waves x 8 letters, radians
@group(0) @binding(2) var<uniform> lantern: array<vec4f, 30>;  // angle of the lantern, clarity 0 to 1
@group(0) @binding(3) var<uniform> boats: vec4f;               // angles of the two boats, radians

const PI = 3.14159265;

fn dot_at(p: vec2f, angle: f32, radius: f32, size: f32) -> f32 {
  let c = vec2f(sin(angle), cos(angle)) * radius;
  return length(p - c) / size;
}

@fragment fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let cell = uv * sheet.grid;
  let id = floor(cell);
  let f = min(i32(id.y * sheet.grid.x + id.x), 29);
  let frame_px = sheet.size / sheet.grid;
  let inside = (cell - id) * frame_px;             // pixels inside this frame
  let gap = 2.0;
  let border = min(min(inside.x, inside.y), min(frame_px.x - inside.x, frame_px.y - inside.y));

  // Lake coordinates: letters along the bottom, 20 units to the lantern.
  let unit = 25.5 / (frame_px.y);
  let p = vec2f((inside.x - frame_px.x * 0.5) * unit, (frame_px.y - inside.y) * unit - 2.2);
  let r0 = max(length(p), 0.001);
  let far = p / r0;
  let t = smoothstep(4.0, 12.0, r0);

  var re = 0.0;
  var im = 0.0;
  for (var n = 0; n < 8; n++) {
    let x = f32(n) - 3.5;
    let path = mix(length(p - vec2f(x, 0.0)), r0 - x * far.x, t);
    let a = PI * path - phases[f * 2 + n / 4][n % 4];
    re += cos(a);
    im += sin(a);
  }
  let level = sqrt(re * re + im * im) / 8.0;                                // how strong the wave is here
  let crest = (re * cos(sheet.time * 3.2) + im * sin(sheet.time * 3.2)) / 8.0;
  let shore = smoothstep(-0.6, 0.6, p.y);
  let night = vec3f(0.028, 0.110, 0.140);
  var c = night + vec3f(0.42, 0.66, 0.66) * (0.62 * level * level + 0.75 * smoothstep(0.05, 0.75, crest) * level) * shore;

  for (var i = 0; i < 2; i++) {
    let d = dot_at(p, boats[i], 20.0, 1.0);
    c = mix(c, vec3f(0.94, 0.54, 0.65), smoothstep(1.15, 0.85, d));
    c += vec3f(0.50, 0.20, 0.28) * smoothstep(0.18, 0.0, abs(d - 2.0)) * 0.55;
  }
  let l = dot_at(p, lantern[f].x, 20.0, 1.25);
  c += vec3f(1.0, 0.45, 0.14) * exp(-l * l * 0.55) * 0.8;
  c = mix(c, vec3f(1.0, 0.78, 0.45), smoothstep(1.0, 0.72, l));

  // A light at the foot of the frame: how clearly the lantern came through on this wave.
  let bar = step(frame_px.y - inside.y, 4.0) * step(inside.x / frame_px.x, lantern[f].y);
  c = mix(c, vec3f(1.0, 0.63, 0.30), bar);

  let chosen = f32(f) == sheet.chosen;
  if (chosen && border < 3.0) { c = vec3f(1.0, 0.63, 0.30); }
  if (!chosen && border < gap) { c = vec3f(0.043, 0.165, 0.208); }
  return vec4f(c, 1.0);
}
