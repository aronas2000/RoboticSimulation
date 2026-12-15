import { Matrix4 } from 'three';
import { matrixFromPose, poseFromMatrix } from './robot.js';

export const DEFAULT_TOOL='default-tool', ROBOT_BASE='robot-base', WORLD_BASE='world';
export const MAX_NAMED_FRAMES=64;
const zero=()=>[0,0,0,0,0,0];
const keys=['x','y','z','a','b','c'];
export const poseObject=values=>Object.fromEntries(keys.map((key,i)=>[key,values[i]]));
export const frameMatrix=pose=>matrixFromPose(poseObject(pose));
export const rootMatrix=model=>model.baseMatrix?new Matrix4().fromArray(model.baseMatrix):new Matrix4();

export function frameSettings(robot){
 return robot.frames??{tools:[],bases:[],activeToolId:DEFAULT_TOOL,activeBaseId:ROBOT_BASE};
}
export function frameOptions(robot,kind){
 const frames=frameSettings(robot);
 return kind==='tool'?[{id:DEFAULT_TOOL,name:'Default TCP',pose:[0,0,robot.toolLength,0,0,0]},...frames.tools]
 :[{id:ROBOT_BASE,name:'Robot base',pose:zero()},{id:WORLD_BASE,name:'WORLD',pose:zero()},...frames.bases];
}
export function frameDefinition(robot,kind,id){
 const frame=frameOptions(robot,kind).find(value=>value.id===id);
 if(!frame)throw Error('Unknown '+kind+' frame: '+id);
 return frame;
}
export function activeAssignment(robot){
 const frames=frameSettings(robot);
 return {toolId:frames.activeToolId,baseId:frames.activeBaseId};
}
// Legacy locations retain the default TCP and robot base, regardless of active jogging choices.
export function locationAssignment(target){
 return {toolId:target?.toolId??DEFAULT_TOOL,baseId:target?.baseId??ROBOT_BASE};
}
export function toolArgument(robot,id=DEFAULT_TOOL){
 return id===DEFAULT_TOOL?robot.toolLength:frameDefinition(robot,'tool',id).pose;
}
export function baseWorldMatrix(robot,model,id=ROBOT_BASE){
 return id===WORLD_BASE?new Matrix4():rootMatrix(model).multiply(frameMatrix(frameDefinition(robot,'base',id).pose));
}
export function baseInRobot(robot,model,id=ROBOT_BASE){
 return rootMatrix(model).invert().multiply(baseWorldMatrix(robot,model,id));
}
export function tcpInBase(robot,model,id,worldTcp){
 return poseFromMatrix(baseWorldMatrix(robot,model,id).invert().multiply(worldTcp));
}
export function validateFrameConfig(input,hasMechanism=true){
 if(input===undefined)return undefined;
 if(!hasMechanism||!input||typeof input!=='object')throw Error('Coordinate frames require a robot mechanism.');
 const ids=new Set([DEFAULT_TOOL,ROBOT_BASE,WORLD_BASE]);
 const list=(values,builtins)=>{
  if(!Array.isArray(values)||values.length>MAX_NAMED_FRAMES)throw Error('A robot supports up to 64 named frames of each kind.');
  const names=new Set(builtins.map(name=>name.toLowerCase()));
  return values.map(frame=>{
   if(!frame||typeof frame.id!=='string'||!frame.id||frame.id.length>80||ids.has(frame.id))throw Error('Frame IDs must be unique and nonempty.');
   if(typeof frame.name!=='string'||!frame.name.trim()||frame.name.length>64||names.has(frame.name.trim().toLowerCase()))throw Error('Frame names must be unique and contain 1–64 characters.');
   if(!Array.isArray(frame.pose)||frame.pose.length!==6||frame.pose.some(value=>typeof value!=='number'||!Number.isFinite(value)||Math.abs(value)>1e6))throw Error('Enter six finite XYZ/ABC frame coordinates.');
   ids.add(frame.id);names.add(frame.name.trim().toLowerCase());
   return {id:frame.id,name:frame.name.trim(),pose:[...frame.pose]};
  });
 };
 const tools=list(input.tools,['Default TCP']),bases=list(input.bases,['Robot base','WORLD']);
 const activeToolId=input.activeToolId??DEFAULT_TOOL,activeBaseId=input.activeBaseId??ROBOT_BASE;
 if(![DEFAULT_TOOL,...tools.map(f=>f.id)].includes(activeToolId))throw Error('Unknown active tool frame.');
 if(![ROBOT_BASE,WORLD_BASE,...bases.map(f=>f.id)].includes(activeBaseId))throw Error('Unknown active base frame.');
 return {tools,bases,activeToolId,activeBaseId};
}
export function validateFrameAssignment(target,frames){
 const {toolId,baseId}=locationAssignment(target);
 if(![DEFAULT_TOOL,...(frames?.tools??[]).map(f=>f.id)].includes(toolId))throw Error('Unknown location tool frame.');
 if(![ROBOT_BASE,WORLD_BASE,...(frames?.bases??[]).map(f=>f.id)].includes(baseId))throw Error('Unknown location base frame.');
 if(target.toolId===null||target.baseId===null)throw Error('Location frame IDs cannot be null.');
 return {...(target.toolId!==undefined?{toolId}:{}),...(target.baseId!==undefined?{baseId}:{})};
}
export function upsertFrame(robot,kind,frame){
 if(!['tool','base'].includes(kind))throw Error('Invalid frame kind.');
 const next=structuredClone(frameSettings(robot)),field=kind==='tool'?'tools':'bases';
 const index=next[field].findIndex(entry=>entry.id===frame.id);
 if(index<0)next[field].push(frame);else next[field][index]=frame;
 return validateFrameConfig(next);
}
export function deleteFrame(robot,kind,id){
 if(!['tool','base'].includes(kind))throw Error('Invalid frame kind.');
 const next=structuredClone(frameSettings(robot)),field=kind==='tool'?'tools':'bases';
 if(robot.olp?.[field]?.some(mapping=>mapping.frameId===id))throw Error('Remove the controller frame mapping before deleting this frame.');
 if(!next[field].some(frame=>frame.id===id))throw Error('Built-in frames cannot be removed.');
 if(id===(kind==='tool'?next.activeToolId:next.activeBaseId))throw Error('Select another active frame before deleting this one.');
 const path=(robot.paths??[{name:'Program',targets:robot.targets??[]}]).find(p=>p.targets.some(t=>locationAssignment(t)[kind==='tool'?'toolId':'baseId']===id));
 if(path)throw Error('Frame is referenced by path “'+path.name+'”. Reassign those locations first.');
 next[field]=next[field].filter(frame=>frame.id!==id);
 return validateFrameConfig(next);
}
