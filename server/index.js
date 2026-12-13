import { createBlankStudy, upgradeProject, validateProject } from '../src/project.js';
import { JT_RESOURCE_ID, MAX_LIBRARY_ROBOTS, validateJTResource } from '../src/library.js';

const MAX_DOCUMENT=1500*1024,MAX_ASSET=100*1024*1024;
const HASH=/^[a-f0-9]{64}$/,ID=/^[a-zA-Z0-9_-]{1,100}$/;
const metadata='id,name,units,revision,created_at,updated_at,last_opened_at,favorite';
class HttpError extends Error {constructor(status,message){super(message);this.status=status;}}
const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const fail=(status,message)=>{throw new HttpError(status,message);};
const timestamp=()=>new Date().toISOString();
const sessionId=value=>{if(!ID.test(value??''))fail(400,'Invalid editing session.');return value;};

async function readJSON(request){
 if(!request.headers.get('content-type')?.startsWith('application/json'))fail(415,'Use application/json.');
 const length=Number(request.headers.get('content-length')??0);
 if(length>MAX_DOCUMENT+65536)fail(413,'Study data is too large. Geometry must be stored separately.');
 // Bound parsing even when a caller does not supply Content-Length.
 const reader=request.body?.getReader();if(!reader)fail(400,'A request body is required.');
 const chunks=[];let size=0;
 while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_DOCUMENT+65536){await reader.cancel();fail(413,'Study data is too large.');}chunks.push(value);}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
 try{return JSON.parse(new TextDecoder().decode(bytes));}catch{fail(400,'Invalid request data.');}
}

async function documentForDatabase(input,db,owner){
 const resources=[];
 const instances=input?.libraryRobots;
 if(Array.isArray(instances)&&instances.length<=MAX_LIBRARY_ROBOTS){
  const versions=new Map();
  for(const robot of instances){
   if(JT_RESOURCE_ID.test(robot?.resourceId??'')&&Number.isSafeInteger(robot.resourceVersion)){
    versions.set(`${robot.resourceId}@${robot.resourceVersion}`,robot);
   }
  }
  for(const {resourceId,resourceVersion} of versions.values()){
   const row=await resourceRow(db,owner,resourceId,resourceVersion);
   if(row)resources.push(JSON.parse(row.definition_json));
  }
 }
 let document;
 try{document=validateProject(upgradeProject(input,resources),resources);}catch(error){fail(400,error.message);}
 let totalBytes=0;
 for(const asset of document.geometry){
  if(asset.base64||!HASH.test(asset.assetRef??''))fail(400,'Upload Study geometry before saving.');
  const stored=await db.prepare('SELECT byte_length FROM geometry_assets WHERE owner_id=? AND content_hash=?').bind(owner,asset.assetRef).first();
  if(!stored)fail(400,`Missing geometry for ${asset.name}.`);
  totalBytes+=stored.byte_length;if(totalBytes>120*1024*1024)fail(413,'Study geometry exceeds the 120 MB limit.');
  delete asset.base64;
 }
 const text=JSON.stringify(document);if(new TextEncoder().encode(text).byteLength>MAX_DOCUMENT)fail(413,'Study properties exceed the database document limit.');
 return {document,text};
}

function resourceRow(db,owner,id,version){
 return db.prepare('SELECT definition_json FROM library_resources WHERE owner_id=? AND id=? AND version=?').bind(owner,id,version).first();
}

async function library(request,db,owner,path){
 if(path==='/api/resources'&&request.method==='GET'){
  const {results}=await db.prepare('SELECT id,version,name FROM library_resources WHERE owner_id=? ORDER BY created_at DESC,id,version DESC').bind(owner).all();
  return json({resources:results});
 }
 if(path==='/api/resources'&&request.method==='POST'){
  const body=await readJSON(request);
  let resource;
  try{resource=validateJTResource({...body,version:1});}catch(error){fail(400,error.message);}
  const {id,version,model,asset}=resource,text=JSON.stringify(resource);
  if(new TextEncoder().encode(text).byteLength>MAX_DOCUMENT)fail(413,'JT resource properties exceed the database document limit.');
  const stored=await db.prepare('SELECT 1 FROM geometry_assets WHERE owner_id=? AND content_hash=?').bind(owner,asset.assetRef).first();
  if(!stored)fail(400,'Upload JT resource geometry before publishing.');
  const result=await db.prepare('INSERT OR IGNORE INTO library_resources(owner_id,id,version,name,asset_ref,definition_json,created_at) VALUES(?,?,?,?,?,?,?)')
   .bind(owner,id,version,model.name,asset.assetRef,text,timestamp()).run();
  if(result.meta.changes)return json({resource},201);
  const existing=await resourceRow(db,owner,id,version);
  if(existing?.definition_json===text)return json({resource:JSON.parse(existing.definition_json)});
  fail(409,'This resource version has already been published.');
 }
 const match=path.match(/^\/api\/resources\/([^/]+)\/(\d+)$/);
 if(match&&request.method==='GET'&&JT_RESOURCE_ID.test(match[1])&&Number.isSafeInteger(Number(match[2]))){
  const row=await resourceRow(db,owner,match[1],Number(match[2]));
  if(row)return json({resource:JSON.parse(row.definition_json)});
 }
 fail(404,'Resource version not found.');
}

async function ownedStudy(db,id,owner){
 if(!ID.test(id))fail(404,'Study not found.');
 const row=await db.prepare('SELECT * FROM studies WHERE id=? AND owner_id=?').bind(id,owner).first();
 if(!row)fail(404,'Study not found.');return row;
}

function studyResult(row){
 const study=Object.fromEntries(metadata.split(',').map(k=>[k,row[k]]));
 study.favorite=Boolean(study.favorite);return study;
}

async function api(request,env){
 const url=new URL(request.url),path=url.pathname,db=env.DB;
 if(path==='/api/health'&&request.method==='GET'){
  if(!db||!env.BUCKET)fail(503,'Study storage is unavailable.');
  await db.prepare('SELECT id FROM studies LIMIT 1').first();
  return json({ok:true,database:'ready',geometry:'ready'});
 }
 const owner=request.headers.get('oai-authenticated-user-id')||env.LOCAL_DEV_USER;
 if(!owner)fail(401,'Sign in to open and save your Studies.');
 if(!db||!env.BUCKET)fail(503,'Study storage is unavailable.');
 if(!['GET','HEAD'].includes(request.method)){
  const origin=request.headers.get('origin');if(origin&&origin!==url.origin)fail(403,'This request must come from the application.');
 }
 if(path==='/api/resources'||path.startsWith('/api/resources/'))return library(request,db,owner,path);
 const assetMatch=path.match(/^\/api\/assets\/([a-f0-9]{64})$/);
 if(assetMatch){
  const hash=assetMatch[1],key=`${encodeURIComponent(owner)}/${hash}`;
  const asset=await db.prepare('SELECT * FROM geometry_assets WHERE owner_id=? AND content_hash=?').bind(owner,hash).first();
  if(request.method==='HEAD')return new Response(null,{status:asset?200:404,headers:{'Cache-Control':'no-store'}});
  if(request.method==='GET'){
   if(!asset)fail(404,'Geometry not found.');const object=await env.BUCKET.get(asset.object_key);
   if(!object)fail(404,'Geometry not found.');
   return new Response(object.body,{headers:{'Content-Type':'model/gltf-binary','Content-Length':String(object.size),'Cache-Control':'private, max-age=86400','ETag':object.httpEtag,'X-Content-Type-Options':'nosniff'}});
  }
  if(request.method==='PUT'){
   if(asset)return json({assetRef:hash,bytes:asset.byte_length});
   const length=Number(request.headers.get('content-length'));
   if(!Number.isSafeInteger(length)||length<=0)fail(411,'Geometry needs a known upload size.');
   if(length>MAX_ASSET)fail(413,'Geometry uploads must be at most 100 MB.');
   if(!request.body)fail(400,'Geometry is empty.');
   // R2 verifies the supplied checksum while consuming the request stream.
   await env.BUCKET.put(key,request.body,{sha256:hash,httpMetadata:{contentType:'model/gltf-binary'}});
   await db.prepare('INSERT OR IGNORE INTO geometry_assets(owner_id,content_hash,object_key,byte_length,created_at) VALUES(?,?,?,?,?)').bind(owner,hash,key,length,timestamp()).run();
   return json({assetRef:hash,bytes:length},201);
  }
  fail(405,'Unsupported geometry command.');
 }
 if(path==='/api/studies'){
  if(request.method==='GET'){
   const {results}=await db.prepare(`SELECT ${metadata},EXISTS(SELECT 1 FROM study_drafts d WHERE d.study_id=studies.id) AS has_draft FROM studies WHERE owner_id=? ORDER BY favorite DESC,COALESCE(last_opened_at,updated_at) DESC LIMIT 500`).bind(owner).all();
   return json({studies:results.map(row=>({...studyResult(row),has_draft:Boolean(row.has_draft)}))});
  }
  if(request.method==='POST'){
   const body=await readJSON(request),id=body.id??crypto.randomUUID(),clientKey=body.clientKey??id;
   if(!ID.test(id)||typeof clientKey!=='string'||clientKey.length>150)fail(400,'Invalid Study identity.');
   const existing=await db.prepare('SELECT * FROM studies WHERE owner_id=? AND client_key=?').bind(owner,clientKey).first();
   if(existing)return json({study:studyResult(existing),document:JSON.parse(existing.document_json)},200);
   if(!body.document&&(typeof body.name!=='string'||!body.name.trim()||body.name.length>64))fail(400,'The Study name must contain 1–64 characters.');
   const {document,text}=await documentForDatabase(body.document??createBlankStudy(body.name),db,owner),now=timestamp();
   try{await db.batch([
    db.prepare('INSERT INTO studies(id,owner_id,name,units,revision,document_json,created_at,updated_at,last_opened_at,client_key) VALUES(?,?,?,?,1,?,?,?,?,?)').bind(id,owner,document.name,'mm',text,now,now,now,clientKey),
    db.prepare('INSERT INTO study_revisions(study_id,revision,document_json,created_at) VALUES(?,1,?,?)').bind(id,text,now),
   ]);}catch(error){
    const retry=await db.prepare('SELECT * FROM studies WHERE owner_id=? AND client_key=?').bind(owner,clientKey).first();
    if(retry)return json({study:studyResult(retry),document:JSON.parse(retry.document_json)});
    throw error;
   }
   return json({study:{id,name:document.name,units:'mm',revision:1,created_at:now,updated_at:now,last_opened_at:now,favorite:false},document},201);
  }
  fail(405,'Unsupported Study command.');
 }
 const match=path.match(/^\/api\/studies\/([a-zA-Z0-9_-]{1,100})(?:\/(draft|favorite))?$/);
 if(!match)fail(404,'Command not found.');
 const [,id,action]=match,row=await ownedStudy(db,id,owner);
 if(action==='favorite'&&request.method==='PATCH'){
  const body=await readJSON(request);if(typeof body.favorite!=='boolean')fail(400,'Invalid favorite value.');
  await db.prepare('UPDATE studies SET favorite=? WHERE id=? AND owner_id=?').bind(Number(body.favorite),id,owner).run();
  return json({favorite:body.favorite});
 }
 if(action==='favorite')fail(405,'Unsupported favorite command.');
 if(action==='draft'){
  if(request.method==='DELETE'){
   const sid=sessionId(url.searchParams.get('session'));
   const through=Number(url.searchParams.get('through')??Number.MAX_SAFE_INTEGER);
   if(!Number.isSafeInteger(through)||through<0)fail(400,'Invalid recovery sequence.');
   await db.prepare('DELETE FROM study_drafts WHERE study_id=? AND session_id=? AND edit_sequence<=?').bind(id,sid,through).run();
   return json({ok:true});
  }
  if(request.method==='PUT'){
   const body=await readJSON(request),sid=sessionId(body.sessionId);
   if(!Number.isInteger(body.baseRevision)||body.baseRevision!==row.revision)fail(409,'This Study changed in another session. Reopen it or save your work as a new Study.');
   if(!Number.isSafeInteger(body.editSequence)||body.editSequence<0)fail(400,'Invalid edit sequence.');
   const {text}=await documentForDatabase(body.document,db,owner),now=timestamp();
   const result=await db.prepare(`INSERT INTO study_drafts(study_id,session_id,base_revision,edit_sequence,document_json,updated_at)
    SELECT id,?,?,?,?,? FROM studies WHERE id=? AND owner_id=? AND revision=?
    ON CONFLICT(study_id,session_id) DO UPDATE SET base_revision=excluded.base_revision,edit_sequence=excluded.edit_sequence,document_json=excluded.document_json,updated_at=excluded.updated_at
    WHERE excluded.edit_sequence>=study_drafts.edit_sequence`).bind(sid,body.baseRevision,body.editSequence,text,now,id,owner,body.baseRevision).run();
   if(!result.meta.changes)fail(409,'The Study or recovery draft is newer than this request.');
   return json({updated_at:now,editSequence:body.editSequence});
  }
  fail(405,'Unsupported recovery command.');
 }
 if(request.method==='GET'){
  const draft=await db.prepare('SELECT * FROM study_drafts WHERE study_id=? ORDER BY updated_at DESC LIMIT 1').bind(id).first();
  await db.prepare('UPDATE studies SET last_opened_at=? WHERE id=? AND owner_id=?').bind(timestamp(),id,owner).run();
  return json({study:studyResult(row),document:JSON.parse(row.document_json),draft:draft?{sessionId:draft.session_id,baseRevision:draft.base_revision,editSequence:draft.edit_sequence,updated_at:draft.updated_at,document:JSON.parse(draft.document_json)}:null});
 }
 if(request.method==='DELETE'){
  const base=Number(url.searchParams.get('revision'));
  if(!Number.isSafeInteger(base)||base<1)fail(400,'A Study revision is required.');
  const current='SELECT id FROM studies WHERE id=? AND owner_id=? AND revision=?';
  const results=await db.batch([
   db.prepare(`DELETE FROM study_drafts WHERE study_id IN (${current})`).bind(id,owner,base),
   db.prepare(`DELETE FROM study_revisions WHERE study_id IN (${current})`).bind(id,owner,base),
   db.prepare('DELETE FROM studies WHERE id=? AND owner_id=? AND revision=?').bind(id,owner,base),
  ]);
  if(!results[2].meta.changes)fail(409,'The Study changed. Refresh the list before deleting it.');
  return json({ok:true});
 }
 if(request.method==='PUT'||request.method==='PATCH'){
  const body=await readJSON(request),base=body.baseRevision;
  if(!Number.isInteger(base)||base!==row.revision)fail(409,'This Study changed in another session. Reopen it or use Save As to keep your changes separately.');
  const rename=request.method==='PATCH';
  const name=typeof body.name==='string'?body.name.trim():'';
  if(rename&&(!name||name.length>64))fail(400,'The Study name must contain 1–64 characters.');
  const renamed=rename?{...JSON.parse(row.document_json),name}:null;
  if(rename&&name===row.name)return json({study:studyResult(row),document:renamed});
  const {document,text}=rename?{document:renamed,text:JSON.stringify(renamed)}:await documentForDatabase(body.document,db,owner);
  const now=timestamp();
  const results=await db.batch([
   db.prepare('INSERT INTO study_revisions(study_id,revision,document_json,created_at) SELECT id,revision+1,?,? FROM studies WHERE id=? AND owner_id=? AND revision=?').bind(text,now,id,owner,base),
   db.prepare('UPDATE studies SET name=?,document_json=?,revision=revision+1,updated_at=? WHERE id=? AND owner_id=? AND revision=?').bind(document.name,text,now,id,owner,base),
  ]);
  if(!results[1].meta.changes)fail(409,'A newer Study revision was saved. Use Save As to retain your changes.');
  if(!rename&&body.sessionId){
   const sid=sessionId(body.sessionId);
   await db.prepare('DELETE FROM study_drafts WHERE study_id=? AND session_id=? AND edit_sequence<=?').bind(id,sid,body.editSequence??0).run();
  }
  return json({study:{...studyResult(row),name:document.name,revision:base+1,updated_at:now},document});
 }
 fail(405,'Unsupported Study command.');
}

export default {
 async fetch(request,env){
  if(!new URL(request.url).pathname.startsWith('/api/'))return env.ASSETS.fetch(request);
  try{return await api(request,env);}catch(error){
   if(!(error instanceof HttpError))console.error('Study API error:',error.message);
   return json({error:error instanceof HttpError?error.message:'The Study could not be saved or loaded. Please try again.'},error.status??500);
  }
 },
};
