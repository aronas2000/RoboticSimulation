import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Matrix4,Group,Mesh,BoxGeometry,MeshBasicMaterial,Scene,Vector3} from 'three';
import {STLLoader} from 'three/addons/loaders/STLLoader.js';
import {KR60HA,validateDefinition} from '../src/models.js';
import {forward,inverse,poseDistance} from '../src/robot.js';
import {createKukaStudy,validateProject,serializeProject} from '../src/project.js';
import {extractJointMetadata} from '../src/jt-kinematics.js';
import {parseGLB,toBase64,fromBase64} from '../src/geometry.js';
import {Viewport} from '../src/viewport.js';

test('KR 60 HA zero and home flange match the published mechanism dimensions',()=>{
 const zero=forward([0,0,0,0,0,0],0,KR60HA).position;
 assert.ok(zero.distanceTo(new Vector3(2.19,0,.96))<1e-10);
 const home=forward(KR60HA.home,0,KR60HA).position;
 assert.ok(home.distanceTo(new Vector3(1.34,0,1.81))<1e-10);
 const rotated=forward([90,-90,90,0,0,0],0,KR60HA).position;
 assert.ok(rotated.distanceTo(new Vector3(0,-1.34,1.81))<1e-10);
});

test('the actual KR 60 HA STL link meshes contain finite model-scale geometry',async()=>{
 for(const name of ['base_link',...Array.from({length:6},(_,i)=>`link_${i+1}`)]){
  const bytes=await readFile(new URL(`../public/models/kuka-kr60-ha/${name}.stl`,import.meta.url));
  const g=new STLLoader().parse(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
  g.computeBoundingBox();assert.ok(!g.boundingBox.isEmpty());
  assert.ok(g.attributes.position.array.every(Number.isFinite));
  assert.ok(g.boundingBox.getSize(new Vector3()).length()<3,'meshes are in meters');g.dispose();
 }
});

test('KR 60 HA seeded IK holds orientation during a Cartesian displacement',()=>{
 const q=[15,-70,85,10,45,0],wanted=forward(q,160,KR60HA).tcp;
 wanted.elements[12]+=.02;wanted.elements[14]+=.015;
 const solution=inverse(wanted,q,160,KR60HA);assert.equal(solution.ok,true);
 const error=poseDistance(wanted,forward(solution.joints,160,KR60HA).tcp);
 assert.ok(error.distance<.00005);assert.ok(error.angle<.0005);
});

const jointXML=(key,type,parent,child,axis1,axis2,low,high)=>`<joint key="${key}"><jointType>${type}</jointType><parentLink>${parent}</parentLink><childLink>${child}</childLink><axis1>${axis1.map((x,i)=>`<${'xyz'[i]}>${x}</${'xyz'[i]}>`).join('')}</axis1><axis2>${axis2.map((x,i)=>`<${'xyz'[i]}>${x}</${'xyz'[i]}>`).join('')}</axis2><maxSpeed>1</maxSpeed><locked>false</locked><function></function><jointRange><lowLimit>${low}</lowLimit><highLimit>${high}</highLimit></jointRange></joint>`;
const metadataFor=xml=>({properties:[{properties:{TxKinModelingBuffer:`2,${xml.length},${xml}`}}]});
const sampleXML=`<devices><device><homePose><values><value>0</value><value>0</value></values></homePose><joints>${jointXML('j1',0,'base','arm',[0,0,0],[0,0,100],-3,3)}${jointXML('j2',1,'arm','slide',[0,0,100],[100,0,100],-50,100)}</joints></device></devices>`;

test('generic JT metadata imports revolute/prismatic types, graph parents, axes, and correct units',()=>{
 const model=extractJointMetadata(metadataFor(sampleXML),'Two-axis fixture')[0];
 assert.equal(model.joints.length,2);assert.equal(model.joints[1].parent,0);
 assert.equal(model.joints[1].type,'prismatic');assert.equal(model.joints[1].max,100);
 assert.ok(Math.abs(model.joints[0].max-3*180/Math.PI)<1e-10);
 model.flangeOffset=[1,0,1];model.flangeABC=[0,0,0];
 const end=forward([90,25],0,model).position;
 assert.ok(end.distanceTo(new Vector3(0,1.025,1))<1e-10);
});

test('closed loops and function-coupled JT joints are rejected explicitly',()=>{
 const loop=sampleXML.replace('<parentLink>base</parentLink>','<parentLink>slide</parentLink>');
 assert.throws(()=>extractJointMetadata(metadataFor(loop)),/Closed-loop/);
 const coupled=sampleXML.replace('<function></function>','<function>J1*2</function>');
 assert.throws(()=>extractJointMetadata(metadataFor(coupled)),/dependencies/);
});

test('joint graph validation rejects cycles, invalid vectors, and bad reference poses',()=>{
 for(const mutate of [m=>m.joints[0].parent=2,m=>m.joints[0].axis=[0,0,0],m=>m.home[0]=999,m=>m.joints[1].type='crank']){
  const m=structuredClone(KR60HA);mutate(m);assert.throws(()=>validateDefinition(m));
 }
});

test('v2 study preserves imported bytes and mechanism definitions across a portable JSON round trip',()=>{
 const study=createKukaStudy(),bytes=new Uint8Array([0,1,127,128,255]);
 study.geometry.push({id:'fixture',name:'Fixture.glb',base64:toBase64(bytes.buffer),units:'mm',upAxis:'Z',position:[100,200,0],rotation:[0,0,90],hiddenNodes:[],visible:true});
 const restored=validateProject(JSON.parse(serializeProject(study)));
 assert.deepEqual(restored.geometry,study.geometry);assert.deepEqual(new Uint8Array(fromBase64(restored.geometry[0].base64)),bytes);
 study.robot.assetId='missing';assert.throws(()=>validateProject(study),/missing/);
});

test('articulated imported components follow joint rotation and asset placement without double transforms',async()=>{
 const model=extractJointMetadata(metadataFor(sampleXML),'Device')[0];
 model.flangeOffset=[1,0,1];model.assetId='device';model.bindings=[{joint:0,path:'0/0'},{joint:1,path:'0/0/0'}];
 const root=new Group(),arm=new Group(),slide=new Group();arm.name='arm';slide.name='slide';root.add(arm);arm.add(slide);slide.position.set(1000,0,1000);slide.add(new Mesh(new BoxGeometry(10,10,10),new MeshBasicMaterial()));root.updateMatrixWorld(true);
 const viewport=Object.assign(Object.create(Viewport.prototype),{scene:new Scene(),assets:new Map(),model,lastJoints:null,lastToolLength:0});
 const asset={id:'device',name:'Fixture.jt',units:'mm',upAxis:'Z',position:[2000,0,0],rotation:[0,0,0],visible:true,hiddenNodes:[]};
 await viewport.addAsset(asset,root);model.baseMatrix=viewport.placement(asset).toArray();viewport.bindModel(model);
 viewport.applyBindings(forward([90,25],0,model));
 const actual=new Vector3().setFromMatrixPosition(slide.matrixWorld);
 assert.ok(actual.distanceTo(new Vector3(2,1.025,1))<1e-9,actual.toArray().join(','));
});

test('standalone browser WASM has no imports and returns a clear error for corrupt JT',async()=>{
 const bytes=await readFile(new URL('../public/decoders/jt-decoder.wasm',import.meta.url));
 const module=await WebAssembly.compile(bytes);assert.deepEqual(WebAssembly.Module.imports(module),[]);
 const {exports:e}=await WebAssembly.instantiate(module,{});
 const input=new TextEncoder().encode('not a JT');const ptr=e.input_resize(input.length);new Uint8Array(e.memory.buffer,ptr,input.length).set(input);
 assert.equal(e.convert(),1);assert.match(new TextDecoder().decode(new Uint8Array(e.memory.buffer,e.result_ptr(),e.result_len())),/header|short/i);
});

test('supplied JT fixture decodes in WASM, preserves its assembly, and exposes kinematics metadata',{skip:!process.env.JT_TEST_FILE},async()=>{
 const bytes=await readFile(new URL('../public/decoders/jt-decoder.wasm',import.meta.url));const {instance:{exports:e}}=await WebAssembly.instantiate(bytes,{});
 const file=await readFile(process.env.JT_TEST_FILE);const ptr=e.input_resize(file.length);new Uint8Array(e.memory.buffer,ptr,file.length).set(file);
 assert.equal(e.convert(),0);const glb=new Uint8Array(e.memory.buffer,e.result_ptr(),e.result_len()).slice();
 const metadata=JSON.parse(new TextDecoder().decode(new Uint8Array(e.memory.buffer,e.metadata_ptr(),e.metadata_len())));
 assert.ok(metadata.meshes>0);assert.ok(metadata.triangles>0);assert.ok(extractJointMetadata(metadata).length>0);
 const scene=await parseGLB(glb.buffer);let meshes=0;scene.traverse(o=>{if(o.isMesh)meshes++;});assert.ok(meshes>0);
});

test('committed JT decoder matches its recorded source and binary checksums',async()=>{
 const {decoderHashes}=await import('../tools/decoder-integrity.mjs');
 const {fileURLToPath}=await import('node:url');
 const root=fileURLToPath(new URL('../',import.meta.url));
 const expected=JSON.parse(await readFile(new URL('../public/decoders/build.json',import.meta.url),'utf8'));
 const actual=decoderHashes(root);assert.equal(actual.source_sha256,expected.source_sha256);assert.equal(actual.wasm_sha256,expected.wasm_sha256);
});
