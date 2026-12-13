# Taelox delivery plan

Status: active working plan

Taelox should provide familiar Process Simulate-style engineering workflows in a browser while keeping its own visual identity and avoiding false claims of native Process Simulate compatibility. The near-term goal is not to reproduce every command. It is to make one reliable engineering loop complete: create or open a Study, insert reusable equipment, inspect and manipulate it, save it, close it, and reopen it with the correct versioned state.

## Product principles

- A Study is a private, versioned engineering document. It owns instance identities, placement, visibility, joint values, Study-specific frames, operations, paths, taught locations, and recovery state.
- A Global Library resource is a reusable immutable definition. It owns geometry, component identities, mechanism definition, reference frames, metadata, and a version. A Study pins a resource version and updates only through an explicit command.
- The user interface follows the Process Simulate interaction model where it is useful: ribbon, Objects and Operations viewers, Properties, Graphic Viewer, Robot Center, Path Editor, Kinematics Editor, Pick Level, Pick Intent, selection filters, and visible command state.
- Geometry display triangles are not automatically CAD faces or edges. Exact face and edge picking is enabled only when source topology supports it; otherwise the application reports the available approximation.
- A selected robot, component, path, or location is an explicit object identity, not an application-wide singleton. Rendering, selection, motion, persistence, and commands resolve that identity consistently.
- Commands that change a Study flow through a shared command/transaction layer. Library publication, playback, and transient hover state are not Study undo entries.

## Current baseline

`main` includes database-backed Studies, revision conflicts, recovery drafts, Save As, the Welcome catalog, authenticated geometry assets, JT/GLB/STL import, a KUKA KR 60 HA mechanism, generic mechanism editing, motion authoring, and a first built-in KR 60 HA library instance implementation. A Study can already contain independent KR 60 HA instances with their own placement, visibility, joints, and motion targets.

The following needs completion or a stronger acceptance check before calling the foundation finished:

- Verify create, save, close, and reopen in independent signed-in browser sessions against the private live site.
- Verify migration of the owner's browser-local Study while preserving the original local recovery record.
- Turn the built-in library instance implementation into a full account-owned Global Libraries catalog with immutable persisted definitions, geometry reuse, publication, archive, and explicit version update behavior.
- Replace remaining singleton assumptions in the scene, motion, operations, and selection model before adding richer robot workflows.

## Process Simulate behavior to carry forward

The reference target is the interaction model, not the native Study file format or controller behavior.

| Area | Taelox target |
| --- | --- |
| Workspace | Ribbon commands; Objects, Operations, Properties, Graphic Viewer, Robot Center, Path Editor, and Kinematics Editor stay synchronized. |
| Selection | Component, entity/link, operation/path, and location selection have stable ownership and distinct hover versus committed selection state. |
| Picking | Pick Level chooses the selected target. Pick Intent independently chooses the point supplied to a command. |
| Pick Level | Component, Entity, Surface, and Edge are exposed only when the selected representation can support them. |
| Pick Intent | Snap, Self-Origin, On Edge, and Where Picked show a preview point and retain the instance, feature, coordinates, and reference frame when committed. |
| Equipment reuse | Inserted equipment is an independent Study instance; changing it does not modify the library definition or any other instance. |
| Programming | Robot Center and Path Editor operate on the selected robot. Tools, bases, operations, paths, locations, playback, and later postprocessing remain owned by that robot. |

Browser-reserved Process Simulate shortcuts are not a requirement. Toolbar controls must always expose Pick Level, Pick Intent, filters, and command availability; keyboard aliases may be added only when they are browser-safe.

## Delivery sequence

Each step ends with automated checks, a browser interaction check when the feature is visual, and a saved/reopened Study check when it changes document state. Do not begin the next step until the current gate is met or a specific blocker is recorded.

### Step 0 - Close the current persistence and release gap

Confirm the existing production deployment and execute the hosted Study lifecycle in two independent signed-in sessions. Recover one legacy browser-local Study while preserving its source. Record the current source commit, deployment, browser used, and any unavailable check.

Acceptance: a clearly named Study retains representative geometry and state after save, close, and reopen from the second session; conflicts and recovery remain recoverable.

### Step 1 - Finish Global Libraries as persisted resources

Introduce owner-scoped library folders/categories and immutable resource versions in the database. A resource record stores its metadata, geometry asset references, component/entity identities, mechanism definition, frame definition, and supported capability state. Geometry remains in private object storage and is deduplicated by content hash.

Keep library definition state separate from Study instance state. Provide search, properties, preview, Insert into Study, Save as Library Resource, archive, and explicit Create New Version commands. Existing built-in KR 60 HA version 1 remains stable.

Acceptance: insert one pinned KR 60 HA resource into two Studies and twice into one Study. Each instance has independent identity, highlight, pose, joints, and motion state; save/reopen restores all instances and geometry. Publishing a later version does not alter an existing Study until an explicit update is accepted.

### Step 2 - JT resource authoring and equipment reuse

Make the imported JT workflow publishable: inspect source geometry and assembly structure, surface detected kinematic metadata and unsupported data, review joints and bindings, validate the reference pose by jogging, select a resource type and name, then publish an immutable version. Support static fixture resources and simple revolute/prismatic devices alongside robots.

Preserve stable component and entity identity plus any available source topology. Treat external references, B-Rep-only data, coupled joints, closed loops, and unverifiable controller transforms as explicitly unsupported until implemented.

Acceptance: import the supplied KR 60 HA JT, save its reviewed mechanism once, insert it in a second Study without reimporting, and reopen it with the same pinned version, pose, geometry, and articulated components. Repeat the workflow with one static fixture and one simple mechanism.

### Step 3 - Typed scene model and command foundation

Formalize Study records for resources, instances, components, entities, frames, operations, paths, locations, and references. Add a typed selection service with selection set, active item, owner instance, target kind, optional entity/feature identity, source viewer, and active command context. Maintain separate transient hover state.

Route object edits through commands with undo/redo. Preserve explicit transform, unit, joint-reference, and frame-ownership conventions. Migrate legacy geometry paths to stable IDs where possible.

Acceptance: selecting a resource, component, entity, path, or location has one stable semantic target and survives save/reopen. Undo and redo cover placement, visibility, rename, duplicate, delete, and other implemented document edits.

### Step 4 - Process Simulate-style selection and picking

Synchronize Objects, Operations, Properties, Path Editor, and Graphic Viewer. Add component/entity/path/location highlight, selection filters, click-to-clear, multi-select, selection-box behavior, and hidden-object exclusion.

Implement Pick Level independently from Pick Intent. Add Snap, Self-Origin, On Edge, and Where Picked with visible preview and committed markers. Load/unload detailed entity representations separately from Pick Level. Exact surface/edge behavior requires compatible topology; tessellation-only assets disclose their limits.

Acceptance: a robot instance, one link/entity, an operation/path, and a location can be selected from either the viewer or tree and synchronize every relevant panel. Pick intents produce distinct, correct points and instance-bound references continue to follow moved equipment.

### Step 5 - Selected-robot programming workflow

Attach tools, bases, operations, paths, taught locations, motion settings, and playback ownership to the selected robot. Keep PTP and LIN authoring independent per robot, preserve it through Save As and reopening, and extend the operation hierarchy accordingly.

Acceptance: two robot instances in one Study own separate paths and location sets. Jogging, teaching, playback, and editing one do not affect the other.

### Step 6 - Simulation verification

Add selected-operation playback, clear reachability and joint-limit feedback, collision sets and highlighting, basic tool attachment, and I/O semantics. Keep geometric collision/reach checks distinct from controller timing claims.

Acceptance: the workspace explains why an operation is invalid, identifies the participating instances, and stores the verification-relevant Study state.

### Step 7 - KUKA OLP verification

Choose a target controller profile before extending the draft KRL exporter. Validate tool/base declarations, configuration, motion parameters, program structure, and reference cases. Add external axes only after their kinematics and controller semantics are explicit.

Acceptance: generated output is verified against agreed controller-profile reference cases. Unverified controller behavior remains labelled as draft.

### Step 8 - Further Process Simulate workflows

Prioritize sequence logic, coordinated devices, richer process operations, signals, virtual commissioning, planning, and integrations individually after the core document, library, selection, and programming contracts are dependable.

## Working protocol

1. Select exactly one step and state its acceptance case before editing.
2. Extend the data contract and migration before the UI that depends on it.
3. Add focused automated tests for IDs, ownership, persistence, authorization, version pinning, and command behavior.
4. Run the full suite and production build. Use an authorized browser with WebGL for visual and interaction checks.
5. Merge only verified work, deploy through the existing private Sites project without changing its audience, and record the source commit, saved version, deployment, and incomplete checks.

## Next implementation decision

The next implementation work should begin with Step 0 and then Step 1. Step 1 is deliberately limited to persisted robot resources and safe version pinning. It must be complete before JT authoring starts, so imported geometry and mechanism definitions have a durable library home instead of becoming another Study-local special case.
