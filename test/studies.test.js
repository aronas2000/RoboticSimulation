import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../server/index.js';
import { createBlankStudy, createKukaStudy, createDemo, upgradeProject, validateProject, duplicateStudy, upgradeStudyPaths, createRobotPath } from '../src/project.js';
import { StudySession } from '../src/study-session.js';
import { createLibraryRobot, libraryRobotModel, robotResource, ROBOT_RESOURCES } from '../src/library.js';
import { forward } from '../src/robot.js';
import {poseMatrix,worldPlacement,planObjectPlacement} from '../src/placement-model.js';
import { exportKRL } from '../src/krl.js';
import {editTreeLayout,folderOf,pruneTreeLayout} from '../src/tree-layout.js';

// Exercise the production SQL with SQLite, rather than replacing the persistence
// logic with a mock document store. D1 uses SQLite and atomic ordered batches.
class D1 {
 constructor(){
  this.sqlite=new DatabaseSync(':memory:');this.sqlite.exec('PRAGMA foreign_keys=ON');
  for(const file of ['0000_studies.sql','0001_global_libraries.sql','0002_library_deletion.sql','0003_library_collections.sql']){
   this.sqlite.exec(readFileSync(new URL(`../drizzle/${file}`,import.meta.url),'utf8'));
  }
 }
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

test('library robot instances share a pinned resource and restore independently across Studies', async () => {
 const { request } = fixture();
 const resource = ROBOT_RESOURCES[0];
 const cellA = upgradeProject(createKukaStudy());
 const legacyJoints = [...cellA.currentJoints];
 const legacyTargets = structuredClone(cellA.targets);
 const first = createLibraryRobot(resource, [], true);
 const second = createLibraryRobot(resource, [first], true);
 const third = createLibraryRobot(resource, []);
 cellA.version = 4;
 cellA.libraryRobots = [first, second];
 const cellB = { ...createBlankStudy('Second cell'), version: 4, libraryRobots: [third] };
 assert.equal(new Set([first.id, second.id, third.id]).size, 3);
 assert.notDeepEqual(first.pose, second.pose);
 assert.equal(robotResource(first.resourceId, first.resourceVersion), resource);
 assert.equal(robotResource(second.resourceId, second.resourceVersion), resource);
 assert.ok(Object.isFrozen(resource.model.joints[0].axis));

 const savedA = await request('/studies', 'POST', { document: cellA });
 const savedB = await request('/studies', 'POST', { document: cellB });
 assert.equal(savedA.status, 201);
 assert.equal(savedB.status, 201);
 first.pose = [3100, 40, 50, 25, 0, 0];
 first.currentJoints[0] = 17;
 first.targets.push({ id: 'first-target', name: 'Approach', motion: 'PTP', speed: 30, joints: [...first.currentJoints] });
 second.visible = false;
 assert.equal(second.currentJoints[0], resource.model.home[0]);
 const path = `/studies/${savedA.body.study.id}`;
 const write = await request(path, 'PUT', { baseRevision: 1, document: cellA });
 assert.equal(write.status, 200);
 assert.equal(write.body.study.revision, 2);

 const opened = (await request(path)).body.document;
 const other = (await request(`/studies/${savedB.body.study.id}`)).body.document;
 assert.equal(opened.version, 4);
 assert.deepEqual(opened.libraryRobots, [first, second]);
 assert.deepEqual(other.libraryRobots, [third]);
 assert.deepEqual(opened.currentJoints, legacyJoints);
 assert.deepEqual(opened.targets, legacyTargets);
 assert.deepEqual(opened.geometry, []);
 assert.deepEqual(forward(first.currentJoints, 0, libraryRobotModel(opened.libraryRobots[0])).frames[0].origin.toArray(), [3.1, 0.04, 0.05]);
 assert.equal((await request(path, 'GET', undefined, 'owner-b')).status, 404);

 const later = { ...resource, version: 2, model: { ...resource.model, home: [30, ...resource.model.home.slice(1)] } };
 assert.equal(robotResource(first.resourceId, first.resourceVersion, [later, resource]), resource);
 assert.throws(() => validateProject({ ...opened, libraryRobots: [{ ...first, resourceVersion: 42 }] }), /version is unavailable/);
 assert.throws(() => validateProject({ ...opened, libraryRobots: [first, first] }), /instance IDs/);
 const copy = duplicateStudy(opened, 'Copy');
 assert.notEqual(copy.libraryRobots[0].id, first.id);
 assert.notEqual(copy.libraryRobots[0].targets[0].id, first.targets[0].id);
 assert.equal(copy.libraryRobots[0].resourceVersion, first.resourceVersion);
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

test('private robot versions survive publication, archive, deletion, and independent Study saves', async () => {
 const {request,env}=fixture();
 const v1Fields={name:'Welding KR 60 HA',category:'Welding',home:[10,-90,90,0,0,0]};
 assert.equal((await request('/library','POST',v1Fields,null)).status,401);
 assert.equal((await request('/library','POST',{...v1Fields,home:[1000,-90,90,0,0,0]})).status,400);
 const created=await request('/library','POST',v1Fields);
 assert.equal(created.status,201);
 const v1=created.body.resource, path=`/library/${v1.id}`;
 assert.equal(v1.meshDirectory,ROBOT_RESOURCES[0].meshDirectory);
 assert.equal(v1.components.length,7);
 assert.deepEqual((await request('/library','GET',undefined,'owner-b')).body.resources,[]);
 assert.equal((await request(path+'/1','GET',undefined,'owner-b')).status,404);
 assert.equal((await request(path,'PATCH',{archived:true},'owner-b')).status,404);

 const a=createLibraryRobot(v1,[]), b=createLibraryRobot(v1,[a]), c=createLibraryRobot(v1,[]);
 a.pose[0]=420;
 a.currentJoints[0]=44;
 a.targets.push({id:'weld-approach',name:'Approach',motion:'PTP',speed:30,joints:[...a.currentJoints]});
 const make=(name,robots)=>({...createBlankStudy(name),version:4,libraryRobots:robots});
 const one=await request('/studies','POST',{document:make('Weld cell 1',[a,b])});
 const two=await request('/studies','POST',{document:make('Weld cell 2',[c])});
 assert.equal(one.status,201);
 assert.equal(two.status,201);
 assert.equal((await request('/studies','POST',{document:make('Foreign',[a])},'owner-b')).status,400);
 const writeVersion={...v1Fields,home:[20,-90,90,0,0,0],baseVersion:1};
 const [left,right]=await Promise.all([
  request(path+'/versions','POST',writeVersion),
  request(path+'/versions','POST',writeVersion),
 ]);
 assert.deepEqual([left.status,right.status].sort(),[201,409]);
 const v2=(await request(path+'/2')).body.resource;
 assert.equal(v2.model.home[0],20);
 assert.equal(v2.meshDirectory,v1.meshDirectory);
 assert.equal((await request(path+'/1')).body.resource.model.home[0],10);
 assert.equal(createLibraryRobot(v2,[]).currentJoints[0],20);
 assert.deepEqual((await request('/library')).body.resources.map(row=>row.version),[2,1]);
 const onePath=`/studies/${one.body.study.id}`, twoPath=`/studies/${two.body.study.id}`;
 assert.deepEqual((await request(onePath)).body.document.libraryRobots,[a,b]);
 assert.deepEqual((await request(twoPath)).body.document.libraryRobots,[c]);
 assert.equal(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM geometry_assets').get().n,0);

 const updated={...a,resourceVersion:2};
 const document=make('Weld cell 1',[updated,b]);
 assert.equal((await request(onePath+'/draft','PUT',{document,baseRevision:1,sessionId:'editor',editSequence:1})).status,200);
 assert.equal((await request(path,'PATCH',{archived:true})).status,200);
 assert.equal((await request(path+'/versions','POST',{...writeVersion,baseVersion:2})).status,409);
 const reopened=await request(onePath);
 assert.deepEqual(reopened.body.document.libraryRobots,[a,b]);
 assert.deepEqual(reopened.body.draft.document.libraryRobots,[updated,b]);
 assert.equal((await request(onePath,'PUT',{document,baseRevision:1})).status,200);
 assert.deepEqual((await request(onePath)).body.document.libraryRobots,[updated,b]);
 assert.deepEqual((await request(twoPath)).body.document.libraryRobots,[c]);
 assert.ok((await request('/library')).body.resources.every(row=>row.archived));
 assert.equal((await request(path,'PATCH',{archived:false})).status,200);
 assert.ok((await request('/library')).body.resources.every(row=>!row.archived));

 assert.equal((await request(path,'DELETE',undefined,'owner-b')).status,404);
 assert.equal((await request(path,'DELETE',undefined,null)).status,401);
 assert.equal((await request('/library/kuka-kr60-ha','DELETE')).status,404);
 assert.equal((await request(path+'/references','GET',undefined,'owner-b')).status,404);
 const blocked=await request(path,'DELETE');
 assert.equal(blocked.status,409);
 assert.deepEqual(blocked.body.studies.map(row=>row.name),['Weld cell 1','Weld cell 2']);
 assert.match(blocked.body.error,/Weld cell 1.*Weld cell 2/);
 assert.deepEqual((await request(onePath)).body.document.libraryRobots,[updated,b]);
 assert.deepEqual((await request(twoPath)).body.document.libraryRobots,[c]);
 assert.equal((await request(onePath,'PUT',{document:{...document,libraryRobots:[]},baseRevision:2})).status,200);
 assert.equal((await request(twoPath,'PUT',{document:{...(await request(twoPath)).body.document,libraryRobots:[]},baseRevision:1})).status,200);
 assert.deepEqual((await request(path+'/references')).body.studies.map(row=>row.name),['Weld cell 1']);
 assert.equal((await request(path,'DELETE')).status,409);
 assert.equal((await request(onePath+'/draft?session=editor','DELETE')).status,200);
 assert.deepEqual((await request(path+'/references')).body.studies,[]);
 assert.equal((await request(path,'DELETE')).status,200);
 assert.deepEqual((await request('/library')).body.resources,[]);
 assert.equal((await request(path,'PATCH',{archived:false})).status,404);
 assert.equal((await request(path+'/versions','POST',{...writeVersion,baseVersion:2})).status,404);
 assert.deepEqual((await request(path+'/1')).body.resource,v1);
 assert.deepEqual((await request(path+'/2')).body.resource,v2);
});

test('database Studies and geometry are scoped to authenticated visitors',async()=>{
 const {request}=fixture();assert.equal((await request('/studies','GET',undefined,null)).status,401);
 const created=await request('/studies','POST',{name:'Private cell'}),id=created.body.study.id;
 assert.equal((await request(`/studies/${id}`,'GET',undefined,'owner-b')).status,404);
 assert.deepEqual((await request('/studies','GET',undefined,'owner-b')).body.studies,[]);
 assert.equal((await request(`/studies/${id}`,'PUT',{baseRevision:1,document:created.body.document},'owner-b')).status,404);
 assert.equal((await request('/studies','POST',{name:'Cross-site'},'owner-a',{Origin:'https://another.test'})).status,403);
});

test('catalog rename and deletion respect ownership, saved revisions and shared geometry', async () => {
 const { request, env } = fixture();
 const bytes = new Uint8Array([4, 2]), assetRef = await hash(bytes);
 const uploaded=await worker.fetch(new Request(`https://simulation.test/api/assets/${assetRef}`,{
  method:'PUT',headers:{'oai-authenticated-user-id':'owner-a','Content-Length':String(bytes.length)},body:bytes,
 }),env);
 assert.equal(uploaded.status,201);
 const document = createBlankStudy('Original');
 document.geometry = [{ id:'mesh', name:'Shared', assetRef, units:'mm', upAxis:'Z', position:[0,0,0], rotation:[0,0,0], visible:true, hiddenNodes:[] }];
 const created = await request('/studies', 'POST', { document });
 const copy = await request('/studies', 'POST', { document: duplicateStudy(document, 'Keep') });
 assert.equal(created.status, 201);
 assert.equal(copy.status, 201);
 const id = created.body.study.id, path = `/studies/${id}`;
 const rename = { name: '  New workcell  ', baseRevision: 1 };
 assert.equal((await request(path, 'PATCH', rename, 'owner-b')).status, 404);
 assert.equal((await request(path, 'PATCH', { ...rename, name: ' ' })).status, 400);
 const draft = { baseRevision: 1, editSequence: 1, sessionId: 'tab-a', document };
 assert.equal((await request(path + '/draft', 'PUT', draft)).status, 200);
 const renamed = await request(path, 'PATCH', rename);
 assert.equal(renamed.status, 200);
 assert.equal(renamed.body.study.revision, 2);
 assert.equal(renamed.body.document.name, 'New workcell');
 assert.deepEqual(renamed.body.document.geometry, document.geometry);
 const reopened = (await request(path)).body;
 assert.equal(reopened.document.name, 'New workcell');
 assert.equal(reopened.draft.baseRevision, 1);
 assert.equal((await request(path, 'PATCH', rename)).status, 409);
 assert.equal((await request(path + '?revision=1', 'DELETE')).status, 409);
 assert.equal((await request(path + '?revision=2', 'DELETE', undefined, 'owner-b')).status, 404);
 assert.equal(env.DB.sqlite.prepare('SELECT count(*) AS n FROM study_revisions WHERE study_id=?').get(id).n, 2);
 assert.equal(env.DB.sqlite.prepare('SELECT count(*) AS n FROM study_drafts WHERE study_id=?').get(id).n, 1);
 assert.equal((await request(path + '?revision=2', 'DELETE')).status, 200);
 assert.equal((await request(path)).status, 404);
 assert.equal(env.DB.sqlite.prepare('SELECT count(*) AS n FROM study_revisions WHERE study_id=?').get(id).n, 0);
 assert.equal(env.DB.sqlite.prepare('SELECT count(*) AS n FROM study_drafts WHERE study_id=?').get(id).n, 0);
 assert.deepEqual((await request('/studies')).body.studies.map(study=>study.name), ['Keep']);
 assert.equal((await request(`/assets/${assetRef}`)).status, 200);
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

test('JT library geometry is owner-scoped, can change categories, and persists in multiple Studies', async () => {
 const { request, env } = fixture();
 const bytes = new Uint8Array([4, 7, 3]);
 const assetRef = await hash(bytes);
 const geometry = { assetRef, triangles: 1, metadata: { nodes: [] } };
 const thumbnail = 'data:image/webp;base64,UklGRg==';
 const fields = { name: 'JT fixture', category: 'Robot Equipment', geometry: { ...geometry, thumbnail } };
 assert.equal((await request('/library', 'POST', fields)).status, 400);

 const uploaded = await worker.fetch(new Request(`https://simulation.test/api/assets/${assetRef}`, {
  method: 'PUT', headers: { 'oai-authenticated-user-id': 'owner-a', 'Content-Length': String(bytes.length) }, body: bytes,
 }), env);
 assert.equal(uploaded.status, 201);
 assert.equal((await request('/library', 'POST', fields, 'owner-b')).status, 400);

 assert.equal((await request('/library', 'POST', { ...fields, geometry: { ...geometry, thumbnail: 'https://outside.test/pixel' } })).status, 400);
 const published = await request('/library', 'POST', fields);
 assert.equal(published.status, 201);
 const { resource } = published.body;
 assert.deepEqual(resource.geometry, { ...geometry, format: 'jt', units: 'mm', upAxis: 'Z' });
 const path = `/library/${resource.id}`;
 assert.equal((await request(path + '/1', 'GET', undefined, 'owner-b')).status, 404);
 const moved = await request(path + '/versions', 'POST', {
  name: resource.name, category: 'Fixtures', baseVersion: 1,
 });
 assert.equal(moved.status, 201);
 assert.deepEqual(moved.body.resource.geometry, resource.geometry);
 assert.equal(moved.body.resource.thumbnail, thumbnail);
 const rows = (await request('/library')).body.resources;
 assert.equal(rows.find(row => row.version === 2).category, 'Fixtures');
 assert.equal(rows.find(row => row.version === 2).thumbnail, thumbnail);
 assert.equal((await request(path + '/1')).body.resource.category, 'Robot Equipment');

 const first = createBlankStudy('Workcell A');
 const second = createBlankStudy('Workcell B');
 const createInstance = position => ({
  ...resource.geometry, id: crypto.randomUUID(), name: resource.name,
  libraryResource: { id: resource.id, version: 1 }, position, rotation: [0, 0, 0],
  visible: true, hiddenNodes: [],
 });
 first.geometry = [createInstance([0, 0, 0]), createInstance([10, 0, 0])];
 second.geometry = [createInstance([25, 0, 0])];
 const studyPaths = [];
 for (const document of [first, second]) {
  const result = await request('/studies', 'POST', { document });
  assert.equal(result.status, 201);
  studyPaths.push([`/studies/${result.body.study.id}`, document.geometry]);
 }
 const blocked = await request(path, 'DELETE');
 assert.equal(blocked.status, 409);
 assert.deepEqual(blocked.body.studies.map(row => row.name), ['Workcell A', 'Workcell B']);
 assert.equal((await request('/library')).body.resources.length, 2);
 for (const [studyPath, instances] of studyPaths) {
  assert.deepEqual((await request(studyPath)).body.document.geometry, instances);
 }
 assert.deepEqual((await request(`/assets/${assetRef}`)).body, bytes);
});

test('named robot paths migrate legacy locations, survive Study saves, and are copied with new identities', async () => {
 const {request} = fixture();
 const local = upgradeProject(createKukaStudy());
 const resource = ROBOT_RESOURCES[0];
 const first = createLibraryRobot(resource, []);
 const second = createLibraryRobot(resource, [first]);
 first.targets.push({ id: 'existing-a', name: 'A approach', motion: 'PTP', speed: 30, joints: [...first.startJoints] });
 second.targets.push({ id: 'existing-b', name: 'B approach', motion: 'PTP', speed: 20, joints: [...second.startJoints] });
 const legacy = { ...local, version: 4, libraryRobots: [first, second] };
 const saved = await request('/studies', 'POST', { document: legacy });
 assert.equal(saved.status, 201);
 const path = `/studies/${saved.body.study.id}`;

 const document = upgradeStudyPaths((await request(path)).body.document);
 assert.equal(document.version, 5);
 assert.deepEqual(document.paths[0].targets, local.targets);
 assert.deepEqual(document.paths[0].startJoints, local.startJoints);
 const [robotA, robotB] = document.libraryRobots;
 assert.deepEqual(robotA.paths[0].targets, first.targets);
 assert.deepEqual(robotB.paths[0].targets, second.targets);

 const inspection = createRobotPath('Inspection', robotA.currentJoints);
 inspection.targets.push({ id: 'inspection', name: 'Inspect fixture', motion: 'PTP', speed: 12, joints: [15, -90, 90, 0, 0, 0] });
 robotA.paths.push(inspection);
 robotA.paths[0].name = 'Load';
 assert.equal((await request(path, 'PUT', { document, baseRevision: 1 })).status, 200);
 const reopened = (await request(path)).body.document;
 assert.deepEqual(reopened.libraryRobots, document.libraryRobots);
 assert.deepEqual(upgradeStudyPaths(reopened), reopened);

 const copy = duplicateStudy(reopened, 'Copy');
 assert.deepEqual(copy.libraryRobots[0].paths.map(path => path.name), ['Load', 'Inspection']);
 assert.notEqual(copy.paths[0].id, reopened.paths[0].id);
 assert.notEqual(copy.libraryRobots[0].paths[1].id, inspection.id);
 assert.notEqual(copy.libraryRobots[0].paths[1].targets[0].id, inspection.targets[0].id);
 assert.deepEqual(copy.libraryRobots[0].paths[1].targets[0].joints, inspection.targets[0].joints);

 const invalid = structuredClone(reopened);
 invalid.libraryRobots[0].paths[1].id = invalid.libraryRobots[0].paths[0].id;
 assert.equal((await request(path, 'PUT', { document: invalid, baseRevision: 2 })).status, 400);
 assert.deepEqual((await request(path)).body.document.libraryRobots, document.libraryRobots);

 const program = exportKRL({ ...createKukaStudy(), startJoints: inspection.startJoints, targets: inspection.targets }, { pathName: inspection.name });
 assert.equal(program.filename, 'RS_INSPECTION.src');
 assert.match(program.source, /Inspect fixture/);
 assert.doesNotMatch(program.source, /A approach|B approach/);
});

test('a mesh pick persists in its owning robot frame and Save As remaps the owner', async () => {
 const { request } = fixture();
 const robot = createLibraryRobot(ROBOT_RESOURCES[0], []);
 const document = upgradeStudyPaths({ ...createBlankStudy('Fixture references'), version: 4, libraryRobots: [robot] });
 document.pickReference = {
  anchor: { kind: 'robot', id: robot.id, link: 3 },
  local: [0.15, 0.06, 0.11], intent: 'edge', feature: 'mesh-edge', triangle: 42, edge: 1,
 };
 const saved = await request('/studies', 'POST', { document });
 assert.equal(saved.status, 201);
 const path = `/studies/${saved.body.study.id}`;
 const opened = (await request(path)).body.document;
 assert.deepEqual(opened.pickReference, document.pickReference);
 const copy = duplicateStudy(opened, 'Copy');
 assert.equal(copy.pickReference.anchor.id, copy.libraryRobots[0].id);
 assert.notEqual(copy.pickReference.anchor.id, opened.pickReference.anchor.id);
 assert.deepEqual(copy.pickReference.local, opened.pickReference.local);
 const removed = { ...opened, libraryRobots: [] };
 assert.equal((await request(path, 'PUT', { document: removed, baseRevision: 1 })).status, 400);
 delete removed.pickReference;
 assert.equal((await request(path, 'PUT', { document: removed, baseRevision: 1 })).status, 200);
 assert.equal((await request(path)).body.document.pickReference, undefined);
});

test('library collections preserve nested and legacy resource membership across renames',async()=>{
 const {request,env}=fixture();
 const endpoint='/library/collections';
 const {resource:legacy}=(await request('/library','POST',{name:'Legacy weld robot',category:'Welding'})).body;
 const sql=env.DB.sqlite;
 sql.prepare("UPDATE library_versions SET definition_json=json_remove(definition_json,'$.collectionId') WHERE resource_id=?").run(legacy.id);
 sql.prepare('DELETE FROM library_collections WHERE id=?').run('legacy:welding');

 const root=(await request(endpoint,'PATCH',{id:'legacy:welding',name:'Weld Cells'})).body.collection;
 assert.deepEqual(root,{id:'legacy:welding',name:'Weld Cells',parentId:null});
 assert.equal((await request(endpoint,'POST',{name:'weld cells'})).status,409);
 const otherRoot=(await request(endpoint,'POST',{name:'Assembly'})).body.collection;
 const child=(await request(endpoint,'POST',{name:'Fixtures',parentId:root.id})).body.collection;
 assert.equal((await request(endpoint,'POST',{name:'Fixtures',parentId:otherRoot.id})).status,201);
 assert.equal((await request(endpoint,'POST',{name:'Other',parentId:root.id},'owner-b')).status,404);
 assert.equal((await request(endpoint,'PATCH',{id:child.id,name:'Forbidden'},'owner-b')).status,404);
 const nested=(await request(endpoint,'POST',{name:'Robots',parentId:child.id})).body.collection;
 const published=await request('/library','POST',{name:'Fixture robot',collectionId:nested.id});
 assert.equal(published.status,201);
 assert.equal((await request('/library','POST',{name:'Forbidden',collectionId:nested.id},'owner-b')).status,404);
 const renamed=await request(endpoint,'PATCH',{id:child.id,name:'Tooling'});
 assert.equal(renamed.status,200);
 assert.equal(renamed.body.collection.id,child.id);
 const catalog=(await request('/library')).body;
 assert.ok(catalog.collections.some(row=>row.id===nested.id&&row.parentId===child.id));
 assert.equal(catalog.resources.find(row=>row.id===published.body.resource.id).collectionId,nested.id);
 assert.equal(catalog.resources.find(row=>row.id===legacy.id).collectionId,root.id);
 const pinned=await request('/library/'+legacy.id+'/1');
 assert.equal(pinned.body.resource.category,'Welding');
 assert.equal(pinned.body.resource.version,1);
 assert.equal((await request('/library','GET',undefined,'owner-b')).body.collections.length,2);
});


test('robot-owned frames survive save/reopen and remain independent across instances',async()=>{
 const {request}=fixture(),resource=ROBOT_RESOURCES[0];
 const first=createLibraryRobot(resource,[]),second=createLibraryRobot(resource,[first]);
 const document=upgradeStudyPaths({...createBlankStudy('Frame cell'),version:4,libraryRobots:[first,second]});
 const [a,b]=document.libraryRobots;
 const frames=z=>({tools:[{id:'tool-1',name:'Gripper',pose:[0,0,z,0,0,0]}],bases:[{id:'base-1',name:'Fixture',pose:[z,100,0,0,0,0]}],activeToolId:'tool-1',activeBaseId:'base-1'});
 a.frames=frames(120);b.frames=frames(250);
 for(const robot of [a,b])robot.paths[0].targets.push({id:'approach',name:'Approach',motion:'PTP',speed:25,joints:[...robot.currentJoints],toolId:'tool-1',baseId:'base-1'});
 const created=await request('/studies','POST',{document});assert.equal(created.status,201);
 const path='/studies/'+created.body.study.id;
 let opened=(await request(path)).body.document;
 assert.deepEqual(opened.libraryRobots.map(r=>r.frames),[a.frames,b.frames]);
 opened.libraryRobots[0].frames.tools[0].pose[2]=200;
 assert.equal((await request(path,'PUT',{document:opened,baseRevision:1})).status,200);
 opened=(await request(path)).body.document;
 assert.deepEqual(opened.libraryRobots.map(r=>r.frames.tools[0].pose[2]),[200,250]);
 const invalid=structuredClone(opened);invalid.libraryRobots[0].frames.tools=[];
 assert.equal((await request(path,'PUT',{document:invalid,baseRevision:2})).status,400);
 const copied=duplicateStudy(opened,'Frame copy');
 assert.notEqual(copied.libraryRobots[0].id,opened.libraryRobots[0].id);
 assert.deepEqual(copied.libraryRobots.map(r=>r.frames),opened.libraryRobots.map(r=>r.frames));
 assert.equal((await request('/studies','POST',{document:copied})).status,201);
});


test('collision sets persist, reject dangling identities, and remap on Study duplication',async()=>{
 const {request}=fixture();
 const resource=ROBOT_RESOURCES[0],robot=createLibraryRobot(resource,[]);
 const document=upgradeStudyPaths({...createBlankStudy('Collision cell'),version:4,libraryRobots:[robot]});
 document.collisionSets=[{id:'self',name:'Self check',enabled:true,ignoreAdjacent:true,clearanceMm:20,groupA:[{kind:'robot',id:robot.id}],groupB:[{kind:'robot',id:robot.id,link:6}]}];
 const created=await request('/studies','POST',{document});assert.equal(created.status,201);
 const path='/studies/'+created.body.study.id,opened=(await request(path)).body.document;
 assert.deepEqual(opened.collisionSets,document.collisionSets);
 const copy=duplicateStudy(opened,'Collision copy');
 assert.notEqual(copy.collisionSets[0].id,opened.collisionSets[0].id);
 assert.equal(copy.collisionSets[0].groupA[0].id,copy.libraryRobots[0].id);
 assert.equal(copy.collisionSets[0].groupB[0].link,6);
 assert.equal((await request('/studies','POST',{document:copy})).status,201);
 const invalid=structuredClone(opened);invalid.libraryRobots=[];
 assert.equal((await request(path,'PUT',{document:invalid,baseRevision:1})).status,400);
});


test('location acceleration and dwell persist through saves and duplicate Studies',async()=>{
 const {request}=fixture();
 const document=upgradeStudyPaths(createKukaStudy());
 document.paths[0].targets[0].accelerationPct=35;
 document.paths[0].targets[0].dwellSeconds=1.75;
 const created=await request('/studies','POST',{document});assert.equal(created.status,201);
 const path='/studies/'+created.body.study.id;
 let opened=(await request(path)).body.document;
 assert.equal(opened.paths[0].targets[0].accelerationPct,35);
 assert.equal(opened.paths[0].targets[0].dwellSeconds,1.75);
 opened.paths[0].targets[0].dwellSeconds=4;
 assert.equal((await request(path,'PUT',{document:opened,baseRevision:1})).status,200);
 opened=(await request(path)).body.document;
 const copy=duplicateStudy(opened,'Timing copy');
 assert.equal(copy.paths[0].targets[0].dwellSeconds,4);
 assert.notEqual(copy.paths[0].targets[0].id,opened.paths[0].targets[0].id);
 assert.equal((await request('/studies','POST',{document:copy})).status,201);
});


test('controller profiles, frame mappings and KRL metadata persist through Study save and duplication',async()=>{
 const {request}=fixture();
 const document=upgradeStudyPaths(createKukaStudy());
 document.olp={profile:'kss-8.7',tools:[{frameId:'default-tool',slot:3}],bases:[{frameId:'robot-base',slot:2}]};
 document.paths[0].targets[1].olp={approximation:25,actions:[{kind:'out',channel:12,value:true}]};
 const created=await request('/studies','POST',{document});assert.equal(created.status,201);
 const url='/studies/'+created.body.study.id;
 let opened=(await request(url)).body.document;
 assert.deepEqual(opened.olp,document.olp);
 assert.deepEqual(opened.paths[0].targets[1].olp,document.paths[0].targets[1].olp);
 opened.olp.tools[0].slot=4;
 assert.equal((await request(url,'PUT',{document:opened,baseRevision:1})).status,200);
 opened=(await request(url)).body.document;
 const copy=duplicateStudy(opened,'OLP copy');
 assert.deepEqual(copy.olp,opened.olp);
 assert.equal(copy.paths[0].targets[1].olp.actions[0].channel,12);
 assert.equal((await request('/studies','POST',{document:copy})).status,201);
 const invalid=structuredClone(opened);invalid.olp.tools[0].frameId='missing';
 assert.equal((await request(url,'PUT',{document:invalid,baseRevision:2})).status,400);
});


test('equipment attachments and component positions persist with private geometry and remap on Save As',async()=>{
 const {request,env}=fixture();
 const bytes=new Uint8Array([7,9,12]),assetRef=await hash(bytes);
 const uploaded=await worker.fetch(new Request('https://simulation.test/api/assets/'+assetRef,{method:'PUT',headers:{'oai-authenticated-user-id':'owner-a','Content-Length':String(bytes.length)},body:bytes}),env);
 assert.equal(uploaded.status,201);
 const resource=ROBOT_RESOURCES[0],a=createLibraryRobot(resource,[]),b=createLibraryRobot(resource,[a]);
 const document=upgradeStudyPaths({...createBlankStudy('Tool cell'),version:4,libraryRobots:[a,b]});
 const geometry=(id,robot,value)=>({id,name:id,format:'glb',assetRef,units:'mm',upAxis:'Z',position:[0,0,100],rotation:[0,0,0],visible:true,hiddenNodes:[],attachment:{robotId:robot.id},equipment:{category:'tool',joints:[{id:'jaw',name:'Jaw',path:'0/0',type:'prismatic',axis:[1,0,0],pivot:[0,0,0],min:0,max:50,value}]}});
 document.geometry=[geometry('gripper-a',a,10),geometry('gripper-b',b,25)];
 document.collisionSets=[{id:'test',name:'Tools',enabled:true,ignoreAdjacent:true,clearanceMm:10,groupA:[{kind:'asset',id:'gripper-a'}],groupB:[{kind:'robot',id:b.id}]}];
 const created=await request('/studies','POST',{document});assert.equal(created.status,201);
 const url='/studies/'+created.body.study.id;
 let opened=(await request(url)).body.document;
 assert.deepEqual(opened.geometry.map(asset=>asset.attachment.robotId),[a.id,b.id]);
 opened.geometry[0].equipment.joints[0].value=40;
 assert.equal((await request(url,'PUT',{document:opened,baseRevision:1})).status,200);
 opened=(await request(url)).body.document;
 assert.deepEqual(opened.geometry.map(asset=>asset.equipment.joints[0].value),[40,25]);
 const copy=duplicateStudy(opened,'Copy tool cell');
 assert.deepEqual(copy.geometry.map(asset=>asset.attachment.robotId),copy.libraryRobots.map(robot=>robot.id));
 assert.notEqual(copy.geometry[0].id,opened.geometry[0].id);
 assert.equal(copy.collisionSets[0].groupA[0].id,copy.geometry[0].id);
 assert.equal(copy.collisionSets[0].groupB[0].id,copy.libraryRobots[1].id);
 assert.equal((await request('/studies','POST',{document:copy})).status,201);
 const invalid=structuredClone(opened);invalid.geometry[0].attachment.robotId='missing';
 assert.equal((await request(url,'PUT',{document:invalid,baseRevision:2})).status,400);
});


test('geometry-constructed frame coordinates persist and remain robot-owned on duplicate',async()=>{
 const {request}=fixture();
 const document=upgradeStudyPaths(createKukaStudy());
 const pose=[34.135,-12.8,180.367,28.5,-14.5,52.8];
 document.frames={tools:[{id:'picked-tcp',name:'Picked TCP',pose}],bases:[{id:'picked-base',name:'Fixture reference',pose:[400,500,700,90,0,0]}],activeToolId:'picked-tcp',activeBaseId:'picked-base'};
 document.paths[0].targets[0].toolId='picked-tcp';document.paths[0].targets[0].baseId='picked-base';
 const created=await request('/studies','POST',{document});assert.equal(created.status,201);
 const opened=(await request('/studies/'+created.body.study.id)).body.document;
 assert.deepEqual(opened.frames,document.frames);
 const copy=duplicateStudy(opened,'Constructed frames copy');
 assert.deepEqual(copy.frames,document.frames);
 assert.equal(copy.paths[0].targets[0].toolId,'picked-tcp');
 assert.equal(copy.paths[0].targets[0].baseId,'picked-base');
 assert.equal((await request('/studies','POST',{document:copy})).status,201);
});

test('viewer folders and compound operations persist, validate and remap across Study duplication',async()=>{
 const {request}=fixture(),resource=ROBOT_RESOURCES[0];
 const a=createLibraryRobot(resource,[]),b=createLibraryRobot(resource,[a]);
 const document=upgradeStudyPaths({...createBlankStudy('Assembly'),version:4,libraryRobots:[a,b]});
 const [ra,rb]=document.libraryRobots;
 let layout;
 const edit=(tree,action,fields)=>{layout=editTreeLayout(layout,document,tree,action,fields);};
 edit('objects','create',{id:'cell',name:'Cell A',folderId:null});
 edit('objects','move',{ref:{kind:'robot',id:ra.id},folderId:'cell'});
 edit('operations','create',{id:'assembly',name:'Assembly',folderId:null});
 edit('operations','create',{id:'pick',name:'Pick',folderId:'assembly'});
 const refA={kind:'path',robotId:ra.id,id:ra.paths[0].id},refB={kind:'path',robotId:rb.id,id:rb.paths[0].id};
 edit('operations','move',{ref:refA,folderId:'pick'});edit('operations','move',{ref:refB,folderId:'assembly'});
 document.treeLayout=layout;
 const saved=await request('/studies','POST',{document});assert.equal(saved.status,201);
 const endpoint='/studies/'+saved.body.study.id,opened=(await request(endpoint)).body.document;
 assert.deepEqual(opened.treeLayout,layout);assert.deepEqual(opened.libraryRobots,document.libraryRobots);
 opened.treeLayout=editTreeLayout(opened.treeLayout,opened,'operations','rename',{ref:{kind:'folder',id:'pick'},name:'Pick sequence'});
 assert.equal((await request(endpoint,'PUT',{document:opened,baseRevision:1})).status,200);
 const restored=(await request(endpoint)).body.document;assert.equal(restored.treeLayout.operations.folders[1].name,'Pick sequence');
 const duplicate=duplicateStudy(restored,'Assembly Copy');
 const [ca,cb]=duplicate.libraryRobots;
 assert.notEqual(ca.id,ra.id);assert.notEqual(ca.paths[0].id,ra.paths[0].id);
 assert.notEqual(duplicate.treeLayout.operations.folders[0].id,'assembly');
 assert.equal(folderOf(duplicate.treeLayout.operations,{kind:'path',robotId:ca.id,id:ca.paths[0].id}),duplicate.treeLayout.operations.folders[1].id);
 assert.equal(folderOf(duplicate.treeLayout.operations,{kind:'path',robotId:cb.id,id:cb.paths[0].id}),duplicate.treeLayout.operations.folders[0].id);
 assert.equal(duplicate.treeLayout.operations.folders[1].parentId,duplicate.treeLayout.operations.folders[0].id);
 assert.equal(folderOf(duplicate.treeLayout.objects,{kind:'robot',id:ca.id}),duplicate.treeLayout.objects.folders[0].id);
 const bad=structuredClone(restored);bad.treeLayout.operations.folders[0].parentId='pick';
 assert.equal((await request(endpoint,'PUT',{document:bad,baseRevision:2})).status,400);
 const removed=structuredClone(restored);removed.libraryRobots.shift();
 assert.equal((await request(endpoint,'PUT',{document:removed,baseRevision:2})).status,400);
 removed.treeLayout=pruneTreeLayout(removed.treeLayout,removed);
 assert.equal((await request(endpoint,'PUT',{document:removed,baseRevision:2})).status,200);
 const after=(await request(endpoint)).body.document;
 assert.equal(after.treeLayout.operations.members.length,1);assert.equal(after.treeLayout.objects.members.length,0);
 assert.equal(after.treeLayout.operations.folders.length,2);
});

test('accepted robot and flange-relative equipment placements persist and duplicate without changing resource ownership',async()=>{
 const {request,env}=fixture(),bytes=new Uint8Array([2,6,8]),assetRef=await hash(bytes);
 const uploaded=await worker.fetch(new Request('https://simulation.test/api/assets/'+assetRef,{method:'PUT',headers:{'oai-authenticated-user-id':'owner-a','Content-Length':String(bytes.length)},body:bytes}),env);
 assert.equal(uploaded.status,201);
 const resource=ROBOT_RESOURCES[0],a=createLibraryRobot(resource,[]),b=createLibraryRobot(resource,[a]);
 const document=upgradeStudyPaths({...createBlankStudy('Placement cell'),version:4,libraryRobots:[a,b]});
 const [ra,rb]=document.libraryRobots;
 document.geometry=[{id:'fixture',name:'Gripper',format:'glb',assetRef,units:'mm',upAxis:'Y',position:[0,0,100],rotation:[0,0,0],visible:true,hiddenNodes:[],attachment:{robotId:rb.id}}];
 const created=await request('/studies','POST',{document});assert.equal(created.status,201);
 const url='/studies/'+created.body.study.id,opened=(await request(url)).body.document;
 const [first,second]=opened.libraryRobots,asset=opened.geometry[0];
 const parent=forward(second.currentJoints,0,libraryRobotModel(second)).flange;
 const beforePath=structuredClone(first.paths),beforeSecond=structuredClone(second);
 const entries=[{ref:{kind:'robot',id:first.id},signature:'robot',world:poseMatrix(first.pose),parent:poseMatrix([0,0,0,0,0,0])},
 {ref:{kind:'asset',id:asset.id},signature:'tool',world:worldPlacement([...asset.position,...asset.rotation],parent),parent,parentRobotId:second.id}];
 const [r,g]=planObjectPlacement(entries,poseMatrix([100,30,-20,15,0,0]));
 first.pose=r.pose;asset.position=g.pose.slice(0,3);asset.rotation=g.pose.slice(3);
 assert.equal((await request(url,'PUT',{document:opened,baseRevision:1})).status,200);
 const saved=(await request(url)).body.document;
 assert.deepEqual(saved.libraryRobots[0].pose,r.pose);assert.deepEqual(saved.libraryRobots[0].paths,beforePath);
 assert.deepEqual(saved.libraryRobots[1],beforeSecond);
 assert.deepEqual(saved.geometry[0].position,g.pose.slice(0,3));assert.deepEqual(saved.geometry[0].rotation,g.pose.slice(3));
 assert.equal(saved.geometry[0].attachment.robotId,second.id);assert.equal(saved.geometry[0].assetRef,assetRef);assert.equal(saved.geometry[0].upAxis,'Y');
 const copy=duplicateStudy(saved,'Placement copy');
 assert.deepEqual(copy.libraryRobots[0].pose,saved.libraryRobots[0].pose);
 assert.deepEqual(copy.geometry[0].position,saved.geometry[0].position);assert.equal(copy.geometry[0].attachment.robotId,copy.libraryRobots[1].id);
 assert.equal((await request('/studies','POST',{document:copy})).status,201);
});

test('sequence definitions persist in Study revisions and Save As remaps ownership and dependencies',async()=>{
 const {request}=fixture(),resource=ROBOT_RESOURCES[0],a=createLibraryRobot(resource,[]),b=createLibraryRobot(resource,[a]);
 const doc=upgradeStudyPaths({...createBlankStudy('Coordinated cell'),version:4,libraryRobots:[a,b]});
 const [ra,rb]=doc.libraryRobots;
 const step=(id,kind,robotId,extra={})=>({id,kind,robotId,name:id,after:[],delay:0,...extra});
 const created=await request('/studies','POST',{document:doc});assert.equal(created.status,201);
 const url='/studies/'+created.body.study.id,opened=(await request(url)).body.document;
 const before=structuredClone(opened.libraryRobots);
 opened.sequence={version:1,steps:[step('pick','operation',ra.id,{pathId:ra.paths[0].id}),step('ready','signal',ra.id,{signal:'READY'}),step('wait','await',rb.id,{signal:'READY'}),step('place','operation',rb.id,{pathId:rb.paths[0].id,after:['pick']})]};
 assert.equal((await request(url,'PUT',{document:opened,baseRevision:1})).status,200);
 const saved=(await request(url)).body.document;
 assert.deepEqual(saved.sequence,opened.sequence);assert.deepEqual(saved.libraryRobots,before);
 const copy=duplicateStudy(saved,'Coordinated copy'),[pick,ready,wait,place]=copy.sequence.steps;
 assert.notEqual(pick.id,'pick');assert.equal(pick.robotId,copy.libraryRobots[0].id);assert.equal(pick.pathId,copy.libraryRobots[0].paths[0].id);
 assert.equal(place.robotId,copy.libraryRobots[1].id);assert.equal(place.pathId,copy.libraryRobots[1].paths[0].id);assert.deepEqual(place.after,[pick.id]);assert.equal(wait.signal,ready.signal);
 assert.equal((await request('/studies','POST',{document:copy})).status,201);
 const dangling=structuredClone(saved);dangling.libraryRobots.shift();assert.equal((await request(url,'PUT',{document:dangling,baseRevision:2})).status,400);
 const bad=structuredClone(saved);bad.sequence.steps[3].after=['missing'];assert.equal((await request(url,'PUT',{document:bad,baseRevision:2})).status,400);
 assert.deepEqual((await request(url)).body.document.sequence,saved.sequence);
});
