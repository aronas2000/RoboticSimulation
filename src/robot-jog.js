// Simulation-only jogging math. Never sends commands to physical equipment.
import {Matrix4,Vector3,MathUtils} from 'three';
import {forward,inverse,poseDistance,matrixFromPose} from './robot.js';
import {activeAssignment,toolArgument,baseWorldMatrix,rootMatrix,locationAssignment} from './frames.js';
import {validateJoints} from './project.js';
import {singularityMetric,VERIFICATION_LIMITS} from './path-verification.js';

export const JOG_REFERENCES=Object.freeze(['world','robot','base','tool']);
export const JOG_DEFAULTS=Object.freeze({mode:'incremental',reference:'base',linearStep:10,angularStep:1,override:20,limitJumps:true,view:'center'});
export const JOG_LIMITS=Object.freeze({tickSeconds:.05,maxGapSeconds:.25,cartesianMmPerSecond:100,cartesianDegPerSecond:30,branchDegrees:20,branchMm:25});
export function normalizeJogPreferences(input){
 const number=(key,min,max)=>Number.isFinite(input?.[key])?Math.min(max,Math.max(min,input[key])):JOG_DEFAULTS[key];
 return {mode:input?.mode==='continuous'?'continuous':'incremental',reference:JOG_REFERENCES.includes(input?.reference)?input.reference:'base',
  linearStep:number('linearStep',.1,100),angularStep:number('angularStep',.1,30),override:number('override',5,100),
  limitJumps:input?.limitJumps!==false,view:input?.view==='pendant'?'pendant':'center'};
}
export function jointLimitState(model,joints){
 return model.joints.map((joint,i)=>{
  const value=joints[i],span=joint.max-joint.min,margin=Math.min(value-joint.min,joint.max-value);
  const threshold=Math.min(VERIFICATION_LIMITS.nearJointLimit,span*VERIFICATION_LIMITS.nearJointFraction);
  return {name:joint.name,value,min:joint.min,max:joint.max,unit:joint.type==='prismatic'?'mm':'°',margin,fraction:Number.isFinite(value)?Math.max(0,Math.min(1,(value-joint.min)/span)):0,
   state:!Number.isFinite(value)||margin<0?'invalid':margin<=1e-8?'limit':margin<=threshold?'near':'ok',ikLocked:!!joint.locked,
   turn:joint.type==='prismatic'?null:Math.floor((value+180)/360),sign:value<0?'−':value>0?'+':'0'};
 });
}
export function jogConfiguration(robot,model,joints=robot.currentJoints){
 const {toolId}=activeAssignment(robot),tool=toolArgument(robot,toolId),metric=singularityMetric(model,joints,tool);
 const axes=jointLimitState(model,joints),ratio=metric.ratio;
 const state=ratio===null?'unavailable':ratio<VERIFICATION_LIMITS.singularRatio?'singular':ratio<VERIFICATION_LIMITS.nearSingularRatio?'near':'regular';
 return {axes,metric,state,fullPose:metric.activeDof>=6&&metric.rank===6};
}
export function jointJog(model,joints,index,delta){
 const joint=model.joints[index];validateJoints(joints,model);
 if(!joint||!Number.isFinite(delta))throw Error('Invalid joint jog command.');
 const value=Math.max(joint.min,Math.min(joint.max,joints[index]+delta)),next=[...joints];
 next[index]=value;
 return {joints:next,limited:value===joint.min||value===joint.max,changed:value!==joints[index]};
}
function jogBasis(robot,model,tcp,reference){
 if(reference==='world')return new Matrix4();
 if(reference==='robot')return rootMatrix(model);
 if(reference==='base')return baseWorldMatrix(robot,model,activeAssignment(robot).baseId);
 if(reference==='tool')return tcp;
 throw Error('Invalid jog coordinate system.');
}
// Translations use the selected frame's axes. Rotations are about the current
// TCP, not about the frame origin. Tool rotation is local-axis rotation.
export function cartesianJogTarget(robot,model,joints,reference,axis,amount){
 if(!['x','y','z','rx','ry','rz'].includes(axis)||!Number.isFinite(amount))throw Error('Invalid Cartesian jog command.');
 const tool=toolArgument(robot,activeAssignment(robot).toolId),tcp=forward(joints,tool,model).tcp;
 const vector=new Vector3(axis.endsWith('x')?1:0,axis.endsWith('y')?1:0,axis.endsWith('z')?1:0).transformDirection(jogBasis(robot,model,tcp,reference));
 const position=new Vector3().setFromMatrixPosition(tcp);
 if(axis.length===1)return tcp.clone().setPosition(position.addScaledVector(vector,amount/1000));
 const rotation=new Matrix4().makeRotationAxis(vector,MathUtils.degToRad(amount));
 return rotation.multiply(tcp).setPosition(position);
}
export function solveJogTarget(robot,model,joints,target,{limitJumps=true,solve=inverse}={}){
 validateJoints(joints,model);
 const tool=toolArgument(robot,activeAssignment(robot).toolId),result=solve(target,joints,tool,model);
 if(!result?.ok)throw Error('TCP unreachable from this configuration. Pose kept.');
 const next=validateJoints(result.joints,model);
 for(let i=0;i<next.length;i++){
  const joint=model.joints[i],delta=Math.abs(next[i]-joints[i]);
  if(joint.locked&&delta>1e-7)throw Error(joint.name+' is locked for inverse kinematics.');
  if(limitJumps&&delta>(joint.type==='prismatic'?JOG_LIMITS.branchMm:JOG_LIMITS.branchDegrees))throw Error('IK continuity limit at '+joint.name+'. Use smaller steps or review the configuration.');
 }
 const residual=poseDistance(target,forward(next,tool,model).tcp);
 if(!Number.isFinite(residual.distance)||!Number.isFinite(residual.angle)||residual.distance>.00008||residual.angle>.0008)throw Error('IK solution did not reproduce the requested TCP. Pose kept.');
 return {joints:next,positionError:residual.distance,angleError:residual.angle,changed:next.some((q,i)=>Math.abs(q-joints[i])>1e-9)};
}
export function absoluteJogTarget(robot,model,pose){
 if(!['x','y','z','a','b','c'].every(key=>Number.isFinite(pose[key])&&Math.abs(pose[key])<=1e8))throw Error('Enter six finite TCP coordinates.');
 return baseWorldMatrix(robot,model,activeAssignment(robot).baseId).multiply(matrixFromPose(pose));
}
export function jogAmount(request,model,prefs,dt=null){
 const direction=request.sign;
 if(direction!==1&&direction!==-1)throw Error('Invalid jog direction.');
 const joint=request.kind==='joint'?model.joints[request.index]:null;
 if(request.kind==='joint'&&!joint)throw Error('Invalid joint index.');
 const linear=joint?joint.type==='prismatic':request.axis?.length===1;
 if(dt===null)return direction*(linear?prefs.linearStep:prefs.angularStep);
 const seconds=Math.max(0,Math.min(JOG_LIMITS.tickSeconds,dt));
 const rate=joint?joint.velocity:linear?JOG_LIMITS.cartesianMmPerSecond:JOG_LIMITS.cartesianDegPerSecond;
 if(!Number.isFinite(rate)||rate<=0)throw Error('Invalid modeled jog velocity.');
 return direction*rate*prefs.override/100*seconds;
}
// Taught location replacement keeps its own frame assignments and all other
// parameters, but manual KRL configuration bits no longer describe the pose.
export function retaughtLocation(target,joints,model){
 const next={...structuredClone(target),joints:validateJoints(joints,model)};
 if(next.olp&&(next.olp.status!==undefined||next.olp.turn!==undefined)){
  const {status,turn,...rest}=next.olp;
  if(Object.keys(rest).length)next.olp=rest;else delete next.olp;
 }
 return next;
}
export function locationJogError(robot,model,target){
 const {toolId}=locationAssignment(target),tool=toolArgument(robot,toolId);
 const delta=poseDistance(forward(robot.currentJoints,tool,model).tcp,forward(target.joints,tool,model).tcp);
 return {mm:delta.distance*1000,degrees:MathUtils.radToDeg(delta.angle),maxJointDelta:Math.max(0,...target.joints.map((q,i)=>Math.abs(q-robot.currentJoints[i])))};
}
// Hold state is advanced only by the existing animation clock. A stale
// clock or changed ownership never catches up or replays missed increments.
export class JogHold{
 constructor(){this.session=null;}
 begin(request,token,now){if(this.session||token===null||token===undefined||!Number.isFinite(now))return false;this.session={request,token,last:now,moved:false};return true;}
 tick(now,token,step){
  const session=this.session;if(!session)return null;
  if(token===null||token!==session.token||!Number.isFinite(now)||now<session.last||now-session.last>JOG_LIMITS.maxGapSeconds*1000)return this.end('Jog interrupted');
  const elapsed=(now-session.last)/1000;
  if(elapsed<JOG_LIMITS.tickSeconds-.002)return null;
  session.last=now;
  try{
   const result=step(session.request,Math.min(elapsed,JOG_LIMITS.tickSeconds));
   session.moved=session.moved||!!result.changed;
   if(result.limited)return this.end('Joint limit reached');
   return null;
  }catch(error){return this.end(error.message);}
 }
 end(reason='Jog stopped'){
  const session=this.session;this.session=null;
  return session?{reason,moved:session.moved}:null;
 }
}
