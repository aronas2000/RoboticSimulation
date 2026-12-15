import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {EngineeringContext,normalizeContext,sameOwner,SimulationRouter,normalizeRate} from '../src/engineering-context.js';
import {COMMAND_BY_ID,RIBBON_TABS,shortcutCommand} from '../src/command-catalog.js';
const owner={robotId:'r1',pathId:'p1'};
const input={studyId:'study',workspace:true,activeRobotId:'r1',currentOperation:owner,currentOperationName:'Pick',locationIds:['l1','l2','l1'],primaryLocation:'l2',objects:[{kind:'asset',id:'a'}],simulation:{scope:'operation',targetId:'l1'}};
test('immutable context deduplicates owned locations and separates selection kinds',()=>{
 const c=normalizeContext(input);assert.deepEqual(c.selection,{kind:'locations',locationIds:['l1','l2'],objects:[],primaryLocation:'l2'});assert.ok(Object.isFrozen(c)&&Object.isFrozen(c.selection.locationIds)&&Object.isFrozen(c.currentOperation));assert.throws(()=>c.selection.locationIds.push('bad'),TypeError);assert.deepEqual(input.locationIds,['l1','l2','l1']);
});
test('ownership uses both robot and path and rejects stale operation',()=>{
 assert.ok(sameOwner(owner,{...owner,locationId:'loc'}));assert.equal(sameOwner(owner,{robotId:'r2',pathId:'p1'}),false);assert.equal(sameOwner(null,owner),false);
 const c=normalizeContext({...input,activeRobotId:'r2'});assert.equal(c.currentOperation,null);assert.equal(c.selection.kind,'objects');
});
test('object selection deduplicates normalized identities and preserves links',()=>{
 const c=normalizeContext({...input,locationIds:[],objects:[{kind:'robot',id:'r',link:0},{kind:'robot',id:'r',link:0,extra:true},{kind:'robot',id:'r',link:1},{kind:'asset',id:'a',path:'0/1'},null]});assert.equal(c.selection.objects.length,3);assert.equal(c.selection.primaryLocation,null);assert.ok(Object.isFrozen(c.selection.objects[0]));
});
test('unchanged context does not notify and subscribers can unsubscribe',()=>{
 let state={...input};const ctx=new EngineeringContext(()=>state),seen=[];const unsub=ctx.subscribe(c=>seen.push(c));ctx.publish();ctx.publish();assert.equal(seen.length,1);state={...state,primaryLocation:'l1'};ctx.publish();assert.equal(seen.length,2);unsub();state={...state,locationIds:[]};ctx.publish();assert.equal(seen.length,2);
});
test('active accessor returns independent selection and suppresses path cursor in sequence scope',()=>{
 let state={...input};const ctx=new EngineeringContext(()=>state),a=ctx.active();a.locationIds.clear();assert.equal(ctx.active().locationIds.size,2);assert.equal(a.activeTarget,'l1');state={...state,simulation:{scope:'sequence',targetId:'l2'}};assert.equal(ctx.active().activeTarget,null);
});
function fixture(){
 const calls=[],states={operation:{available:true,duration:12,start:2,end:9,time:4,playing:true},sequence:{available:true,duration:25,time:0,previewing:false}};
 const engines=Object.fromEntries(Object.keys(states).map(k=>[k,{read:()=>states[k],stop:()=>{calls.push([k,'stop']);states[k].playing=false;states[k].previewing=false;},reset:()=>calls.push([k,'reset']),toggle:()=>{calls.push([k,'toggle']);states[k].playing=!states[k].playing;},seek:t=>{calls.push([k,'seek',t]);states[k].time=t;},step:d=>calls.push([k,'step',d]),setRate:r=>calls.push([k,'rate',r])}]));
 let allowed=true;const router=new SimulationRouter(engines,{canControl:()=>allowed});return {router,calls,states,block:()=>{allowed=false;}};
}
test('scope switches stop old engine and route only to selected engine',()=>{
 const {router,calls}=fixture();router.select('sequence');router.select('sequence');router.invoke('toggle');router.invoke('step',1);router.invoke('stop');assert.deepEqual(calls,[['operation','stop'],['sequence','toggle'],['sequence','step',1],['sequence','reset']]);router.reset();assert.equal(router.scope,'operation');assert.deepEqual(calls.at(-1),['sequence','stop']);assert.throws(()=>router.select('invalid'),/Unknown simulation scope/);
});
test('selected ranges clamp seeks and invalid or blocked commands cannot run',()=>{
 const {router,calls,states,block}=fixture();router.invoke('seek',-1);router.invoke('seek',100);assert.deepEqual(calls,[['operation','seek',2],['operation','seek',9]]);assert.equal(router.invoke('seek',NaN),false);assert.equal(router.invoke('step',0),false);states.operation.available=false;assert.equal(router.invoke('toggle'),false);states.operation.available=true;states.operation.reason='guard';assert.equal(router.invoke('toggle'),false);states.operation.reason='';block();assert.equal(router.invoke('stop'),false);
});
test('speed synchronizes, invalid rate falls back and time is finite',()=>{
 const {router,calls,states}=fixture();router.setRate('0.25');assert.equal(router.snapshot().rate,.25);assert.deepEqual(calls,[['operation','rate',.25],['sequence','rate',.25]]);router.setRate(3);assert.equal(router.rate,1);assert.equal(normalizeRate(4),4);states.operation.duration=NaN;assert.equal(router.snapshot().duration,0);assert.equal(router.snapshot().available,false);
});
test('global toolbar has unique canonical targets and Space routes to scope',()=>{
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8'),main=readFileSync(new URL('../src/main.js',import.meta.url),'utf8'),css=readFileSync(new URL('../src/engineering-context.css',import.meta.url),'utf8');
 for(const id of ['context-play','context-stop','context-prev','context-next','context-build']){assert.ok(COMMAND_BY_ID.has(id));assert.equal([...html.matchAll(new RegExp('id="'+id+'"','g'))].length,1);assert.ok(RIBBON_TABS.find(t=>t.key==='simulation').groups.some(([,ids])=>ids.includes(id)));}
 assert.equal(shortcutCommand({key:' ',code:'Space'}),'context-play');assert.ok(main.includes('new SimulationRouter('));assert.ok(main.includes('new EngineeringContext('));assert.ok(main.includes('engineeringContext?.active()'));assert.match(css,/grid-template-rows:30px 60px auto minmax\(0,1fr\) 24px/);
});
test('location actions carry ownership and sequence preview is independent of dock visibility',()=>{
 const main=readFileSync(new URL('../src/main.js',import.meta.url),'utf8'),path=readFileSync(new URL('../src/path-editor-workspace.js',import.meta.url),'utf8'),sequence=readFileSync(new URL('../src/sequence-workspace.js',import.meta.url),'utf8');
 assert.match(main,/if\(!sameOwner\(owner,locationOwner\(\)\)\)selectRobot\(robot,undefined,path.id\)/);assert.match(path,/this.goTo\(row.target.id,row.owner\)/);assert.ok(sequence.includes('#engineering-context-bar'));assert.ok(!sequence.includes("$('sequence-editor').closest('[hidden]')"));assert.ok(main.includes('Visual preview · not coordinated collision verified'));
});
