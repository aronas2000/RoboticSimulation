import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemo,createKukaStudy,validateProject} from '../src/project.js';
import {definition} from '../src/models.js';
import {compileProgram,sampleSegment,traceProgram} from '../src/motion.js';
import {frameOptions,locationAssignment} from '../src/frames.js';
import {PATH_COLUMNS,COLUMN_PRESETS,normalizePathColumns,visibleColumns,pathKey,gridRowKey,resolveLoadedPaths,MAX_LOADED_PATHS,targetCellValues,editPathCells,singleCellPatches,parseCellTSV,formatCellTSV,cellPastePatches,closestTracePoint,pickedPathLocation} from '../src/path-editor-model.js';

test('column presets and preferences protect fixed identity columns and recover invalid preferences',()=>{
 const p=normalizePathColumns({visible:['speed','speed','unknown'],order:['speed','index','bad','name','motion'],widths:{index:2,speed:1000,name:NaN}});
 assert.deepEqual(visibleColumns(p).map(c=>c.id),['index','name','speed']);
 assert.equal(p.widths.index,40);assert.equal(p.widths.speed,600);
 assert.equal(new Set(p.order).size,PATH_COLUMNS.length);assert.equal(p.order[0],'index');assert.equal(p.order[1],'name');
 assert.deepEqual(normalizePathColumns(null).visible,COLUMN_PRESETS.Programming);
});
test('loaded operation identities retain distinct owners, remove stale entries and keep current at the limit',()=>{
 const a={robotId:'A',pathId:'legacy-path'},b={robotId:'B',pathId:'legacy-path'};
 assert.notEqual(pathKey(a),pathKey(b));assert.notEqual(gridRowKey({...a,locationId:'target'}),gridRowKey({...b,locationId:'target'}));
 assert.deepEqual(resolveLoadedPaths([a,a,{robotId:'deleted',pathId:'x'}],[a,b],b),[a,b]);
 const owners=Array.from({length:MAX_LOADED_PATHS+2},(_,i)=>({robotId:'robot',pathId:String(i)}));
 const loaded=resolveLoadedPaths(owners.slice(0,MAX_LOADED_PATHS),owners,owners.at(-1));
 assert.equal(loaded.length,MAX_LOADED_PATHS);assert.deepEqual(loaded.at(-1),owners.at(-1));
});
test('multi-row parameter edits are atomic and preserve owner frames and original data',()=>{
 const p=createKukaStudy(),model=definition(p),original=structuredClone(p.targets),ids=p.targets.slice(0,2).map(t=>t.id);
 const patches=singleCellPatches(p.targets,ids,ids[0],'speed','55');
 const edited=editPathCells(p,model,p.targets,patches);
 assert.deepEqual(edited.slice(0,2).map(t=>t.speed),[55,55]);assert.deepEqual(p.targets,original);
 assert.deepEqual(edited[0].joints,original[0].joints);assert.equal(edited[2],p.targets[2]);
 assert.throws(()=>editPathCells(p,model,p.targets,[{id:ids[0],values:{speed:20}},{id:ids[1],values:{accelerationPct:101}}]),/Acceleration/);
 assert.throws(()=>editPathCells(p,model,p.targets,[{id:ids[0],values:{baseId:'not-a-frame'}}]),/Unknown base frame/);
 assert.throws(()=>editPathCells(p,model,p.targets,[{id:ids[0],values:{verification:'Pass'}}]),/read-only/);
 assert.throws(()=>editPathCells(p,model,p.targets,[{id:ids[0],values:{name:''}}]),/Location names/);
 assert.deepEqual(p.targets,original);
 const changed=editPathCells(p,model,p.targets,[{id:ids[0],values:{toolId:'Default TCP',baseId:'WORLD',dwellSeconds:'0.5',accelerationPct:40}}]);
 assert.deepEqual(changed[0].joints,original[0].joints);assert.equal(changed[0].baseId,frameOptions(p,'base').find(f=>f.name==='WORLD').id);
 assert.equal(changed[0].dwellSeconds,.5);assert.equal(changed[0].accelerationPct,40);
 assert.doesNotThrow(()=>validateProject({...p,targets:changed}));
});
test('cell editing enforces motion-dependent speeds, clears old approximation, and does not bulk rename',()=>{
 const p=createKukaStudy(),model=definition(p),a={...p.targets[0],olp:{approximation:5,status:2,turn:1}},b={...p.targets[1],motion:'LIN',speed:120};
 const targets=[a,b],ids=targets.map(t=>t.id);
 assert.throws(()=>singleCellPatches(targets,ids,a.id,'speed',60),/common motion/);
 assert.equal(singleCellPatches(targets,ids,a.id,'name','Renamed').length,1);
 const next=editPathCells(p,model,targets,[{id:a.id,values:{motion:'LIN',speed:200}}]);
 assert.equal(next[0].motion,'LIN');assert.equal(next[0].speed,200);assert.equal(next[0].olp.approximation,undefined);
 assert.equal(a.olp.approximation,5);assert.equal(next[0].olp.status,2);
});
test('Cartesian cell edits solve in assigned base, clear stale manual S/T and reject unreachable values atomically',()=>{
 const p=createKukaStudy(),model=definition(p),target={...p.targets[0],olp:{status:2,turn:1,actions:[{kind:'out',channel:1,value:true}]}};
 const original=structuredClone(target),values=targetCellValues(p,model,target);
 const changed=editPathCells(p,model,[target],[{id:target.id,values:{x:values.x,y:values.y,z:values.z}}]);
 assert.ok(changed[0].joints.every(Number.isFinite));assert.equal(changed[0].olp.status,undefined);assert.equal(changed[0].olp.turn,undefined);
 assert.deepEqual(changed[0].olp.actions,target.olp.actions);
 assert.throws(()=>editPathCells(p,model,[target],[{id:target.id,values:{x:999999}}],{solve:()=>({ok:false})}),/inverse kinematic/);
 assert.throws(()=>editPathCells(p,model,[target],[{id:target.id,values:{x:values.x}}],{solve:()=>({ok:true,joints:[1e10,...target.joints.slice(1)]})}),/joint values/);
 assert.deepEqual(target,original);
});
test('rectangular TSV paste is bounded, quote-aware and cannot cross read-only or missing cells',()=>{
 const rows=[['A\tB','Quoted "name"'],['line\n2','']];
 assert.deepEqual(parseCellTSV(formatCellTSV(rows)),rows);
 assert.deepEqual(parseCellTSV('PTP\t25\r\nLIN\t100\r\n'),[['PTP','25'],['LIN','100']]);
 assert.throws(()=>parseCellTSV('a\tb\nc'),/rectangular/);
 assert.throws(()=>parseCellTSV('"bad'),/Unclosed/);
 const p=createKukaStudy(),a=p.targets[0],columns=['name','motion','speed','verification'];
 const patches=cellPastePatches(p.targets,columns,a.id,'motion','PTP\t25\nLIN\t100');
 assert.equal(patches[1].id,p.targets[1].id);assert.deepEqual(patches[1].values,{motion:'LIN',speed:'100'});
 assert.throws(()=>cellPastePatches(p.targets,columns,a.id,'speed','25\tpass'),/read-only/);
 assert.throws(()=>cellPastePatches(p.targets,columns,p.targets.at(-1).id,'motion','PTP\nLIN'),/does not fit/);
 const next=editPathCells(p,definition(p),p.targets,patches);
 assert.equal(next[0].speed,25);assert.equal(next[1].motion,'LIN');assert.equal(next[1].speed,100);
});
test('path pick selects the nearest projected trace, interpolates perspective depth and rejects misses',()=>{
 const traces=[[{x:0,y:0,w:1},{x:10,y:0,w:2}],[{x:0,y:20,w:1},{x:10,y:20,w:1}]];
 const hit=closestTracePoint(traces,v=>v,{x:5,y:1},3);
 assert.equal(hit.segmentIndex,0);assert.ok(Math.abs(hit.fraction-1/3)<1e-9);
 assert.equal(closestTracePoint(traces,v=>v,{x:5,y:10},3),null);
 assert.equal(closestTracePoint(traces,()=>null,{x:5,y:1}),null);
});
test('inserting a via location samples the original inbound trajectory without duplicating dwell or KRL instructions',()=>{
 const p=createKukaStudy();p.targets=p.targets.slice(0,2);p.targets[1].dwellSeconds=2;p.targets[1].accelerationPct=45;p.targets[1].olp={approximation:10,status:2,turn:1,actions:[{kind:'out',channel:1,value:true}]};
 const program=compileProgram(p),segment=program.segments[1],hit={segmentIndex:1,fraction:.4};
 const {index,location}=pickedPathLocation(program,p.targets,hit,'via');
 assert.equal(index,1);assert.equal(location.id,'via');assert.equal(location.motion,p.targets[1].motion);assert.equal(location.speed,p.targets[1].speed);
 assert.deepEqual(location.joints,sampleSegment(segment,segment.start+.4*segment.motionDuration).joints);
 assert.deepEqual(locationAssignment(location),locationAssignment(p.targets[1]));
 assert.equal(location.dwellSeconds,undefined);assert.equal(location.olp,undefined);assert.equal(location.accelerationPct,45);
 const next=[...p.targets];next.splice(index,0,location);assert.doesNotThrow(()=>compileProgram({...p,targets:next}));assert.equal(next[2].dwellSeconds,2);
 assert.throws(()=>pickedPathLocation(program,p.targets,{segmentIndex:1,fraction:2}),/Pick a point/);
});
