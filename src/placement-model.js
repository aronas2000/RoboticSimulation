// Rigid placement math; metres internally, persisted XYZ in mm and ABC in degrees.
import {Matrix4,Vector3,MathUtils} from 'three';
import {matrixFromPose,poseFromMatrix,forward,inverse,poseDistance} from './robot.js';
import {locationAssignment,toolArgument} from './frames.js';
import {validateJoints} from './project.js';
import {retaughtLocation} from './robot-jog.js';
export const PLACEMENT_FIELDS=['x','y','z','a','b','c'];
export const MAX_PLACEMENT_TARGETS=24;
export const poseMatrix=values=>matrixFromPose(Object.fromEntries(PLACEMENT_FIELDS.map((key,i)=>[key,values[i]])));
export const poseValues=matrix=>{const p=poseFromMatrix(matrix);return PLACEMENT_FIELDS.map(key=>p[key]);};
export const translationOf=matrix=>new Vector3().setFromMatrixPosition(matrix);
export function rigidMatrix(matrix){
 if(!matrix?.elements||!matrix.elements.every(Number.isFinite))throw Error('Invalid placement transform.');
 const e=matrix.elements,x=new Vector3(e[0],e[1],e[2]),y=new Vector3(e[4],e[5],e[6]),z=new Vector3(e[8],e[9],e[10]);
 if(Math.max(Math.abs(x.lengthSq()-1),Math.abs(y.lengthSq()-1),Math.abs(z.lengthSq()-1),Math.abs(x.dot(y)),Math.abs(y.dot(z)),Math.abs(z.dot(x)),Math.abs(matrix.determinant()-1),Math.abs(e[3]),Math.abs(e[7]),Math.abs(e[11]),Math.abs(e[15]-1))>1e-6)throw Error('Placement requires a rigid, right-handed reference frame.');
 return matrix;
}
export function finitePose(values){
 if(!Array.isArray(values)||values.length!==6||values.some(n=>!Number.isFinite(n)||Math.abs(n)>1e8))throw Error('Enter six finite placement coordinates (mm / degrees).');
 return values.map(value=>Object.is(value,-0)?0:value);
}
export function pivotFrame(origin,basis){
 rigidMatrix(basis);if(!origin?.isVector3||!origin.toArray().every(Number.isFinite))throw Error('Invalid pivot point.');
 return basis.clone().setPosition(origin);
}
export function deltaForPivot(before,after){return rigidMatrix(after).clone().multiply(rigidMatrix(before).clone().invert());}
export function transformWorld(delta,world){return rigidMatrix(delta).clone().multiply(rigidMatrix(world));}
export function localPlacement(world,parent){
 return finitePose(poseValues(rigidMatrix(parent).clone().invert().multiply(rigidMatrix(world))));
}
export function worldPlacement(values,parent){return rigidMatrix(parent).clone().multiply(poseMatrix(finitePose(values)));}
export function relativePose(world,reference){return localPlacement(world,reference);}
export function absolutePivot(values,reference){return worldPlacement(values,reference);}
export function translatePivot(pivot,axis,mm){
 if(!Number.isFinite(mm))throw Error('Invalid translation.');
 if(!axis?.isVector3||!axis.toArray().every(Number.isFinite)||axis.lengthSq()<1e-12)throw Error('Invalid translation axis.');
 const v=axis.clone().normalize().multiplyScalar(mm/1000);
 return pivot.clone().setPosition(translationOf(pivot).add(v));
}
export function rotatePivot(pivot,axis,degrees){
 if(!Number.isFinite(degrees))throw Error('Invalid rotation.');
 if(!axis?.isVector3||!axis.toArray().every(Number.isFinite)||axis.lengthSq()<1e-12)throw Error('Invalid rotation axis.');
 return new Matrix4().makeRotationAxis(axis.clone().normalize(),MathUtils.degToRad(degrees)).multiply(pivot).setPosition(translationOf(pivot));
}
export function snapAmount(amount,step,enabled){
 if(!Number.isFinite(amount)||!Number.isFinite(step)||step<=0)throw Error('Invalid snap step.');
 return enabled?Math.round(amount/step)*step:amount;
}
export function snapPivot(pivot,point){if(!point?.isVector3||!point.toArray().every(Number.isFinite))throw Error('Invalid snap point.');return pivot.clone().setPosition(point);}
export function relativeIncrement(pivot,axes,values){
 const [x,y,z,a,b,c]=finitePose(values);
 const orientation=rigidMatrix(axes).clone().setPosition(0,0,0);
 const delta=orientation.clone().multiply(poseMatrix([0,0,0,a,b,c])).multiply(orientation.clone().invert());
 const position=translationOf(pivot).add(new Vector3(x,y,z).multiplyScalar(.001).applyMatrix4(orientation));
 return delta.multiply(pivot).setPosition(position);
}
export function placementChanged(a,b,tolerance=1e-8){return a.elements.some((v,i)=>Math.abs(v-b.elements[i])>tolerance);}
export function placementKey(ref){return JSON.stringify([ref.kind,ref.id,ref.robotId??null,ref.pathId??null]);}
// One group delta, one atomic result; never move a dependent attachment twice.
export function planObjectPlacement(entries,delta){
 if(!entries.length||entries.length>MAX_PLACEMENT_TARGETS)throw Error('Choose 1–24 movable objects.');
 const keys=new Set(),robots=new Set(entries.filter(e=>e.ref.kind==='robot'||e.mechanismId).map(e=>e.mechanismId??e.ref.id));
 return entries.map(entry=>{
  const key=placementKey(entry.ref);
  if(keys.has(key))throw Error('Duplicate placement target.');
  keys.add(key);
  if(entry.parentRobotId&&robots.has(entry.parentRobotId))throw Error('An attached item follows its selected robot. Deselect the attached item.');
  return {ref:structuredClone(entry.ref),signature:entry.signature,pose:localPlacement(transformWorld(delta,entry.world),entry.parent)};
 });
}
export function planLocationPlacement(robot,model,targets,ids,delta,{solve=inverse}={}){
 const chosen=new Set(ids);
 if(!chosen.size||chosen.size>MAX_PLACEMENT_TARGETS||targets.filter(t=>chosen.has(t.id)).length!==chosen.size)throw Error('Choose existing locations in one operation.');
 return targets.map(target=>{
  if(!chosen.has(target.id))return target;
  const tool=toolArgument(robot,locationAssignment(target).toolId);
  const wanted=transformWorld(delta,forward(target.joints,tool,model).tcp);
  try{
   const result=solve(wanted,target.joints,tool,model);
   if(!result?.ok)throw Error('No inverse kinematic solution.');
   const q=validateJoints(result.joints,model);
   if(q.some((v,i)=>model.joints[i].locked&&Math.abs(v-target.joints[i])>1e-7))throw Error('An IK-locked axis moved.');
   const residual=poseDistance(wanted,forward(q,tool,model).tcp);
   if(!Number.isFinite(residual.distance)||!Number.isFinite(residual.angle)||residual.distance>.00008||residual.angle>.0008)throw Error('IK residual exceeds the placement tolerance.');
   return retaughtLocation(target,q,model);
  }catch(error){throw Error(target.name+': '+error.message+' No locations were changed.');}
 });
}
export function samePlacementState(a,b){
 return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((entry,i)=>placementKey(entry.ref)===placementKey(b[i].ref)&&entry.signature===b[i].signature&&entry.pose.length===6&&entry.pose.every((v,j)=>Math.abs(v-b[i].pose[j])<1e-7));
}
// History owns only the placement fields; unrelated Study edits remain intact.
// Restore must validate the current expected state before changing anything.
export class PlacementHistory{
 constructor(limit=60){this.limit=limit;this.clear();}
 clear(){this.past=[];this.future=[];}
 get undoLabel(){return this.past.at(-1)?.label;}
 get redoLabel(){return this.future.at(-1)?.label;}
 record(label,before,after){
  if(samePlacementState(before,after))return false;
  this.past.push({label,before:structuredClone(before),after:structuredClone(after)});
  if(this.past.length>this.limit)this.past.shift();this.future=[];return true;
 }
 undo(restore){const c=this.past.at(-1);if(!c)return false;restore(structuredClone(c.before),structuredClone(c.after));this.past.pop();this.future.push(c);return true;}
 redo(restore){const c=this.future.at(-1);if(!c)return false;restore(structuredClone(c.after),structuredClone(c.before));this.future.pop();this.past.push(c);return true;}
}
