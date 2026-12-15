import * as THREE from 'three';
import {pivotFrame,translationOf,translatePivot,rotatePivot,snapAmount,deltaForPivot} from './placement-model.js';
const axisVectors={x:new THREE.Vector3(1,0,0),y:new THREE.Vector3(0,1,0),z:new THREE.Vector3(0,0,1)};
const colors={x:0xf05b60,y:0x59d183,z:0x529bff,xy:0xe4d16a,yz:0x6cd9d9,xz:0xdd9dec};
// Scene-only helpers, deliberately excluded from the viewport's geometry roots.
export class PlacementGizmo{
 constructor(viewport,callbacks){
  this.viewport=viewport;this.callbacks=callbacks;this.canvas=viewport.renderer.domElement;
  this.root=new THREE.Group();this.root.visible=false;this.root.name='Placement manipulator';viewport.scene.add(this.root);
  this.preview=new THREE.Group();this.preview.name='Placement preview';viewport.scene.add(this.preview);
  this.material=new THREE.MeshBasicMaterial({color:0x44cfee,transparent:true,opacity:.22,depthTest:true,depthWrite:false,side:THREE.DoubleSide});
  this.ray=new THREE.Raycaster();this.handles=[];this.drag=null;this.mode='translate';this.frame=new THREE.Matrix4();this.entries=[];
  this.bind();this.build();viewport.placementUpdate=()=>this.update();
 }
 addHandle(geometry,axis,kind,position,quaternion,color,opacity=1){
  const m=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({color,transparent:opacity<1,opacity,depthTest:false,depthWrite:false,side:THREE.DoubleSide}));
  m.position.copy(position);if(quaternion)m.quaternion.copy(quaternion);
  m.renderOrder=30;m.userData.handle={axis,kind};this.root.add(m);this.handles.push(m);return m;
 }
 build(){
  for(const child of [...this.root.children]){child.geometry.dispose();child.material.dispose();this.root.remove(child);}
  this.handles=[];
  for(const [axis,v] of Object.entries(axisVectors)){
   const q=new THREE.Quaternion().setFromUnitVectors(axisVectors.y,v);
   if(this.mode==='translate'){
    this.addHandle(new THREE.CylinderGeometry(.018,.018,.76,10),axis,'axis',v.clone().multiplyScalar(.44),q,colors[axis]);
    this.addHandle(new THREE.ConeGeometry(.067,.19,16),axis,'axis',v.clone().multiplyScalar(.91),q,colors[axis]);
   }else{
    const ringQ=new THREE.Quaternion().setFromUnitVectors(axisVectors.z,v);
    this.addHandle(new THREE.TorusGeometry(.83,.025,8,64),axis,'rotate',new THREE.Vector3(),ringQ,colors[axis]);
   }
  }
  if(this.mode==='translate'&&this.planes){
   for(const plane of ['xy','yz','xz']){
    const normal=axisVectors[plane[0]].clone().cross(axisVectors[plane[1]]).normalize();
    const q=new THREE.Quaternion().setFromUnitVectors(axisVectors.z,normal);
    const pos=axisVectors[plane[0]].clone().add(axisVectors[plane[1]]).multiplyScalar(.27);
    this.addHandle(new THREE.PlaneGeometry(.24,.24),plane,'plane',pos,q,colors[plane],.58);
   }
  }
 }
 set(frame,mode,planes){
  if(this.mode!==mode||this.planes!==planes){this.mode=mode;this.planes=planes;this.build();}
  this.frame.copy(frame);this.root.visible=true;this.update();
 }
 update(){
  if(!this.root.visible)return;
  const camera=this.viewport.camera,rect=this.canvas.getBoundingClientRect(),p=translationOf(this.frame);
  const height=camera.isOrthographicCamera?(camera.top-camera.bottom)/camera.zoom:
   2*Math.max(.001,-p.clone().applyMatrix4(camera.matrixWorldInverse).z)*Math.tan(THREE.MathUtils.degToRad(camera.fov/2))/camera.zoom;
  const size=Math.max(.0001,height*88/Math.max(1,rect.height));
  this.root.position.copy(p);this.root.quaternion.setFromRotationMatrix(this.frame);this.root.scale.setScalar(size);this.root.updateMatrixWorld(true);
 }
 setPreview(entries){
  this.clearPreview();this.entries=entries;
  // Share immutable geometry buffers. Use a capped set of ghost meshes; large
  // selections instead show an accurate transformed world bounding box.
  let meshBudget=300,vertexBudget=600000;
  for(const entry of entries){
   const meshes=[];
   for(const object of entry.objects??[])object?.traverseVisible(mesh=>{if(mesh.isMesh&&this.viewport.meshDisplayed(mesh))meshes.push(mesh);});
   const group=new THREE.Group();group.matrixAutoUpdate=false;this.preview.add(group);
   entry.ghost=group;
   const vertices=meshes.reduce((n,m)=>n+(m.geometry.index?.count??m.geometry.attributes.position?.count??0),0);
   if(meshes.length<=meshBudget&&vertices<=vertexBudget){
    meshBudget-=meshes.length;vertexBudget-=vertices;
    for(const mesh of meshes){
     mesh.updateWorldMatrix(true,false);
     const ghost=new THREE.Mesh(mesh.geometry,this.material);ghost.matrixAutoUpdate=false;ghost.matrix.copy(mesh.matrixWorld);group.add(ghost);
    }
   }else if(entry.bounds&&!entry.bounds.isEmpty()){
    const box=entry.bounds,size=box.getSize(new THREE.Vector3()),center=box.getCenter(new THREE.Vector3());
    const geometry=new THREE.BoxGeometry(...size.toArray()),edges=new THREE.EdgesGeometry(geometry);geometry.dispose();
    const wire=new THREE.LineSegments(edges,new THREE.LineBasicMaterial({color:0x44cfee,depthTest:false}));wire.position.copy(center);wire.userData.owned=true;group.add(wire);
   }
   if(entry.location){
    const marker=new THREE.Mesh(new THREE.SphereGeometry(.025,12,8),this.material);marker.position.copy(translationOf(entry.world));marker.userData.ownedGeometry=true;group.add(marker);
   }
  }
 }
 previewDelta(delta){
  for(const entry of this.entries){entry.ghost.matrix.copy(delta);entry.ghost.matrixWorldNeedsUpdate=true;}
 }
 clearPreview(){
  for(const group of [...this.preview.children]){
   group.traverse(o=>{if(o.userData.owned){o.geometry?.dispose();o.material?.dispose();}if(o.userData.ownedGeometry)o.geometry?.dispose();});
   this.preview.remove(group);
  }
  this.entries=[];
 }
 rayFor(event){
  const rect=this.canvas.getBoundingClientRect();
  if(!rect.width||!rect.height)return null;
  const camera=this.viewport.camera;camera.updateMatrixWorld(true);
  this.ray.setFromCamera(new THREE.Vector2((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1),camera);
  return this.ray.ray.clone();
 }
 hit(event){
  if(!this.root.visible||!this.rayFor(event))return null;
  this.update();
  return this.ray.intersectObjects(this.handles,false)[0]?.object.userData.handle??null;
 }
 bind(){
  // Install after viewport navigation, but let its capture handler explicitly
  // yield to placement. OrbitControls never receives a claimed gesture.
  this.viewport.placementPointerDown=event=>this.down(event);
  this.viewport.placementPointerMove=event=>this.move(event);
  this.viewport.placementPointerUp=event=>this.up(event);
  this.viewport.placementPointerCancel=()=>this.cancelDrag();
  window.addEventListener('blur',()=>this.cancelDrag());
 }
 down(event){
  if(!this.root.visible||event.button!==0||!event.isPrimary)return false;
  if(this.callbacks.isSnapping()){
   event.preventDefault();event.stopImmediatePropagation();
   this.callbacks.snap(event);return true;
  }
  const hit=this.hit(event);if(!hit)return false;
  const origin=translationOf(this.frame),ray=this.rayFor(event),start=this.frame.clone(),kind=hit.kind;
  const axis=axisVectors[hit.axis[0]].clone().transformDirection(start);
  let normal;
  if(kind==='rotate')normal=axis.clone();
  else if(kind==='plane')normal=axis.clone().cross(axisVectors[hit.axis[1]].clone().transformDirection(start)).normalize();
  else normal=ray.direction.clone().addScaledVector(axis,-ray.direction.dot(axis)).normalize();
  event.preventDefault();event.stopImmediatePropagation();
  if(normal.lengthSq()<1e-10||Math.abs(normal.dot(ray.direction))<.025){this.callbacks.message('Choose a view where this handle is not edge-on.');return true;}
  const plane=new THREE.Plane().setFromNormalAndCoplanarPoint(normal,origin),point=ray.intersectPlane(plane,new THREE.Vector3());
  if(!point){this.callbacks.message('Choose a view where this handle is not edge-on.');return true;}
  this.drag={pointerId:event.pointerId,kind,axis,plane,point,origin,start};this.callbacks.begin();
  this.viewport.controls.enabled=false;
  try{this.canvas.setPointerCapture(event.pointerId);}catch{this.cancelDrag();}
  return true;
 }
 move(event){
  if(this.drag?.pointerId!==event.pointerId)return false;
  event.preventDefault();event.stopImmediatePropagation();
  const d=this.drag,ray=this.rayFor(event);if(!ray||Math.abs(ray.direction.dot(d.plane.normal))<.025)return true;
  const point=ray.intersectPlane(d.plane,new THREE.Vector3());if(!point)return true;
  let settings;try{settings=this.callbacks.settings();}catch(error){this.callbacks.message(error.message);return true;}let next;
  if(d.kind==='rotate'){
   const a=d.point.clone().sub(d.origin).normalize(),b=point.clone().sub(d.origin).normalize();
   const degrees=THREE.MathUtils.radToDeg(Math.atan2(d.axis.dot(a.clone().cross(b)),a.dot(b)));
   next=rotatePivot(d.start,d.axis,snapAmount(degrees,settings.angleStep,settings.snap));
  }else if(d.kind==='axis'){
   next=translatePivot(d.start,d.axis,snapAmount(point.sub(d.point).dot(d.axis)*1000,settings.linearStep,settings.snap));
  }else{
   const u=d.axis,v=d.plane.normal.clone().cross(u).normalize(),diff=point.sub(d.point);
   next=translatePivot(translatePivot(d.start,u,snapAmount(diff.dot(u)*1000,settings.linearStep,settings.snap)),v,snapAmount(diff.dot(v)*1000,settings.linearStep,settings.snap));
  }
  this.callbacks.preview(next,d.start);return true;
 }
 up(event){
  if(this.drag?.pointerId!==event.pointerId)return false;
  event.preventDefault();event.stopImmediatePropagation();this.release();this.callbacks.end();return true;
 }
 release(){
  const drag=this.drag;this.drag=null;this.viewport.controls.enabled=true;
  if(drag&&this.canvas.hasPointerCapture(drag.pointerId))try{this.canvas.releasePointerCapture(drag.pointerId);}catch{}
 }
 cancelDrag(){if(this.drag){const start=this.drag.start;this.release();this.callbacks.preview(start,start);this.callbacks.end();}}
 hide(){this.release();this.root.visible=false;this.clearPreview();}
}
