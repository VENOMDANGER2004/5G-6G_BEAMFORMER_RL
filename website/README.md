# Beamform, the website

Live at **[website-seven-chi-76.vercel.app](https://website-seven-chi-76.vercel.app)**.

An interactive page that explains the project in this repository to someone who has never heard of
beamforming. Eight letters stand in a foggy lake. Each letter is one antenna, the lantern is a phone,
the motorboats are interference, and 2,000 fireflies are the guesses the agent makes about where they are.
After the story you play the agent's job yourself, on the same lakes, and compare scores.

**In real life** (the orange button, or `#in-real-life`) shows the same thing on an evening street: a 5G antenna
on a lamp post, a man on a video call, and the beam between them made visible. The call on his phone breaks up
when the signal does. You can walk him along the pavement and switch the beam off.

The water is not decoration: its shader adds up the eight real antenna phases, so every beam and every
still patch on the page is what the simulator computes. The story replays one recorded test run
(`src/data/episodes.json`).

## Run it

```bash
cd website
npm install
npm run dev        # http://localhost:5173
npm run build      # type check and production build into dist/
```

Node 20.19 or newer.

## Deploy to Vercel

1. Go to [vercel.com/new](https://vercel.com/new) and import this GitHub repository.
2. Set **Root Directory** to `website`. This is the one setting that matters.
3. Leave the rest as it is (Vite is detected, `vercel.json` sets the cache headers) and press **Deploy**.

After that, every push to `main` publishes the site again. No environment variables are needed.

## What draws what

| Part of the page | Library |
| --- | --- |
| Lake, letters, lantern, boats, fireflies | [Three.js](https://threejs.org) with its own GLSL water |
| The street, its houses and the beam | Three.js; the rooms behind the windows are drawn by a shader |
| The people and their movements | [Microsoft Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox), MIT licence |
| Opening and scroll story | [GSAP](https://gsap.com) and ScrollTrigger |
| The run as thirty film frames | [vgpu](https://vgpu.sh): one WGSL shader, live in the browser and pre-rendered in Node.js |
| The view through fluted glass | [Paper Shaders](https://shaders.paper.design) |
| Water behind the footer | [Shaders](https://github.com/shader-effects-inc/shaders) |
| The old agent's card that breaks like glass | [Canvas UI](https://canvasui.dev) |
| The pond with stones | [p5.js](https://p5js.org) |
| Wave sliders | [beUI](https://beui.dev) |
| Counting number, frame of the phone | [Magic UI](https://magicui.design) |
| Progress bars | [Horizon UI](https://horizon-ui.com) |
| Menus and small changes | [Motion](https://motion.dev) |
| The agent drawn as a machine | the drawing kit from [Anatomy](https://github.com/wheresryan22/anatomy) |

The design was reviewed with the [Unslop](https://github.com/heydamir/unslop) checklist.

The live film frames and the footer water need WebGPU. Without it the page shows the same frames as a
picture and a still gradient. Without WebGL the story runs over a still picture of the lake, and the game
still works with its sliders. With "reduce motion" switched on, the lake is calm and nothing slides.

## Where things are

```
src/lake/         the 3D scene: camera shots, water shader, letters, boats, fireflies
src/street/       the evening street: scenery, people, shaders, the video call
src/components/   one file per section of the page
src/components/street/   the "In real life" view, its steps and texts
src/components/vendor/   components copied from Canvas UI, beUI, Magic UI and Horizon UI, with their licences
src/lib/physics.ts       the same antenna equations as beamformer/physics.py
src/shaders/      the WGSL shader for the film frames
scripts/          everything that was generated, see below
still.html, still-street.html   development only: show one scene, for taking pictures
```

## Rebuild the generated files

They are committed, so this is only needed when the agent or the results change.

```bash
python website/scripts/export_episodes.py   # from the repository root: runs, scores, guesses
cd website && npm run art                   # the machine drawing and the film frames
```

`npm run art` uses Dawn through the `webgpu` package, so it needs a Vulkan, Metal or Direct3D driver.
`scripts/make-people.mjs` makes the small files in `public/street/` from the Rocketbox library; its first lines
say what it needs. The friend in the video call (`call.mp4`) is another Rocketbox person, filmed once.
`scripts/make_letters.py` turns the font into the letter outlines and needs `fonttools`.

## Licences

The page's own code is under the licence of this repository. Copied components keep theirs, next to the code,
and so do the people in `public/street/`.
Two are worth knowing about: Canvas UI is MIT with the Commons Clause (use it freely, do not sell the
components themselves), and GSAP uses its own free "standard" licence.
