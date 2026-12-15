import {Matrix4,Vector3} from 'three';
import {forward} from './robot.js';
import {buildMeshBVH,meshView,queryMeshPair,CONTACT_METRES} from './mesh-bvh.js';

export const COLLISION_LIMITS=Object.freeze({maxBodies:4000,maxPairs:12000,maxSamples:12000,maxPairChecks:1500000,maxTriangles:1000000,maxVertices:1500000,maxNarrowChecks:5000000,maxPoseNarrowChecks:100000,step:2});
const identity=()=>new Matrix4();
const vec=a=>new Vector3(...a);
const matrix=a=>new Matrix4().fromArray(a);
const EPS=1e-9;
const rank={clear:0,unchecked:1,incomplete:2,clearance:3,overlap:4};
export const worseCollision=(a,b)=>rank[a]>=rank[b]?a:b;

function bodyWorld(body,fk,model){
 if(body.link===undefined||!body.dynamic)return matrix(body.transform);
 const frame=body.link===0?(model.baseMatrix?matrix(model.baseMatrix):identity()):fk.frames[body.link-1]?.matrix;
 if(!frame)throw Error('A collision proxy refers to an unavailable link.');
 return frame.clone().multiply(matrix(body.transform));
}
export function worldBodyMatrices(scene,joints){
 const fk=scene.model&&joints?forward(joints,0,scene.model):null;
 return scene.bodies.map(body=>bodyWorld(body,fk,scene.model));
}

// Transform a local mesh box. Preserve oriented bounds under orthogonal axes;
// use enclosing world AABB for sheared/degenerate transforms. Both enclose mesh.
export function orientedBounds(min,max,transform){
 const c=vec(min).add(vec(max)).multiplyScalar(.5).applyMatrix4(transform);
 const half=vec(max).sub(vec(min)).multiplyScalar(.5);
 const e=transform.elements;
 const axes=[new Vector3(e[0],e[1],e[2]),new Vector3(e[4],e[5],e[6]),new Vector3(e[8],e[9],e[10])];
 const scales=axes.map(axis=>axis.length());
 const extent=new Vector3();
 for(let i=0;i<3;i++){
  const scale=half.getComponent(i),axis=axes[i];
  extent.x+=Math.abs(axis.x)*scale;extent.y+=Math.abs(axis.y)*scale;extent.z+=Math.abs(axis.z)*scale;
 }
 const aabbMin=c.clone().sub(extent),aabbMax=c.clone().add(extent);
 if(scales.some(s=>s<EPS))return {center:c,axes:[new Vector3(1,0,0),new Vector3(0,1,0),new Vector3(0,0,1)],half:extent.toArray(),aabbMin,aabbMax};
 axes.forEach((axis,i)=>axis.divideScalar(scales[i]));
 if(Math.abs(axes[0].dot(axes[1]))>1e-6||Math.abs(axes[0].dot(axes[2]))>1e-6||Math.abs(axes[1].dot(axes[2]))>1e-6){
  return {center:c,axes:[new Vector3(1,0,0),new Vector3(0,1,0),new Vector3(0,0,1)],half:extent.toArray(),aabbMin,aabbMax};
 }
 return {center:c,axes,half:half.toArray().map((value,i)=>value*scales[i]),aabbMin,aabbMax};
}

// SAT on the face normals and edge cross-products. Positive projected gap
// is a conservative lower bound on Euclidean mesh clearance, not exact distance.
export function boundClearance(a,b){
 const delta=b.center.clone().sub(a.center);
 const axes=[...a.axes,...b.axes];
 for(const u of a.axes)for(const v of b.axes){const cross=u.clone().cross(v);if(cross.lengthSq()>1e-14)axes.push(cross.normalize());}
 let separation=0;
 for(const axis of axes){
  const radius=box=>box.axes.reduce((sum,v,i)=>sum+Math.abs(v.dot(axis))*box.half[i],0);
  separation=Math.max(separation,Math.abs(delta.dot(axis))-radius(a)-radius(b));
 }
 // World AABB distance is also a lower bound; combining bounds can be tighter.
 const gap=[0,1,2].map(i=>Math.max(0,a.aabbMin.getComponent(i)-b.aabbMax.getComponent(i),b.aabbMin.getComponent(i)-a.aabbMax.getComponent(i)));
 const lower=Math.max(0,separation,Math.hypot(...gap));
 return {overlap:lower<=EPS,lowerBoundMm:Math.max(0,(lower-EPS)*1000)};
}
export function matchesSelector(body,selector){
 if(selector.kind==='robot'&&body.kind==='asset'&&body.robotId===selector.id)return selector.link===undefined;
 if(body.kind!==selector.kind||body.ownerId!==selector.id)return false;
 if(selector.kind==='robot')return selector.link===undefined||body.link===selector.link;
 const path=selector.path;
 return !path||body.path===path||body.path?.startsWith(path+'/');
}
function adjacent(a,b,parents){
 // A flange-mounted asset has intentional contact with its mounting link.
 if(a.kind==='asset'&&b.kind==='robot')return a.robotId===b.ownerId&&a.link===b.link;
 if(b.kind==='asset'&&a.kind==='robot')return b.robotId===a.ownerId&&b.link===a.link;
 if(a.kind!=='robot'||b.kind!=='robot'||a.ownerId!==b.ownerId)return false;
 if(a.link===b.link)return true;
 const p=parents[a.ownerId]??[];
 return p[a.link]===b.link||p[b.link]===a.link;
}
function applicableIssue(issue,selector){
 if(selector.kind==='robot'&&issue.kind==='asset'&&issue.robotId===selector.id)return selector.link===undefined;
 return issue.kind===selector.kind&&issue.ownerId===selector.id&&(selector.kind==='robot'?
   selector.link===undefined||issue.link===undefined||issue.link===selector.link:
   !selector.path||!issue.path||issue.path===selector.path||issue.path.startsWith(selector.path+'/')||selector.path.startsWith(issue.path+'/'));
}
export function prepareCollisionScene(scene,sets,{maxPairs=COLLISION_LIMITS.maxPairs}={}){
 let pairCount=0;
 const prepared=[];
 const staticBounds=scene.bodies.map(body=>body.dynamic?null:orientedBounds(body.min,body.max,matrix(body.transform)));
 for(const set of sets.filter(value=>value.enabled)){
  const issues=new Set(),pairs=[],seen=new Set();
  const resolve=group=>{
   const indices=new Set();
   for(const selector of group){
    const matched=scene.bodies.flatMap((body,i)=>matchesSelector(body,selector)?[i]:[]);
    if(!matched.length)issues.add('No collision geometry for '+selector.id+(selector.link!==undefined?' link '+selector.link:'')+(selector.path?' / '+selector.path:'')+'.');
    for(const warning of scene.issues??[])if(applicableIssue(warning,selector))issues.add(warning.message);
    matched.forEach(i=>indices.add(i));
   }
   return [...indices];
  };
  const a=resolve(set.groupA),b=resolve(set.groupB);
  if(scene.truncated)issues.add('Mesh proxy budget exceeded; geometry coverage is incomplete.');
  let exhausted=false;
  outer:for(const i of a)for(const j of b){
   if(i===j)continue;
   const left=scene.bodies[i],right=scene.bodies[j];
   if(left.kind==='robot'&&right.kind==='robot'&&left.ownerId===right.ownerId&&left.link===right.link)continue;
   // Whole-robot self checks treat each attached asset as a single assembly.
   // Explicit component-to-component sets can still check its internal geometry.
   if(left.kind==='asset'&&right.kind==='asset'&&left.robotId&&left.ownerId===right.ownerId&&
      !(set.groupA.some(selector=>selector.kind==='asset'&&matchesSelector(left,selector))&&set.groupB.some(selector=>selector.kind==='asset'&&matchesSelector(right,selector))))continue;
   if(set.ignoreAdjacent&&adjacent(left,right,scene.parents??{}))continue;
   const key=Math.min(i,j)+':'+Math.max(i,j);
   if(seen.has(key))continue;
   if(pairCount>=maxPairs){exhausted=true;break outer;}
   seen.add(key);pairs.push([i,j]);pairCount++;
  }
  if(exhausted)issues.add('Collision pair budget exceeded; some pairs were not checked.');
  if(!pairs.length)issues.add('No eligible distinct geometry pairs in this set.');
  prepared.push({set,pairs,issues:[...issues]});
 }
 return {scene,sets:prepared,staticBounds,pairCount,trees:new Map(),staticViews:new Map()};
}
export function evaluateCollisionPose(prepared,joints,{budget={remaining:COLLISION_LIMITS.maxPoseNarrowChecks}}={}){
 const {scene,sets,staticBounds,trees,staticViews}=prepared;
 const fk=scene.model&&joints?forward(joints,0,scene.model):null;
 const transforms=scene.bodies.map(body=>bodyWorld(body,fk,scene.model));
 const boxes=scene.bodies.map((body,i)=>staticBounds[i]??orientedBounds(body.min,body.max,transforms[i]));
 const views=new Map();
 function view(i){
  const body=scene.bodies[i];
  if(!body.dynamic&&staticViews.has(i))return staticViews.get(i);
  if(views.has(i))return views.get(i);
  const data=scene.meshes?.[body.meshIndex];
  if(!data)throw Error('Missing triangle geometry: '+(body.label??body.ownerId)+'.');
  if(!trees.has(body.meshIndex))trees.set(body.meshIndex,buildMeshBVH(data));
  const result=meshView(trees.get(body.meshIndex),transforms[i].toArray());
  views.set(i,result);if(!body.dynamic)staticViews.set(i,result);
  return result;
 }
 const results=sets.map(({set,pairs,issues})=>{
  let min=null,closest=null,overlaps=0,near=0,exactMin=false;
  const witnesses=[],warnings=new Set(issues);
  for(const [a,b] of pairs){
   const gap=boundClearance(boxes[a],boxes[b]);
   let witness={a,b,lowerBoundMm:gap.lowerBoundMm,overlap:false,exact:false,triangles:null};
   if(!scene.meshes?.[scene.bodies[a].meshIndex]||!scene.meshes?.[scene.bodies[b].meshIndex]){
    warnings.add('Missing triangle geometry; mesh coverage is incomplete.');
   }else if(gap.lowerBoundMm<=Math.max(set.clearanceMm,CONTACT_METRES*1000)){
    if(budget.remaining<=0)warnings.add('BVH work budget exceeded; some mesh pairs were not resolved.');
    else try{
     const finding=queryMeshPair(view(a),view(b),set.clearanceMm,budget);
     if(!finding.complete)warnings.add('BVH work budget exceeded; some mesh pairs were not resolved.');
     else {
      witness={a,b,lowerBoundMm:finding.overlap?0:finding.distanceMm??Math.max(gap.lowerBoundMm,set.clearanceMm),overlap:finding.overlap,
       exact:finding.distanceMm!==null,triangles:finding.triangles};
      if(finding.overlap)overlaps++;
      else if(finding.distanceMm!==null&&finding.distanceMm<set.clearanceMm)near++;
     }
    }catch(error){warnings.add('Mesh query unavailable: '+error.message);}
   }
   if(min===null||witness.lowerBoundMm<min){min=witness.lowerBoundMm;closest=witness;exactMin=witness.exact;}
   else if(witness.lowerBoundMm===min)exactMin||=witness.exact;
   if(witness.overlap||witness.exact&&witness.lowerBoundMm<set.clearanceMm)witnesses.push(witness);
  }
  witnesses.sort((a,b)=>Number(b.overlap)-Number(a.overlap)||a.lowerBoundMm-b.lowerBoundMm);
  const status=overlaps?'overlap':near?'clearance':warnings.size?'incomplete':pairs.length?'clear':'unchecked';
  return {id:set.id,name:set.name,status,complete:!warnings.size,pairs:pairs.length,overlaps,near,minClearanceMm:min,
   minClearanceExact:exactMin&&!warnings.size,closest:witnesses[0]??closest,witnesses:witnesses.slice(0,8),issues:[...warnings]};
 });
 const status=results.length?results.reduce((value,result)=>worseCollision(value,result.status),'clear'):'unchecked';
 return {status,complete:results.length>0&&results.every(result=>result.complete),sets:results};
}
function sampleCount(segment){
 if(segment.motion==='LIN')return Math.max(2,2*(segment.samples.length-1));
 const a=segment.samples[0],b=segment.samples.at(-1);
 return Math.max(2,Math.ceil(Math.max(0,...a.map((v,i)=>Math.abs(v-b[i])))/COLLISION_LIMITS.step));
}
function jointsAt(segment,fraction){
 const scaled=fraction*(segment.samples.length-1),i=Math.min(Math.floor(scaled),segment.samples.length-2),t=scaled-i;
 return segment.samples[i].map((q,j)=>q+(segment.samples[i+1][j]-q)*t);
}
export function scanCollisionPath(scene,sets,program,{maxSamples=COLLISION_LIMITS.maxSamples,maxPairChecks=COLLISION_LIMITS.maxPairChecks,maxNarrowChecks=COLLISION_LIMITS.maxNarrowChecks}={}){
 const prepared=prepareCollisionScene(scene,sets);
 let samples=0,pairChecks=0;
 const budget={remaining:maxNarrowChecks};
 const rows=[];
 function scan(label,id,count,jointsAtFraction){
  const aggregate=new Map(prepared.sets.map(({set})=>[set.id,{id:set.id,name:set.name,status:'clear',complete:true,overlapSamples:0,clearanceSamples:0,minClearanceMm:null,minClearanceExact:false,issues:[],witness:null}]));
  let checked=0;
  if(!prepared.sets.length)return {label,id,status:'unchecked',complete:false,samples:0,sets:[]};
  for(let i=0;i<count;i++){
   if(samples>=maxSamples||pairChecks+prepared.pairCount>maxPairChecks||budget.remaining<=0)break;
   const fraction=count===1?0:i/(count-1),q=jointsAtFraction(fraction);
   const result=evaluateCollisionPose(prepared,q,{budget});
   checked++;samples++;pairChecks+=prepared.pairCount;
   for(const finding of result.sets){
    const row=aggregate.get(finding.id);
    row.status=worseCollision(row.status,finding.status);
    row.complete&&=finding.complete;
    row.issues=[...new Set([...row.issues,...finding.issues])];
    if(finding.overlaps)row.overlapSamples++;
    if(finding.near)row.clearanceSamples++;
    if(finding.minClearanceMm!==null){
     const closer=row.minClearanceMm===null||finding.minClearanceMm<row.minClearanceMm;
     const same=finding.minClearanceMm===row.minClearanceMm;
     if(closer){row.minClearanceMm=finding.minClearanceMm;row.minClearanceExact=finding.minClearanceExact;}
     else if(same)row.minClearanceExact||=finding.minClearanceExact;
     if(!row.witness||rank[finding.status]>rank[row.witness.status]||rank[finding.status]===rank[row.witness.status]&&(finding.closest?.lowerBoundMm??Infinity)<(row.witness.closest?.lowerBoundMm??Infinity)){
      row.witness={fraction,joints:q,closest:finding.closest,status:finding.status};
     }
    }
   }
  }
  const complete=checked===count&&[...aggregate.values()].every(row=>row.complete);
  if(checked!==count)for(const row of aggregate.values()){row.complete=false;row.status=worseCollision(row.status,'incomplete');row.issues.push('Sampling or BVH work budget exceeded; the full segment was not checked.');}
  const results=[...aggregate.values()];
  for(const row of results)if(!row.complete)row.minClearanceExact=false;
  return {label,id,status:results.reduce((value,row)=>worseCollision(value,row.status),'clear'),complete,samples:checked,sets:results};
 }
 rows.push(scan('Program start',null,1,()=>program.startJoints));
 for(const segment of program.segments)rows.push(scan(segment.targetId,segment.targetId,sampleCount(segment)+1,f=>jointsAt(segment,f)));
 return {status:rows.reduce((value,row)=>worseCollision(value,row.status),'clear'),complete:rows.every(row=>row.complete),samples,pairChecks,narrowChecks:maxNarrowChecks-budget.remaining,rows};
}
