import { Matrix4, Quaternion, Vector3, MathUtils } from 'three';
import { GENERIC } from './models.js';

const { degToRad, radToDeg, clamp } = MathUtils;
export const MODEL_ID = GENERIC.id;
export const JOINTS = GENERIC.joints;
export const HOME = GENERIC.home;

export function forward(joints, toolLength = 160, model = GENERIC) {
  const frames = [];
  for(let i=0;i<model.joints.length;i++) {
    const joint=model.joints[i], parent=joint.parent??i-1;
    const matrix=parent<0 ? (model.baseMatrix?new Matrix4().fromArray(model.baseMatrix):new Matrix4()) : frames[parent].matrix.clone();
    const amount=joint.type==='prismatic' ? joints[i]/1000 : degToRad(joints[i]);
    let origin,axis;
    if(model.space) {
      origin=new Vector3(...joint.offset).applyMatrix4(matrix);
      axis=new Vector3(...joint.axis).transformDirection(matrix);
      const delta=joint.type==='prismatic' ? (joints[i]-model.home[i])/1000 : degToRad(joints[i]-model.home[i]);
      matrix.multiply(new Matrix4().makeTranslation(...joint.offset));
      matrix.multiply(joint.type==='prismatic' ? new Matrix4().makeTranslation(...joint.axis.map(x=>x*delta)) : new Matrix4().makeRotationAxis(new Vector3(...joint.axis),delta));
      matrix.multiply(new Matrix4().makeTranslation(...joint.offset.map(x=>-x)));
    } else {
      matrix.multiply(new Matrix4().makeTranslation(...joint.offset));
      origin=new Vector3().setFromMatrixPosition(matrix);
      axis=new Vector3(...joint.axis).transformDirection(matrix);
      matrix.multiply(joint.type==='prismatic' ? new Matrix4().makeTranslation(...joint.axis.map(x=>x*amount)) : new Matrix4().makeRotationAxis(new Vector3(...joint.axis),amount));
    }
    frames.push({origin,axis,matrix});
  }
  const flange=(frames[model.flangeParent??frames.length-1]?.matrix.clone() ?? new Matrix4())
    .multiply(new Matrix4().makeTranslation(...model.flangeOffset))
    .multiply(new Matrix4().makeRotationZ(degToRad(model.flangeABC[0])))
    .multiply(new Matrix4().makeRotationY(degToRad(model.flangeABC[1])))
    .multiply(new Matrix4().makeRotationX(degToRad(model.flangeABC[2])));
  // Numeric TCPs retain legacy flange-Z behavior; named TCPs use full XYZ/ABC.
  const tool=typeof toolLength==='number'?new Matrix4().makeTranslation(0,0,toolLength/1000)
    :matrixFromPose({x:toolLength[0],y:toolLength[1],z:toolLength[2],a:toolLength[3],b:toolLength[4],c:toolLength[5]});
  const tcp=flange.clone().multiply(tool);
  return {frames,flange,tcp,position:new Vector3().setFromMatrixPosition(tcp)};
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

export function inverse(target, seed, toolLength = 160, model = GENERIC) {
  const joints = [...seed];
  const wanted = new Vector3().setFromMatrixPosition(target);
  let positionError = Infinity;
  let angleError = Infinity;
  for (let iteration = 0; iteration < 220; iteration++) {
    const fk = forward(joints, toolLength, model);
    const dp = wanted.clone().sub(fk.position);
    const dr = orientationError(target, fk.tcp);
    positionError = dp.length();
    angleError = dr.length();
    if (positionError < 0.00004 && angleError < 0.0004) return { ok: true, joints, positionError, angleError };
    const weight = 0.35;
    const error = [...dp.toArray(), ...dr.multiplyScalar(weight).toArray()];
    const ancestors=new Set();
    let ancestor=model.flangeParent??model.joints.length-1;
    while(ancestor>=0){ancestors.add(ancestor);ancestor=model.joints[ancestor].parent??ancestor-1;}
    const columns=fk.frames.map((frame,i)=> {
      if(!ancestors.has(i)||model.joints[i].locked)return [0,0,0,0,0,0];
      return model.joints[i].type==='prismatic' ? [...frame.axis.toArray(),0,0,0] : [
        ...frame.axis.clone().cross(fk.position.clone().sub(frame.origin)).toArray(),
        ...frame.axis.clone().multiplyScalar(weight).toArray(),
      ];
    });
    const normal=Array.from({length:6},(_,i)=>Array.from({length:6},(_,j)=>columns.reduce((sum,c)=>sum+c[i]*c[j],0)+(i===j?0.00012:0)));
    const y=solveLinear(normal,error);if(!y)break;
    const step=columns.map(c=>c.reduce((sum,v,k)=>sum+v*y[k],0));
    const scale=Math.min(1,.14/Math.max(...step.map(Math.abs),1e-9));
    for(let i=0;i<joints.length;i++)joints[i]=clamp(joints[i]+(model.joints[i].type==='prismatic'?step[i]*1000:radToDeg(step[i]))*scale,model.joints[i].min,model.joints[i].max);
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
