// Browser-local workspace configuration; never part of the Study document.
export const DOCK_PANELS=Object.freeze({
 operations:{title:'Operation Viewer',zone:'left',size:220,width:350,height:500},
 objects:{title:'Object Viewer',zone:'right',size:300,width:380,height:500},
 properties:{title:'Properties',zone:'right',size:300,width:370,height:460},
 path:{title:'Path Editor',zone:'bottom',size:260,width:760,height:400},
 sequence:{title:'Sequence Editor',zone:'bottom',size:300,width:1000,height:460,visible:true},
 collision:{title:'Collision Viewer',zone:'bottom',size:260,width:850,height:400},
});
export const PANEL_IDS=Object.freeze(Object.keys(DOCK_PANELS));
export const DOCK_ZONES=Object.freeze(['left','right','bottom']);
export const MAX_PROFILES=12;
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
const num=(n,fallback,min,max)=>Number.isFinite(n)?clamp(n,min,max):fallback;
export const DEFAULT_TOOLBAR_GROUPS=Object.freeze(['navigation','display','view','pick','selection','filters']);
export function normalizeToolbar(input){
 const groups=Array.isArray(input?.groups)?DEFAULT_TOOLBAR_GROUPS.filter(g=>input.groups.includes(g)):[...DEFAULT_TOOLBAR_GROUPS];
 return {groups,position:['floating','top','bottom'].includes(input?.position)?input.position:'floating'};
}
function panelDefaults(id){
 const d=DOCK_PANELS[id];
 return {zone:d.zone,visible:d.visible!==false,mode:'docked',float:{x:.55,y:.12,width:d.width,height:d.height}};
}
export function defaultLayout(){
 return {version:2,compact:true,panels:Object.fromEntries(PANEL_IDS.map(id=>[id,panelDefaults(id)])),
  zones:{left:[{id:'operations',tabs:['operations'],active:'operations'}],right:[{id:'objects',tabs:['objects'],active:'objects'},{id:'properties',tabs:['properties'],active:'properties'}],bottom:[{id:'path',tabs:['path','sequence','collision'],active:'path'}]},
  sizes:{left:220,right:300,bottom:260},weights:{left:[1],right:[.62,.38],bottom:[1]},toolbar:normalizeToolbar()};
}
export function normalizeLayout(input){
 const base=defaultLayout(),legacy=input&&input.version!==2;
 if(!input||typeof input!=='object'||Array.isArray(input))return base;
 if(input.version!==undefined&&input.version!==1&&input.version!==2)return base;
 const out={...base,compact:input.compact!==false,toolbar:normalizeToolbar(input.toolbar)};
 const seen=new Set();
 for(const id of PANEL_IDS){
  const d=base.panels[id],p=legacy?input[id]:input.panels?.[id];
  const f=p?.float;
  out.panels[id]={zone:DOCK_ZONES.includes(p?.zone)?p.zone:d.zone,visible:typeof p?.visible==='boolean'?p.visible:d.visible,mode:['docked','floating','auto'].includes(p?.mode)?p.mode:'docked',
   float:{x:num(f?.x,d.float.x,0,1),y:num(f?.y,d.float.y,0,1),width:num(f?.width,d.float.width,220,1600),height:num(f?.height,d.float.height,180,1200)}};
 }
 const groupIds=new Set();
 for(const zone of DOCK_ZONES){
  const groups=[];
  const source=legacy?base.zones[zone]:input.zones?.[zone];
  for(const g of Array.isArray(source)?source.slice(0,PANEL_IDS.length):[]){
   if(!g||!Array.isArray(g.tabs))continue;
   const tabs=g.tabs.filter(id=>PANEL_IDS.includes(id)&&!seen.has(id)&&out.panels[id].zone===zone&&out.panels[id].mode==='docked');
   const unique=[...new Set(tabs)];
   if(!unique.length)continue;
   unique.forEach(id=>seen.add(id));
   let id=typeof g.id==='string'&&/^[a-zA-Z0-9_-]{1,60}$/.test(g.id)?g.id:unique[0];
   if(groupIds.has(id))id='group-'+unique[0];
   while(groupIds.has(id))id+='-x';
   groupIds.add(id);
   groups.push({id,tabs:unique,active:unique.includes(g.active)?g.active:unique[0]});
  }
  for(const id of PANEL_IDS){
   const p=out.panels[id];
   if(p.zone===zone&&p.mode==='docked'&&!seen.has(id)){
    if((id==='sequence'||id==='collision')&&zone==='bottom'&&(legacy||!input.panels?.[id])){
     const pathGroup=groups.find(g=>g.tabs.includes('path'));if(pathGroup){pathGroup.tabs.push(id);seen.add(id);continue;}
    }
    let key=id;while(groupIds.has(key))key+='-x';groups.push({id:key,tabs:[id],active:id});groupIds.add(key);seen.add(id);}
  }
  out.zones[zone]=groups;
  const previous=legacy?(zone==='left'?input.operations?.size:zone==='right'?input.objects?.size:input.path?.size):input.sizes?.[zone];
  out.sizes[zone]=num(previous,base.sizes[zone],zone==='bottom'?150:155,zone==='bottom'?1000:900);
  const w=legacy?base.weights[zone]:input.weights?.[zone];
  const weights=groups.map((_,i)=>num(w?.[i],base.weights[zone][i]??1,1e-9,10));
  const total=weights.reduce((a,b)=>a+b,0)||1;
  out.weights[zone]=weights.map(v=>v/total);
 }
 return out;
}
export function groupFor(layout,id){for(const zone of DOCK_ZONES){const g=layout.zones[zone].find(g=>g.tabs.includes(id));if(g)return {zone,group:g};}return null;}
export function visibleGroups(layout,zone){
 return layout.zones[zone].flatMap((g,i)=>{
  const tabs=g.tabs.filter(id=>layout.panels[id].visible&&layout.panels[id].mode==='docked');
  return tabs.length?[{...g,tabs,active:tabs.includes(g.active)?g.active:tabs[0],weight:layout.weights[zone][i]??1}]:[];
 });
}
export function movePanel(layout,id,{mode='docked',zone,targetGroup=null,position='after',float}={}){
 if(!PANEL_IDS.includes(id)||!['docked','floating','auto'].includes(mode))throw Error('Unknown panel or docking mode.');
 const next=structuredClone(normalizeLayout(layout)),p=next.panels[id];
 zone=DOCK_ZONES.includes(zone)?zone:p.zone;
 // Capture target membership before removing the source from its old group.
 const target=next.zones[zone].find(g=>g.id===targetGroup);
 const previous=groupFor(next,id);
 if(mode==='docked'&&target&&previous?.group.id===target.id&&(position==='tab'||target.tabs.length===1)){target.active=id;p.visible=true;return next;}
 for(const side of DOCK_ZONES){
  const groups=next.zones[side],oldWeights=next.weights[side],remaining=[],weights=[];
  groups.forEach((g,i)=>{g.tabs=g.tabs.filter(t=>t!==id);if(g.tabs.length){if(!g.tabs.includes(g.active))g.active=g.tabs[0];remaining.push(g);weights.push(oldWeights[i]??1);}});
  next.zones[side]=remaining;next.weights[side]=weights;
 }
 p.zone=zone;p.mode=mode;p.visible=true;
 if(float)p.float={...p.float,...float};
 if(mode==='docked'){
  const groups=next.zones[zone],idx=groups.findIndex(g=>g.id===targetGroup);
  if(position==='tab'&&idx>=0){groups[idx].tabs.push(id);groups[idx].active=id;}
  else {
   let key='group-'+id;const keys=new Set(DOCK_ZONES.flatMap(z=>next.zones[z].map(g=>g.id)));while(keys.has(key))key+='-x';
   const i=idx<0?(position==='before'?0:groups.length):idx+(position==='before'?0:1);
   groups.splice(i,0,{id:key,tabs:[id],active:id});next.weights[zone].splice(i,0,1/Math.max(1,groups.length));
  }
 }
 return normalizeLayout(next);
}
export function revealPanel(layout,id){
 if(!PANEL_IDS.includes(id))return normalizeLayout(layout);
 const next=normalizeLayout(layout);next.panels[id].visible=true;
 const found=groupFor(next,id);if(found)found.group.active=id;return next;
}
export function fitFloat(rect,area){
 const w=clamp(rect.width,Math.min(220,area.width),Math.max(1,area.width)),h=clamp(rect.height,Math.min(180,area.height),Math.max(1,area.height));
 const dx=Math.max(0,area.width-w),dy=Math.max(0,area.height-h);
 return {left:area.left+clamp(rect.x,0,1)*dx,top:area.top+clamp(rect.y,0,1)*dy,width:w,height:h};
}
export function storeFloat(rect,area){
 const w=clamp(rect.width,Math.min(220,area.width),Math.max(1,area.width)),h=clamp(rect.height,Math.min(180,area.height),Math.max(1,area.height));
 return {x:clamp((rect.left-area.left)/Math.max(1,area.width-w),0,1),y:clamp((rect.top-area.top)/Math.max(1,area.height-h),0,1),width:w,height:h};
}
export function layoutPreset(name){
 let l=defaultLayout();
 if(name==='programming'){
  l=movePanel(l,'objects',{zone:'left',targetGroup:l.zones.left[0].id,position:'tab'});
  l=movePanel(l,'properties',{zone:'right',mode:'auto'});l.sizes.bottom=340;
 }else if(name==='geometry'){
  l=movePanel(l,'operations',{zone:'left',mode:'auto'});l=movePanel(l,'path',{zone:'bottom',mode:'auto'});l.sizes.right=350;
 }else if(name==='wide'){
  l.sizes.left=300;l.sizes.right=410;l.sizes.bottom=340;
 }
 return normalizeLayout(l);
}
export function normalizeProfiles(input){
 const result=[],seen=new Set();
 for(const p of Array.isArray(input)?input.slice(0,MAX_PROFILES):[]){
  const name=typeof p?.name==='string'?p.name.trim().slice(0,48):'';
  if(!name||seen.has(name.toLowerCase())||!p.layout)continue;
  seen.add(name.toLowerCase());result.push({name,layout:normalizeLayout(p.layout)});
 }
 return result;
}
export function saveProfile(profiles,name,layout){
 name=typeof name==='string'?name.trim():'';
 if(!name||name.length>48)throw Error('Enter a layout name of 1–48 characters.');
 const next=normalizeProfiles(profiles),index=next.findIndex(p=>p.name.toLowerCase()===name.toLowerCase());
 if(index<0&&next.length>=MAX_PROFILES)throw Error('Delete a saved layout before adding another (maximum 12).');
 const p={name,layout:normalizeLayout(layout)};
 if(index<0)next.push(p);else next[index]=p;
 return next;
}
