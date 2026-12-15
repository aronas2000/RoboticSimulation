import {PATH_COLUMNS,COLUMN_BY_ID,COLUMN_PRESETS,MAX_LOADED_PATHS,normalizePathColumns,visibleColumns,pathKey,gridRowKey,resolveLoadedPaths,targetCellValues,singleCellPatches,cellPastePatches,formatCellTSV} from './path-editor-model.js';
import {frameOptions} from './frames.js';
import {trackDrag} from './workspace-layout.js';

const $=id=>document.getElementById(id);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const icon=name=>'<svg class="icon" aria-hidden="true"><use href="#i-'+name+'"/></svg>';
const PREFS='taelox.path-editor.columns.v1';
function loadPrefs(){try{return normalizePathColumns(JSON.parse(localStorage.getItem(PREFS)));}catch{return normalizePathColumns();}}
function savePrefs(prefs){try{localStorage.setItem(PREFS,JSON.stringify(prefs));}catch{}}
const textValue=(value,id)=>typeof value==='number'?String(Number(value.toFixed(['x','y','z','a','b','c','duration'].includes(id)?3:6))):String(value??'');
const GRID_COMMANDS=['path-columns','path-load-operations','path-load-selected','path-unload-others','path-expand-all','path-collapse-all','path-copy-cells','path-paste-cells','path-add-by-pick','path-cancel-pick','simulation-selected-range'];
export class PathEditorWorkspace{
 constructor(options){
  Object.assign(this,options);
  this.prefs=loadPrefs();this.loaded=[];this.collapsed=new Set();this.rows=[];this.rowMap=new Map();this.operations=new Map();
  this.cursor=null;this.anchor=null;this.editing=null;this.activeKey='';this.pickerSelection=null;this.columnDraft=null;this.pendingPaste=null;
  this.body=$('targets-body');this.table=$('path-grid');this.head=$('path-grid-head');
  for(const id of GRID_COMMANDS){
   const button=document.createElement('button');button.className='path-grid-command';
   $('professional-path-tools').append(this.registry.register(id,button,{iconOnly:id!=='path-columns'}));
  }
  $('path-load-operations').onclick=()=>this.openLoad();
  $('path-load-selected').onclick=()=>this.loadSelected();
  $('path-unload-others').onclick=()=>{this.loaded=[];this.collapsed.clear();this.render();};
  $('path-expand-all').onclick=()=>{this.collapsed.clear();this.render();};
  $('path-collapse-all').onclick=()=>{this.collapsed=new Set(this.loaded.map(pathKey));this.render();};
  $('path-columns').onclick=()=>this.openColumns();
  $('path-copy-cells').onclick=()=>this.copy();
  $('path-paste-cells').onclick=()=>this.openPaste();
  this.body.addEventListener('click',e=>this.click(e));
  this.body.addEventListener('dblclick',e=>this.doubleClick(e));
  this.body.addEventListener('contextmenu',e=>this.context(e));
  this.table.addEventListener('keydown',e=>this.keydown(e));
  this.table.addEventListener('copy',e=>{if(this.editing||!this.cursor)return;const text=this.copyText();if(text!==null){e.clipboardData.setData('text/plain',text);e.preventDefault();e.stopPropagation();}});
  this.table.addEventListener('paste',e=>{if(this.editing||!this.cursor)return;e.preventDefault();e.stopPropagation();this.paste(e.clipboardData.getData('text/plain'));});
  $('path-load-filter').oninput=()=>this.renderLoad();
  $('path-load-all').onclick=()=>{this.pickerSelection=new Map(resolveLoadedPaths(this.available().slice(0,MAX_LOADED_PATHS),this.available(),this.getActive()).map(owner=>[pathKey(owner),owner]));this.renderLoad();};
  $('path-load-reset').onclick=()=>{this.pickerSelection=new Map();const owner=this.getActive();if(owner.pathId)this.pickerSelection.set(pathKey(owner),owner);this.renderLoad();};
  $('path-load-list').onchange=e=>{
   const input=e.target.closest('[data-path-load-key]');if(!input)return;
   const k=input.dataset.pathLoadKey,op=this.operations.get(k);
   if(input.checked&&op)this.pickerSelection.set(k,op.owner);else this.pickerSelection.delete(k);
   this.renderLoad();
  };
  $('path-load-cancel').onclick=()=>$('path-load-dialog').close();
  $('path-load-form').onsubmit=e=>{
   e.preventDefault();this.loaded=resolveLoadedPaths([...this.pickerSelection.values()],this.available(),this.getActive());
   $('path-load-dialog').close();this.revealPanel();this.render();
  };
  $('path-column-preset').onchange=e=>{
   const visible=COLUMN_PRESETS[e.target.value];
   if(visible){this.columnDraft=normalizePathColumns({visible,order:visible,widths:this.columnDraft.widths});this.renderColumns();}
  };
  $('path-column-list').onchange=e=>{
   const input=e.target.closest('[data-column-visible]');if(!input)return;
   const id=input.dataset.columnVisible;
   this.columnDraft.visible=input.checked?[...new Set([...this.columnDraft.visible,id])]:this.columnDraft.visible.filter(k=>k!==id);
   $('path-column-preset').value='';this.renderColumns();
   $('path-column-list').querySelector('[data-column-visible="'+id+'"]')?.focus({preventScroll:true});
  };
  $('path-column-order').onclick=e=>{
   const button=e.target.closest('[data-column-move]');if(!button)return;
   const {order}=this.columnDraft,visible=visibleColumns(this.columnDraft);
   const row=visible.findIndex(column=>column.id===button.dataset.columnMove);
   const other=visible[row+Number(button.dataset.direction)];
   if(row<2||!other||other.locked)return;
   const i=order.indexOf(visible[row].id),j=order.indexOf(other.id);
   [order[i],order[j]]=[order[j],order[i]];
   $('path-column-preset').value='';this.renderColumns();
   const controls=[...$('path-column-order').querySelectorAll('button')].filter(control=>control.dataset.columnMove===button.dataset.columnMove);
   (controls.find(control=>control.dataset.direction===button.dataset.direction&&!control.disabled)??controls.find(control=>!control.disabled))?.focus({preventScroll:true});
  };
  $('path-column-reset').onclick=()=>{this.columnDraft=normalizePathColumns();$('path-column-preset').value='Programming';this.renderColumns();};
  $('path-column-cancel').onclick=()=>$('path-columns-dialog').close();
  $('path-column-form').onsubmit=e=>{e.preventDefault();this.prefs=normalizePathColumns(this.columnDraft);savePrefs(this.prefs);this.cursor=this.anchor=null;$('path-columns-dialog').close();this.render();};
  $('path-clipboard-cancel').onclick=()=>$('path-clipboard-dialog').close();
  $('path-clipboard-form').onsubmit=e=>{
   e.preventDefault();if(!this.pendingPaste){$('path-clipboard-dialog').close();return;}
   try{this.applyPaste($('path-clipboard-text').value,this.pendingPaste);$('path-clipboard-dialog').close();}
   catch(error){$('path-clipboard-error').hidden=false;$('path-clipboard-error').textContent=error.message;}
  };
  $('path-clipboard-dialog').addEventListener('close',()=>{this.pendingPaste=null;});
 }
 available(){
  const ops=this.getOperations();this.operations=new Map(ops.map(op=>[pathKey(op.owner),op]));
  return ops.map(op=>op.owner);
 }
 reset(){this.loaded=[];this.collapsed.clear();this.cursor=this.anchor=null;this.editing=null;this.activeKey='';}
 load(owners){
  const available=this.available(),valid=new Set(available.map(pathKey)),requested=owners.filter(o=>valid.has(pathKey(o)));
  const combined=new Map([...this.loaded,...requested].map(o=>[pathKey(o),o]));
  if(combined.size>MAX_LOADED_PATHS){this.toast('Load at most '+MAX_LOADED_PATHS+' operations. Unload some operations first.',true);return;}
  this.loaded=resolveLoadedPaths([...combined.values()],available,this.getActive());for(const owner of requested)this.collapsed.delete(pathKey(owner));
  this.revealPanel();this.render();
 }
 loadSelected(){const owners=this.getSelectedOperations();if(owners.length)this.load(owners);}
 revealPanel(){this.showPanel();this.showPaths();}
 openLoad(){
  const available=this.available(),active=this.getActive();this.loaded=resolveLoadedPaths(this.loaded,available,active);
  this.pickerSelection=new Map(this.loaded.map(o=>[pathKey(o),o]));$('path-load-filter').value='';this.renderLoad();$('path-load-dialog').showModal();$('path-load-filter').focus();
 }
 renderLoad(){
  const q=$('path-load-filter').value.trim().toLowerCase(),active=pathKey(this.getActive()),selection=this.pickerSelection;
  $('path-load-list').innerHTML=[...this.operations.entries()].filter(([,op])=>(op.robotName+' '+op.path.name).toLowerCase().includes(q)).map(([k,op])=>{
   const checked=selection.has(k),current=k===active;
   return '<label class="path-load-row"><input type="checkbox" data-path-load-key="'+esc(k)+'" '+(checked?'checked ':'')+(current||!checked&&selection.size>=MAX_LOADED_PATHS?'disabled':'')+'><span><strong>'+esc(op.path.name)+'</strong><small>'+esc(op.robotName)+' · '+op.path.targets.length+' locations'+(current?' · Current':'')+'</small></span></label>';
  }).join('')||'<p class="empty-hint">No matching operations.</p>';
  $('path-load-count').textContent=selection.size+' / '+MAX_LOADED_PATHS+' loaded';
 }
 openColumns(){this.columnDraft=structuredClone(this.prefs);$('path-column-preset').value='';this.renderColumns();$('path-columns-dialog').showModal();}
 renderColumns(){
  const draft=this.columnDraft;
  $('path-column-list').innerHTML=[...COLUMN_BY_ID.values()].map(def=>
   '<label class="path-column-row"><span>'+esc(def.label)+'</span><input type="checkbox" aria-label="Show '+esc(def.label)+'" data-column-visible="'+def.id+'" '+(draft.visible.includes(def.id)?'checked ':'')+(def.locked?'disabled':'')+'></label>'
  ).join('');
  const columns=visibleColumns(draft);
  $('path-column-order').innerHTML=columns.map((def,i)=>{
   const move=(direction,label,disabled)=>'<button type="button" data-column-move="'+def.id+'" data-direction="'+direction+'" '+(disabled?'disabled ':'')+'aria-label="'+esc(label)+'" title="'+esc(label)+'">'+(direction<0?'↑':'↓')+'</button>';
   return '<div class="path-column-row"><span>'+esc(def.label)+'</span>'+(def.locked?'<small>Fixed</small>':'<span>'+move(-1,'Move '+def.label+' earlier',i<=2)+move(1,'Move '+def.label+' later',i===columns.length-1)+'</span>')+'</div>';
  }).join('');
 }
 renderHeader(){
  const defs=visibleColumns(this.prefs);
  const key=JSON.stringify([defs.map(c=>c.id),this.prefs.widths]);
  if(this.headerKey===key)return;
  this.headerKey=key;
  $('path-grid-cols').innerHTML=defs.map(c=>'<col data-grid-col="'+c.id+'" style="width:'+this.prefs.widths[c.id]+'px">').join('');
  this.head.innerHTML='<tr>'+defs.map(c=>'<th scope="col" data-grid-heading="'+c.id+'" title="'+esc(c.label)+'">'+esc(c.label)+'<span class="path-column-resize" aria-hidden="true" title="Drag to resize"></span></th>').join('')+'</tr>';
  this.setWidth();
  for(const th of this.head.querySelectorAll('th')){
   const id=th.dataset.gridHeading,handle=th.querySelector('.path-column-resize');
   trackDrag(handle,()=>this.prefs.widths[id],(start,dx)=>{
    const width=Math.round(Math.max(id==='index'?40:55,Math.min(600,start+dx)));this.prefs.widths[id]=width;
    $('path-grid-cols').querySelector('[data-grid-col="'+id+'"]').style.width=width+'px';this.setWidth();
   },()=>{savePrefs(this.prefs);this.headerKey=JSON.stringify([defs.map(c=>c.id),this.prefs.widths]);});
  }
 }
 setWidth(){this.table.style.width=visibleColumns(this.prefs).reduce((n,c)=>n+this.prefs.widths[c.id],0)+'px';}
 render(){
  const active=this.getActive(),activeKey=pathKey(active),focus=document.activeElement,inside=this.table.contains(focus);
  if(this.editing&&activeKey===this.activeKey&&this.getCanEdit(this.editing.row.owner)&&this.table.contains(this.editing.input))return;
  if(this.editing)this.editing=null;
  this.loaded=resolveLoadedPaths(this.loaded,this.available(),active);
  const loadedKeys=new Set(this.loaded.map(pathKey));this.collapsed=new Set([...this.collapsed].filter(k=>loadedKeys.has(k)));
  if(activeKey!==this.activeKey){this.activeKey=activeKey;this.collapsed.delete(activeKey);this.cursor=this.anchor=null;}
  this.renderHeader();this.rows=[];this.rowMap=new Map();
  const defs=visibleColumns(this.prefs),html=[];
  for(const owner of this.loaded){
   const k=pathKey(owner),op=this.operations.get(k);if(!op)continue;
   const current=k===activeKey,expanded=!this.collapsed.has(k),data=expanded?this.operationData(op,current):null;
   html.push('<tr class="path-operation-row '+(current?'path-operation-current':'')+'" data-path-header="'+esc(k)+'"><td colspan="'+defs.length+'"><div class="path-operation-line"><button type="button" data-path-disclosure aria-expanded="'+expanded+'" aria-label="'+(expanded?'Collapse ':'Expand ')+esc(op.path.name)+'">'+(expanded?'▾':'▸')+'</button>'+icon('route')+'<strong>'+esc(op.path.name)+'</strong><span class="path-operation-owner">'+esc(op.robotName)+'</span><small>'+op.path.targets.length+' locations</small>'+(current?'<span class="path-current-label">Current</span>':'<span class="path-readonly-label">Read only</span><button type="button" data-path-activate>Make Current</button><button type="button" data-path-unload aria-label="Unload '+esc(op.path.name)+'" title="Unload from Path Editor">×</button>')+'</div></td></tr>');
   if(!expanded)continue;
   if(!op.path.targets.length){html.push('<tr class="path-empty-row"><td colspan="'+defs.length+'">'+(current?'Teach a location or add one to this operation.':'No locations.')+'</td></tr>');continue;}
   op.path.targets.forEach((target,index)=>{
    const ref={...owner,locationId:target.id},row={key:gridRowKey(ref),owner:ref,target,op,current,index,values:targetCellValues(op.robot,op.model,target)};
    row.values.duration=data.durations.get(target.id);row.values.verification=data.verification.get(target.id);row.values.collision=data.collision.get(target.id);
    this.rows.push(row);this.rowMap.set(row.key,row);
    const selected=current&&active.locationIds.has(target.id),playing=current&&target.id===active.activeTarget;
    html.push('<tr data-grid-row="'+esc(row.key)+'" '+(current?'data-id="'+esc(target.id)+'" ':'')+'class="path-location-row '+(current?'':'path-inactive-row ')+(selected?'selected ':'')+(playing?'current':'')+'">'+defs.map(def=>this.renderCell(row,def,selected)).join('')+'</tr>');
   });
  }
  this.body.innerHTML=html.join('');
  $('empty-targets').hidden=this.loaded.length!==0;
  $('path-loaded-count').textContent=this.loaded.length+' operation'+(this.loaded.length===1?'':'s')+' loaded';
  if(this.cursor&&!this.validCell(this.cursor))this.cursor=this.anchor=null;
  if(this.anchor&&!this.validCell(this.anchor))this.anchor=this.cursor;
  this.paintCells();
  if(inside&&this.cursor)this.focusCell(this.cursor,false);
  this.refresh();
 }
 renderCell(row,def,selected){
  const id=def.id,target=row.target,editable=def.editable&&row.current;
  const attr='data-grid-cell="'+id+'" tabindex="-1" '+(editable?'data-editable="true"':'')+' title="'+esc(def.label+(row.current?'':' · Make this operation current to edit'))+'"';
  let content;
  if(id==='index')content='<button type="button" class="location-index" data-select-location aria-label="Select '+esc(target.name)+'" aria-pressed="'+selected+'" '+(row.current?'':'title="Make operation current and select location"')+'>'+String(row.index+1).padStart(2,'0')+'</button>';
  else if(id==='jump')content='<button type="button" class="target-go" data-grid-go '+(row.current?'':'aria-label="Activate operation and go to location"')+' title="Go to Location">Go</button>';
  else if(id==='verification')content=this.verificationBadge(row.values[id]);
  else if(id==='collision')content=this.collisionBadge(row.values[id]);
  else content=esc(row.values[id]===undefined?'—':textValue(row.values[id],id))+(id==='speed'?'<small class="path-cell-unit">'+(target.motion==='PTP'?'%':'mm/s')+'</small>':'');
  return '<td '+attr+' class="'+(editable?'path-editable-cell ':'')+(['x','y','z','a','b','c','speed','accelerationPct','dwellSeconds','duration'].includes(id)?'path-number-cell':'')+'">'+content+'</td>';
 }
 validCell(cell){return !!cell&&this.rowMap.has(cell.key)&&visibleColumns(this.prefs).some(c=>c.id===cell.col);}
 cellAt(event){
  const cell=event.target.closest('[data-grid-cell]'),key=cell?.closest('[data-grid-row]')?.dataset.gridRow;
  return key?{key,col:cell.dataset.gridCell}:null;
 }
 elementFor(cell){if(!cell)return null;const row=this.body.querySelector('[data-grid-row="'+CSS.escape(cell.key)+'"]');return row?.querySelector('[data-grid-cell="'+cell.col+'"]')??null;}
 focusCell(cell,scroll=true){const element=this.elementFor(cell);if(!element)return;for(const other of this.body.querySelectorAll('[data-grid-cell][tabindex="0"]'))other.tabIndex=-1;element.tabIndex=0;element.focus({preventScroll:true});if(scroll)element.scrollIntoView({block:'nearest',inline:'nearest'});}
 range(){
  if(!this.validCell(this.cursor))return null;
  const end=this.rowMap.get(this.cursor.key),anchor=this.validCell(this.anchor)?this.anchor:this.cursor,start=this.rowMap.get(anchor.key);
  const rows=this.rows.filter(r=>pathKey(r.owner)===pathKey(end.owner)),columns=visibleColumns(this.prefs).map(c=>c.id);
  const same=pathKey(start.owner)===pathKey(end.owner),a=rows.indexOf(same?start:end),b=rows.indexOf(end);
  const c=columns.indexOf(same?anchor.col:this.cursor.col),d=columns.indexOf(this.cursor.col);
  return {rows:rows.slice(Math.min(a,b),Math.max(a,b)+1),cols:columns.slice(Math.min(c,d),Math.max(c,d)+1)};
 }
 paintCells(){
  const range=this.range(),keys=new Set(range?.rows.map(r=>r.key)??[]),cols=new Set(range?.cols??[]);
  for(const tr of this.body.querySelectorAll('[data-grid-row]')){
   const key=tr.dataset.gridRow;
   for(const td of tr.querySelectorAll('[data-grid-cell]')){
    const col=td.dataset.gridCell,active=this.cursor?.key===key&&this.cursor?.col===col;
    td.classList.toggle('path-cell-selected',keys.has(key)&&cols.has(col));td.classList.toggle('path-cell-focus',active);td.tabIndex=active?0:-1;
   }
  }
  if(!this.cursor){const first=this.body.querySelector('[data-grid-cell="name"]');if(first)first.tabIndex=0;}
 }
 setCursor(cell,{extend=false,select=true,focus=true}={}){
  if(!this.validCell(cell))return;
  let row=this.rowMap.get(cell.key);
  if(select&&!row.current){if(!this.selectOwnedLocation?.(row.owner,row.target.id,false))return;row=this.rowMap.get(cell.key);if(!row?.current)return;}
  if(!extend||!this.validCell(this.anchor)||pathKey(this.rowMap.get(this.anchor.key).owner)!==pathKey(row.owner))this.anchor=cell;
  this.cursor=cell;
  if(select&&row.current&&!this.getActive().locationIds.has(row.target.id))this.selectLocation(row.target.id,false);
  this.paintCells();if(focus)this.focusCell(cell);this.refresh();
 }
 syncSelection(){
  const active=this.getActive();
  for(const tr of this.body.querySelectorAll('[data-grid-row]')){
   const row=this.rowMap.get(tr.dataset.gridRow),selected=!!row?.current&&active.locationIds.has(row.target.id);
   tr.classList.toggle('selected',selected);
   tr.querySelector('[data-select-location]')?.setAttribute('aria-pressed',String(selected));
  }
  this.refresh();
 }
 syncPlayback(id){
  for(const tr of this.body.querySelectorAll('.path-location-row.current'))if(tr.dataset.id!==id)tr.classList.remove('current');
  if(id){const row=this.body.querySelector('[data-id="'+CSS.escape(id)+'"]');row?.classList.add('current');}
 }
 revealLocation(id){
  const k=pathKey(this.getActive());if(this.collapsed.has(k)){this.collapsed.delete(k);this.render();}
  this.body.querySelector('[data-id="'+CSS.escape(id)+'"]')?.scrollIntoView({block:'nearest'});
 }
 clearCellSelection(){this.cursor=this.anchor=null;this.paintCells();this.refresh();}
 click(event){
  if(event.target.closest('.path-cell-editor'))return;
  const header=event.target.closest('[data-path-header]');
  if(header){
   const k=header.dataset.pathHeader,op=this.operations.get(k);if(!op)return;
   if(event.target.closest('[data-path-disclosure]')){this.collapsed.has(k)?this.collapsed.delete(k):this.collapsed.add(k);this.render();}
   else if(event.target.closest('[data-path-activate]'))this.activateOperation(op.owner);
   else if(event.target.closest('[data-path-unload]')){if(k!==this.activeKey){this.loaded=this.loaded.filter(o=>pathKey(o)!==k);this.render();}}
   return;
  }
  const cell=this.cellAt(event),row=cell&&this.rowMap.get(cell.key);if(!row)return;
  if(event.target.closest('[data-grid-go]')){this.goTo(row.target.id,row.owner);return;}
  if(event.target.closest('[data-select-location]')||cell.col==='index'){
   this.clearCellSelection();if(row.current)this.selectLocation(row.target.id,false,event);else this.selectOwnedLocation?.(row.owner,row.target.id,false,event);return;
  }
  this.setCursor(cell,{extend:event.shiftKey});
 }
 doubleClick(event){
  if(event.target.closest('button,input,select'))return;
  const header=event.target.closest('[data-path-header]');if(header){const op=this.operations.get(header.dataset.pathHeader);if(op)this.activateOperation(op.owner);return;}
  const cell=this.cellAt(event);if(cell){this.setCursor(cell);this.beginEdit();}
 }
 context(event){
  if(event.target.closest('input,select,textarea'))return;
  const header=event.target.closest('[data-path-header]');
  if(header){
   event.preventDefault();const op=this.operations.get(header.dataset.pathHeader);if(!op)return;
   const actions=[['Make Current',()=>this.activateOperation(op.owner)],['Expand/collapse',()=>{this.collapsed.has(pathKey(op.owner))?this.collapsed.delete(pathKey(op.owner)):this.collapsed.add(pathKey(op.owner));this.render();}]];
   if(pathKey(op.owner)!==this.activeKey)actions.push(['Unload Operation',()=>{this.loaded=this.loaded.filter(o=>pathKey(o)!==pathKey(op.owner));this.render();}]);
   this.showMenu(op.path.name,actions,event,header.getBoundingClientRect());return;
  }
  const cell=this.cellAt(event),row=cell&&this.rowMap.get(cell.key);if(!row)return;event.preventDefault();
  if(row.current){this.setCursor(cell,{select:false});this.locationMenu(row.target.id,event,event.target.getBoundingClientRect());}
  else this.showMenu(row.target.name,[['Select Location',()=>this.selectOwnedLocation?.(row.owner,row.target.id,true)],['Go to Location',()=>this.goTo(row.target.id,row.owner)],['Make Operation Current',()=>this.activateOperation(row.owner)]],event,event.target.getBoundingClientRect());
 }
 stepCell(cell,dx,dy,tab=false){
  if(!this.validCell(cell))return null;
  const row=this.rowMap.get(cell.key),rows=this.rows.filter(r=>pathKey(r.owner)===pathKey(row.owner)),cols=visibleColumns(this.prefs).filter(c=>c.id!=='index'&&c.id!=='jump').map(c=>c.id);
  let i=rows.indexOf(row),j=cols.indexOf(cell.col);if(j<0)j=0;
  i+=dy;j+=dx;
  if(tab&&j>=cols.length){j=0;i++;}else if(tab&&j<0){j=cols.length-1;i--;}
  i=Math.max(0,Math.min(rows.length-1,i));j=Math.max(0,Math.min(cols.length-1,j));
  return {key:rows[i].key,col:cols[j]};
 }
 keydown(event){
  if(event.target.closest('input,select,textarea,button')||this.editing)return;
  const cell=this.cellAt(event);if(!cell)return;
  if(!this.cursor)this.setCursor(cell,{select:false,focus:false});
  const key=event.key,mod=event.ctrlKey||event.metaKey;
  if(mod&&key.toLowerCase()==='c'&&this.cursor){
   // Native clipboard events are preferred, but the document-level location
   // clipboard shortcut must not intercept cell copy/paste.
   event.stopPropagation();return;
  }
  if(mod&&key.toLowerCase()==='v'&&this.cursor){event.stopPropagation();return;}
  if(mod&&['x','a'].includes(key.toLowerCase())){event.preventDefault();event.stopPropagation();if(key.toLowerCase()==='x')this.toast('Use Cut Locations for location clipboard operations.');else{const row=this.rowMap.get(this.cursor.key),rows=this.rows.filter(r=>pathKey(r.owner)===pathKey(row.owner)),cols=visibleColumns(this.prefs).map(c=>c.id);this.anchor={key:rows[0].key,col:cols[0]};this.cursor={key:rows.at(-1).key,col:cols.at(-1)};this.paintCells();this.focusCell(this.cursor);this.refresh();}return;}
  if(mod||event.altKey)return;
  let next=null;
  const moves={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
  if(moves[key])next=this.stepCell(this.cursor,...moves[key]);
  else if(key==='Tab'){
   next=this.stepCell(this.cursor,event.shiftKey?-1:1,0,true);
   if(next&&next.key===this.cursor.key&&next.col===this.cursor.col)return;
  }else if(key==='Enter'||key==='F2'){this.beginEdit();}
  else if(key==='Escape'){this.clearCellSelection();}
  else if(key==='Delete'){this.toast('Use Delete Locations to remove taught locations. Cell deletion does not erase engineering parameters.',true);}
  else if(key.length===1&&!event.isComposing&&key!==' '){this.beginEdit(key);}
  else return;
  event.preventDefault();event.stopPropagation();
  if(next)this.setCursor(next,{extend:event.shiftKey&&key!=='Tab'});
 }
 beginEdit(initial){
  if(this.editing||!this.validCell(this.cursor))return;
  const cell={...this.cursor},row=this.rowMap.get(cell.key),def=COLUMN_BY_ID.get(cell.col),element=this.elementFor(cell);
  if(!row?.current||!def?.editable||!this.getCanEdit(row.owner)||!element){this.toast('Make the operation current and finish any active pick mode before editing.',true);return;}
  const original=textValue(row.values[cell.col],cell.col),select=cell.col==='motion'||cell.col==='toolId'||cell.col==='baseId';
  const input=document.createElement(select?'select':'input');input.className='path-cell-editor';input.setAttribute('aria-label','Edit '+def.label+' for '+row.target.name);
  if(select){
   const values=cell.col==='motion'?['PTP','LIN']:frameOptions(row.op.robot,cell.col==='toolId'?'tool':'base').map(f=>f.name);
   input.replaceChildren(...values.map(value=>new Option(value,value)));input.value=original;
   if(initial){const match=values.find(value=>value.toLowerCase().startsWith(initial.toLowerCase()));if(match)input.value=match;}
  }else{
   input.type='text';input.inputMode=cell.col==='name'?'text':'decimal';if(cell.col==='name')input.maxLength=64;input.value=initial??original;
  }
  const snapshot={row,cell,input,original};this.editing=snapshot;element.replaceChildren(input);
  input.focus();if(!select){if(initial===undefined)input.select();else input.setSelectionRange(input.value.length,input.value.length);}
  input.onkeydown=e=>{
   e.stopPropagation();
   if(e.key==='Escape'){e.preventDefault();this.finishEdit(false);return;}
   if(e.key==='Enter'||e.key==='Tab'){e.preventDefault();const next=this.stepCell(cell,e.key==='Tab'?(e.shiftKey?-1:1):0,e.key==='Enter'?(e.shiftKey?-1:1):0,e.key==='Tab');this.finishEdit(true,next);}
  };
  input.addEventListener('blur',()=>{if(this.editing===snapshot)this.finishEdit(true,null,false);});
 }
 finishEdit(commit,next=null,focus=true){
  const edit=this.editing;if(!edit)return;
  this.editing=null;
  try{
   if(commit&&edit.input.value!==edit.original){
    if(!this.getCanEdit(edit.row.owner))throw Error('The active operation changed. No cells were edited.');
    const op=this.operations.get(pathKey(edit.row.owner)),active=this.getActive();
    const patches=singleCellPatches(op.path.targets,active.locationIds,edit.row.target.id,edit.cell.col,edit.input.value);
    this.editCells(edit.row.owner,patches,'Edit '+COLUMN_BY_ID.get(edit.cell.col).label);
   }
  }catch(error){this.toast(error.message,true);next=null;}
  this.render();
  if(next&&this.validCell(next))this.setCursor(next,{focus});
  else if(focus&&this.validCell(edit.cell))this.setCursor(edit.cell,{select:false,focus:true});
 }
 copyText(){
  const range=this.range();if(!range)return null;
  return formatCellTSV(range.rows.map(row=>range.cols.map(id=>id==='index'?row.index+1:id==='jump'?'':textValue(row.values[id],id))));
 }
 async copy(){
  const text=this.copyText();if(text===null)return;
  try{await navigator.clipboard.writeText(text);this.toast('Copied selected cells.');}
  catch{this.openClipboard('copy',text);}
 }
 openClipboard(mode,text=''){
  $('path-clipboard-title').textContent=mode==='copy'?'Copy Cells':'Paste Cells';
  $('path-clipboard-note').textContent=mode==='copy'?'Copy the selected text to your clipboard.':'Paste a tab-separated range starting at the selected cell. All cells must be valid.';
  $('path-clipboard-text').value=text;$('path-clipboard-text').readOnly=mode==='copy';
  $('path-clipboard-confirm').textContent=mode==='copy'?'Done':'Apply Paste';
  $('path-clipboard-error').hidden=true;$('path-clipboard-dialog').showModal();$('path-clipboard-text').focus();if(mode==='copy')$('path-clipboard-text').select();
 }
 openPaste(){
  if(!this.cursor||!this.getCanEdit(this.rowMap.get(this.cursor.key)?.owner))return;
  this.pendingPaste={...this.cursor};this.openClipboard('paste');
 }
 applyPaste(text,cell){
  if(!this.validCell(cell))throw Error('Select a starting cell.');
  const row=this.rowMap.get(cell.key);if(!row.current||!this.getCanEdit(row.owner))throw Error('Paste into the current operation only.');
  const patches=cellPastePatches(row.op.path.targets,visibleColumns(this.prefs).map(c=>c.id),row.target.id,cell.col,text);
  this.editCells(row.owner,patches,'Paste cells');this.render();if(this.validCell(cell))this.setCursor(cell,{select:false});
 }
 paste(text){try{this.applyPaste(text,this.cursor);}catch(error){this.toast(error.message,true);}}
 refresh(){
  const has=this.loaded.length>0,other=this.loaded.some(owner=>pathKey(owner)!==this.activeKey),cell=this.validCell(this.cursor)?this.rowMap.get(this.cursor.key):null;
  $('path-load-operations').disabled=!this.operations.size;
  $('path-load-selected').disabled=!this.getSelectedOperations().length;
  $('path-unload-others').disabled=!other;
  $('path-expand-all').disabled=!has||!this.loaded.some(owner=>this.collapsed.has(pathKey(owner)));
  $('path-collapse-all').disabled=!has||!this.loaded.some(owner=>!this.collapsed.has(pathKey(owner)));
  $('path-copy-cells').disabled=!cell;
  $('path-paste-cells').disabled=!cell?.current||!COLUMN_BY_ID.get(this.cursor?.col)?.editable||!this.getCanEdit(cell.owner);
  this.registry.refresh();
 }
}
