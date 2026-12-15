import {Matrix4,Vector3,MathUtils} from 'three';
import {matrixFromPose,poseFromMatrix} from './robot.js';

export const EQUIPMENT_CATEGORIES=Object.freeze({tool:'Robot tool',fixture:'Fixture',workpiece:'Workpiece',equipment:'Equipment'});
export const MAX_EQUIPMENT_JOINTS=8;
const finite=(value,max=1e8)=>typeof value==='number'&&Number.isFinite(value)&&Math.abs(value)<=max;
const vector=(value,label)=>{
 if(!Array.isArray(value)||value.length!==3||!value.every(n=>finite(n)))throw Error('Invalid equipment '+label+'.');
 return [...value];
};
export function validateEquipment(input){
 if(input===undefined)return undefined;
 if(!input||typeof input!=='object'||!Object.hasOwn(EQUIPMENT_CATEGORIES,input.category)||!Array.isArray(input.joints)||input.joints.length>MAX_EQUIPMENT_JOINTS)throw Error('Invalid equipment definition; up to eight component joints are supported.');
 const ids=new Set(),names=new Set(),paths=[];
 const joints=input.joints.map(joint=>{
  if(!joint||typeof joint.id!=='string'||!joint.id||joint.id.length>80||ids.has(joint.id))throw Error('Equipment joint IDs must be unique.');
  if(typeof joint.name!=='string'||!joint.name.trim()||joint.name.length>64||names.has(joint.name.trim().toLowerCase()))throw Error('Equipment joint names must be unique and contain 1–64 characters.');
  if(typeof joint.path!=='string'||joint.path.length>256||!/^0(?:\/\d+)+$/.test(joint.path)||paths.some(path=>path===joint.path||path.startsWith(joint.path+'/')||joint.path.startsWith(path+'/')))throw Error('Choose distinct, non-nested moving components below the geometry root.');
  if(!['revolute','prismatic'].includes(joint.type))throw Error('Choose revolute or prismatic equipment motion.');
  const axis=vector(joint.axis,'axis'),norm=Math.hypot(...axis);
  if(norm<1e-8)throw Error('Equipment joint axis must be nonzero.');
  const pivot=vector(joint.pivot,'pivot');
  if(![joint.min,joint.max,joint.value].every(n=>finite(n,1e6))||joint.min>=joint.max||joint.min>0||joint.max<0||joint.value<joint.min||joint.value>joint.max)throw Error('Equipment limits must contain zero (imported reference pose), and the current value must be within limits.');
  ids.add(joint.id);names.add(joint.name.trim().toLowerCase());paths.push(joint.path);
  return {id:joint.id,name:joint.name.trim(),path:joint.path,type:joint.type,axis:axis.map(n=>n/norm),pivot,min:joint.min,max:joint.max,value:joint.value};
 });
 return {category:input.category,joints};
}
export function validateEquipmentAssets(assets,study){
 const owners=new Set([study.mechanismId,...(study.libraryRobots??[]).map(robot=>robot.id)].filter(Boolean));
 return assets.map(asset=>{
  const equipment=validateEquipment(asset.equipment);
  let attachment;
  if(asset.attachment!==undefined){
   if(!asset.attachment||typeof asset.attachment.robotId!=='string'||!owners.has(asset.attachment.robotId))throw Error('Equipment attachment references a missing robot.');
   attachment={robotId:asset.attachment.robotId};
  }
  if((equipment||attachment)&&study.robot?.assetId===asset.id)throw Error('Robot-bound geometry cannot also be modeled or attached as equipment.');
  const result={...asset};
  if(equipment)result.equipment=equipment;
  if(attachment)result.attachment=attachment;
  return result;
 });
}
export function equipmentFrame(asset,flange){
 const [x,y,z]=asset.position,[a,b,c]=asset.rotation;
 const local=matrixFromPose({x,y,z,a,b,c});
 if(!asset.attachment)return local;
 if(!flange)throw Error('Attached robot flange is unavailable.');
 return flange.clone().multiply(local);
}
export function reparentEquipment(asset,robotId,getFlange,{snap=false}={}){
 const old=asset.attachment?getFlange(asset.attachment.robotId):null;
 const world=equipmentFrame(asset,old);
 const parent=robotId?getFlange(robotId):null;
 if(robotId&&!parent)throw Error('Selected robot flange is unavailable.');
 const next=robotId?(snap?new Matrix4():parent.clone().invert().multiply(world)):world;
 const {x,y,z,a,b,c}=poseFromMatrix(next);
 const result={...asset,position:[x,y,z],rotation:[a,b,c]};
 if(robotId)result.attachment={robotId};else delete result.attachment;
 return result;
}
// Equipment reference coordinates are normalized Z-up, metres internally,
// independent of the mesh's native units/up axis.
export function equipmentJointDelta(joint){
 const axis=new Vector3(...joint.axis).normalize(),pivot=new Vector3(...joint.pivot).multiplyScalar(.001);
 if(joint.type==='prismatic')return new Matrix4().makeTranslation(...axis.multiplyScalar(joint.value/1000).toArray());
 return new Matrix4().makeTranslation(...pivot.toArray())
  .multiply(new Matrix4().makeRotationAxis(axis,MathUtils.degToRad(joint.value)))
  .multiply(new Matrix4().makeTranslation(...pivot.negate().toArray()));
}
export function applyEquipmentJoints(entry,frame){
 const nodes=new Map(entry.nodes.map(node=>[node.path,node]));
 const joints=entry.asset.equipment?.joints??[];
 // Restore original local transforms before applying absolute joint values.
 // Non-nested bindings make the order independent.
 for(const path of new Set([...(entry.articulatedPaths??[]),...joints.map(joint=>joint.path)])){
  const node=nodes.get(path);
  if(!node)continue;
  node.object.matrixAutoUpdate=false;node.object.matrix.copy(node.original);node.object.matrixWorldNeedsUpdate=true;
 }
 entry.articulatedPaths=new Set(joints.map(joint=>joint.path));
 entry.wrapper.updateMatrixWorld(true);
 const inverse=frame.clone().invert();
 const missing=[];
 for(const joint of joints){
  const node=nodes.get(joint.path)?.object;
  if(!node||!node.parent||!entry.nodes.some(candidate=>candidate.object.isMesh&&(candidate.path===joint.path||candidate.path.startsWith(joint.path+'/')))){missing.push(joint.path);continue;}
  const worldDelta=frame.clone().multiply(equipmentJointDelta(joint)).multiply(inverse);
  const wanted=worldDelta.multiply(node.matrixWorld);
  node.matrix.copy(node.parent.matrixWorld.clone().invert().multiply(wanted));
  node.matrixWorldNeedsUpdate=true;node.updateMatrixWorld(true);
 }
 return missing;
}
export function attachedEquipment(study,robotId){
 return robotId?(study.geometry??[]).filter(asset=>asset.attachment?.robotId===robotId):[];
}
