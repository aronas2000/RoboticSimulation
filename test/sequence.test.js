import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createDemo,createKukaStudy,upgradeStudyPaths,validateProject,duplicateStudy} from '../src/project.js';
import {GENERIC} from '../src/models.js';
import {createLibraryRobot,ROBOT_RESOURCES,libraryRobotModel} from '../src/library.js';
import {emptySequence,validateSequence,sequenceGraph,sequenceReference,removeStep,moveStep,ownerKey,MAX_SEQUENCE_STEPS} from '../src/sequence-model.js';
import {compileSequence,sampleSequence,sequenceStepTime} from '../src/sequence-schedule.js';

const q0=[0,-60,60,0,45,0],q1=[10,-60,60,0,45,0],q2=[20,-60,60,0,45,0];
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,a+' != '+b);
const step=(id,kind,robotId,extra={})=>({id,kind,robotId,name:id,delay:0,after:[],...extra});
const operation=(id,robotId,pathId,extra={})=>step(id,'operation',robotId,{pathId,...extra});
const path=(id,start,end)=>({id,name:id,startJoints:[...start],targets:[{id:id+'-location',name:'Move',motion:'PTP',speed:50,joints:[...end]}]});
function fixture(){
 const a=path('p1',q0,q1),b=path('p2',q1,q2),c=path('p1',q0,q2);
 const study={mechanismId:'a',paths:[a,b],libraryRobots:[{id:'b',paths:[c]}]};
 const ops=[['a',a],['a',b],['b',c]].map(([robotId,path])=>({robotId,pathId:path.id,path,model:GENERIC,toolLength:100}));
 return {study,ops};
}
const seq=(study,steps)=>validateSequence({version:1,steps},study);
function fakeCompiler(input){
 const end=input.targets[0].joints,duration=end[0]===20&&input.startJoints[0]===0?3:2;
 return {duration,solverSteps:0,startJoints:input.startJoints,segments:[{targetId:input.targets[0].id,start:0,duration,motionDuration:duration,dwellSeconds:0,samples:[input.startJoints,end],motion:'PTP',tool:input.toolLength}]};
}
test('sequence validates references by robot and path, not by path id alone',()=>{
 const {study}=fixture(),a=operation('a1','a','p2');
 assert.deepEqual(seq(study,[a]).steps,[a]);
 assert.throws(()=>seq(study,[operation('bad','b','p2')]),/missing operation/);
 assert.throws(()=>seq(study,[operation('bad','missing','p2')]),/missing robot/);
 assert.throws(()=>seq(study,[{...a,after:['bad']}]),/missing dependency/);
 assert.throws(()=>seq(study,[a,a]),/identity/);
 assert.throws(()=>seq(study,[{...a,after:['a1']}]),/dependencies/);
 assert.throws(()=>seq(study,[{...a,delay:NaN}]),/delay/);
 assert.throws(()=>seq(study,[step('wait','wait',null,{seconds:0})]),/Timed waits/);
 assert.throws(()=>seq(study,[step('sig','signal',null,{signal:'invalid name'})]),/Signal names/);
 assert.throws(()=>seq(study,Array.from({length:MAX_SEQUENCE_STEPS+1},(_,i)=>step('w'+i,'wait',null,{seconds:1}))),/Invalid sequence/);
 assert.equal(seq(study,[step('sig','signal',null,{signal:'part_ready'})]).steps[0].signal,'PART_READY');
});
test('same-lane operations serialize, independent lanes overlap and explicit dependencies delay start',()=>{
 const {study,ops}=fixture();
 const sequence=seq(study,[operation('a1','a','p1'),operation('b1','b','p1'),operation('a2','a','p2',{after:['b1'],delay:.5})]);
 const result=compileSequence(sequence,ops,{compile:fakeCompiler}),[a,b,c]=result.entries;
 near(a.start,0);near(a.end,2);near(b.start,0);near(b.end,3);near(c.start,3.5);near(c.end,5.5);near(c.blocked,1);near(result.duration,5.5);
 assert.equal(result.lanes.size,2);assert.deepEqual(result.critical,['a2','b1']);
 assert.ok(result.edges.some(e=>e.from==='a1'&&e.to==='a2'&&e.types.includes('lane')));
 assert.ok(result.edges.some(e=>e.from==='b1'&&e.to==='a2'&&e.types.includes('explicit')));
});
test('one-shot signals synchronize lanes, timed waits occupy their lane, and repeated seek is deterministic',()=>{
 const {study,ops}=fixture(),sequence=seq(study,[operation('a1','a','p1'),step('set','signal','a',{signal:'READY'}),step('await','await','b',{signal:'READY'}),operation('b1','b','p1'),step('hold','wait','a',{seconds:1}),operation('a2','a','p2')]);
 const result=compileSequence(sequence,ops,{compile:fakeCompiler}),byId=new Map(result.entries.map(e=>[e.id,e]));
 near(byId.get('set').start,2);near(byId.get('await').start,2);near(byId.get('await').blocked,2);near(byId.get('b1').start,2);near(byId.get('a2').start,3);near(result.duration,5);
 const mid=sampleSequence(result,1),later=sampleSequence(result,4);
 assert.equal(mid.robots.get('b').phase,'waiting');assert.deepEqual(mid.robots.get('b').joints,q0);
 assert.ok(mid.robots.get('a').joints[0]>0&&mid.robots.get('a').joints[0]<10);
 assert.ok(later.robots.get('b').joints[0]>0&&later.robots.get('b').joints[0]<20);
 assert.deepEqual(later.signals,['READY']);assert.deepEqual(sampleSequence(result,1),mid);
 assert.deepEqual(sampleSequence(result,5).robots.get('a').joints,q2);
 near(sequenceStepTime(result,2,1),3);near(sequenceStepTime(result,2,-1),0);
});
test('missing events, duplicate producers, explicit cycles and lane/event deadlocks are rejected',()=>{
 const {study}=fixture();
 assert.throws(()=>sequenceGraph(seq(study,[step('await','await','a',{signal:'READY'})])),e=>e.code==='missing-signal');
 assert.throws(()=>sequenceGraph(seq(study,[step('s1','signal','a',{signal:'READY'}),step('s2','signal','b',{signal:'READY'})])),e=>e.code==='duplicate-signal');
 assert.throws(()=>sequenceGraph(seq(study,[step('wait','await','a',{signal:'READY'}),step('set','signal','a',{signal:'READY'})])),e=>e.code==='cycle'&&e.stepIds.includes('wait')&&e.stepIds.includes('set'));
 assert.throws(()=>sequenceGraph(seq(study,[operation('a1','a','p1',{after:['b1']}),operation('b1','b','p1',{after:['a1']})])),e=>e.code==='cycle');
});
test('mismatched operation endpoints block a sequence instead of teleporting between poses',()=>{
 const {study,ops}=fixture(),s=seq(study,[operation('first','a','p1'),operation('repeat','a','p1')]);
 let count=0;
 assert.throws(()=>compileSequence(s,ops,{compile:i=>{count++;return fakeCompiler(i);}}),e=>e.code==='discontinuity'&&e.stepIds.join(',')==='first,repeat');
 assert.equal(count,1);
 assert.throws(()=>compileSequence(seq(study,[operation('first','a','p1')]),[]),e=>e.code==='empty-operation');
});
test('sequence schedule uses real motion compilation with existing PTP durations and dwell',()=>{
 const {study,ops}=fixture();ops[0].path.targets[0].dwellSeconds=.75;
 const result=compileSequence(seq(study,[operation('a1','a','p1'),operation('b1','b','p1')]),ops);
 const a=result.entries[0],p=result.programs.get(ownerKey('a','p1'));
 near(a.duration,p.segments[0].motionDuration+.75);
 assert.deepEqual(sampleSequence(result,a.end).robots.get('a').joints,q1);
 assert.equal(sampleSequence(result,a.end-.1).robots.get('a').phase,'dwell');
 assert.ok(result.duration>=a.duration);
});
test('step editing removes only dependencies, preserves robot paths and rejects excessive duration',()=>{
 const {study}=fixture(),s=seq(study,[step('a','wait',null,{seconds:2}),step('b','wait',null,{seconds:2,after:['a']})]),before=structuredClone(study);
 assert.deepEqual(removeStep(s,'a').steps[0].after,[]);assert.deepEqual(moveStep(s,'a',1).steps.map(s=>s.id),['b','a']);
 assert.deepEqual(study,before);
 const tooLong=seq(study,[step('a','wait',null,{seconds:86400}),step('b','wait',null,{seconds:1})]);
 assert.throws(()=>compileSequence(tooLong,[]),e=>e.code==='duration');
});
test('Study validation and Save As remap robot, operation, step and dependency identities',()=>{
 const study=upgradeStudyPaths(createKukaStudy()),resource=ROBOT_RESOURCES[0];
 const robot=createLibraryRobot(resource,[]);
 const lib=upgradeStudyPaths({...study,version:4,paths:undefined,startJoints:study.paths[0].startJoints,targets:study.paths[0].targets,libraryRobots:[robot]});
 const r=lib.libraryRobots[0],a=lib.mechanismId,p=lib.paths[0].id,b=r.id;
 lib.sequence=seq(lib,[operation('one',a,p),step('ready','signal',a,{signal:'READY'}),operation('two',b,r.paths[0].id,{after:['ready']})]);
 const valid=validateProject(lib),copy=duplicateStudy(valid,'Sequence copy'),[one,ready,two]=copy.sequence.steps;
 assert.notEqual(one.id,'one');assert.notEqual(one.robotId,a);assert.equal(one.robotId,copy.mechanismId);assert.equal(one.pathId,copy.paths[0].id);
 assert.equal(two.robotId,copy.libraryRobots[0].id);assert.equal(two.pathId,copy.libraryRobots[0].paths[0].id);assert.deepEqual(two.after,[ready.id]);
 assert.ok(sequenceReference(valid,a,p));assert.ok(sequenceReference(valid,b));assert.equal(sequenceReference(valid,'missing'),null);
 assert.throws(()=>validateProject({...valid,libraryRobots:[]}),/missing robot/);
 assert.deepEqual(validateProject(valid).sequence,valid.sequence);
});
test('dock and preview wiring retain canonical controls and avoid mutating authored robot poses',()=>{
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8'),main=readFileSync(new URL('../src/main.js',import.meta.url),'utf8'),dock=readFileSync(new URL('../src/docking-model.js',import.meta.url),'utf8');
 for(const id of ['sequence-editor','sequence-toggle','hide-sequence-panel','sequence-compile','sequence-play','sequence-stop','sequence-step-dialog','sequence-add-selected'])assert.equal([...html.matchAll(new RegExp('id="'+id+'"','g'))].length,1,id);
 const preview=main.slice(main.indexOf('function applySequencePreview('),main.indexOf('function restoreSequencePreview('));
 assert.ok(preview.includes('viewport.updateLibraryRobot({...robot,currentJoints:sample.joints}'));
 assert.ok(!preview.includes('robot.currentJoints='));
 assert.ok(main.includes('sequenceWorkspace?.stopPreview();'));
 assert.match(dock,/sequence:\{title:'Sequence Editor'/);
});

test('small solved endpoint roundoff is tolerated but larger pose discontinuity is rejected',()=>{
 const {study,ops}=fixture(),s=seq(study,[operation('one','a','p1'),operation('two','a','p2')]);
 ops[1].path.startJoints[0]=10.03;
 assert.doesNotThrow(()=>compileSequence(s,ops,{compile:fakeCompiler}));
 ops[1].path.startJoints[0]=10.1;
 assert.throws(()=>compileSequence(s,ops,{compile:fakeCompiler}),e=>e.code==='discontinuity');
});
