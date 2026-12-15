import {Matrix4,Vector3} from 'three';
import {matrixFromPose,poseFromMatrix} from './robot.js';

export const FRAME_METHODS=Object.freeze({
 three:'Three points (origin, +X, XY plane)',
 parent:'Picked point · parent orientation',
 world:'Picked point · WORLD orientation',
 component:'Picked point · component orientation',
 current:'Current TCP pose',
});
export const FRAME_POINT_MIN_M=.0001;
const MIN_SINE=.001;
const xyzabc=['x','y','z','a','b','c'];
function point(value){
 if(!Array.isArray(value)||value.length!==3||!value.every(Number.isFinite))throw Error('Capture a valid point in the Graphic Viewer.');
 return new Vector3(...value);
}
export function requiredFramePoints(method){
 if(!Object.hasOwn(FRAME_METHODS,method))throw Error('Unknown frame construction method.');
 return method==='three'?3:method==='current'?0:1;
}
export function threePointFrame(origin,xPoint,planePoint){
 const o=point(origin),x=point(xPoint).sub(o),v=point(planePoint).sub(o);
 if(x.length()<FRAME_POINT_MIN_M||v.length()<FRAME_POINT_MIN_M)throw Error('Points must be at least 0.1 mm apart.');
 x.normalize();v.normalize();
 const z=x.clone().cross(v);
 if(z.length()<MIN_SINE)throw Error('The three points are collinear or nearly collinear. Choose a different XY-plane point.');
 z.normalize();
 const y=z.clone().cross(x).normalize();
 return new Matrix4().makeBasis(x,y,z).setPosition(o);
}
// Use normalized component axes, never transfer imported scale to a frame.
// A reflected/sheared component does not define unambiguous right-handed axes.
export function rigidOrientation(matrix){
 if(!matrix?.elements?.every(Number.isFinite))throw Error('Orientation source is unavailable.');
 const e=matrix.elements,axes=[new Vector3(e[0],e[1],e[2]),new Vector3(e[4],e[5],e[6]),new Vector3(e[8],e[9],e[10])];
 if(axes.some(axis=>axis.length()<1e-10))throw Error('Component has a degenerate transform.');
 axes.forEach(axis=>axis.normalize());
 if(Math.abs(axes[0].dot(axes[1]))>1e-6||Math.abs(axes[0].dot(axes[2]))>1e-6||Math.abs(axes[1].dot(axes[2]))>1e-6||axes[0].clone().cross(axes[1]).dot(axes[2])<.999999)throw Error('Component axes are sheared or reflected. Use three points or parent/WORLD orientation instead.');
 // Re-orthogonalize minor floating-point drift.
 const x=axes[0],z=x.clone().cross(axes[1]).normalize(),y=z.clone().cross(x).normalize();
 return new Matrix4().makeBasis(x,y,z);
}
export function buildWorldFrame(method,picks,parent,currentTcp){
 const count=requiredFramePoints(method);
 if(picks.length<count||picks.slice(0,count).some(value=>!value))throw Error('Capture all required points.');
 if(method==='current'){
  if(!currentTcp?.elements?.every(Number.isFinite))throw Error('Current TCP is unavailable.');
  return rigidOrientation(currentTcp).setPosition(new Vector3().setFromMatrixPosition(currentTcp));
 }
 const [first,second,third]=picks;
 if(method==='three')return threePointFrame(first.point,second.point,third.point);
 const orientation=method==='parent'?parent:method==='component'?(first.matrix&&new Matrix4().fromArray(first.matrix)):new Matrix4();
 return rigidOrientation(orientation).setPosition(point(first.point));
}
export function ownedFramePose(world,parent){
 const local=parent.clone().invert().multiply(world);
 const pose=poseFromMatrix(local),values=xyzabc.map(key=>pose[key]);
 if(!values.every(value=>Number.isFinite(value)&&Math.abs(value)<=1e6))throw Error('Constructed frame is outside supported coordinate limits.');
 // Avoid saving a subtly different orientation when near an ABC singularity.
 const roundtrip=matrixFromPose(pose);
 if(!roundtrip.elements.every((value,index)=>Math.abs(value-local.elements[index])<1e-6))throw Error('Cannot represent this frame reliably as XYZ/ABC. Choose a different orientation.');
 return values;
}
