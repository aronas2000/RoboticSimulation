import {emptySequence,validateSequence,MAX_SEQUENCE_STEPS,ownerKey,removeStep,moveStep} from './sequence-model.js';
import {sampleSequence,sequenceStepTime} from './sequence-schedule.js';
const $=id=>document.getElementById(id);
const el=(tag,cls,text)=>{const node=document.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};
const ns='http://www.w3.org/2000/svg';
const svg=(tag,attrs)=>{const node=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))node.setAttribute(k,String(v));return node;};
const labels={operation:'Operation',wait:'Timed wait',signal:'Set event',await:'Wait event'};
const fmt=n=>Number.isFinite(n)?n.toFixed(2):'—';
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const colors=['#52b8d4','#e2a957','#76bf98','#ae93dc','#de8585','#8daed4'];
export class SequenceWorkspace{
 constructor(options){
  Object.assign(this,options);this.plan=null;this.job=null;this.signature=null;this.selected=null;this.time=0;this.playing=false;this.previewing=false;this.history=[];this.future=[];this.lastTick=0;this.lastRender=0;this.error=null;this.zoom=1;this.viewKey=null;this.editId=null;
  $('open-sequence-editor').onclick=()=>{this.open();this.refresh();};
  $('sequence-add-operation').onclick=()=>this.edit('operation');
  $('sequence-add-selected').onclick=()=>this.addSelected();
  $('sequence-add-wait').onclick=()=>this.edit('wait');
  $('sequence-add-signal').onclick=()=>this.edit('signal');
  $('sequence-add-await').onclick=()=>this.edit('await');
  $('sequence-edit').onclick=()=>{const s=this.step();if(s)this.edit(s.kind,s);};
  $('sequence-delete').onclick=()=>this.deleteSelected();
  $('sequence-up').onclick=()=>this.move(-1);$('sequence-down').onclick=()=>this.move(1);
  $('sequence-undo').onclick=()=>this.restoreHistory(-1);$('sequence-redo').onclick=()=>this.restoreHistory(1);
  $('sequence-compile').onclick=()=>{this.open();this.compile();};
  $('sequence-rate').onchange=e=>this.onRate?.(e.target.value);
  $('sequence-play').onclick=()=>{this.open();this.toggle();};
  $('sequence-stop').onclick=()=>this.stopPreview();
  $('sequence-prev').onclick=()=>this.seekBoundary(-1);$('sequence-next').onclick=()=>this.seekBoundary(1);
  $('sequence-timeline').oninput=e=>{this.playing=false;this.seek(Number(e.target.value));};
  $('sequence-jump').onsubmit=e=>{e.preventDefault();this.playing=false;this.seek(Number($('sequence-jump-time').value));};
  $('sequence-zoom').onchange=e=>{this.zoom=Number(e.target.value);this.renderChart();};
  $('sequence-step-cancel').onclick=()=>$('sequence-step-dialog').close();
  $('sequence-step-kind').onchange=()=>this.refreshForm(true);
  $('sequence-step-robot').onchange=()=>this.refreshForm(true);
  $('sequence-step-form').onsubmit=e=>{e.preventDefault();this.saveForm();};
  $('sequence-step-dialog').addEventListener('close',()=>{if(!$('sequence-step-dialog').open)this.editId=null;});
  document.addEventListener('pointerdown',e=>{
   if(this.previewing&&!e.target.closest('#sequence-editor,#viewport,#engineering-context-bar,[data-command^="context-"],[data-command="sequence-play"],[data-command="sequence-stop"]'))this.stopPreview();
  },true);
  document.addEventListener('keydown',e=>{
   if(this.previewing&&e.key==='Escape'){e.preventDefault();e.stopPropagation();this.stopPreview();}
   else if(this.previewing&&!(e.code==='Space'&&!e.target.closest('button,input,select,textarea,[contenteditable]'))&&!e.target.closest('#sequence-editor,#viewport,#engineering-context-bar,[data-command^="context-"],[data-command="sequence-play"],[data-command="sequence-stop"]'))this.stopPreview();
  },true);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)this.stopPreview();});
  window.addEventListener('blur',()=>this.stopPreview());
  this.refresh();
 }
 get sequence(){return this.getStudy().sequence??emptySequence();}
 addSelected(){
  const ops=this.getOperations(),keys=new Set(this.getSelectedOperations().map(o=>ownerKey(o.robotId,o.pathId)));
  const selected=ops.filter(o=>keys.has(ownerKey(o.robotId,o.pathId)));
  if(!selected.length){this.toast('Select one or more operations in the Operation Viewer.',true);return;}
  if(this.sequence.steps.length+selected.length>MAX_SEQUENCE_STEPS){this.toast('Sequence step limit exceeded.',true);return;}
  this.open();const added=selected.map(o=>({id:crypto.randomUUID(),kind:'operation',name:o.path.name,robotId:o.robotId,pathId:o.pathId,after:[],delay:0}));
  this.change('Add selected operations',{version:1,steps:[...this.sequence.steps,...added]},added.at(-1).id);
 }
 step(){return this.sequence.steps.find(s=>s.id===this.selected);}
 token(){
  const seq=this.sequence,keys=new Set(seq.steps.filter(s=>s.kind==='operation').map(s=>ownerKey(s.robotId,s.pathId)));
  const operations=this.getOperations().filter(op=>keys.has(ownerKey(op.robotId,op.pathId)));
  return {signature:JSON.stringify([this.getStudy().worldFrameId,seq,operations]),sequence:seq,operations};
 }
 status(message,error=false){const node=$('sequence-status');node.textContent=message;node.classList.toggle('error',error);}
 invalidate(){
  const t=this.token();
  if(this.signature!==null&&this.signature!==t.signature){
   this.stopPreview();this.cancelJob();this.plan=null;this.signature=null;this.error=null;this.time=0;this.status('Sequence changed. Build schedule to update timing.');
  }
 }
 reset(){
  this.stopPreview();this.cancelJob();this.plan=null;this.signature=null;this.selected=null;this.history=[];this.future=[];this.error=null;this.time=0;this.viewKey=null;this.status('Add operations and synchronization steps, then build the schedule.');this.refresh();
 }
 cancelJob(){if(this.job){this.job.worker.terminate();this.job=null;} }
 refresh(){
  this.invalidate();
  if(!this.step())this.selected=null;
  const seq=this.sequence,ops=this.getOperations(),robots=this.getRobots();
  const key=JSON.stringify([seq,ops.map(o=>[o.robotId,o.pathId,o.robotName,o.path.name]),robots,this.plan?.entries.map(e=>[e.id,e.start,e.end,e.critical]),this.error?.stepIds,this.zoom]);
  if(key!==this.viewKey){this.viewKey=key;this.renderTable(ops,robots);this.renderChart(robots);}
  this.paintSelection();this.controls();
 }
 paintSelection(){
  for(const row of $('sequence-rows').children){
   const selected=row.dataset.sequenceStep===this.selected;row.classList.toggle('selected',selected);
   row.querySelector('.sequence-row-select')?.setAttribute('aria-pressed',String(selected));
  }
  for(const bar of $('sequence-gantt').querySelectorAll('[data-sequence-bar]'))bar.classList.toggle('selected',bar.dataset.sequenceBar===this.selected);
 }
 change(label,next,selected=this.selected){
  try{
   const before=this.sequence,after=validateSequence(next,this.getStudy());
   if(same(before,after))return;
   this.stopPreview();this.cancelJob();this.commit(after);
   this.history.push({label,before:structuredClone(before),after:structuredClone(after)});if(this.history.length>60)this.history.shift();this.future=[];this.selected=selected;this.refresh();
  }catch(error){this.status(error.message,true);this.toast(error.message,true);}
 }
 restoreHistory(direction){
  const source=direction<0?this.history:this.future,dest=direction<0?this.future:this.history,c=source.at(-1);if(!c)return;
  try{
   const expected=direction<0?c.after:c.before,next=direction<0?c.before:c.after;
   if(!same(this.sequence,expected))throw Error('Sequence changed outside this history entry.');
   const valid=validateSequence(next,this.getStudy());
   this.stopPreview();this.cancelJob();this.commit(valid);source.pop();dest.push(c);this.refresh();
  }catch(error){this.status(error.message,true);this.toast(error.message,true);}
 }
 select(id){this.selected=id;this.refresh();this.onSelectStep?.(this.step());}
 move(direction){if(this.step())this.change('Reorder sequence',moveStep(this.sequence,this.selected,direction));}
 deleteSelected(){
  const s=this.step();if(!s)return;
  if(!window.confirm('Remove sequence step “'+s.name+'”? Explicit links to it will be removed. Robot paths are unchanged.'))return;
  this.change('Remove sequence step',removeStep(this.sequence,s.id),null);
 }
 edit(kind,step=null){
  if(!step&&this.sequence.steps.length>=MAX_SEQUENCE_STEPS){this.status('Sequence is full.',true);return;}
  this.stopPreview();this.editId=step?.id??null;
  const form=$('sequence-step-form'),robots=this.getRobots(),ops=this.getOperations(),preferred=this.getPreferred?.();
  form.reset();$('sequence-step-kind').value=kind;
  $('sequence-step-robot').replaceChildren(new Option('Cell / global', ''),...robots.map(r=>new Option(r.name,r.id)));
  $('sequence-step-robot').value=step?.robotId??preferred?.robotId??robots[0]?.id??'';
  if(step&&step.robotId===null)$('sequence-step-robot').value='';
  $('sequence-step-name').value=step?.name??'';
  $('sequence-step-delay').value=step?.delay??0;$('sequence-step-seconds').value=step?.seconds??1;$('sequence-step-signal').value=step?.signal??'';
  $('sequence-step-after').replaceChildren(...this.sequence.steps.filter(s=>s.id!==this.editId).map(s=>{const option=new Option(s.name+' · '+(robots.find(r=>r.id===s.robotId)?.name??'Cell'),s.id);option.selected=step?.after.includes(s.id)??false;return option;}));
  this.refreshForm(false);$('sequence-step-path').value=step?.pathId??preferred?.pathId??$('sequence-step-path').value;
  if(!$('sequence-step-path').value)$('sequence-step-path').selectedIndex=0;
  if(!step&&kind==='operation')$('sequence-step-name').value=ops.find(o=>o.robotId===$('sequence-step-robot').value&&o.pathId===$('sequence-step-path').value)?.path.name??'';
  $('sequence-step-error').textContent='';$('sequence-step-dialog').showModal();
 }
 refreshForm(resetPath){
  const kind=$('sequence-step-kind').value,robot=$('sequence-step-robot'),path=$('sequence-step-path'),before=path.value;
  const operation=kind==='operation';
  if(operation&&!robot.value){const first=this.getRobots()[0];if(first)robot.value=first.id;}
  const ops=this.getOperations().filter(o=>o.robotId===robot.value);
  path.replaceChildren(...ops.map(o=>new Option(o.path.name,o.pathId)));
  if(ops.some(o=>o.pathId===before)&&!resetPath)path.value=before;
  $('sequence-path-field').hidden=!operation;path.required=operation;path.disabled=!operation;
  $('sequence-wait-field').hidden=kind!=='wait';$('sequence-step-seconds').required=kind==='wait';$('sequence-step-seconds').disabled=kind!=='wait';
  $('sequence-signal-field').hidden=!['signal','await'].includes(kind);$('sequence-step-signal').required=['signal','await'].includes(kind);$('sequence-step-signal').disabled=!['signal','await'].includes(kind);
 }
 saveForm(){
  try{
   const kind=$('sequence-step-kind').value,robotId=$('sequence-step-robot').value||null,pathId=$('sequence-step-path').value;
   const name=$('sequence-step-name').value.trim()||(kind==='operation'?this.getOperations().find(o=>o.robotId===robotId&&o.pathId===pathId)?.path.name:kind==='wait'?'Wait':(kind==='signal'?'Set ':'Wait ')+$('sequence-step-signal').value);
   const step={id:this.editId??crypto.randomUUID(),kind,name,robotId,delay:Number($('sequence-step-delay').value),after:[...$('sequence-step-after').selectedOptions].map(o=>o.value)};
   if(kind==='operation')step.pathId=pathId;if(kind==='wait')step.seconds=Number($('sequence-step-seconds').value);if(kind==='signal'||kind==='await')step.signal=$('sequence-step-signal').value.trim();
   const steps=this.editId?this.sequence.steps.map(s=>s.id===this.editId?step:s):[...this.sequence.steps,step];
   const next=validateSequence({version:1,steps},this.getStudy());
   const label=this.editId?'Edit sequence step':'Add sequence step';$('sequence-step-dialog').close();this.change(label,next,step.id);
  }catch(error){$('sequence-step-error').textContent=error.message;}
 }
 compile(){
  this.onScope?.();this.stopPreview();this.cancelJob();this.plan=null;this.error=null;this.time=0;
  try{
   const {signature,sequence,operations}=this.token();
   if(!sequence.steps.length)throw Error('Add at least one sequence step.');
   this.signature=signature;this.status('Building schedule and compiling robot motion…');const worker=new Worker(new URL('./sequence-worker.js',import.meta.url),{type:'module'}),job={worker,signature};this.job=job;
   worker.onmessage=({data})=>{
    if(this.job!==job)return;this.cancelJob();
    if(this.token().signature!==signature){this.signature=null;this.status('Inputs changed; rebuild schedule.');this.refresh();return;}
    if(data.error){this.error=data.error;this.status(data.error.message,true);}
    else{this.plan=data.plan;this.status('Schedule ready · '+fmt(this.plan.duration)+' s · '+this.plan.lanes.size+' moving robots · visual preview, not collision certified.');}
    this.viewKey=null;this.refresh();
   };
   worker.onerror=e=>{if(this.job!==job)return;this.cancelJob();this.error={message:e.message||'Sequence worker failed.',stepIds:[]};this.status(this.error.message,true);this.refresh();};
   worker.postMessage({sequence,operations});this.refresh();
  }catch(error){this.cancelJob();this.status(error.message,true);this.refresh();}
 }
 renderTable(ops,robots){
  const body=$('sequence-rows'),frag=document.createDocumentFragment(),stepById=new Map(this.sequence.steps.map(s=>[s.id,s])),timing=new Map(this.plan?.entries.map(e=>[e.id,e])??[]);
  for(const [i,s] of this.sequence.steps.entries()){
   const row=el('tr');row.dataset.sequenceStep=s.id;row.classList.toggle('selected',s.id===this.selected);row.classList.toggle('sequence-error',this.error?.stepIds?.includes(s.id)??false);
   const button=el('button','sequence-row-select',String(i+1));button.type='button';button.setAttribute('aria-label','Select '+s.name);button.setAttribute('aria-pressed',String(s.id===this.selected));button.onclick=()=>this.select(s.id);
   const first=el('td');first.append(button);row.append(first);
   const t=timing.get(s.id),op=s.kind==='operation'?ops.find(o=>o.robotId===s.robotId&&o.pathId===s.pathId):null;
   const detail=op?op.path.name:s.kind==='wait'?fmt(s.seconds)+' s':s.signal??'';
   for(const value of [s.name,robots.find(r=>r.id===s.robotId)?.name??'Cell',labels[s.kind],detail,s.after.map(id=>stepById.get(id)?.name??id).join(', ')||'—',fmt(s.delay),fmt(t?.start),fmt(t?.end)])row.append(el('td','',value));
   row.ondblclick=()=>this.edit(s.kind,s);row.onclick=e=>{if(!e.target.closest('button'))this.select(s.id);};frag.append(row);
  }
  body.replaceChildren(frag);$('sequence-empty').hidden=!!this.sequence.steps.length;
 }
 renderChart(robots=this.getRobots()){
  const host=$('sequence-gantt'),plan=this.plan;
  host.replaceChildren();if(!plan){host.append(el('p','sequence-placeholder',this.error?'Resolve schedule issues and build again.':'Build the schedule to see the multi-robot timeline.'));return;}
  const laneIds=[...new Set(this.sequence.steps.map(s=>s.robotId))],laneNames=new Map(robots.map(r=>[r.id,r.name]));
  const width=Math.max(650,Math.round(850*this.zoom)),left=145,right=15,rowH=30,top=23,height=top+laneIds.length*rowH+22,span=Math.max(1e-9,plan.duration),plot=width-left-right;
  const chart=svg('svg',{width,height,viewBox:'0 0 '+width+' '+height,role:'img','aria-label':'Coordinated sequence timeline with robot lanes and operation dependencies'});
  const x=t=>left+Math.max(0,Math.min(span,t))/span*plot;
  const y=id=>top+laneIds.indexOf(id)*rowH;
  const coords=new Map();
  for(let i=0;i<=10;i++){
   const tick=span*i/10,px=x(tick);chart.append(svg('line',{x1:px,y1:20,x2:px,y2:height-8,class:'sequence-gridline'}));
   const label=svg('text',{x:px,y:14,'text-anchor':i===0?'start':i===10?'end':'middle',class:'sequence-axis-text'});label.textContent=fmt(tick)+' s';chart.append(label);
  }
  laneIds.forEach((id,i)=>{
   const yy=y(id),bg=svg('rect',{x:0,y:yy,width,height:rowH,class:i%2?'sequence-lane odd':'sequence-lane'});chart.prepend(bg);
   const label=svg('text',{x:8,y:yy+14,class:'sequence-lane-name'});label.textContent=(id===null?'Cell':laneNames.get(id)??'Robot').slice(0,20);chart.append(label);
  });
  for(const e of plan.entries){
   const yy=y(e.robotId),a=x(e.start),b=x(e.end);coords.set(e.id,{a,b,y:yy+14});
   if(e.blocked>0||e.delay>0)chart.append(svg('rect',{x:x(e.laneReady),y:yy+19,width:Math.max(0,a-x(e.laneReady)),height:5,class:'sequence-wait-span'}));
  }
  for(const edge of plan.edges.filter(e=>e.types.includes('explicit')||e.types.includes('signal'))){
   const a=coords.get(edge.from),b=coords.get(edge.to);if(!a||!b)continue;
   const mid=(a.b+b.a)/2;chart.append(svg('path',{d:'M'+a.b+' '+a.y+' H'+mid+' V'+b.y+' H'+b.a,class:edge.types.includes('signal')?'sequence-edge signal':'sequence-edge'}));
  }
  for(const e of plan.entries){
   const p=coords.get(e.id),color=colors[laneIds.indexOf(e.robotId)%colors.length],g=svg('g',{'data-sequence-bar':e.id,tabindex:0,role:'button','aria-label':e.name+' '+fmt(e.start)+' to '+fmt(e.end)+' seconds',class:'sequence-bar'+(e.critical?' critical':'')+(this.selected===e.id?' selected':'')});
   const title=svg('title',{});title.textContent=e.name+' · '+labels[e.kind]+' · '+fmt(e.start)+'–'+fmt(e.end)+' s';g.append(title);
   if(e.duration===0)g.append(svg('path',{d:'M'+p.a+' '+(p.y-8)+' l8 8 -8 8 -8 -8 Z',fill:e.kind==='signal'?'#f4c35d':'#bfa4ff'}));
   else{
    const w=Math.max(2,p.b-p.a);g.append(svg('rect',{x:p.a,y:p.y-8,width:w,height:16,rx:3,fill:e.kind==='wait'?'#788797':color}));
    if(w>42){const text=svg('text',{x:p.a+5,y:p.y+4,class:'sequence-bar-label'});text.textContent=e.name.slice(0,Math.max(1,Math.floor((w-9)/6)));g.append(text);}
   }
   g.addEventListener('click',()=>this.select(e.id));g.addEventListener('dblclick',()=>{this.select(e.id);this.playing=false;this.seek(e.start);});g.addEventListener('keydown',ev=>{if(ev.key==='Enter'||ev.key===' '){ev.preventDefault();this.select(e.id);}});chart.append(g);
  }
  const cursor=svg('line',{id:'sequence-cursor',x1:x(this.time),x2:x(this.time),y1:18,y2:height-6,class:'sequence-cursor'});chart.append(cursor);this.chartScale={left,plot,span};
  chart.addEventListener('click',e=>{if(e.target.closest('[data-sequence-bar]'))return;const r=chart.getBoundingClientRect();if(r.width>0){this.playing=false;this.seek((e.clientX-r.left)/r.width*width-left<0?0:((e.clientX-r.left)/r.width*width-left)/plot*span);}});
  host.append(chart);this.renderProgress();
 }
 controls(){
  const selected=this.step(),i=this.sequence.steps.findIndex(s=>s.id===this.selected),busy=!!this.job,ready=!!this.plan&&this.plan.duration>0;
  for(const id of ['sequence-add-operation','sequence-add-wait','sequence-add-signal','sequence-add-await'])$(id).disabled=this.sequence.steps.length>=MAX_SEQUENCE_STEPS;
  $('sequence-add-operation').disabled||=!this.getOperations().length;
  $('sequence-add-selected').disabled=!this.getSelectedOperations().length||this.sequence.steps.length>=MAX_SEQUENCE_STEPS;
  $('sequence-edit').disabled=$('sequence-delete').disabled=!selected;
  $('sequence-up').disabled=i<=0;$('sequence-down').disabled=i<0||i>=this.sequence.steps.length-1;
  $('sequence-undo').disabled=!this.history.length;$('sequence-redo').disabled=!this.future.length;
  $('sequence-compile').disabled=busy||!this.sequence.steps.length;
  $('sequence-play').disabled=$('sequence-prev').disabled=$('sequence-next').disabled=$('sequence-timeline').disabled=$('sequence-jump-button').disabled=!ready;
  $('sequence-stop').disabled=!this.previewing;
  const playLabel=this.playing?'Pause':'Play',play=$('sequence-play');
  play.title=playLabel;play.setAttribute('aria-label',playLabel);
  play.querySelector('use').setAttribute('href',this.playing?'#i-pause':'#i-play');
  $('sequence-timeline').max=this.plan?.duration||1;$('sequence-jump-time').max=this.plan?.duration||0;
  $('sequence-duration').textContent=this.plan?'Cycle '+fmt(this.plan.duration)+' s':'Unscheduled';
  this.registry?.refresh();this.onTransport?.();
 }
 seek(time){
  if(!this.plan||this.plan.duration<=0||!Number.isFinite(time))return;
  this.onScope?.();
  if(this.token().signature!==this.signature){this.invalidate();this.refresh();return;}
  if(!this.previewing){
   const reason=this.canPreview();if(reason){this.status(reason,true);return;}
   try{this.beforePreview();this.previewing=true;}catch(error){this.restorePreview();this.status(error.message,true);return;}
  }
  try{
   this.time=Math.max(0,Math.min(this.plan.duration,time));const state=sampleSequence(this.plan,this.time);this.applyPreview(state);this.renderProgress(state);this.controls();
  }catch(error){this.stopPreview();this.status('Preview failed: '+error.message,true);}
 }
 toggle(){
  if(this.playing){this.playing=false;this.controls();return;}
  if(!this.plan)return;this.seek(this.time>=this.plan.duration-1e-7?0:this.time);
  if(this.previewing){this.playing=true;this.lastTick=performance.now();this.controls();}
 }
 seekBoundary(direction){if(this.plan){this.playing=false;this.seek(sequenceStepTime(this.plan,this.time,direction));}}
 renderProgress(sample=this.plan?sampleSequence(this.plan,this.time):null){
  $('sequence-timeline').value=this.time;if(document.activeElement!==$('sequence-jump-time'))$('sequence-jump-time').value=fmt(this.time);
  $('sequence-clock').textContent=fmt(this.time)+' / '+fmt(this.plan?.duration??0)+' s';
  const cursor=$('sequence-cursor');if(cursor&&this.chartScale){const {left,plot,span}=this.chartScale,px=left+this.time/span*plot;cursor.setAttribute('x1',px);cursor.setAttribute('x2',px);}
  const active=new Set(sample?.active??[]);
  for(const row of $('sequence-rows').children)row.classList.toggle('running',this.previewing&&active.has(row.dataset.sequenceStep));
  $('sequence-events').textContent=sample&&this.previewing?'Events: '+(sample.signals.join(', ')||'none'):'Events: —';
  this.onTransport?.();
 }
 tick(now){
  if(!this.previewing)return;
  if(this.canPreview(true)||document.hidden){this.stopPreview();return;}
  if(now-this.lastRender>=250){this.lastRender=now;if(this.token().signature!==this.signature){this.invalidate();this.refresh();return;}}
  if(!this.playing)return;
  const delta=Math.max(0,Math.min(.1,(now-this.lastTick)/1000));this.lastTick=now;
  this.time=Math.min(this.plan.duration,this.time+delta*Number($('sequence-rate').value));
  try{const state=sampleSequence(this.plan,this.time);this.applyPreview(state);this.renderProgress(state);}
  catch(error){this.stopPreview();this.status(error.message,true);return;}
  if(this.time>=this.plan.duration-1e-7){this.playing=false;this.controls();}
 }
 stopPreview(){
  const was=this.previewing;this.previewing=false;this.playing=false;if(was)this.time=0;
  if(was){this.restorePreview();this.renderProgress();this.controls();}
 }
}
