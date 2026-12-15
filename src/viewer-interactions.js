// Semantic selection and screen-space rectangle helpers, independent of DOM.
export const PICK_FILTERS=Object.freeze(['robot','equipment','geometry','location']);
export const NAV_MODES=Object.freeze(['select','rotate','pan','zoom']);
export const NAV_PROFILES=Object.freeze(['ps','orbit']);
export function selectionKey(target){
 if(!target)return '';
 if(target.kind==='robot')return JSON.stringify(['robot',target.id,target.link??null]);
 if(target.kind==='asset')return JSON.stringify(['asset',target.id,target.path==='0'?'':target.path??'']);
 if(target.kind==='location')return JSON.stringify(['location',target.robotId,target.pathId,target.id]);
 return '';
}
export function uniqueSelection(targets){
 const entries=new Map();
 for(const target of targets??[]){const key=selectionKey(target);if(key)entries.set(key,target);}
 return [...entries.values()];
}
export function updateSceneSelection(current,picked,{toggle=false,add=false}={}){
 const incoming=uniqueSelection(picked),next=new Map(uniqueSelection(toggle||add?current:[]).map(t=>[selectionKey(t),t]));
 for(const target of incoming){const key=selectionKey(target);if(toggle&&next.has(key))next.delete(key);else next.set(key,target);}
 return [...next.values()];
}
export function selectionRectangle(start,end){
 return {left:Math.min(start.x,end.x),right:Math.max(start.x,end.x),top:Math.min(start.y,end.y),bottom:Math.max(start.y,end.y),crossing:end.x<start.x};
}
export function rectangleMatches(bounds,rect){
 return rect.crossing?bounds.left<=rect.right&&bounds.right>=rect.left&&bounds.top<=rect.bottom&&bounds.bottom>=rect.top:
 bounds.left>=rect.left&&bounds.right<=rect.right&&bounds.top>=rect.top&&bounds.bottom<=rect.bottom;
}
export function normalizeViewerPreferences(value={}){
 return {
  profile:NAV_PROFILES.includes(value?.profile)?value.profile:'ps',
  projection:value?.projection==='orthographic'?'orthographic':'perspective',
  filters:Array.isArray(value?.filters)?PICK_FILTERS.filter(f=>value.filters.includes(f)):[...PICK_FILTERS],
  hoverColor:/^#[0-9a-f]{6}$/i.test(value?.hoverColor??'')?value.hoverColor:'#00d8ff',
  selectionColor:/^#[0-9a-f]{6}$/i.test(value?.selectionColor??'')?value.selectionColor:'#ff5500',
  toolbar:value?.toolbar&&Number.isFinite(value.toolbar.x)&&Number.isFinite(value.toolbar.y)?{x:Math.max(0,Math.min(1,value.toolbar.x)),y:Math.max(0,Math.min(1,value.toolbar.y))}:null,
 };
}
export function pointerAction(mode,profile,button,modifiers={},pointerType='mouse'){
 if(button===2)return 'context-pan';
 if(button===1)return modifiers.shiftKey?'pan':modifiers.ctrlKey||modifiers.metaKey?'zoom':'rotate';
 if(button!==0)return 'none';
 if(mode!=='select')return mode;
 if(pointerType==='touch'||profile==='orbit'&&!modifiers.ctrlKey&&!modifiers.metaKey&&!modifiers.shiftKey)return 'orbit-select';
 return 'box-select';
}

// A component contains its own entities; unrelated instances never match.
export function containsTarget(parent,child){
 if(!parent||!child||parent.kind!==child.kind||parent.id!==child.id)return false;
 if(parent.kind==='robot')return parent.link==null||parent.link===child.link;
 if(parent.kind==='asset'){
  const path=parent.path==='0'?'':parent.path??'',other=child.path==='0'?'':child.path??'';
  return !path||other===path||other.startsWith(path+'/');
 }
 return selectionKey(parent)===selectionKey(child);
}
export function displayAllowed(target,blanked=[],isolated=null){
 return (!isolated||isolated.some(parent=>containsTarget(parent,target)))&&!blanked.some(parent=>containsTarget(parent,target));
}
export function displayChanges(blanked,isolated,targets,action,visible=()=>true){
 let hidden=uniqueSelection(blanked),only=isolated===null?null:uniqueSelection(isolated);
 if(action==='all')return {blanked:[],isolated:null};
 if(action==='only')return {blanked:[],isolated:uniqueSelection(targets)};
 for(const t of uniqueSelection(targets)){
  const hide=action==='blank'||action==='toggle'&&visible(t);
  if(hide){hidden=uniqueSelection([...hidden,t]);continue;}
  hidden=hidden.filter(h=>!containsTarget(h,t)&&!containsTarget(t,h));
  if(only&&!only.some(parent=>containsTarget(parent,t)))only=uniqueSelection([...only,t]);
 }
 return {blanked:hidden,isolated:only};
}
