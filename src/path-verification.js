import { definition } from './models.js';
import { forward, interpolatePose, poseDistance } from './robot.js';
import { validateFrameAssignment, locationAssignment, toolArgument } from './frames.js';
import { compileProgram, MAX_LIN_PROGRAM_STEPS } from './motion.js';

// Research thresholds, not OEM/controller safety limits. All lengths in mm in reports.
export const VERIFICATION_LIMITS=Object.freeze({
  nearJointLimit:5, nearJointFraction:.05, singularRatio:.0001, nearSingularRatio:.02,
  ptpStep:2, endpointJointError:1, linPositionWarning:.5, linPositionError:2,
  linAngleWarning:.1, linAngleError:.5, maxAnalysisSamples:30000, maxSegmentSamples:6001,
});
const degrees=180/Math.PI;
const issue=(code,severity,message,fraction)=>({code,severity,message,...(fraction!==undefined?{fraction}:{})});
const finiteJoints=(q,model)=>Array.isArray(q)&&q.length===model.joints.length&&q.every(Number.isFinite);
const statusOf=issues=>issues.some(i=>i.severity==='error')?'error':issues.some(i=>i.severity==='incomplete')?'incomplete':issues.some(i=>i.severity==='warning')?'warning':'pass';
const display=(n,digits=2)=>Number.isFinite(n)?n.toFixed(digits):'unavailable';
const unit=joint=>joint.type==='prismatic'?'mm':'°';
const maxDelta=(a,b)=>Math.max(0,...a.map((v,i)=>Math.abs(v-b[i])));

// Inputs affecting path verification only. Current jog pose, visibility and active frame
// selectors are deliberately excluded; assigned definitions and robot placement are included.
export function verificationFingerprint(input){
  return JSON.stringify([definition(input),input.toolLength,input.frames?.tools??[],input.frames?.bases??[],input.startJoints,input.targets]);
}

// Eigenvalues of a symmetric 6x6 matrix using orthogonal Jacobi rotations.
function eigenvalues(matrix){
  const a=matrix.map(row=>[...row]),n=a.length;
  for(let iteration=0;iteration<100;iteration++){
    let p=0,q=1,largest=0;
    for(let i=0;i<n;i++)for(let j=i+1;j<n;j++)if(Math.abs(a[i][j])>largest){p=i;q=j;largest=Math.abs(a[i][j]);}
    if(largest<1e-12)break;
    const app=a[p][p],aqq=a[q][q],apq=a[p][q];
    const angle=.5*Math.atan2(2*apq,aqq-app),c=Math.cos(angle),s=Math.sin(angle);
    for(let k=0;k<n;k++)if(k!==p&&k!==q){
      const kp=a[k][p],kq=a[k][q];
      a[k][p]=a[p][k]=c*kp-s*kq;
      a[k][q]=a[q][k]=s*kp+c*kq;
    }
    a[p][p]=c*c*app-2*s*c*apq+s*s*aqq;
    a[q][q]=s*s*app+2*s*c*apq+c*c*aqq;
    a[p][q]=a[q][p]=0;
  }
  return a.map((row,i)=>Math.max(0,row[i])).sort((a,b)=>b-a);
}

// Geometric Jacobian of the assigned TCP; only movable flange ancestors contribute.
// Scale orientation rows by 0.35 m/rad (the same weight used by the current IK).
// Prismatic columns use metres; revolute columns use radians. The ratio is a heuristic.
export function singularityMetric(model,joints,tool,fk=forward(joints,tool,model)){
  const ancestors=new Set();
  let index=model.flangeParent??model.joints.length-1;
  while(index>=0){ancestors.add(index);index=model.joints[index].parent??index-1;}
  const columns=fk.frames.flatMap((frame,i)=>{
    const joint=model.joints[i];
    if(!ancestors.has(i)||joint.locked)return [];
    if(joint.type==='prismatic')return [[...frame.axis.toArray(),0,0,0]];
    return [[...frame.axis.clone().cross(fk.position.clone().sub(frame.origin)).toArray(),...frame.axis.clone().multiplyScalar(.35).toArray()]];
  });
  const expected=Math.min(6,columns.length);
  if(!expected)return {ratio:null,activeDof:0,rank:0};
  const gram=Array.from({length:6},(_,i)=>Array.from({length:6},(_,j)=>columns.reduce((sum,c)=>sum+c[i]*c[j],0)));
  const values=eigenvalues(gram),largest=values[0];
  const ratio=largest>1e-16?Math.sqrt(values[expected-1]/largest):0;
  const rank=largest>1e-16?values.filter(value=>value/largest>1e-8).length:0;
  return {ratio,activeDof:columns.length,rank};
}

function inspectJoints(q,model){
  if(!finiteJoints(q,model))return {valid:false,issues:[issue('invalid-joints','error','Joint data are missing, non-finite or do not match the mechanism.')],near:[]};
  const issues=[],near=[];
  model.joints.forEach((joint,i)=>{
    const margin=Math.min(q[i]-joint.min,joint.max-q[i]),threshold=Math.min(VERIFICATION_LIMITS.nearJointLimit,(joint.max-joint.min)*VERIFICATION_LIMITS.nearJointFraction);
    if(margin< -1e-8)issues.push(issue('joint-limit','error',joint.name+' = '+display(q[i])+' '+unit(joint)+' is outside '+joint.min+' to '+joint.max+' '+unit(joint)+'.'));
    else if(margin<=threshold)near.push({joint,index:i,margin:Math.max(0,margin)});
  });
  return {valid:!issues.length,issues,near};
}
const limitWarning=(entry,fraction)=>issue('near-joint-limit','warning',entry.joint.name+' is '+display(entry.margin)+' '+unit(entry.joint)+' from a joint limit.',fraction);
function singularWarning(metric,fraction){
  if(metric?.ratio===null||metric?.ratio===undefined||metric.ratio>=VERIFICATION_LIMITS.nearSingularRatio)return null;
  return issue('singularity','warning',(metric.ratio<VERIFICATION_LIMITS.singularRatio?'Singular':'Near-singular')+
    ' TCP Jacobian (scaled smallest/largest singular value '+metric.ratio.toExponential(2)+', rank '+metric.rank+'/'+Math.min(6,metric.activeDof)+').',fraction);
}
function inspectPose(q,model,tool){
  const checked=inspectJoints(q,model),issues=[...checked.issues,...checked.near.map(entry=>limitWarning(entry))];
  if(!checked.valid)return {valid:false,issues,metric:null};
  const fk=forward(q,tool,model);
  if(!fk.tcp.elements.every(Number.isFinite))return {valid:false,issues:[...issues,issue('invalid-fk','error','Forward kinematics did not produce a finite TCP pose.')],metric:null};
  const metric=singularityMetric(model,q,tool,fk),warning=singularWarning(metric);
  if(warning)issues.push(warning);
  return {valid:true,issues,metric};
}

function inspectSegment(segment,model,available){
  const first=segment.samples[0],last=segment.samples.at(-1),linear=segment.motion==='LIN';
  // Joint interpolation is linear between knots (the playback clock smooths time).
  // LIN: check all knots and their midpoints. PTP: sample at <=2 deg/mm per joint.
  const count=linear?2*(segment.samples.length-1):Math.max(2,Math.ceil(maxDelta(first,last)/VERIFICATION_LIMITS.ptpStep));
  if(count+1>available||count+1>VERIFICATION_LIMITS.maxSegmentSamples){
    return {issues:[issue('sampling-limit','incomplete','Segment sampling budget exceeded; shorten the path or split the move.')],sampleCount:0,complete:false};
  }
  const start=linear?forward(first,segment.tool,model).tcp:null;
  // Expected destination TCP is explicitly based on the taught endpoint, passed below.
  const end=linear?segment.expectedTcp:null;
  const near=new Map(),violations=new Map();
  let worstSingular=null,maxPosition={value:0,fraction:0},maxAngle={value:0,fraction:0};
  for(let i=0;i<=count;i++){
    const fraction=i/count,scaled=fraction*(segment.samples.length-1),index=Math.min(Math.floor(scaled),segment.samples.length-2),t=scaled-index;
    const q=segment.samples[index].map((v,j)=>v+(segment.samples[index+1][j]-v)*t);
    const checked=inspectJoints(q,model);
    for(const violation of checked.issues)if(!violations.has(violation.message))violations.set(violation.message,{...violation,fraction});
    for(const entry of checked.near){
      const prior=near.get(entry.index);
      if(!prior||entry.margin<prior.margin)near.set(entry.index,{...entry,fraction});
    }
    if(!checked.valid)continue;
    const fk=forward(q,segment.tool,model);
    if(!fk.tcp.elements.every(Number.isFinite)){
      violations.set('invalid-fk',issue('invalid-fk','error','Sampled TCP pose is non-finite.',fraction));continue;
    }
    const metric=singularityMetric(model,q,segment.tool,fk);
    if(metric.ratio!==null&&(!worstSingular||metric.ratio<worstSingular.ratio))worstSingular={...metric,fraction};
    if(linear){
      const desired=interpolatePose(start,end,fraction),delta=poseDistance(desired,fk.tcp);
      if(delta.distance*1000>maxPosition.value)maxPosition={value:delta.distance*1000,fraction};
      if(delta.angle*degrees>maxAngle.value)maxAngle={value:delta.angle*degrees,fraction};
    }
  }
  const issues=[...violations.values(),...[...near.values()].map(entry=>limitWarning(entry,entry.fraction))];
  const singular=singularWarning(worstSingular,worstSingular?.fraction);
  if(singular)issues.push(singular);
  if(linear){
    if(maxPosition.value>VERIFICATION_LIMITS.linPositionWarning)issues.push(issue('lin-position-deviation',maxPosition.value>VERIFICATION_LIMITS.linPositionError?'error':'warning','Maximum sampled LIN position deviation: '+display(maxPosition.value,3)+' mm.',maxPosition.fraction));
    if(maxAngle.value>VERIFICATION_LIMITS.linAngleWarning)issues.push(issue('lin-angle-deviation',maxAngle.value>VERIFICATION_LIMITS.linAngleError?'error':'warning','Maximum sampled LIN orientation deviation: '+display(maxAngle.value,3)+'°.',maxAngle.fraction));
  }
  return {issues,sampleCount:count+1,complete:true};
}

// Read-only active-path verification. Continue checking downstream locations after a
// failure; later segments use preceding taught joints and are marked independent,
// never reported as a verified end-to-end program.
export function verifyPath(input,{maxAnalysisSamples=VERIFICATION_LIMITS.maxAnalysisSamples,maxSolverSteps=MAX_LIN_PROGRAM_STEPS}={}){
  const model=definition(input),targets=input.targets??[];
  const startTool=(()=>{try{return toolArgument(input,locationAssignment(targets[0]).toolId);}catch{return input.toolLength;}})();
  const startCheck=inspectPose(input.startJoints,model,startTool);
  const start={status:statusOf(startCheck.issues),issues:startCheck.issues};
  const locations=[];
  let previous=startCheck.valid?[...input.startJoints]:null,connected=startCheck.valid;
  let analysisSamples=0,solverSteps=0,verifiedSegments=0,independentSegments=0;
  for(const target of targets){
    const issues=[];
    let poseCheck={valid:false,issues:[],metric:null},tool;
    try{
      validateFrameAssignment(target,input.frames);
      tool=toolArgument(input,locationAssignment(target).toolId);
      poseCheck=inspectPose(target.joints,model,tool);
      issues.push(...poseCheck.issues);
    }catch(error){issues.push(issue('frame-or-pose','error',error.message));}
    if(!['PTP','LIN'].includes(target.motion))issues.push(issue('unsupported-motion','error','Only PTP and LIN are supported.'));
    else if(!Number.isFinite(target.speed)||target.speed<1||target.speed>(target.motion==='PTP'?100:2000))issues.push(issue('invalid-speed','error','Invalid speed for '+target.motion+'.'));
    if(target.motion==='LIN'&&poseCheck.metric?.activeDof<6)issues.push(issue('limited-cartesian-dof','warning','Fewer than six unlocked TCP ancestor axes; arbitrary Cartesian motion is not supported.'));
    let segmentChecked=false,segment=null;
    if(poseCheck.valid&&previous&&!issues.some(i=>i.severity==='error')){
      if(!connected)issues.push(issue('independent-segment','incomplete','Earlier motion failed or was incomplete. This segment is checked independently from the preceding taught pose.'));
      try{
        const program=compileProgram({...input,startJoints:previous,targets:[target]},{maxSolverSteps:Math.max(0,maxSolverSteps-solverSteps)});
        solverSteps+=program.solverSteps;
        segment=program.segments[0];
        segment.expectedTcp=forward(target.joints,tool,model).tcp;
        const sampled=inspectSegment(segment,model,Math.max(0,maxAnalysisSamples-analysisSamples));
        analysisSamples+=sampled.sampleCount;
        issues.push(...sampled.issues);
        segmentChecked=sampled.complete;
        if(target.motion==='LIN'){
          const end=segment.samples.at(-1);
          const differences=end.map((q,i)=>({joint:model.joints[i],delta:Math.abs(q-target.joints[i])})).filter(item=>item.delta>VERIFICATION_LIMITS.endpointJointError);
          if(differences.length)issues.push(issue('endpoint-configuration','error','LIN ends in a different joint configuration: '+differences.map(item=>item.joint.name+' Δ'+display(item.delta)+' '+unit(item.joint)).join(', ')+'.',1));
        }
        if(segmentChecked){if(connected&&!issues.some(i=>i.severity==='error'||i.severity==='incomplete'))verifiedSegments++;else if(!connected)independentSegments++;}
      }catch(error){
        solverSteps+=error.solverSteps??0;
        const incomplete=error.code==='sampling-limit';
        issues.push(issue(error.code??'compile-failed',incomplete?'incomplete':'error',error.message,error.fraction));
      }
    }else if(poseCheck.valid&&!issues.some(i=>i.severity==='error')){
      issues.push(issue('missing-inbound-start','incomplete','Inbound motion cannot be checked because its start joint pose is invalid.'));
    }
    const status=statusOf(issues);
    const usable=segmentChecked&&segment&&!issues.some(i=>i.severity==='error'||i.code==='sampling-limit');
    connected=connected&&Boolean(usable);
    previous=poseCheck.valid?(usable?[...segment.samples.at(-1)]:[...target.joints]):null;
    locations.push({id:target.id,name:target.name,motion:target.motion,status,locationReachable:poseCheck.valid,segmentChecked,issues});
  }
  const counts={pass:0,warning:0,error:0,incomplete:0};
  locations.forEach(row=>counts[row.status]++);
  const combined=[...start.issues,...locations.flatMap(row=>row.issues)];
  const status=!targets.length?'incomplete':statusOf(combined);
  return {status,start,locations,counts,analysisSamples,solverSteps,verifiedSegments,independentSegments,totalSegments:targets.length};
}
