import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../server/index.js';
import { createBlankStudy, createKukaStudy, createDemo, upgradeProject, validateProject, duplicateStudy } from '../src/project.js';
import { StudySession } from '../src/study-session.js';

// Exercise the production SQL with SQLite, rather than replacing the persistence
// logic with a mock document store. D1 uses SQLite and atomic ordered batches.
class D1 {
 constructor(){this.sqlite=new DatabaseSync(':memory:');this.sqlite.exec('PRAGMA foreign_keys=ON');this.sqlite.exec(readFileSync(new URL('../drizzle/0000_studies.sql',import.meta.url),'utf8'));}
 prepare(sql){const statement=this.sqlite.prepare(sql);let values=[];const query={
  bind(...args){values=args;return query;},
  async first(){return statement.get(...values)??null;},
  async all(){return {results:statement.all(...values)};},
  async run(){const result=statement.run(...values);return {success:true,meta:{changes:Number(result.changes)}};},
 };return query;}
 async batch(queries){this.sqlite.exec('BEGIN');try{const results=[];for(const q of queries)results.push(await q.run());this.sqlite.exec('COMMIT');return results;}catch(error){this.sqlite.exec('ROLLBACK');throw error;}}
}
const hash=async bytes=>Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex');
class Bucket {
 objects=new Map();
 async put(key,body,options){const bytes=new Uint8Array(await new Response(body).arrayBuffer());assert.equal(await hash(bytes),options.sha256);this.objects.set(key,bytes);}
 async get(key){const bytes=this.objects.get(key);return bytes?{body:bytes,size:bytes.length,httpEtag:'"asset"'}:null;}
}
function fixture(){
 const env={DB:new D1(),BUCKET:new Bucket()};
 const request=async(path,method='GET',body,owner='owner-a',headers={})=>{
  const h={'Content-Type':'application/json',...headers};if(owner)h['oai-authenticated-user-id']=owner;
  const response=await worker.fetch(new Request(`https://simulation.test/api${path}`,{method,headers:h,...(body!==undefined?{body:JSON.stringify(body)}:{})}),env);
  return {status:response.status,body:response.headers.get('content-type')?.includes('json')?await response.json():new Uint8Array(await response.arrayBuffer())};
 };
 return {env,request};
}

test('new Studies are genuinely empty and legacy robot Studies migrate without loss',()=>{
 const blank=createBlankStudy('Cell A');assert.equal(blank.robot,null);assert.equal(blank.model,'empty');assert.deepEqual(blank.geometry,[]);assert.deepEqual(blank.targets,[]);
 assert.equal(validateProject(blank).worldFrameId,blank.worldFrameId);
 for(const original of [createDemo(),createKukaStudy()]){
  const migrated=upgradeProject(original);assert.equal(migrated.version,3);assert.deepEqual(migrated.targets,original.targets);assert.deepEqual(migrated.currentJoints,original.currentJoints);
  assert.equal(upgradeProject(migrated).mechanismId,migrated.mechanismId);assert.equal(upgradeProject(migrated).worldFrameId,migrated.worldFrameId);
 }
 assert.throws(()=>validateProject({...blank,targets:[{id:'bad'}]}),/empty cell/);
});

test('Save As gives objects, operations, world and mechanism new identities',()=>{
 const original=upgradeProject(createKukaStudy());original.geometry=[{id:'source-mesh',name:'Robot',base64:'AQIDBA==',units:'mm',upAxis:'Z',position:[100,0,0],rotation:[0,0,0],visible:true,hiddenNodes:[]}];original.robot.assetId='source-mesh';
 const copy=duplicateStudy(original,'Cell B');assert.equal(copy.robot.assetId,copy.geometry[0].id);assert.notEqual(copy.robot.assetId,original.robot.assetId);assert.notEqual(copy.worldFrameId,original.worldFrameId);assert.notEqual(copy.mechanismId,original.mechanismId);
 assert.notEqual(copy.targets[0].id,original.targets[0].id);copy.currentJoints[0]=50;assert.notEqual(original.currentJoints[0],50);
});

test('Study API persists create/save/open and rejects stale revisions without partial history',async()=>{
 const {request,env}=fixture();const created=await request('/studies','POST',{name:'Cell A'});assert.equal(created.status,201);
 const id=created.body.study.id;let result=await request(`/studies/${id}`);assert.equal(result.body.document.robot,null);
 const document={...result.body.document,name:'Renamed cell'};
 result=await request(`/studies/${id}`,'PUT',{baseRevision:1,document});assert.equal(result.status,200);assert.equal(result.body.study.revision,2);
 const stale=await request(`/studies/${id}`,'PUT',{baseRevision:1,document:{...document,name:'Stale overwrite'}});assert.equal(stale.status,409);
 result=await request(`/studies/${id}`);assert.equal(result.body.document.name,'Renamed cell');
 assert.equal(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM study_revisions WHERE study_id=?').get(id).n,2);
 const catalog=await request('/studies');assert.equal(catalog.body.studies[0].name,'Renamed cell');
});

test('database Studies and geometry are scoped to authenticated visitors',async()=>{
 const {request}=fixture();assert.equal((await request('/studies','GET',undefined,null)).status,401);
 const created=await request('/studies','POST',{name:'Private cell'}),id=created.body.study.id;
 assert.equal((await request(`/studies/${id}`,'GET',undefined,'owner-b')).status,404);
 assert.deepEqual((await request('/studies','GET',undefined,'owner-b')).body.studies,[]);
 assert.equal((await request(`/studies/${id}`,'PUT',{baseRevision:1,document:created.body.document},'owner-b')).status,404);
 assert.equal((await request('/studies','POST',{name:'Cross-site'},'owner-a',{Origin:'https://another.test'})).status,403);
});

test('cloud recovery drafts do not overwrite saved Studies and obsolete writes are rejected',async()=>{
 const {request}=fixture();const created=await request('/studies','POST',{name:'Saved cell'}),id=created.body.study.id;
 const document={...created.body.document,name:'Recovered edit'};
 const body={baseRevision:1,editSequence:2,sessionId:'tab-a',document};
 assert.equal((await request(`/studies/${id}/draft`,'PUT',body)).status,200);
 let opened=await request(`/studies/${id}`);assert.equal(opened.body.document.name,'Saved cell');assert.equal(opened.body.draft.document.name,'Recovered edit');
 assert.equal((await request(`/studies/${id}/draft`,'PUT',{...body,editSequence:1})).status,409);
 assert.equal((await request(`/studies/${id}`,'PUT',body)).status,200);
 opened=await request(`/studies/${id}`);assert.equal(opened.body.document.name,'Recovered edit');assert.equal(opened.body.draft,null);
 assert.equal((await request(`/studies/${id}/draft`,'PUT',{...body,editSequence:3})).status,409);
});

test('create retries are idempotent and favorites persist independently of document revisions',async()=>{
 const {request}=fixture();const body={name:'Cell A',clientKey:'recovery-source'};
 const first=await request('/studies','POST',body),second=await request('/studies','POST',body);
 assert.equal(first.body.study.id,second.body.study.id);assert.equal((await request('/studies')).body.studies.length,1);
 const id=first.body.study.id;assert.equal((await request(`/studies/${id}/favorite`,'PATCH',{favorite:true})).status,200);
 const listed=(await request('/studies')).body.studies[0];assert.equal(listed.favorite,true);assert.equal(listed.revision,1);
});

test('Study geometry is stored separately, reusable, owner-scoped, and required on save',async()=>{
 const {request,env}=fixture(),bytes=new Uint8Array([1,2,3,4]),contentHash=await hash(bytes);
 let response=await worker.fetch(new Request(`https://simulation.test/api/assets/${contentHash}`,{method:'PUT',headers:{'oai-authenticated-user-id':'owner-a','Content-Length':'4'},body:bytes}),env);assert.equal(response.status,201);
 const document=createBlankStudy('Geometry cell');document.geometry=[{id:'mesh',name:'Fixture',assetRef:contentHash,units:'mm',upAxis:'Z',position:[0,0,0],rotation:[0,0,0],visible:true,hiddenNodes:[]}];
 const result=await request('/studies','POST',{document});assert.equal(result.status,201);assert.equal(result.body.document.geometry[0].base64,undefined);
 assert.deepEqual((await request(`/assets/${contentHash}`)).body,bytes);
 assert.equal((await request(`/assets/${contentHash}`,'GET',undefined,'owner-b')).status,404);
 assert.equal((await request('/studies','POST',{document},'owner-b')).status,400);
 document.geometry[0].assetRef='f'.repeat(64);assert.equal((await request('/studies','POST',{document})).status,400);
});

test('client session preserves edits made during an in-flight database save',async()=>{
 let document=createBlankStudy('Initial'),finish;const writes=[];
 const store={save:async(id,body)=>{writes.push(body);await new Promise(resolve=>{finish=resolve;});return {study:{id,revision:body.baseRevision+1,name:body.document.name}};}};
 const session=new StudySession({store,getDocument:()=>document,autosaveDelay:1e6});session.attach({id:'cell',revision:1});session.markDirty();
 const saving=session.save();await new Promise(resolve=>setImmediate(resolve));document.name='Edit while saving';session.markDirty();finish();await saving;
 assert.equal(writes[0].document.name,'Initial');assert.equal(session.record.revision,2);assert.equal(session.dirty,true);session.cancelTimers();
});

test('a failed save leaves the document dirty and buffers it for recovery',async()=>{
 let buffered;const session=new StudySession({store:{save:async()=>{throw new Error('offline');}},getDocument:()=>createBlankStudy('Keep this'),autosaveDelay:1e6,cache:{save:async(id,value)=>{buffered=value;},clear:async()=>{}}});
 session.attach({id:'cell',revision:1});session.markDirty();await assert.rejects(()=>session.save(),/offline/);assert.equal(session.dirty,true);assert.equal(session.record.revision,1);assert.equal(buffered.document.name,'Keep this');session.cancelTimers();
});
