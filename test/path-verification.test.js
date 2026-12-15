import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemo} from '../src/project.js';
import {GENERIC,KR60HA} from '../src/models.js';
import {forward,matrixFromPose} from '../src/robot.js';
import {verifyPath,singularityMetric,verificationFingerprint} from '../src/path-verification.js';
import {compileProgram} from '../src/motion.js';

const target=(id,joints,motion='PTP')=>({id,name:id,motion,speed:motion==='LIN'?150:30,joints:[...joints]});
test('verification is read-only and identifies the taught location and inbound segment',()=>{
 const input=createDemo();
 const before=structuredClone(input),result=verifyPath(input);
 assert.deepEqual(input,before);
 assert.equal(result.totalSegments,8);
 assert.equal(result.locations.length,8);
 assert.equal(result.counts.error,0);
 assert.ok(result.analysisSamples>8);
 assert.ok(result.locations.every(row=>row.locationReachable&&row.segmentChecked));
});
test('invalid start and joint-limit targets are errors and subsequent segments cannot be marked end-to-end pass',()=>{
 const p=createDemo();p.startJoints[0]=999;
 const bad=[...GENERIC.home];bad[1]=999;
 p.targets=[target('invalid',bad),target('valid',GENERIC.home),target('later',[10,-70,80,0,80,0])];
 const r=verifyPath(p);
 assert.equal(r.status,'error');
 assert.ok(r.start.issues.some(i=>i.code==='joint-limit'));
 assert.equal(r.locations[0].locationReachable,false);
 assert.equal(r.locations[1].status,'incomplete');
 assert.equal(r.locations[2].status,'incomplete');
 assert.ok(r.locations[2].segmentChecked);
 assert.equal(r.verifiedSegments,0);
});
test('near limits are warnings, exact wrist singularity is detected, and rigid placement preserves ratio',()=>{
 const q=[0,-60,60,20,0,10];
 const metric=singularityMetric(GENERIC,q,160);
 assert.ok(metric.ratio<.0001);
 const placed={...GENERIC,baseMatrix:matrixFromPose({x:1000,y:200,z:300,a:40,b:10,c:15}).toArray()};
 assert.ok(Math.abs(singularityMetric(placed,q,160).ratio-metric.ratio)<1e-6);
 assert.ok(singularityMetric(KR60HA,KR60HA.home,160).ratio<.0001);
 const p=createDemo();p.startJoints=[...GENERIC.home];p.targets=[target('near',[169,-70,80,0,80,0]),target('wrist',q)];
 const r=verifyPath(p);
 assert.ok(r.locations[0].issues.some(i=>i.code==='near-joint-limit'));
 assert.ok(r.locations[1].issues.some(i=>i.code==='singularity'));
 assert.equal(r.counts.error,0);
});
test('unresolved LIN reports its target and failed fraction, then checks subsequent moves independently',()=>{
 const p=createDemo();p.startJoints=[-90,-60,60,0,90,0];
 p.targets=[target('cross',[90,-60,60,0,90,0],'LIN'),target('next',[80,-60,60,0,90,0])];
 const r=verifyPath(p);
 assert.equal(r.locations[0].status,'error');
 const error=r.locations[0].issues.find(i=>['lin-unresolved','joint-discontinuity'].includes(i.code));
 assert.ok(error.fraction>0&&error.fraction<=1);
 assert.equal(r.locations[1].status,'incomplete');
 assert.ok(r.locations[1].segmentChecked);
 assert.equal(r.independentSegments,1);
});
test('equivalent TCP but different taught joint turns is not a verified LIN endpoint',()=>{
 const p=createDemo();p.startJoints=[0,-70,80,0,80,-170];
 p.targets=[target('different-turn',[0,-70,80,0,80,190],'LIN')];
 assert.ok(forward(p.startJoints).position.distanceTo(forward(p.targets[0].joints).position)<1e-9);
 const r=verifyPath(p);
 assert.equal(r.status,'error');
 assert.ok(r.locations[0].issues.some(i=>i.code==='endpoint-configuration'));
});
test('budget exhaustion is incomplete rather than a false pass',()=>{
 const p=createDemo();p.targets=p.targets.slice(0,2);
 const r=verifyPath(p,{maxAnalysisSamples:1});
 assert.equal(r.status,'incomplete');
 assert.ok(r.locations.every(row=>row.issues.some(i=>i.code==='sampling-limit')));
 const lin=createDemo();lin.startJoints=[...GENERIC.home];lin.targets=[target('line',[5,-70,80,0,80,0],'LIN')];
 assert.throws(()=>compileProgram(lin,{maxSolverSteps:0}),e=>e.code==='sampling-limit');
 assert.equal(verifyPath(lin,{maxSolverSteps:0}).status,'incomplete');
});
test('verification fingerprints ignore live jogging but invalidate edits, frames and model placement',()=>{
 const p=createDemo(),key=verificationFingerprint(p);
 p.currentJoints[0]+=1;assert.equal(verificationFingerprint(p),key);
 p.frames={tools:[],bases:[],activeToolId:'default-tool',activeBaseId:'world'};assert.equal(verificationFingerprint(p),key);
 p.frames.tools.push({id:'probe',name:'Probe',pose:[20,0,160,0,0,0]});assert.notEqual(verificationFingerprint(p),key);
 const framed=verificationFingerprint(p);p.targets[0].toolId='probe';assert.notEqual(verificationFingerprint(p),framed);
 p.targets[0].toolId='missing';assert.ok(verifyPath(p).locations[0].issues.some(i=>i.code==='frame-or-pose'));
});
