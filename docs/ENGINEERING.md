# Engineering notes

## Generic 6R model

This model was created for the prototype. It is not derived from a manufacturer robot definition or a Process Simulate robot library.

Each joint applies the listed translation in its parent's frame, followed by rotation about its local axis. Lengths below are millimeters and joint values are degrees.

| Joint | Parent-frame offset X/Y/Z | Local axis | Limits |
|---|---|---|---|
| A1 | 0 / 0 / 320 | Z | −170 … 170 |
| A2 | 120 / 0 / 200 | Y | −125 … 35 |
| A3 | 620 / 0 / 0 | Y | −120 … 155 |
| A4 | 540 / 0 / 0 | X | −185 … 185 |
| A5 | 100 / 0 / 0 | Y | −120 … 120 |
| A6 | 100 / 0 / 0 | X | −350 … 350 |

The final wrist transform is translated 80 mm along local X and rotated +90° about local Y to define a flange whose Z points outward. The TCP is translated along flange Z, initially 160 mm. The initial home pose is `[0, -70, 80, 0, 80, 0]`.

The orange robot and gripper are procedural visualization geometry. The table and workpiece are reference meshes; none participate in collision or rigid-body physics.

## Inverse kinematics

The solver uses an analytic geometric Jacobian and damped least squares. Translation error is in meters, orientation error is a world-space axis-angle rotation vector in radians, and rotational rows are weighted by 0.35. Steps are limited and clamped to joint limits.

Convergence requires less than 0.04 mm position error and 0.0004 rad orientation error. The seed is the current joint pose; the solver does not enumerate all possible inverse branches. A failed solve preserves the original pose. "No solution found" describes this seeded numerical solve and is not a mathematical proof of global unreachability.

## Motion and time

PTP uses a smoothstep time law over joint angles. The nominal maximum joint rate is 100 deg/s multiplied by the target's PTP percentage. Duration accounts for smoothstep's peak-to-average velocity ratio of 1.5.

LIN interpolates world position and uses quaternion slerp for tool orientation. Each intermediate IK solve uses the preceding solution as its seed. Samples are spaced by at most 8 mm of translational path / 0.025 rad of orientation change. A failed solve or a jump greater than 25° between adjacent samples rejects the program. Playback interpolates joints between samples; the resulting TCP path is approximate.

LIN time accounts for requested TCP speed, a nominal 45 deg/s orientation rate and the nominal 100 deg/s joint rate. The common smoothstep time law stops at every target. There is no blending, controller acceleration model or payload model. Do not treat the displayed duration as a controller cycle-time prediction.

The supplied demo is checked numerically for sub-0.2 mm Cartesian deviation and sub-0.001 rad orientation deviation along LIN playback. That tolerance is tested for the supplied demo, not guaranteed for arbitrary user-authored paths.

## KRL output contract

The `.src` postprocessor emits:

- A sanitized `RS_...` program name, limited to 24 ASCII characters.
- A prominent generic-model/draft comment header.
- `BAS (#INITMOV,0)`, exact-stop advance behavior, and explicit tool/base frames.
- An initial joint PTP to the saved program start pose.
- Joint-coordinate PTP targets, with `BAS (#VEL_PTP,...)`.
- Cartesian LIN targets, converting UI millimeters/second to `$VEL.CP` meters/second.

Tool position is `(0, 0, toolLength)` in flange coordinates; base is world identity. The postprocessor does not generate status/turn (S/T), external axes, gripper IO, inline forms, robot-specific configuration or a `.dat` file. Generic joint conventions are not KUKA axis conventions. The generated source has not been compiled or executed on a KUKA controller.

## Persistence

Version 1 JSON contains the model ID, study name, tool length, initial/current joint positions, and ordered targets with stable IDs, names, motion types, speeds and joint poses. Input validation rejects unknown model/schema versions, nonfinite values, duplicate/empty IDs, invalid motions/speeds, more than 500 targets and out-of-limit joint angles. The UI limits imported files to 2 MB. Invalid imports leave the current study unchanged.

Imported strings are displayed as text or HTML-escaped. KRL comments are flattened to one ASCII line; program names are sanitized. There are no backend endpoints, telemetry or robot connections. Installed dependencies are bundled into the static build.

## Recommended next work

1. Select an actual KUKA robot/controller combination and obtain its legitimate kinematic definition, link meshes, joint conventions and limits.
2. Validate FK, IK branches and tool/base transforms against known controller or Process Simulate poses.
3. Add robust mesh collision checking, including self-collision and motion-segment checks.
4. Implement KUKA configuration handling and a controller-tested postprocessor.
5. Add controller-specific motion constraints and IO/process operations.

The FK/IK, motion compilation, rendering and postprocessor modules are separate so those features can be introduced without replacing the workspace.
