import {Matrix4} from 'three';
import {forward} from './robot.js';
import {COLLISION_LIMITS} from './collision.js';
import {readMeshGeometry} from './mesh-bvh.js';

// Capture immutable, shared triangle buffers and link-relative transforms. Never
// change scene visibility, materials, joint poses, or Study documents.
export function captureCollisionScene(viewport,study,activeId,models){
 const scene={model:models.get(activeId)??null,bodies:[],meshes:[],parents:{},issues:[],truncated:false};
 if(!viewport)throw Error('The Graphic Viewer is unavailable; mesh coverage cannot be checked.');
 viewport.scene.updateMatrixWorld(true);
 const robots=[...(study.mechanismId?[{...study,id:study.mechanismId,name:study.robot.name}]:[]),...(study.libraryRobots??[])];
 const inverseLinks=new Map(),meshIndices=new Map();
 let triangles=0,vertices=0;
 function warn(owner,message){scene.issues.push({...owner,message});}
 function push(mesh,owner,linkInverse){
  if(!mesh.isMesh)return;
  if(scene.bodies.length>=COLLISION_LIMITS.maxBodies){scene.truncated=true;return;}
  if(mesh.isInstancedMesh||mesh.isSkinnedMesh||mesh.morphTargetInfluences?.some(value=>value!==0)){
   warn(owner,'Unsupported instanced, skinned or deformed mesh: '+owner.label+'.');return;
  }
  const geometry=mesh.geometry;
  if(!geometry?.attributes?.position?.count){warn(owner,'No mesh vertices: '+owner.label+'.');return;}
  let meshIndex=meshIndices.get(geometry);
  if(meshIndex===undefined){
   try{
    const data=readMeshGeometry(geometry,{maxTriangles:COLLISION_LIMITS.maxTriangles-triangles,maxVertices:COLLISION_LIMITS.maxVertices-vertices});
    triangles+=data.triangleCount;vertices+=data.positions.length/3;
    meshIndex=scene.meshes.length;scene.meshes.push(data);meshIndices.set(geometry,meshIndex);
   }catch(error){warn(owner,error.message+' '+owner.label+'.');return;}
  }
  const data=scene.meshes[meshIndex];
  const transform=mesh.matrixWorld.clone();
  if(linkInverse)transform.premultiply(linkInverse);
  if(!transform.elements.every(Number.isFinite)){warn(owner,'Invalid mesh transform: '+owner.label+'.');return;}
  scene.bodies.push({...owner,dynamic:Boolean(linkInverse),meshIndex,min:data.min,max:data.max,transform:transform.toArray()});
 }
 for(const robot of robots){
  const model=models.get(robot.id);
  if(!model){warn({kind:'robot',ownerId:robot.id},'Robot definition unavailable: '+robot.name+'.');continue;}
  const fk=forward(robot.currentJoints,0,model);
  const linkMatrices=[model.baseMatrix?new Matrix4().fromArray(model.baseMatrix):new Matrix4(),...fk.frames.map(frame=>frame.matrix)];
  const inverse=linkMatrices.map(matrix=>matrix.clone().invert());
  inverseLinks.set(robot.id,inverse);
  scene.parents[robot.id]=[null,...model.joints.map((joint,i)=>(joint.parent??i-1)+1)];
  const owner=link=>({kind:'robot',ownerId:robot.id,link,label:robot.name+' / '+(link===0?'Base':model.joints[link-1]?.name??'Link '+link)});
  const capture=(object,link)=>{
   if(!object){warn(owner(link),'Missing collision mesh for '+owner(link).label+'.');return;}
   const count=scene.bodies.length;
   object.traverse(mesh=>push(mesh,owner(link),robot.id===activeId?inverse[link]:null));
   if(scene.bodies.length===count)warn(owner(link),'No supported collision mesh for '+owner(link).label+'.');
  };
  if(robot.id===study.mechanismId&&model.assetId){
   const entry=viewport.assets.get(model.assetId);
   if(!entry){warn({kind:'robot',ownerId:robot.id},'Robot-bound imported geometry is unavailable: '+robot.name+'.');continue;}
   const bindings=[...(model.bindings??[])].sort((a,b)=>b.path.length-a.path.length);
   for(const node of entry.nodes){
    if(!node.object.isMesh)continue;
    const binding=bindings.find(b=>node.path===b.path||node.path.startsWith(b.path+'/'));
    const link=binding?binding.joint+1:0;
    push(node.object,{...owner(link),label:owner(link).label+' / '+node.name},robot.id===activeId?inverse[link]:null);
   }
   for(let link=1;link<=model.joints.length;link++)if(!scene.bodies.some(body=>body.ownerId===robot.id&&body.link===link))warn(owner(link),'No bound mesh for '+owner(link).label+'.');
  }else if(robot.id===study.mechanismId&&model.id==='generic-6r-v1'){
   const excluded=new Set([...viewport.jointHousings,...viewport.links,viewport.tool]);
   const base=viewport.robot.children.filter(child=>!excluded.has(child));
   base.forEach(child=>capture(child,0));
   for(let link=1;link<=model.joints.length;link++){
    capture(viewport.jointHousings[link-1],link);capture(viewport.links[link-1],link);
   }
  }else{
   const links=robot.id===study.mechanismId?viewport.linkGroups:viewport.libraryRobots.get(robot.id)?.links;
   for(let link=0;link<=model.joints.length;link++)capture(links?.[link],link);
  }
 }
 for(const asset of study.geometry??[]){
  if(study.robot?.assetId===asset.id)continue;
  const entry=viewport.assets.get(asset.id),owner={kind:'asset',ownerId:asset.id,label:asset.name};
  const parent=asset.attachment?.robotId,model=parent&&models.get(parent);
  if(parent){owner.robotId=parent;owner.link=model?(model.flangeParent??model.joints.length-1)+1:undefined;}
  if(parent&&!model){warn(owner,'Attached robot model unavailable: '+asset.name+'.');continue;}
  if(!entry){warn(owner,'Imported geometry unavailable: '+asset.name+'.');continue;}
  if(entry.equipmentMissing?.length)warn(owner,'Missing equipment component bindings: '+entry.equipmentMissing.join(', ')+'.');
  const inverse=parent===activeId?inverseLinks.get(parent)?.[owner.link]:null;
  if(parent===activeId&&!inverse){warn(owner,'Attached robot link unavailable: '+asset.name+'.');continue;}
  const count=scene.bodies.length;
  for(const node of entry.nodes)push(node.object,{...owner,path:node.path,label:asset.name+' / '+node.name},inverse);
  if(scene.bodies.length===count)warn(owner,'No supported collision mesh: '+asset.name+'.');
 }
 return scene;
}
