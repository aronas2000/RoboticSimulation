# Continuous collision detection and swept-envelope analysis

## Workflow

1. Configure and enable Collision Sets as before, then compile a PTP/LIN path.
2. Open **Collisions → Check continuous path** (also invoked by Verify Path).
3. Review confirmed mesh contacts, clearance warnings, clear results and incomplete intervals. A warning or contact can coexist with partial coverage. A clear row means every eligible pair has been resolved for the modeled interval and clearance threshold.
4. **Inspect** jumps to an evaluated joint pose. If it is an unresolved interval, it is a potential finding, not confirmed contact. Actual contact includes triangle witnesses when available. Fractions refer to modeled motion progress, not elapsed controller time. The interval bounds are not a time-of-impact bracket.
5. **Show envelope** draws conservative cyan WORLD AABBs for moving mesh bodies participating in enabled sets, over the entire inbound move. Show All to inspect clear moves. Envelope on inspect combines the preview with the collision witness. AABB overlap alone is not contact. A preview can be partial independently of analysis results. This is not a triangulated swept solid or swept-volume union/volume measurement.
6. Optional **Guard playback on collision** refuses playback if the current full active path has not been analyzed, has a contact, or has incomplete coverage. Clearance warnings are allowed if contact absence is resolved. Disable it for deliberate visual inspection; it is not a safety interlock.

## Algorithm and scope

Each PTP move and every consecutive pair of solved LIN knots is modeled with linear joint interpolation, identical to playback under its monotone cubic progress law. No knot is skipped. Dwell adds no motion. Endpoints and knots are probed; each interval is processed by a conservative midpoint displacement bound derived from each mesh's link-local bounding-box corners and the actual parent chain. Each revolute joint contributes a bound on arc/chord displacement (degrees to radians); prismatic joints contribute translation (mm to metres). Space/reference-pivot kinematics and branched trees are supported. For affine robot base transforms, a matrix norm bound accounts for scale/shear. Attached tools follow their modeled parent link. Unchanged robots and equipment remain stationary.

Expand midpoint WORLD bounds by each body's displacement limit. If their swept AABBs are separated beyond the threshold, every pose in that interval is separated. Otherwise use the existing triangle BVH to determine a conservative lower bound on midpoint surface clearance, probing far enough to include both bodies' displacement limits. Subtract those limits and a numerical margin; when the resulting lower bound exceeds the required threshold, the entire interval is separated. Otherwise bisect, until a triangle contact is observed or separation is established. A known clearance warning lowers the required separation to the contact tolerance; subsequent intervals still check for worse contact. A confirmed contact resolves that pair's worst classification without exhaustive later contact enumeration. Intervals that cannot be resolved are marked incomplete, never silently cleared. A tangency at an unsampled instant can remain unresolved rather than produce a confirmed contact.

A path-level lower bound is reported, not an exact global minimum or an analytic first time of impact. The triangle contact tolerance is 0.00001 mm. The interval implementation uses floating-point engineering bounds, not formal interval arithmetic. The preview conservatively unions the root-interval enclosing boxes; empty space may be included, and overlapping envelopes need not collide simultaneously. No continuous solid-inside-solid containment, penetration depth, exact swept solid, changing geometry/IO, coordinated multi-robot trajectory or OEM controller interpolation is covered.

## Budgets

Existing geometry limits: 4,000 mesh bodies, 1 million unique triangles, 1.5 million unique vertices, 12,000 eligible pairs. Continuous path work: up to 12,000 pose contexts, 1.5 million pair checks and 5 million BVH node/triangle checks; maximum refinement depth 24 and minimum combined displacement 0.001 mm. Initial subdivisions at up to 10 degrees/mm per joint (capped at 64 per knot interval) improve pruning, not the final collision resolution. Insufficient budget, unsupported geometry, or tolerance-limited ambiguity produces incomplete coverage. Preview is separately limited to 128 bodies per segment, 4,000 returned boxes and 4,096 initial intervals across a program; a partial preview is explicitly labeled.

## Verification

Automated tests exercise a thin obstacle between the old fixed-step samples, contact and clearance findings, conservative envelope coverage, prismatic/revolute and branched/space kinematics, multiple LIN knots, and incomplete budget/tolerance handling. Existing fixture, attached-tool, selection, persistence and production-build tests remain. Verify interactively in a disposable Study with a real JT cell after publishing; private fixture and hosted performance are separate acceptance checks.
