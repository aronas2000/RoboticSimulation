# Robotic Simulation

A browser-based workspace for **robot motion and offline program authoring**, built with HTML, CSS, JavaScript and Three.js. The initial robot is a generic six-axis mechanism; KUKA-style KRL is exported as a draft.

![The Robotic Simulation motion workspace](docs/workspace.png)

## Open in your browser

[Open Robotic Simulation](https://robotic-simulation-aron.emanuel-chur-5161.chatgpt.site) — no installation required. The hosted app is private to the owner and may ask you to sign in with ChatGPT. Studies autosave in the current browser; use **Save project** for a portable JSON copy.

## Local development (optional)

Install [Node.js 24 LTS](https://nodejs.org/), then open a terminal in this repository and run:

```sh
npm install
npm run dev
```

Open the local address printed by the terminal, normally **http://127.0.0.1:5173**. Use a modern browser with WebGL enabled. The development terminal must stay open while you use the app.

The interface is HTML, CSS and JavaScript. It is served as a website; opening `index.html` directly from your file manager is not supported.

## Try the first study

1. Press **Play** to view the supplied approach, pick and place motions. The workpiece is reference geometry; it is not attached to the tool during playback.
2. Drag an axis slider or type an angle under **Joint jog**.
3. Select **TCP jog** to change the world-frame TCP position/orientation, or use the X/Y/Z jog buttons. A failed IK solve leaves the robot in its previous pose.
4. Select **Teach target** to append the current pose. Use **Go** beside a target to inspect its position, or **Update selected target** to replace its pose.
5. Edit target names, motion types and speeds in the motion table. PTP speed is a percentage of the model's nominal 100 deg/s joint speed; LIN speed is in mm/s. Use the arrows to change target order.
6. Scrub the timeline or open **KRL preview**. **Export KRL** downloads a draft `.src` program.
7. **Save project** downloads a portable JSON study. **Open** restores it. Browser autosave is a convenience; save a JSON file to keep a portable copy.

The playback rate changes visualization speed only, not the programmed motion speeds. The program starts from its saved start pose. **Use current pose as start** changes that initial state.

Keyboard shortcuts outside form controls: **Space** play/pause, **T** teach, **F** fit the view. Drag to orbit, right drag to pan, scroll to zoom.

## Included

- Interactive 3D workcell, camera presets and visibility controls.
- Six-axis forward kinematics, joint limits and damped numerical inverse kinematics.
- Joint-interpolated PTP and sampled Cartesian LIN with quaternion orientation interpolation.
- Target teaching, editing, reordering and deletion.
- Playback, pause, reset, timeline scrubbing and visualization speed adjustment.
- Configurable TCP offset along flange Z, and editable program start pose.
- Project validation, browser autosave and JSON save/load.
- Draft KUKA-style KRL export and live source preview.

## Engineering limits

**This is an engineering prototype using a generic mechanism, not a validated KUKA robot model or controller emulator.** Exported joint values and Cartesian positions cannot be assumed to match an actual KUKA robot. Geometry, axis signs, configuration, tool and base require robot-specific implementation and verification.

The app uses a right-handed Z-up world. Internal geometry uses meters; UI and KRL positions use millimeters. Angles use degrees. ABC orientation is `Rz(A) * Ry(B) * Rx(C)`.

LIN solves intermediate TCP poses at up to 8 mm positional / 0.025 rad orientation intervals, then interpolates joints between solutions. It approximates a Cartesian line; it does not guarantee a continuous analytic solution. Unsolved or discontinuous sampled LIN paths block playback and export.

Collision checking, self-collision, calibration, payload dynamics, external axes, controller blending, KUKA S/T configuration and production cycle-time accuracy are not implemented. The demo does not execute gripper IO or transfer the workpiece. KRL uses exact-stop motions and does not generate a `.dat` file or inline-form metadata.

See [engineering notes](docs/ENGINEERING.md) for model dimensions, motion assumptions and next development steps.

## Validate and build

```sh
npm test
npm run build
npm run preview
```

The build output is the `dist/` directory. It contains a static website and needs no application server or database. The relative Vite base allows hosting at a subpath, including a GitHub Pages project path. A private hosted copy is available using the browser link above. GitHub source changes do not automatically redeploy that copy.

GitHub Actions runs the engineering tests and production build on pushes and pull requests.

## Project structure

| File | Responsibility |
|---|---|
| `index.html`, `src/style.css` | Workspace interface and responsive layout |
| `src/robot.js` | Mechanism definition, FK, IK, ABC transforms |
| `src/motion.js` | PTP/LIN compilation, timing, playback sampling |
| `src/viewport.js` | Three.js workcell and robot rendering |
| `src/project.js` | Demo, file schema and validation |
| `src/krl.js` | Draft KUKA-style postprocessor |
| `src/main.js` | UI events, study state and persistence |
| `test/engineering.test.js` | Numerical behavior, import validation and output checks |

## References

- [Three.js installation and architecture](https://threejs.org/manual/pages/installation.html)
- [Three.js OrbitControls](https://threejs.org/docs/pages/OrbitControls)
- [Vite static deployment](https://vite.dev/guide/static-deploy)
- [University of Texas: authored KRL examples](https://cloud.wikis.utexas.edu/wiki/spaces/SOAdigitech/pages/75238134/KUKA+Programming+KRL+Examples) — basic syntax reference, not controller certification.
