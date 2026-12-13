import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { forward, matrixFromPose } from './robot.js';
import { GENERIC } from './models.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { parseGLB, fromBase64, listNodes } from './geometry.js';
import { libraryRobotModel, robotResource } from './library.js';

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

export class Viewport {
  constructor(element, onSelect) {
    this.element = element;
    this.model=GENERIC;this.assets=new Map();this.linkGroups=[];this.onObjectSelect=()=>{};
    this.onSelect = onSelect;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#ffffff');
    this.scene.fog = new THREE.Fog('#edf1f5', 6, 13);
    this.camera = new THREE.PerspectiveCamera(37, 1, 0.02, 40);
    this.camera.up.copy(Z);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor('#edf1f5');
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
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(100, 100), material('#e7edf2', 0, 0.95));
    floor.position.z = -0.014;
    floor.receiveShadow = true;
    this.scene.add(floor);this.floor=floor;floor.visible=false;
    this.grid = new THREE.GridHelper(12, 60, '#b4c3d2', '#d4dde5');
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
    this.libraryGeometry = new Map();
    this.robotGraphicsVisible = true;
    this.onRobotSelect = () => {};
    this.scene.add(this.library);
    this.station = new THREE.Group();
    this.scene.add(this.station);
    this.path = new THREE.Group();
    this.scene.add(this.path);
    this.markers = new THREE.Group();
    this.scene.add(this.markers);
    this.orange = material('#ed7c31', 0.28, 0.35);
    this.dark = material('#303d4e', 0.4, 0.4);
    this.silver = material('#a6b2c2', 0.7, 0.3);
    this.buildRobot();
    this.buildStation();
    this.tcpAxes = new THREE.AxesHelper(0.15);
    this.tcpAxes.matrixAutoUpdate = false;
    this.scene.add(this.tcpAxes);
    this.tcpDot = new THREE.Mesh(new THREE.SphereGeometry(0.012, 12, 12), new THREE.MeshBasicMaterial({ color: '#0c978e' }));
    this.scene.add(this.tcpDot);
    const observer = new ResizeObserver(() => this.resize());
    observer.observe(element);
    this.resize();
    let pointerStart;
    this.renderer.domElement.addEventListener('pointerdown', e => { pointerStart = [e.clientX, e.clientY]; });
    this.renderer.domElement.addEventListener('pointerup', e => {
      if (!pointerStart || Math.hypot(e.clientX - pointerStart[0], e.clientY - pointerStart[1]) > 4) return;
      const box = this.renderer.domElement.getBoundingClientRect();
      const pointer = new THREE.Vector2((e.clientX - box.left) / box.width * 2 - 1, -(e.clientY - box.top) / box.height * 2 + 1);
      const ray = new THREE.Raycaster();
      ray.setFromCamera(pointer, this.camera);
      const hit = ray.intersectObjects(this.markers.children)[0];
      if (hit) this.onSelect(hit.object.userData.targetId);
      else {
        const assets = [...this.assets.values()].filter(entry => entry.asset.visible).map(entry => entry.wrapper);
        const robots = this.library.visible ? this.library.children.filter(group => group.visible) : [];
        const hit = ray.intersectObjects([...assets, ...robots], true).find(entry => entry.object.isMesh && entry.object.visible);
        if (hit) {
          let node = hit.object;
          while (node && !node.userData.assetPath && !node.userData.libraryRobotId) node = node.parent;
          if (node?.userData.libraryRobotId) this.onRobotSelect(node.userData.libraryRobotId);
          else if (node) this.onObjectSelect(node.userData.assetId, node.userData.assetPath);
        }
      }
    });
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
    const length = toolLength / 1000;
    this.toolShaft.scale.y = Math.max(0.001, length - 0.04);
    this.toolShaft.position.z = Math.max(0, length - 0.04) / 2;
    this.toolPalm.position.z = Math.max(0, length - 0.045);
    this.fingers.forEach(finger => { finger.position.z = Math.max(0, length - 0.02); });
    this.tool.visible = length > 0;
    if (showTCP) this.updateTCP(fk, joints.length > 0);
  }

  updateTCP(fk, visible) {
    this.tcpAxes.visible = this.tcpDot.visible = this.robotGraphicsVisible && visible;
    this.tcpAxes.matrix.copy(fk.tcp);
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
      parent.add(link);
      this.mesh(geometry, index ? this.orange : this.dark, link);
      return link;
    });
  }

  async addLibraryRobot(instance, resource = robotResource(instance.resourceId, instance.resourceVersion), loadAsset) {
    const root = new THREE.Group();
    root.userData.libraryRobotId = instance.id;
    let entry;
    if (resource.asset) {
      const { assetRef, units } = resource.asset;
      if (!this.libraryGeometry.has(assetRef)) {
        const source = { users: 0, scene: loadAsset(resource.asset).then(data => parseGLB(fromBase64(data))).catch(error => {
          this.libraryGeometry.delete(assetRef);
          throw error;
        }) };
        this.libraryGeometry.set(assetRef, source);
      }
      const source = this.libraryGeometry.get(assetRef);
      const scene = (await source.scene).clone();
      source.users++;
      root.matrixAutoUpdate = false;
      const scale = { m: 1, mm: .001, in: .0254 }[units];
      scene.scale.multiplyScalar(scale);
      root.add(scene);
      entry = { root, resource, nodes: listNodes(scene), source };
    } else {
      const meshes = await loadRobotMeshes(resource.meshDirectory);
      entry = { root, resource, links: this.addRobotLinks(root, meshes) };
    }
    this.library.add(root);
    this.libraryRobots.set(instance.id, entry);
    try {
      this.updateLibraryRobot(instance);
    } catch (error) {
      this.removeLibraryRobot(instance.id);
      throw error;
    }
  }

  updateLibraryRobot(instance, showTCP = false) {
    const entry = this.libraryRobots.get(instance.id);
    if (!entry) return;
    const model = libraryRobotModel(instance, entry.resource);
    const fk = forward(instance.currentJoints, instance.toolLength, model);
    entry.root.visible = instance.visible;
    if (entry.nodes) {
      const placement = new THREE.Matrix4().fromArray(model.baseMatrix);
      entry.root.matrix.copy(placement);
      entry.root.updateMatrixWorld(true);
      this.poseBoundComponents(entry.nodes, model, fk, placement);
    } else {
      this.poseRobotLinks(entry.links, fk, model);
    }
    if (showTCP) this.updateTCP(fk, instance.visible && Boolean(model.joints.length));
    this.selection?.update();
  }

  removeLibraryRobot(id) {
    const entry = this.libraryRobots.get(id);
    if (!entry) return;
    if (this.selection?.object === entry.root) this.highlight(null);
    this.library.remove(entry.root);
    this.libraryRobots.delete(id);
    if (entry.source && --entry.source.users === 0) {
      this.libraryGeometry.delete(entry.resource.asset.assetRef);
      entry.root.traverse(object => {
        object.geometry?.dispose();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        materials.forEach(material => material?.dispose());
      });
    }
  }

  showRobotGraphics(visible) {
    this.robotGraphicsVisible = visible;
    this.library.visible = visible;
    this.robot.visible = visible && (this.model.id === GENERIC.id || this.model.visual === 'kuka-kr60-ha');
    if (this.selection?.object.userData.libraryRobotId) this.selection.visible = visible && this.selection.object.visible;
  }

  clearGroup(group) {
    for (const child of [...group.children]) {
      child.geometry?.dispose();
      child.material?.dispose();
      group.remove(child);
    }
  }

  setPath(traces, targets, toolLength, selectedId, model = this.model) {
    this.clearGroup(this.path);
    this.clearGroup(this.markers);
    traces.forEach((points, i) => {
      const geometry = new THREE.BufferGeometry().setFromPoints(points);
      const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: targets[i]?.motion === 'LIN' ? '#168e8a' : '#6e92af', transparent: true, opacity: 0.8 }));
      this.path.add(line);
    });
    targets.forEach(target => {
      const selected = target.id === selectedId;
      const marker = new THREE.Mesh(new THREE.SphereGeometry(selected ? 0.022 : 0.013, 12, 12), new THREE.MeshBasicMaterial({ color: selected ? '#e67b32' : '#0c8d88', depthTest: false }));
      marker.position.copy(forward(target.joints, toolLength, model).position);
      marker.userData.targetId = target.id;
      marker.renderOrder = 2;
      this.markers.add(marker);
    });
  }

  fit(view = 'iso') {
    const bounds=new THREE.Box3();
    if(this.robot?.visible)bounds.expandByObject(this.robot);
    if (this.library?.visible) for (const group of this.library.children) if (group.visible) bounds.expandByObject(group);
    for(const entry of this.assets.values())if(entry.asset.visible)bounds.expandByObject(entry.wrapper);
    if(bounds.isEmpty())bounds.set(new THREE.Vector3(-.5,-.5,0),new THREE.Vector3(2,1,2));
    const center=bounds.getCenter(new THREE.Vector3());
    const size=bounds.getSize(new THREE.Vector3());
    const radius=Math.max(size.length()/2,.5);
    const distance=radius/Math.sin(THREE.MathUtils.degToRad(this.camera.fov/2))/Math.min(1,this.camera.aspect)*1.12;
    this.controls.target.copy(center);
    const directions={iso:[1.5,-2,1.3],top:[0,-.0001,1],front:[0,-1,.0001]};
    this.camera.position.copy(center).add(new THREE.Vector3(...directions[view]).normalize().multiplyScalar(distance));
    this.camera.near=Math.max(.001,distance/10000);this.camera.far=Math.max(40,distance*20);this.camera.updateProjectionMatrix();
    this.controls.update();
  }

  async setModel(model) {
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
    const nodes=listNodes(scene);nodes.forEach(n=>{n.object.userData.assetId=asset.id;n.object.userData.assetPath=n.path;n.original=n.object.matrix.clone();});
    const entry={asset,wrapper,scene,nodes};this.assets.set(asset.id,entry);this.placeAsset(asset.id);return entry;
  }

  placement(asset) {
    const [x,y,z]=asset.position,[a,b,c]=asset.rotation;
    return matrixFromPose({x,y,z,a,b,c}).multiply(new THREE.Matrix4().makeRotationX(asset.upAxis==='Y'?Math.PI/2:0));
  }

  placeAsset(id) {
    const entry=this.assets.get(id);if(!entry)return;
    const {asset,wrapper}=entry;wrapper.matrixAutoUpdate=false;
    const unit={m:1,mm:.001,in:.0254}[asset.units];
    wrapper.matrix.copy(this.placement(asset)).scale(new THREE.Vector3(unit,unit,unit));
    wrapper.visible=asset.visible;
    entry.nodes.forEach(n=>{n.object.visible=!asset.hiddenNodes.includes(n.path);});
    wrapper.updateMatrixWorld(true);
    if(this.lastJoints?.length===this.model.joints.length)this.applyBindings(forward(this.lastJoints,this.lastToolLength,this.model));
  }

  removeAsset(id) {
    const entry=this.assets.get(id);if(!entry)return;
    entry.wrapper.traverse(o=>{o.geometry?.dispose();if(Array.isArray(o.material))o.material.forEach(m=>m.dispose());else o.material?.dispose();});
    this.scene.remove(entry.wrapper);this.assets.delete(id);
    if(this.selection){this.scene.remove(this.selection);this.selection=null;}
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
    const entry=this.assets.get(this.model.assetId);if(!entry)return;
    entry.wrapper.updateMatrixWorld(true);
    this.poseBoundComponents(entry.nodes,this.model,fk,this.placement(entry.asset));
    this.selection?.update();
  }

  poseBoundComponents(nodes,model,fk,placement) {
    if(!model.bindings?.length)return;
    const rest=forward(model.home,0,model);
    const bindings=[...model.bindings].sort((a,b)=>a.path.split('/').length-b.path.split('/').length);
    for(const binding of bindings) {
      const node=nodes.find(n=>n.path===binding.path)?.object;if(!node)continue;
      const wanted=fk.frames[binding.joint].matrix.clone().multiply(rest.frames[binding.joint].matrix.clone().invert())
        .multiply(placement).multiply(new THREE.Matrix4().fromArray(binding.reference));
      node.matrixAutoUpdate=false;
      node.matrix.copy(node.parent.matrixWorld.clone().invert().multiply(wanted));
      node.updateMatrixWorld(true);
    }
  }

  selectObject(id,path) {
    const entry=this.assets.get(id);const object=path?entry?.nodes.find(n=>n.path===path)?.object:entry?.wrapper;
    this.highlight(object);
  }

  selectLibraryRobot(id) {
    this.highlight(this.libraryRobots.get(id)?.root);
    if (this.selection) this.selection.visible = this.library.visible && this.selection.object.visible;
  }

  highlight(object) {
    if(this.selection){this.scene.remove(this.selection);this.selection.geometry.dispose();this.selection.material.dispose();this.selection=null;}
    if(object){this.selection=new THREE.BoxHelper(object,'#eca630');this.scene.add(this.selection);}
  }

  resize() {
    const { width, height } = this.element.getBoundingClientRect();
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  render() {
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
