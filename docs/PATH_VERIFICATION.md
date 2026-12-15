# Path Verification

The verifier is a read-only, sampled kinematic analysis of the active robot-owned path, not a collision or controller safety certification. It checks the start joint pose, every taught location and every inbound segment using the location's assigned TCP. A location stored as joint coordinates is reachable in the model when its joints are valid and its FK is finite; this does not prove that a continuous Cartesian approach exists.

## Checks and engineering thresholds
- Joint shape, finite values, model limits, motion type/speed, tool/base references and finite FK. Within 5 degrees/mm or 5% of a joint's range (whichever is smaller) generates a near-limit warning.
- Geometric TCP Jacobian of unlocked flange ancestors, with rotation rows weighted 0.35 m/rad. Scaled smallest/largest singular value below 0.02 warns; below 0.0001 is labelled singular. This heuristic is not a controller singularity limit, and underactuated mechanisms have limited Cartesian capabilities.
- PTP: joint interpolation sampled with at most 2 degrees/mm per axis per step. LIN: existing continuous IK solver at <=8 mm/0.025 rad nominal intervals; sampled knots and midpoints checked against the intended Cartesian line/orientation. Warn at >0.5 mm or >0.1 degrees; error at >2 mm or >0.5 degrees. Raw taught endpoint joint mismatch >1 degree/mm is an error even if TCP poses match. A failed or discontinuous solve identifies its approximate sample fraction.
- Later segments after a failed or incomplete move are independently checked from the preceding taught joint pose (or the latest usable independently solved endpoint). They are explicitly incomplete for end-to-end verification. Invalid start poses never become a pass.
- The browser work is bounded: 3000 LIN solve steps per segment, 30000 per path; at most 30000 sampled segment checks, 6001 per segment. Budget exhaustion means incomplete, not pass. These limits protect the research UI; split unusually large moves.
- A pass means no issues were found in these sampled model checks. No collision/clearance, payload, acceleration, controller status/turn, speed-limit certification, dynamic safety, calibration or native KRL validation is claimed.

## Acceptance
Check ordinary PTP/LIN, a near limit, a wrist singularity, a disconnected LIN and a taught joint-turn mismatch. Confirm all results use robot-specific tool definitions and placed mechanism transforms. Editing locations, start joints, assigned frames or the model invalidates previous results. Verification never mutates taught joints or Study data.
