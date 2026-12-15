import {Matrix4,Vector3,Box3} from 'three';
import {PlacementGizmo} from './placement-gizmo.js';
import {pivotFrame,translationOf,poseValues,relativePose,absolutePivot,relativeIncrement,deltaForPivot,snapPivot,placementChanged,rigidMatrix} from './placement-model.js';
const $=id=>document.getElementById(id);
const fields=['x','y','z','a','b','c'];
const fmt=n=>Number(n.toFixed(4)).toString();
const storage='taelox.placement.preferences.v1';
function read(){try{return JSON.parse(localStorage.getItem(storage))??{};}catch{return {};}}
function save(value){try{localStorage.setItem(storage,JSON.stringify(value));}catch{}}
export class PlacementWorkspace{
 constructor(options){
  Object.assign(this,options);this.session=null;this.gizmo=null;this.snapping=false;this.dragBase=null;this.lastCheck=0;this.lastGate='';
  const prefs=read();
  $('placement-mode').value=prefs.mode==='rotate'?'rotate':'translate';
  $('placement-step').value=Number.isFinite(prefs.linear)&&prefs.linear>0&&prefs.linear<=1000?prefs.linear:10;
  $('placement-angle-step').value=Number.isFinite(prefs.angular)&&prefs.angular>0&&prefs.angular<=180?prefs.angular:5;
  $('placement-step-snap').checked=prefs.snap===true;$('placement-planes').checked=prefs.planes!==false;
  $('open-placement').onclick=()=>this.open();
  $('placement-undo').onclick=()=>this.historyAction('undo');
  $('placement-redo').onclick=()=>this.historyAction('redo');
  $('placement-close').onclick=$('placement-cancel').onclick=()=>this.cancel();
  $('placement-reset').onclick=()=>this.reset();
  $('placement-apply').onclick=()=>this.apply();
  $('placement-snap-pick').onclick=()=>{if(this.session){this.snapping=!this.snapping;this.render();}};
  for(const id of ['placement-mode','placement-step-snap','placement-step','placement-angle-step','placement-planes'])$(id).onchange=()=>{
   try{this.settings();this.remember();this.render();}catch(error){this.message(error.message,true);}
  };
  $('placement-reference').onchange=$('placement-relative-to').onchange=()=>{this.render();};
  $('placement-pivot').onchange=()=>{if(this.session)this.changePivot();};
  $('placement-absolute-form').onsubmit=e=>{e.preventDefault();this.numeric(false);};
  $('placement-relative-form').onsubmit=e=>{e.preventDefault();this.numeric(true);};
  window.addEventListener('blur',()=>{if(this.snapping){this.snapping=false;this.render();}});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)this.gizmo?.cancelDrag();});
  this.refresh();
 }
 settings(){
  const linearStep=Number($('placement-step').value),angleStep=Number($('placement-angle-step').value);
  if(!(linearStep>=.001&&linearStep<=1000&&angleStep>=.001&&angleStep<=180))throw Error('Snap steps must be 0.001–1000 mm and 0.001–180 degrees.');
  return {linearStep,angleStep,snap:$('placement-step-snap').checked,mode:$('placement-mode').value,planes:$('placement-planes').checked};
 }
 remember(){const s=this.settings();save({mode:s.mode,linear:s.linearStep,angular:s.angleStep,snap:s.snap,planes:s.planes});}
 ensureGizmo(){
  const vp=this.getViewport();if(!vp)throw Error('Graphic Viewer unavailable.');
  if(!this.gizmo)this.gizmo=new PlacementGizmo(vp,{settings:()=>this.settings(),isSnapping:()=>this.snapping,snap:e=>this.snap(e),
   begin:()=>{this.dragBase=this.session?.current.clone();$('placement-apply').disabled=true;},preview:(next,start)=>{if(this.session&&this.dragBase)this.setCurrent(deltaForPivot(start,next).multiply(this.dragBase));},end:()=>{this.dragBase=null;this.render();},message:m=>this.message(m,true)});
 }
 open(){
  if(this.session)return;
  if(!this.available())return;
  try{
   this.beforeOpen();this.ensureGizmo();
   const ctx=this.capture();
   if(!ctx.entries.length)throw Error('Select movable object roots or locations in one operation.');
   const first=ctx.entries[0],box=new Box3();
   for(const entry of ctx.entries){if(entry.bounds&&!entry.bounds.isEmpty())box.union(entry.bounds);else box.expandByPoint(translationOf(entry.world));}
   const center=box.isEmpty()?translationOf(first.world):box.getCenter(new Vector3());
   const frames=new Map([['world',{name:'WORLD / Working frame',matrix:new Matrix4()}],['parent',{name:first.parentName??'Owning frame',matrix:first.parent.clone()}],...ctx.frames.map(f=>[f.id,f])]);
   this.session={...ctx,first:first.world.clone(),center,frames,original:first.world.clone(),current:first.world.clone()};
   $('placement-reference').replaceChildren(new Option('Self','self'),...Array.from(frames,([id,f])=>new Option(f.name,id)));
   $('placement-relative-to').replaceChildren(...Array.from(frames,([id,f])=>new Option(f.name,id)));
   $('placement-reference').value='self';$('placement-relative-to').value='world';
   $('placement-pivot').value=ctx.entries.length>1?'center':'self';
   this.changePivot(false);this.gizmo.setPreview(ctx.entries);
   $('placement-panel').hidden=false;
   $('placement-targets').textContent=ctx.entries.map(e=>e.name).join(' · ');
   this.message('Drag a handle or enter coordinates. Apply commits the preview.');
   this.render();this.refresh();this.onChange();this.fit();
  }catch(error){this.cancel();this.toast(error.message,true);}
 }
 changePivot(render=true){
  const s=this.session;if(!s)return;
  this.gizmo?.cancelDrag();
  const delta=deltaForPivot(s.original,s.current);
  const origin=$('placement-pivot').value==='center'?s.center:translationOf(s.first);
  const original=pivotFrame(origin,s.first);
  s.original=original;s.current=delta.multiply(original);
  if(render)this.render();
 }
 axes(){const s=this.session;return $('placement-reference').value==='self'?s.current:s.frames.get($('placement-reference').value)?.matrix??new Matrix4();}
 relativeFrame(){return this.session.frames.get($('placement-relative-to').value)?.matrix??new Matrix4();}
 setCurrent(next){
  try{rigidMatrix(next);poseValues(next).forEach(n=>{if(!Number.isFinite(n)||Math.abs(n)>1e8)throw Error('Placement outside supported coordinate range.');});this.session.current=next;this.render();return true;}
  catch(error){this.message(error.message,true);return false;}
 }
 numeric(relative){
  if(!this.session)return;
  const prefix=relative?'placement-delta-':'placement-value-';
  const raw=fields.map(key=>$(prefix+key).value);
  try{
   if(raw.some(v=>!v.trim()))throw Error('Enter all six coordinates.');
   const values=raw.map(Number);
   if(this.setCurrent(relative?relativeIncrement(this.session.current,this.axes(),values):absolutePivot(values,this.relativeFrame()))){
    if(relative)for(const key of fields)$(prefix+key).value='0';
    this.message('Candidate placement updated. Apply commits the preview.');
   }
  }catch(error){this.message(error.message,true);}
 }
 snap(event){
  if(!this.session)return;
  try{
   const point=this.captureSnap(event,this.session);
   if(!point)throw Error('Pick a visible geometry point outside the manipulated objects.');
   this.snapping=false;if(this.setCurrent(snapPivot(this.session.current,point)))this.message('Pivot snapped to the picked geometry point.');
  }catch(error){this.message(error.message,true);}
 }
 reset(){if(this.session){this.gizmo?.release();this.dragBase=null;this.snapping=false;this.session.current=this.session.original.clone();this.render();this.message('Original placement restored in preview.');}}
 render(){
  const s=this.session;if(!s)return;
  try{
   const config=this.settings(),delta=deltaForPivot(s.original,s.current);
   this.gizmo.set(pivotFrame(translationOf(s.current),this.axes()),config.mode,config.planes);
   this.gizmo.previewDelta(delta);
   const values=relativePose(s.current,this.relativeFrame());
   fields.forEach((key,i)=>{if(document.activeElement!==$('placement-value-'+key))$('placement-value-'+key).value=fmt(values[i]);});
   $('placement-apply').disabled=!placementChanged(s.original,s.current)||!!this.gizmo.drag;
   $('placement-snap-pick').setAttribute('aria-pressed',String(this.snapping));
   $('placement-snap-pick').textContent=this.snapping?'Cancel point snap':'Snap pivot to point';
   $('placement-snap-note').textContent=this.snapping?'Click a visible destination using the current Pick Intent.':'Drag axes, planes or rotation rings. Point snap preserves orientation.';
  }catch(error){this.message(error.message,true);}
 }
 message(text,error=false){$('placement-status').textContent=text;$('placement-status').classList.toggle('error',error);}
 apply(){
  const s=this.session;if(!s||this.gizmo?.drag)return;
  try{
   this.settings();
   if(!this.valid(s))throw Error('Selection or engineering context changed. Reopen Placement Manipulator.');
   const delta=deltaForPivot(s.original,s.current);
   if(!placementChanged(s.original,s.current))return;
   const plan=this.prepare(s,delta);
   this.close(false);
   this.commit(s,plan);this.toast('Placement applied. Recheck path verification and collisions.');
  }catch(error){this.message(error.message,true);this.toast(error.message,true);}
 }
 close(notify=true){
  this.session=null;this.snapping=false;this.dragBase=null;this.gizmo?.hide();$('placement-panel').hidden=true;
  for(const key of fields)$('placement-delta-'+key).value='0';
  this.refresh();if(notify)this.onChange();
 }
 cancel(){if(this.session)this.close();}
 historyAction(direction){
  if(this.session)return;
  try{this.restoreHistory(direction);this.refresh();}catch(error){this.toast(error.message,true);}
 }
 refresh(){
  const active=!!this.session;
  $('open-placement').disabled=active||!this.available();
  $('open-placement').setAttribute('aria-pressed',String(active));
  $('placement-undo').disabled=active||!this.history.undoLabel;
  $('placement-redo').disabled=active||!this.history.redoLabel;
  $('placement-undo').title=this.history.undoLabel?'Undo '+this.history.undoLabel:'Undo object placement';
  $('placement-redo').title=this.history.redoLabel?'Redo '+this.history.redoLabel:'Redo object placement';
  this.registry?.refresh();
 }
 tick(now){
  if(!this.session)return;
  if(now-this.lastCheck>=200){this.lastCheck=now;if(!this.valid(this.session)){this.cancel();this.toast('Placement preview cancelled: context changed.');}}
 }
 fit(){
  const panel=$('placement-panel');if(panel.hidden)return;
  const vp=this.getViewport()?.element.getBoundingClientRect(),bounds=panel.getBoundingClientRect();
  const bottom=Math.min(innerHeight,vp?.bottom??innerHeight)-8;
  const top=Math.max(34,Math.min(bounds.top,bottom-150));
  panel.style.top=top+'px';panel.style.maxHeight=Math.max(150,bottom-top)+'px';
  if(panel.style.left)panel.style.left=Math.max(0,Math.min(bounds.left,innerWidth-bounds.width))+'px';
 }
}
