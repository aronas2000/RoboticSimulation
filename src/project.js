import { HOME, JOINTS, MODEL_ID } from './robot.js';
import { definition, validateDefinition, KR60HA, EMPTY } from './models.js';

export const STORAGE_KEY = 'robotic-simulation.project.v1';
export function createDemo() {
  const definitions = [
    ['Home', 'PTP', HOME],
    ['Pick approach', 'PTP', [-28, -66, 75, 0, 81, 0]],
    ['Pick', 'LIN', [-28, -53, 64, 0, 79, 0]],
    ['Pick retract', 'LIN', [-28, -66, 75, 0, 81, 0]],
    ['Place approach', 'PTP', [28, -66, 75, 0, 81, 0]],
    ['Place', 'LIN', [28, -53, 64, 0, 79, 0]],
    ['Place retract', 'LIN', [28, -66, 75, 0, 81, 0]],
    ['Return home', 'PTP', HOME],
  ];
  return {
    version: 1,
    model: MODEL_ID,
    name: 'Pick & place study',
    toolLength: 160,
    startJoints: [...HOME],
    currentJoints: [...HOME],
    targets: definitions.map(([name, motion, joints], i) => ({ id: `target-${i + 1}`, name, motion, speed: motion === 'PTP' ? 30 : 150, joints: [...joints] })),
  };
}

export function validateJoints(joints, model = {joints:JOINTS}) {
  if (!Array.isArray(joints) || joints.length !== model.joints.length || joints.some((q, i) => typeof q !== 'number' || !Number.isFinite(q) || q < model.joints[i].min || q > model.joints[i].max)) {
    throw new Error('Every target needs finite joint values within the model limits.');
  }
  return [...joints];
}

export function validateProject(input) {
  if (!input || ![1,2,3].includes(input.version)) throw new Error('Unsupported study version.');
  if(input.version===1 && input.model!==MODEL_ID)throw new Error('Unsupported v1 robot.');
  const empty=input.version===3&&input.model==='empty';
  const model=empty?EMPTY:validateDefinition(definition(input));
  if(empty&&(input.robot!=null||input.targets?.length||input.toolLength!==0))throw new Error('An empty cell cannot contain robot motion.');
  if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 64) throw new Error('The study name must contain 1–64 characters.');
  if (typeof input.toolLength !== 'number' || !Number.isFinite(input.toolLength) || input.toolLength < 0 || input.toolLength > 500) throw new Error('Tool length must be between 0 and 500 mm.');
  if (!Array.isArray(input.targets) || input.targets.length > 500) throw new Error('A study can contain up to 500 targets.');
  const ids = new Set();
  const targets = input.targets.map(target => {
    if (!target || typeof target.id !== 'string' || !target.id || target.id.length > 80 || ids.has(target.id)) throw new Error('Target IDs must be unique and nonempty.');
    ids.add(target.id);
    if (typeof target.name !== 'string' || !target.name.trim() || target.name.length > 64) throw new Error('Target names must contain 1–64 characters.');
    if (!['PTP', 'LIN'].includes(target.motion)) throw new Error('Supported motions are PTP and LIN.');
    const max = target.motion === 'PTP' ? 100 : 2000;
    if (typeof target.speed !== 'number' || !Number.isFinite(target.speed) || target.speed < 1 || target.speed > max) throw new Error(`Invalid speed for ${target.name}.`);
    return { id: target.id, name: target.name, motion: target.motion, speed: target.speed, joints: validateJoints(target.joints, model) };
  });
  const result = { version: input.version, model: input.model, name: input.name, toolLength: input.toolLength, startJoints: validateJoints(input.startJoints, model), currentJoints: validateJoints(input.currentJoints, model), targets };
  if(input.version>=2) {
    result.robot=empty?null:model;
    if(!Array.isArray(input.geometry)||input.geometry.length>50)throw new Error('A study supports up to 50 geometry files.');
    const assetIds=new Set();let bytes=0;
    result.geometry=input.geometry.map(asset=>{
      if(!asset||typeof asset.id!=='string'||assetIds.has(asset.id)||typeof asset.name!=='string'||asset.name.length>256)throw new Error('Invalid geometry identity.');
      assetIds.add(asset.id);
      const embedded=typeof asset.base64==='string'&&asset.base64.length>0;
      if(embedded?(!/^[A-Za-z0-9+/]*={0,2}$/.test(asset.base64)||asset.base64.length%4):!(/^[a-f0-9]{64}$/.test(asset.assetRef??'')))throw new Error('Invalid geometry payload or database asset reference.');
      bytes+=asset.base64?.length??0;if(bytes>160*1024*1024)throw new Error('Study geometry exceeds the 120 MB limit.');
      if(!['m','mm','in'].includes(asset.units)||!['Y','Z'].includes(asset.upAxis))throw new Error('Invalid geometry units or up axis.');
      for(const field of ['position','rotation'])if(!Array.isArray(asset[field])||asset[field].length!==3||asset[field].some(x=>!Number.isFinite(x)||Math.abs(x)>1e8))throw new Error('Invalid geometry placement.');
      return {...asset,visible:asset.visible!==false,hiddenNodes:Array.isArray(asset.hiddenNodes)?asset.hiddenNodes:[]};
    });
    if(model.assetId&&!assetIds.has(model.assetId))throw new Error('The mechanism geometry is missing.');
    for(const b of model.bindings??[])if(typeof b.path!=='string'||!Number.isInteger(b.joint)||b.joint<0||b.joint>=model.joints.length||!Array.isArray(b.reference)||b.reference.length!==16||b.reference.some(x=>!Number.isFinite(x)))throw new Error('Invalid link binding.');
  }
  if(input.version===3){
    if(input.units!=='mm')throw new Error('Studies currently use millimeters and degrees.');
    if(typeof input.worldFrameId!=='string'||!input.worldFrameId||input.worldFrameId.length>80)throw new Error('The Study needs a world frame identity.');
    if(!empty&&(typeof input.mechanismId!=='string'||!input.mechanismId||input.mechanismId.length>80))throw new Error('The mechanism needs an instance identity.');
    result.units='mm';result.worldFrameId=input.worldFrameId;result.mechanismId=empty?null:input.mechanismId;
  }
  return result;
}

export function serializeProject(project) {
  return JSON.stringify(validateProject(project), null, 2);
}

export function createKukaStudy() {
 const robot=structuredClone(KR60HA), q=[0,-70,85,0,45,0];
 return {version:2,model:robot.id,robot,name:'KR 60 HA study',toolLength:160,startJoints:[...q],currentJoints:[...q],geometry:[],targets:[
 {id:'kuka-1',name:'Start',motion:'PTP',speed:25,joints:[...q]},
 {id:'kuka-2',name:'Inspect left',motion:'PTP',speed:25,joints:[-25,-65,80,0,45,0]},
 {id:'kuka-3',name:'Inspect right',motion:'PTP',speed:25,joints:[25,-65,80,0,45,0]},
 {id:'kuka-4',name:'Return',motion:'PTP',speed:25,joints:[...q]}]};
}
export function upgradeProject(input) {
 const project=validateProject(input);
 return {...project,version:3,robot:project.model==='empty'?null:definition(project),geometry:project.geometry??[],units:'mm',worldFrameId:project.worldFrameId??crypto.randomUUID(),mechanismId:project.model==='empty'?null:project.mechanismId??crypto.randomUUID()};
}

export function createBlankStudy(name='Untitled Study') {
 return validateProject({version:3,model:'empty',robot:null,name:name.trim(),units:'mm',worldFrameId:crypto.randomUUID(),mechanismId:null,toolLength:0,startJoints:[],currentJoints:[],targets:[],geometry:[]});
}

export function duplicateStudy(input,name) {
 const project=upgradeProject(structuredClone(input));
 project.name=name.trim();project.worldFrameId=crypto.randomUUID();
 if(project.mechanismId)project.mechanismId=crypto.randomUUID();
 const assets=new Map(project.geometry.map(a=>[a.id,crypto.randomUUID()]));
 project.geometry.forEach(a=>{a.id=assets.get(a.id);});
 if(project.robot?.assetId)project.robot.assetId=assets.get(project.robot.assetId);
 project.targets.forEach(t=>{t.id=crypto.randomUUID();});
 return validateProject(project);
}
