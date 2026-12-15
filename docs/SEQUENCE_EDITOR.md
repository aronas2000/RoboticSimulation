# PS-style Sequence Editor

## Workflow

Open Sequence Editor from View, Operation or Simulation. It is a fifth dockable viewer, initially hidden and stacked with Path Editor. Add an operation by selecting its robot and path, or select operations in the Operation Viewer and choose Add Selected Operations. Reorder steps with Up/Down. Edit a step to change its name, lane, operation, start delay or explicit prerequisites. Remove deletes only the sequence reference and links to it, not robot paths. Sequence Undo/Redo is independent of path and placement history.

## Scheduling

The Study owns one sequence (up to 160 steps; up to 24 explicit prerequisites per step). Each robot and the optional Cell lane have implicit finish-to-start ordering based on the step list. Independent lanes may run in parallel. Timed waits occupy their lane. A start delay applies after all predecessors complete. Set event and Wait event are zero-duration, one-shot named milestones; a wait depends on the unique producer, regardless of lane. Signals latch for the cycle, and seeking reconstructs them from schedule time. Missing producers, duplicate producers and cyclic dependency deadlocks block schedule compilation, but the author can save incomplete definitions and repair them.

Build Schedule compiles each distinct referenced path using the existing PTP/LIN motion compiler in a cancellable worker. Bounds: 5,000 unique motion segments, 30,000 LIN solver steps, and a 24-hour modeled schedule. Consecutive operations on a robot must have matching actual compiled endpoint and next start joints (0.05 degrees/mm per-axis tolerance for numerical solver roundoff). There is no automatic transition planning. Add an explicit taught transition if needed. Timing is estimated and assumes rest-to-rest motion. The Gantt chart shows per-robot lanes, explicit/event dependencies, waiting gaps, operation/event bars and one duration-driving critical chain.

## Preview

Play, Pause, Stop/restore, previous/next boundary, timeline seek, jump-to-time and speed override control one coordinated visual clock. Each scheduled robot starts at its first operation's authored start, holds between operations and retains its endpoint after completion. Unscheduled robots hold the authored current pose. Attached equipment follows each preview flange. Preview is scene-only; robot currentJoints, taught locations and saved/recovery Study data remain unchanged. Stop, Escape, leaving the editor, incompatible editing, modal opening or Study changes restore the authored poses. View navigation remains available during preview, but selection/editing is restricted. Underlying operation edits invalidate compiled timing; recompile before continuing.

Single-path collision results cannot certify a multi-moving-robot sequence. Preview is blocked while the existing single-path collision guard or live sampled checks are enabled. The preview banner explicitly states that it is not collision verified. This release does not run a continuous coordinated collision scan, model a PLC, execute arbitrary boolean expressions, branch/loop, actuate I/O, automatically bridge mismatched poses or send instructions to a robot controller. KRL path export is unchanged.

## Persistence and acceptance

Definitions are optional version-5 Study data, with no SQL migration. Validation checks robot/path ownership and dependency identities. Deleting a referenced robot/path or undoing creation of a referenced path is blocked until the references are removed. Save As remaps robot, path and sequence step identities and dependency links. Compiled motion and preview state are not persisted.

Automated checks cover graph scheduling, synchronization, cycles, wait timing, motion compilation, continuity, deterministic seeking, reference validation, Study save/reopen and Save As, and dock wiring. Hosted browser acceptance: open two or more robots, create overlapping paths and event waits, build the schedule, seek and play, verify equipment follows each flange, stop and compare authored joint values, save/reopen and duplicate, test tabbing/docking, edit a path and verify stale timing is invalidated. Browser acceptance and Sites publishing require an appropriate environment.
