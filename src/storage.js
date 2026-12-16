import { upgradeProject, validateProject } from './project.js';
import {cadFormat, MAX_MCMASTER_CAD_BYTES} from './mcmaster.js';
import { fromBase64, toBase64 } from './geometry.js';
import { isPrivateResourceId, isResourceVersion, libraryResourceKey, MAX_LIBRARY_ROBOTS, robotResource } from './library.js';

export class StudyError extends Error {
 constructor(message,status=0){super(message);this.status=status;}
}
export class StudyStore {
 constructor(){this.assets=new Map();this.assetHashes=new Map();this.resources=new Map();}
 resolveResource=(id,version)=>{
  if(isPrivateResourceId(id)&&isResourceVersion(version)){
   const resource=this.resources.get(libraryResourceKey(id,version));
   if(resource)return resource;
  }
  return robotResource(id,version);
 };
 async libraryCatalog(){return (await this.request('/library')).json();}
 async listMcMasterParts(){return (await (await this.request('/mcmaster/parts')).json());}
 async uploadMcMasterCad(file){
  cadFormat(file?.name);
  if(!file?.size||file.size>MAX_MCMASTER_CAD_BYTES)throw new StudyError('CAD file must be between 1 byte and 50 MB.');
  const bytes=await file.arrayBuffer();
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
   value=>value.toString(16).padStart(2,'0')).join('');
  await this.request('/mcmaster/assets/'+hash,{method:'PUT',headers:{'Content-Type':'application/octet-stream'},body:bytes});
  return {hash,bytes:file.size};
 }
 async createMcMasterPart(fields){return (await (await this.request('/mcmaster/parts',{method:'POST',body:JSON.stringify(fields)})).json()).part;}
 async updateMcMasterPart(id,fields){await this.request('/mcmaster/parts/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify(fields)});}
 async deleteMcMasterPart(id){await this.request('/mcmaster/parts/'+encodeURIComponent(id),{method:'DELETE'});}
 async saveLibraryCollection(name,{id,parentId}={}){
  const response=await this.request('/library/collections',{
   method:id?'PATCH':'POST',body:JSON.stringify({name,id,parentId}),
  });
  return (await response.json()).collection;
 }
 async getResource(id,version){
  const key=libraryResourceKey(id,version);
  if(!isPrivateResourceId(id)||!isResourceVersion(version)||this.resources.has(key))return this.resolveResource(id,version);
  const {resource}=await (await this.request(`/library/${id}/${version}`)).json();
  this.resources.set(key,resource);
  return resource;
 }
 async publishResource(fields,base){
  const path=base?`/library/${base.id}/versions`:'/library';
  const {resource}=await (await this.request(path,{method:'POST',body:JSON.stringify({...fields,baseVersion:base?.version})})).json();
  this.resources.set(libraryResourceKey(resource.id,resource.version),resource);
  return resource;
 }
 async archiveResource(id,archived){
  await this.request(`/library/${id}`,{method:'PATCH',body:JSON.stringify({archived})});
 }
 async resourceReferences(id){
  return (await (await this.request(`/library/${id}/references`)).json()).studies;
 }
 async deleteResource(id){
  await this.request(`/library/${id}`,{method:'DELETE'});
 }
 async loadStudyResources(input){
  const robots=input?.libraryRobots;
  if(!Array.isArray(robots)||robots.length>MAX_LIBRARY_ROBOTS)return;
  const pins=new Map();
  for(const robot of robots){
   if(isPrivateResourceId(robot?.resourceId)&&isResourceVersion(robot.resourceVersion)){
    pins.set(libraryResourceKey(robot.resourceId,robot.resourceVersion),[robot.resourceId,robot.resourceVersion]);
   }
  }
  await Promise.all([...pins.values()].map(([id,version])=>this.getResource(id,version)));
 }
 async storeGeometry(asset){
  let hash=asset.assetRef??this.assetHashes.get(asset.base64);
  if(!hash){
   const bytes=fromBase64(asset.base64);
   hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(n=>n.toString(16).padStart(2,'0')).join('');
   if(!this.assets.has(hash))await this.request(`/assets/${hash}`,{method:'PUT',headers:{'Content-Type':'model/gltf-binary'},body:bytes});
   this.assetHashes.set(asset.base64,hash);
  }
  if(asset.base64)this.assets.set(hash,asset.base64);
  return hash;
 }
 async geometryBytes(hash){
  if(!this.assets.has(hash)){
   const response=await this.request(`/assets/${hash}`);
   this.assets.set(hash,toBase64(await response.arrayBuffer()));
  }
  return this.assets.get(hash);
 }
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
 async prepare(input){
  await this.loadStudyResources(input);
  const document=upgradeProject(structuredClone(input),this.resolveResource);
  for(let i=0;i<document.geometry.length;i++){
   const asset=document.geometry[i],source=input.geometry[i];
   asset.assetRef=await this.storeGeometry(asset);
   source.assetRef=asset.assetRef;
   delete asset.base64;
  }
  return validateProject(document,this.resolveResource);
 }
 async hydrate(input){
  await this.loadStudyResources(input);
  const document=upgradeProject(input,this.resolveResource);
  for(const asset of document.geometry){
   if(asset.base64)continue;
   asset.base64=await this.geometryBytes(asset.assetRef);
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
