import test from 'node:test';
import assert from 'node:assert/strict';
import { selectLocations, selectedLocations, moveLocations, reverseLocations, insertionIndex, copyLocations, batchLocations, transformLocations, CommandHistory } from '../src/path-editing.js';

const make = () => ['a','b','c','d','e'].map((id,i) => ({id, name: id, motion: i % 2 ? 'LIN' : 'PTP', speed: i % 2 ? 150 : 30, joints: [i,0,0,0,0,0]}));
const ids = targets => targets.map(target => target.id);

test('plain, toggle, range and combined range selection use stable ordered IDs', () => {
 const t = make();
 let state = selectLocations(t, [], null, 'b');
 assert.deepEqual(state, {ids:['b'],anchor:'b',primary:'b'});
 state = selectLocations(t, state.ids, state.anchor, 'd', {range:true});
 assert.deepEqual(state.ids,['b','c','d']);
 state = selectLocations(t, state.ids, state.anchor, 'c', {toggle:true});
 assert.deepEqual(state.ids,['b','d']);
 state = selectLocations(t, state.ids, state.anchor, 'e', {toggle:true,range:true});
 assert.deepEqual(state.ids,['b','c','d','e']);
 assert.deepEqual(selectLocations(t,['a'],'a','a',{toggle:true}).ids,[]);
});

test('move groups without swapping selected locations or crossing boundaries', () => {
 const t = make();
 assert.deepEqual(ids(moveLocations(t,['b','c','e'],-1)),['b','c','a','e','d']);
 assert.deepEqual(ids(moveLocations(t,['a','c','d'],1)),['b','a','e','c','d']);
 assert.deepEqual(ids(moveLocations(t,['a','b'],-1)),ids(t));
 assert.deepEqual(ids(moveLocations(t,['d','e'],1)),ids(t));
 assert.deepEqual(ids(t),['a','b','c','d','e']);
});

test('reverse preserves unselected slots; copies have fresh IDs and independent joints', () => {
 const t = make();
 assert.deepEqual(ids(reverseLocations(t,['a','c','e'])),['e','b','c','d','a']);
 assert.equal(insertionIndex(t,['b','d'],true),1);
 assert.equal(insertionIndex(t,['b','d']),4);
 assert.equal(insertionIndex(t,[]),5);
 let n=0;
 const copies = copyLocations(selectedLocations(t,['d','b']),()=> 'new'+ ++n);
 assert.deepEqual(ids(copies),['new1','new2']);
 copies[0].joints[0]=99;
 assert.equal(t[1].joints[0],1);
});

test('batch edit rejects mixed units and invalid speeds without modifying originals', () => {
 const t = make();
 assert.throws(()=>batchLocations(t,['a','b'],{speed:50}),/common motion/);
 assert.throws(()=>batchLocations(t,['a','b'],{motion:'PTP',speed:101}),/speed/);
 const next = batchLocations(t,['a','b'],{motion:'LIN'});
 assert.deepEqual(next.slice(0,2).map(x=>[x.motion,x.speed]),[['LIN',150],['LIN',150]]);
 assert.equal(t[0].motion,'PTP');
 assert.equal(next[2],t[2]);
 assert.equal(batchLocations(t,['b'],{speed:500})[1].speed,500);
});

test('relative offsets are atomic when any selected location has no IK solution', () => {
 const t=make();
 assert.throws(()=>transformLocations(t,['a','b'],target=>target.id==='b'?null:[99,0,0,0,0,0]),/No locations were changed/);
 assert.equal(t[0].joints[0],0);
 const next=transformLocations(t,['a','b'],target=>target.joints.map(q=>q+1));
 assert.deepEqual(next[0].joints,[1,1,1,1,1,1]);
 assert.equal(next[2],t[2]);
});

test('history isolates snapshots, supports undo/redo, invalidates redo after edits and resets', () => {
 const h = new CommandHistory(2);
 const before={robotId:'robot-a',pathId:'path',paths:[{targets:make()}],selectedIds:['a']};
 const after=structuredClone(before);
 after.paths[0].targets.pop();
 h.record('delete',before,after);
 after.paths[0].targets.length=0;
 let restored;
 assert.equal(h.undoLabel,'delete');
 assert.throws(()=>h.undo(()=>{throw Error('restore failed');}));
 assert.equal(h.undoLabel,'delete');
 h.undo(state=>restored=state);
 assert.equal(restored.paths[0].targets.length,5);
 assert.equal(h.redoLabel,'delete');
 h.redo(state=>restored=state);
 assert.equal(restored.paths[0].targets.length,4);
 h.undo(()=>{});
 h.record('replace',before,after);
 assert.equal(h.redoLabel,undefined);
 assert.equal(h.record('noop',before,before),false);
 h.clear();
 assert.equal(h.undoLabel,undefined);
});
