import {JogHold,normalizeJogPreferences,jointLimitState,jogConfiguration,jointJog,cartesianJogTarget,solveJogTarget,absoluteJogTarget,jogAmount,locationJogError} from './robot-jog.js';
import {activeAssignment,frameDefinition} from './frames.js';
const $=id=>document.getElementById(id);
const STORAGE='taelox.robot-center.v1';
const fmt=(n,d=2)=>Number.isFinite(n)?Number(n.toFixed(d)).toString():'—';
const refLabels={world:'WORLD',robot:'Robot base',base:'Active base',tool:'Tool / TCP'};
function load(){try{return normalizeJogPreferences(JSON.parse(localStorage.getItem(STORAGE)));}catch{return normalizeJogPreferences();}}
function save(prefs){try{localStorage.setItem(STORAGE,JSON.stringify(prefs));}catch{}}
const optionKey=options=>JSON.stringify(options);
function updateOptions(select,options,value){
 const key=optionKey(options);
 if(select.dataset.optionsKey!==key){select.replaceChildren(...options.map(([id,label])=>new Option(label,id)));select.dataset.optionsKey=key;}
 if(select.value!==value)select.value=value;
}
export class RobotCenterWorkspace{
 constructor(options){
  Object.assign(this,options);
  this.panel=$('robot-center');this.hold=new JogHold();this.prefs=load();
  this.held=null;this.suppressClickUntil=0;this.lastDiagnostic=0;this.diagnosticKey='';
  for(const id of ['home','set-start','teach-target','update-target','go-to-location','path-undo','path-redo','center-stop-jog']){
   const button=document.createElement('button');button.className='center-command';
   $('center-actions').append(this.registry.register(id,button,{iconOnly:false}));
  }
  for(const [id,key] of [['center-jog-mode','mode'],['center-jog-reference','reference'],['jog-step','linearStep'],['center-angle-step','angularStep'],['center-override','override'],['center-limit-jumps','limitJumps']]){
   const control=$(id);
   control.addEventListener('change',()=>{
    this.stop('Jog settings changed');
    const value=control.type==='checkbox'?control.checked:control.type==='number'||control.type==='range'||['linearStep','angularStep','override'].includes(key)?Number(control.value):control.value;
    this.prefs=normalizeJogPreferences({...this.prefs,[key]:value});
    this.applyPreferences();save(this.prefs);this.sync(true);
   });
  }
  $('center-override').addEventListener('input',()=>{$('center-override-value').textContent=$('center-override').value+'%';});
  $('center-operation').onchange=e=>{this.stop('Operation changed');this.activatePath(e.target.value);};
  $('center-location').onchange=e=>{this.stop('Location changed');if(e.target.value)this.selectLocation(e.target.value);};
  $('center-stop-jog').onclick=()=>this.stop('Jog stopped');
  $('center-joint-jog').onclick=()=>this.openTab('joint');
  $('center-cartesian-jog').onclick=()=>this.openTab('cartesian');
  $('center-teach-pendant').onclick=()=>{this.open();this.setView('pendant');};
  $('center-toggle-view').onclick=()=>this.setView(this.prefs.view==='pendant'?'center':'pendant');
  for(const container of [$('joint-inputs'),$('cartesian-buttons')]){
   container.addEventListener('pointerdown',e=>this.pointerDown(e));
   container.addEventListener('lostpointercapture',e=>{if(this.held?.pointerId===e.pointerId)this.stop('Pointer released');},true);
   container.addEventListener('click',e=>this.click(e));
   container.addEventListener('keydown',e=>this.keyDown(e));
   container.addEventListener('keyup',e=>this.keyUp(e));
   container.addEventListener('focusout',e=>{if(this.held?.button===e.target)this.stop('Focus changed');});
  }
  window.addEventListener('pointerup',e=>{if(this.held?.pointerId===e.pointerId)this.stop('Jog released');},true);
  window.addEventListener('pointercancel',e=>{if(this.held?.pointerId===e.pointerId)this.stop('Jog cancelled');},true);
  document.addEventListener('pointerdown',e=>{if(this.held&&!this.held.button.contains(e.target))this.stop('Control changed');},true);
  window.addEventListener('blur',()=>this.stop('Window lost focus'));
  document.addEventListener('visibilitychange',()=>{if(document.hidden)this.stop('Page hidden');});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&this.hold.session){e.preventDefault();this.stop('Jog cancelled');}},true);
  this.applyPreferences();this.refresh();this.sync(true);
 }
 applyPreferences(){
  $('center-jog-mode').value=this.prefs.mode;
  $('center-jog-reference').value=this.prefs.reference;
  $('jog-step').value=String(this.prefs.linearStep);
  $('center-angle-step').value=String(this.prefs.angularStep);
  $('center-override').value=String(this.prefs.override);
  $('center-override-value').textContent=this.prefs.override+'%';
  $('center-limit-jumps').checked=this.prefs.limitJumps;
  this.panel.dataset.jogView=this.prefs.view;
  $('center-toggle-view').textContent=this.prefs.view==='pendant'?'Center view':'Pendant view';
  $('center-mode-note').textContent=this.prefs.mode==='continuous'?'Hold a direction button to jog. Release to stop.':'Click a direction button for one increment.';
 }
 setView(view){this.stop('View changed');this.prefs=normalizeJogPreferences({...this.prefs,view});this.applyPreferences();save(this.prefs);this.fit();}
 openTab(tab){this.open();$(tab==='joint'?'joints-tab':'tcp-tab').click();this.sync(true);}
 context(){
  const c=this.getContext();
  return c?.allowed&&!this.panel.hidden&&!document.hidden&&document.hasFocus()?c:null;
 }
 token(c=this.context()){
  if(!c)return null;
  return JSON.stringify([c.owner.robotId,c.owner.pathId,activeAssignment(c.robot),c.model.id,c.model.joints.length,this.prefs]);
 }
 request(button){
  if(!button||button.disabled)return null;
  const sign=Number(button.dataset.jogSign);
  if(button.hasAttribute('data-jog-joint'))return {kind:'joint',index:Number(button.dataset.jogJoint),sign};
  if(button.hasAttribute('data-jog-axis'))return {kind:'cartesian',axis:button.dataset.jogAxis,sign};
  return null;
 }
 direction(event){return event.target.closest('[data-jog-sign]');}
 pointerDown(event){
  if(this.prefs.mode!=='continuous'||event.button!==0||!event.isPrimary)return;
  const button=this.direction(event),request=this.request(button);if(!request)return;
  event.preventDefault();button.focus({preventScroll:true});
  this.suppressClickUntil=performance.now()+750;
  if(!this.start(request,button,{pointerId:event.pointerId}))return;
  try{button.setPointerCapture(event.pointerId);}catch{this.stop('Pointer capture unavailable');}
 }
 keyDown(event){
  const button=this.direction(event),request=this.request(button);
  if(!request||![' ','Enter'].includes(event.key))return;
  if(event.repeat){event.preventDefault();event.stopPropagation();return;}
  if(this.prefs.mode!=='continuous')return;
  event.preventDefault();event.stopPropagation();
  this.suppressClickUntil=performance.now()+750;
  this.start(request,button,{key:event.key});
 }
 keyUp(event){
  if(this.held?.key===event.key){event.preventDefault();event.stopPropagation();this.stop('Jog released');}
 }
 click(event){
  const button=this.direction(event),request=this.request(button);if(!request)return;
  event.preventDefault();
  if(this.prefs.mode==='continuous'){
   // An accessibility-generated click with no physical hold is one increment.
   if(this.hold.session||performance.now()<this.suppressClickUntil||event.detail!==0)return;
  }
  this.increment(request);
 }
 start(request,button,input){
  if(this.hold.session)return false;
  this.beforeJog();
  const c=this.context(),token=this.token(c);
  if(!c||!token){this.status('Select a robot and finish the active edit or simulation first.',true);return false;}
  if(!this.hold.begin(request,token,performance.now()))return false;
  this.held={button,...input};button.classList.add('center-held');button.setAttribute('aria-pressed','true');
  this.status('Jogging · release to stop');this.onHoldChange?.();this.refresh();return true;
 }
 increment(request){
  this.beforeJog();
  const c=this.context();
  if(!c){this.status('Jog is unavailable in the current context.',true);return;}
  try{const result=this.step(request,null);if(result.changed)this.persist();this.status(result.limited?'Joint limit reached':result.message??'Increment complete',!!result.limited);}
  catch(error){this.status(error.message,true);this.toast(error.message,true);}
 }
 step(request,dt){
  const c=this.context();if(!c)throw Error('Jog context changed.');
  const amount=jogAmount(request,c.model,this.prefs,dt);
  const result=request.kind==='joint'?jointJog(c.model,c.robot.currentJoints,request.index,amount):
   solveJogTarget(c.robot,c.model,c.robot.currentJoints,cartesianJogTarget(c.robot,c.model,c.robot.currentJoints,this.prefs.reference,request.axis,amount),{limitJumps:this.prefs.limitJumps});
  if(result.changed)this.applyJoints(result.joints,false);
  if(this.hold.session)this.status('Jogging · release to stop');
  return {...result,message:request.kind==='cartesian'?'IK solved · '+fmt(result.positionError*1000,3)+' mm residual':'Joint increment complete'};
 }
 absolute(pose){
  this.beforeJog();const c=this.context();
  if(!c){this.status('Jog is unavailable in the current context.',true);return;}
  try{
   const result=solveJogTarget(c.robot,c.model,c.robot.currentJoints,absoluteJogTarget(c.robot,c.model,pose),{limitJumps:this.prefs.limitJumps});
   if(result.changed)this.applyJoints(result.joints,true);
   this.status('IK solved · '+fmt(result.positionError*1000,3)+' mm residual');this.sync(true);
  }catch(error){this.status(error.message,true);this.toast(error.message,true);}
 }
 tick(now){
  if(!this.hold.session)return;
  const token=this.held?.button.isConnected&&!this.held.button.disabled?this.token():null;
  const result=this.hold.tick(now,token,(request,dt)=>this.step(request,dt));
  if(result)this.finish(result);
 }
 stop(reason='Jog stopped'){
  const result=this.hold.end(reason);if(result)this.finish(result);
 }
 finish(result){
  const held=this.held;this.held=null;
  if(held){
   this.suppressClickUntil=performance.now()+400;
   held.button.classList.remove('center-held');held.button.removeAttribute('aria-pressed');
   try{if(held.pointerId!==undefined&&held.button.hasPointerCapture(held.pointerId))held.button.releasePointerCapture(held.pointerId);}catch{}
  }
  if(result.moved)this.persist();
  const error=/limit|unreachable|continuity|invalid|solution|locked/i.test(result.reason);
  this.status(result.reason,error);this.sync(true);this.onHoldChange?.();this.refresh();
 }
 refresh(){
  const c=this.getContext(),available=!!c?.model.joints.length,allowed=!!c?.allowed&&!this.panel.hidden;
  $('center-joint-jog').disabled=$('center-cartesian-jog').disabled=$('center-teach-pendant').disabled=!available;
  $('center-stop-jog').disabled=!this.hold.session;
  const active=c?.path;
  $('center-operation').disabled=!available||!c?.allowed;
  $('center-location').disabled=!active?.targets.length||!c?.allowed;
  if(c){
   updateOptions($('center-operation'),c.robot.paths.map(p=>[p.id,p.name]),active?.id??'');
   updateOptions($('center-location'),[['','Select location…'],...(active?.targets??[]).map(t=>[t.id,t.name])],c.selected?.id??'');
   $('center-operation-context').textContent=active?.id?'Current operation · '+active.name:'No current operation';
  }else{
   updateOptions($('center-operation'),[],'');updateOptions($('center-location'),[['','Select location…']],'');
   $('center-operation-context').textContent='No robot selected';
  }
  for(const button of this.panel.querySelectorAll('[data-jog-sign]'))button.disabled=!allowed;
  for(const input of this.panel.querySelectorAll('[data-joint],#tcp-inputs input,#apply-tcp,#active-tool,#active-base,#tool-length'))input.disabled=!allowed||!!this.hold.session;
  this.registry.refresh();this.sync();
 }
 sync(force=false){
  if(this.panel.hidden)return;
  const c=this.getContext();if(!c?.model.joints.length)return;
  const axes=jointLimitState(c.model,c.robot.currentJoints);
  axes.forEach((axis,i)=>{
   const row=$('joint-inputs').querySelector('[data-center-axis="'+i+'"]');if(!row)return;
   row.dataset.limit=axis.state;
   const marker=row.querySelector('.center-limit-fill');marker.style.width=100*axis.fraction+'%';
   const label=row.querySelector('.center-limit-state');
   label.textContent=axis.state==='limit'?'Limit':axis.state==='near'?'Near limit':axis.state==='invalid'?'Invalid':'OK';
   label.title='Remaining margin: '+fmt(axis.margin)+' '+axis.unit;
  });
  const near=axes.filter(a=>a.state!=='ok');
  $('center-limit-summary').textContent=near.length?near.map(a=>a.name+' '+(a.state==='near'?'near limit':a.state)).join(' · '):'All joints within limits';
  $('center-limit-summary').dataset.state=near.some(a=>a.state==='limit'||a.state==='invalid')?'error':near.length?'warning':'ok';
  const selected=c.selected;
  if(selected){
   const e=locationJogError(c.robot,c.model,selected);
   $('center-location-delta').textContent='TCP difference to '+selected.name+': '+fmt(e.mm,3)+' mm · '+fmt(e.degrees,3)+'°';
  }else $('center-location-delta').textContent='Select one location to compare or update its taught pose.';
  const assignment=activeAssignment(c.robot);
  $('center-coordinate-note').textContent='Jog axes: '+refLabels[this.prefs.reference]+' · TCP pose fields: '+frameDefinition(c.robot,'base',assignment.baseId).name;
  const key=JSON.stringify([c.owner.robotId,c.model,assignment,c.robot.toolLength,c.robot.frames?.tools,c.robot.currentJoints]);
  const now=performance.now();
  if(!force&&(key===this.diagnosticKey||now-this.lastDiagnostic<120))return;
  this.diagnosticKey=key;this.lastDiagnostic=now;
  const config=jogConfiguration(c.robot,c.model);
  $('center-config-rank').textContent=config.metric.rank+' / '+Math.min(6,config.metric.activeDof)+' rank';
  $('center-config-ratio').textContent=config.metric.ratio===null?'—':config.metric.ratio.toExponential(2);
  $('center-config-state').textContent=config.state==='regular'?(config.fullPose?'Regular':'Limited DOF'):config.state==='near'?'Near singular':config.state==='singular'?'Singular':'Unavailable';
  $('center-config-state').dataset.state=config.state==='regular'?(config.fullPose?'ok':'warning'):config.state==='near'?'warning':'error';
  $('center-config-turns').textContent=config.axes.filter(a=>a.turn!==null).map(a=>a.name+' '+a.sign+' / '+a.turn).join(' · ')||'No rotary axes';
 }
}
