import test from 'node:test';
import assert from 'node:assert/strict';
import {Matrix4,Vector3} from 'three';
import {GENERIC} from '../src/models.js';
import {forward,matrixFromPose} from '../src/robot.js';
import {frameMatrix,rootMatrix,upsertFrame,baseWorldMatrix,toolArgument} from '../src/frames.js';
import {threePointFrame,rigidOrientation,buildWorldFrame,ownedFramePose,requiredFramePoints} from '../src/frame-construction.js';
import {createDemo,validateProject} from '../src/project.js';

const pose=(x,y,z,a,b,c)=>matrixFromPose({x,y,z,a,b,c});
const near=(a,b)=>assert.ok(a.elements.every((value,i)=>Math.abs(value-b.elements[i])<1e-7));
const picksOf=frame=>[[0,0,0],[.1,0,0],[.04,.1,0]].map(p=>({point:new Vector3(...p).applyMatrix4(frame).toArray()}));

test('three points define a right-handed orthonormal frame with positive X and XY half-plane',()=>{
 const expected=pose(250,-310,880,34,-55,67);
 const picks=picksOf(expected);
 near(threePointFrame(...picks.map(p=>p.point)),expected);
 assert.throws(()=>threePointFrame([0,0,0],[.00001,0,0],[0,.1,0]),/0.1 mm/);
 assert.throws(()=>threePointFrame([0,0,0],[.1,0,0],[.2,0,0]),/collinear/);
 assert.throws(()=>threePointFrame([0,0,0],[.1,0,0],[.2,.00001,0]),/collinear/);
});
test('one-point orientation removes imported scale and rejects mirrored and sheared axes',()=>{
 const orientation=pose(10,20,30,30,40,50),location=[.3,.4,.5];
 const scaled=orientation.clone().scale(new Vector3(.001,.002,.003));
 const expected=rigidOrientation(orientation).setPosition(new Vector3(...location));
 near(buildWorldFrame('component',[{point:location,matrix:scaled.toArray()}],new Matrix4()),expected);
 near(buildWorldFrame('parent',[{point:location}],orientation),expected);
 near(buildWorldFrame('world',[{point:location}],orientation),new Matrix4().setPosition(...location));
 assert.throws(()=>rigidOrientation(scaled.clone().scale(new Vector3(-1,1,1))),/reflected/);
 const shear=new Matrix4().set(1,.5,0,0,0,1,0,0,0,0,1,0,0,0,0,1);
 assert.throws(()=>rigidOrientation(shear),/sheared/);
 assert.throws(()=>buildWorldFrame('three',[],orientation),/required points/);
 assert.equal(requiredFramePoints('current'),0);
});
test('tool and base construction store parent-relative XYZABC and reproduce world axes',()=>{
 const model={...GENERIC,baseMatrix:pose(700,300,150,20,-5,10).toArray()};
 const robot=createDemo(),q=[15,-55,70,10,65,20],flange=forward(q,0,model).flange;
 const local=pose(20,15,190,20,45,-35),world=flange.clone().multiply(local);
 const toolPose=ownedFramePose(buildWorldFrame('three',picksOf(world),flange),flange);
 near(frameMatrix(toolPose),local);
 robot.frames=upsertFrame(robot,'tool',{id:'tool1',name:'Geometry TCP',pose:toolPose});
 near(forward(q,toolArgument(robot,'tool1'),model).tcp,world);
 const basePose=ownedFramePose(world,rootMatrix(model));
 robot.frames=upsertFrame(robot,'base',{id:'base1',name:'Geometry Base',pose:basePose});
 near(baseWorldMatrix(robot,model,'base1'),world);
 near(buildWorldFrame('current',[],flange,world),world);
 assert.deepEqual(validateProject(robot).frames,robot.frames);
 const newQ=[35,-55,70,10,65,20];
 near(forward(newQ,toolArgument(robot,'tool1'),model).tcp,forward(newQ,0,model).flange.multiply(local));
 near(baseWorldMatrix(robot,model,'base1'),world);
});
test('XYZABC conversion at both pitch singularities preserves the constructed matrix',()=>{
 for(const b of [-90,90]){
  const world=pose(100,200,300,25,b,60);
  const values=ownedFramePose(world,new Matrix4());
  near(frameMatrix(values),world);
 }
});
