import {DOCK_PANELS,PANEL_IDS,DOCK_ZONES,DEFAULT_TOOLBAR_GROUPS,normalizeLayout,normalizeProfiles,saveProfile,defaultLayout,layoutPreset,movePanel,revealPanel,groupFor,visibleGroups,fitFloat,storeFloat,normalizeToolbar} from './docking-model.js';
const STORAGE='taelox.workspace.layout.v2',LEGACY='taelox.workspace.layout.v1',PROFILES='taelox.workspace.profiles.v1';
const $=id=>document.getElementById(id);
const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
const read=key=>{try{return JSON.parse(localStorage.getItem(key));}catch{return null;}};
const write=(key,value)=>{try{localStorage.setItem(key,JSON.stringify(value));return true;}catch{return false;}};
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
const inside=(r,x,y)=>r.width>0&&r.height>0&&x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom;
const IDS={operations:'operations-viewer',objects:'objects-viewer',properties:'properties-viewer',path:'path-editor',sequence:'sequence-editor',collision:'collision-panel'};
const ZONE={left:'Left',right:'Right',bottom:'Bottom'};
const TOOL={navigation:'Navigation commands',display:'Display commands',view:'View direction',pick:'Pick level and intent',selection:'Selection commands',filters:'Selection filters'};
export function trackDrag(handle,begin,move,finish=()=>{}){
 handle.addEventListener('pointerdown',event=>{
  if(!event.isPrimary||event.button!==0||event.target.closest('button,select,input,textarea,a'))return;
  event.preventDefault();const origin=begin();if(origin===null)return;
  const {pointerId,clientX,clientY}=event;
  const onMove=e=>{if(e.pointerId===pointerId)move(origin,e.clientX-clientX,e.clientY-clientY);};
  const onEnd=e=>{
   if(e.pointerId!==pointerId)return;
   for(const [type,fn] of listeners)handle.removeEventListener(type,fn);
   finish(e.type!=='pointerup');
  };
  const listeners=[['pointermove',onMove],['pointerup',onEnd],['pointercancel',onEnd],['lostpointercapture',onEnd]];
  try{handle.setPointerCapture(pointerId);}catch{return;}
  for(const [type,fn] of listeners)handle.addEventListener(type,fn);
 });
}
export class WorkspaceLayout{
 constructor(onReset=()=>{},onChange=()=>{}){
  Object.assign(this,{onReset,onChange,grid:$('desktop-grid'),layout:normalizeLayout(read(STORAGE)??read(LEGACY)),profiles:normalizeProfiles(read(PROFILES)),focused:false,autoOpen:null,autoLatched:false,autoTimer:null,drag:null,groups:new Map(),floats:new Map(),panels:new Map(),zones:{},rails:{},guides:{},splitters:{left:$('resize-operations'),right:$('resize-objects'),bottom:$('resize-path')}});
  this.grid.classList.add('advanced-docking');
  this.parking=el('div','dock-parking');this.parking.hidden=true;this.grid.append(this.parking);
  for(const z of DOCK_ZONES){
   const zone=el('div','dock-zone dock-zone-'+z);zone.id='dock-zone-'+z;zone.dataset.dockZone=z;
   const rail=el('div','dock-auto-rail dock-auto-'+z);rail.setAttribute('aria-label',ZONE[z]+' auto-hide viewers');
   this.zones[z]=zone;this.rails[z]=rail;this.grid.append(zone,rail);this.bindSplitter(z);
  }
  this.floatLayer=el('div','dock-floating-layer');this.grid.append(this.floatLayer);
  this.autoHost=el('div','dock-auto-window');this.autoHost.hidden=true;this.grid.append(this.autoHost);
  for(const [type,fn] of [['pointerenter',()=>this.clearTimer()],['pointerleave',()=>this.scheduleClose()],['focusin',()=>this.clearTimer()],['focusout',()=>this.scheduleClose()]])this.autoHost.addEventListener(type,fn);
  this.guideLayer=el('div','dock-guides');this.guideLayer.hidden=true;
  for(const z of DOCK_ZONES){const guide=el('div','dock-guide dock-guide-'+z,ZONE[z]);this.guides[z]=guide;this.guideLayer.append(guide);}
  this.dropPreview=el('div','dock-drop-preview');this.dropPreview.hidden=true;this.guideLayer.append(this.dropPreview);
  this.dragLabel=el('div','dock-drag-label');this.guideLayer.append(this.dragLabel);this.grid.append(this.guideLayer);
  for(const id of PANEL_IDS)this.bindPanel(id);
  this.focusButtons=[$('focus-viewport'),$('ribbon-focus-viewport')];
  for(const b of this.focusButtons)b.onclick=()=>{this.focused=!this.focused;this.render();};
  $('compact-ribbon-toggle').onclick=()=>{this.layout.compact=!this.layout.compact;this.render();this.save();};
  $('reset-workspace-layout').onclick=()=>this.reset();
  $('show-all-viewers').onclick=()=>{this.focused=false;for(const id of PANEL_IDS)this.layout.panels[id].visible=true;this.render();this.save();};
  $('open-workspace-layouts').onclick=()=>this.openProfiles();
  this.bindProfiles();
  document.addEventListener('pointerdown',e=>{if(this.autoOpen&&!this.autoHost.contains(e.target)&&!e.target.closest('.dock-auto-rail'))this.closeAuto();},true);
  document.addEventListener('keydown',e=>{
   if(e.key==='Escape'&&this.drag){this.cancelDrag();e.preventDefault();e.stopPropagation();}
   else if(e.key==='Escape'&&this.autoOpen&&this.autoHost.contains(document.activeElement)){
    const id=this.autoOpen;this.closeAuto();this.rails[this.layout.panels[id].zone].querySelector('[data-auto-panel="'+id+'"]')?.focus();e.preventDefault();e.stopPropagation();
   }
  },true);
  window.addEventListener('blur',()=>{this.cancelDrag();this.closeAuto();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden){this.cancelDrag();this.closeAuto();}});
  new ResizeObserver(()=>this.measure()).observe(this.grid);
  window.addEventListener('resize',()=>this.measure());
  window.addEventListener('scroll',()=>this.measure(),{passive:true});
  this.render();this.save();
 }
 bindPanel(id){
  const panel=$(IDS[id]);this.panels.set(id,panel);panel.dataset.dockPanel=id;panel.classList.add('managed-dock-panel');
  const title=panel.querySelector(':scope > .dock-title'),actions=el('div','dock-title-actions');
  const pin=el('button','dock-pin','◈');pin.type='button';pin.onclick=()=>{const p=this.layout.panels[id];this.change(id,{mode:p.mode==='auto'?'docked':'auto',zone:p.zone});};
  const menu=el('select','dock-panel-menu');menu.setAttribute('aria-label','Docking options for '+DOCK_PANELS[id].title);
  menu.onchange=()=>{const value=menu.value;menu.value='';if(!value)return;if(value==='hide'){this.hide(id);return;}const [mode,zone,target,position]=value.split('|');this.change(id,{mode,zone,targetGroup:target||null,position:position||'after'});};
  const hide=$('hide-'+id+'-panel');hide.onclick=()=>{this.hide(id);$('viewport')?.focus({preventScroll:true});};
  actions.append(pin,menu,hide);title.append(actions);this.bindDrag(title,id);
  $(id+'-toggle').onchange=()=>{$(id+'-toggle').checked?this.reveal(id):this.hide(id);};
 }
 menu(id){
  const panel=this.panels.get(id),p=this.layout.panels[id],select=panel.querySelector('.dock-panel-menu'),pin=panel.querySelector('.dock-pin');
  const opts=[new Option('Dock',''),...DOCK_ZONES.map(z=>new Option('Dock '+ZONE[z],'docked|'+z)),new Option('Float','floating|'+p.zone),...DOCK_ZONES.map(z=>new Option('Auto-hide '+ZONE[z],'auto|'+z))];
  for(const z of DOCK_ZONES)for(const g of visibleGroups(this.layout,z)){
   const names=g.tabs.filter(t=>t!==id).map(t=>DOCK_PANELS[t].title).join(' / ');if(!names)continue;
   opts.push(new Option('Tab with '+names,'docked|'+z+'|'+g.id+'|tab'),new Option('Beside '+names,'docked|'+z+'|'+g.id+'|after'));
  }
  opts.push(new Option('Hide','hide'));select.replaceChildren(...opts);select.value='';
  pin.textContent=p.mode==='auto'?'◆':'◈';pin.title=p.mode==='auto'?'Pin viewer':'Auto-hide viewer';pin.setAttribute('aria-label',pin.title+' '+DOCK_PANELS[id].title);pin.hidden=p.mode==='floating';
  panel.dataset.dockMode=p.mode;
 }
 bindSplitter(z){
  const s=this.splitters[z];s.dataset.dockSplitter=z;s.setAttribute('aria-label','Resize '+ZONE[z]+' dock');s.setAttribute('aria-controls','dock-zone-'+z);s.setAttribute('aria-orientation',z==='bottom'?'horizontal':'vertical');
  trackDrag(s,()=>this.actual(z),(start,dx,dy)=>this.resizeZone(z,start+(z==='left'?dx:z==='right'?-dx:-dy)),()=>this.save());
  s.onkeydown=e=>{const map=z==='left'?{ArrowLeft:-1,ArrowRight:1}:z==='right'?{ArrowLeft:1,ArrowRight:-1}:{ArrowUp:1,ArrowDown:-1};if(!(e.key in map)&&!['Home','End'].includes(e.key))return;e.preventDefault();e.stopPropagation();this.resizeZone(z,e.key==='Home'?155:e.key==='End'?this.max(z):this.actual(z)+map[e.key]*(e.shiftKey?40:12));this.save();};
 }
 actual(z){const r=this.zones[z].getBoundingClientRect();return z==='bottom'?r.height:r.width;}
 max(z){const r=this.grid.getBoundingClientRect();return z==='bottom'?Math.max(150,Math.min(1000,r.height*.68)):Math.max(155,Math.min(900,r.width*.43));}
 resizeZone(z,n){this.layout.sizes[z]=Math.round(clamp(n,z==='bottom'?150:155,this.max(z)));this.measure();}
 area(){
  const r=this.grid.getBoundingClientRect(),left=clamp(r.left,0,Math.max(0,innerWidth-1)),top=clamp(r.top,0,Math.max(0,innerHeight-1));
  return {left,top,width:Math.max(1,Math.min(innerWidth,r.right)-left),height:Math.max(1,Math.min(innerHeight,r.bottom)-top)};
 }
 bindDrag(handle,id,tab=false){
  handle.addEventListener('pointerdown',e=>{
   if(!e.isPrimary||e.button!==0||this.drag||this.focused||(!tab&&e.target.closest('button,select,input,textarea,a')))return;
   const start={x:e.clientX,y:e.clientY},bounds=handle.getBoundingClientRect();
   const d={id,handle,pointerId:e.pointerId,start,bounds,active:false,drop:null};this.drag=d;
   const move=event=>{
    if(this.drag!==d||event.pointerId!==d.pointerId)return;
    if(!d.active&&Math.hypot(event.clientX-start.x,event.clientY-start.y)<6)return;
    if(!d.active){d.active=true;this.clearTimer();this.showGuides();}
    event.preventDefault();d.drop=this.dropAt(event.clientX,event.clientY);this.paintDrop(d,event.clientX,event.clientY);
   };
   const end=event=>{
    if(this.drag!==d||event.pointerId!==d.pointerId)return;
    const {active,drop}=d;this.cancelDrag();if(!active||event.type!=='pointerup')return;
    event.preventDefault();event.stopPropagation();this.suppressClick=performance.now()+250;
    if(drop)this.change(id,drop);
    else{
     const p=this.layout.panels[id],{width,height}=p.float;
     this.change(id,{mode:'floating',zone:p.zone,float:storeFloat({left:event.clientX-Math.min(width/2,Math.max(20,start.x-bounds.left)),top:event.clientY-15,width,height},this.area())});
    }
   };
   d.listeners=[['pointermove',move],['pointerup',end],['pointercancel',end],['lostpointercapture',end]];
   try{handle.setPointerCapture(e.pointerId);}catch{this.drag=null;return;}
   for(const [type,fn] of d.listeners)handle.addEventListener(type,fn);
  });
 }
 cancelDrag(){
  const d=this.drag;if(!d)return;
  this.drag=null;for(const [type,fn] of d.listeners??[])d.handle.removeEventListener(type,fn);
  try{if(d.handle.hasPointerCapture(d.pointerId))d.handle.releasePointerCapture(d.pointerId);}catch{}
  this.guideLayer.hidden=true;this.dropPreview.hidden=true;this.grid.classList.remove('dock-dragging');
 }
 showGuides(){
  this.guideLayer.hidden=false;this.dropPreview.hidden=true;this.grid.classList.add('dock-dragging');
  const a=this.area(),positions={left:[a.left+8,a.top+a.height/2-16],right:[a.left+a.width-66,a.top+a.height/2-16],bottom:[a.left+a.width/2-29,a.top+a.height-42]};
  for(const z of DOCK_ZONES){this.guides[z].style.left=positions[z][0]+'px';this.guides[z].style.top=positions[z][1]+'px';}
 }
 dropAt(x,y){
  for(const z of DOCK_ZONES)if(inside(this.guides[z].getBoundingClientRect(),x,y))return {mode:'docked',zone:z,position:'after'};
  for(const [targetGroup,{host,zone}] of this.groups){
   const r=host.getBoundingClientRect();if(!inside(r,x,y))continue;
   const ratio=zone==='bottom'?(x-r.left)/r.width:(y-r.top)/r.height;
   return {mode:'docked',zone,targetGroup,position:ratio<.23?'before':ratio>.77?'after':'tab'};
  }
  for(const z of DOCK_ZONES)if(inside(this.rails[z].getBoundingClientRect(),x,y))return {mode:'auto',zone:z};
  return null;
 }
 paintDrop(d,x,y){
  const p=d.drop;this.dragLabel.textContent=DOCK_PANELS[d.id].title+' · '+(p?p.mode==='auto'?'Auto-hide '+ZONE[p.zone]:p.position==='tab'?'Stack as tab':'Dock '+ZONE[p.zone]:'Float');
  Object.assign(this.dragLabel.style,{left:clamp(x+12,4,Math.max(4,innerWidth-225))+'px',top:clamp(y+12,4,Math.max(4,innerHeight-34))+'px'});
  this.dropPreview.hidden=!p;if(!p)return;
  let r=p.targetGroup?this.groups.get(p.targetGroup)?.host.getBoundingClientRect():p.mode==='auto'?this.rails[p.zone].getBoundingClientRect():null;
  if(!r){const a=this.area();r={left:a.left+(p.zone==='right'?a.width*.72:0),top:a.top+(p.zone==='bottom'?a.height*.7:0),width:p.zone==='bottom'?a.width:a.width*.28,height:p.zone==='bottom'?a.height*.3:a.height};}
  let {left,top,width,height}=r;
  if(p.targetGroup&&p.position!=='tab'){if(p.zone==='bottom'){if(p.position==='after')left+=width*.65;width*=.35;}else{if(p.position==='after')top+=height*.65;height*=.35;}}
  Object.assign(this.dropPreview.style,{left:left+'px',top:top+'px',width:width+'px',height:height+'px'});
 }
 change(id,options){this.focused=false;this.layout=movePanel(this.layout,id,options);this.render();this.save();}
 hide(id){this.layout.panels[id].visible=false;this.render();this.save();}
 reveal(id){
  const p=this.layout.panels[id];if(!p)return;
  if(!this.focused&&p.visible&&!this.panels.get(id).hidden){if(p.mode==='floating')this.raise(id);if(p.mode==='auto')this.autoLatched=true;return;}
  if(!this.focused&&p.visible&&p.mode==='auto'){this.showAuto(id,true);return;}
  this.focused=false;this.layout=revealPanel(this.layout,id);this.render();this.save();
  if(p.mode==='auto')this.showAuto(id,true);
 }
 activate(id){if(performance.now()<(this.suppressClick??0))return;this.layout=revealPanel(this.layout,id);this.render();this.save();this.grid.querySelector('[data-dock-tab="'+id+'"]')?.focus({preventScroll:true});}
 clearTimer(){if(this.autoTimer!==null)clearTimeout(this.autoTimer);this.autoTimer=null;}
 scheduleClose(){
  this.clearTimer();if(this.autoLatched||!this.autoOpen)return;
  this.autoTimer=setTimeout(()=>{if(this.autoOpen&&!this.autoHost.matches(':hover')&&!this.autoHost.contains(document.activeElement)&&!this.rails[this.layout.panels[this.autoOpen].zone].matches(':hover'))this.closeAuto();},320);
 }
 showAuto(id,latched=false){
  const p=this.layout.panels[id];if(this.focused||!p?.visible||p.mode!=='auto')return;
  this.clearTimer();if(this.autoOpen===id){this.autoLatched=this.autoLatched||latched;return;}
  this.closeAuto();this.autoOpen=id;this.autoLatched=latched;
  this.autoHost.dataset.side=p.zone;const panel=this.panels.get(id);this.autoHost.append(panel);panel.hidden=false;this.autoHost.hidden=false;this.measure();this.paintAuto();
 }
 closeAuto(){
  this.clearTimer();if(!this.autoOpen)return;
  const panel=this.panels.get(this.autoOpen);panel.hidden=true;this.parking.append(panel);this.autoOpen=null;this.autoLatched=false;this.autoHost.hidden=true;this.paintAuto();
 }
 paintAuto(){for(const b of this.grid.querySelectorAll('[data-auto-panel]'))b.setAttribute('aria-expanded',String(b.dataset.autoPanel===this.autoOpen));}
 makeGroup(zone,g){
  const host=el('section','dock-group');host.dataset.groupId=g.id;host.style.flex=g.weight+' 1 0px';
  const tabs=el('div','dock-group-tabs');tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label',ZONE[zone]+' viewer tabs');tabs.hidden=g.tabs.length<2;
  for(const id of g.tabs){
   const b=el('button','dock-group-tab',DOCK_PANELS[id].title);b.type='button';b.dataset.dockTab=id;b.id='dock-tab-'+id;
   b.setAttribute('role','tab');b.setAttribute('aria-controls',IDS[id]);b.setAttribute('aria-selected',String(id===g.active));b.tabIndex=id===g.active?0:-1;
   b.onclick=()=>this.activate(id);
   b.onkeydown=e=>{const i=g.tabs.indexOf(id),n={ArrowLeft:(i+g.tabs.length-1)%g.tabs.length,ArrowRight:(i+1)%g.tabs.length,Home:0,End:g.tabs.length-1}[e.key];if(n===undefined)return;e.preventDefault();e.stopPropagation();this.activate(g.tabs[n]);};
   this.bindDrag(b,id,true);tabs.append(b);
  }
  host.append(tabs);
  for(const id of g.tabs){const p=this.panels.get(id);host.append(p);p.hidden=id!==g.active;if(g.tabs.length>1){p.setAttribute('role','tabpanel');p.setAttribute('aria-labelledby','dock-tab-'+id);}}
  this.groups.set(g.id,{host,zone,group:g});return host;
 }
 groupSplitter(z,a,b){
  const s=el('div','dock-group-splitter');s.tabIndex=0;s.setAttribute('role','separator');s.setAttribute('aria-label','Resize adjacent '+ZONE[z]+' groups');s.setAttribute('aria-orientation',z==='bottom'?'vertical':'horizontal');
  const begin=()=>{
   const all=this.layout.zones[z],i=all.findIndex(g=>g.id===a.id),j=all.findIndex(g=>g.id===b.id),axis=z==='bottom'?'width':'height';
   return {i,j,a:this.groups.get(a.id).host.getBoundingClientRect()[axis],b:this.groups.get(b.id).host.getBoundingClientRect()[axis],wa:this.layout.weights[z][i],wb:this.layout.weights[z][j]};
  };
  const resize=(v,delta)=>{
   const total=v.a+v.b;if(total<110)return;const aSize=clamp(v.a+delta,55,total-55),ratio=aSize/total,sum=v.wa+v.wb;
   this.layout.weights[z][v.i]=sum*ratio;this.layout.weights[z][v.j]=sum*(1-ratio);
   this.groups.get(a.id).host.style.flex=this.layout.weights[z][v.i]+' 1 0px';this.groups.get(b.id).host.style.flex=this.layout.weights[z][v.j]+' 1 0px';s.setAttribute('aria-valuenow',String(Math.round(ratio*100)));
  };
  s.setAttribute('aria-valuemin','0');s.setAttribute('aria-valuemax','100');s.setAttribute('aria-valuenow',String(Math.round(100*a.weight/(a.weight+b.weight))));
  trackDrag(s,begin,(v,dx,dy)=>resize(v,z==='bottom'?dx:dy),()=>this.save());
  s.onkeydown=e=>{const m=z==='bottom'?{ArrowLeft:-1,ArrowRight:1}:{ArrowUp:-1,ArrowDown:1};if(!(e.key in m))return;e.preventDefault();e.stopPropagation();resize(begin(),m[e.key]*(e.shiftKey?40:12));this.save();};
  return s;
 }
 makeFloat(id){
  const host=el('section','dock-floating-window');host.dataset.floatPanel=id;const panel=this.panels.get(id);host.append(panel);panel.hidden=false;
  const grip=el('div','dock-float-grip');grip.tabIndex=0;grip.setAttribute('role','button');grip.setAttribute('aria-label','Resize '+DOCK_PANELS[id].title+' floating window with arrow keys');host.append(grip);
  const resize=(r,dx,dy)=>{this.layout.panels[id].float=storeFloat({left:r.left,top:r.top,width:r.width+dx,height:r.height+dy},this.area());this.positionFloat(id);};
  trackDrag(grip,()=>host.getBoundingClientRect(),resize,()=>this.save());
  grip.onkeydown=e=>{const m={ArrowLeft:[-20,0],ArrowRight:[20,0],ArrowUp:[0,-20],ArrowDown:[0,20]}[e.key];if(!m)return;e.preventDefault();e.stopPropagation();resize(host.getBoundingClientRect(),...m);this.save();};
  host.addEventListener('pointerdown',()=>this.raise(id),true);host.addEventListener('focusin',()=>this.raise(id));this.floats.set(id,host);this.floatLayer.append(host);
 }
 raise(id){for(const [key,host] of this.floats)host.style.zIndex=key===id?'19':'18';}
 positionFloat(id){
  const host=this.floats.get(id);if(!host)return;
  const rect=fitFloat(this.layout.panels[id].float,this.area());for(const [key,v] of Object.entries(rect))host.style[key]=v+'px';
 }
 render(){
  const focus=document.activeElement;this.cancelDrag();this.closeAuto();
  for(const [id,p] of this.panels){p.hidden=true;p.removeAttribute('role');p.removeAttribute('aria-labelledby');this.parking.append(p);this.menu(id);}
  this.groups.clear();this.floats.clear();this.floatLayer.replaceChildren();
  $('workspace').classList.toggle('compact-ribbon',this.layout.compact);
  const compact=$('compact-ribbon-toggle');compact.setAttribute('aria-pressed',String(this.layout.compact));const ribbonLabel=this.layout.compact?'Expand Ribbon':'Simplify Ribbon';
  compact.querySelector('span').textContent=ribbonLabel;compact.title=ribbonLabel;compact.setAttribute('aria-label',ribbonLabel);
  for(const z of DOCK_ZONES){
   const host=this.zones[z],rail=this.rails[z];host.replaceChildren();rail.replaceChildren();
   const groups=this.focused?[]:visibleGroups(this.layout,z);
   groups.forEach((g,i)=>{if(i)host.append(this.groupSplitter(z,groups[i-1],g));host.append(this.makeGroup(z,g));});
   host.hidden=!groups.length;this.splitters[z].hidden=!groups.length;
   if(!this.focused)for(const id of PANEL_IDS){
    const p=this.layout.panels[id];if(p.zone!==z||p.mode!=='auto'||!p.visible)continue;
    const b=el('button','dock-auto-tab',DOCK_PANELS[id].title);b.type='button';b.dataset.autoPanel=id;b.setAttribute('aria-controls',IDS[id]);b.setAttribute('aria-expanded','false');
    b.onpointerenter=e=>{if(e.pointerType!=='touch'&&!this.drag)this.showAuto(id);};b.onpointerleave=()=>this.scheduleClose();b.onfocus=()=>this.clearTimer();
    b.onclick=()=>{if(this.autoOpen===id&&this.autoLatched)this.closeAuto();else{this.showAuto(id,true);this.panels.get(id).querySelector('.dock-panel-menu')?.focus({preventScroll:true});}};rail.append(b);
   }
   rail.hidden=!rail.children.length;
  }
  if(!this.focused)for(const id of PANEL_IDS)if(this.layout.panels[id].mode==='floating'&&this.layout.panels[id].visible)this.makeFloat(id);
  for(const id of PANEL_IDS)$(id+'-toggle').checked=this.layout.panels[id].visible&&!this.focused;
  for(const b of this.focusButtons){b.setAttribute('aria-pressed',String(this.focused));b.querySelector('span').textContent=this.focused?'Restore panels':'Focus viewport';}
  this.applyToolbar();this.measure();
  if(focus?.isConnected&&!focus.closest('[hidden]'))focus.focus({preventScroll:true});
  this.onChange();
 }
 measure(){
  const r=this.grid.getBoundingClientRect();if(!r.width||!r.height)return;
  const l=this.zones.left.hidden?0:Math.min(this.layout.sizes.left,this.max('left')),rr=this.zones.right.hidden?0:Math.min(this.layout.sizes.right,this.max('right'));
  const rails=(this.rails.left.hidden?0:27)+(this.rails.right.hidden?0:27),budget=Math.max(0,r.width-rails-12-Math.min(260,r.width*.4)),scale=l+rr>budget?budget/(l+rr):1;
  const bottom=this.zones.bottom.hidden?0:Math.min(this.layout.sizes.bottom,this.max('bottom'),Math.max(0,r.height-180-(this.rails.bottom.hidden?0:27)-6));
  for(const [z,size] of [['left',l*scale],['right',rr*scale],['bottom',bottom]]){
   this.grid.style.setProperty('--dock-'+z+'-size',Math.round(size)+'px');this.grid.style.setProperty('--dock-'+z+'-split',this.zones[z].hidden?'0px':'6px');this.grid.style.setProperty('--dock-'+z+'-rail',this.rails[z].hidden?'0px':'27px');
   const s=this.splitters[z];s.setAttribute('aria-valuemin','0');s.setAttribute('aria-valuemax',String(Math.round(this.max(z))));s.setAttribute('aria-valuenow',String(Math.round(size)));s.setAttribute('aria-valuetext',Math.round(size)+' pixels');
  }
  for(const id of this.floats.keys())this.positionFloat(id);
  if(this.autoOpen){
   const p=this.layout.panels[this.autoOpen],a=this.area(),mobile=innerWidth<=760,side=p.zone,inset=mobile?6:27;
   const w=Math.max(1,Math.min(side==='bottom'||mobile?a.width-12:this.layout.sizes[side],a.width-(side==='bottom'||mobile?12:inset+6))),h=Math.max(1,Math.min(side==='bottom'?this.layout.sizes.bottom:a.height-12,a.height-(side==='bottom'&&!mobile?33:12)));
   const left=side==='right'&&!mobile?a.left+a.width-w-inset:a.left+(side==='left'?inset:6),top=side==='bottom'&&!mobile?a.top+a.height-h-27:a.top+6;
   Object.assign(this.autoHost.style,{left:left+'px',top:top+'px',width:w+'px',height:h+'px'});
  }
 }
 applyToolbar(){
  const bar=$('viewer-toolbar'),p=this.layout.toolbar;bar.dataset.toolbarPosition=p.position;
  for(const node of bar.querySelectorAll('[data-toolbar-group]'))node.hidden=!p.groups.includes(node.dataset.toolbarGroup);
  $('viewer-toolbar-handle').hidden=p.position!=='floating';bar.hidden=p.groups.length===0;
 }
 save(){return write(STORAGE,this.layout);}
 reset(){this.focused=false;this.layout=defaultLayout();this.render();this.save();this.onReset();}
 bindProfiles(){
  $('workspace-layout-close').onclick=()=>$('workspace-layout-dialog').close();
  $('workspace-layout-preset').onchange=e=>{if(!e.target.value)return;this.layout=layoutPreset(e.target.value);this.focused=false;this.render();this.save();this.renderProfiles();this.status('Preset applied.');};
  $('workspace-layout-profile').onchange=()=>this.renderProfiles(false);
  $('workspace-layout-load').onclick=()=>{const value=$('workspace-layout-profile').value,p=this.profiles[Number(value)];if(value===''||!p)return;this.layout=normalizeLayout(p.layout);this.focused=false;this.render();this.save();this.renderProfiles();this.status('Loaded '+p.name+'.');};
  $('workspace-layout-delete').onclick=()=>{
   const value=$('workspace-layout-profile').value,p=this.profiles[Number(value)];if(value===''||!p||!window.confirm('Delete saved layout “'+p.name+'”?'))return;
   this.profiles.splice(Number(value),1);const saved=write(PROFILES,this.profiles);$('workspace-layout-profile').value='';this.renderProfiles();this.status(saved?'Deleted '+p.name+'.':'Deleted for this session; browser storage unavailable.',!saved);
  };
  $('workspace-layout-save-form').onsubmit=e=>{
   e.preventDefault();try{
    const name=$('workspace-layout-name').value.trim(),existing=this.profiles.find(p=>p.name.toLowerCase()===name.toLowerCase());if(existing&&!window.confirm('Replace saved layout “'+existing.name+'”?'))return;
    this.profiles=saveProfile(this.profiles,name,this.layout);const saved=write(PROFILES,this.profiles);this.renderProfiles();$('workspace-layout-profile').value=String(this.profiles.findIndex(p=>p.name===name));this.renderProfiles(false);this.status(saved?'Saved '+name+'.':'Saved for this session; browser storage unavailable.',!saved);
   }catch(error){this.status(error.message,true);}
  };
  $('workspace-toolbar-form').onsubmit=e=>{
   e.preventDefault();this.layout.toolbar=normalizeToolbar({position:$('workspace-toolbar-position').value,groups:[...$('workspace-toolbar-groups').querySelectorAll('input:checked')].map(i=>i.value)});
   this.applyToolbar();this.save();this.onChange();this.status('Graphic Viewer toolbar updated.');
  };
 }
 openProfiles(){this.renderProfiles();this.status('Layouts are stored in this browser.');$('workspace-layout-dialog').showModal();}
 renderProfiles(rebuild=true){
  const select=$('workspace-layout-profile'),selected=select.value;
  if(rebuild){
   select.replaceChildren(new Option('Choose a saved layout',''),...this.profiles.map((p,i)=>new Option(p.name,String(i))));if(selected!==''&&this.profiles[Number(selected)])select.value=selected;
   $('workspace-layout-preset').value='';const groups=$('workspace-toolbar-groups');groups.replaceChildren();
   for(const id of DEFAULT_TOOLBAR_GROUPS){const label=el('label','workspace-toolbar-check'),input=el('input');input.type='checkbox';input.value=id;input.checked=this.layout.toolbar.groups.includes(id);label.append(input,document.createTextNode(TOOL[id]));groups.append(label);}
   $('workspace-toolbar-position').value=this.layout.toolbar.position;
  }
  const valid=select.value!==''&&!!this.profiles[Number(select.value)];$('workspace-layout-load').disabled=$('workspace-layout-delete').disabled=!valid;
  if(valid)$('workspace-layout-name').value=this.profiles[Number(select.value)].name;
 }
 status(text,error=false){const node=$('workspace-layout-status');node.textContent=text;node.classList.toggle('error',error);}
 // A hidden Study cannot retain an expanded overlay or a claimed pointer.
 suspend(){this.cancelDrag();this.closeAuto();}
}
