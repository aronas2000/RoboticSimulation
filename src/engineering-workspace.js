const $=id=>document.getElementById(id);
const text=(id,v)=>{const n=$(id);if(n.textContent!==v)n.textContent=v;};
const disable=(id,v)=>{const n=$(id);if(n.disabled!==v)n.disabled=v;};
const number=(id,key,v)=>{const n=$(id);if(Number(n[key])!==v)n[key]=String(v);};
export class EngineeringWorkspace{
 constructor({context,router,build,revealCurrent,revealSelection}){
  Object.assign(this,{context,router});
  $('context-scope').onchange=e=>router.select(e.target.value);
  $('context-rate').onchange=e=>router.setRate(e.target.value);
  for(const [id,action,value] of [['context-play','toggle'],['context-stop','stop'],['context-prev','step',-1],['context-next','step',1]])$(id).onclick=()=>router.invoke(action,value);
  $('context-timeline').oninput=e=>router.invoke('seek',Number(e.target.value));
  $('context-build').onclick=build;$('context-current').onclick=revealCurrent;$('context-selection').onclick=revealSelection;
  context.subscribe(c=>this.paint(c));this.refresh();
 }
 refresh(){this.context.publish();}
 paint(c){
  const s=c.simulation;if(!s)return;
  text('context-robot',c.robotName||'No active robot');text('context-current',c.currentOperationName||'No current operation');
  text('context-selection',c.selection.kind==='locations'?c.selection.locationIds.length+' location(s)':c.selection.kind==='objects'?c.selection.objects.length+' object(s)':'No selection');
  text('context-frame',[c.toolName,c.baseName].filter(Boolean).join(' · ')||'WORLD');
  text('context-play',s.playing?'Pause':'Play');const play=$('context-play'),label=s.playing?'Pause simulation':'Play simulation';if(play.getAttribute('aria-label')!==label)play.setAttribute('aria-label',label);text('context-clock',s.time.toFixed(2)+' / '+s.duration.toFixed(2)+' s');
  text('context-simulation-name',s.name||'No simulation');text('context-guard',[s.phase,s.guard,s.reason].filter(Boolean).join(' · '));$('context-guard').title=[s.phase,s.guard,s.reason].filter(Boolean).join(' · ');
  const blocked=!c.workspace||c.busy;
  for(const id of ['context-play','context-prev','context-next','context-timeline'])disable(id,blocked||!s.available||!!s.reason);
  disable('context-stop',blocked||(!s.available&&!s.previewing&&!s.playing));disable('context-current',blocked||!c.currentOperation);disable('context-selection',blocked||c.selection.kind==='none');
  disable('context-build',blocked||s.scope!=='sequence'||!s.canBuild);disable('context-scope',blocked);disable('context-rate',blocked);
  if($('context-scope').value!==s.scope)$('context-scope').value=s.scope;
  if(Number($('context-rate').value)!==s.rate)$('context-rate').value=String(s.rate);
  number('context-timeline','min',s.start);number('context-timeline','max',s.end>s.start?s.end:s.start+1);number('context-timeline','value',s.time);
 }
}
