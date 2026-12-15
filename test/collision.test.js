import test from 'node:test';
import assert from 'node:assert/strict';
import {Matrix4,Group,Mesh,BoxGeometry,MeshBasicMaterial} from 'three';
import {readMeshGeometry} from '../src/mesh-bvh.js';
import {captureCollisionScene} from '../src/collision-scene.js';
import {GENERIC} from '../src/models.js';
import {forward} from '../src/robot.js';
import {createDemo} from '../src/project.js';
import {compileProgram} from '../src/motion.js';
import {orientedBounds,boundClearance,prepareCollisionScene,evaluateCollisionPose,scanCollisionPath} from '../src/collision.js';
const box=(x=0,y=0,z=0,angle=0)=>new Matrix4().makeRotationZ(angle).setPosition(x,y,z);
const body=(ownerId,x,kind='asset',link)=>({kind,ownerId,link,path:'0/1',min:[-.05,-.05,-.05],max:[.05,.05,.05],transform:box(x).toArray()});
const set=(groupA,groupB,extra={})=>({id:'set',name:'Check',enabled:true,clearanceMm:25,ignoreAdjacent:true,groupA,groupB,...extra});
const asset=id=>({kind:'asset',id});
const robot=(id,link)=>({kind:'robot',id,...(link===undefined?{}:{link})});
const cube=readMeshGeometry(new BoxGeometry(.1,.1,.1),{maxTriangles:100,maxVertices:100});
const scene=(bodies,extra={})=>({bodies:bodies.map(body=>({...body,meshIndex:0})),meshes:[cube],parents:{},issues:[],...extra});
test('oriented boxes detect overlap and conservative clearance, including rotated and sheared bounds',()=>{
 const a=orientedBounds([-.05,-.05,-.05],[.05,.05,.05],box());
 const b=orientedBounds([-.05,-.05,-.05],[.05,.05,.05],box(.12));
 assert.ok(Math.abs(boundClearance(a,b).lowerBoundMm-20)<.001);
 assert.equal(boundClearance(a,b).overlap,false);
 const c=orientedBounds([-.05,-.05,-.05],[.05,.05,.05],box(.06,0,0,Math.PI/4));
 assert.equal(boundClearance(a,c).overlap,true);
 const shear=new Matrix4().set(1,.5,0,0,0,1,0,0,0,0,1,0,0,0,0,1);
 assert.equal(boundClearance(a,orientedBounds([-.05,-.05,-.05],[.05,.05,.05],shear)).overlap,true);
});
test('sets distinguish clearance, overlap, missing geometry and disabled sets',()=>{
 const s=scene([body('a',0),body('b',.12),body('c',.02)]);
 const check=(b,extra={})=>evaluateCollisionPose(prepareCollisionScene(s,[set([asset('a')],[asset(b)],extra)]),[]);
 assert.equal(check('b').status,'clearance');
 assert.equal(check('c').status,'overlap');
 assert.equal(check('missing').status,'incomplete');
 assert.equal(check('b',{enabled:false}).status,'unchecked');
 assert.equal(check('b',{clearanceMm:10}).status,'clear');
});
test('self-collision skips same-link and adjacent pairs, but can include adjacent pairs explicitly',()=>{
 const s=scene([body('r',0,'robot',0),body('r',.02,'robot',1),body('r',.04,'robot',2)],{parents:{r:[null,0,1]}});
 const prepare=ignoreAdjacent=>prepareCollisionScene(s,[set([robot('r')],[robot('r')],{ignoreAdjacent})]);
 assert.equal(prepare(true).pairCount,1);
 assert.equal(prepare(false).pairCount,3);
 assert.equal(evaluateCollisionPose(prepare(true),[]).status,'overlap');
});
test('link-local proxies follow FK, and path scanning detects an intermediate potential collision',()=>{
 const p=createDemo();p.startJoints=[-30,-70,80,0,80,0];p.targets=[{id:'move',name:'move',motion:'PTP',speed:30,joints:[30,-70,80,0,80,0]}];
 const moving={...body('r',0,'robot',6),dynamic:true,transform:new Matrix4().makeTranslation(.2,0,0).toArray()};
 const mid=forward([0,-70,80,0,80,0],0,GENERIC).frames[5].matrix.clone().multiply(new Matrix4().makeTranslation(.2,0,0));
 const fixed={...body('fixture',0),transform:mid.toArray()};
 const s=scene([moving,fixed],{model:GENERIC});
 const sets=[set([robot('r')],[asset('fixture')],{clearanceMm:0})],prepared=prepareCollisionScene(s,sets);
 assert.equal(evaluateCollisionPose(prepared,p.startJoints).status,'clear');
 assert.equal(evaluateCollisionPose(prepared,p.targets[0].joints).status,'clear');
 const r=scanCollisionPath(s,sets,compileProgram(p));
 assert.equal(r.status,'overlap');assert.equal(r.complete,true);
 assert.ok(r.rows[1].sets[0].witness.fraction>0&&r.rows[1].sets[0].witness.fraction<1);
 const limited=scanCollisionPath(s,sets,compileProgram(p),{maxSamples:1});
 assert.equal(limited.status,'incomplete');assert.equal(limited.complete,false);
});
test('coverage warnings and pair budgets prevent a false clear',()=>{
 const s=scene([body('a',0),body('b',2)],{issues:[{kind:'asset',ownerId:'a',message:'Missing mesh'}]});
 const sets=[set([asset('a')],[asset('b')])];
 assert.equal(evaluateCollisionPose(prepareCollisionScene(s,sets),[]).status,'incomplete');
 assert.equal(evaluateCollisionPose(prepareCollisionScene(s,sets,{maxPairs:0}),[]).complete,false);
});


test('scene capture includes hidden imported meshes and follows actual robot link transforms',()=>{
 const root=new Group(),links=[];
 const placed={...GENERIC,baseMatrix:box(.3,.2).toArray()};
 const current=[15,-70,80,0,80,0],fk=forward(current,0,placed);
 for(let i=0;i<=placed.joints.length;i++){
  const link=new Group();link.matrixAutoUpdate=false;
  link.matrix.copy(i===0?new Matrix4().fromArray(placed.baseMatrix):fk.frames[i-1].matrix);
  const mesh=new Mesh(new BoxGeometry(.1,.1,.1),new MeshBasicMaterial());mesh.position.x=.2;
  link.add(mesh);root.add(link);links.push(link);
 }
 const wrapper=new Group();wrapper.position.set(.6,.1,0);wrapper.visible=false;
 const hidden=new Mesh(new BoxGeometry(.05,.05,.05),new MeshBasicMaterial());hidden.visible=false;wrapper.add(hidden);
 root.add(wrapper);root.updateMatrixWorld(true);
 const viewport={scene:root,libraryRobots:new Map([['r',{links}]]),assets:new Map([['fixture',{nodes:[{object:hidden,path:'0/0',name:'Hidden mesh'}]}]])};
 const study={libraryRobots:[{id:'r',name:'Robot',currentJoints:current}],geometry:[{id:'fixture',name:'Fixture'}]};
 const captured=captureCollisionScene(viewport,study,'r',new Map([['r',placed]]));
 assert.equal(captured.bodies.length,8);
 assert.equal(captured.issues.length,0);
 const moving=captured.bodies.find(body=>body.ownerId==='r'&&body.link===6);
 assert.equal(moving.dynamic,true);
 assert.ok(Math.abs(moving.transform[12]-.2)<1e-8);
 assert.ok(captured.bodies.some(body=>body.ownerId==='fixture'&&body.path==='0/0'&&!body.dynamic));
 assert.equal(wrapper.visible,false);assert.equal(hidden.visible,false);
});
