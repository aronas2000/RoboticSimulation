import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyTreeLayout,availableTreeRefs,treeRefKey,folderOf,editTreeLayout,moveTreeRefs,validateTreeLayout,pruneTreeLayout,remapTreeLayout,reorderTreeLocations} from '../src/tree-layout.js';
import {groupTree} from '../src/tree-viewers.js';
const study={mechanismId:'local',paths:[{id:'p'}],libraryRobots:[{id:'a',paths:[{id:'p'},{id:'q'}]},{id:'b',paths:[{id:'p'}]}],geometry:[{id:'fixture'},{id:'tool',attachment:{robotId:'a'}}]};
const a={kind:'robot',id:'a'},b={kind:'robot',id:'b'},fixture={kind:'asset',id:'fixture'},attached={kind:'asset',id:'tool'},pa={kind:'path',robotId:'a',id:'p'},pb={kind:'path',robotId:'b',id:'p'};
const folder=id=>({kind:'folder',id});
function create(layout,tree,id,name,parent=null){return editTreeLayout(layout,study,tree,'create',{id,name,folderId:parent});}
function move(layout,tree,ref,folderId){return editTreeLayout(layout,study,tree,'move',{ref,folderId});}
test('available references distinguish robot-owned path IDs and exclude attached equipment',()=>{
 assert.notEqual(treeRefKey(pa),treeRefKey(pb));assert.equal(availableTreeRefs(study,'operations').length,4);
 assert.ok(!availableTreeRefs(study,'objects').some(r=>r.id==='tool'));
 assert.throws(()=>move(emptyTreeLayout(),'objects',attached,null),/cannot be moved/);
});
test('nested object groups move, rename and ungroup without touching engineering data',()=>{
 const original=structuredClone(study);
 let l=create(undefined,'objects','one','Cell A');l=create(l,'objects','two','Fixtures','one');
 l=moveTreeRefs(l,study,'objects',[a,fixture],'two');
 assert.equal(folderOf(l.objects,a),'two');assert.equal(folderOf(l.objects,fixture),'two');
 l=editTreeLayout(l,study,'objects','rename',{ref:folder('two'),name:'Workstation'});
 assert.equal(l.objects.folders[1].name,'Workstation');
 l=editTreeLayout(l,study,'objects','delete',{ref:folder('two')});
 assert.equal(folderOf(l.objects,a),'one');assert.equal(folderOf(l.objects,fixture),'one');
 l=editTreeLayout(l,study,'objects','delete',{ref:folder('one')});
 assert.equal(l.objects.folders.length,0);assert.equal(l.objects.members.length,0);assert.deepEqual(study,original);
});
test('compound operations keep path identity and reject cyclic, duplicate or invalid moves',()=>{
 let l=create(undefined,'operations','a','Assembly');l=create(l,'operations','b','Pick','a');
 l=moveTreeRefs(l,study,'operations',[pa,pb],'b');
 assert.equal(folderOf(l.operations,pa),'b');assert.equal(folderOf(l.operations,pb),'b');
 const before=structuredClone(l);
 assert.throws(()=>move(l,'operations',folder('a'),'b'),/cycle/);
 assert.throws(()=>moveTreeRefs(l,study,'operations',[pa,{kind:'path',robotId:'missing',id:'p'}],'a'),/cannot be moved/);
 assert.throws(()=>create(l,'operations','duplicate','pick','a'),/unique/);
 assert.throws(()=>move(l,'operations',pa,'missing'),/missing/);
 assert.deepEqual(l,before);
 const broken=structuredClone(l);broken.operations.members.push(broken.operations.members[0]);
 assert.throws(()=>validateTreeLayout(broken,study),/Too many|duplicate/);
});
test('viewer hierarchy depth, stale members and remapped identities are validated',()=>{
 let l=create(undefined,'objects','root','Root');
 for(let i=1;i<12;i++)l=create(l,'objects','n'+i,'Node '+i,i===1?'root':'n'+(i-1));
 assert.throws(()=>create(l,'objects','deep','Deep','n11'),/nesting/);
 l=move(l,'objects',a,'root');l=move(l,'objects',b,'n1');
 l=create(l,'operations','op','Operation');l=move(l,'operations',pa,'op');
 const trimmed=pruneTreeLayout(l,{...study,libraryRobots:[study.libraryRobots[1]]});
 assert.deepEqual(trimmed.objects.members.map(m=>m.ref.id),['b']);assert.equal(trimmed.operations.members.length,0);
 assert.equal(trimmed.objects.folders.length,12);
 let counter=0;
 const mapped=remapTreeLayout(l,new Map([['a','a2'],['b','b2']]),new Map(),new Map([[treeRefKey(pa),'p2']]),()=>String(++counter));
 assert.equal(mapped.objects.members[0].ref.id,'a2');
 assert.equal(mapped.operations.members[0].ref.robotId,'a2');assert.equal(mapped.operations.members[0].ref.id,'p2');
 assert.equal(mapped.objects.folders[1].parentId,mapped.objects.folders[0].id);
});
test('tree grouping keeps assigned entries once and unassigned entries in categories',()=>{
 let l=create(undefined,'objects','root','Cell');l=move(l,'objects',a,'root');
 const entries=[{key:'a',label:'Robot A',ref:a,category:'resources',children:[]},{key:'b',label:'Robot B',ref:b,category:'resources',children:[]},{key:'f',label:'Fixture',ref:fixture,category:'geometry',children:[]}];
 const roots=groupTree(l.objects,entries,[{key:'resources',children:[]},{key:'geometry',children:[]}]);
 assert.deepEqual(roots[0].children.map(n=>n.key),['a']);
 assert.deepEqual(roots[1].children.map(n=>n.key),['b']);
 assert.deepEqual(roots[2].children.map(n=>n.key),['f']);
});
test('same-path location drop preserves relative order and identities',()=>{
 const targets=['a','b','c','d','e'].map(id=>({id,joints:[1]}));
 assert.deepEqual(reorderTreeLocations(targets,['b','d'],'e',false).map(t=>t.id),['a','c','e','b','d']);
 assert.deepEqual(reorderTreeLocations(targets,['b','d'],'a',true).map(t=>t.id),['b','d','a','c','e']);
 assert.equal(reorderTreeLocations(targets,['b','d'],'b'),targets);
 assert.equal(reorderTreeLocations(targets,['b'],'missing'),targets);
});
