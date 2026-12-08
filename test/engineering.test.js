import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { forward, inverse, HOME, JOINTS, poseFromMatrix, matrixFromPose, poseDistance } from '../src/robot.js';
import { createDemo, validateProject, serializeProject } from '../src/project.js';
import { compileProgram, sampleProgram } from '../src/motion.js';
import { exportKRL, programName } from '../src/krl.js';

test('zero-axis mechanism has the expected flange and TCP, independent of IK', () => {
  const result = forward([0, 0, 0, 0, 0, 0], 160);
  // Sum of X offsets (.12 + .62 + .54 + .10 + .10 + .08 + .16).
  assert.ok(Math.abs(result.position.x - 1.72) < 1e-10);
  assert.ok(Math.abs(result.position.y) < 1e-10);
  assert.ok(Math.abs(result.position.z - 0.52) < 1e-10);
  const zAxis = new Vector3(0, 0, 1).transformDirection(result.flange);
  assert.ok(zAxis.distanceTo(new Vector3(1, 0, 0)) < 1e-10);
});

test('base rotation rotates the entire mechanism about world Z', () => {
  const a = forward([0, -55, 65, 10, 40, 20]).position;
  const b = forward([90, -55, 65, 10, 40, 20]).position;
  assert.ok(Math.abs(b.x + a.y) < 1e-10);
  assert.ok(Math.abs(b.y - a.x) < 1e-10);
  assert.ok(Math.abs(b.z - a.z) < 1e-10);
});

test('ABC uses Z-Y-X order, including both gimbal-lock cases', () => {
  const pose = { x: 300, y: -40, z: 900, a: 90, b: 0, c: 0 };
  const rotatedX = new Vector3(1, 0, 0).transformDirection(matrixFromPose(pose));
  assert.ok(rotatedX.distanceTo(new Vector3(0, 1, 0)) < 1e-10);
  for (const b of [-90, -35, 0, 45, 90]) {
    const original = matrixFromPose({ ...pose, a: 63, b, c: -32 });
    const reconstructed = matrixFromPose(poseFromMatrix(original));
    const error = poseDistance(original, reconstructed);
    assert.ok(error.distance < 1e-10);
    assert.ok(error.angle < 1e-7, `B=${b}: ${error.angle}`);
  }
});

test('IK solves a world Cartesian displacement while holding tool orientation', () => {
  const desired = forward(HOME).tcp.clone();
  desired.elements[12] += 0.04;
  desired.elements[13] -= 0.03;
  desired.elements[14] += 0.02;
  const solution = inverse(desired, HOME);
  assert.equal(solution.ok, true);
  const actual = forward(solution.joints).tcp;
  const error = poseDistance(actual, desired);
  assert.ok(error.distance < 0.00005);
  assert.ok(error.angle < 0.0005);
  solution.joints.forEach((q, i) => assert.ok(q >= JOINTS[i].min && q <= JOINTS[i].max));
});

test('IK rejects an unreachable pose and preserves the original joint seed', () => {
  const target = new Matrix4().makeTranslation(15, 15, 15);
  const seed = [...HOME];
  const solution = inverse(target, seed);
  assert.equal(solution.ok, false);
  assert.deepEqual(solution.joints, HOME);
  assert.deepEqual(seed, HOME);
});

test('demo LIN paths track their Cartesian line and orientation between solved samples', () => {
  const project = createDemo();
  const program = compileProgram(project);
  assert.ok(program.duration > 5 && program.duration < 30);
  for (const segment of program.segments.filter(s => s.motion === 'LIN')) {
    const first = forward(segment.samples[0]).tcp;
    const last = forward(segment.samples.at(-1)).tcp;
    const p0 = new Vector3().setFromMatrixPosition(first);
    const p1 = new Vector3().setFromMatrixPosition(last);
    const line = p1.clone().sub(p0);
    const q0 = new Quaternion().setFromRotationMatrix(first);
    const q1 = new Quaternion().setFromRotationMatrix(last);
    for (let i = 0; i <= 35; i++) {
      const u = i / 35;
      const t = u * u * (3 - 2 * u);
      const state = sampleProgram(program, segment.start + segment.duration * u);
      const actual = forward(state.joints).tcp;
      const position = new Vector3().setFromMatrixPosition(actual);
      const wanted = p0.clone().addScaledVector(line, t);
      assert.ok(position.distanceTo(wanted) < 0.0002, `LIN deviation: ${position.distanceTo(wanted)} m`);
      const actualQ = new Quaternion().setFromRotationMatrix(actual);
      assert.ok(actualQ.angleTo(q0.clone().slerp(q1, t)) < 0.001);
    }
  }
});

test('PTP midpoints interpolate joints and playback endpoints stay continuous', () => {
  const project = createDemo();
  const program = compileProgram(project);
  const segment = program.segments[1];
  const middle = sampleProgram(program, segment.start + segment.duration / 2);
  middle.joints.forEach((q, i) => assert.ok(Math.abs(q - (segment.samples[0][i] + segment.samples.at(-1)[i]) / 2) < 1e-9));
  for (let i = 1; i < program.segments.length; i++) {
    const previous = program.segments[i - 1].samples.at(-1);
    const next = program.segments[i].samples[0];
    assert.deepEqual(next, previous);
  }
  assert.deepEqual(sampleProgram(program, program.duration + 20).joints, project.targets.at(-1).joints);
});

test('a LIN move across the base axis is rejected instead of jumping configurations', () => {
  const project = createDemo();
  project.startJoints = [-90, -60, 60, 0, 90, 0];
  project.targets = [{ id: 'bad-line', name: 'Cross the base', motion: 'LIN', speed: 100, joints: [90, -60, 60, 0, 90, 0] }];
  assert.throws(() => compileProgram(project), /cannot be solved continuously/);
});

test('project round trip preserves angles, speed, tool and start frame', () => {
  const project = createDemo();
  project.name = 'Study with Unicode · α';
  project.toolLength = 225;
  project.currentJoints[0] = 32.5;
  assert.deepEqual(validateProject(JSON.parse(serializeProject(project))), project);
  for (const mutate of [
    p => { p.targets[0].joints[0] = 999; },
    p => { p.currentJoints[0] = NaN; },
    p => { p.targets[0].speed = 0; },
    p => { p.targets[0].motion = 'CIRC'; },
    p => { p.targets[1].id = p.targets[0].id; },
    p => { p.toolLength = Infinity; },
  ]) {
    const invalid = createDemo();
    mutate(invalid);
    assert.throws(() => validateProject(invalid));
  }
});

test('draft KRL uses joint PTP, Cartesian LIN, millimeters, and meters/second', () => {
  const project = createDemo();
  const file = exportKRL(project);
  assert.match(file.source, /GENERIC 6R KINEMATICS/);
  assert.match(file.source, /PTP \{A1 -28\.000, A2 -66\.000/);
  assert.match(file.source, /\$VEL.CP = 0\.1500/);
  assert.match(file.source, /LIN \{X 990\.108, Y -526\.450, Z 553\.036/);
  assert.match(file.source, /Z 160\.000, A 0\.000, B 0\.000, C 0\.000/);
  assert.ok(file.source.endsWith('END\n'));
  assert.ok(file.filename.endsWith('.src'));
  assert.ok(programName('123 '.repeat(20)).length <= 24);
  assert.match(programName('123'), /^[A-Z][A-Z0-9_]*$/);
  project.targets[0].name = 'Name\nHALT\n;Injected';
  assert.equal(exportKRL(project).source.split('\n').some(line => line === 'HALT'), false);
});
