import {NAV_MODES,PICK_FILTERS,normalizeViewerPreferences} from './viewer-interactions.js';
import {trackDrag} from './workspace-layout.js';

const $=id=>document.getElementById(id),KEY='taelox.graphic-viewer.v1';
function load(){try{return normalizeViewerPreferences(JSON.parse(localStorage.getItem(KEY)));}catch{return normalizeViewerPreferences();}}
function save(value){try{localStorage.setItem(KEY,JSON.stringify(value));}catch{}}
export class ViewerWorkspace{
 constructor({registry,getViewport,getSelection,onSelect,onClear,onChange}){
  Object.assign(this,{registry,getViewport,getSelection,onSelect,onClear,onChange});
  this.preferences=load();this.mode='select';
  this.toolbar=$('viewer-toolbar');this.frame=$('viewport');
  for(const [group,ids] of [
   ['viewer-nav-commands',['viewer-select','viewer-rotate','viewer-pan','viewer-zoom','fit-all','viewport-fit-selection','viewer-perspective','viewer-orthographic']],
   ['viewer-display-commands',['viewer-display','viewer-blank','viewer-display-only','viewer-display-all','viewer-toggle-display']],
   ['viewer-selection-commands',['viewer-select-all','viewer-clear-selection','ribbon-focus-viewport']]
  ])for(const id of ids){const b=document.createElement('button');b.className='viewer-icon-command';$(group).append(registry.register(id,b,{iconOnly:true}));}
  for(const mode of NAV_MODES)$('viewer-'+mode).onclick=()=>this.setMode(mode);
  for(const projection of ['perspective','orthographic'])$('viewer-'+projection).onclick=()=>this.change({projection});
  for(const [id,action] of [['viewer-display','display'],['viewer-blank','blank'],['viewer-display-only','only'],['viewer-display-all','all'],['viewer-toggle-display','toggle']]){
   $(id).onclick=()=>{const viewport=getViewport();if(!viewport)return;viewport.displayObjects(getSelection().filter(t=>t.kind!=='location'),action);onChange();};
  }
  $('viewer-select-all').onclick=()=>{const viewport=getViewport();if(viewport)onSelect(viewport.visibleTargets());};
  $('viewer-clear-selection').onclick=onClear;
  $('viewer-toolbar-reset').onclick=()=>this.resetToolbar();
  $('viewer-settings-open').onclick=$('viewer-filter-button').onclick=()=>{this.readSettings();$('viewer-settings-dialog').showModal();};
  $('viewer-mouse-profile').onchange=e=>this.change({profile:e.target.value});
  $('viewer-hover-color').oninput=e=>this.change({hoverColor:e.target.value},false);
  $('viewer-selection-color').oninput=e=>this.change({selectionColor:e.target.value},false);
  $('viewer-filter-options').onchange=()=>this.change({filters:[...$('viewer-filter-options').querySelectorAll('input:checked')].map(i=>i.value)});
  $('viewer-filter-all').onclick=()=>this.change({filters:[...PICK_FILTERS]});
  $('viewer-filter-none').onclick=()=>this.change({filters:[]});
  $('viewer-settings-reset').onclick=()=>{this.preferences=normalizeViewerPreferences();this.setMode('select');save(this.preferences);this.applyToViewport();this.readSettings();this.onChange();};
  this.bindPosition();
  this.readSettings();this.positionToolbar();this.refresh();
 }
 setMode(mode){
  if(!NAV_MODES.includes(mode))return;
  this.mode=mode;this.getViewport()?.setNavigationMode(mode);this.refresh();
 }
 applyToViewport(){
  const viewport=this.getViewport();if(viewport){viewport.applyViewerPreferences(this.preferences);viewport.setNavigationMode(this.mode);}
  this.positionToolbar();this.refresh();
 }
 change(patch,read=true){
  this.preferences=normalizeViewerPreferences({...this.preferences,...patch});save(this.preferences);
  this.applyToViewport();if(read)this.readSettings();this.onChange();
 }
 readSettings(){
  const p=this.preferences;$('viewer-mouse-profile').value=p.profile;$('viewer-hover-color').value=p.hoverColor;$('viewer-selection-color').value=p.selectionColor;
  for(const input of $('viewer-filter-options').querySelectorAll('input'))input.checked=p.filters.includes(input.value);
 }
 resetToolbar(){this.preferences={...this.preferences,toolbar:null};save(this.preferences);this.positionToolbar();}
 limits(){return {x:Math.max(0,this.frame.clientWidth-this.toolbar.offsetWidth-4),y:Math.max(0,this.frame.clientHeight-this.toolbar.offsetHeight-4)};}
 positionToolbar(){
  if(this.toolbar.dataset.toolbarPosition&&this.toolbar.dataset.toolbarPosition!=='floating')return;
  const {x,y}=this.limits(),p=this.preferences.toolbar;
  this.toolbar.style.left=Math.max(0,p?p.x*x:x/2)+'px';
  this.toolbar.style.top=Math.max(0,p?p.y*y:Math.min(35,y))+'px';
 }
 moveToolbar(x,y){
  const lim=this.limits();this.preferences={...this.preferences,toolbar:{x:lim.x?Math.max(0,Math.min(1,x/lim.x)):0,y:lim.y?Math.max(0,Math.min(1,y/lim.y)):0}};this.positionToolbar();
 }
 bindPosition(){
  const handle=$('viewer-toolbar-handle');
  trackDrag(handle,()=>({x:this.toolbar.offsetLeft,y:this.toolbar.offsetTop}),(origin,dx,dy)=>this.moveToolbar(origin.x+dx,origin.y+dy),()=>save(this.preferences));
  handle.onkeydown=e=>{
   const delta={ArrowLeft:[-10,0],ArrowRight:[10,0],ArrowUp:[0,-10],ArrowDown:[0,10]}[e.key];if(!delta)return;
   e.preventDefault();e.stopPropagation();this.moveToolbar(this.toolbar.offsetLeft+delta[0],this.toolbar.offsetTop+delta[1]);save(this.preferences);
  };
  new ResizeObserver(()=>this.positionToolbar()).observe(this.frame);
  new ResizeObserver(()=>this.positionToolbar()).observe(this.toolbar);
 }
 refresh(){
  const viewport=this.getViewport(),selection=this.getSelection(),objects=selection.filter(t=>t.kind!=='location'),p=this.preferences;
  for(const mode of NAV_MODES){const b=$('viewer-'+mode);b.disabled=!viewport||!!viewport.framePickMode;b.setAttribute('aria-pressed',String(this.mode===mode));}
  for(const projection of ['perspective','orthographic']){const b=$('viewer-'+projection);b.disabled=!viewport;b.setAttribute('aria-pressed',String(p.projection===projection));}
  for(const id of ['viewer-display','viewer-blank','viewer-display-only','viewer-toggle-display'])$(id).disabled=!viewport||!objects.length||viewport.framePickMode;
  $('viewer-display-all').disabled=!viewport||(!viewport.displayBlanked?.length&&!viewport.displayIsolated);
  $('viewer-select-all').disabled=!viewport||!p.filters.length||viewport.framePickMode;
  $('viewer-clear-selection').disabled=!selection.length||!!viewport?.framePickMode;
  for(const id of ['fit-all','view-iso','view-top','view-bottom','view-front','view-rear','view-left','view-right'])$(id).disabled=!viewport;
  $('viewer-filter-button').textContent='Filter '+p.filters.length+'/'+PICK_FILTERS.length;
  const display=viewport?.displayIsolated?' · Isolated':viewport?.displayBlanked?.length?' · View blanking':'';
  $('viewer-status').textContent=(viewport?.framePickMode?'Frame pick':this.mode.charAt(0).toUpperCase()+this.mode.slice(1))+' · '+p.projection+' · '+selection.length+' selected'+display+' · '+$('pick-level').selectedOptions[0]?.textContent+' / '+$('pick-intent').selectedOptions[0]?.textContent;
  $('viewer-help').textContent=(p.profile==='ps'?'Left drag: box select · Middle drag: rotate':'Left drag: orbit · Ctrl/Shift+left drag: box select')+' · Right drag: pan · Wheel: zoom';
  this.registry.refresh();
 }
}
