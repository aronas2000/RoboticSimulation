import {compileProgram,sampleProgram} from './motion.js';
import {activeAssignment,toolArgument} from './frames.js';
import {MAX_SEQUENCE_SECONDS,ownerKey,laneKey,sequenceGraph,SequenceError} from './sequence-model.js';
export const MAX_SEQUENCE_SOLVER_STEPS=30000,MAX_SEQUENCE_SEGMENTS=5000;
const EPS=1e-6;
// Match the solved LIN endpoint, allowing only small per-axis solver roundoff.
export const SEQUENCE_JOINT_TOLERANCE=.05; // degrees or mm
const sameJoints=(a,b)=>a.length===b.length&&a.every((q,i)=>Math.abs(q-b[i])<=SEQUENCE_JOINT_TOLERANCE);
const lastPose=program=>program.segments.at(-1)?.samples.at(-1)??program.startJoints;
const lastTool=program=>program.segments.at(-1)?.tool??program.initialTool;
// The inputs contain only explicitly referenced paths and robot definitions.
// Cache each unique compiled operation; repeated invocations reuse its samples.
export function compileSequence(sequence,operations,{compile=compileProgram}={}){
 const graph=sequenceGraph(sequence),byOwner=new Map(operations.map(op=>[ownerKey(op.robotId,op.pathId),op]));
 const programs=new Map();let solverSteps=0,segments=0;
 for(const step of sequence.steps){
  if(step.kind!=='operation')continue;
  const key=ownerKey(step.robotId,step.pathId);
  if(programs.has(key))continue;
  const op=byOwner.get(key);
  if(!op||!op.path?.targets?.length)throw new SequenceError('Operation “'+step.name+'” has no taught locations.','empty-operation',[step.id]);
  segments+=op.path.targets.length;
  if(segments>MAX_SEQUENCE_SEGMENTS)throw new SequenceError('Sequence exceeds the '+MAX_SEQUENCE_SEGMENTS+' unique motion segment budget.','budget',[step.id]);
  try{
   const p=compile({model:op.model.id,robot:op.model,toolLength:op.toolLength,frames:op.frames,startJoints:op.path.startJoints,targets:op.path.targets},{maxSolverSteps:MAX_SEQUENCE_SOLVER_STEPS-solverSteps});
   if(!Number.isFinite(p.duration)||p.duration<=0||!p.segments.length)throw Error('No finite motion duration.');
   solverSteps+=p.solverSteps??0;
   if(solverSteps>MAX_SEQUENCE_SOLVER_STEPS)throw Error('Sequence LIN sampling budget exceeded.');
   programs.set(key,{...p,initialTool:toolArgument(op,activeAssignment(op).toolId)});
  }catch(error){throw new SequenceError('Operation “'+step.name+'”: '+error.message,'motion',[step.id]);}
 }
 const lanes=new Map();
 for(const step of sequence.steps){
  if(step.kind!=='operation')continue;
  const key=ownerKey(step.robotId,step.pathId),p=programs.get(key);
  let lane=lanes.get(step.robotId);
  if(!lane){lane={robotId:step.robotId,startJoints:[...p.startJoints],initialTool:p.initialTool,operations:[],endJoints:null,endTool:null};lanes.set(step.robotId,lane);}
  if(lane.endJoints&&!sameJoints(lane.endJoints,p.startJoints)){
   const prev=lane.operations.at(-1);
   throw new SequenceError('Robot pose discontinuity between “'+graph.byId.get(prev.id).name+'” and “'+step.name+'”. Match the next program start to the actual previous endpoint or insert a taught transition operation.','discontinuity',[prev.id,step.id]);
  }
  lane.operations.push({id:step.id,key});lane.endJoints=[...lastPose(p)];lane.endTool=lastTool(p);
 }
 const times=new Map();
 // Lane predecessor is determined by authored list order, not topological order.
 const priorByStep=new Map(),lastByLane=new Map();
 for(const step of sequence.steps){const k=laneKey(step.robotId);priorByStep.set(step.id,lastByLane.get(k)??null);lastByLane.set(k,step.id);}
 let duration=0,terminal=null;
 for(const id of graph.order){
  const s=graph.byId.get(id),pred=graph.predecessors.get(id),lanePrev=priorByStep.get(id);
  const laneReady=lanePrev?times.get(lanePrev).end:0;
  let ready=0,driver=null;
  for(const dep of pred.keys()){const end=times.get(dep).end;if(end>ready||driver===null){ready=end;driver=dep;}}
  const key=s.kind==='operation'?ownerKey(s.robotId,s.pathId):null;
  const length=s.kind==='operation'?programs.get(key).duration:s.kind==='wait'?s.seconds:0;
  const start=ready+s.delay,end=start+length;
  if(!Number.isFinite(end)||end>MAX_SEQUENCE_SECONDS)throw new SequenceError('Sequence exceeds the 24-hour modeled duration limit.','duration',[id]);
  times.set(id,{...s,key,laneReady,ready,start,end,duration:length,blocked:Math.max(0,ready-laneReady),driver});
  if(end>duration||terminal===null){duration=end;terminal=id;}
 }
 const critical=new Set();while(terminal!==null){critical.add(terminal);terminal=times.get(terminal).driver;}
 const entries=sequence.steps.map(s=>({...times.get(s.id),critical:critical.has(s.id)}));
 const rowsById=new Map(entries.map(e=>[e.id,e]));
 for(const lane of lanes.values())lane.operations=lane.operations.map(e=>({...e,start:rowsById.get(e.id).start,end:rowsById.get(e.id).end}));
 const boundaries=[...new Set([0,duration,...entries.flatMap(e=>[e.start,e.end])])].sort((a,b)=>a-b);
 return {entries,edges:graph.edges,duration,programs,lanes,boundaries,solverSteps,segments,critical:[...critical]};
}
export function sampleSequence(plan,time){
 const t=Math.max(0,Math.min(plan.duration,time)),robots=new Map();
 for(const [robotId,lane] of plan.lanes){
  let joints=lane.startJoints,tool=lane.initialTool,operationId=null,phase='waiting';
  for(const operation of lane.operations){
   if(t<operation.start)break;
   const p=plan.programs.get(operation.key);
   if(t<operation.end){
    const local=t-operation.start,sample=sampleProgram(p,local);
    const segment=p.segments.find(s=>s.targetId===sample.targetId);
    joints=sample.joints;tool=segment?.tool??p.initialTool;operationId=operation.id;phase=sample.phase;break;
   }
   joints=lastPose(p);tool=lastTool(p);operationId=operation.id;phase='idle';
  }
  robots.set(robotId,{joints:[...joints],tool,operationId,phase});
 }
 const active=plan.entries.filter(e=>e.duration>0&&e.start<=t&&t<e.end).map(e=>e.id);
 const completed=plan.entries.filter(e=>e.end<=t).map(e=>e.id);
 const signals=plan.entries.filter(e=>e.kind==='signal'&&e.end<=t).map(e=>e.signal);
 return {time:t,robots,active,completed,signals};
}
export function sequenceStepTime(plan,time,direction){
 return direction>0?plan.boundaries.find(t=>t>time+EPS)??plan.duration:plan.boundaries.findLast(t=>t<time-EPS)??0;
}
