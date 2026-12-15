# Taelox — Research Workspace

[Open the browser application](https://robotic-simulation-aron.emanuel-chur-5161.chatgpt.site) — no local installation required. The hosted copy is private to the owner and may require ChatGPT sign-in. GitHub changes do not automatically redeploy it.

This is a custom robotics research application built with HTML, CSS, JavaScript, Three.js and a standalone WebAssembly JT reader. The workspace uses a desktop-style ribbon, Objects and Operations viewers, a docked Path Editor and a floating Robot Center.

For Codex onboarding, see [repository instructions](AGENTS.md) and the [project handoff](docs/CODEX_HANDOFF.md).

## What's available

- **KUKA KR 60 HA:** actual link meshes and kinematic dimensions from an openly licensed ROS-Industrial support model.
- **JT import in the browser:** geometry, names, assembly transforms and node metadata. Files are decoded locally in a Web Worker; there is no geometry upload endpoint.
- **GLB and STL import:** units, up axis, placement, object tree filtering and component visibility.
- **Kinematics Editor:** review detected JT modeling metadata or define a mechanism with 1–12 revolute/prismatic joints. Edit origins, axes, parents, limits, reference values, velocities, IK locks, tool frame and moving component bindings.
- **Motion authoring:** joint and Cartesian jogging, teach/update/reorder/delete locations, PTP and sampled LIN playback, timeline scrubbing and draft six-axis KUKA-style KRL export.
- **Studies:** a private database catalog, explicit saves with revision history, and autosaved recovery drafts. Imported display geometry is stored separately. The Welcome screen offers recovery of the previous browser-local Study.
- **Global Libraries:** open **Home → Global Libraries** to insert the built-in KR 60 HA or publish a private reusable variant with its own folder, description, and home pose. Instances pin the selected version. Publish changes as a new version, then use **Update resource version** in an instance's Properties to update it. Archived resources remain available to saved Studies.

## Organizing Global Libraries

Open **Global Libraries** from Welcome to manage the account catalog. Select **Import JT**, name the resource, and choose **Robots**, **Robot Equipment**, or enter a custom category. Edit and publish a new version to move an entry to another category. Earlier versions remain available to Studies that use them.

Open **Global Libraries** inside any Study to browse and insert resources from the same catalog. JT entries reuse the converted display geometry and available metadata. Review and configure articulation in the Study's Kinematics Editor after insertion.

## Importing a JT robot or device

1. Select **Home → Import JT / geometry** and choose a `.jt` file. Multiple files can be selected.
2. If the JT contains a supported `TxKinModelingBuffer`, the Kinematics Editor opens with detected joint definitions. Otherwise use **Modeling → Kinematics editor** to define a mechanism.
3. Review the reference pose, joint axes/limits and flange frame. Associate each moving joint with its child component. Component names such as `k2` … `k7` can be proposed automatically; review every association.
4. Select **Apply mechanism**, which preserves imported geometry and clears the previous motion locations. Jog joints individually to check the mechanism.
5. Teach locations and save the study. Use **Save study** in the title bar to commit a revision.

The editor also offers the published KR 60 HA mechanism as a separate definition. Its source dimensions and limits are independent of any JT-authored modeling metadata.

## Scope and limitations

**This is a research prototype, not a production OLP system or a complete Process Simulate replacement.** A familiar layout does not imply feature parity.

JT decoding is experimental. The reader covers formats in the JT 8.x–10.x family; the supplied JT 10.6 file was decoded and its six-joint modeling block was read. That result does not establish support for every JT revision or compression/geometry type. Monolithic JT files with embedded tessellation are the supported path. Unresolved external references, unsupported geometry and B-Rep-only files can fail. Zero-geometry results are rejected.

JT geometry and assembly structure are distinct from kinematics. Only the supported modeling block is interpreted; proprietary binary technological buffers, controller inverses, functional dependencies and closed-loop constraints are not reconstructed. Imported origins, reference poses, link bindings and flange frames require review. A provisional flange frame is shown when the modeling block does not provide a verified tool transform.

The KR 60 HA model is sourced from an experimental ROS-Industrial contribution, not a calibrated manufacturer robot/controller package. KRL is an engineering draft: S/T configuration, external-axis programs, controller acceleration/blending and commissioning validation are not implemented.

[Collision sets and BVH mesh-surface checks](docs/COLLISION_SETS.md) and [continuous modeled-motion analysis with conservative swept envelopes](docs/CONTINUOUS_COLLISION.md) are available; solid containment, exact swept solids, OEM controller trajectory validation, automatic motion planning, process physics, PLC/virtual commissioning, Teamcenter integration, gripper IO and general PS study compatibility remain future work. Prismatic and branched devices can be jogged; IK acts on the selected terminal chain and does not solve loops or dependent joints.

The browser import limit is 100 MB per geometry file and 5 million decoded triangles; portable studies allow approximately 120 MB of embedded binary geometry. Real usable capacity depends on browser memory and GPU resources.

## Development (optional)

Only developers need Node.js 24 locally:

```sh
npm ci
npm test
npm run build
npx wrangler d1 execute local-studies --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0000_studies.sql
npx wrangler d1 execute local-studies --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0001_global_libraries.sql
npx wrangler d1 execute local-studies --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0002_library_deletion.sql
npx wrangler d1 execute local-studies --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0003_library_collections.sql
npm run dev
```

The production build includes client assets and a worker with D1 and R2 bindings. Run migrations in order on a fresh local database. For an existing database, run only the migrations that have yet to be applied. The hosted workspace requires sign-in and a browser with WebGL.

The committed WASM decoder is used directly in ordinary builds. To rebuild it, install a recent Rust toolchain with the `wasm32-unknown-unknown` target, then run `node tools/build-jt-decoder.mjs`. The decoder's source and binary checksums are verified by `npm test`.

An optional private fixture test can be run with `JT_TEST_FILE=/path/to/model.jt npm test`. No user-supplied JT or manual is included in this repository.

## Source and engineering notes

- [Taelox delivery plan](docs/TAELOX_PLAN.md)
- [Codex handoff](docs/CODEX_HANDOFF.md)
- [Engineering notes](docs/ENGINEERING.md)
- [KR 60 HA model source at the pinned revision](https://github.com/isys-vision/kuka_experimental/tree/a4d1b812698378b1f9992651085d409b5de4c6ac/kuka_kr60_support), Apache-2.0; see `public/models/kuka-kr60-ha/LICENSE`.
- [FerroJT source](https://github.com/filestar/ferrojt/tree/3cf13e72d2199fbf5877b0efcd120e22661c92d3), MIT; see `tools/jt-decoder/vendor/ferrojt/UPSTREAM.md` for the metadata-preservation changes.
- [Three.js](https://threejs.org/) and [Vite](https://vite.dev/).

The [PS-style ribbon and command architecture](docs/RIBBON_COMMANDS.md) organizes existing engineering tools into task-focused tabs, searchable commands and customizable Quick Access. UI preferences are local, not Study data.

See [Graphic Viewer navigation and selection](docs/GRAPHIC_VIEWER.md) for the PS-style mouse profile, view commands, picking behavior, multi-selection, and display mask limitations.

See [Object and Operation Viewers](docs/TREE_VIEWERS.md) for persistent organizational hierarchies and their interaction/ownership contract.

See [Professional Path Editor](docs/PATH_EDITOR.md) for multi-operation loading, column preferences, cell editing, path insertion and range playback.

See [Robot Center and Teach Pendant](docs/ROBOT_CENTER.md) for coordinate-system jogging, hold behavior, diagnostics and location teaching.

See [Placement Manipulator](docs/PLACEMENT_MANIPULATOR.md) for reference frames, 3D handles, ghost previews, numeric placement, snapping and undo/redo.

See [Advanced Docking and Workspace Customization](docs/WORKSPACE_DOCKING.md) for dock zones, floating viewers, auto-hide and workspace layout profiles.

See [Sequence Editor](docs/SEQUENCE_EDITOR.md) for multi-robot operation scheduling, event dependencies and coordinated preview.

See [Unified Engineering Context and Simulation Architecture](docs/ENGINEERING_CONTEXT.md) for shared selection/context and playback controls.

See [Professional Desktop Shell and UI Refinement](docs/DESKTOP_SHELL.md) for adaptive groups, contextual tabs, command tips and browser-local ribbon and keyboard customization.
