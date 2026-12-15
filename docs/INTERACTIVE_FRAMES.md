# Interactive TCP and reference frame construction

Open **Construct Frame** in the Robot/Operation ribbon, the object context menu, or **Construct from geometry** in TCP & Base Frames. The panel is modeless; orbit, zoom and use existing Pick Level and Pick Intent options. Choose Tool/TCP or Base, a new or existing frame, and a construction method. The current active robot owns the result; picking another robot or equipment does not activate that robot. Point captures do not overwrite the Study's committed pick.

Methods:
- Three points: origin, positive X point, and a point on the positive-Y side of the XY plane. The basis is orthonormal and right-handed, with Z = X cross XY-plane vector and Y = Z cross X. Coincident points (within 0.1 mm) or nearly collinear points are rejected.
- Picked origin with parent orientation, WORLD orientation, or normalized picked-component orientation. Component axes remove imported scale; reflected/sheared or degenerate transforms are rejected.
- Current TCP world pose (active tool definition, current joints).

Capture each point in the viewer, or use the committed pick. Select a point to replace it; Undo point removes the last occupied point; Reset clears all. A preview displays colored captured points, construction lines and the RGB coordinate triad. Axis length is configurable (10–2000 mm). The panel displays parent-relative XYZABC and WORLD coordinates; the full-precision pose is saved rather than rounded display values. Close/escape cancels without changing the document. Playback is blocked during construction. Changes to robot pose/placement, frame settings or equipment geometry/attachment invalidate point snapshots; switching owner or Study cancels the builder.

TCP coordinates are relative to the robot flange; named base coordinates are relative to the robot root, not a permanently fixed WORLD fixture. The source geometry is used to construct a snapshot only: no persistent CAD associativity, surface-normal or circular-edge recognition, or dynamic equipment-owned frame relationships. The resulting frames follow the existing robot-owned semantics, are compatible with location assignments and controller mappings, are undoable and persisted using existing Study storage. Replacing an existing frame requires confirmation; taught joints remain unchanged. Make active is optional. Physical equipment geometry remains independent of TCP definition. KUKA controller calibration still requires independent verification.

## Acceptance
Test coincident/collinear rejection, normalized component orientation, scale and reflection/shear rejection, parent-local/world conversion including rotated robot placement and ABC singularity, active robot preservation, preview/cancel, save/reopen/duplicate and regression tests. Browser interaction and hosted validation remain separate.

A context-menu invocation uses the actual clicked geometry reference when available; object-tree invocations start without an implicit pick. Current-TCP mode refreshes its preview when the robot pose changes and requires a new save action if the change is first detected at commit time.
