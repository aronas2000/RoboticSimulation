import test from 'node:test';
import assert from 'node:assert/strict';
import {selectionKey,uniqueSelection,updateSceneSelection,selectionRectangle,rectangleMatches,pointerAction,normalizeViewerPreferences,containsTarget,displayAllowed,displayChanges} from '../src/viewer-interactions.js';
test('semantic selections preserve instance and path ownership',()=>{
 const a={kind:'robot',id:'a'},b={kind:'robot',id:'b'},link={...a,link:1};
 assert.equal(uniqueSelection([a,{...a,reference:{local:[0,0,0]}},b]).length,2);
 assert.deepEqual(updateSceneSelection([a],[b],{toggle:true}),[a,b]);
 assert.deepEqual(updateSceneSelection([a,b],[a],{toggle:true}),[b]);
 assert.deepEqual(updateSceneSelection([a],[link],{add:true}),[a,link]);
 assert.notEqual(selectionKey({kind:'location',id:'t',robotId:'r',pathId:'p'}),selectionKey({kind:'location',id:'t',robotId:'r',pathId:'q'}));
});
test('directional rectangle and mouse profiles are deterministic',()=>{
 const a={x:0,y:0},b={x:10,y:10},outside={left:8,right:12,top:5,bottom:9};
 assert.equal(rectangleMatches(outside,selectionRectangle(a,b)),false);
 assert.equal(rectangleMatches(outside,selectionRectangle(b,a)),true);
 assert.equal(pointerAction('select','ps',0),'box-select');
 assert.equal(pointerAction('select','orbit',0),'orbit-select');
 assert.equal(pointerAction('select','orbit',0,{ctrlKey:true}),'box-select');
 assert.equal(pointerAction('select','ps',1),'rotate');
 assert.equal(pointerAction('select','ps',1,{shiftKey:true}),'pan');
 assert.equal(pointerAction('select','ps',1,{ctrlKey:true}),'zoom');
 assert.equal(pointerAction('select','ps',2),'context-pan');
 assert.equal(pointerAction('pan','ps',0),'pan');
 assert.equal(pointerAction('select','ps',0,{},'touch'),'orbit-select');
});
test('temporary blanking supports nested identities without affecting unrelated instances',()=>{
 const a={kind:'asset',id:'x',path:''},child={...a,path:'0/1'},other={...a,id:'y',path:'0/1'};
 assert.ok(containsTarget(a,child));assert.ok(!containsTarget(a,other));
 let state=displayChanges([],null,[child],'only');
 assert.equal(displayAllowed(child,state.blanked,state.isolated),true);
 assert.equal(displayAllowed(other,state.blanked,state.isolated),false);
 state=displayChanges(state.blanked,state.isolated,[other],'display');
 assert.equal(displayAllowed(other,state.blanked,state.isolated),true);
 state=displayChanges(state.blanked,state.isolated,[child],'toggle',()=>true);
 assert.equal(displayAllowed(child,state.blanked,state.isolated),false);
 assert.deepEqual(displayChanges(state.blanked,state.isolated,[],'all'),{blanked:[],isolated:null});
});
test('viewer settings recover from malformed or outdated preferences',()=>{
 const p=normalizeViewerPreferences({profile:'bad',projection:'bad',filters:['robot','robot','unsupported'],selectionColor:'invalid',toolbar:{x:2,y:-1}});
 assert.equal(p.profile,'ps');assert.equal(p.projection,'perspective');assert.deepEqual(p.filters,['robot']);assert.equal(p.selectionColor,'#ff5500');
 assert.deepEqual(p.toolbar,{x:1,y:0});assert.deepEqual(normalizeViewerPreferences({filters:[]}).filters,[]);
 assert.equal(normalizeViewerPreferences(null).filters.length,4);
});
