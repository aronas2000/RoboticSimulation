// Path Editor data and editing contracts, independent of DOM and Study storage.
import {batchLocations} from './path-editing.js';
import {frameOptions,locationAssignment,validateFrameAssignment,toolArgument,baseWorldMatrix,tcpInBase} from './frames.js';
import {validateTiming,timingParameters} from './timing.js';
import {validateOlpLocation} from './olp-settings.js';
import {validateJoints} from './project.js';
import {forward,inverse,matrixFromPose} from './robot.js';
import {sampleSegment} from './motion.js';

const columns=[
 ['index','#',52,false],['name','Paths & Locations',190,true],['motion','Motion',78,true],['speed','Speed',95,true],
 ['accelerationPct','Accel. %',88,true],['dwellSeconds','Dwell s',83,true],['duration','Est. s',75,false],
 ['toolId','Tool',128,true],['baseId','Base',128,true],
 ['x','X mm',88,true],['y','Y mm',88,true],['z','Z mm',88,true],['a','A deg',83,true],['b','B deg',83,true],['c','C deg',83,true],
 ['verification','Verification',112,false],['collision','Collision',115,false],['jump','Go',64,false]
];
export const PATH_COLUMNS=Object.freeze(columns.map(([id,label,width,editable])=>Object.freeze({id,label,width,editable,locked:id==='index'||id==='name'})));
export const COLUMN_BY_ID=new Map(PATH_COLUMNS.map(c=>[c.id,c]));
export const COLUMN_PRESETS=Object.freeze({
 Programming:['index','name','motion','speed','accelerationPct','dwellSeconds','duration','toolId','baseId','verification','collision','jump'],
 Position:['index','name','motion','toolId','baseId','x','y','z','a','b','c','jump'],
 Verification:['index','name','motion','speed','duration','verification','collision','jump'],
 All:PATH_COLUMNS.map(c=>c.id)
});
export const MAX_LOADED_PATHS=24;
export const MAX_PASTE_CELLS=6000;
export function normalizePathColumns(input){
 const known=new Set(PATH_COLUMNS.map(c=>c.id)),locked=['index','name'];
 const order=[...locked,...new Set((Array.isArray(input?.order)?input.order:[]).filter(id=>known.has(id)&&!locked.includes(id)))];
 for(const c of PATH_COLUMNS)if(!order.includes(c.id))order.push(c.id);
 const visible=[...locked,...new Set((Array.isArray(input?.visible)?input.visible:COLUMN_PRESETS.Programming).filter(id=>known.has(id)&&!locked.includes(id)))];
 const widths={};
 for(const c of PATH_COLUMNS)widths[c.id]=Number.isFinite(input?.widths?.[c.id])?Math.round(Math.max(c.id==='index'?40:55,Math.min(600,input.widths[c.id]))):c.width;
 return {order,visible,widths};
}
export const visibleColumns=prefs=>prefs.order.filter(id=>prefs.visible.includes(id)).map(id=>COLUMN_BY_ID.get(id));
export const pathKey=owner=>JSON.stringify([owner?.robotId??null,owner?.pathId??null]);
export const gridRowKey=owner=>JSON.stringify([owner?.robotId??null,owner?.pathId??null,owner?.locationId??null]);
export function pathOwners(robots,robotId){
 return robots.flatMap(robot=>robot.paths.map(path=>({robotId:robotId(robot),pathId:path.id})));
}
// Active path is always available; stale IDs and duplicates never survive.
export function resolveLoadedPaths(loaded,available,active){
 const valid=new Map(available.map(owner=>[pathKey(owner),owner])),current=valid.get(pathKey(active)),out=new Map();
 for(const owner of loaded??[]){
  const ref=valid.get(pathKey(owner));
  if(ref&&out.size<MAX_LOADED_PATHS)out.set(pathKey(ref),ref);
 }
 if(current&&!out.has(pathKey(current))){
  if(out.size>=MAX_LOADED_PATHS)out.delete(out.keys().next().value);
  out.set(pathKey(current),current);
 }
 return [...out.values()];
}
const coordinates=new Set(['x','y','z','a','b','c']);
const textNumber=(value,label)=>{
 if(typeof value!=='number'&&(typeof value!=='string'||!value.trim()))throw Error('Enter a number for '+label+'.');
 const n=Number(value);
 if(!Number.isFinite(n))throw Error('Enter a finite number for '+label+'.');
 return n;
};
function frameId(robot,kind,value){
 const key=String(value).trim(),frames=frameOptions(robot,kind),match=frames.find(f=>f.id===key)||frames.find(f=>f.name.toLowerCase()===key.toLowerCase());
 if(!match)throw Error('Unknown '+kind+' frame: '+key);
 return match.id;
}
export function targetCellValues(robot,model,target){
 const assignment=locationAssignment(target),pose=tcpInBase(robot,model,assignment.baseId,forward(target.joints,toolArgument(robot,assignment.toolId),model).tcp);
 const timing=timingParameters(target);
 return {name:target.name,motion:target.motion,speed:target.speed,accelerationPct:timing.accelerationPct,dwellSeconds:timing.dwellSeconds,toolId:frameOptions(robot,'tool').find(f=>f.id===assignment.toolId)?.name??assignment.toolId,baseId:frameOptions(robot,'base').find(f=>f.id===assignment.baseId)?.name??assignment.baseId,...pose};
}
// Prepare the entire edit without mutating original locations. Frame-only edits
// preserve joints; Cartesian edits solve all six pose values in the assigned base.
export function editPathCells(robot,model,targets,patches,{solve=inverse}={}){
 const byId=new Map(targets.map(t=>[t.id,t])),changes=new Map();
 for(const patch of patches){
  if(!byId.has(patch.id)||changes.has(patch.id))throw Error('Invalid or duplicate location edit.');
  const values=patch.values;
  if(!values||typeof values!=='object'||Array.isArray(values)||Object.keys(values).some(id=>!COLUMN_BY_ID.get(id)?.editable))throw Error('A read-only column cannot be edited.');
  changes.set(patch.id,values);
 }
 return targets.map(original=>{
  const values=changes.get(original.id);if(!values)return original;
  try{
   let next=structuredClone(original);
   if(Object.hasOwn(values,'name')){
    const name=typeof values.name==='string'?values.name.trim():'';
    if(!name||name.length>64)throw Error('Location names must contain 1–64 characters.');
    next.name=name;
   }
   if(Object.hasOwn(values,'motion')||Object.hasOwn(values,'speed')){
    const motion=Object.hasOwn(values,'motion')?String(values.motion).trim().toUpperCase():'';
    if(Object.hasOwn(values,'motion')&&!['PTP','LIN'].includes(motion))throw Error('Choose PTP or LIN.');
    const speed=Object.hasOwn(values,'speed')?textNumber(values.speed,'speed'):null;
    next=batchLocations([next],[next.id],{motion,speed})[0];
   }
   for(const field of ['accelerationPct','dwellSeconds'])if(Object.hasOwn(values,field))next[field]=textNumber(values[field],COLUMN_BY_ID.get(field).label);
   validateTiming(next);
   for(const [field,kind] of [['toolId','tool'],['baseId','base']])if(Object.hasOwn(values,field))next[field]=frameId(robot,kind,values[field]);
   validateFrameAssignment(next,robot.frames);
   if(Object.keys(values).some(id=>coordinates.has(id))){
    const {toolId,baseId}=locationAssignment(next),tool=toolArgument(robot,toolId);
    const pose=tcpInBase(robot,model,baseId,forward(next.joints,tool,model).tcp);
    for(const field of coordinates)if(Object.hasOwn(values,field)){
     const n=textNumber(values[field],field.toUpperCase());
     if(Math.abs(n)>1e8)throw Error('Coordinate is outside the supported numeric range.');
     pose[field]=n;
    }
    const result=solve(baseWorldMatrix(robot,model,baseId).multiply(matrixFromPose(pose)),next.joints,tool,model);
    if(!result?.ok)throw Error('No valid inverse kinematic solution.');
    next.joints=validateJoints(result.joints,model);
    // Manual configuration bits refer to the previous taught joint pose.
    if(next.olp&&(next.olp.status!==undefined||next.olp.turn!==undefined)){
     const {status,turn,...rest}=next.olp;
     if(Object.keys(rest).length)next.olp=rest;else delete next.olp;
    }
   }
   validateOlpLocation(next);
   return next;
  }catch(error){throw Error(original.name+': '+error.message);}
 });
}
export const BULK_FIELDS=new Set(['motion','speed','accelerationPct','dwellSeconds','toolId','baseId']);
export function singleCellPatches(targets,selected,id,field,value){
 const ids=new Set(selected),chosen=targets.filter(t=>ids.has(t.id));
 if(!targets.some(t=>t.id===id)||!COLUMN_BY_ID.get(field)?.editable)throw Error('Choose an editable cell in the current operation.');
 const bulk=ids.has(id)&&chosen.length>1&&BULK_FIELDS.has(field);
 if(bulk&&field==='speed'&&new Set(chosen.map(t=>t.motion)).size>1)throw Error('Select a common motion type before editing speed for multiple locations.');
 return (bulk?chosen:[{id}]).map(t=>({id:t.id,values:{[field]:value}}));
}
// Quoted TSV supports tabs, line breaks and quotes in copied text. Bound work
// before parsing; do not interpret formulas or execute clipboard contents.
export function parseCellTSV(text){
 const value=String(text??'');
 if(!value.length)throw Error('Clipboard is empty.');
 if(value.length>1024*1024)throw Error('Clipboard is too large.');
 const rows=[];let row=[],cell='',quoted=false,closed=false;
 const push=()=>{row.push(cell);cell='';closed=false;};
 const line=()=>{push();rows.push(row);row=[];if(rows.length>MAX_PASTE_CELLS)throw Error('Too many pasted rows.');};
 for(let i=0;i<value.length;i++){
  const ch=value[i];
  if(quoted){if(ch==='"'){if(value[i+1]==='"'){cell+='"';i++;}else{quoted=false;closed=true;}}else cell+=ch;continue;}
  if(ch==='"'&&!cell&&!closed){quoted=true;continue;}
  if(ch==='\t'){push();continue;}
  if(ch==='\r'||ch==='\n'){if(ch==='\r'&&value[i+1]==='\n')i++;line();continue;}
  if(closed)throw Error('Invalid quoted clipboard cell.');
  cell+=ch;
 }
 if(quoted)throw Error('Unclosed quoted clipboard cell.');
 if(cell||row.length||closed||!rows.length)line();
 if(!rows.length||!rows[0].length||rows.some(r=>r.length!==rows[0].length))throw Error('Paste a rectangular range of cells.');
 if(rows.length*rows[0].length>MAX_PASTE_CELLS)throw Error('Too many pasted cells.');
 return rows;
}
export function formatCellTSV(rows){
 return rows.map(row=>row.map(value=>{const text=String(value??'');return /[\t\r\n"]/.test(text)?'"'+text.replaceAll('"','""')+'"':text;}).join('\t')).join('\n');
}
export function cellPastePatches(targets,columns,startId,startColumn,text){
 const rows=parseCellTSV(text),r=targets.findIndex(t=>t.id===startId),c=columns.indexOf(startColumn);
 if(r<0||c<0||r+rows.length>targets.length||c+rows[0].length>columns.length)throw Error('Pasted range does not fit the active operation and visible columns.');
 const fields=columns.slice(c,c+rows[0].length);
 if(fields.some(id=>!COLUMN_BY_ID.get(id)?.editable))throw Error('Pasted range includes a read-only column.');
 return rows.map((values,i)=>({id:targets[r+i].id,values:Object.fromEntries(fields.map((id,j)=>[id,values[j]]))}));
}
// Trace points are sampled at uniformly spaced motion times, not distances.
// Find the nearest visible projected segment and interpolate its time sample.
export function closestTracePoint(traces,project,point,tolerance=10){
 let best=null;
 for(let segmentIndex=0;segmentIndex<traces.length;segmentIndex++){
  const trace=traces[segmentIndex],points=trace.map(project);
  for(let i=0;i+1<points.length;i++){
   const a=points[i],b=points[i+1];if(!a||!b)continue;
   const dx=b.x-a.x,dy=b.y-a.y,d=dx*dx+dy*dy;
   const u=d>1e-12?Math.max(0,Math.min(1,((point.x-a.x)*dx+(point.y-a.y)*dy)/d)):0;
   const distance=Math.hypot(point.x-a.x-u*dx,point.y-a.y-u*dy);
   if(distance>tolerance||best&&distance>=best.distance)continue;
   // A perspective projected line parameter is not its WORLD line parameter.
   const wa=a.w??1,wb=b.w??1,denominator=(1-u)*wb+u*wa;
   const t=denominator>0?u*wa/denominator:u;
   best={segmentIndex,fraction:(i+t)/(trace.length-1),distance};
  }
 }
 return best;
}
export function pickedPathLocation(program,targets,hit,id=crypto.randomUUID()){
 const segment=program?.segments[hit?.segmentIndex],target=targets[hit?.segmentIndex];
 if(!segment||!target||segment.targetId!==target.id||!Number.isFinite(hit.fraction)||hit.fraction<0||hit.fraction>1)throw Error('Pick a point on the current compiled path.');
 const state=sampleSegment(segment,segment.start+segment.motionDuration*hit.fraction);
 // New intermediate via location, no duplicated dwell, I/O, approximation
 // or manual S/T. The original destination and its instructions are retained.
 const location={id,name:'Via '+String(targets.length+1).padStart(2,'0'),motion:target.motion,speed:target.speed,joints:validateJoints(state.joints,program.model),...locationAssignment(target)};
 if(target.accelerationPct!==undefined)location.accelerationPct=target.accelerationPct;
 return {index:hit.segmentIndex,location};
}
