import { Matrix4, Quaternion, Vector3, MathUtils } from 'three';

const { degToRad, radToDeg, clamp } = MathUtils;
export const MODEL_ID = 'generic-6r-v1';
export const JOINTS = [
  { name: 'A1', label: 'Base', axis: [0, 0, 1], offset: [0, 0, 0.32], min: -170, max: 170 },
  { name: 'A2', label: 'Shoulder', axis: [0, 1, 0], offset: [0.12, 0, 0.2], min: -125, max: 35 },
  { name: 'A3', label: 'Elbow', axis: [0, 1, 0], offset: [0.62, 0, 0], min: -120, max: 155 },
  { name: 'A4', label: 'Forearm', axis: [1, 0, 0], offset: [0.54, 0, 0], min: -185, max: 185 },
  { name: 'A5', label: 'Wrist bend', axis: [0, 1, 0], offset: [0.1, 0, 0], min: -120, max: 120 },
  { name: 'A6', label: 'Wrist roll', axis: [1, 0, 0], offset: [0.1, 0, 0], min: -350, max: 350 },
];
export const HOME = [0, -70, 80, 0, 80, 0];

// Right-handed world: Z up. Distances are meters; joint values are degrees.
// The flange's local Z points out of the wrist. This is a generic mechanism,
// not a calibrated KUKA robot or a manufacturer axis-sign convention.
export function forward(joints, toolLength = 160) {
  const matrix = new Matrix4();
  const frames = [];
  for (let i = 0; i < 6; i++) {
    const joint = JOINTS[i];
    matrix.multiply(new Matrix4().makeTranslation(...joint.offset));
    const origin = new Vector3().setFromMatrixPosition(matrix);
    const axis = new Vector3(...joint.axis).transformDirection(matrix);
    matrix.multiply(new Matrix4().makeRotationAxis(new Vector3(...joint.axis), degToRad(joints[i])));
    frames.push({ origin, axis, matrix: matrix.clone() });
  }
  const flange = matrix.clone()
    .multiply(new Matrix4().makeTranslation(0.08, 0, 0))
    .multiply(new Matrix4().makeRotationY(Math.PI / 2));
  const tcp = flange.clone().multiply(new Matrix4().makeTranslation(0, 0, toolLength / 1000));
  return { frames, flange, tcp, position: new Vector3().setFromMatrixPosition(tcp) };
}

// KUKA-style ABC: Rz(A) * Ry(B) * Rx(C), angles in degrees.
export function matrixFromPose({ x, y, z, a, b, c }) {
  return new Matrix4().makeTranslation(x / 1000, y / 1000, z / 1000)
    .multiply(new Matrix4().makeRotationZ(degToRad(a)))
    .multiply(new Matrix4().makeRotationY(degToRad(b)))
    .multiply(new Matrix4().makeRotationX(degToRad(c)));
}

export function poseFromMatrix(matrix) {
  const e = matrix.elements;
  const b = Math.asin(clamp(-e[2], -1, 1));
  const regular = Math.abs(Math.cos(b)) > 1e-7;
  const a = regular ? Math.atan2(e[1], e[0]) : Math.atan2(-e[4], e[5]);
  const c = regular ? Math.atan2(e[6], e[10]) : 0;
  return { x: e[12] * 1000, y: e[13] * 1000, z: e[14] * 1000, a: radToDeg(a), b: radToDeg(b), c: radToDeg(c) };
}

function orientationError(target, current) {
  const q = new Quaternion().setFromRotationMatrix(target)
    .multiply(new Quaternion().setFromRotationMatrix(current).invert()).normalize();
  if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
  const s = Math.hypot(q.x, q.y, q.z);
  return s < 1e-10 ? new Vector3() : new Vector3(q.x, q.y, q.z).multiplyScalar(2 * Math.atan2(s, q.w) / s);
}

function solveLinear(a, b) {
  const rows = a.map((row, i) => [...row, b[i]]);
  for (let i = 0; i < 6; i++) {
    let pivot = i;
    for (let k = i + 1; k < 6; k++) if (Math.abs(rows[k][i]) > Math.abs(rows[pivot][i])) pivot = k;
    [rows[i], rows[pivot]] = [rows[pivot], rows[i]];
    if (Math.abs(rows[i][i]) < 1e-12) return null;
    const scale = rows[i][i];
    for (let j = i; j <= 6; j++) rows[i][j] /= scale;
    for (let k = 0; k < 6; k++) {
      if (k === i) continue;
      const factor = rows[k][i];
      for (let j = i; j <= 6; j++) rows[k][j] -= factor * rows[i][j];
    }
  }
  return rows.map(row => row[6]);
}

export function inverse(target, seed, toolLength = 160) {
  const joints = [...seed];
  const wanted = new Vector3().setFromMatrixPosition(target);
  let positionError = Infinity;
  let angleError = Infinity;
  for (let iteration = 0; iteration < 220; iteration++) {
    const fk = forward(joints, toolLength);
    const dp = wanted.clone().sub(fk.position);
    const dr = orientationError(target, fk.tcp);
    positionError = dp.length();
    angleError = dr.length();
    if (positionError < 0.00004 && angleError < 0.0004) return { ok: true, joints, positionError, angleError };
    const weight = 0.35;
    const error = [...dp.toArray(), ...dr.multiplyScalar(weight).toArray()];
    const columns = fk.frames.map(frame => [
      ...frame.axis.clone().cross(fk.position.clone().sub(frame.origin)).toArray(),
      ...frame.axis.clone().multiplyScalar(weight).toArray(),
    ]);
    const normal = columns.map((ci, i) => columns.map((cj, j) =>
      ci.reduce((sum, v, k) => sum + v * cj[k], 0) + (i === j ? 0.00012 : 0)));
    const rhs = columns.map(column => column.reduce((sum, v, k) => sum + v * error[k], 0));
    const step = solveLinear(normal, rhs);
    if (!step) break;
    const scale = Math.min(1, 0.14 / Math.max(...step.map(Math.abs), 1e-9));
    for (let i = 0; i < 6; i++) joints[i] = clamp(joints[i] + radToDeg(step[i] * scale), JOINTS[i].min, JOINTS[i].max);
  }
  return { ok: false, joints: [...seed], positionError, angleError };
}

export function poseDistance(a, b) {
  return {
    distance: new Vector3().setFromMatrixPosition(a).distanceTo(new Vector3().setFromMatrixPosition(b)),
    angle: orientationError(a, b).length(),
  };
}

export function interpolatePose(a, b, fraction) {
  const position = new Vector3().setFromMatrixPosition(a).lerp(new Vector3().setFromMatrixPosition(b), fraction);
  const rotation = new Quaternion().setFromRotationMatrix(a).slerp(new Quaternion().setFromRotationMatrix(b), fraction);
  return new Matrix4().compose(position, rotation, new Vector3(1, 1, 1));
}
