import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { forward } from './robot.js';

const Z = new THREE.Vector3(0, 0, 1);
const Y = new THREE.Vector3(0, 1, 0);
const material = (color, metalness = 0.15, roughness = 0.55) => new THREE.MeshStandardMaterial({ color, metalness, roughness });

export class Viewport {
  constructor(element, onSelect) {
    this.element = element;
    this.onSelect = onSelect;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#edf1f5');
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
    this.controls.maxDistance = 9;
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
    this.scene.add(floor);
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

  update(joints, toolLength) {
    const fk = forward(joints, toolLength);
    fk.frames.forEach((frame, i) => this.jointHousings[i].matrix.copy(frame.matrix));
    const points = [...fk.frames.map(f => f.origin), new THREE.Vector3().setFromMatrixPosition(fk.flange)];
    this.links.forEach((link, i) => {
      const direction = points[i + 1].clone().sub(points[i]);
      const radius = [0.105, 0.085, 0.065, 0.045, 0.036, 0.03][i];
      link.position.copy(points[i]).add(points[i + 1]).multiplyScalar(0.5);
      link.quaternion.setFromUnitVectors(Y, direction.clone().normalize());
      link.scale.set(radius, direction.length(), radius);
    });
    this.tool.matrix.copy(fk.flange);
    const length = toolLength / 1000;
    this.toolShaft.scale.y = Math.max(0.001, length - 0.04);
    this.toolShaft.position.z = Math.max(0, length - 0.04) / 2;
    this.toolPalm.position.z = Math.max(0, length - 0.045);
    this.fingers.forEach(finger => { finger.position.z = Math.max(0, length - 0.02); });
    this.tool.visible = length > 0;
    this.tcpAxes.matrix.copy(fk.tcp);
    this.tcpDot.position.copy(fk.position);
  }

  clearGroup(group) {
    for (const child of [...group.children]) {
      child.geometry?.dispose();
      child.material?.dispose();
      group.remove(child);
    }
  }

  setPath(traces, targets, toolLength, selectedId) {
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
      marker.position.copy(forward(target.joints, toolLength).position);
      marker.userData.targetId = target.id;
      marker.renderOrder = 2;
      this.markers.add(marker);
    });
  }

  fit(view = 'iso') {
    this.controls.target.set(0.6, 0, 0.57);
    const positions = { iso: [2.7, -3.6, 2.8], top: [0.6, -0.01, 5.3], front: [0.6, -4.9, 0.8] };
    this.camera.position.set(...positions[view]);
    this.controls.update();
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
