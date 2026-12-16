import { createBlankStudy, upgradeProject, validateJoints } from '../src/project.js';
import { handleMcMaster } from './mcmaster.js';
import { isPrivateResourceId, isResourceVersion, libraryResourceKey, MAX_LIBRARY_ROBOTS, robotResource } from '../src/library.js';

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
 const pins=new Map();
 if(Array.isArray(input?.libraryRobots)&&input.libraryRobots.length<=MAX_LIBRARY_ROBOTS){
  for(const robot of input.libraryRobots){
   if(isPrivateResourceId(robot?.resourceId)&&isResourceVersion(robot.resourceVersion)){
    pins.set(libraryResourceKey(robot.resourceId,robot.resourceVersion),[robot.resourceId,robot.resourceVersion]);
   }
  }
 }
 const resources=new Map();
 if(pins.size){
  const rows=await Promise.all([...pins.values()].map(([id,version])=>
   db.prepare('SELECT definition_json FROM library_versions WHERE owner_id=? AND resource_id=? AND version=?').bind(owner,id,version).first()));
  for(const row of rows.filter(Boolean)){
   const resource=JSON.parse(row.definition_json);
   resources.set(libraryResourceKey(resource.id,resource.version),resource);
  }
 }
 let document;
 try{
  document=upgradeProject(input,(id,version)=>isPrivateResourceId(id)&&isResourceVersion(version)
   ?resources.get(libraryResourceKey(id,version))??robotResource(id,version)
   :robotResource(id,version));
 }catch(error){fail(400,error.message);}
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

async function ownedStudy(db,id,owner){
 if(!ID.test(id))fail(404,'Study not found.');
 const row=await db.prepare('SELECT * FROM studies WHERE id=? AND owner_id=?').bind(id,owner).first();
 if(!row)fail(404,'Study not found.');return row;
}

function studyResult(row){
 const study=Object.fromEntries(metadata.split(',').map(k=>[k,row[k]]));
 study.favorite=Boolean(study.favorite);return study;
}

function libraryText(value,max,label,required=false){
 const text=typeof value==='string'?value.trim():'';
 if(text.length>max||(required&&!text))fail(400,`${label} must contain ${required?'1–':'at most '}${max} characters.`);
 return text;
}

const legacyCollections = `
 SELECT 'legacy:' || lower(name) AS id, NULL AS parent_id, min(name) AS name
 FROM (
  SELECT 'Robots' AS name UNION ALL SELECT 'Robot Equipment'
  UNION ALL
  SELECT json_extract(definition_json,'$.category') FROM library_versions
   WHERE owner_id=? AND json_extract(definition_json,'$.collectionId') IS NULL
 )
 WHERE name IS NOT NULL AND name<>'' GROUP BY lower(name)`;
const legacyId = name => 'legacy:' + name.replace(/[A-Z]/g, letter => letter.toLowerCase());

async function listCollections(db, owner){
 const {results}=await db.prepare(`WITH legacy AS (${legacyCollections})
  SELECT id,parent_id AS parentId,name FROM library_collections WHERE owner_id=?
  UNION ALL
  SELECT id,parent_id,name FROM legacy WHERE NOT EXISTS (
   SELECT 1 FROM library_collections c WHERE c.owner_id=? AND c.id=legacy.id
  )`).bind(owner,owner,owner).all();
 return results;
}

async function collectionApi(request,db,owner){
 if(!['POST','PATCH'].includes(request.method))fail(405,'Unsupported collection command.');
 const body=await readJSON(request);
 const name=libraryText(body?.name,64,'Collection name',true);
 // Give legacy folders a stable record before they acquire a new name or children.
 await db.prepare(`INSERT OR IGNORE INTO library_collections(owner_id,id,parent_id,name)
  SELECT ?,id,parent_id,name FROM (${legacyCollections})`).bind(owner,owner).run();
 if(request.method==='POST'){
  const parentId=body.parentId??null;
  if(parentId!==null && (typeof parentId!=='string' ||
    !await db.prepare('SELECT id FROM library_collections WHERE owner_id=? AND id=?').bind(owner,parentId).first())){
   fail(404,'Parent collection not found.');
  }
  const collection=await db.prepare(`INSERT OR IGNORE INTO library_collections(owner_id,id,parent_id,name)
   VALUES(?,?,?,?) RETURNING id,parent_id AS parentId,name`).bind(owner,crypto.randomUUID(),parentId,name).first();
  if(!collection)fail(409,'A collection with that name already exists at this level.');
  return json({collection},201);
 }
 if(typeof body.id!=='string')fail(404,'Collection not found.');
 const current=await db.prepare('SELECT id FROM library_collections WHERE owner_id=? AND id=?').bind(owner,body.id).first();
 if(!current)fail(404,'Collection not found.');
 const collection=await db.prepare(`UPDATE library_collections AS target SET name=?
  WHERE owner_id=? AND id=? AND NOT EXISTS (
   SELECT 1 FROM library_collections sibling WHERE sibling.owner_id=target.owner_id
    AND sibling.parent_id IS target.parent_id AND sibling.id<>target.id AND sibling.name=? COLLATE NOCASE
  ) RETURNING id,parent_id AS parentId,name`).bind(name,owner,body.id,name).first();
 if(!collection)fail(409,'A collection with that name already exists at this level.');
 return json({collection});
}

async function publicationCollection(db,owner,body){
 const collections=await listCollections(db,owner);
 if(body?.collectionId!==undefined){
  const collection=collections.find(row=>row.id===body.collectionId);
  if(!collection)fail(404,'Collection not found.');
  return collection;
 }
 const name=libraryText(body?.category,64,'Collection')||'Robots';
 const id=legacyId(name);
 const find=rows=>rows.find(row=>row.id===id)??rows.find(row=>row.parentId===null&&legacyId(row.name)===id);
 const existing=find(collections);
 if(existing)return existing;
 await db.prepare('INSERT OR IGNORE INTO library_collections(owner_id,id,parent_id,name) VALUES(?,?,NULL,?)')
  .bind(owner,id,name).run();
 const created=find(await listCollections(db,owner));
 if(!created)fail(409,'Collection changed. Refresh and try again.');
 return created;
}

function libraryDefinition(body,id,version,source,collection){
 const name=libraryText(body.name,64,'Resource name',true);
 const {id:collectionId,name:category}=collection;
 const description=libraryText(body.description,300,'Description');
 if(source.geometry)return {
  id,version,name,category,collectionId,description,geometry:source.geometry,
  ...(source.thumbnail?{thumbnail:source.thumbnail}:{}),
 };
 let home;
 try{home=validateJoints(body.home??source.model.home,source.model);}
 catch{fail(400,'The home pose must be within the joint limits.');}
 return {
  id,version,category,collectionId,description,source:source.source??{id:source.id,version:source.version},
  model:{...source.model,name,home},meshDirectory:source.meshDirectory,
  components:source.components??['base_link',...source.model.joints.map((_,index)=>`link_${index+1}`)],
  frames:source.frames??['base','flange'],
 };
}

const referenceMatch = document => `(
 EXISTS(SELECT 1 FROM json_each(${document},'$.libraryRobots') r WHERE json_extract(r.value,'$.resourceId')=?1)
 OR EXISTS(SELECT 1 FROM json_each(${document},'$.geometry') g WHERE json_extract(g.value,'$.libraryResource.id')=?1)
)`;

const referencingStudies = `SELECT s.id,s.name FROM studies s WHERE s.owner_id=?2 AND (
 ${referenceMatch('s.document_json')}
 OR EXISTS(SELECT 1 FROM study_drafts d WHERE d.study_id=s.id AND ${referenceMatch('d.document_json')})
)`;

async function resourceReferences(db,owner,id){
 const resource=await db.prepare('SELECT id FROM library_resources WHERE owner_id=? AND id=? AND deleted_at IS NULL')
  .bind(owner,id).first();
 if(!resource)fail(404,'Library resource not found.');
 const {results}=await db.prepare(`${referencingStudies} ORDER BY lower(s.name),s.id`).bind(id,owner).all();
 return results;
}

async function libraryApi(request,db,owner,path){
 if(path==='/api/library/collections')return collectionApi(request,db,owner);
 if(path==='/api/library'&&request.method==='GET'){
  const {results}=await db.prepare(`SELECT v.resource_id AS id,v.version,
   COALESCE(json_extract(v.definition_json,'$.name'),json_extract(v.definition_json,'$.model.name')) AS name,
   json_extract(v.definition_json,'$.category') AS category,
   json_extract(v.definition_json,'$.collectionId') AS collectionId,
   r.archived,v.published_at,json_extract(v.definition_json,'$.geometry.format') AS format,
   json_extract(v.definition_json,'$.thumbnail') AS thumbnail
   FROM library_versions v JOIN library_resources r ON r.owner_id=v.owner_id AND r.id=v.resource_id
   WHERE v.owner_id=? AND r.deleted_at IS NULL ORDER BY lower(category),lower(name),v.resource_id,v.version DESC`).bind(owner).all();
  return json({collections:await listCollections(db,owner),resources:results.map(row=>({
   ...row,collectionId:row.collectionId??legacyId(row.category??'Robots'),archived:Boolean(row.archived),
  }))});
 }
 if(path==='/api/library'&&request.method==='POST'){
  const body=await readJSON(request);
  const id=`robot-${crypto.randomUUID()}`;
  let source=robotResource('kuka-kr60-ha',1);
  if(body?.geometry){
   const {assetRef,metadata,triangles,thumbnail}=body.geometry;
   if(thumbnail!==undefined&&(typeof thumbnail!=='string'||thumbnail.length>16000||
     !/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(thumbnail)))fail(400,'Invalid resource thumbnail.');
   if(!HASH.test(assetRef??'')||!Number.isInteger(triangles)||triangles<1||triangles>5000000)fail(400,'Invalid JT geometry.');
   const asset=await db.prepare('SELECT byte_length FROM geometry_assets WHERE owner_id=? AND content_hash=?').bind(owner,assetRef).first();
   if(!asset)fail(400,'Upload the JT display geometry before saving the resource.');
   source={geometry:{assetRef,format:'jt',units:'mm',upAxis:'Z',metadata,triangles},thumbnail};
  }
  const resource=libraryDefinition(body??{},id,1,source,await publicationCollection(db,owner,body));
  await db.batch([
   db.prepare('INSERT INTO library_resources(owner_id,id) VALUES(?,?)').bind(owner,id),
   db.prepare('INSERT INTO library_versions(owner_id,resource_id,version,definition_json,published_at) VALUES(?,?,?,?,?)')
    .bind(owner,id,1,JSON.stringify(resource),timestamp()),
  ]);
  return json({resource},201);
 }
 const match=path.match(/^\/api\/library\/([^/]+)(?:\/(\d+|versions|references))?$/);
 if(!match||!isPrivateResourceId(match[1]))fail(404,'Library resource not found.');
 const [,id,action]=match;
 if(request.method==='GET'&&isResourceVersion(Number(action))){
  const row=await db.prepare('SELECT definition_json FROM library_versions WHERE owner_id=? AND resource_id=? AND version=?')
   .bind(owner,id,Number(action)).first();
  if(!row)fail(404,'Library resource version not found.');
  return json({resource:JSON.parse(row.definition_json)});
 }
 if(action==='references'&&request.method==='GET'){
  return json({studies:await resourceReferences(db,owner,id)});
 }
 if(!action&&request.method==='DELETE'){
  const result=await db.prepare(`UPDATE library_resources SET deleted_at=?3
   WHERE owner_id=?2 AND id=?1 AND deleted_at IS NULL AND NOT EXISTS (${referencingStudies})`)
   .bind(id,owner,timestamp()).run();
  if(result.meta.changes)return json({deleted:true});
  const studies=await resourceReferences(db,owner,id);
  const names=studies.map(study=>`“${study.name}”`).join(', ');
  return json({error:names
   ? `This resource can’t be deleted because it’s referenced in ${studies.length===1?'Study':'Studies'} ${names}.`
   : 'Resource usage changed. Check for references and try again.',studies},409);
 }
 const current=await db.prepare(`SELECT v.version,v.definition_json,r.archived
  FROM library_versions v JOIN library_resources r ON r.owner_id=v.owner_id AND r.id=v.resource_id
  WHERE v.owner_id=? AND v.resource_id=? AND r.deleted_at IS NULL ORDER BY v.version DESC LIMIT 1`).bind(owner,id).first();
 if(!current)fail(404,'Library resource not found.');
 if(!action&&request.method==='PATCH'){
  const body=await readJSON(request);
  if(typeof body?.archived!=='boolean')fail(400,'Invalid archive state.');
  const result=await db.prepare('UPDATE library_resources SET archived=? WHERE owner_id=? AND id=? AND deleted_at IS NULL')
   .bind(Number(body.archived),owner,id).run();
  if(!result.meta.changes)fail(404,'Library resource not found.');
  return json({archived:body.archived});
 }
 if(action==='versions'&&request.method==='POST'){
  const body=await readJSON(request);
  if(current.archived||body?.baseVersion!==current.version)fail(409,'The library resource changed. Refresh the catalog and try again.');
  const resource=libraryDefinition(body,id,current.version+1,JSON.parse(current.definition_json),await publicationCollection(db,owner,body));
  const result=await db.prepare(`INSERT INTO library_versions(owner_id,resource_id,version,definition_json,published_at)
   SELECT owner_id,id,?,?,? FROM library_resources WHERE owner_id=? AND id=? AND archived=0 AND deleted_at IS NULL
   AND (SELECT MAX(version) FROM library_versions WHERE owner_id=? AND resource_id=?)=?`)
   .bind(resource.version,JSON.stringify(resource),timestamp(),owner,id,owner,id,current.version).run();
  if(!result.meta.changes)fail(409,'The library resource changed. Refresh the catalog and try again.');
  return json({resource},201);
 }
 fail(405,'Unsupported library command.');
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
 if(path.startsWith('/api/mcmaster/'))return handleMcMaster(request,env,owner,{json,fail,readJSON,listCollections,timestamp});
 if(path==='/api/library'||path.startsWith('/api/library/'))return libraryApi(request,db,owner,path);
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
