// Sequence definitions are Study-owned references, not copies of robot paths.
// Structural validation permits incomplete schedules so they can be repaired.
export const MAX_SEQUENCE_STEPS=160,MAX_SEQUENCE_DEPS=24,MAX_SEQUENCE_SECONDS=86400;
export const STEP_KINDS=Object.freeze(['operation','wait','signal','await']);
export const CELL_LANE='cell';
const idOk=v=>typeof v==='string'&&v.length>0&&v.length<=80;
const labelOk=v=>typeof v==='string'&&v.trim().length>0&&v.trim().length<=64;
const secondsOk=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=MAX_SEQUENCE_SECONDS;
export const ownerKey=(robotId,pathId)=>JSON.stringify([robotId,pathId]);
export const laneKey=robotId=>robotId===null?CELL_LANE:JSON.stringify(['robot',robotId]);
export const emptySequence=()=>({version:1,steps:[]});
export function sequenceOwners(study){
 const robots=[...(study.mechanismId?[{id:study.mechanismId,paths:study.paths??[]}]:[]),...(study.libraryRobots??[])];
 return new Map(robots.map(r=>[r.id,new Set((r.paths??[]).map(p=>p.id))]));
}
export function validateSequence(input,study){
 if(!input||input.version!==1||!Array.isArray(input.steps)||input.steps.length>MAX_SEQUENCE_STEPS)throw Error('Invalid sequence or more than '+MAX_SEQUENCE_STEPS+' steps.');
 const owners=sequenceOwners(study),ids=new Set();
 const steps=input.steps.map(raw=>{
  if(!raw||!idOk(raw.id)||ids.has(raw.id)||!STEP_KINDS.includes(raw.kind)||!labelOk(raw.name))throw Error('Invalid sequence step identity, type or name.');
  ids.add(raw.id);
  if(raw.robotId!==null&&!owners.has(raw.robotId))throw Error('Sequence step “'+raw.name+'” references a missing robot.');
  if(!secondsOk(raw.delay??0))throw Error('Invalid sequence start delay.');
  if(!Array.isArray(raw.after)||raw.after.length>MAX_SEQUENCE_DEPS||raw.after.some(id=>!idOk(id))||new Set(raw.after).size!==raw.after.length||raw.after.includes(raw.id))throw Error('Invalid sequence dependencies for “'+raw.name+'”.');
  const step={id:raw.id,kind:raw.kind,name:raw.name.trim(),robotId:raw.robotId,after:[...raw.after],delay:raw.delay??0};
  if(raw.kind==='operation'){
   if(raw.robotId===null||!owners.get(raw.robotId)?.has(raw.pathId))throw Error('Sequence step “'+step.name+'” references a missing operation.');
   step.pathId=raw.pathId;
  }else if(raw.kind==='wait'){
   if(!secondsOk(raw.seconds)||raw.seconds<=0)throw Error('Timed waits must be greater than zero and at most 24 hours.');
   step.seconds=raw.seconds;
  }else{
   if(typeof raw.signal!=='string'||!/^[A-Za-z_][A-Za-z0-9_]{0,39}$/.test(raw.signal))throw Error('Signal names must be 1–40 letters, digits or underscores, beginning with a letter or underscore.');
   step.signal=raw.signal.toUpperCase();
  }
  return step;
 });
 for(const step of steps)if(step.after.some(id=>!ids.has(id)))throw Error('Sequence step “'+step.name+'” has a missing dependency.');
 return {version:1,steps};
}
export function sequenceReference(study,robotId,pathId){
 return study.sequence?.steps.find(s=>s.robotId===robotId&&(pathId===undefined||s.kind==='operation'&&s.pathId===pathId))??null;
}
export function remapSequence(sequence,robotIds,pathIds){
 const ids=new Map(sequence.steps.map(s=>[s.id,crypto.randomUUID()]));
 return {version:1,steps:sequence.steps.map(s=>({...s,id:ids.get(s.id),robotId:s.robotId===null?null:robotIds.get(s.robotId),after:s.after.map(id=>ids.get(id)),...(s.kind==='operation'?{pathId:pathIds.get(ownerKey(s.robotId,s.pathId))}:{})}))};
}
export function removeStep(sequence,id){
 return {version:1,steps:sequence.steps.filter(s=>s.id!==id).map(s=>({...s,after:s.after.filter(dep=>dep!==id)}))};
}
export function moveStep(sequence,id,direction){
 const steps=[...sequence.steps],i=steps.findIndex(s=>s.id===id),j=i+direction;
 if(i<0||j<0||j>=steps.length)return sequence;
 [steps[i],steps[j]]=[steps[j],steps[i]];return {version:1,steps};
}
// Lane order, user dependencies and one-shot event synchronization are
// separate edges; deduplicate edges without discarding their provenance.
export class SequenceError extends Error{
 constructor(message,code,stepIds=[]){super(message);this.name='SequenceError';this.code=code;this.stepIds=stepIds;}
}
export function sequenceGraph(sequence){
 const steps=sequence.steps,byId=new Map(steps.map(s=>[s.id,s])),predecessors=new Map(steps.map(s=>[s.id,new Map()])),successors=new Map(steps.map(s=>[s.id,[]])),last=new Map(),signals=new Map();
 const edge=(from,to,type)=>{
  if(!byId.has(from)||!byId.has(to))throw new SequenceError('Missing sequence dependency.','missing',[to]);
  const pred=predecessors.get(to),existing=pred.get(from);
  if(existing){if(!existing.includes(type))existing.push(type);return;}
  pred.set(from,[type]);successors.get(from).push(to);
 };
 for(const s of steps){
  const lane=laneKey(s.robotId);if(last.has(lane))edge(last.get(lane),s.id,'lane');last.set(lane,s.id);
  for(const id of s.after)edge(id,s.id,'explicit');
  if(s.kind==='signal'){
   if(signals.has(s.signal))throw new SequenceError('Signal '+s.signal+' has multiple producers. Use a unique one-shot event.','duplicate-signal',[signals.get(s.signal),s.id]);
   signals.set(s.signal,s.id);
  }
 }
 for(const s of steps)if(s.kind==='await'){
  if(!signals.has(s.signal))throw new SequenceError('Wait “'+s.name+'” has no producer for '+s.signal+'.','missing-signal',[s.id]);
  edge(signals.get(s.signal),s.id,'signal');
 }
 const counts=new Map(steps.map(s=>[s.id,predecessors.get(s.id).size])),ready=steps.filter(s=>counts.get(s.id)===0).map(s=>s.id),order=[];
 while(ready.length){
  const id=ready.shift();order.push(id);
  for(const next of successors.get(id)){counts.set(next,counts.get(next)-1);if(counts.get(next)===0)ready.push(next);}
 }
 if(order.length!==steps.length){
  // Find a concrete cycle instead of marking every downstream dependent.
  const visiting=new Set(),visited=new Set(),stack=[];
  let cycle=[];
  const visit=id=>{
   if(visiting.has(id)){cycle=stack.slice(stack.indexOf(id));return true;}
   if(visited.has(id))return false;
   visiting.add(id);stack.push(id);
   for(const next of successors.get(id))if(visit(next))return true;
   stack.pop();visiting.delete(id);visited.add(id);return false;
  };
  for(const s of steps)if(visit(s.id))break;
  throw new SequenceError('Dependency deadlock: '+[...cycle,cycle[0]].map(id=>byId.get(id)?.name??id).join(' → ')+'.','cycle',cycle);
 }
 const edges=steps.flatMap(s=>[...predecessors.get(s.id)].map(([from,types])=>({from,to:s.id,types})));
 return {byId,predecessors,successors,order,edges,signals};
}
