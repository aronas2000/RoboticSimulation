// Persist only Study instance identities and user choices, never transient mesh data.
export const MAX_COLLISION_SETS=32;
export const MAX_COLLISION_MEMBERS=64;
export const selectorKey=selector=>JSON.stringify([selector.kind,selector.id,selector.kind==='robot'?selector.link??null:selector.path??'']);
export function validateCollisionSets(input,study,resolveModel){
 if(input===undefined)return undefined;
 if(!Array.isArray(input)||input.length>MAX_COLLISION_SETS)throw Error('A Study supports up to 32 collision sets.');
 const ids=new Set(),names=new Set();
 const robots=new Map();
 if(study.mechanismId)robots.set(study.mechanismId,study.robot);
 for(const robot of study.libraryRobots??[])robots.set(robot.id,resolveModel(robot));
 const members=values=>{
  if(!Array.isArray(values)||!values.length||values.length>MAX_COLLISION_MEMBERS)throw Error('Select 1–64 members in each collision group.');
  const keys=new Set();
  return values.map(value=>{
   if(!value||typeof value.id!=='string'||!['robot','asset'].includes(value.kind))throw Error('Invalid collision set member.');
   let selector;
   if(value.kind==='robot'){
    const model=robots.get(value.id);
    if(!model)throw Error('Collision set references a missing robot.');
    if(value.link!==undefined&&(!Number.isInteger(value.link)||value.link<0||value.link>model.joints.length))throw Error('Collision set references an invalid robot link.');
    selector={kind:'robot',id:value.id,...(value.link!==undefined?{link:value.link}:{})};
   }else{
    if(!study.geometry?.some(asset=>asset.id===value.id)||study.robot?.assetId===value.id)throw Error('Collision set references unavailable or robot-bound equipment. Select the robot instead.');
    if(value.path!==undefined&&(typeof value.path!=='string'||value.path.length>512||!/^0(?:\/\d+)*$/.test(value.path)))throw Error('Invalid collision component path.');
    selector={kind:'asset',id:value.id,...(value.path!==undefined?{path:value.path}:{})};
   }
   const key=selectorKey(selector);
   if(keys.has(key))throw Error('Duplicate collision group member.');
   keys.add(key);return selector;
  });
 };
 return input.map(set=>{
  if(!set||typeof set.id!=='string'||!set.id||set.id.length>80||ids.has(set.id))throw Error('Collision set IDs must be unique and nonempty.');
  if(typeof set.name!=='string'||!set.name.trim()||set.name.length>64||names.has(set.name.trim().toLowerCase()))throw Error('Collision set names must be unique and contain 1–64 characters.');
  if(typeof set.clearanceMm!=='number'||!Number.isFinite(set.clearanceMm)||set.clearanceMm<0||set.clearanceMm>1000)throw Error('Clearance threshold must be between 0 and 1000 mm.');
  if(typeof set.enabled!=='boolean'||typeof set.ignoreAdjacent!=='boolean')throw Error('Invalid collision set options.');
  ids.add(set.id);names.add(set.name.trim().toLowerCase());
  return {id:set.id,name:set.name.trim(),enabled:set.enabled,clearanceMm:set.clearanceMm,ignoreAdjacent:set.ignoreAdjacent,groupA:members(set.groupA),groupB:members(set.groupB)};
 });
}
export function collisionSetReference(study,kind,id){
 return study.collisionSets?.find(set=>[...set.groupA,...set.groupB].some(member=>member.kind===kind&&member.id===id));
}
export function remapCollisionSets(sets,robotIds,assetIds){
 return sets?.map(set=>({...set,id:crypto.randomUUID(),groupA:set.groupA.map(member=>remap(member)),groupB:set.groupB.map(member=>remap(member))}));
 function remap(member){return {...member,id:(member.kind==='robot'?robotIds:assetIds).get(member.id)??member.id};}
}
