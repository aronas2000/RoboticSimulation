import { upgradeProject, validateProject } from './project.js';
import { fromBase64, toBase64 } from './geometry.js';
import { JT_RESOURCE_ID, MAX_LIBRARY_ROBOTS, robotResource } from './library.js';

export class StudyError extends Error {
 constructor(message,status=0){super(message);this.status=status;}
}
export class StudyStore {
 constructor(){this.assets=new Map();this.assetHashes=new Map();this.resources=[];this.loadingResources=new Map();}
 async request(path,options={}){
  let response;
  try{response=await fetch(`/api${path}`,{...options,headers:{...(options.body&&typeof options.body==='string'?{'Content-Type':'application/json'}:{}),...options.headers}});}
  catch{throw new StudyError('Connection lost. Your changes are kept in this browser; reconnect to save them to the database.');}
  if(!response.ok){let message;try{message=(await response.json()).error;}catch{}
   throw new StudyError(message||(response.status===401?'Sign in to open and save your Studies.':'The Study service is unavailable. Please try again.'),response.status);
  }
  return response;
 }
 async list(){return (await (await this.request('/studies')).json()).studies;}
 async get(id){return (await this.request(`/studies/${id}`)).json();}
 async listResources(){return (await (await this.request('/resources')).json()).resources;}
 async getResource(id,version){
  const cached=this.resources.find(entry=>entry.id===id&&entry.version===version);
  if(cached||!JT_RESOURCE_ID.test(id??''))return cached??robotResource(id,version);
  if(!Number.isSafeInteger(version)||version<1)throw new Error('Invalid resource version.');
  const key=`${id}@${version}`;
  if(!this.loadingResources.has(key)){
   const loading=this.request(`/resources/${id}/${version}`).then(response=>response.json()).then(({resource})=>{
    this.resources.push(resource);
    return resource;
   }).finally(()=>this.loadingResources.delete(key));
   this.loadingResources.set(key,loading);
  }
  return this.loadingResources.get(key);
 }
 async resolveResources(input){
  if(Array.isArray(input?.libraryRobots)&&input.libraryRobots.length<=MAX_LIBRARY_ROBOTS){
   await Promise.all(input.libraryRobots.map(robot=>this.getResource(robot?.resourceId,robot?.resourceVersion)));
  }
  return this.resources;
 }
 async publishResource(id,model,asset,toolLength){
  const assetRef=await this.storeAsset(asset);
  const {base64,...geometry}=asset;
  const response=await this.request('/resources',{method:'POST',body:JSON.stringify({id,model,asset:{...geometry,assetRef},toolLength})});
  const {resource}=await response.json();
  if(!this.resources.some(entry=>entry.id===resource.id&&entry.version===resource.version))this.resources.push(resource);
  return resource;
 }
 async storeAsset(asset){
   let assetRef=asset.assetRef;
   if(!assetRef){
    let hash=this.assetHashes.get(asset.base64);
    if(!hash){
     const bytes=fromBase64(asset.base64);
     hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(n=>n.toString(16).padStart(2,'0')).join('');
     if(!this.assets.has(hash))await this.request(`/assets/${hash}`,{method:'PUT',headers:{'Content-Type':'model/gltf-binary'},body:bytes});
     this.assetHashes.set(asset.base64,hash);
    }
    assetRef=hash;
   }
   if(asset.base64)this.assets.set(assetRef,asset.base64);
   return assetRef;
 }
 async assetData(asset){
  if(asset.base64)return asset.base64;
  if(!this.assets.has(asset.assetRef)){
   const response=await this.request(`/assets/${asset.assetRef}`);
   this.assets.set(asset.assetRef,toBase64(await response.arrayBuffer()));
  }
  return this.assets.get(asset.assetRef);
 }
 async prepare(input){
  const resources=await this.resolveResources(input);
  const document=upgradeProject(structuredClone(input),resources);
  for(let i=0;i<document.geometry.length;i++){
   const asset=document.geometry[i];
   asset.assetRef=await this.storeAsset(asset);
   input.geometry[i].assetRef=asset.assetRef;
   delete asset.base64;
  }
  return validateProject(document,resources);
 }
 async hydrate(input){
  const document=upgradeProject(input,await this.resolveResources(input));
  for(const asset of document.geometry){
   asset.base64=await this.assetData(asset);
  }
  return document;
 }
 async create(document,{id=crypto.randomUUID(),clientKey=id}={}){
  return (await this.request('/studies',{method:'POST',body:JSON.stringify({id,clientKey,document:await this.prepare(document)})})).json();
 }
 async save(id,body){return (await this.request(`/studies/${id}`,{method:'PUT',body:JSON.stringify({...body,document:await this.prepare(body.document)})})).json();}
 async draft(id,body){return (await this.request(`/studies/${id}/draft`,{method:'PUT',body:JSON.stringify({...body,document:await this.prepare(body.document)})})).json();}
 async discardDraft(id,sessionId,through=Number.MAX_SAFE_INTEGER){await this.request(`/studies/${id}/draft?session=${encodeURIComponent(sessionId)}&through=${through}`,{method:'DELETE'});}
 async favorite(id,favorite){await this.request(`/studies/${id}/favorite`,{method:'PATCH',body:JSON.stringify({favorite})});}
 async rename(id,name,baseRevision){
  return (await this.request(`/studies/${id}`,{method:'PATCH',body:JSON.stringify({name,baseRevision})})).json();
 }
 async deleteStudy(id,revision){
  await this.request(`/studies/${id}?revision=${revision}`,{method:'DELETE'});
 }
}
function database(){return new Promise((resolve,reject)=>{
 const request=indexedDB.open('robotic-simulation-studies',2);
 request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains('studies'))db.createObjectStore('studies');if(!db.objectStoreNames.contains('pending'))db.createObjectStore('pending');};
 request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
});}
async function localRecord(store,key,value,remove=false){
 const db=await database();
 try{return await new Promise((resolve,reject)=>{
  const write=value!==undefined||remove,tx=db.transaction(store,write?'readwrite':'readonly'),table=tx.objectStore(store);
  const request=remove?table.delete(key):write?table.put(value,key):table.get(key);
  let result;request.onsuccess=()=>{result=request.result;};tx.oncomplete=()=>resolve(result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
 });}finally{db.close();}
}
export const loadLegacyStudy=()=>localRecord('studies','current');
export const loadPending=id=>localRecord('pending',id);
export const savePending=(id,value)=>localRecord('pending',id,value);
export const clearPending=id=>localRecord('pending',id,undefined,true);
