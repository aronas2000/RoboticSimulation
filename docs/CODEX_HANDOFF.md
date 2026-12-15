# Taelox Codex handoff

## Start here

Continue in [aronas2000/RoboticSimulation](https://github.com/aronas2000/RoboticSimulation) on the latest `main`. Read the root [AGENTS.md](../AGENTS.md), [README](../README.md), [Taelox delivery plan](TAELOX_PLAN.md), and historical [engineering notes](ENGINEERING.md). Use the current code and tests for Study storage behavior, which has evolved since the engineering notes were written.

The delivery plan is the active sequence for Taelox. It uses Process Simulate as an interaction reference, not as a native-file compatibility promise. Select one planned step and its acceptance case before editing.

## Verified baseline

- GitHub product commit `c29e9b7928963832ef787fde436d1ef3a87f4e79` merged the Welcome and Study catalog. It is deployed as Sites release **5** at the [private Taelox site](https://robotic-simulation-aron.emanuel-chur-5161.chatgpt.site). Sites source commit `a796d2d2fa070ece846fc1fb515476e8fc1aaa2a` was verified against that GitHub tree.
- Release validation passed all 32 tests, including the private KR 60 HA JT fixture, and the production build. In the live app, a disposable Study was created, renamed, and reopened in a fresh tab as Revision 2 with **Saved to database**. Both tabs shared one signed-in profile. Independent-profile persistence and legacy browser-local recovery in the owner's environment remain unverified.
- Welcome supports an empty New Study, saved Study browsing, search, recents, favorites, rename, and delete. The workspace supports Save, Save As, Close, revision conflict detection, recovery drafts, and a legacy browser Study recovery path.
- Global Libraries ships one built-in, versioned KR 60 HA definition. Multiple instances can share geometry and preserve independent placements, poses, tools, and paths in a Study. This first slice uses a bundled catalog; account-owned resource authoring and management remain future work.
- The workspace includes Objects, Operations, Properties, a 3D viewport, Kinematics Editor, Robot Center, and Path Editor. It supports JT/GLB/STL import, joint and Cartesian jogging, motion teaching, PTP and sampled LIN playback, and draft six-axis KUKA KRL output.

## Continuous collision milestone

The current GitHub source includes continuous interval checks and conservative swept-volume envelopes. See [continuous collision analysis](CONTINUOUS_COLLISION.md) for the coverage contract, limits, acceptance tests and deployment handoff. The historical Sites baseline above does not establish that these newer GitHub changes are deployed.

## PS-style UI/UX milestone 1

The ribbon is now generated from a shared command catalog. See [Ribbon and command architecture](RIBBON_COMMANDS.md) for command state/dispatch, Quick Access, command search and acceptance checks. Existing engineering handlers and Study data remain unchanged. The historical Sites baseline does not verify this newer GitHub release.

## PS-style UI/UX milestone 2

[Graphic Viewer navigation and selection](GRAPHIC_VIEWER.md) adds a movable registry-backed toolbar, camera presets/projection, PS-style mouse profile, selection filters, scene multi-selection, tessellated Snap points and view-only display masks. Existing Study and collision geometry remain authoritative. Hosted visual and pointer interaction validation are outstanding.

## PS-style UI/UX milestone 3

[Object and Operation Viewers](TREE_VIEWERS.md) adds persistent nested object groups and compound operation containers, operation-centric navigation, path and object membership editing, inline renaming, visibility indicators, and location reordering. Group membership is separate from engineering ownership and execution. Hosted browser verification remains outstanding.

## PS-style UI/UX milestone 4

[Professional Path Editor](PATH_EDITOR.md) provides multi-operation loading, configurable columns, validated spreadsheet-like cell edits, sampled trajectory location insertion, and contiguous selected-range playback. Existing Study and robot ownership, frame assignments and collision checks remain authoritative. Hosted UI acceptance is still separate.

## PS-style UI/UX milestone 5

[Robot Center and Teach Pendant](ROBOT_CENTER.md) adds a shared floating center/compact pendant, joint and six-axis Cartesian incremental or hold jogging, explicit jog reference systems, model-based limits and Jacobian diagnostics, and current-operation teaching. Simulated hold state is bounded and cancels on context changes; no hardware interface is present. Hosted pointer/keyboard acceptance remains outstanding.

## PS-style UI/UX milestone 6

[Placement Manipulator](PLACEMENT_MANIPULATOR.md) adds 3D axis, plane and rotation handles, independent pivot/reference/measurement frames, numerical transforms, tessellated point snapping and non-destructive placement previews. Accepted root placement changes have a dedicated guarded history; taught-location changes use path history and atomic IK validation. Hosted interactive checks remain outstanding.

## PS-style UI/UX milestone 7

[Advanced Docking and Workspace Customization](WORKSPACE_DOCKING.md) adds docked, floating, tabbed and auto-hide live viewers, independent Properties, saved layout profiles and configurable Graphic Viewer toolbar groups. No Study schema changes. Hosted interaction acceptance remains outstanding.

## PS-style UI/UX milestone 8

[Sequence Editor](SEQUENCE_EDITOR.md) adds Study-owned operation references, deterministic multi-robot scheduling, waits and one-shot events, dependency/deadlock checks, a dockable Gantt timeline and scene-only coordinated preview. Schedule compilation is worker-based. Coordinated collision verification and hosted interactive acceptance remain outstanding.

## PS-style UI/UX milestone 9

[Unified Engineering Context and Simulation Architecture](ENGINEERING_CONTEXT.md) introduces an immutable session context consumed by the viewers and a persistent transport with explicit operation/cell-sequence scope, shared speed, scope-aware play/stop/seek/step, and ownership-aware cross-operation location selection. Existing Study state, path motion validation and non-destructive sequence preview are retained. Hosted acceptance and private Sites deployment are separate from GitHub CI.

## PS-style UI/UX milestone 10

[Professional Desktop Shell and UI Refinement](DESKTOP_SHELL.md) adds adaptive ribbon groups, contextual tabs, locally persisted custom ribbon and keyboard preferences, richer command descriptions and original engineering icons. All commands remain registry-backed. No Study schema changes. Verify CI and hosted interaction acceptance separately.

## Architecture

| Area | Entry points |
| --- | --- |
| Welcome, Study catalog and save lifecycle | `index.html`, `src/welcome.css`, `src/studies.js`, `src/study-session.js`, `src/storage.js` |
| Study models, upgrades and duplication | `src/project.js` |
| Worker endpoints, D1 and R2 | `server/index.js`, `drizzle/`, `.openai/hosting.json` |
| Versioned resources and robot instances | `src/library.js`, `src/models.js`, `src/main.js`, `src/viewport.js` |
| Geometry import and articulation | `src/geometry.js`, `src/jt-worker.js`, `src/jt-kinematics.js`, `src/kinematics-editor.js`, `tools/jt-decoder/` |
| FK, IK, motion and draft KRL | `src/robot.js`, `src/motion.js`, `src/krl.js` |
| Engineering context and transport | `src/engineering-context.js`, `src/engineering-workspace.js`, `src/engineering-context.css` |
| Sequence Editor | `src/sequence-model.js`, `src/sequence-schedule.js`, `src/sequence-workspace.js`, `src/sequence-worker.js`, `src/sequence.css` |
| Advanced Docking | `src/docking-model.js`, `src/workspace-layout.js`, `src/docking.css` |
| Placement Manipulator | `src/placement-model.js`, `src/placement-gizmo.js`, `src/placement-workspace.js`, `src/placement.css` |
| Robot Center and Teach Pendant | `src/robot-jog.js`, `src/robot-center-workspace.js`, `src/robot-center.css` |
| Professional Path Editor | `src/path-editor-model.js`, `src/path-editor-workspace.js`, `src/path-editor.css`, `src/cycle-time.js` |
| Object and Operation Viewers | `src/tree-viewers.js`, `src/tree-layout.js`, `src/tree-viewers.css` |
| Graphic Viewer interactions | `src/viewport.js`, `src/picking.js`, `src/viewer-interactions.js`, `src/viewer-workspace.js`, `src/graphic-viewer.css` |
| Professional desktop shell | `src/desktop-shell-model.js`, `src/desktop-shell.js`, `src/desktop-shell.css` |
| Ribbon / command architecture | `src/command-catalog.js`, `src/command-workspace.js`, `src/command-workspace.css` |
| Continuous collision and swept envelopes | `src/collision.js`, `src/mesh-bvh.js`, `src/swept-volume.js`, `src/continuous-collision.js`, `src/collision-worker.js` |
| Tests and CI | `test/`, `.github/workflows/ci.yml` |

JT decoding runs in a browser worker. Saved imported display geometry can be uploaded separately to authenticated private storage. JT support is experimental, especially for external references and B-Rep-only inputs. Review mechanism link bindings, reference poses, and flange transforms. Treat KRL output as a draft until a target controller profile and reference cases are verified.

## Next work and acceptance

1. **Close the hosted verification gap.** In profile A, create and rename a disposable Study. In an independent profile B authenticated as the same authorized owner, open it and verify its name, revision, and saved state. Delete the test Study and confirm it disappears on refresh in A. Check legacy recovery separately if a legacy Study exists.
2. **Finish persisted Global Libraries.** Store owner-scoped immutable resource definitions and their versions separately from Study instance state. Reuse private geometry assets, preserve stable component/entity identities, and pin instances to versions. Verify two Studies and two instances in one Study remain independent after reopening and after a later resource version is published.
3. **Add reusable JT resource authoring.** Review and save a JT mechanism as a versioned resource, then insert it without re-importing. Validate a static fixture and a simple mechanism. Preserve component identities, available topology, and legacy Study compatibility; report unsupported source data explicitly.
4. **Develop synchronized selection and picking.** Connect viewport and editor selection by stable instance, component, and operation IDs. Model Pick Level and Pick Intent independently. Add preview and committed references, and enable exact surface or edge picking only where source topology supports it.
5. **Extend programming and simulation.** Verify per-robot operations and tool/base frames across save and reopen, then add reachability feedback, collision checks, coordinated workflows, and controller-validated OLP in verified increments.

## Release handoff

Build and test the exact GitHub commit intended for release. The existing Sites project is identified in `.openai/hosting.json`. Open its authorized source checkout, sync the verified GitHub tree, and package the Worker, client output, manifest, and migrations through the Sites publishing workflow. Publish to the current private audience and verify the terminal deployment result. GitHub CI validates the repository; Sites publication is a separate operation.

For a new Codex session, use this prompt.

> Continue Taelox from AGENTS.md and docs/CODEX_HANDOFF.md. Start from current main. Complete the active delivery-plan step and its acceptance checks, preserving the existing private Site and Study data. Merge and deploy verified product changes.
