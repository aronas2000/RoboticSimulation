import { HOME, JOINTS, MODEL_ID } from './robot.js';
import { definition, validateDefinition, KR60HA, EMPTY } from './models.js';
import { MAX_LIBRARY_ROBOTS, robotResource } from './library.js';
import { validatePickReference } from './picking.js';
import { validateFrameConfig, validateFrameAssignment } from './frames.js';
import { validateTiming } from './timing.js';
import { validateOlpSettings, validateOlpLocation } from './olp-settings.js';
import { validateCollisionSets, remapCollisionSets } from './collision-sets.js';
import { validateEquipmentAssets } from './equipment.js';
import {validateTreeLayout,remapTreeLayout,treeRefKey} from './tree-layout.js';
import {validateSequence,remapSequence,ownerKey as sequenceOwnerKey} from './sequence-model.js';

export const MAX_ROBOT_PATHS = 32;
export const MAX_ROBOT_TARGETS = 500;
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

function validatePathMotion(input, model, frames) {
  if (!Array.isArray(input.targets) || input.targets.length > MAX_ROBOT_TARGETS) throw new Error(`A robot supports up to ${MAX_ROBOT_TARGETS} locations.`);
  const ids = new Set();
  const targets = input.targets.map(target => {
    if (!target || typeof target.id !== 'string' || !target.id || target.id.length > 80 || ids.has(target.id)) throw new Error('Target IDs must be unique and nonempty.');
    ids.add(target.id);
    if (typeof target.name !== 'string' || !target.name.trim() || target.name.length > 64) throw new Error('Target names must contain 1–64 characters.');
    if (!['PTP', 'LIN'].includes(target.motion)) throw new Error('Supported motions are PTP and LIN.');
    const max = target.motion === 'PTP' ? 100 : 2000;
    if (typeof target.speed !== 'number' || !Number.isFinite(target.speed) || target.speed < 1 || target.speed > max) throw new Error(`Invalid speed for ${target.name}.`);
    return { id: target.id, name: target.name, motion: target.motion, speed: target.speed, joints: validateJoints(target.joints, model), ...validateFrameAssignment(target, frames), ...validateTiming(target), ...validateOlpLocation(target) };
  });
  return { startJoints: validateJoints(input.startJoints, model), targets };
}

function validatePaths(paths, model, frames) {
  const minimum = model.joints.length ? 1 : 0;
  const maximum = model.joints.length ? MAX_ROBOT_PATHS : 0;
  if (!Array.isArray(paths) || paths.length < minimum || paths.length > maximum) throw new Error('Invalid number of paths for the mechanism.');
  const ids = new Set();
  const names = new Set();
  let targetCount = 0;
  return paths.map(path => {
    if (!path || typeof path.id !== 'string' || !path.id || path.id.length > 80 || ids.has(path.id)) throw new Error('Path IDs must be unique within a robot.');
    if (typeof path.name !== 'string' || !path.name.trim() || path.name.length > 64) throw new Error('Path names must contain 1–64 characters.');
    const name = path.name.trim();
    const key = name.toLowerCase();
    if (names.has(key)) throw new Error('Path names must be unique within a robot.');
    ids.add(path.id);
    names.add(key);
    const motion = validatePathMotion(path, model, frames);
    targetCount += motion.targets.length;
    if (targetCount > MAX_ROBOT_TARGETS) throw new Error(`A robot supports up to ${MAX_ROBOT_TARGETS} locations.`);
    return { id: path.id, name, ...motion };
  });
}

function validateMotion(input, model, hasPaths) {
  if (typeof input.toolLength !== 'number' || !Number.isFinite(input.toolLength) || input.toolLength < 0 || input.toolLength > 500) throw new Error('Tool length must be between 0 and 500 mm.');
  if (hasPaths && (input.targets !== undefined || input.startJoints !== undefined)) throw new Error('Use named paths for Study version 5.');
  if (!hasPaths && input.paths !== undefined) throw new Error('Named paths require Study version 5.');
  const frames=validateFrameConfig(input.frames,model.joints.length>0);
  const olp=validateOlpSettings(input.olp,frames,model.joints.length>0);
  return {
    toolLength: input.toolLength,
    currentJoints: validateJoints(input.currentJoints, model),
    ...(frames?{frames}:{}),
    ...(olp?{olp}:{}),
    ...(hasPaths ? { paths: validatePaths(input.paths, model, frames) } : validatePathMotion(input, model, frames)),
  };
}

function validateLibraryRobots(robots, mechanismId, resolveResource, hasPaths) {
  if (!Array.isArray(robots) || robots.length > MAX_LIBRARY_ROBOTS) throw new Error(`A Study supports up to ${MAX_LIBRARY_ROBOTS} library robots.`);
  const ids = new Set([mechanismId]);
  return robots.map(robot => {
    if (!robot || typeof robot.id !== 'string' || !robot.id || robot.id.length > 80 || ids.has(robot.id)) throw new Error('Robot instance IDs must be unique and nonempty.');
    ids.add(robot.id);
    const resource = resolveResource(robot.resourceId, robot.resourceVersion);
    if (!resource?.model) throw new Error('The selected resource has no robot mechanism.');
    if (typeof robot.name !== 'string' || !robot.name.trim() || robot.name.length > 64) throw new Error('Robot names must contain 1–64 characters.');
    if (!Array.isArray(robot.pose) || robot.pose.length !== 6 || robot.pose.some(n => !Number.isFinite(n) || Math.abs(n) > 1e8)) throw new Error('Invalid robot placement.');
    return {
      id: robot.id,
      resourceId: resource.id,
      resourceVersion: resource.version,
      name: robot.name,
      pose: [...robot.pose],
      visible: robot.visible !== false,
      ...validateMotion(robot, resource.model, hasPaths),
    };
  });
}

export function validateProject(input, resolveResource = robotResource) {
  if (!input || ![1,2,3,4,5].includes(input.version)) throw new Error('Unsupported study version.');
  if (input.version < 4 && input.libraryRobots !== undefined) throw new Error('Library robot instances require Study version 4.');
  if(input.version===1 && input.model!==MODEL_ID)throw new Error('Unsupported v1 robot.');
  const hasPaths = input.version === 5;
  const empty=input.version>=3&&input.model==='empty';
  const model=empty?EMPTY:validateDefinition(definition(input));
  if(empty&&(input.robot!=null||input.targets?.length||input.toolLength!==0))throw new Error('An empty cell cannot contain robot motion.');
  if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 64) throw new Error('The study name must contain 1–64 characters.');
  const result = { version: input.version, model: input.model, name: input.name, ...validateMotion(input, model, hasPaths) };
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
  if(input.version>=3){
    if(input.units!=='mm')throw new Error('Studies currently use millimeters and degrees.');
    if(typeof input.worldFrameId!=='string'||!input.worldFrameId||input.worldFrameId.length>80)throw new Error('The Study needs a world frame identity.');
    if(!empty&&(typeof input.mechanismId!=='string'||!input.mechanismId||input.mechanismId.length>80))throw new Error('The mechanism needs an instance identity.');
    result.units='mm';result.worldFrameId=input.worldFrameId;result.mechanismId=empty?null:input.mechanismId;
    if (input.version >= 4) result.libraryRobots = validateLibraryRobots(input.libraryRobots, result.mechanismId, resolveResource, hasPaths);
  }
  if(result.geometry?.some(asset=>asset.attachment!==undefined||asset.equipment!==undefined)){
    if(!hasPaths)throw Error('Equipment modeling requires Study version 5.');
    result.geometry=validateEquipmentAssets(result.geometry,result);
  }
  if(input.collisionSets!==undefined){
    if(!hasPaths)throw Error('Collision sets require Study version 5.');
    result.collisionSets=validateCollisionSets(input.collisionSets,result,robot=>resolveResource(robot.resourceId,robot.resourceVersion).model);
  }
  if (input.pickReference != null) {
    if (!hasPaths) throw new Error('Pick references require Study version 5.');
    result.pickReference = validatePickReference(input.pickReference, result, resolveResource);
  }
  if(input.treeLayout!==undefined){
    if(!hasPaths)throw Error('Viewer hierarchy requires Study version 5.');
    result.treeLayout=validateTreeLayout(input.treeLayout,result);
  }
  if(input.sequence!==undefined){
    if(!hasPaths)throw Error('Sequence Editor requires Study version 5.');
    result.sequence=validateSequence(input.sequence,result);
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
export function upgradeProject(input, resolveResource) {
 const project=validateProject(input, resolveResource);
 return {...project,version:Math.max(3,project.version),robot:project.model==='empty'?null:definition(project),geometry:project.geometry??[],units:'mm',worldFrameId:project.worldFrameId??crypto.randomUUID(),mechanismId:project.model==='empty'?null:project.mechanismId??crypto.randomUUID()};
}

export function createRobotPath(name, startJoints) {
 return { id: crypto.randomUUID(), name, startJoints: [...startJoints], targets: [] };
}

export function withRobotPaths(robot, hasMechanism = true) {
 const { startJoints, targets, ...fields } = robot;
 return {
  ...fields,
  paths: hasMechanism ? [{ id: 'legacy-path', name: 'Path 1', startJoints, targets }] : [],
 };
}

export function upgradeStudyPaths(input, resolveResource) {
 const project = upgradeProject(input, resolveResource);
 if (project.version === 5) return project;
 return {
  ...withRobotPaths(project, Boolean(project.mechanismId)),
  version: 5,
  libraryRobots: (project.libraryRobots ?? []).map(robot => withRobotPaths(robot)),
 };
}

export function createBlankStudy(name='Untitled Study') {
 return validateProject({version:3,model:'empty',robot:null,name:name.trim(),units:'mm',worldFrameId:crypto.randomUUID(),mechanismId:null,toolLength:0,startJoints:[],currentJoints:[],targets:[],geometry:[]});
}

export function duplicateStudy(input,name,resolveResource) {
 const project=upgradeProject(structuredClone(input),resolveResource);
 project.name=name.trim();project.worldFrameId=crypto.randomUUID();
 const oldMechanismId = project.mechanismId;
 const robotIds=new Map(),pathIds=new Map(),sequencePathIds=new Map();
 if (oldMechanismId) {project.mechanismId = crypto.randomUUID();robotIds.set(oldMechanismId,project.mechanismId);}
 const assets=new Map(project.geometry.map(a=>[a.id,crypto.randomUUID()]));
 project.geometry.forEach(a=>{a.id=assets.get(a.id);});
 if(project.robot?.assetId)project.robot.assetId=assets.get(project.robot.assetId);
 const anchor = project.pickReference?.anchor;
 if (anchor?.kind === 'asset') anchor.id = assets.get(anchor.id);
 if (anchor?.kind === 'robot' && anchor.id === oldMechanismId) anchor.id = project.mechanismId;
 for (const robot of [project, ...(project.libraryRobots ?? [])]) {
  const originalOwner=robot===project?oldMechanismId:robot.id;
  if (robot !== project) {
   const originalId = robot.id;
   robot.id = crypto.randomUUID();robotIds.set(originalId,robot.id);
   if (anchor?.kind === 'robot' && anchor.id === originalId) anchor.id = robot.id;
  }
  for (const path of robot.paths ?? [robot]) {
   if (robot.paths){const key=treeRefKey({kind:'path',robotId:originalOwner,id:path.id}),sequenceKey=sequenceOwnerKey(originalOwner,path.id);path.id=crypto.randomUUID();pathIds.set(key,path.id);sequencePathIds.set(sequenceKey,path.id);}
   path.targets.forEach(target => { target.id = crypto.randomUUID(); });
  }
 }
 for(const asset of project.geometry)if(asset.attachment)asset.attachment.robotId=robotIds.get(asset.attachment.robotId)??asset.attachment.robotId;
 if(project.collisionSets)project.collisionSets=remapCollisionSets(project.collisionSets,robotIds,assets);
 if(project.treeLayout)project.treeLayout=remapTreeLayout(project.treeLayout,robotIds,assets,pathIds);
 if(project.sequence)project.sequence=remapSequence(project.sequence,robotIds,sequencePathIds);
 return validateProject(project,resolveResource);
}
