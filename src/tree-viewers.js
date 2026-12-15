import {emptyTreeLayout,folderOf,nextFolderName,editTreeLayout,moveTreeRefs,MAX_TREE_FOLDERS} from './tree-layout.js';
import {selectionKey} from './viewer-interactions.js';

const $=id=>document.getElementById(id);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const glyph=name=>'<svg class="icon" aria-hidden="true"><use href="#i-'+name+'"/></svg>';
const key=(kind,...ids)=>JSON.stringify([kind,...ids]);
const sceneKey=target=>selectionKey(target);
const folderKey=id=>key('folder',id);
const opKey=owner=>owner?.pathId?key(owner.locationId?'location':'path',owner.robotId,owner.pathId,...(owner.locationId?[owner.locationId]:[])):'';
const node=(id,label,fields={})=>({key:id,label,children:[],...fields});
function find(nodes,k){for(const n of nodes){if(n.key===k)return n;const child=find(n.children,k);if(child)return child;}}
function walk(nodes,visit,ancestors=[]){for(const n of nodes){visit(n,ancestors);walk(n.children,visit,[...ancestors,n]);}}
function filterNodes(nodes,query){
 if(!query)return nodes;
 return nodes.flatMap(n=>{
  if([n.label,n.detail,n.search].filter(Boolean).join(' ').toLowerCase().includes(query))return [n];
  const children=filterNodes(n.children,query);
  return children.length?[{...n,children}]:[];
 });
}
// Folder assignment is independent of robot ownership, scene parenting and
// path execution order. Each underlying object appears at most once.
export function groupTree(data,entries,rootCategories=[]){
 const grouped=new Map(data.folders.map(f=>[f.id,[]]));
 const root=[];
 const folderNodes=new Map(data.folders.map(f=>[f.id,node(folderKey(f.id),f.name,{icon:'open',ref:{kind:'folder',id:f.id},dropFolder:f.id,branch:true,children:grouped.get(f.id)})]));
 for(const f of data.folders)(grouped.get(f.parentId)??root).push(folderNodes.get(f.id));
 for(const entry of entries){
  const id=folderOf(data,entry.ref);
  if(id!==null&&grouped.has(id))grouped.get(id).push(entry);
  else if(rootCategories.length){
   const cat=rootCategories.find(c=>c.key===entry.category);
   (cat?.children??root).push(entry);
  }else root.push(entry);
 }
 return [...root,...rootCategories];
}

const CONFIG={
 objects:{element:'object-tree',filter:'object-filter',tools:'object-tree-tools',root:'Study Objects',prefix:'Group ',commands:['object-new-folder','object-rename','object-move-folder','object-delete-folder','object-expand-all','object-collapse-all']},
 operations:{element:'operations-tree',filter:'operation-filter',tools:'operation-tree-tools',root:'Operation Root',prefix:'CompOp',commands:['operation-new-compound','operation-rename-tree','operation-move-folder','operation-delete-compound','operation-expand-all','operation-collapse-all']}
};

export class TreeViewers{
 constructor(options){
  Object.assign(this,options);
  this.state={objects:this.newState(),operations:this.newState()};
  this.drag=null;this.moving=null;
  for(const type of Object.keys(CONFIG)){
   const c=CONFIG[type],root=$(c.element);
   for(const id of c.commands){const b=document.createElement('button');b.className='tree-tool-button';$(c.tools).append(this.registry.register(id,b,{iconOnly:true}));}
   const [create,rename,move,remove,expand,collapse]=c.commands;
   $(create).onclick=()=>this.create(type);$(rename).onclick=()=>this.rename(type);
   $(move).onclick=()=>this.openMove(type);$(remove).onclick=()=>this.ungroup(type);
   $(expand).onclick=()=>this.expandAll(type,true);$(collapse).onclick=()=>this.expandAll(type,false);
   $(c.filter).oninput=()=>this.render(type);
   root.addEventListener('click',e=>this.click(type,e));
   root.addEventListener('dblclick',e=>this.doubleClick(type,e));
   root.addEventListener('keydown',e=>this.keydown(type,e));
   root.addEventListener('contextmenu',e=>this.contextMenu(type,e));
   root.addEventListener('dragstart',e=>this.dragStart(type,e));
   root.addEventListener('dragover',e=>this.dragOver(type,e));
   root.addEventListener('dragleave',e=>{if(!root.contains(e.relatedTarget))this.clearDrop();});
   root.addEventListener('drop',e=>this.drop(type,e));
   root.addEventListener('dragend',()=>{this.drag=null;this.clearDrop();});
  }
  $('tree-move-cancel').onclick=()=>$('tree-move-dialog').close();
  $('tree-move-form').onsubmit=e=>{
   e.preventDefault();const m=this.moving;if(!m)return;
   try{this.move(m.type,m.refs,$('tree-move-destination').value||null);$('tree-move-dialog').close();}
   catch(error){$('tree-move-error').textContent=error.message;$('tree-move-error').hidden=false;}
  };
  $('tree-move-dialog').addEventListener('close',()=>{this.moving=null;});
 }
 newState(){return {closed:new Set(),opened:new Set(),selected:null,focused:null,anchor:null,renaming:null,multi:new Set(),nodes:[],rows:[]};}
 reset(){
  this.drag=null;this.moving=null;
  for(const type of Object.keys(CONFIG)){this.state[type]=this.newState();$(CONFIG[type].filter).value='';}
 }
 data(type){return (this.getStudy().treeLayout??emptyTreeLayout())[type];}
 buildObjects(){
  const study=this.getStudy(),vp=this.getViewport(),entries=[];
  const cache=new WeakMap();
  function visible(object){
   if(cache.has(object))return cache.get(object);
   const value=object.isMesh?vp.meshDisplayed(object):object.children.some(child=>visible(child));
   cache.set(object,value);return value;
  }
  const displayed=target=>{const object=vp?.objectForPick(target);return object?visible(object):null;};
  const assetNode=asset=>{
   const target={kind:'asset',id:asset.id,path:''},entry=vp?.assets.get(asset.id);
   const tree=node(sceneKey(target),asset.name,{icon:'cube',target,ref:asset.attachment?null:{kind:'asset',id:asset.id},rename:true,checked:asset.visible!==false,displayed:displayed(target),detail:asset.attachment?'Attached':asset.equipment?this.categoryName(asset.equipment.category):(asset.format??'Geometry').toUpperCase(),category:asset.equipment?'equipment':'geometry',branch:!!entry?.nodes.length,search:'geometry '+(asset.equipment?this.categoryName(asset.equipment.category):'')});
   const nodes=(entry?.nodes??[]).filter(n=>n.path!=='0'&&(n.object.name||n.mesh));
   // Keep the source paths, even when an unnamed source node is omitted.
   const byPath=new Map();
   for(const n of nodes){
    const target={kind:'asset',id:asset.id,path:n.path};
    byPath.set(n.path,node(sceneKey(target),n.name,{icon:'cube',target,checked:!asset.hiddenNodes.includes(n.path),displayed:displayed(target),branch:!!n.children,detail:n.mesh?'Mesh':''}));
   }
   for(const n of nodes){
    let parent=n.path;
    do{parent=parent.includes('/')?parent.slice(0,parent.lastIndexOf('/')):'';}while(parent&&!byPath.has(parent));
    (byPath.get(parent)?.children??tree.children).push(byPath.get(n.path));
   }
   return tree;
  };
  for(const robot of this.getRobots()){
   const id=this.robotId(robot),model=this.modelFor(robot),target={kind:'robot',id};
   const library=robot!==study,children=[];
   if(library||model.visual==='kuka-kr60-ha')for(let link=0;link<=model.joints.length;link++){
    const target={kind:'robot',id,link};children.push(node(sceneKey(target),link===0?'Base link':'Link '+link,{target,icon:'cube',displayed:displayed(target)}));
   }
   for(const asset of study.geometry.filter(a=>a.attachment?.robotId===id))children.push(assetNode(asset));
   entries.push(node(sceneKey(target),this.robotName(robot),{target,ref:target,rename:library,checked:library?robot.visible!==false:undefined,displayed:displayed(target),icon:'robot',category:'resources',detail:library?'v'+robot.resourceVersion:model.joints.length+' DOF',children,branch:children.length>0}));
  }
  for(const asset of study.geometry.filter(a=>!a.attachment))entries.push(assetNode(asset));
  const cats=[node('resources','Resources',{icon:'open',branch:true,category:'resources'}),node('equipment','Equipment',{icon:'open',branch:true}),node('geometry','Geometry',{icon:'open',branch:true})];
  return [node('root','Study Objects',{icon:'open',dropFolder:null,branch:true,children:groupTree(this.data('objects'),entries,cats)})];
 }
 buildOperations(){
  const active=this.getActive(),entries=[];
  for(const robot of this.getRobots())for(const path of robot.paths){
   const robotId=this.robotId(robot),owner={robotId,pathId:path.id},current=active.robotId===robotId&&active.pathId===path.id;
   const result=this.verification(robot,path),states=new Map(result?.locations.map(row=>[row.id,row.status])??[]);
   const children=path.targets.map((target,index)=>{
    const row={...owner,locationId:target.id};
    return node(opKey(row),target.name,{owner:row,icon:'target',detail:target.motion,search:target.motion+' '+(index+1),rename:current,current:false,status:states.get(target.id),location:true});
   });
   entries.push(node(opKey(owner),path.name,{owner,ref:{kind:'path',robotId,id:path.id},rename:true,current,branch:true,icon:'route',detail:this.robotName(robot)+' · '+path.targets.length,search:this.robotName(robot),status:result?.status,children}));
  }
  return [node('root','Operation Root',{icon:'open',dropFolder:null,branch:true,children:groupTree(this.data('operations'),entries)})];
 }
 build(type){return type==='objects'?this.buildObjects():this.buildOperations();}
 reveal(type,k){
  if(!k)return;
  const s=this.state[type];walk(this.build(type),(n,ancestors)=>{if(n.key===k){for(const ancestor of ancestors){s.closed.delete(ancestor.key);s.opened.add(ancestor.key);}}});
 }
 revealObject(target){this.reveal('objects',sceneKey(target));this.state.objects.selected=sceneKey(target);}
 clearObjectSelection(){this.state.objects.selected=null;this.state.objects.anchor=null;}
 revealOperation(owner){
  const s=this.state.operations;s.multi.clear();s.selected=owner?opKey(owner):null;
  if(!owner)return;this.reveal('operations',opKey(owner));
  const path=opKey({robotId:owner.robotId,pathId:owner.pathId});
  s.closed.delete(path);s.opened.add(path);
 }
 isOpen(type,n){
  const s=this.state[type];
  return !s.closed.has(n.key)&&(s.opened.has(n.key)||!n.target&&!n.owner||n.current);
 }
 focusOperation(owner){this.focus('operations',opKey(owner));}
 focus(type,k){if(!k)return;const s=this.state[type];s.focused=k;const element=$(CONFIG[type].element);const row=[...element.querySelectorAll('[data-tree-key]')].find(r=>r.dataset.treeKey===k);if(row){for(const other of element.querySelectorAll('[data-tree-key]'))other.tabIndex=other===row?0:-1;row.focus({preventScroll:true});row.scrollIntoView({block:'nearest'});}}
 selected(type,n){
  if(n.target)return this.selectedObject(n.target);
  if(n.owner){
   const s=this.state.operations;if(s.multi.size)return s.multi.has(n.key);
   const active=this.getActive();
   if(n.location&&n.owner.robotId===active.robotId&&n.owner.pathId===active.pathId)return active.locationIds.has(n.owner.locationId)&&this.state.operations.multi.size===0;
   const browsed=this.getBrowsed();
   return n.key===opKey(browsed)&&(!this.state.operations.selected||this.state.operations.selected===n.key);
  }
  return this.state[type].selected===n.key;
 }
 renderObjects(){this.render('objects');}
 renderOperations(){this.render('operations');}
 render(type){
  const s=this.state[type],c=CONFIG[type],root=$(c.element),active=document.activeElement;
  // Do not overwrite an inline editor during a background status update.
  if(s.renaming&&root.contains(active)&&active.matches('input.tree-inline-name'))return;
  const focusInside=root.contains(active),previous=active?.closest?.('[data-tree-key]')?.dataset.treeKey;
  s.nodes=this.build(type);const q=$(c.filter).value.trim().toLowerCase(),nodes=filterNodes(s.nodes,q),rows=[];
  const isOpen=n=>this.isOpen(type,n);
  function flatten(items,depth){for(const n of items){const branch=n.branch||n.children.length>0,open=branch&&(isOpen(n)||!!q);rows.push({n,depth,branch,open});if(open)flatten(n.children,depth+1);}}
  flatten(nodes,1);s.rows=rows;
  if(!rows.some(r=>r.n.key===s.focused))s.focused=rows.find(r=>this.selected(type,r.n))?.n.key??rows[0]?.n.key;
  root.innerHTML=rows.map(({n,depth,branch,open})=>{
   const selected=this.selected(type,n);
   const renaming=s.renaming===n.key;
   const flags=[selected?'tree-selected':'',n.current?'tree-current':'',n.displayed===false?'tree-blanked':''].join(' ');
   const draggable=!!n.ref||!!n.location&&n.rename;
   const badge=n.status?this.verificationBadge(n.status,true):'';
   return '<div role="treeitem" class="engineering-row '+flags+'" data-tree-key="'+esc(n.key)+'" style="--tree-depth:'+Math.min(depth-1,12)+'" aria-level="'+depth+'" aria-selected="'+selected+'" '+(branch?'aria-expanded="'+open+'" ':'')+'tabindex="'+(s.focused===n.key?0:-1)+'" '+(draggable&&!renaming?'draggable="true"':'')+'>'+
    '<button type="button" class="tree-disclosure" data-tree-disclosure tabindex="-1" '+(branch?'aria-label="'+(open?'Collapse ':'Expand ')+esc(n.label)+'"':'disabled aria-hidden="true"')+'>'+(branch?(open?'▾':'▸'):'')+'</button>'+
    (n.checked!==undefined?'<input type="checkbox" class="tree-visible" data-tree-visible tabindex="-1" '+(n.checked?'checked':'')+' aria-label="Show '+esc(n.label)+'">':'')+
    glyph(n.icon??'cube')+
    (renaming?'<input class="tree-inline-name" aria-label="Rename '+esc(n.label)+'" maxlength="'+(n.target?.kind==='asset'?256:64)+'" value="'+esc(n.label)+'">':'<span class="tree-node-name" title="'+esc(n.label)+'">'+esc(n.label)+'</span>')+
    (n.current?'<span class="tree-current-badge" title="Current operation">Current</span>':'')+
    badge+(n.detail?'<small class="tree-detail" title="'+esc(n.detail)+'">'+esc(n.detail)+'</small>':'')+
    (n.displayed===false?'<small class="tree-hidden-indicator" title="Not displayed in Graphic Viewer">hidden</small>':'')+'</div>';
  }).join('')||'<p class="empty-hint">No matching '+(type==='objects'?'objects':'operations')+'.</p>';
  if(focusInside&&!s.renaming)this.focus(type,previous??s.focused);
  this.refresh();
 }
 current(type){
  const s=this.state[type];
  return find(s.nodes,s.selected);
 }
 selectedNodes(type){
  const s=this.state[type];
  if(type==='operations'&&s.multi.size)return [...s.multi].map(k=>find(s.nodes,k)).filter(Boolean);
  if(type==='objects'){
   const selected=this.getObjectSelection().map(t=>find(s.nodes,sceneKey(t))).filter(Boolean);
   if(selected.length)return selected;
   const n=this.current(type);return n&&!n.target?[n]:[];
  }
  const n=this.current(type);return n?[n]:[];
 }
 selectedOperationOwners(){
  const owners=new Map();
  const visit=node=>{if(node.owner){const owner={robotId:node.owner.robotId,pathId:node.owner.pathId};owners.set(JSON.stringify([owner.robotId,owner.pathId]),owner);}else for(const child of node.children)visit(child);};
  for(const node of this.selectedNodes('operations'))visit(node);
  return [...owners.values()];
 }
 movable(type){
  const nodes=this.selectedNodes(type);
  return nodes.length&&nodes.every(n=>n.ref)?nodes.map(n=>n.ref):[];
 }
 refresh(){
  for(const type of Object.keys(CONFIG)){
   const s=this.state[type],nodes=this.selectedNodes(type),n=nodes.length===1?nodes[0]:null,[create,rename,move,remove,expand,collapse]=CONFIG[type].commands;
   $(create).disabled=this.data(type).folders.length>=MAX_TREE_FOLDERS;
   $(rename).disabled=!(n?.rename||n?.ref?.kind==='folder');
   $(move).disabled=!this.movable(type).length;
   $(remove).disabled=n?.ref?.kind!=='folder';
   $(expand).disabled=!s.rows.some(r=>r.branch&&!r.open);
   $(collapse).disabled=!s.rows.some(r=>r.branch&&r.open);
  }
  this.registry.refresh();this.onSelectionChanged?.();
 }
 row(type,event){const k=event.target.closest('[data-tree-key]')?.dataset.treeKey;return k?find(this.state[type].nodes,k):null;}
 toggle(type,n){const s=this.state[type];if(this.isOpen(type,n)){s.closed.add(n.key);s.opened.delete(n.key);}else{s.closed.delete(n.key);s.opened.add(n.key);}this.render(type);this.focus(type,n.key);}
 click(type,event){
  const n=this.row(type,event);if(!n)return;
  if(event.target.matches('.tree-inline-name'))return;
  if(event.target.closest('[data-tree-disclosure]')){this.toggle(type,n);return;}
  if(event.target.matches('[data-tree-visible]')){this.visibility(n.target,event.target.checked);return;}
  this.select(type,n,event);
 }
 select(type,n,event={}){
  const s=this.state[type];s.selected=n.key;s.focused=n.key;
  if(type==='objects'&&n.target){
   if(event.shiftKey&&s.anchor){
    const visible=s.rows.filter(r=>r.n.target).map(r=>r.n);
    const a=visible.findIndex(r=>r.key===s.anchor),b=visible.findIndex(r=>r.key===n.key);
    if(a>=0&&b>=0)this.selectObjects(visible.slice(Math.min(a,b),Math.max(a,b)+1).map(r=>r.target),{shiftKey:true});
    else this.selectObjects([n.target],event);
   }else{this.selectObjects([n.target],event);s.anchor=n.key;}
  }else if(type==='operations'&&n.owner){
   if(n.location){s.multi.clear();this.browseOperation(n.owner,event);}
   else if(event.ctrlKey||event.metaKey||event.shiftKey){
    const previous=s.multi.size?[...s.multi]:[opKey(this.getBrowsed())].filter(k=>k&&find(s.nodes,k)?.ref?.kind==='path');
    const next=new Set(previous),range=s.rows.filter(r=>r.n.ref?.kind==='path').map(r=>r.n.key);
    if(event.shiftKey&&range.includes(s.anchor)&&range.includes(n.key))for(const k of range.slice(Math.min(range.indexOf(s.anchor),range.indexOf(n.key)),Math.max(range.indexOf(s.anchor),range.indexOf(n.key))+1))next.add(k);
    else if(event.ctrlKey||event.metaKey){next.has(n.key)?next.delete(n.key):next.add(n.key);}
    else next.add(n.key);
    s.multi=next;s.anchor=n.key;
    if(next.size===1){const chosen=find(s.nodes,[...next][0]);s.multi.clear();s.selected=chosen.key;this.browseOperation(chosen.owner);}
    else {s.selected=next.size?[...next].at(-1):null;this.clearBrowse();this.render(type);}
   }else{s.multi.clear();s.anchor=n.key;this.browseOperation(n.owner,event);}
  }else{
   if(type==='operations'){s.multi.clear();this.clearBrowse();}
   else {this.clearScene();s.selected=n.key;}
   this.render(type);
  }
  this.focus(type,n.key);this.refresh();
 }
 doubleClick(type,event){
  if(event.target.closest('input,button'))return;
  const n=this.row(type,event);if(!n)return;
  if(type==='operations'&&n.owner)this.activateOperation(n.owner);
  else if(n.branch||n.children.length)this.toggle(type,n);
 }
 keydown(type,event){
  if(event.target.matches('input'))return;
  const s=this.state[type],n=this.row(type,event);if(!n)return;
  const index=s.rows.findIndex(r=>r.n.key===n.key),row=s.rows[index];
  let next;
  if(event.key==='ArrowDown')next=s.rows[Math.min(index+1,s.rows.length-1)];
  else if(event.key==='ArrowUp')next=s.rows[Math.max(0,index-1)];
  else if(event.key==='Home')next=s.rows[0];
  else if(event.key==='End')next=s.rows.at(-1);
  else if(event.key==='ArrowRight'){if(row.branch&&!row.open)this.toggle(type,n);else if(row.open&&s.rows[index+1]?.depth>row.depth)next=s.rows[index+1];}
  else if(event.key==='ArrowLeft'){if(row.open)this.toggle(type,n);else next=s.rows.slice(0,index).reverse().find(r=>r.depth===row.depth-1);}
  else if(event.key==='Enter'||event.key===' '){this.select(type,n,event);}
  else if(event.key==='F2'){this.select(type,n);this.rename(type);}
  else if(event.key==='ContextMenu'||event.key==='F10'&&event.shiftKey){this.contextMenu(type,event);}
  else return;
  event.preventDefault();event.stopPropagation();if(next)this.focus(type,next.n.key);
 }
 contextMenu(type,event){
  const n=this.row(type,event);if(!n)return;
  event.preventDefault();
  const anchor=event.target.getBoundingClientRect(),s=this.state[type];s.selected=n.key;s.focused=n.key;
  if(type==='objects'&&n.target){this.objectMenu(n.target,event);return;}
  if(type==='operations'&&n.location&&n.rename){this.locationMenu(n.owner.locationId,event,anchor);return;}
  if(n.owner){if(!s.multi.has(n.key)){s.multi.clear();this.browseOperation(n.owner,event);}}
  else if(type==='operations'){s.multi.clear();this.clearBrowse();}
  else {this.clearScene();s.selected=n.key;}
  this.render(type);this.focus(type,n.key);
  const [create,rename,move,remove,expand,collapse]=CONFIG[type].commands;
  const actions=[];
  if(n.owner&&s.multi.size<=1)actions.push(['Set Current Operation',()=>this.activateOperation(n.owner)]);
  if(type==='operations'&&!this.registry.state('path-load-selected')?.disabled)actions.push(['Load in Path Editor',()=>this.registry.execute('path-load-selected')]);
  if(type==='operations'&&!this.registry.state('sequence-add-selected')?.disabled)actions.push(['Add to Sequence',()=>this.registry.execute('sequence-add-selected')]);
  for(const id of [create,rename,move,remove,expand,collapse])if(!this.registry.state(id)?.disabled)actions.push([this.registry.state(id).label,()=>this.registry.execute(id)]);
  if(actions.length)this.showMenu(n.label,actions,event,anchor);
 }
 commit(type,action,fields){
  const study=this.getStudy();
  study.treeLayout=editTreeLayout(study.treeLayout,study,type,action,fields);
  this.persist();this.renderObjects();this.renderOperations();
 }
 create(type){
  try{
   const nodes=this.selectedNodes(type),n=nodes.length===1?nodes[0]:null,parent=n?.ref?.kind==='folder'?n.ref.id:null,id=crypto.randomUUID(),data=this.data(type);
   this.commit(type,'create',{folderId:parent,id,name:nextFolderName(data,parent,CONFIG[type].prefix)});
   const s=this.state[type];if(type==='objects')this.clearScene();else this.clearBrowse();s.multi.clear();s.selected=folderKey(id);this.reveal(type,s.selected);this.render(type);this.rename(type);
  }catch(error){this.toast(error.message,true);}
 }
 rename(type){
  const nodes=this.selectedNodes(type),n=nodes.length===1?nodes[0]:null;if(!n||!(n.rename||n.ref?.kind==='folder'))return;
  const s=this.state[type];s.selected=n.key;s.renaming=n.key;this.reveal(type,n.key);this.render(type);
  const input=$(CONFIG[type].element).querySelector('.tree-inline-name');if(!input){s.renaming=null;return;}
  input.focus();input.select();
  let done=false;
  const cancel=()=>{if(done)return;done=true;s.renaming=null;this.render(type);this.focus(type,n.key);};
  const commit=()=>{
   if(done)return;
   const value=input.value.trim();
   if(!value){this.toast('Enter a nonempty name.',true);input.focus();return;}
   try{
    // Release the inline editor before the existing render handlers run.
    done=true;s.renaming=null;
    if(n.ref?.kind==='folder')this.commit(type,'rename',{ref:n.ref,name:value});
    else if(n.target)this.onRenameObject(n.target,value);
    else this.renameOperation(n.owner,value);
    done=true;this.render(type);this.focus(type,n.key);
   }catch(error){done=false;s.renaming=n.key;this.toast(error.message,true);input.focus();}
  };
  input.onkeydown=e=>{e.stopPropagation();if(e.key==='Enter'){e.preventDefault();commit();}else if(e.key==='Escape'){e.preventDefault();cancel();}};
  input.addEventListener('blur',()=>{if(!done)cancel();});
 }
 ungroup(type){
  const nodes=this.selectedNodes(type),n=nodes.length===1?nodes[0]:null;if(n?.ref?.kind!=='folder')return;
  if(!window.confirm('Remove group "'+n.label+'"? Its contents will be kept in the parent group.'))return;
  try{this.state[type].selected=null;this.commit(type,'delete',{ref:n.ref});}catch(error){this.toast(error.message,true);}
 }
 move(type,refs,folderId){
  const list=Array.isArray(refs)?refs:[refs];
  if(!list.length||list.some(ref=>!ref))throw Error('Select movable objects or operations.');
  const study=this.getStudy();study.treeLayout=moveTreeRefs(study.treeLayout,study,type,list,folderId);
  this.persist();
  const s=this.state[type];
  if(folderId!==null){s.closed.delete(folderKey(folderId));s.opened.add(folderKey(folderId));}
  this.reveal(type,s.selected);this.renderObjects();this.renderOperations();this.focus(type,s.selected);
 }
 openMove(type){
  const refs=this.movable(type);if(!refs.length)return;
  this.moving={type,refs};const data=this.data(type),study=this.getStudy();
  const options=[new Option('Root','')];
  for(const f of data.folders){
   try{moveTreeRefs(study.treeLayout,study,type,refs,f.id);}
   catch{continue;}
   const labels=[f.name];let p=f.parentId;
   while(p!==null){const parent=data.folders.find(x=>x.id===p);if(!parent)break;labels.unshift(parent.name);p=parent.parentId;}
   options.push(new Option(labels.join(' / '),f.id));
  }
  $('tree-move-title').textContent=type==='operations'?'Move to Compound Operation':'Move to Object Group';
  $('tree-move-destination').replaceChildren(...options);$('tree-move-destination').value=folderOf(data,refs[0])??'';
  $('tree-move-error').hidden=true;$('tree-move-dialog').showModal();
 }

 assignNewPath(ref){
  const nodes=this.selectedNodes('operations'),n=nodes.length===1?nodes[0]:null;
  if(n?.ref?.kind!=='folder')return;
  const study=this.getStudy();study.treeLayout=editTreeLayout(study.treeLayout,study,'operations','move',{ref,folderId:n.ref.id});
 }
 expandAll(type,open){
  const s=this.state[type];s.closed.clear();s.opened.clear();walk(s.nodes,n=>{if(n.key!=='root'&&(n.branch||n.children.length))(open?s.opened:s.closed).add(n.key);});
  this.render(type);
 }
 dragStart(type,event){
  const n=this.row(type,event);if(!n||!n.ref&&!(n.location&&n.rename)){event.preventDefault();return;}
  const refs=n.ref?(this.selected(type,n)&&this.movable(type).length?this.movable(type):[n.ref]):[];
  this.drag={type,node:n,refs};event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',n.label);
 }
 dropTarget(type,event){
  const source=this.drag,n=this.row(type,event);
  if(!source||source.type!==type||!n||n.key===source.node.key)return null;
  if(source.node.ref&&Object.hasOwn(n,'dropFolder')){
   try{moveTreeRefs(this.getStudy().treeLayout,this.getStudy(),type,source.refs,n.dropFolder);return {n,folder:n.dropFolder};}catch{return null;}
  }
  if(type==='operations'&&source.node.location&&n.location&&source.node.rename&&n.rename&&source.node.owner.robotId===n.owner.robotId&&source.node.owner.pathId===n.owner.pathId){
   const bounds=event.target.closest('[data-tree-key]').getBoundingClientRect();return {n,before:event.clientY<bounds.top+bounds.height/2};
  }
  return null;
 }
 clearDrop(){for(const element of document.querySelectorAll('.tree-drop-into,.tree-drop-before,.tree-drop-after'))element.classList.remove('tree-drop-into','tree-drop-before','tree-drop-after');}
 dragOver(type,event){
  this.clearDrop();const dest=this.dropTarget(type,event);if(!dest)return;
  event.preventDefault();event.dataTransfer.dropEffect='move';
  event.target.closest('[data-tree-key]').classList.add(Object.hasOwn(dest,'folder')?'tree-drop-into':dest.before?'tree-drop-before':'tree-drop-after');
 }
 drop(type,event){
  const dest=this.dropTarget(type,event),source=this.drag;this.clearDrop();this.drag=null;
  if(!dest||!source)return;event.preventDefault();
  try{
   if(Object.hasOwn(dest,'folder')){this.state[type].selected=source.node.key;this.move(type,source.refs,dest.folder);}
   else this.reorderLocations(source.node.owner,dest.n.owner,dest.before);
  }catch(error){this.toast(error.message,true);}
 }
}
