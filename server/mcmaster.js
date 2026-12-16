import { cadFormat, partNumberFromInput, MAX_MCMASTER_CAD_BYTES } from '../src/mcmaster.js';

const HASH=/^[a-f0-9]{64}$/;
const PART_PATH=/^\/api\/mcmaster\/parts\/([a-f0-9-]{36})(?:\/file)?$/;
const assetKey=(owner,hash)=>encodeURIComponent(owner)+'/mcmaster/'+hash;
const clean=(value,max,label,required=false)=>{
 const text=typeof value==='string'?value.trim():'';
 if(text.length>max||(required&&!text))throw Object.assign(new Error(label+' must be 1–'+max+' characters.'),{status:400});
 return text;
};
const record=row=>({...row,assetBytes:Number(row.assetBytes)});
const contentDisposition=name=>"attachment; filename*=UTF-8''"+encodeURIComponent(name);

export async function handleMcMaster(request,env,owner,helpers){
 const {json,fail,readJSON,listCollections,timestamp}=helpers;
 const db=env.DB,path=new URL(request.url).pathname;
 const collections=async()=>await listCollections(db,owner);
 const validCollection=async id=>{
  if(id===null||id===undefined||id==='')return null;
  if(typeof id!=='string'||!(await collections()).some(c=>c.id===id))fail(400,'Choose an existing Global Libraries collection.');
  return id;
 };
 if(path==='/api/mcmaster/parts'){
  if(request.method==='GET'){
   const {results}=await db.prepare(`SELECT id,part_number AS partNumber,name,collection_id AS collectionId,
    filename,format,asset_hash AS assetHash,asset_bytes AS assetBytes,notes,created_at AS createdAt,updated_at AS updatedAt
    FROM mcmaster_parts WHERE owner_id=? ORDER BY updated_at DESC LIMIT 500`).bind(owner).all();
   return json({parts:results.map(record)});
  }
  if(request.method!=='POST')fail(405,'Unsupported McMaster command.');
  const body=await readJSON(request);
  let partNumber;
  try{partNumber=partNumberFromInput(body?.partNumber);}catch(error){fail(400,error.message);}
  const name=clean(body?.name,120,'Part name',true),notes=clean(body?.notes,300,'Notes');
  const filename=clean(body?.filename,180,'CAD filename',true);
  if(/[\x00-\x1f\\/]/.test(filename))fail(400,'Invalid CAD filename.');
  let format;
  try{format=cadFormat(filename);}catch(error){fail(400,error.message);}
  const hash=body?.assetHash;
  if(!HASH.test(hash??''))fail(400,'Upload a CAD file before saving this part.');
  const collectionId=await validCollection(body?.collectionId);
  const asset=await env.BUCKET.head(assetKey(owner,hash));
  if(!asset)fail(400,'CAD file was not uploaded. Please select it again.');
  if(asset.size<1||asset.size>MAX_MCMASTER_CAD_BYTES)fail(413,'CAD file exceeds the 50 MB limit.');
  // Legacy collection names are virtual until first use; materialize without changing existing resources.
  if(collectionId?.startsWith('legacy:')){
   const collection=(await collections()).find(c=>c.id===collectionId);
   if(collection)await db.prepare('INSERT OR IGNORE INTO library_collections(owner_id,id,parent_id,name) VALUES(?,?,NULL,?)')
    .bind(owner,collection.id,collection.name).run();
  }
  const id=crypto.randomUUID(),now=timestamp();
  try{
   await db.prepare(`INSERT INTO mcmaster_parts
    (owner_id,id,part_number,name,collection_id,filename,format,asset_hash,asset_bytes,notes,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(owner,id,partNumber,name,collectionId,filename,format,hash,asset.size,notes,now,now).run();
  }catch(error){
   const exists=await db.prepare('SELECT id FROM mcmaster_parts WHERE owner_id=? AND part_number=?').bind(owner,partNumber).first();
   if(exists)fail(409,'This part is already in Global Libraries. Select it and edit its collection instead.');
   throw error;
  }
  return json({part:{id,partNumber,name,collectionId,filename,format,assetHash:hash,assetBytes:asset.size,notes,createdAt:now,updatedAt:now}},201);
 }
 const upload=path.match(/^\/api\/mcmaster\/assets\/([a-f0-9]{64})$/);
 if(upload){
  if(request.method!=='PUT')fail(405,'Unsupported CAD upload command.');
  const hash=upload[1],key=assetKey(owner,hash);
  const length=Number(request.headers.get('content-length')??NaN);
  if(!Number.isSafeInteger(length)||length<1)fail(411,'CAD upload must include the file size.');
  if(length>MAX_MCMASTER_CAD_BYTES)fail(413,'CAD files must be at most 50 MB.');
  if(!request.body)fail(400,'The CAD file is empty.');
  const existing=await env.BUCKET.head(key);
  if(existing)return json({assetHash:hash,bytes:existing.size});
  // R2 rejects content that does not match the client-calculated SHA-256 digest.
  await env.BUCKET.put(key,request.body,{sha256:hash,httpMetadata:{contentType:'application/octet-stream'}});
  return json({assetHash:hash,bytes:length},201);
 }
 const match=path.match(PART_PATH);
 if(!match)fail(404,'McMaster resource not found.');
 const id=match[1];
 const row=await db.prepare(`SELECT id,part_number AS partNumber,name,collection_id AS collectionId,
  filename,format,asset_hash AS assetHash,asset_bytes AS assetBytes,notes,created_at AS createdAt,updated_at AS updatedAt
  FROM mcmaster_parts WHERE owner_id=? AND id=?`).bind(owner,id).first();
 if(!row)fail(404,'McMaster part not found.');
 if(path.endsWith('/file')){
  if(request.method!=='GET')fail(405,'Unsupported CAD download command.');
  const object=await env.BUCKET.get(assetKey(owner,row.assetHash));
  if(!object)fail(404,'The CAD file is no longer available.');
  return new Response(object.body,{headers:{
   'Content-Type':'application/octet-stream','Content-Disposition':contentDisposition(row.filename),
   'Content-Length':String(object.size),'Cache-Control':'private, no-store',
   'X-Content-Type-Options':'nosniff',
  }});
 }
 if(request.method==='PATCH'){
  const body=await readJSON(request);
  const name=clean(body?.name,120,'Part name',true),notes=clean(body?.notes,300,'Notes');
  const collectionId=await validCollection(body?.collectionId);
  if(collectionId?.startsWith('legacy:')){
   const collection=(await collections()).find(c=>c.id===collectionId);
   if(collection)await db.prepare('INSERT OR IGNORE INTO library_collections(owner_id,id,parent_id,name) VALUES(?,?,NULL,?)')
    .bind(owner,collection.id,collection.name).run();
  }
  await db.prepare('UPDATE mcmaster_parts SET name=?,notes=?,collection_id=?,updated_at=? WHERE owner_id=? AND id=?')
   .bind(name,notes,collectionId,timestamp(),owner,id).run();
  return json({updated:true});
 }
 if(request.method==='DELETE'){
  await db.prepare('DELETE FROM mcmaster_parts WHERE owner_id=? AND id=?').bind(owner,id).run();
  const other=await db.prepare('SELECT id FROM mcmaster_parts WHERE owner_id=? AND asset_hash=? LIMIT 1').bind(owner,row.assetHash).first();
  if(!other)await env.BUCKET.delete(assetKey(owner,row.assetHash));
  return json({deleted:true});
 }
 fail(405,'Unsupported McMaster command.');
}
