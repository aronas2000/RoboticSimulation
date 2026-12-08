# Engineering notes — research build 0.2

## Components

| Module | Responsibility |
|---|---|
| `models.js`, `robot.js` | Definitions, FK, seeded damped least-squares IK, ABC transforms |
| `motion.js` | PTP and sampled LIN compilation/playback |
| `geometry.js`, `jt-worker.js` | File decoding, GLB/STL conversion, local Web Worker boundary |
| `jt-kinematics.js` | Supported JT modeling XML → joint graph |
| `viewport.js` | Robot link meshes, imported object hierarchy, placement and articulated bindings |
| `kinematics-editor.js` | Definition editing, link association and review |
| `project.js`, `storage.js` | Versioned studies, validation, portable files and IndexedDB |
| `krl.js` | Draft six-axis KUKA-style postprocessor |

## KR 60 HA definition

Source: `isys-vision/kuka_experimental`, revision `a4d1b812698378b1f9992651085d409b5de4c6ac`, `kuka_kr60_support`. This is an experimental contribution associated with ROS-Industrial PR 167, not a controller-certified model. Meshes and the source definition are retained with their license in `public/models/kuka-kr60-ha/`.

Translations precede local-axis rotation. Distances below are meters; angles and rates are degrees / degrees per second.

| Axis | Parent translation | Local axis | Range | Rate |
|---|---|---|---|---|
| A1 | 0, 0, 0 | 0, 0, −1 | −185 … 185 | 128 |
| A2 | .350, 0, .815 | 0, 1, 0 | −135 … 35 | 102 |
| A3 | .850, 0, 0 | 0, 1, 0 | −120 … 158 | 128 |
| A4 | .465, 0, .145 | −1, 0, 0 | −350 … 350 | 260 |
| A5 | .355, 0, 0 | 0, 1, 0 | −119 … 119 | 245 |
| A6 | .170, 0, 0 | −1, 0, 0 | −350 … 350 | 322 |

The tool frame rotates +90° about wrist Y. The reference home is `[0, -90, 90, 0, 0, 0]`. The mesh origin/axis conventions are taken from the source definition; joint inertias are not used. The original xacro contains redundant tool0 joints; this application uses only the single documented tool-frame transform and does not instantiate that redundant XML graph.

## General mechanisms

Definitions allow 1–12 joints, revolute or prismatic, with an earlier parent or the base as parent. Revolute values are degrees; prismatic values are millimeters. Relative-frame definitions use parent-frame translations. Imported modeling definitions use axes/pivots in the geometry reference pose and product-of-exponentials transforms relative to that pose.

FK supports a tree. The terminal flange chain defines the TCP for IK. Joints outside that chain, and IK-locked joints, have zero columns in the solver Jacobian. IK solves a 6×6 damped normal system and maps the result back to the active joint columns; it does not enumerate branches or prove global unreachability.

Imported component bindings retain each component's reference world transform relative to the device placement. At each update, joint deltas are applied parent-first and converted back into the actual scene parent's local coordinates. This avoids double-applying a moving ancestor to a separately bound child. The tests exercise a nested revolute/prismatic device with a translated base.

Closed loops, cranks, functional dependencies, followers, variable limits and multiple independently selected tool chains require further work. Unsupported loop/function metadata is rejected rather than approximated as independent motion.

## JT pipeline

The JT reader is compiled from the pinned FerroJT source to `wasm32-unknown-unknown`. It has no JavaScript, WASI or network imports. A Web Worker receives the input bytes, decodes an unfiltered finest-LOD model and returns a GLB plus metadata. The worker is terminated after each request or a 60-second timeout. Geometry data remains in the user's browser.

The local vendor changes preserve source node IDs/classes and node metadata in GLB extras. These preserve identity for research and future mapping; JT scene object IDs must not be assumed to equal PS kinematic link keys.

A supported `TxKinModelingBuffer` exposes joint type, two axis endpoints, parent/child link keys, ranges, maximum rates, locks and reference/home values. Revolute values are converted from radians to degrees. The two endpoints define the axis direction. Named kinematic group candidates may be proposed for binding; their association is not a verified universal mapping.

The application does not deserialize the proprietary technological buffers or infer calibration/controller transforms from them. A flange seed derived from the final joint is provisional and must be checked or edited. JT geometry may be authored in a pose that differs from the stored home definition. This is an explicit validation item.

External part references without embedded children and zero-decoded-mesh results are rejected. General JT codec coverage, partially decoded content and difficult product structures need a broader fixture corpus. B-Rep-only files are not tessellated.

## Motion / KRL

PTP uses joint interpolation and smoothstep timing, with the model's nominal joint rates scaled by PTP percent. LIN samples Cartesian translation and quaternion orientation, solves IK from the preceding solution and interpolates between solved samples. Sampling intervals are at most 8 mm / .025 rad. A failed solve or a large adjacent joint jump rejects that program.

Timings are estimates, not controller predictions. No blending, payload dynamics or controller acceleration model is included. KRL export is limited to six revolute axes; other devices remain usable for simulation. S/T values and external axes are not generated.

## Persistence and validation

Version 2 studies embed imported GLB bytes as base64 along with geometry placement/visibility and the complete mechanism definition. IndexedDB is used for browser autosave. Version 1 studies are migrated without replacing their original generic kinematics.

Files are size-limited and scalar/graph/geometry metadata is validated. Invalid study imports are validated and decoded before replacing the current study. Text is displayed through text nodes or escaping. JSON study files can be large because they contain the imported geometry; portable files are intended for research cells, not arbitrarily large production plants.

## Verification

Engineering tests cover original generic-model behavior, source KR 60 HA dimensions and signs, STL mesh validity, seeded IK, revolute/prismatic metadata import, invalid graph rejection, portable studies, nested link transformations and standalone WASM error handling. An optional local fixture test exercises a provided JT through WASM and the GLB scene loader; private fixtures are not committed.

The managed browser was used to inspect the ribbon/docks and exercise direct joint entry, teaching, playback, JT import, detected joint review and study save/reopen. That preview browser could not create a WebGL context. GPU rendering of this revision therefore remains unverified in that environment, even though decoded mesh and articulated-transform tests pass.
