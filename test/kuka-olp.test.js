import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemo,createKukaStudy,validateProject} from '../src/project.js';
import {generateOlp,inspectOlp,parseOlpPair,importOlpPair,packageOlp} from '../src/kuka-olp.js';
import {validateOlpSettings,validateOlpLocation,parseOlpActions,formatOlpActions} from '../src/olp-settings.js';
import {deleteFrame,upsertFrame,locationAssignment} from '../src/frames.js';
import {batchLocations,CommandHistory} from '../src/path-editing.js';
import {forward,poseDistance} from '../src/robot.js';

test('structured SRC/DAT export uses matching module and declared axis/Cartesian points',()=>{
 const p=createDemo();
 const generated=generateOlp(p,{pathName:'Assembly'});
 assert.equal(generated.report.ready,true);
 assert.match(generated.source,/DEF RS_ASSEMBLY\(\)/);
 assert.match(generated.data,/DEFDAT RS_ASSEMBLY/);
 assert.match(generated.source,/PTP P_START/);
 assert.match(generated.data,/DECL AXIS P_001/);
 assert.match(generated.data,/DECL FRAME P_003/);
 const parsed=parseOlpPair(generated.source,generated.data);
 assert.equal(parsed.commands.length,p.targets.length+1);
 assert.ok(generated.report.issues.some(i=>i.code==='missing-st'));
 const imported=importOlpPair(generated.source,generated.data,p);
 assert.deepEqual(imported.startJoints,p.startJoints);
 assert.equal(imported.targets.length,p.targets.length);
 for(let i=0;i<p.targets.length;i++){
  const original=p.targets[i],target=imported.targets[i];
  assert.equal(target.motion,original.motion);
  assert.equal(target.speed,original.speed);
  const delta=poseDistance(forward(original.joints,p.toolLength).tcp,forward(target.joints,p.toolLength).tcp);
  assert.ok(delta.distance<.00006);
  assert.ok(delta.angle<.0006);
 }
});
test('profile, mapped frames, manual status/turn, dwell and I/O survive a supported round trip',()=>{
 const p=createDemo();
 p.frames=upsertFrame(p,'tool',{id:'gripper',name:'Gripper',pose:[0,0,160,0,0,0]});
 p.frames=upsertFrame(p,'base',{id:'fixture',name:'Fixture',pose:[100,0,0,0,0,0]});
 p.olp={profile:'kss-8.7',tools:[{frameId:'gripper',slot:4}],bases:[{frameId:'fixture',slot:8}]};
 p.targets[2].toolId='gripper';p.targets[2].baseId='fixture';
 p.targets[2].olp={status:2,turn:18,actions:parseOlpActions('OUT 3 TRUE\nWAIT IN 4 FALSE')};
 p.targets[2].dwellSeconds=1.5;
 const g=generateOlp(p);
 assert.equal(g.report.ready,true);
 assert.match(g.source,/\$TOOL = TOOL_DATA\[4\]/);
 assert.match(g.source,/\$BASE = BASE_DATA\[8\]/);
 assert.match(g.data,/DECL POS P_003 = \{[^\r\n]+S 2\.0, T 18\.0\}/);
 assert.match(g.source,/WAIT SEC 1\.5\r\n\$OUT\[3\] = TRUE\r\nWAIT FOR \$IN\[4\] == FALSE/);
 assert.match(g.files['REVIEW.txt'],/TOOL_DATA\[4\] Gripper/);
 const imported=importOlpPair(g.source,g.data,p);
 assert.deepEqual(imported.targets[2].olp,p.targets[2].olp);
 assert.deepEqual(locationAssignment(imported.targets[2]),locationAssignment(p.targets[2]));
 assert.equal(imported.targets[2].dwellSeconds,1.5);
 assert.equal(formatOlpActions(imported.targets[2].olp.actions),'OUT 3 TRUE\nWAIT IN 4 FALSE');
 const unconfigured=structuredClone(p);delete unconfigured.olp;
 assert.throws(()=>importOlpPair(g.source,g.data,unconfigured),/Unmapped controller/);
});
test('approximation is emitted only at supported boundaries and rejected on dwell or last motion',()=>{
 const p=createKukaStudy();p.targets[1].olp={approximation:30};
 const g=generateOlp(p);
 assert.equal(g.report.ready,true);
 assert.match(g.source,/\$ADVANCE = 3/);
 assert.match(g.source,/\$APO.CPTP = 30\.0\r\nPTP P_002 C_PTP/);
 assert.ok(g.report.issues.some(i=>i.code==='unverified-blend'));
 assert.equal(importOlpPair(g.source,g.data,p).targets[1].olp.approximation,30);
 p.targets[1].dwellSeconds=1;
 assert.equal(generateOlp(p).report.ready,false);
 p.targets[1].dwellSeconds=0;
 p.targets.at(-1).olp={approximation:10};
 assert.ok(inspectOlp(p).issues.some(i=>i.code==='approximation-boundary'&&i.targetId===p.targets.at(-1).id));
 const changed=batchLocations([{...p.targets[1],olp:{approximation:30}}],[p.targets[1].id],{motion:'LIN'});
 assert.equal(changed[0].olp,undefined);
});
test('strict parser rejects malformed pairs, unsupported code, invalid I/O and unused data',()=>{
 const g=generateOlp(createKukaStudy());
 assert.equal(g.report.ready,true);
 for(const [source,data] of [
  [g.source.replace('DEF RS_KR_60_HA_STUDY()','DEF OTHER()'),g.data],
  [g.source.replace('PTP P_001','PTP P_999'),g.data],
  [g.source.replace('PTP P_001','PTP P_001\r\nHALT'),g.data],
  [g.source.replace('PTP P_001','PTP P_001\r\n$OUT[1025] = TRUE'),g.data],
  [g.source,g.data.replace('ENDDAT','DECL AXIS UNUSED = {A1 0,A2 0,A3 0,A4 0,A5 0,A6 0}\r\nENDDAT')],
  [g.source,g.data.replace('A1 0.0, A2','A1 0.0, E1 0, A2')],
 ])assert.throws(()=>parseOlpPair(source,data));
});
test('ZIP includes all draft files with valid store-method CRC and central directory',()=>{
 const g=generateOlp(createKukaStudy()),zip=packageOlp(g),view=new DataView(zip.buffer,zip.byteOffset,zip.byteLength);
 const decoded=new TextDecoder();let offset=0,count=0;
 function crc32(bytes){let crc=0xffffffff;for(const byte of bytes){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^0xffffffff)>>>0;}
 while(view.getUint32(offset,true)===0x04034b50){
  assert.equal(view.getUint16(offset+8,true),0);
  const size=view.getUint32(offset+18,true),nameSize=view.getUint16(offset+26,true);
  const name=decoded.decode(zip.subarray(offset+30,offset+30+nameSize));
  const data=zip.subarray(offset+30+nameSize,offset+30+nameSize+size);
  assert.equal(decoded.decode(data),g.files[name]);
  assert.equal(view.getUint32(offset+14,true),crc32(data));
  offset+=30+nameSize+size;count++;
 }
 assert.equal(count,3);assert.equal(view.getUint32(offset,true),0x02014b50);
 assert.equal(view.getUint32(zip.length-22,true),0x06054b50);
 assert.equal(view.getUint16(zip.length-12,true),3);
});
test('validation and history preserve robot-owned settings and reject bad references or ranges',()=>{
 const p=createKukaStudy();p.frames=upsertFrame(p,'tool',{id:'probe',name:'Probe',pose:[0,0,120,0,0,0]});
 p.olp={profile:'kss-8.6',tools:[{frameId:'probe',slot:1}],bases:[]};
 assert.deepEqual(validateProject(p).olp,p.olp);
 assert.throws(()=>deleteFrame(p,'tool','probe'),/controller frame mapping/);
 assert.throws(()=>validateOlpSettings({...p.olp,tools:[{frameId:'probe',slot:1},{frameId:'default-tool',slot:1}]},p.frames));
 assert.throws(()=>validateOlpLocation({motion:'LIN',olp:{status:1}}));
 assert.throws(()=>validateOlpLocation({motion:'PTP',olp:{approximation:101}}));
 assert.throws(()=>parseOlpActions('OUT 0 TRUE'));
 const history=new CommandHistory();
 assert.equal(history.record('mapping',{paths:[],olp:undefined},{paths:[],olp:p.olp}),true);
 history.undo(snapshot=>assert.equal(snapshot.olp,undefined));
});
