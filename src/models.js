const joint = (name,axis,offset,min,max,velocity=100) => ({name,label:name,axis,offset,min,max,velocity,type:'revolute'});
export const GENERIC = {
 id:'generic-6r-v1',name:'Generic 6R',source:'Procedural model',home:[0,-70,80,0,80,0],
 joints:[joint('A1',[0,0,1],[0,0,.32],-170,170),joint('A2',[0,1,0],[.12,0,.2],-125,35),joint('A3',[0,1,0],[.62,0,0],-120,155),joint('A4',[1,0,0],[.54,0,0],-185,185),joint('A5',[0,1,0],[.1,0,0],-120,120),joint('A6',[1,0,0],[.1,0,0],-350,350)],
 flangeOffset:[.08,0,0],flangeABC:[0,90,0],
};
// Version 1 library instances resolve this definition even when later revisions exist.
export const KR60HA_V1 = {
 id:'kuka-kr60-ha',name:'KUKA KR 60 HA',source:'ROS-Industrial KR60 HA model (isys-vision, pinned a4d1b812)',home:[0,-90,90,0,0,0],
 joints:[joint('A1',[0,0,-1],[0,0,0],-185,185,128),joint('A2',[0,1,0],[.35,0,.815],-135,35,102),joint('A3',[0,1,0],[.85,0,0],-120,158,128),joint('A4',[-1,0,0],[.465,0,.145],-350,350,260),joint('A5',[0,1,0],[.355,0,0],-119,119,245),joint('A6',[-1,0,0],[.17,0,0],-350,350,322)],
 flangeOffset:[0,0,0],flangeABC:[0,90,0],visual:'kuka-kr60-ha',
};
export const KR60HA = KR60HA_V1;
export const EMPTY = {id:'empty',name:'No robot',home:[],joints:[],flangeOffset:[0,0,0],flangeABC:[0,0,0]};
export function definition(project) {
 if(project.model==='empty')return EMPTY;
 return project.robot ?? (project.model===KR60HA.id ? KR60HA : GENERIC);
}
export function validateDefinition(input) {
 if(!input || typeof input.name!=='string' || !input.name.trim() || !Array.isArray(input.joints) || !input.joints.length || input.joints.length>12) throw new Error('A mechanism needs a name and 1–12 joints.');
 const model=structuredClone(input);
 if(model.baseMatrix&&(!Array.isArray(model.baseMatrix)||model.baseMatrix.length!==16||model.baseMatrix.some(x=>!Number.isFinite(x))))throw new Error('Invalid device base transform.');
 const vector=(v,name)=>{if(!Array.isArray(v)||v.length!==3||v.some(n=>!Number.isFinite(n)))throw new Error(`Invalid ${name}.`);return v;};
 model.joints.forEach((j,i)=>{
  if(!['revolute','prismatic'].includes(j.type)||typeof j.name!=='string'||!j.name.trim())throw new Error(`Invalid joint ${i+1}.`);
  vector(j.axis,'axis');vector(j.offset,'pivot');
  const norm=Math.hypot(...j.axis);if(norm<1e-8)throw new Error(`Joint ${i+1} has a zero-length axis.`);j.axis=j.axis.map(x=>x/norm);
  if(!Number.isFinite(j.min)||!Number.isFinite(j.max)||j.min>=j.max||Math.max(Math.abs(j.min),Math.abs(j.max))>1e6)throw new Error(`Invalid limits for ${j.name}.`);
  if(!Number.isFinite(j.velocity)||j.velocity<=0)throw new Error(`Invalid speed for ${j.name}.`);
  j.parent=j.parent??i-1;if(!Number.isInteger(j.parent)||j.parent < -1||j.parent>=i)throw new Error('Parents must precede their children; loops are not supported.');
 });
 if(!Array.isArray(model.home)||model.home.length!==model.joints.length||model.home.some((q,i)=>!Number.isFinite(q)||q<model.joints[i].min||q>model.joints[i].max))throw new Error('Reference pose must be within the joint limits.');
 vector(model.flangeOffset??=[0,0,0],'flange offset');vector(model.flangeABC??=[0,90,0],'flange orientation');
 model.flangeParent=model.flangeParent??model.joints.length-1;
 if(!Number.isInteger(model.flangeParent)||model.flangeParent<0||model.flangeParent>=model.joints.length)throw new Error('Invalid tool parent.');
 return model;
}
