import test from 'node:test';
import assert from 'node:assert/strict';
import {Vector3,Matrix4} from 'three';
import {createDemo,validateProject} from '../src/project.js';
import {GENERIC} from '../src/models.js';
import {forward,matrixFromPose,poseDistance} from '../src/robot.js';
import {upsertFrame,activeAssignment,toolArgument,baseWorldMatrix,tcpInBase} from '../src/frames.js';
import {normalizeJogPreferences,JOG_LIMITS,jointLimitState,jogConfiguration,jointJog,cartesianJogTarget,solveJogTarget,absoluteJogTarget,jogAmount,locationJogError,retaughtLocation,JogHold} from '../src/robot-jog.js';

const near=(a,b,tolerance=1e-8)=>assert.ok(Math.abs(a-b)<tolerance,a+' != '+b);
const vectorNear=(a,b,tolerance=1e-8)=>assert.ok(a.distanceTo(b)<tolerance,a.toArray()+' != '+b.toArray());
function fixture(){
 const robot=createDemo(),model={...structuredClone(GENERIC),baseMatrix:matrixFromPose({x:750,y:-300,z:100,a:90,b:0,c:0}).toArray()};
 robot.frames=upsertFrame(robot,'tool',{id:'probe',name:'Probe',pose:[20,-10,100,10,20,-15]});
 robot.frames=upsertFrame(robot,'base',{id:'fixture',name:'Fixture',pose:[100,250,50,90,0,0]});
 robot.frames.activeToolId='probe';robot.frames.activeBaseId='fixture';
 const q=[0,-60,60,10,45,20];robot.currentJoints=[...q];
 const tool=toolArgument(robot,'probe'),tcp=forward(q,tool,model).tcp;
 return {robot,model,q,tool,tcp};
}
test('jog references translate along WORLD, placed robot, active base and tool axes without changing orientation',()=>{
 const {robot,model,q,tcp}=fixture(),original=new Vector3().setFromMatrixPosition(tcp),before=structuredClone(robot);
 const bases={world:new Matrix4(),robot:new Matrix4().fromArray(model.baseMatrix),base:baseWorldMatrix(robot,model,'fixture'),tool:tcp};
 for(const [ref,basis] of Object.entries(bases)){
  const desired=cartesianJogTarget(robot,model,q,ref,'x',20);
  const expected=original.clone().addScaledVector(new Vector3(1,0,0).transformDirection(basis),.02);
  vectorNear(new Vector3().setFromMatrixPosition(desired),expected);
  near(poseDistance(desired,tcp).angle,0);
 }
 assert.deepEqual(robot,before);
});
test('Cartesian rotations use reference axes but retain the TCP position',()=>{
 const {robot,model,q,tcp}=fixture();
 for(const ref of ['world','robot','base','tool']){
  const rotated=cartesianJogTarget(robot,model,q,ref,'rz',12);
  vectorNear(new Vector3().setFromMatrixPosition(rotated),new Vector3().setFromMatrixPosition(tcp));
  near(poseDistance(rotated,tcp).angle,12*Math.PI/180);
 }
 const local=cartesianJogTarget(robot,model,q,'tool','rz',12),expected=tcp.clone().multiply(new Matrix4().makeRotationZ(12*Math.PI/180));
 assert.ok(local.elements.every((x,i)=>Math.abs(x-expected.elements[i])<1e-8));
});
test('absolute TCP uses the active base and relative IK preserves a valid seed and frame data',()=>{
 const {robot,model,q,tool,tcp}=fixture(),before=structuredClone(robot);
 const pose=tcpInBase(robot,model,'fixture',tcp);
 const absolute=absoluteJogTarget(robot,model,pose);
 near(poseDistance(absolute,tcp).distance,0);near(poseDistance(absolute,tcp).angle,0);
 const desired=cartesianJogTarget(robot,model,q,'world','x',1);
 const result=solveJogTarget(robot,model,q,desired);
 assert.ok(result.positionError<=.00008);assert.ok(result.angleError<=.0008);
 assert.ok(poseDistance(desired,forward(result.joints,tool,model).tcp).distance<=.00008);
 assert.deepEqual(robot,before);
 assert.throws(()=>solveJogTarget(robot,model,q,desired,{solve:()=>({ok:false})}),/unreachable/);
 assert.throws(()=>absoluteJogTarget(robot,model,{...pose,x:Infinity}),/finite/);
});
test('IK continuity, locked joints, residual and joint bounds reject invalid candidates',()=>{
 const {robot,model,q,tcp}=fixture();
 const jump=[...q];jump[0]+=30;
 assert.throws(()=>solveJogTarget(robot,model,q,tcp,{solve:()=>({ok:true,joints:jump})}),/continuity limit/);
 assert.throws(()=>solveJogTarget(robot,model,q,tcp,{limitJumps:false,solve:()=>({ok:true,joints:jump})}),/reproduce/);
 const locked=structuredClone(model);locked.joints[0].locked=true;
 assert.throws(()=>solveJogTarget(robot,locked,q,tcp,{limitJumps:false,solve:()=>({ok:true,joints:jump})}),/locked/);
 assert.throws(()=>solveJogTarget(robot,model,q,tcp,{solve:()=>({ok:true,joints:[999,...q.slice(1)]})}),/joint values/);
});
test('joint jogging clamps the selected rotary/prismatic axis without modifying other joints',()=>{
 const {model,q}=fixture(),before=[...q];
 const r=jointJog(model,q,0,999);assert.equal(r.joints[0],model.joints[0].max);assert.equal(r.limited,true);assert.equal(r.changed,true);
 assert.deepEqual(r.joints.slice(1),q.slice(1));assert.deepEqual(q,before);
 const r2=jointJog(model,r.joints,0,1);assert.equal(r2.changed,false);
 const prismatic={joints:[{name:'Slide',type:'prismatic',min:-100,max:300,velocity:80}]};
 assert.deepEqual(jointJog(prismatic,[10],0,15).joints,[25]);
 assert.equal(jointLimitState(prismatic,[299])[0].unit,'mm');
 assert.equal(jointLimitState(prismatic,[299])[0].state,'near');
 assert.equal(jointLimitState(prismatic,[300])[0].state,'limit');
 assert.equal(jointLimitState(prismatic,[301])[0].state,'invalid');
});
test('jog preferences and rate calculations are bounded and distinguish degrees from millimetres',()=>{
 const p=normalizeJogPreferences({mode:'continuous',reference:'unknown',linearStep:1000,angularStep:0,override:500,view:'pendant'});
 assert.equal(p.reference,'base');assert.equal(p.linearStep,100);assert.equal(p.angularStep,.1);assert.equal(p.override,100);
 const prefs=normalizeJogPreferences({linearStep:10,angularStep:2,override:50}),model={joints:[{type:'revolute',velocity:100},{type:'prismatic',velocity:40}]};
 near(jogAmount({kind:'joint',index:0,sign:1},model,prefs),2);
 near(jogAmount({kind:'joint',index:1,sign:-1},model,prefs),-10);
 near(jogAmount({kind:'joint',index:0,sign:1},model,prefs,.5),2.5);
 near(jogAmount({kind:'joint',index:1,sign:1},model,prefs,.05),1);
 near(jogAmount({kind:'cartesian',axis:'rx',sign:1},model,prefs,.05),.75);
 near(jogAmount({kind:'cartesian',axis:'x',sign:1},model,prefs,.05),2.5);
});
test('continuous hold only advances bounded ticks and terminates on release, changed ownership, clock gap or failure',()=>{
 const hold=new JogHold(),request={kind:'joint',index:0,sign:1},dts=[];
 const step=(r,dt)=>{assert.deepEqual(r,request);dts.push(dt);return {changed:true};};
 assert.equal(hold.begin(request,null,0),false);
 assert.equal(hold.begin(request,'A',0),true);assert.equal(hold.begin(request,'B',0),false);
 assert.equal(hold.tick(20,'A',step),null);assert.deepEqual(dts,[]);
 assert.equal(hold.tick(55,'A',step),null);assert.deepEqual(dts,[.05]);
 assert.deepEqual(hold.tick(110,'B',step),{reason:'Jog interrupted',moved:true});assert.equal(hold.session,null);
 assert.equal(hold.tick(120,'A',step),null);assert.equal(dts.length,1);
 hold.begin(request,'A',200);assert.deepEqual(hold.tick(200+JOG_LIMITS.maxGapSeconds*1000+1,'A',step),{reason:'Jog interrupted',moved:false});
 hold.begin(request,'A',500);assert.deepEqual(hold.end('Jog released'),{reason:'Jog released',moved:false});
 hold.begin(request,'A',600);assert.deepEqual(hold.tick(650,'A',()=>({limited:true,changed:true})),{reason:'Joint limit reached',moved:true});
 hold.begin(request,'A',700);assert.deepEqual(hold.tick(750,'A',()=>{throw Error('TCP unreachable');}),{reason:'TCP unreachable',moved:false});
});
test('retaught location preserves engineering parameters and invalidates stale manual S/T',()=>{
 const {robot,model,q}=fixture();
 const target={...robot.targets[0],toolId:'probe',baseId:'fixture',motion:'LIN',speed:100,dwellSeconds:2,olp:{status:2,turn:3,approximation:15,actions:[{kind:'out',channel:1,value:true}]}};
 const old=structuredClone(target),next=retaughtLocation(target,q,model);
 assert.deepEqual(target,old);assert.deepEqual(next.joints,q);assert.equal(next.id,target.id);assert.equal(next.toolId,'probe');assert.equal(next.baseId,'fixture');
 assert.equal(next.speed,100);assert.equal(next.dwellSeconds,2);assert.equal(next.olp.status,undefined);assert.equal(next.olp.turn,undefined);
 assert.equal(next.olp.approximation,15);assert.deepEqual(next.olp.actions,target.olp.actions);
 assert.doesNotThrow(()=>validateProject({...robot,targets:[next]}));
 const error=locationJogError(robot,model,next);near(error.mm,0);near(error.degrees,0);
});
test('configuration diagnostics use model Jacobian and expose rotary turns independently of S/T',()=>{
 const {robot,model,q}=fixture(),config=jogConfiguration(robot,model,q);
 assert.equal(config.axes.length,6);assert.ok(config.metric.rank>=0&&config.metric.rank<=6);
 assert.ok(config.metric.ratio>=0&&config.metric.ratio<=1);
 const axes=jointLimitState(model,[...q.slice(0,5),-200]);assert.equal(axes[5].turn,-1);
 assert.equal(axes[5].sign,'−');
 assert.equal(jointLimitState(model,[...q.slice(0,5),200])[5].turn,1);
});
