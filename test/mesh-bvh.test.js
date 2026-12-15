import test from 'node:test';
import assert from 'node:assert/strict';
import {BufferGeometry,Float32BufferAttribute,BoxGeometry,Matrix4} from 'three';
import {readMeshGeometry,buildMeshBVH,meshView,queryMeshPair,triangleDistanceSq} from '../src/mesh-bvh.js';
import {prepareCollisionScene,evaluateCollisionPose} from '../src/collision.js';
const I=new Matrix4().toArray();
const t=[[0,0,0],[1,0,0],[0,1,0]];
const data=triangles=>{const g=new BufferGeometry();g.setAttribute('position',new Float32BufferAttribute(triangles.flat(2),3));return readMeshGeometry(g,{maxTriangles:10000,maxVertices:30000});};
const view=(triangles,m=I)=>meshView(buildMeshBVH(data(triangles)),m);
const query=(a,b,mm=0,remaining=10000)=>queryMeshPair(a,b,mm,{remaining});
test('reject overlapping bounds without triangle contact and detect piercing/coplanar contact',()=>{
 assert.equal(query(view([t]),view([[[.8,.8,0],[1,.8,0],[.8,1,0]]])).overlap,false);
 assert.equal(query(view([t]),view([[[.3,.3,0],[1,.3,0],[.3,1,0]]])).overlap,true);
 assert.equal(query(view([t]),view([[[.2,.2,-1],[.2,.2,1],[.4,.4,1]]])).overlap,true);
 assert.equal(query(view([t]),view([[[1,0,0],[1,0,0],[1,0,0]]])).overlap,true);
});
test('distance in WORLD includes scaling, translation, reflection and shear',()=>{
 const m=new Matrix4().set(-1,.2,0,.8,0,1,0,0,0,0,2,.01,0,0,0,1).toArray();
 const r=query(view([t]),view([t],m),25);
 assert.equal(r.complete,true);assert.equal(r.overlap,false);assert.ok(Math.abs(r.distanceMm-10)<1e-6);
 assert.equal(query(view([t]),view([t],m),5).distanceMm,null);
});
test('indexed geometry, multiple hierarchy nodes, and bounded traversal',()=>{
 const cube=readMeshGeometry(new BoxGeometry(1,1,1,3,3,3),{maxTriangles:1000,maxVertices:1000});
 const tree=buildMeshBVH(cube);assert.ok(tree.nodes.length>1);
 const a=meshView(tree,I),b=meshView(tree,new Matrix4().makeTranslation(.5,0,0).toArray());
 assert.equal(query(a,b).overlap,true);
 assert.equal(query(a,b,0,0).complete,false);
 assert.throws(()=>readMeshGeometry(new BoxGeometry(),{maxTriangles:1,maxVertices:100}),/budget/);
});
test('BVH traversal agrees with exhaustive triangle distance',()=>{
 let seed=7;const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
 const sample=()=>Array.from({length:35},()=>Array.from({length:3},()=>[rand(),rand(),rand()]));
 const a=data(sample()),b=data(sample());
 const aa=meshView(buildMeshBVH(a),I),bb=meshView(buildMeshBVH(b),new Matrix4().makeTranslation(0,0,1.1).toArray());
 const unpack=(d,offset)=>Array.from({length:d.triangleCount},(_,i)=>Array.from({length:3},(_,j)=>Array.from({length:3},(_,k)=>d.positions[i*9+j*3+k]+(k===2?offset:0))));
 let expected=Infinity;for(const x of unpack(a,0))for(const y of unpack(b,1.1))expected=Math.min(expected,triangleDistanceSq(x,y));
 const r=query(aa,bb,1000,100000);assert.equal(r.complete,true);assert.ok(Math.abs(r.distanceMm-Math.sqrt(expected)*1000)<1e-7);
});
test('collision sets use mesh contact rather than proxy overlap, and missing/budget-limited triangles are incomplete',()=>{
 const a=data([t]),b=data([[[.8,.8,0],[1,.8,0],[.8,1,0]]]);
 const s={meshes:[a,b],bodies:[a,b].map((d,i)=>({kind:'asset',ownerId:String(i),meshIndex:i,min:d.min,max:d.max,transform:I})),parents:{},issues:[]};
 const set={id:'s',name:'test',enabled:true,ignoreAdjacent:true,clearanceMm:0,groupA:[{kind:'asset',id:'0'}],groupB:[{kind:'asset',id:'1'}]};
 assert.equal(evaluateCollisionPose(prepareCollisionScene(s,[set]),[]).status,'clear');
 const near={...set,clearanceMm:400};
 assert.equal(evaluateCollisionPose(prepareCollisionScene(s,[near]),[]).status,'clear');
 const close={...set,clearanceMm:500};const r=evaluateCollisionPose(prepareCollisionScene(s,[close]),[]);
 assert.equal(r.status,'clearance');assert.ok(r.sets[0].minClearanceExact);
 assert.equal(evaluateCollisionPose(prepareCollisionScene(s,[close]),[],{budget:{remaining:0}}).status,'incomplete');
 assert.equal(evaluateCollisionPose(prepareCollisionScene({...s,meshes:[a]},[set]),[]).status,'incomplete');
});
