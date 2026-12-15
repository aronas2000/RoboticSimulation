// Organizational hierarchy only. Physical ownership remains in the Study model.
export const TREE_KINDS=Object.freeze(['objects','operations']);
export const MAX_TREE_FOLDERS=128,MAX_TREE_DEPTH=12;
export function emptyTreeLayout(){return {objects:{folders:[],members:[]},operations:{folders:[],members:[]}};}
export function treeRefKey(ref){
 if(!ref)return '';
 if(ref.kind==='path')return JSON.stringify(['path',ref.robotId,ref.id]);
 if(['robot','asset','folder'].includes(ref.kind))return JSON.stringify([ref.kind,ref.id]);
 return '';
}
const validId=id=>typeof id==='string'&&id.length>0&&id.length<=256;
function nameOf(name){
 if(typeof name!=='string'||!name.trim()||name.trim().length>64)throw Error('Folder names must contain 1–64 characters.');
 return name.trim();
}
export function availableTreeRefs(study,tree){
 const robots=[...(study.mechanismId?[{id:study.mechanismId,paths:study.paths??[]}]:[]),...(study.libraryRobots??[])];
 if(tree==='operations')return robots.flatMap(r=>(r.paths??[]).map(p=>({kind:'path',robotId:r.id,id:p.id})));
 if(tree==='objects')return [...robots.map(r=>({kind:'robot',id:r.id})),...(study.geometry??[]).filter(a=>!a.attachment).map(a=>({kind:'asset',id:a.id}))];
 throw Error('Unknown viewer tree.');
}
export function validateTreeLayout(input,study){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Invalid viewer hierarchy.');
 const result=emptyTreeLayout();
 for(const tree of TREE_KINDS){
  const data=input[tree];
  if(!data||!Array.isArray(data.folders)||!Array.isArray(data.members)||data.folders.length>MAX_TREE_FOLDERS)throw Error('Invalid '+tree+' hierarchy.');
  const ids=new Set(),names=new Set(),folders=data.folders.map(f=>{
   if(!f||!validId(f.id)||ids.has(f.id)||!(f.parentId===null||validId(f.parentId)))throw Error('Invalid or duplicate folder identity.');
   ids.add(f.id);const name=nameOf(f.name),key=JSON.stringify([f.parentId,name.toLowerCase()]);
   if(names.has(key))throw Error('Folder names must be unique within their parent.');
   names.add(key);return {id:f.id,name,parentId:f.parentId};
  });
  const map=new Map(folders.map(f=>[f.id,f]));
  for(const folder of folders){
   let parent=folder.parentId,depth=1;const visited=new Set([folder.id]);
   while(parent!==null){
    if(!map.has(parent)||visited.has(parent))throw Error('Folder hierarchy contains a missing parent or cycle.');
    if(++depth>MAX_TREE_DEPTH)throw Error('Folder nesting exceeds '+MAX_TREE_DEPTH+' levels.');
    visited.add(parent);parent=map.get(parent).parentId;
   }
  }
  const allowed=new Map(availableTreeRefs(study,tree).map(ref=>[treeRefKey(ref),ref]));
  if(data.members.length>allowed.size)throw Error('Too many viewer hierarchy assignments.');
  const seen=new Set();
  const members=data.members.map(m=>{
   const key=treeRefKey(m?.ref);
   if(!allowed.has(key)||seen.has(key)||!map.has(m?.folderId))throw Error('Invalid, duplicate or missing viewer member.');
   seen.add(key);return {ref:allowed.get(key),folderId:m.folderId};
  });
  result[tree]={folders,members};
 }
 return result;
}
// Normal lifecycle deletion removes only stale membership, never a folder or
// engineering object. Server validation still rejects malformed client input.
export function pruneTreeLayout(layout,study){
 if(!layout)return layout;
 const result=emptyTreeLayout();
 for(const tree of TREE_KINDS){
  const data=layout[tree],allowed=new Set(availableTreeRefs(study,tree).map(treeRefKey));
  result[tree]={folders:data.folders,members:data.members.filter(m=>allowed.has(treeRefKey(m.ref)))};
 }
 return result;
}
export function folderOf(data,ref){
 return ref?.kind==='folder'?data.folders.find(f=>f.id===ref.id)?.parentId??null:data.members.find(m=>treeRefKey(m.ref)===treeRefKey(ref))?.folderId??null;
}
export function nextFolderName(data,parentId,prefix){
 let i=1;const used=new Set(data.folders.filter(f=>f.parentId===parentId).map(f=>f.name.toLowerCase()));
 while(used.has((prefix+i).toLowerCase()))i++;
 return prefix+i;
}
export function editTreeLayout(layout,study,tree,action,{ref,folderId=null,name,id}={}){
 if(!TREE_KINDS.includes(tree))throw Error('Unknown viewer tree.');
 const next=structuredClone(pruneTreeLayout(layout??emptyTreeLayout(),study)),data=next[tree];
 const existing=ref?.kind==='folder'?data.folders.find(f=>f.id===ref.id):null;
 if(action==='create')data.folders.push({id,name:nameOf(name),parentId:folderId});
 else if(action==='rename'){
  if(!existing)throw Error('Folder no longer exists.');existing.name=nameOf(name);
 }else if(action==='move'){
  if(ref?.kind==='folder'){
   if(!existing)throw Error('Folder no longer exists.');existing.parentId=folderId;
  }else{
   if(!availableTreeRefs(study,tree).some(t=>treeRefKey(t)===treeRefKey(ref)))throw Error('Object cannot be moved in this viewer.');
   data.members=data.members.filter(m=>treeRefKey(m.ref)!==treeRefKey(ref));
   if(folderId!==null)data.members.push({ref,folderId});
  }
 }else if(action==='delete'){
  if(!existing)throw Error('Folder no longer exists.');
  // Non-destructive ungroup: promote children, retaining their identities.
  data.folders=data.folders.filter(f=>f.id!==existing.id).map(f=>f.parentId===existing.id?{...f,parentId:existing.parentId}:f);
  data.members=data.members.flatMap(m=>m.folderId!==existing.id?[m]:existing.parentId===null?[]:[{...m,folderId:existing.parentId}]);
 }else throw Error('Unknown viewer edit.');
 return validateTreeLayout(next,study);
}
export function remapTreeLayout(layout,robots,assets,paths,makeId=()=>crypto.randomUUID()){
 if(!layout)return layout;
 const next=emptyTreeLayout();
 for(const tree of TREE_KINDS){
  const data=layout[tree],ids=new Map(data.folders.map(f=>[f.id,makeId()]));
  next[tree].folders=data.folders.map(f=>({...f,id:ids.get(f.id),parentId:f.parentId===null?null:ids.get(f.parentId)}));
  next[tree].members=data.members.map(m=>{
   const r=m.ref,ref=r.kind==='path'?{kind:'path',robotId:robots.get(r.robotId),id:paths.get(treeRefKey(r))}:r.kind==='robot'?{kind:'robot',id:robots.get(r.id)}:{kind:'asset',id:assets.get(r.id)};
   return {ref,folderId:ids.get(m.folderId)};
  });
 }
 return next;
}
export function reorderTreeLocations(targets,ids,destination,before=true){
 const moving=new Set(ids);
 if(moving.has(destination))return targets;
 const selected=targets.filter(t=>moving.has(t.id)),rest=targets.filter(t=>!moving.has(t.id));
 const i=rest.findIndex(t=>t.id===destination);
 if(!selected.length||i<0)return targets;
 return [...rest.slice(0,i+(before?0:1)),...selected,...rest.slice(i+(before?0:1))];
}

export function moveTreeRefs(layout,study,tree,refs,folderId){
 let next=layout??emptyTreeLayout();
 for(const ref of refs)next=editTreeLayout(next,study,tree,'move',{ref,folderId});
 return next;
}
