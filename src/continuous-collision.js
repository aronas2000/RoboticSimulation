import {CONTACT_METRES} from './mesh-bvh.js';
import {affineMatrix,bodyMotionBound,expandedWorldBox,interpolateJoints,segmentIntervals,unionWorldBoxes} from './swept-volume.js';

const CONTACT_MM=CONTACT_METRES*1000;
// A numerical margin makes "clear" a strict separation claim, not equality
// at the floating-point contact/clearance tolerance.
const PAD_MM=4*CONTACT_MM;
const rank={clear:0,unchecked:1,incomplete:2,clearance:3,overlap:4};
const midpoint=(a,b)=>interpolateJoints(a,b,.5);
const fractionText=f=>String(Math.round(f*100000)/1000)+'%';
function boxGapMm(a,b){
 return Math.hypot(...a.min.map((v,k)=>Math.max(0,v-b.max[k],b.min[k]-a.max[k])))*1000;
}
function findingAt(pair,probe,fraction,joints,interval=null){
 const distance=probe.overlap?0:probe.distanceMm??probe.lowerBoundMm??null;
 return {fraction,joints,status:probe.overlap?'overlap':probe.distanceMm!==null&&probe.distanceMm!==undefined&&probe.distanceMm<pair.set.clearanceMm?'clearance':'clear',
  ...(interval?{interval:[interval.lo,interval.hi]}:{}),
  closest:{a:pair.a,b:pair.b,lowerBoundMm:distance,overlap:!!probe.overlap,exact:probe.distanceMm!==null&&probe.distanceMm!==undefined,triangles:probe.triangles??null}};
}
function chooseWitness(old,next){
 if(!old)return next;
 if(rank[next.status]>rank[old.status])return next;
 if(rank[next.status]===rank[old.status]&&(next.closest?.lowerBoundMm??Infinity)<(old.closest?.lowerBoundMm??Infinity))return next;
 return old;
}
function note(pair,probe,fraction,joints,interval){
 const w=findingAt(pair,probe,fraction,joints,interval);
 if(rank[w.status]>rank[pair.status])pair.status=w.status;
 pair.witness=chooseWitness(pair.witness,w);
 return w;
}
function unresolved(pair,message,fraction,joints,interval){
 if(pair.status==='overlap')return;
 if(pair.issues.size<8)pair.issues.add(message);
 pair.unresolved++;
 const w={fraction,joints,status:'incomplete',...(interval?{interval:[interval.lo,interval.hi]}:{}),closest:{a:pair.a,b:pair.b,lowerBoundMm:null,overlap:false,exact:false,triangles:null}};
 pair.witness=chooseWitness(pair.witness,w);
}
function recordBound(pair,mm){
 pair.lower=Math.min(pair.lower,Math.max(0,mm));
}
function buildRows(prepared,pairs,empty=false){
 const result=prepared.sets.map(({set,pairs:eligible,issues})=>{
  const states=pairs.filter(p=>p.set.id===set.id);
  const warnings=new Set(issues);
  let status='clear',complete=eligible.length>0&&!issues.length,witness=null,minimum=Infinity,unresolvedIntervals=0,contactPairs=0,clearancePairs=0;
  for(const p of states){
   // Contact proves the worst classification for this pair; other intervals
   // need not be resolved to establish that fact.
   const hit=p.status==='overlap';
   const partial=!hit&&p.unresolved>0;
   if(partial){complete=false;unresolvedIntervals+=p.unresolved;for(const i of p.issues)warnings.add(i);}
   const classification=hit?'overlap':p.status==='clearance'?'clearance':partial?'incomplete':'clear';
   if(rank[classification]>rank[status])status=classification;
   if(hit)contactPairs++;else if(p.status==='clearance')clearancePairs++;
   minimum=Math.min(minimum,hit||partial?0:p.lower);
   witness=p.witness?chooseWitness(witness,p.witness):witness;
  }
  if(empty||states.length!==eligible.length){complete=false;warnings.add('Continuous analysis did not cover all eligible pairs.');}
  if(!complete&&rank[status]<rank.incomplete)status='incomplete';
  return {id:set.id,name:set.name,status,complete,minClearanceMm:minimum===Infinity?null:minimum,
   minClearanceExact:false,overlapSamples:contactPairs,clearanceSamples:clearancePairs,contactPairs,clearancePairs,unresolvedIntervals,issues:[...warnings],witness};
 });
 return result;
}
function makePairs(prepared){
 return prepared.sets.flatMap(({set,pairs})=>pairs.map(([a,b])=>({set,a,b,status:'clear',lower:Infinity,witness:null,unresolved:0,issues:new Set()})));
}
export function scanContinuousPath(prepared,program,{poseContext,evaluatePose,worseCollision,limits},{
 maxSamples=limits.maxSamples,maxPairChecks=limits.maxPairChecks,maxNarrowChecks=limits.maxNarrowChecks,
 maxDepth=limits.maxSweepDepth,minMotionMm=limits.minSweepMotionMm,
 maxPreviewBodies=limits.maxSweepPreviewBodies,maxPreviewBoxes=limits.maxSweepPreviewBoxes,maxPreviewIntervals=limits.maxSweepPreviewIntervals
}={}){
 const {scene}=prepared,budget={remaining:maxNarrowChecks};
 let samples=0,pairChecks=0,intervals=0,certifiedIntervals=0,previewBoxes=0,totalPreviewIntervals=0;
 const rows=[];
 const aggregate=sets=>sets.length?sets.reduce((status,set)=>worseCollision(status,set.status),'clear'):'unchecked';
 const canPose=()=>samples<maxSamples;
 const canPair=()=>pairChecks<maxPairChecks;
 function scanStart(){
  const label='Program start',id=null;
  if(!prepared.sets.length)return {id,label,status:'unchecked',complete:false,samples:0,intervals:0,sets:[]};
  if(!canPose()||pairChecks+prepared.pairCount>maxPairChecks){
   const states=makePairs(prepared);for(const p of states)unresolved(p,'Continuous work budget exceeded.',0,program.startJoints,null);
   return {id,label,status:'incomplete',complete:false,samples:0,intervals:0,sets:buildRows(prepared,states,true)};
  }
  samples++;pairChecks+=prepared.pairCount;
  const result=evaluatePose(prepared,program.startJoints,{budget});
  const sets=result.sets.map(s=>({id:s.id,name:s.name,status:s.status,complete:s.complete,minClearanceMm:s.minClearanceMm,minClearanceExact:s.minClearanceExact,
   overlapSamples:s.overlaps,clearanceSamples:s.near,contactPairs:s.overlaps,clearancePairs:s.near,unresolvedIntervals:0,issues:s.issues,
   witness:s.closest?{fraction:0,joints:program.startJoints,closest:s.closest,status:s.status}:null}));
  return {id,label,status:result.status,complete:result.complete,samples:1,intervals:0,sets};
 }
 function scanSegment(segment){
  const id=segment.targetId,label=id,before=samples,beforeIntervals=intervals;
  if(!prepared.sets.length)return {id,label,status:'unchecked',complete:false,samples:0,intervals:0,sets:[]};
  const pairs=makePairs(prepared),model=scene.model;
  const bodyIds=[...new Set(pairs.flatMap(p=>[p.a,p.b]))].filter(i=>scene.bodies[i].dynamic&&scene.bodies[i].link!==0);
  const previewIds=bodyIds.slice(0,Math.max(0,Math.min(maxPreviewBodies,maxPreviewBoxes-previewBoxes)));
  const envelopes=new Map();
  let previewComplete=previewIds.length===bodyIds.length&&prepared.sets.every(s=>!s.issues.length),previewIntervals=0,roots;
  const q0=segment.samples?.[0]??program.startJoints;
  try{roots=segmentIntervals(segment);}catch(error){
   for(const p of pairs)unresolved(p,error.message,0,q0,null);
   const sets=buildRows(prepared,pairs,true);
   return {id,label,status:aggregate(sets),complete:false,samples:0,intervals:0,sets,sweep:{complete:false,boxes:[]}};
  }
  const markRemaining=(ps,message,interval)=>{const joints=midpoint(interval.q0,interval.q1),f=(interval.lo+interval.hi)/2;for(const p of ps)unresolved(p,message,f,joints,interval);};
  const workMessage='Continuous analysis work budget exceeded; remaining motion is unresolved.';
  // Check actual compiled knots, including the endpoint, before subdividing.
  // These probes report contact/warnings, not coverage of the intervals.
  const knotCount=segment.samples.length;
  for(let k=0;k<knotCount;k++){
   const pending=pairs.filter(p=>p.status!=='overlap');
   if(!pending.length||!canPose()||!canPair())break;
   const joints=segment.samples[k],fraction=k/(knotCount-1),pose=poseContext(prepared,joints);samples++;
   for(const p of pending){
    if(!canPair())break;
    pairChecks++;
    try{
     affineMatrix(pose.transform(p.a).toArray());affineMatrix(pose.transform(p.b).toArray());
     const probe=pose.probe(p.a,p.b,p.set.clearanceMm+PAD_MM,budget);
     if(probe.complete)note(p,probe,fraction,joints,null);
    }catch(error){/* Interval analysis will explicitly report unsupported geometry. */}
   }
  }
  for(const root of roots){
   // Generate a conservative, per-body envelope over every root interval,
   // independently of early pair-contact exits. Preview caps are not analysis caps.
   if(previewIds.length&&totalPreviewIntervals<maxPreviewIntervals){
    try{
     const q=midpoint(root.q0,root.q1),pose=poseContext(prepared,q);
     for(const i of previewIds){
      const body=scene.bodies[i],r=bodyMotionBound(body,model,root.q0,root.q1);
      const b=expandedWorldBox(body,pose.transform(i).toArray(),r);
      envelopes.set(i,unionWorldBoxes(envelopes.get(i),b));
     }
    }catch(error){previewComplete=false;}
    previewIntervals++;totalPreviewIntervals++;
   }else if(previewIds.length)previewComplete=false;
   const pending=pairs.filter(p=>p.status!=='overlap'&&!p.budgetStopped);
   if(!pending.length)continue;
   if(!canPose()||!canPair()){
    markRemaining(pending,workMessage,root);
    // No need to visit every unprocessed pair in every subsequent root.
    // The remaining roots still contribute to the independent preview.
    for(const p of pending)p.budgetStopped=true;
    continue;
   }
   const stack=[{...root,depth:0,pairs:pending}];
   while(stack.length){
    const interval=stack.pop(),active=interval.pairs.filter(p=>p.status!=='overlap'&&!p.budgetStopped);
    if(!active.length)continue;
    if(!canPose()||!canPair()){
     markRemaining(active,workMessage,interval);for(const p of active)p.budgetStopped=true;
     continue;
    }
    const joints=midpoint(interval.q0,interval.q1),fraction=(interval.lo+interval.hi)/2,pose=poseContext(prepared,joints);
    samples++;intervals++;
    const motion=new Map(),sweep=new Map(),refine=[];
    function travel(i){
     if(!motion.has(i))motion.set(i,bodyMotionBound(scene.bodies[i],model,interval.q0,interval.q1)*1000);
     return motion.get(i);
    }
    function envelope(i){
     if(!sweep.has(i))sweep.set(i,expandedWorldBox(scene.bodies[i],pose.transform(i).toArray(),travel(i)/1000));
     return sweep.get(i);
    }
    for(const p of active){
     if(!canPair()){
      unresolved(p,workMessage,fraction,joints,interval);p.budgetStopped=true;continue;
     }
     pairChecks++;
     try{
      const movement=travel(p.a)+travel(p.b);
      if(!scene.meshes?.[scene.bodies[p.a].meshIndex]||!scene.meshes?.[scene.bodies[p.b].meshIndex])throw Error('Missing triangle geometry; continuous coverage is incomplete.');
      // Once a clearance warning is confirmed, only contact can worsen
      // that pair's classification. Still certify absence of contact.
      const target=p.status==='clearance'?CONTACT_MM:Math.max(CONTACT_MM,p.set.clearanceMm);
      const boxLower=boxGapMm(envelope(p.a),envelope(p.b));
      if(boxLower>target+PAD_MM){
       recordBound(p,boxLower-PAD_MM);certifiedIntervals++;
       if(!p.witness)note(p,{distanceMm:null,lowerBoundMm:boxLower,overlap:false},fraction,joints,interval);
       continue;
      }
      const probe=pose.probe(p.a,p.b,target+movement+3*PAD_MM,budget);
      if(!probe.complete){
       unresolved(p,'BVH work budget exceeded; mesh interval is unresolved.',fraction,joints,interval);
       if(budget.remaining<=0)p.budgetStopped=true;
       continue;
      }
      note(p,probe,fraction,joints,interval);
      if(p.status==='overlap'){recordBound(p,0);continue;}
      const lower=Math.max(0,(probe.lowerBoundMm??0)-movement-PAD_MM,boxLower-PAD_MM);
      const required=p.status==='clearance'?CONTACT_MM:Math.max(CONTACT_MM,p.set.clearanceMm);
      if(lower>required||movement===0){
       // No displacement: the complete point query is the entire interval.
       recordBound(p,lower);certifiedIntervals++;continue;
      }
      if(interval.depth>=maxDepth||movement<=minMotionMm||fraction===interval.lo||fraction===interval.hi){
       unresolved(p,'Possible contact or clearance violation in '+fractionText(interval.lo)+'–'+fractionText(interval.hi)+' of the move; subdivision tolerance reached.',fraction,joints,interval);
       continue;
      }
      refine.push(p);
     }catch(error){unresolved(p,'Continuous mesh query unavailable: '+error.message,fraction,joints,interval);}
    }
    if(refine.length){
     const depth=interval.depth+1;
     stack.push({lo:fraction,hi:interval.hi,q0:joints,q1:interval.q1,depth,pairs:refine},{lo:interval.lo,hi:fraction,q0:interval.q0,q1:joints,depth,pairs:refine});
    }
   }
  }
  const boxes=[...envelopes].map(([body,box])=>({body,...box}));
  previewBoxes+=boxes.length;
  const sets=buildRows(prepared,pairs);
  return {id,label,status:aggregate(sets),complete:sets.length>0&&sets.every(s=>s.complete),samples:samples-before,intervals:intervals-beforeIntervals,
   sets,sweep:{complete:previewComplete,boxes,bodyCount:bodyIds.length,intervals:previewIntervals}};
 }
 rows.push(scanStart());
 for(const segment of program.segments)rows.push(scanSegment(segment));
 return {mode:'continuous',status:rows.reduce((status,row)=>worseCollision(status,row.status),'clear'),complete:rows.every(row=>row.complete),
  samples,pairChecks,narrowChecks:maxNarrowChecks-budget.remaining,intervals,certifiedIntervals,rows};
}
