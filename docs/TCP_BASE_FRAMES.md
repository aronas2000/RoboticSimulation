# TCP and base frame management

## Workflow
Select a robot in Objects or Robot Center. Open **TCP & Base Frames** from the Robot/Operation ribbon or Robot Center. Create or edit named tool/base definitions using six coordinates. Pick an active tool and base in Robot Center, then jog or teach a location. The Path Editor lists the assigned tool, base and TCP XYZ in that base. Select one or more locations and assign frames in Properties; this preserves taught joint values. Go to Location activates its assigned frames. Offset uses each selected location's assigned base and TCP; failed IK leaves the complete selection unchanged.

## Ownership and transform conventions
- Definitions belong to individual Study robot instances, not shared library definitions. IDs are scoped to the robot. A duplicated Study retains frame IDs in the new owner scope.
- XYZ is millimeters, ABC is degrees with Rz(A) Ry(B) Rx(C). Named tools are flange-relative. Default TCP uses the original numeric Z offset. Tool frames are not physical collision geometry.
- Named bases are robot-root-relative and move with robot placement. Robot base is the identity in robot-root coordinates; WORLD is the identity in Study world coordinates. Base axes can be toggled in the viewer; the active triad is longer. The active TCP uses the existing TCP axes and dot.
- Joint values remain authoritative. Reassignment or editing a referenced definition changes Cartesian interpretation, not stored joints. Missing assignments mean Default TCP / Robot base, never the active jog setting. Teach captures the active assignment. Legacy Studies need no destructive migration.
- Named frames cannot be deleted while active or referenced by any path. Copy/paste is confined to the same robot and rejects unavailable copied references.
- Undo/redo covers active choices, default TCP offset, frame creation/edit/deletion and assignment, as well as path commands. History remains session-local.

## Motion and export
FK and IK use the full flange-to-TCP transform. Cartesian jogging is in the active base. Each motion segment uses its destination location's TCP for interpolation and tracing; playback displays the assigned TCP/base without changing persisted active choices. Different TCPs can cause discontinuities between traces. Bases specify coordinate representation, not movement of taught joints.
Draft KRL switches explicit $TOOL and $BASE values when assignments change, emits PTP joints and LIN coordinates in the assigned base, and converts WORLD bases to robot-root coordinates. No controller tool/base table indices, calibration, status/turn generation, external axes or collision checks are claimed. Review actual controller conventions before using any program.

## Acceptance
Create distinct tools and bases on two robots, teach and batch-assign locations, verify Go to Location, jog, playback and traces, undo changes, save and reopen, then Save As. Test invalid names/references, deletion protection, nontrivial robot placement and rotated/translated TCPs. Engineering and SQLite-backed persistence tests cover composition, frame isolation, legacy compatibility, export and deletion checks. Live browser and controller verification remain separate.
