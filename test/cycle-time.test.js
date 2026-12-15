import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemo,validateProject} from '../src/project.js';
import {compileProgram,sampleProgram,traceProgram} from '../src/motion.js';
import {axisDuration,progressTime} from '../src/timing.js';
import {cycleTimeReport,playbackBoundaries,stepTime,selectedPlaybackRange,contiguousPlaybackRange,jointSeries,cycleTimeCSV,samplePlayback} from '../src/cycle-time.js';
import {exportKRL} from '../src/krl.js';

const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,a+' != '+b);
const single=()=>{
 const p=createDemo();p.targets=[{id:'move',name:'Move',motion:'PTP',speed:100,joints:[60,...p.startJoints.slice(1)]}];return p;
};
test('timing follows cubic rest-to-rest velocity and acceleration constraints',()=>{
 const p=single(),fast=compileProgram(p);
 near(fast.duration,axisDuration(60,100,200));
 p.targets[0].accelerationPct=10;
 const slow=compileProgram(p);
 assert.ok(slow.duration>fast.duration);
 const s=slow.segments[0],mid=sampleProgram(slow,s.motionDuration/2);
 near(mid.joints[0],30);
 assert.ok(Math.abs(mid.velocities[0])<=100);
 near(sampleProgram(slow,0).velocities[0],0);
 near(sampleProgram(slow,slow.duration).velocities[0],0);
 const t=progressTime(s,.2);
 near(sampleProgram(slow,t).progress,.2);
});
test('dwell holds arrival pose, has zero velocity and contributes exact elapsed time',()=>{
 const p=single(),baseline=compileProgram(p);
 p.targets[0].dwellSeconds=3.25;
 const program=compileProgram(p),s=program.segments[0];
 near(program.duration,baseline.duration+3.25);
 const state=sampleProgram(program,s.motionDuration+1);
 assert.equal(state.phase,'dwell');assert.deepEqual(state.joints,p.targets[0].joints);assert.ok(state.velocities.every(v=>v===0));
 const r=cycleTimeReport(program,p.targets);
 near(r.movement,baseline.duration);near(r.dwell,3.25);near(r.total,r.movement+r.dwell);
 assert.deepEqual(traceProgram(program,p.toolLength).map(line=>line.at(-1).toArray()),traceProgram(baseline,p.toolLength).map(line=>line.at(-1).toArray()));
 assert.match(exportKRL(p).source,/WAIT SEC 3\.25/);
});
test('step boundaries, selected location playback ranges, graph and CSV agree with timing',()=>{
 const p=single();p.targets[0].dwellSeconds=2;
 p.targets.push({...p.targets[0],id:'next',name:'=unsafe',dwellSeconds:0,joints:[30,...p.startJoints.slice(1)]});
 const program=compileProgram(p),s=program.segments[0],next=program.segments[1];
 const bounds=playbackBoundaries(program);
 assert.deepEqual(bounds,[0,s.motionDuration,s.duration,program.duration]);
 near(stepTime(program,0,1),s.motionDuration);
 near(stepTime(program,s.duration,-1),s.motionDuration);
 assert.deepEqual(selectedPlaybackRange(program,'next'),{start:next.start,end:program.duration});
 const series=jointSeries(program,0);
 assert.equal(series[0].time,0);near(series.at(-1).time,program.duration);
 assert.ok(series.some(point=>point.time===s.duration&&point.velocity===0));
 const csv=cycleTimeCSV(cycleTimeReport(program,p.targets),'Path');
 assert.ok(csv.includes("\"'=unsafe\""));
});
test('legacy documents remain identical and invalid timing data are rejected',()=>{
 const p=createDemo();assert.deepEqual(validateProject(p),p);
 p.targets[0].accelerationPct=45;p.targets[0].dwellSeconds=2.5;
 assert.deepEqual(validateProject(p).targets[0],p.targets[0]);
 for(const [field,value] of [['accelerationPct',0],['accelerationPct',101],['dwellSeconds',-1],['dwellSeconds',3601],['dwellSeconds','2']]){
  const invalid=structuredClone(p);invalid.targets[0][field]=value;assert.throws(()=>validateProject(invalid));
 }
 assert.match(exportKRL(p).source,/Simulation ramp: 45\.000%/);
});

test('selected playback retains its own endpoint identity rather than the following segment',()=>{
 const p=single();
 p.targets.push({...p.targets[0],id:'second',name:'Second',joints:[30,...p.startJoints.slice(1)]});
 const program=compileProgram(p),range=selectedPlaybackRange(program,'move');
 assert.equal(sampleProgram(program,range.end).targetId,'second');
 const end=samplePlayback(program,range.end,range);
 assert.equal(end.targetId,'move');
 assert.deepEqual(end.joints,p.targets[0].joints);
 assert.ok(end.velocities.every(v=>v===0));
});

test('selected range playback includes all inbound moves and dwell and clamps to its own endpoints',()=>{
 const p=single();
 for(const [id,angle,dwell] of [['second',30,1.25],['third',-20,2],['fourth',10,0]])p.targets.push({...p.targets[0],id,name:id,joints:[angle,...p.startJoints.slice(1)],dwellSeconds:dwell});
 const program=compileProgram(p),second=program.segments[1],third=program.segments[2];
 const range=contiguousPlaybackRange(program,['third','second']);
 assert.deepEqual(range,{start:second.start,end:third.start+third.duration});
 assert.equal(contiguousPlaybackRange(program,['move','third']),null);
 assert.equal(contiguousPlaybackRange(program,['missing']),null);
 assert.equal(contiguousPlaybackRange(program,[]),null);
 assert.deepEqual(contiguousPlaybackRange(program,['second']),selectedPlaybackRange(program,'second'));
 assert.equal(samplePlayback(program,-1,range).targetId,'second');
 const end=samplePlayback(program,program.duration+1,range);
 assert.equal(end.targetId,'third');assert.deepEqual(end.joints,p.targets[2].joints);assert.equal(end.phase,'dwell');
 assert.equal(stepTime(program,range.start,-1,range),range.start);
 assert.equal(stepTime(program,range.end,1,range),range.end);
 assert.equal(stepTime(program,third.start+third.motionDuration,1,range),range.end);
});
