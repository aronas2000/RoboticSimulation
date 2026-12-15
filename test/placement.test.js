import test from 'node:test';
import assert from 'node:assert/strict';
import {Matrix4,Vector3,Group,Mesh,BoxGeometry,MeshBasicMaterial,Box3} from 'three';
import {forward,poseDistance} from '../src/robot.js';
import {GENERIC} from '../src/models.js';
import {createDemo} from '../src/project.js';
import {upsertFrame,toolArgument,locationAssignment} from '../src/frames.js';
import {PlacementGizmo} from '../src/placement-gizmo.js';
import {poseMatrix,poseValues,rigidMatrix,finitePose,pivotFrame,translationOf,deltaForPivot,transformWorld,localPlacement,worldPlacement,relativePose,absolutePivot,translatePivot,rotatePivot,snapAmount,snapPivot,relativeIncrement,placementChanged,planObjectPlacement,planLocationPlacement,samePlacementState,PlacementHistory} from '../src/placement-model.js';
const close=(a,b,tol=1e-8)=>assert.ok(Math.abs(a-b)<tol,`${a} != ${b}`);
const matrixNear=(a,b,tol=1e-8)=>assert.ok(a.elements.every((v,i)=>Math.abs(v-b.elements[i])<tol),`Matrices differ: ${a.elements} vs ${b.elements}`);
const identity=()=>new Matrix4();
const x=new Vector3(1,0,0),z=new Vector3(0,0,1);
function entry(id,world,parent=identity(),extra={}){
 return {ref:{kind:'asset',id},signature:'asset:'+id,world,parent,...extra};
}
test('absolute numeric pose round-trips a translated and rotated reference, while relative increments use its axes',()=>{
 const reference=poseMatrix([800,-400,200,90,0,0]),world=poseMatrix([1100,250,450,40,20,-15]);
 matrixNear(absolutePivot(relativePose(world,reference),reference),world);
 const pivot=pivotFrame(translationOf(world),world);
 const moved=relativeIncrement(pivot,reference,[100,0,0,0,0,0]);
 const before=translationOf(pivot),after=translationOf(moved);
 close(after.x,before.x);close(after.y,before.y+.1);close(after.z,before.z);
 close(poseDistance(moved,pivot).angle,0);
 const rotated=relativeIncrement(pivot,reference,[0,0,0,90,0,0]);
 close(translationOf(rotated).distanceTo(before),0);close(poseDistance(rotated,pivot).angle,Math.PI/2);
});
test('rigid transforms reject scaling, reflection, nonfinite values and invalid axes',()=>{
 assert.throws(()=>rigidMatrix(new Matrix4().makeScale(2,1,1)),/rigid/);
 assert.throws(()=>rigidMatrix(new Matrix4().makeScale(-1,1,1)),/rigid/);
 assert.throws(()=>finitePose([0,0,0,0,0,Infinity]),/finite/);
 assert.throws(()=>translatePivot(identity(),new Vector3(),10),/axis/);
 assert.throws(()=>rotatePivot(identity(),new Vector3(),10),/axis/);
 assert.throws(()=>snapAmount(3,0,true),/step/);
});
test('step snapping is symmetric and point snapping preserves pivot orientation',()=>{
 assert.equal(snapAmount(26,10,true),30);assert.equal(snapAmount(-26,10,true),-30);
 assert.equal(snapAmount(26,10,false),26);
 const pivot=poseMatrix([400,800,200,35,-12,10]),point=new Vector3(-.1,.2,.5),next=snapPivot(pivot,point);
 close(translationOf(next).distanceTo(point),0);close(poseDistance(next,pivot).angle,0);
 assert.equal(placementChanged(pivot,next),true);assert.equal(placementChanged(pivot,pivot.clone()),false);
});
test('group rotation applies one rigid delta around the common geometric center',()=>{
 const a=poseMatrix([0,0,0,0,0,0]),b=poseMatrix([1000,0,0,0,0,0]),pivot=poseMatrix([500,0,0,0,0,0]);
 const moved=rotatePivot(pivot,z,90),delta=deltaForPivot(pivot,moved);
 const entries=[entry('a',a),entry('b',b)],result=planObjectPlacement(entries,delta);
 close(result[0].pose[0],500);close(result[0].pose[1],-500);close(result[1].pose[0],500);close(result[1].pose[1],500);
 close(result[0].pose[3],90);close(result[1].pose[3],90);
 close(translationOf(transformWorld(delta,a)).distanceTo(translationOf(transformWorld(delta,b))),1);
 matrixNear(entries[0].world,a);matrixNear(entries[1].world,b);
});
test('flange-relative equipment placement retains owning frame and source-normalization contract',()=>{
 const parent=poseMatrix([900,200,750,35,15,-20]),local=[40,-80,140,20,10,-5],world=worldPlacement(local,parent);
 const delta=poseMatrix([30,-15,50,10,0,0]);
 const e=entry('tool',world,parent,{parentRobotId:'robot-a'});
 const next=planObjectPlacement([e],delta)[0];
 matrixNear(worldPlacement(next.pose,parent),transformWorld(delta,world));
 matrixNear(poseMatrix(localPlacement(world,parent)),poseMatrix(local));
 assert.equal(next.ref.id,'tool');assert.equal(next.signature,e.signature);
 const normalize=new Matrix4().makeRotationX(Math.PI/2);
 const oldBound=world.clone().multiply(normalize),newBound=worldPlacement(next.pose,parent).multiply(normalize);
 matrixNear(newBound,delta.clone().multiply(oldBound));
});
test('duplicate roots and dependent robot attachments are rejected before any placement mutation',()=>{
 const a=entry('a',identity());
 const robot={ref:{kind:'robot',id:'robot-a'},signature:'robot-a',world:identity(),parent:identity()};
 const tool=entry('tool',identity(),identity(),{parentRobotId:'robot-a'});
 assert.throws(()=>planObjectPlacement([a,a],identity()),/Duplicate/);
 assert.throws(()=>planObjectPlacement([robot,tool],identity()),/follows its selected robot/);
 assert.throws(()=>planObjectPlacement([entry('bound',identity(),identity(),{mechanismId:'robot-a'}),tool],identity()),/follows its selected robot/);
 assert.throws(()=>planObjectPlacement([],identity()),/1–24/);
});
test('location transforms use each target TCP, preserve parameters, and reject an atomic multi-target failure',()=>{
 const robot=createDemo(),model=GENERIC,q=[0,-60,60,10,45,20];
 robot.frames=upsertFrame(robot,'tool',{id:'probe',name:'Probe',pose:[20,-10,100,10,20,-15]});
 const a={...robot.targets[0],id:'a',joints:[...q],motion:'LIN',speed:150,toolId:'probe',dwellSeconds:1,olp:{status:1,turn:2,actions:[{kind:'out',channel:1,value:true}]}};
 const b={...a,id:'b',name:'B',toolId:'default-tool'};
 const targets=[a,b],before=structuredClone(targets),delta=new Matrix4().makeTranslation(.001,0,0);
 const result=planLocationPlacement(robot,model,targets,['a','b'],delta);
 for(let i=0;i<2;i++){
  const tool=toolArgument(robot,locationAssignment(targets[i]).toolId),wanted=transformWorld(delta,forward(q,tool,model).tcp);
  const residual=poseDistance(wanted,forward(result[i].joints,tool,model).tcp);
  assert.ok(residual.distance<=.00008);assert.ok(residual.angle<=.0008);
  assert.equal(result[i].id,targets[i].id);assert.equal(result[i].toolId,targets[i].toolId);assert.equal(result[i].speed,150);assert.equal(result[i].dwellSeconds,1);
  assert.equal(result[i].olp.status,undefined);assert.deepEqual(result[i].olp.actions,targets[i].olp.actions);
 }
 let calls=0;
 assert.throws(()=>planLocationPlacement(robot,model,targets,['a','b'],identity(),{solve:(wanted,seed)=>++calls===1?{ok:true,joints:seed}:{ok:false}}),/B:.*No locations were changed/);
 assert.deepEqual(targets,before);
 assert.throws(()=>planLocationPlacement(robot,model,targets,['missing'],delta),/existing locations/);
 const single=planLocationPlacement(robot,model,targets,['a'],delta);assert.equal(single[1],b);
});
test('placement history restores only owned fields and does not consume stale undo entries',()=>{
 const before=[{ref:{kind:'asset',id:'a'},signature:'owned',pose:[0,0,0,0,0,0]}];
 const after=structuredClone(before);after[0].pose[0]=50;
 const history=new PlacementHistory(),unrelated={name:'Unchanged by placement'};
 let current=structuredClone(after);
 const restore=(next,expected)=>{if(!samePlacementState(current,expected))throw Error('Stale placement');current=next;};
 assert.equal(history.record('Placement',before,before),false);
 assert.equal(history.record('Placement',before,after),true);
 current[0].pose[0]=60;assert.throws(()=>history.undo(restore),/Stale/);assert.equal(history.undoLabel,'Placement');
 current=structuredClone(after);assert.equal(history.undo(restore),true);assert.deepEqual(current,before);
 assert.equal(history.redo(restore),true);assert.deepEqual(current,after);assert.equal(unrelated.name,'Unchanged by placement');
 assert.equal(history.redo(restore),false);
});
test('ghost preview shares geometry without mutating original transforms or disposing source buffers',()=>{
 const source=new Group(),mesh=new Mesh(new BoxGeometry(.1,.2,.3),new MeshBasicMaterial());
 source.position.set(.1,.2,.3);mesh.position.set(.2,0,0);source.add(mesh);source.updateMatrixWorld(true);
 const original=mesh.matrixWorld.clone(),gizmo=Object.create(PlacementGizmo.prototype);
 gizmo.preview=new Group();gizmo.entries=[];gizmo.viewport={meshDisplayed:()=>true};
 gizmo.material=new MeshBasicMaterial();
 let disposed=false;mesh.geometry.addEventListener('dispose',()=>{disposed=true;});
 const e=entry('fixture',identity(),identity(),{objects:[source],bounds:new Box3().setFromObject(source)});
 gizmo.setPreview([e]);
 const ghost=gizmo.preview.children[0].children[0];
 assert.equal(ghost.geometry,mesh.geometry);
 const delta=new Matrix4().makeTranslation(.5,0,0);gizmo.previewDelta(delta);gizmo.preview.updateMatrixWorld(true);
 matrixNear(ghost.matrixWorld,delta.clone().multiply(original));
 matrixNear(mesh.matrixWorld,original);
 gizmo.clearPreview();assert.equal(disposed,false);assert.equal(gizmo.preview.children.length,0);
});
