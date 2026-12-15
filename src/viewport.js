import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { forward, matrixFromPose } from './robot.js';
import { GENERIC } from './models.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { parseGLB, fromBase64, listNodes } from './geometry.js';
import { libraryRobotModel, robotResource } from './library.js';
import { pointOnMesh } from './picking.js';
import { worldBodyMatrices } from './collision.js';
import { equipmentFrame, applyEquipmentJoints } from './equipment.js';
import { baseWorldMatrix, frameOptions, locationAssignment, toolArgument } from './frames.js';

const Z = new THREE.Vector3(0, 0, 1);
const Y = new THREE.Vector3(0, 1, 0);
const material = (color, metalness = 0.15, roughness = 0.55) => new THREE.MeshStandardMaterial({ color, metalness, roughness });
const robotMeshes = new Map();

function loadRobotMeshes(directory) {
  if (!robotMeshes.has(directory)) {
    const loader = new STLLoader();
    const meshes = Promise.all(Array.from({ length: 7 }, (_, index) => {
      const filename = index ? `link_${index}.stl` : 'base_link.stl';
      return loader.loadAsync(new URL(`${directory}/${filename}`, document.baseURI).href);
    })).catch(error => {
      robotMeshes.delete(directory);
      throw error;
    });
    robotMeshes.set(directory, meshes);
  }
  return robotMeshes.get(directory);
}

function visibleInScene(object) {
  for (let node = object; node; node = node.parent) {
    if (!node.visible) return false;
  }
  return true;
}

function pickEntity(object) {
  let link;
  for (let node = object; node; node = node.parent) {
    const { libraryRobotId, robotLink, assetId, assetPath, localRobotId } = node.userData;
    link ??= robotLink;
    if (libraryRobotId || localRobotId) return { kind: 'robot', id: libraryRobotId ?? localRobotId, link };
    if (assetId) return { kind: 'asset', id: assetId, path: assetPath ?? '' };
  }
}

function childPath(root, object) {
  const path = [];
  for (let node = object; node !== root; node = node.parent) path.unshift(node.parent.children.indexOf(node));
  return path.join('/');
}

export class Viewport {
  constructor(element, onPick) {
    this.element = element;
    this.model=GENERIC;this.assets=new Map();this.linkGroups=[];this.equipmentParents=new Map();
    this.onPick = onPick;
    this.pickLevel = 'component';
    this.pickIntent = 'point';
    this.pickRay = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#0d1117');
    this.scene.fog = new THREE.Fog('#0d1117', 6, 13);
    this.camera = new THREE.PerspectiveCamera(37, 1, 0.02, 40);
    this.camera.up.copy(Z);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor('#0d1117');
    element.prepend(this.renderer.domElement);
    this.renderer.domElement.setAttribute('aria-label', 'Interactive 3D robot workcell. Drag to orbit, right drag to pan, scroll to zoom.');
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.minDistance = 0.7;
    this.controls.maxDistance = 5000;
    this.controls.maxPolarAngle = Math.PI / 2 + 0.05;
    this.fit();
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x75869a, 2.6));
    const light = new THREE.DirectionalLight(0xfff9f0, 3.4);
    light.position.set(0.8, -2, 5);
    light.castShadow = true;
    light.shadow.mapSize.set(2048, 2048);
    Object.assign(light.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 0.1, far: 12 });
    light.shadow.normalBias = 0.015;
    this.scene.add(light);
    const fill = new THREE.DirectionalLight(0xc9e6ff, 1.1);
    fill.position.set(-2, 3, 2);
    this.scene.add(fill);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(100, 100), material('#1c2128', 0, 0.95));
    floor.position.z = -0.014;
    floor.receiveShadow = true;
    this.scene.add(floor);this.floor=floor;floor.visible=false;
    this.grid = new THREE.GridHelper(12, 60, '#54707e', '#40515d');
    this.grid.rotation.x = Math.PI / 2;
    this.grid.position.z = -0.009;
    this.grid.material.transparent = true;
    this.grid.material.opacity = 0.55;
    this.scene.add(this.grid);
    const world = new THREE.AxesHelper(0.28);
    world.position.set(-0.42, -0.44, 0.005);
    this.scene.add(world);
    this.robot = new THREE.Group();
    this.scene.add(this.robot);
    this.library = new THREE.Group();
    this.libraryRobots = new Map();
    this.robotGraphicsVisible = true;
    this.scene.add(this.library);
    this.station = new THREE.Group();
    this.scene.add(this.station);
    this.path = new THREE.Group();
    this.scene.add(this.path);
    this.markers = new THREE.Group();
    this.scene.add(this.markers);
    this.collisionHighlights=new THREE.Group();
    this.scene.add(this.collisionHighlights);
    this.baseFrames=new THREE.Group();
    this.baseFrames.visible=false;
    this.scene.add(this.baseFrames);
    this.baseHelpers=new Map();
    this.frameConstruction=new THREE.Group();this.scene.add(this.frameConstruction);
    this.framePickMode=false;
    this.previewPickMarker = this.createPickMarker('#00d8ff', 4);
    this.committedPickMarker = this.createPickMarker('#ff8c46', 3);
    this.orange = material('#ff5500', 0.28, 0.35);
    this.dark = material('#303d4e', 0.4, 0.4);
    this.silver = material('#a6b2c2', 0.7, 0.3);
    this.buildRobot();
    this.buildStation();
    this.tcpAxes = new THREE.AxesHelper(0.15);
    this.tcpAxes.matrixAutoUpdate = false;
    this.scene.add(this.tcpAxes);
    this.tcpDot = new THREE.Mesh(new THREE.SphereGeometry(0.012, 12, 12), new THREE.MeshBasicMaterial({ color: '#00d8ff' }));
    this.scene.add(this.tcpDot);
    const observer = new ResizeObserver(() => this.resize());
    observer.observe(element);
    this.resize();
    const canvas = this.renderer.domElement;
    let pointerStart;
    let rightStart;
    let panning;
    canvas.addEventListener('pointerdown', event => {
      pointerStart = event.button === 0 ? [event.clientX, event.clientY] : null;
      rightStart = event.button === 2 ? [event.clientX, event.clientY] : null;
      panning = false;
      this.clearPickPreview();
    });
    canvas.addEventListener('pointermove', event => {
      if (event.buttons) {
        if (rightStart && Math.hypot(event.clientX - rightStart[0], event.clientY - rightStart[1]) > 4) panning = true;
        if (pointerStart && Math.hypot(event.clientX - pointerStart[0], event.clientY - pointerStart[1]) > 4) pointerStart = null;
        return;
      }
      const hovered = this.pickAt(event, false, true);
      this.previewPick = hovered?.reference;
      this.setHighlight('hover', this.objectForPick(hovered));
      this.onPickPreview?.(this.previewPick);
    });
    canvas.addEventListener('pointerleave', () => this.clearPickPreview());
    canvas.addEventListener('pointercancel', () => {
      pointerStart = null;
      rightStart = null;
      this.clearPickPreview();
    });
    canvas.addEventListener('contextmenu', event => event.preventDefault());
    canvas.addEventListener('pointerup', event => {
      if (event.button === 2) {
        const start = rightStart;
        rightStart = null;
        if (start && !panning && Math.hypot(event.clientX - start[0], event.clientY - start[1]) <= 4) {
          const target = this.pickAt(event, true, true);
          if (target) this.onContextPick?.(target, event);
        }
        return;
      }
      const start = pointerStart;
      pointerStart = null;
      if (!start || event.button !== 0 || Math.hypot(event.clientX - start[0], event.clientY - start[1]) > 4) return;
      this.onPick(this.pickAt(event, true, true), event);
    });
  }

  pickAt(event, includeLocations = false, includeReference = false) {
    const box = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set((event.clientX - box.left) / box.width * 2 - 1, -(event.clientY - box.top) / box.height * 2 + 1);
    this.scene.updateMatrixWorld();
    this.camera.updateMatrixWorld();
    this.pickRay.setFromCamera(this.pointer, this.camera);
    if (includeLocations && this.markers.visible && !this.framePickMode) {
      const marker = this.pickRay.intersectObjects(this.markers.children).find(hit => hit.object.visible);
      if (marker) return marker.object.userData.location;
    }
    const roots = [
      ...[...this.assets.values()].filter(entry => entry.wrapper.visible).map(entry => entry.wrapper),
      ...[this.library, this.robot].filter(root => root.visible),
    ];
    for (const hit of this.pickRay.intersectObjects(roots, true)) {
      if (!hit.object.isMesh || !visibleInScene(hit.object)) continue;
      const entity = pickEntity(hit.object);
      if (!entity) continue;
      const component = this.pickLevel === 'component';
      const target = entity.kind === 'asset' ? { ...entity, path: component ? '' : entity.path }
        : { ...entity, link: component ? undefined : entity.link };
      if (includeReference) target.reference = this.referenceForPick(hit, entity, target, box);
      return target;
    }
    return null;
  }

  referenceForPick(hit, entity, target, box) {
    const intent = this.pickIntent;
    if (intent === 'origin') {
      const base = { ...target, link: 0 };
      const anchor = target.kind === 'robot' && target.link === undefined && this.objectForPick(base) ? base : target;
      // The base link carries placement for mesh robots. Imported components use their own origin.
      return { anchor: { ...anchor }, local: [0, 0, 0], intent, feature: 'origin' };
    }

    const anchor = { ...entity };
    let frame = this.objectForPick(anchor);
    if (anchor.kind === 'robot' && anchor.link === undefined && frame) {
      anchor.meshPath = childPath(frame, hit.object);
      frame = hit.object;
    }
    if (!frame) return;
    const { point, ...feature } = pointOnMesh(hit, intent, vertex => {
      const projected = vertex.clone().project(this.camera);
      return Math.hypot((projected.x - this.pointer.x) * box.width / 2, (projected.y - this.pointer.y) * box.height / 2);
    });
    return { anchor, local: frame.worldToLocal(point).toArray(), intent, ...feature };
  }

  pickReferenceObject(reference) {
    if (!reference?.anchor) return;
    const {anchor}=reference;
    let object=this.objectForPick(anchor);
    if(anchor.meshPath)for(const index of anchor.meshPath.split('/'))object=object?.children[Number(index)];
    return object;
  }

  pickWorldPoint(reference, visibleOnly = false) {
    const object=this.pickReferenceObject(reference);
    if(!object||(visibleOnly&&!visibleInScene(object)))return;
    return object.localToWorld(new THREE.Vector3(...reference.local));
  }

  captureFramePoint(reference) {
    const object=this.pickReferenceObject(reference);
    if(!object||!visibleInScene(object))throw Error('Pick a visible geometry point.');
    object.updateWorldMatrix(true,false);
    return {point:this.pickWorldPoint(reference).toArray(),matrix:object.matrixWorld.toArray()};
  }

  showFrameConstruction(points=[],world=null,size=.18) {
    this.clearGroup(this.frameConstruction);
    const colors=['#ffb14e','#ff5858','#58dc83'];
    points.forEach((point,index)=>{
      if(!point)return;
      const marker=new THREE.Mesh(new THREE.SphereGeometry(Math.max(.001,size*.035),12,8),new THREE.MeshBasicMaterial({color:colors[index],depthTest:false,depthWrite:false}));
      marker.position.fromArray(point);marker.renderOrder=7;marker.raycast=()=>{};
      this.frameConstruction.add(marker);
    });
    for(let index=1;index<points.length;index++){
      if(!points[0]||!points[index])continue;
      const geometry=new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...points[0]),new THREE.Vector3(...points[index])]);
      const line=new THREE.Line(geometry,new THREE.LineBasicMaterial({color:colors[index],depthTest:false,depthWrite:false}));
      line.renderOrder=6;line.raycast=()=>{};this.frameConstruction.add(line);
    }
    if(world){
      const axes=new THREE.AxesHelper(size);
      axes.matrixAutoUpdate=false;axes.matrix.copy(world);axes.matrixWorldNeedsUpdate=true;
      axes.material.depthTest=false;axes.material.depthWrite=false;axes.renderOrder=8;axes.raycast=()=>{};
      this.frameConstruction.add(axes);
    }
  }

  clearPickPreview() {
    this.previewPick = undefined;
    this.setHighlight('hover', null);
    this.onPickPreview?.();
  }

  createPickMarker(color, order) {
    const marker = new THREE.Mesh(new THREE.RingGeometry(0.64, 1, 24),
      new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, depthTest: false, depthWrite: false }));
    marker.visible = false;
    marker.renderOrder = order;
    this.scene.add(marker);
    return marker;
  }

  showPickMarker(marker, reference) {
    const point = this.pickWorldPoint(reference, true);
    marker.visible = Boolean(point);
    if (!point) return;
    const depth = -point.clone().applyMatrix4(this.camera.matrixWorldInverse).z;
    marker.visible = depth >= this.camera.near && depth <= this.camera.far;
    if (!marker.visible) return;
    marker.position.copy(point);
    marker.quaternion.copy(this.camera.quaternion);
    const size = this.camera.getViewSize(depth, new THREE.Vector2());
    marker.scale.setScalar(7 * size.y / Math.max(1, this.renderer.domElement.clientHeight));
  }


  mesh(geometry, mat, parent = this.robot) {
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  box(dimensions, position, mat, parent = this.station) {
    const box = this.mesh(new THREE.BoxGeometry(...dimensions), mat, parent);
    box.position.set(...position);
    return box;
  }

  buildRobot() {
    this.box([0.4, 0.36, 0.045], [0, 0, 0.0225], this.dark, this.robot);
    const base = this.mesh(new THREE.CylinderGeometry(0.155, 0.18, 0.27, 32), this.orange);
    base.rotation.x = Math.PI / 2;
    base.position.z = 0.18;
    this.jointHousings = Array.from({ length: 6 }, (_, i) => {
      const radius = [0.13, 0.125, 0.10, 0.075, 0.06, 0.045][i];
      const group = new THREE.Group();
      group.matrixAutoUpdate = false;
      this.robot.add(group);
      // Explicit mechanism axes: Z, Y, Y, X, Y, X.
      const axis = new THREE.Vector3(...[[0, 0, 1], [0, 1, 0], [0, 1, 0], [1, 0, 0], [0, 1, 0], [1, 0, 0]][i]);
      const housing = this.mesh(new THREE.CylinderGeometry(radius, radius, radius * 1.8, 28), i < 3 ? this.orange : this.silver, group);
      housing.quaternion.setFromUnitVectors(Y, axis);
      const cap = this.mesh(new THREE.CylinderGeometry(radius * 0.76, radius * 0.76, 0.013, 28), this.dark, group);
      cap.quaternion.copy(housing.quaternion);
      cap.position.copy(axis.multiplyScalar(radius * 0.95));
      return group;
    });
    this.links = Array.from({ length: 6 }, (_, i) => this.mesh(new THREE.CylinderGeometry(1, 1, 1, 16), i < 4 ? this.orange : this.silver));
    this.tool = new THREE.Group();
    this.tool.matrixAutoUpdate = false;
    this.robot.add(this.tool);
    this.toolShaft = this.mesh(new THREE.CylinderGeometry(0.023, 0.023, 1, 20), this.silver, this.tool);
    this.toolShaft.rotation.x = Math.PI / 2;
    this.toolPalm = this.box([0.1, 0.065, 0.04], [0, 0, 0], this.dark, this.tool);
    this.fingers = [-1, 1].map(sign => this.box([0.014, 0.045, 0.05], [sign * 0.034, 0, 0], this.silver, this.tool));
  }

  buildStation() {
    const frame = material('#c0cbd5', 0.65, 0.4);
    const top = material('#d8e0e6', 0.5, 0.5);
    this.box([0.72, 1.65, 0.065], [1.06, 0, 0.4475], top);
    for (const x of [0.77, 1.35]) for (const y of [-0.72, 0.72]) this.box([0.045, 0.045, 0.4], [x, y, 0.2], frame);
    for (const y of [-0.53, 0.53]) {
      const plate = this.box([0.23, 0.23, 0.012], [0.99, y, 0.486], material('#aab8c6'));
      plate.rotation.z = Math.PI / 6 * Math.sign(y);
    }
    this.box([0.10, 0.085, 0.055], [0.99, -0.526, 0.52], material('#31998f', 0.3, 0.35));
    const destination = this.box([0.105, 0.09, 0.004], [0.99, 0.526, 0.495], material('#61b6a9', 0, 0.8));
    destination.material.transparent = true;
    destination.material.opacity = 0.6;
  }

  update(joints, toolLength, showTCP = true) {
    this.lastJoints=[...joints];this.lastToolLength=toolLength;
    const fk=forward(joints,toolLength,this.model);
    if(this.model.id==='generic-6r-v1') {
    fk.frames.forEach((frame, i) => this.jointHousings[i].matrix.copy(frame.matrix));
    const points = [...fk.frames.map(f => f.origin), new THREE.Vector3().setFromMatrixPosition(fk.flange)];
    this.links.forEach((link, i) => {
      const direction = points[i + 1].clone().sub(points[i]);
      const radius = [0.105, 0.085, 0.065, 0.045, 0.036, 0.03][i];
      link.position.copy(points[i]).add(points[i + 1]).multiplyScalar(0.5);
      link.quaternion.setFromUnitVectors(Y, direction.clone().normalize());
      link.scale.set(radius, direction.length(), radius);
    });
    } else if(this.linkGroups.length) {
      this.poseRobotLinks(this.linkGroups, fk, this.model);
    }
    this.applyBindings(fk);
    this.tool.matrix.copy(fk.flange);
    // Named TCPs are coordinate definitions, not authored physical tool geometry.
    const length = typeof toolLength === 'number' ? toolLength / 1000 : 0;
    this.toolShaft.scale.y = Math.max(0.001, length - 0.04);
    this.toolShaft.position.z = Math.max(0, length - 0.04) / 2;
    this.toolPalm.position.z = Math.max(0, length - 0.045);
    this.fingers.forEach(finger => { finger.position.z = Math.max(0, length - 0.02); });
    this.tool.visible = length > 0 && ![...this.assets.values()].some(entry=>entry.asset.attachment?.robotId===this.robot.userData.localRobotId);
    if (showTCP) this.updateTCP(fk, joints.length > 0);
    this.refreshHighlights();
  }

  updateTCP(fk, visible) {
    this.tcpAxes.visible = this.tcpDot.visible = this.robotGraphicsVisible && visible;
    this.tcpAxes.matrix.copy(fk.tcp);
    this.tcpAxes.matrixWorldNeedsUpdate=true;
    this.tcpDot.position.copy(fk.position);
  }

  poseRobotLinks(groups, fk, model) {
    groups[0].matrix.fromArray(model.baseMatrix ?? new THREE.Matrix4().elements);
    groups[0].matrixWorldNeedsUpdate = true;
    fk.frames.forEach((frame, index) => {
      groups[index + 1].matrix.copy(frame.matrix);
      groups[index + 1].matrixWorldNeedsUpdate = true;
    });
  }

  addRobotLinks(parent, meshes) {
    return meshes.map((geometry, index) => {
      const link = new THREE.Group();
      link.matrixAutoUpdate = false;
      link.userData.robotLink = index;
      parent.add(link);
      this.mesh(geometry, index ? this.orange : this.dark, link);
      return link;
    });
  }

  async addLibraryRobot(instance, resource = robotResource(instance.resourceId, instance.resourceVersion)) {
    const meshes = await loadRobotMeshes(resource.meshDirectory);
    const root = new THREE.Group();
    root.userData.libraryRobotId = instance.id;
    const links = this.addRobotLinks(root, meshes);
    const model = libraryRobotModel(instance, resource);
    this.poseRobotLinks(links, forward(instance.currentJoints, instance.toolLength, model), model);
    root.visible = instance.visible;
    this.removeLibraryRobot(instance.id);
    this.library.add(root);
    this.libraryRobots.set(instance.id, { root, links, resource });
  }

  updateLibraryRobot(instance, showTCP = false, tool = instance.toolLength) {
    const entry = this.libraryRobots.get(instance.id);
    if (!entry) return;
    const model = libraryRobotModel(instance, entry.resource);
    const fk = forward(instance.currentJoints, tool, model);
    entry.root.visible = instance.visible;
    this.poseRobotLinks(entry.links, fk, model);
    if (showTCP) this.updateTCP(fk, instance.visible);
    this.refreshHighlights();
  }

  removeLibraryRobot(id) {
    const entry = this.libraryRobots.get(id);
    if (!entry) return;
    this.clearHighlightsUnder(entry.root);
    this.library.remove(entry.root);
    this.libraryRobots.delete(id);
  }

  showRobotGraphics(visible) {
    this.robotGraphicsVisible = visible;
    this.library.visible = visible;
    this.robot.visible = visible && (this.model.id === GENERIC.id || this.model.visual === 'kuka-kr60-ha');
    for(const entry of this.assets.values())if(entry.asset.attachment)this.placeEquipmentAsset(entry);
    this.refreshHighlights();
  }

  clearGroup(group) {
    for (const child of [...group.children]) {
      child.geometry?.dispose();
      child.material?.dispose();
      group.remove(child);
    }
  }

  setBaseFrames(robot, model, activeBaseId, visible=false) {
    this.baseFrames.visible=Boolean(robot&&visible);
    const frames=robot?frameOptions(robot,'base').filter(frame=>frame.id===activeBaseId||robot.frames?.bases.some(item=>item.id===frame.id)):[];
    const wanted=new Set(frames.map(frame=>frame.id));
    for(const [id,helper] of this.baseHelpers){
      if(!wanted.has(id)){
        this.baseFrames.remove(helper);helper.geometry.dispose();helper.material.dispose();this.baseHelpers.delete(id);
      }
    }
    for(const frame of frames){
      let helper=this.baseHelpers.get(frame.id);
      if(!helper){
        helper=new THREE.AxesHelper(.18);
        helper.matrixAutoUpdate=false;
        helper.material.depthTest=false;
        helper.renderOrder=3;
        this.baseFrames.add(helper);this.baseHelpers.set(frame.id,helper);
      }
      helper.matrix.copy(baseWorldMatrix(robot,model,frame.id));
      if(frame.id===activeBaseId)helper.matrix.scale(new THREE.Vector3(1.65,1.65,1.65));
      helper.matrixWorldNeedsUpdate=true;
    }
  }

  setPath(traces, targets, toolLength, selectedId, model = this.model, owner, robot, verificationStates) {
    const verificationColors={pass:'#52c78a',warning:'#f6c453',error:'#ff5865',incomplete:'#a2acb9'};
    this.clearGroup(this.path);
    this.clearGroup(this.markers);
    traces.forEach((points, i) => {
      const geometry = new THREE.BufferGeometry().setFromPoints(points);
      const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: verificationColors[verificationStates?.get(targets[i]?.id)] ?? (targets[i]?.motion === 'LIN' ? '#00d8ff' : '#8aa1b7'), transparent: true, opacity: 0.8 }));
      this.path.add(line);
    });
    targets.forEach(target => {
      const selected = selectedId instanceof Set ? selectedId.has(target.id) : target.id === selectedId;
      const marker = new THREE.Mesh(new THREE.SphereGeometry(selected ? 0.022 : 0.013, 12, 12), new THREE.MeshBasicMaterial({ color: verificationColors[verificationStates?.get(target.id)] ?? (selected ? '#ff5500' : '#00d8ff'), depthTest: false }));
      marker.position.copy(forward(target.joints, robot ? toolArgument(robot,locationAssignment(target).toolId) : toolLength, model).position);
      marker.userData.location = { kind: 'location', id: target.id, ...owner };
      marker.renderOrder = 2;
      this.markers.add(marker);
    });
  }

  showCollisionWitness(scene,joints,witnesses=[]){
    this.clearGroup(this.collisionHighlights);
    if(!scene||!witnesses.length)return;
    const matrices=worldBodyMatrices(scene,joints);
    const seen=new Set();
    for(const {a,b,overlap,triangles} of witnesses){
      if(triangles)for(const triangle of triangles){
        const points=[...triangle,triangle[0]].map(v=>new THREE.Vector3(...v));
        const outline=new THREE.Line(new THREE.BufferGeometry().setFromPoints(points),new THREE.LineBasicMaterial({color:overlap?'#ff5865':'#f6c453',depthTest:false}));
        outline.renderOrder=6;outline.raycast=()=>{};this.collisionHighlights.add(outline);
      }
      for(const index of [a,b]){
        if(seen.has(index)||!scene.bodies[index])continue;
        seen.add(index);
        const body=scene.bodies[index];
        const size=new THREE.Vector3(...body.max).sub(new THREE.Vector3(...body.min));
        const center=new THREE.Vector3(...body.max).add(new THREE.Vector3(...body.min)).multiplyScalar(.5);
        const geometry=new THREE.BoxGeometry(...size.toArray());
        const edges=new THREE.EdgesGeometry(geometry);geometry.dispose();
        const lines=new THREE.LineSegments(edges,new THREE.LineBasicMaterial({color:overlap?'#ff5865':'#f6c453',depthTest:false,transparent:true,opacity:.95}));
        lines.matrixAutoUpdate=false;
        lines.matrix.copy(matrices[index]).multiply(new THREE.Matrix4().makeTranslation(...center.toArray()));
        lines.matrixWorldNeedsUpdate=true;lines.renderOrder=5;lines.raycast=()=>{};
        this.collisionHighlights.add(lines);
      }
    }
  }

  showSweptEnvelope(sweep){
    if(!sweep?.boxes?.length)return;
    for(const box of sweep.boxes){
      const min=new THREE.Vector3(...box.min),max=new THREE.Vector3(...box.max);
      const size=max.clone().sub(min),center=min.clone().add(max).multiplyScalar(.5);
      const geometry=new THREE.BoxGeometry(...size.toArray());
      const edges=new THREE.EdgesGeometry(geometry);geometry.dispose();
      const outline=new THREE.LineSegments(edges,new THREE.LineBasicMaterial({color:'#39bcd3',depthTest:false,transparent:true,opacity:.62}));
      outline.position.copy(center);outline.renderOrder=4;outline.raycast=()=>{};
      this.collisionHighlights.add(outline);
    }
  }

  canFitSelection(target) {
    const object = this.objectForPick(target);
    return Boolean(object && visibleInScene(object));
  }

  fitSelection(target) {
    const object = this.objectForPick(target);
    if (!object || !visibleInScene(object)) return;
    object.updateWorldMatrix(true, false);
    const bounds = new THREE.Box3().setFromObject(object);
    if (bounds.isEmpty()) return;
    this.frameBounds(bounds, this.camera.position.clone().sub(this.controls.target));
  }

  fit(view = 'iso') {
    const bounds=new THREE.Box3();
    if(this.robot?.visible)bounds.expandByObject(this.robot);
    if (this.library?.visible) for (const group of this.library.children) if (group.visible) bounds.expandByObject(group);
    for(const entry of this.assets.values())if(entry.wrapper.visible)bounds.expandByObject(entry.wrapper);
    if(bounds.isEmpty())bounds.set(new THREE.Vector3(-.5,-.5,0),new THREE.Vector3(2,1,2));
    const directions={iso:[1.5,-2,1.3],top:[0,-.0001,1],front:[0,-1,.0001]};
    this.frameBounds(bounds, new THREE.Vector3(...directions[view]));
  }

  frameBounds(bounds, direction) {
    const center=bounds.getCenter(new THREE.Vector3());
    const size=bounds.getSize(new THREE.Vector3());
    const radius=Math.max(size.length()/2,.5);
    const distance=radius/Math.sin(THREE.MathUtils.degToRad(this.camera.fov/2))/Math.min(1,this.camera.aspect)*1.12;
    this.controls.target.copy(center);
    this.camera.position.copy(center).add(direction.normalize().multiplyScalar(distance));
    this.camera.near=Math.max(.001,distance/10000);this.camera.far=Math.max(40,distance*20);this.camera.updateProjectionMatrix();
    this.controls.update();
  }

  async setModel(model, instanceId) {
    this.clearHighlightsUnder(this.robot);
    this.robot.userData.localRobotId=instanceId;
    this.model=model;
    for(const child of [...this.robot.children])if(child!==this.tool){
      if (!this.linkGroups.includes(child)) child.traverse(o=>o.geometry?.dispose());
      this.robot.remove(child);
    }
    this.linkGroups=[];
    if(model.id==='generic-6r-v1') {
      this.tool.traverse(object => object.geometry?.dispose());
      this.robot.remove(this.tool);this.buildRobot();
    } else if(model.visual==='kuka-kr60-ha') {
      const meshes = await loadRobotMeshes(robotResource('kuka-kr60-ha', 1).meshDirectory);
      if (this.model !== model) return;
      this.linkGroups = this.addRobotLinks(this.robot, meshes);
    }
    this.showRobotGraphics(this.robotGraphicsVisible);
  }

  async addAsset(asset,scene) {
    if(this.assets.has(asset.id))return;
    scene=scene??await parseGLB(fromBase64(asset.base64));
    const wrapper=new THREE.Group();wrapper.name=asset.name;wrapper.add(scene);this.scene.add(wrapper);
    wrapper.updateMatrixWorld(true);
    const nodes=listNodes(scene);nodes.forEach(n=>{n.object.userData.assetId=asset.id;n.object.userData.assetPath=n.path;n.original=n.object.matrix.clone();});
    const entry={asset,wrapper,scene,nodes};this.assets.set(asset.id,entry);this.placeAsset(asset.id);return entry;
  }

  placement(asset) {
    const [x,y,z]=asset.position,[a,b,c]=asset.rotation;
    return matrixFromPose({x,y,z,a,b,c}).multiply(new THREE.Matrix4().makeRotationX(asset.upAxis==='Y'?Math.PI/2:0));
  }

  // All asset wrappers remain scene-level so existing component picking and
  // persisted mesh paths stay stable. Their matrices follow the flange.
  syncEquipment(parents) {
    this.equipmentParents=parents;
    for(const entry of this.assets.values())if(entry.asset.attachment){
      const parent=parents.get(entry.asset.attachment.robotId);
      const previous=entry.lastEquipmentParent;
      if(!previous||!parent||previous.visible!==parent.visible||!previous.flange.equals(parent.flange))this.placeEquipmentAsset(entry);
      entry.lastEquipmentParent=parent;
    }
    if(this.model.id==='generic-6r-v1'&&this.tool){
      const length=typeof this.lastToolLength==='number'?this.lastToolLength:0;
      this.tool.visible=length>0&&![...this.assets.values()].some(entry=>entry.asset.attachment?.robotId===this.robot.userData.localRobotId);
    }
    this.refreshHighlights();
  }

  placeEquipmentAsset(entry) {
    const {asset,wrapper}=entry;
    const parent=asset.attachment?this.equipmentParents.get(asset.attachment.robotId):null;
    const available=!asset.attachment||Boolean(parent?.flange);
    // During Study hydration the parent may not have loaded yet. Do not show
    // a flange-relative asset as if it were at its world origin.
    const frame=available?equipmentFrame(asset,parent?.flange):equipmentFrame({...asset,attachment:undefined});
    const unit={m:1,mm:.001,in:.0254}[asset.units];
    wrapper.matrixAutoUpdate=false;
    wrapper.matrix.copy(frame).multiply(new THREE.Matrix4().makeRotationX(asset.upAxis==='Y'?Math.PI/2:0)).scale(new THREE.Vector3(unit,unit,unit));
    wrapper.matrixWorldNeedsUpdate=true;
    wrapper.visible=asset.visible!==false&&available&&(!parent||(parent.visible!==false&&this.robotGraphicsVisible));
    entry.nodes.forEach(node=>{node.object.visible=!asset.hiddenNodes.includes(node.path);});
    entry.equipmentMissing=available?applyEquipmentJoints(entry,frame):['Robot flange unavailable'];
    wrapper.updateMatrixWorld(true);
  }

  placeAsset(id) {
    const entry=this.assets.get(id);if(!entry)return;
    this.placeEquipmentAsset(entry);
    if(this.lastJoints?.length===this.model.joints.length)this.applyBindings(forward(this.lastJoints,this.lastToolLength,this.model));
    this.refreshHighlights();
  }

  removeAsset(id) {
    const entry=this.assets.get(id);if(!entry)return;
    this.clearHighlightsUnder(entry.wrapper);
    entry.wrapper.traverse(o=>{o.geometry?.dispose();if(Array.isArray(o.material))o.material.forEach(m=>m.dispose());else o.material?.dispose();});
    this.scene.remove(entry.wrapper);this.assets.delete(id);
  }

  resetAssetPose(id) {
    const entry=this.assets.get(id);if(!entry)return;
    entry.nodes.forEach(n=>{n.object.matrix.copy(n.original);n.object.matrix.decompose(n.object.position,n.object.quaternion,n.object.scale);n.object.matrixAutoUpdate=true;});
    entry.wrapper.updateMatrixWorld(true);
  }

  bindModel(model) {
    const entry=this.assets.get(model.assetId);if(!entry)return;
    this.resetAssetPose(model.assetId);
    const inversePlacement=this.placement(entry.asset).invert();
    model.bindings=(model.bindings??[]).map(binding=>{
      const node=entry.nodes.find(n=>n.path===binding.path);if(!node)throw new Error('A bound component was not found.');
      return {...binding,reference:node.object.matrixWorld.clone().premultiply(inversePlacement).toArray()};
    });
  }

  applyBindings(fk) {
    const entry=this.assets.get(this.model.assetId);if(!entry||!this.model.bindings?.length)return;
    const rest=forward(this.model.home,0,this.model);
    const placement=this.placement(entry.asset);
    const bindings=[...this.model.bindings].sort((a,b)=>a.path.split('/').length-b.path.split('/').length);
    entry.wrapper.updateMatrixWorld(true);
    for(const binding of bindings) {
      const node=entry.nodes.find(n=>n.path===binding.path)?.object;if(!node)continue;
      const delta=placement.clone().invert().multiply(fk.frames[binding.joint].matrix).multiply(rest.frames[binding.joint].matrix.clone().invert()).multiply(placement);
      const wanted=placement.clone().multiply(delta).multiply(new THREE.Matrix4().fromArray(binding.reference));
      node.matrixAutoUpdate=false;
      node.matrix.copy(node.parent.matrixWorld.clone().invert().multiply(wanted));
      node.updateMatrixWorld(true);
    }
  }

  objectForPick(target) {
    if (target?.kind === 'asset') {
      const entry = this.assets.get(target.id);
      return target.path ? entry?.nodes.find(node => node.path === target.path)?.object : entry?.wrapper;
    }
    if (target?.kind !== 'robot') return null;
    if (target.id === this.robot.userData.localRobotId) return target.link === undefined ? this.robot : this.linkGroups[target.link];
    const entry = this.libraryRobots.get(target.id);
    return target.link === undefined ? entry?.root : entry?.links[target.link];
  }

  select(target) {
    this.clearPickPreview();
    this.setHighlight('selection', this.objectForPick(target));
  }

  setHighlight(kind, object) {
    const previous = this[kind];
    if (previous?.object === object) return;
    if (previous) {
      this.scene.remove(previous);
      previous.geometry.dispose();
      previous.material.dispose();
    }
    this[kind] = object ? new THREE.BoxHelper(object, kind === 'hover' ? '#00d8ff' : '#ff5500') : null;
    if (this[kind]) {
      this[kind].raycast = () => {};
      this.scene.add(this[kind]);
      this.refreshHighlights();
    }
  }

  clearHighlightsUnder(root) {
    for (const kind of ['selection', 'hover']) {
      for (let node = this[kind]?.object; node; node = node.parent) {
        if (node !== root) continue;
        this.setHighlight(kind, null);
        break;
      }
    }
  }

  refreshHighlights() {
    for (const highlight of [this.selection, this.hover]) {
      if (!highlight) continue;
      highlight.visible = visibleInScene(highlight.object) &&
        (highlight !== this.hover || highlight.object !== this.selection?.object);
      if (highlight.visible) highlight.update();
    }
  }

  resize() {
    const { width, height } = this.element.getBoundingClientRect();
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  render() {
    this.controls.update();
    this.camera.updateMatrixWorld();
    this.showPickMarker(this.committedPickMarker, this.committedPick);
    this.showPickMarker(this.previewPickMarker, this.previewPick);
    this.renderer.render(this.scene, this.camera);
  }
}
