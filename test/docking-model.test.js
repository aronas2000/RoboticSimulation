import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PANEL_IDS,DOCK_ZONES,DEFAULT_TOOLBAR_GROUPS,MAX_PROFILES,defaultLayout,normalizeLayout,groupFor,visibleGroups,movePanel,revealPanel,fitFloat,storeFloat,layoutPreset,normalizeProfiles,saveProfile,normalizeToolbar} from '../src/docking-model.js';

function invariant(layout){
 const members=DOCK_ZONES.flatMap(z=>layout.zones[z].flatMap(g=>g.tabs));
 assert.equal(new Set(members).size,members.length);
 const ids=DOCK_ZONES.flatMap(z=>layout.zones[z].map(g=>g.id));
 assert.equal(new Set(ids).size,ids.length);
 for(const z of DOCK_ZONES){
  const groups=layout.zones[z];assert.equal(layout.weights[z].length,groups.length);
  if(groups.length)assert.ok(Math.abs(layout.weights[z].reduce((a,b)=>a+b,0)-1)<1e-9);
  for(const g of groups){assert.ok(g.tabs.length>0);assert.ok(g.tabs.includes(g.active));for(const id of g.tabs){assert.equal(layout.panels[id].zone,z);assert.equal(layout.panels[id].mode,'docked');}}
 }
 for(const id of PANEL_IDS)assert.equal(members.includes(id),layout.panels[id].mode==='docked');
}
test('default engineering layout has independent Properties and migrates old sizes and visibility',()=>{
 const l=defaultLayout();invariant(l);assert.deepEqual(l.zones.right.map(g=>g.tabs),[['objects'],['properties']]);
 const old={compact:false,operations:{visible:false,size:240},objects:{visible:true,size:350},path:{visible:true,size:315}};
 const next=normalizeLayout(old);invariant(next);assert.equal(next.compact,false);assert.equal(next.panels.operations.visible,false);assert.equal(next.panels.properties.visible,true);assert.equal(next.panels.sequence.visible,true);assert.deepEqual(next.sizes,{left:240,right:350,bottom:315});
});
test('malformed or unknown layouts recover unique panel ownership and valid float geometry',()=>{
 const input={version:2,panels:{objects:{zone:'invalid',mode:'bad',float:{x:Infinity,y:-2,width:99999,height:0}},path:{mode:'floating',float:{x:2}}},zones:{left:[{id:'a',tabs:['operations','operations','bad','objects'],active:'bad'}],right:[{id:'a',tabs:['objects','properties'],active:'missing'},{id:'b',tabs:['properties']}],bottom:[{id:'c',tabs:['path']}]},sizes:{left:-1,right:Infinity,bottom:9999},weights:{right:[NaN,-1]},toolbar:{position:'bad',groups:['display','display','unknown']}};
 const l=normalizeLayout(input);invariant(l);assert.equal(l.panels.objects.float.y,0);assert.equal(l.panels.objects.float.width,1600);assert.equal(l.panels.objects.float.height,180);assert.equal(l.panels.path.float.x,1);assert.equal(l.sizes.left,155);assert.equal(l.sizes.bottom,1000);
 assert.deepEqual(l.toolbar,{position:'floating',groups:['display']});assert.equal(groupFor(l,'path'),null);
 assert.deepEqual(normalizeLayout({version:99}),defaultLayout());assert.deepEqual(normalizeLayout(null),defaultLayout());
});
test('stacking, splitting and redocking retain each viewer exactly once',()=>{
 const l=defaultLayout(),first=l.zones.left[0].id;
 const a=movePanel(l,'objects',{zone:'left',targetGroup:first,position:'tab'});invariant(a);assert.deepEqual(a.zones.left[0].tabs,['operations','objects']);assert.equal(a.zones.left[0].active,'objects');
 const b=movePanel(a,'properties',{zone:'left',targetGroup:first,position:'before'});invariant(b);assert.deepEqual(b.zones.left.map(g=>g.tabs),[['properties'],['operations','objects']]);
 const c=movePanel(b,'objects',{zone:'bottom',targetGroup:b.zones.bottom[0].id,position:'after'});invariant(c);assert.deepEqual(c.zones.bottom.map(g=>g.tabs),[['path','sequence','collision'],['objects']]);assert.equal(groupFor(c,'operations').group.active,'operations');assert.deepEqual(l,defaultLayout());
});
test('own group drop is a no-op; selecting an existing tab activates it',()=>{
 const l=defaultLayout(),g=l.zones.right[0].id;
 assert.deepEqual(movePanel(l,'objects',{zone:'right',targetGroup:g,position:'before'}),normalizeLayout(l));
 const a=movePanel(l,'properties',{zone:'right',targetGroup:g,position:'tab'}),b=movePanel(a,'objects',{zone:'right',targetGroup:g,position:'tab'});
 assert.equal(groupFor(b,'objects').group.active,'objects');invariant(b);
});
test('hidden tabs retain membership and explicit reveal activates the requested panel',()=>{
 const l=movePanel(defaultLayout(),'objects',{zone:'left',targetGroup:'operations',position:'tab'});
 l.panels.objects.visible=false;assert.deepEqual(visibleGroups(l,'left')[0].tabs,['operations']);assert.equal(visibleGroups(l,'left')[0].active,'operations');assert.equal(groupFor(l,'objects').group.active,'objects');
 const next=revealPanel(l,'objects');assert.equal(next.panels.objects.visible,true);assert.equal(visibleGroups(next,'left')[0].active,'objects');invariant(next);
});
test('auto-hide and floating viewers leave their groups and redock without duplication',()=>{
 let l=movePanel(defaultLayout(),'path',{mode:'auto',zone:'right'});invariant(l);assert.equal(l.panels.path.mode,'auto');assert.equal(groupFor(l,'path'),null);
 l=movePanel(l,'path',{mode:'floating',float:{x:2,y:-1,width:800,height:450}});invariant(l);assert.equal(l.panels.path.float.x,1);assert.equal(l.panels.path.float.y,0);
 l.panels.path.visible=false;l=revealPanel(l,'path');assert.equal(l.panels.path.mode,'floating');assert.equal(l.panels.path.visible,true);
 l=movePanel(l,'path',{zone:'bottom'});invariant(l);assert.equal(l.panels.path.mode,'docked');
});
test('floating bounds fit smaller workspaces and preserve relative positions',()=>{
 const area={left:25,top:75,width:1200,height:800},r={x:.8,y:.4,width:450,height:350};
 const restored=storeFloat(fitFloat(r,area),area);for(const k of ['x','y','width','height'])assert.ok(Math.abs(restored[k]-r[k])<1e-9);
 for(const a of [{left:10,top:100,width:320,height:240},{left:0,top:0,width:50,height:30},{left:50,top:70,width:1,height:1}]){
  const f=fitFloat(r,a);assert.ok(f.left>=a.left&&f.top>=a.top);assert.ok(f.left+f.width<=a.left+a.width+1e-9&&f.top+f.height<=a.top+a.height+1e-9);
  const s=storeFloat({left:-500,top:50000,width:10000,height:10000},a);assert.ok(s.x>=0&&s.x<=1&&s.y>=0&&s.y<=1);assert.ok(s.width<=a.width&&s.height<=a.height);
 }
});
test('four layout presets round trip without changing valid membership or dimensions',()=>{
 for(const preset of ['default','programming','geometry','wide']){
  const l=layoutPreset(preset),r=normalizeLayout(JSON.parse(JSON.stringify(l)));invariant(r);assert.deepEqual(r.panels,l.panels);assert.deepEqual(r.zones,l.zones);assert.deepEqual(r.sizes,l.sizes);
 }
 assert.deepEqual(layoutPreset('programming').zones.left[0].tabs,['operations','objects']);assert.equal(layoutPreset('geometry').panels.path.mode,'auto');
});
test('named profiles isolate snapshots, overwrite case-insensitively and enforce limits',()=>{
 const l=layoutPreset('wide'),profiles=saveProfile([],'Wide',l);l.sizes.left=170;assert.equal(profiles[0].layout.sizes.left,300);
 const next=saveProfile(profiles,'wide',l);assert.equal(next.length,1);assert.equal(next[0].layout.sizes.left,170);
 const many=Array.from({length:MAX_PROFILES},(_,i)=>({name:'Profile '+i,layout:defaultLayout()}));
 assert.throws(()=>saveProfile(many,'Another',l),/maximum 12/);assert.throws(()=>saveProfile([],' ',l),/1–48/);
 assert.equal(normalizeProfiles([{name:'a',layout:l},{name:'A',layout:l},null,{name:'',layout:l}]).length,1);
});
test('toolbar customization retains known groups and supports hiding the toolbar',()=>{
 assert.deepEqual(normalizeToolbar(),{groups:[...DEFAULT_TOOLBAR_GROUPS],position:'floating'});
 assert.deepEqual(normalizeToolbar({groups:['pick','navigation','pick','other'],position:'top'}),{groups:['navigation','pick'],position:'top'});
 assert.deepEqual(normalizeToolbar({groups:[],position:'bottom'}),{groups:[],position:'bottom'});
});
test('mixed dock changes preserve invariants after repeated serialization',()=>{
 let l=defaultLayout();
 for(let i=0;i<160;i++){
  const id=PANEL_IDS[i%PANEL_IDS.length],zone=DOCK_ZONES[(i*7)%3],mode=['auto','floating','docked','docked','docked'][i%5],targetGroup=l.zones[zone][0]?.id;
  l=movePanel(l,id,{mode,zone,targetGroup,position:['tab','before','after'][i%3]});if(i%7===0)l.panels[id].visible=false;if(i%11===0)l=revealPanel(l,id);l=normalizeLayout(JSON.parse(JSON.stringify(l)));invariant(l);
 }
 invariant(defaultLayout());
});
test('workspace wiring preserves unique controls, independent Properties and explicit path reveal',()=>{
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8'),main=readFileSync(new URL('../src/main.js',import.meta.url),'utf8'),layout=readFileSync(new URL('../src/workspace-layout.js',import.meta.url),'utf8');
 for(const id of ['operations-viewer','objects-viewer','properties-viewer','path-editor','hide-properties-panel','properties-toggle','workspace-layout-dialog','open-workspace-layouts','show-all-viewers'])assert.equal([...html.matchAll(new RegExp('id="'+id+'"','g'))].length,1,id);
 assert.match(html,/<\/aside><section id="properties-viewer"/);assert.ok((main.match(/workspaceLayout\?\.reveal\('path'\)/g)??[]).length>=5);assert.match(layout,/host\.append\(p\)/);assert.ok(!layout.includes('cloneNode('));
 for(const g of DEFAULT_TOOLBAR_GROUPS)assert.ok(html.includes('data-toolbar-group="'+g+'"'));
});

test('existing bottom tab groups acquire Collision Viewer and retain saved panel choices',()=>{
 const layout=defaultLayout();
 delete layout.panels.collision;
 layout.zones.bottom[0].tabs.pop();
 layout.panels.sequence.visible=false;
 const next=normalizeLayout(layout);
 assert.deepEqual(next.zones.bottom[0].tabs,['path','sequence','collision']);
 assert.equal(next.panels.sequence.visible,false);
 assert.equal(next.panels.collision.visible,true);
});
