import test from 'node:test';
import assert from 'node:assert/strict';
import {Matrix4,BoxGeometry,BufferGeometry,Float32BufferAttribute,Vector3} from 'three';
import {readMeshGeometry} from '../src/mesh-bvh.js';
import {prepareCollisionScene,evaluateCollisionPose,scanCollisionPath,worldBodyMatrices} from '../src/collision.js';
import {bodyMotionBound,expandedWorldBox,boxCorners,segmentIntervals} from '../src/swept-volume.js';
const cube=readMeshGeometry(new BoxGeometry(.00004,.00004,.00004),{maxTriangles:100,maxVertices:100});
const trans=(x=0,y=0,z=0)=>new Matrix4().makeTranslation(x,y,z).toArray();
const joint=(type,axis,offset,parent=-1)=>({name:type,type,axis,offset,parent,min:-1000,max:1000,velocity:100});
const model={joints:[joint('prismatic',[1,0,0],[0,0,0])],home:[0],flangeOffset:[0,0,0],flangeABC:[0,0,0]};
const body=(id,meshIndex,geometry,transform,dynamic=false,link)=>({kind:dynamic?'robot':'asset',ownerId:id,meshIndex,min:geometry.min,max:geometry.max,transform,dynamic,link,label:id});
const makeScene=(x=.00025,y=0)=>({model,meshes:[cube],bodies:[body('r',0,cube,trans(),true,1),body('fixture',0,cube,trans(x,y))],parents:{r:[null,0]},issues:[]});
const set=(clearanceMm=0)=>({id:'s',name:'Check',enabled:true,ignoreAdjacent:true,clearanceMm,groupA:[{kind:'robot',id:'r'}],groupB:[{kind:'asset',id:'fixture'}]});
const program=(samples=[[0],[2]],motion='PTP')=>({startJoints:samples[0],segments:[{targetId:'move',samples,motion,start:0,duration:1,motionDuration:1}]});
const row=r=>r.rows[1].sets[0];

test('thin obstacle between legacy fixed samples is detected and inspected',()=>{
 const scene=makeScene(),sets=[set()],prepared=prepareCollisionScene(scene,sets);
 for(const q of [0,1,2])assert.equal(evaluateCollisionPose(prepared,[q]).status,'clear');
 const result=scanCollisionPath(scene,sets,program());
 assert.equal(result.mode,'continuous');assert.equal(result.status,'overlap');assert.equal(result.complete,true);
 const w=row(result).witness;assert.ok(w.fraction>0&&w.fraction<.5);assert.ok(w.closest.overlap);assert.ok(w.closest.triangles.length===2);
 assert.ok(evaluateCollisionPose(prepared,w.joints).sets[0].overlaps);
 const sweep=result.rows[1].sweep;assert.equal(sweep.complete,true);assert.equal(sweep.boxes.length,1);
 assert.ok(sweep.boxes[0].min[0]<=-.00002);assert.ok(sweep.boxes[0].max[0]>=.00202);
});
test('continuous clearance warning between fixed samples without contact',()=>{
 const scene=makeScene(.00025,.00007),sets=[set(.05)],prepared=prepareCollisionScene(scene,sets);
 for(const q of [0,1,2])assert.equal(evaluateCollisionPose(prepared,[q]).status,'clear');
 const result=scanCollisionPath(scene,sets,program());
 assert.equal(result.status,'clearance');assert.equal(result.complete,true);
 assert.equal(row(result).witness.status,'clearance');assert.equal(row(result).minClearanceExact,false);
 assert.ok(row(result).minClearanceMm<=.03001);
});
test('clear separated sweep and explicit incomplete budgets or tolerance',()=>{
 const scene=makeScene(),sets=[set()];
 const clear=scanCollisionPath(makeScene(.00025,.001),sets,program());
 assert.equal(clear.status,'clear');assert.equal(clear.complete,true);assert.ok(row(clear).minClearanceMm>0);
 for(const opts of [{maxSamples:1},{maxDepth:0},{maxPairChecks:1},{maxNarrowChecks:0}]){
  const limited=scanCollisionPath(scene,sets,program(),opts);
  assert.equal(limited.status,'incomplete',JSON.stringify(opts));assert.equal(limited.complete,false);
 }
 const noPreview=scanCollisionPath(scene,sets,program(),{maxPreviewBodies:0});
 assert.equal(noPreview.status,'overlap');assert.equal(noPreview.rows[1].sweep.complete,false);
});
test('LIN preserves every knot and contact at a knot or on the return move',()=>{
 const scene=makeScene(),sets=[set()];
 const samples=[[0],[2],[.25]],p=program(samples,'LIN');
 const intervals=segmentIntervals(p.segments[0]);
 assert.ok(intervals.some(i=>i.hi===.5));assert.ok(intervals.some(i=>i.lo===.5));
 const r=scanCollisionPath(scene,sets,p);
 assert.equal(r.status,'overlap');assert.equal(r.complete,true);assert.equal(row(r).witness.fraction,1);
 const r2=scanCollisionPath(scene,sets,program([[2],[1],[0]],'LIN'));
 assert.equal(r2.status,'overlap');assert.ok(row(r2).witness.fraction>.5);
});
test('conservative motion radius encloses every intermediate corner for local and space FK including shear',()=>{
 const baseMatrix=new Matrix4().set(1.3,.2,0,.1,0,.8,.1,.2,0,0,1.1,.3,0,0,0,1).toArray();
 for(const space of [false,true]){
  const m={space,baseMatrix,joints:[joint('revolute',[0,0,1],[.2,.1,0]),joint('prismatic',[0,1,0],[.3,0,0],0),joint('revolute',[1,0,0],[.4,0,.2],0)],home:[10,20,30],flangeOffset:[0,0,0],flangeABC:[0,0,0]};
  const bodies=[body('r',0,cube,trans(.5,.1,.2),true,2),body('r',0,cube,trans(.7,.2,.1),true,3)];
  const s={model:m,bodies},a=[-130,-150,-80],b=[100,400,180],mid=a.map((q,i)=>(q+b[i])/2);
  for(let i=0;i<bodies.length;i++){
   const mesh=bodies[i],mm=worldBodyMatrices(s,mid)[i],radius=bodyMotionBound(mesh,m,a,b);
   const envelope=expandedWorldBox(mesh,mm.toArray(),radius);
   for(let k=0;k<=100;k++){
    const q=a.map((v,j)=>v+(b[j]-v)*k/100),matrix=worldBodyMatrices(s,q)[i];
    for(const corner of boxCorners(mesh)){
     const point=new Vector3(...corner).applyMatrix4(matrix);
     assert.ok(point.distanceTo(new Vector3(...corner).applyMatrix4(mm))<=radius+1e-9);
     assert.ok(point.toArray().every((v,j)=>v>=envelope.min[j]&&v<=envelope.max[j]));
    }
   }
  }
 }
});
test('overlapping broad bounds with separated triangle surfaces can certify a moving interval',()=>{
 const tri=vertices=>{const g=new BufferGeometry();g.setAttribute('position',new Float32BufferAttribute(vertices,3));return readMeshGeometry(g,{maxTriangles:10,maxVertices:10});};
 const a=tri([0,0,0,1,0,0,0,1,0]),b=tri([.8,.8,0,1,.8,0,.8,1,0]);
 const scene={model,meshes:[a,b],bodies:[body('r',0,a,trans(),true,1),body('fixture',1,b,trans())],parents:{},issues:[]};
 const r=scanCollisionPath(scene,[set()],program([[0],[1]]));
 assert.equal(r.status,'clear');assert.equal(r.complete,true);assert.ok(row(r).minClearanceMm>0);
});
