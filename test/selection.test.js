import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Viewport } from '../src/viewport.js';

function selectionScene() {
  const viewport = Object.create(Viewport.prototype);
  viewport.scene = new THREE.Scene();
  viewport.camera = new THREE.OrthographicCamera(-4, 4, 3, -3, 0.1, 20);
  viewport.camera.position.z = 10;
  viewport.pointer = new THREE.Vector2();
  viewport.pickRay = new THREE.Raycaster();
  viewport.renderer = { domElement: { getBoundingClientRect: () => ({
    left: 0, top: 0, width: 800, height: 600,
  }) } };
  viewport.library = new THREE.Group();
  viewport.robot = new THREE.Group();
  viewport.markers = new THREE.Group();
  viewport.scene.add(viewport.library, viewport.robot, viewport.markers);
  viewport.assets = new Map();
  viewport.libraryRobots = new Map();

  // Both instances share the mesh geometry, as the real library robots do.
  const geometry = new THREE.BoxGeometry(0.8, 0.8, 0.8);
  for (const [id, x] of [['left', -2], ['right', 2]]) {
    const root = new THREE.Group();
    root.userData.libraryRobotId = id;
    root.position.x = x;
    viewport.library.add(root);
    const links = [0, 1].map(index => {
      const link = new THREE.Group();
      link.userData.robotLink = index;
      link.position.y = index + 0.5;
      link.add(new THREE.Mesh(geometry));
      root.add(link);
      return link;
    });
    viewport.libraryRobots.set(id, { root, links });
  }
  return viewport;
}

test('viewport rays distinguish two robot instances, their links, and empty space', () => {
  const viewport = selectionScene();
  const left = { clientX: 200, clientY: 150 };
  const right = { clientX: 600, clientY: 150 };

  viewport.pickLevel = 'component';
  assert.deepEqual(viewport.pickAt(left), { kind: 'robot', id: 'left', link: undefined });
  viewport.pickLevel = 'link';
  assert.deepEqual(viewport.pickAt(right), { kind: 'robot', id: 'right', link: 1 });
  assert.equal(viewport.pickAt({ clientX: 400, clientY: 150 }), null);

  viewport.libraryRobots.get('right').root.visible = false;
  assert.equal(viewport.pickAt(right), null);
  viewport.library.visible = false;
  assert.equal(viewport.pickAt(left), null);
});

test('hover and committed highlights remain independent across shared meshes', () => {
  const viewport = selectionScene();
  viewport.select({ kind: 'robot', id: 'left', link: 1 });
  const committed = viewport.selection;
  const leftEntry = viewport.libraryRobots.get('left');
  const rightRoot = viewport.libraryRobots.get('right').root;
  assert.equal(committed.object, leftEntry.links[1]);

  viewport.setHighlight('hover', rightRoot);
  assert.equal(viewport.selection, committed);
  assert.equal(viewport.hover.object, rightRoot);
  assert.ok(viewport.hover.visible);
  assert.notEqual(viewport.hover.material.color.getHex(), committed.material.color.getHex());

  viewport.clearHighlightsUnder(rightRoot);
  assert.equal(viewport.hover, null);
  assert.equal(viewport.selection, committed);
  leftEntry.root.visible = false;
  viewport.refreshHighlights();
  assert.equal(committed.visible, false);
  viewport.select(null);
  assert.equal(viewport.selection, null);
  assert.ok(!viewport.scene.children.includes(committed));
});

test('Fit selection frames the chosen robot link from the current view and skips hidden robots', () => {
  const viewport = selectionScene();
  viewport.camera = new THREE.PerspectiveCamera(40, 1.4, 0.1, 100);
  const direction = new THREE.Vector3(1, -2, 3).normalize();
  viewport.camera.position.copy(direction).multiplyScalar(8);
  viewport.controls = { target: new THREE.Vector3(), update() {} };
  const link = { kind: 'robot', id: 'right', link: 1 };

  assert.ok(viewport.canFitSelection(link));
  viewport.fitSelection(link);
  assert.deepEqual(viewport.controls.target.toArray(), [2, 1.5, 0]);
  assert.ok(viewport.camera.position.clone().sub(viewport.controls.target).normalize().distanceTo(direction) < 1e-8);

  viewport.libraryRobots.get('left').root.visible = false;
  const hidden = { kind: 'robot', id: 'left' };
  assert.equal(viewport.canFitSelection(hidden), false);
  viewport.fitSelection(hidden);
  assert.deepEqual(viewport.controls.target.toArray(), [2, 1.5, 0]);
});

test('Pick Level controls ownership while Pick Intent controls the point', () => {
  const viewport = selectionScene();
  const nearCorner = { clientX: 632, clientY: 114 };
  const pick = (level, intent) => {
    viewport.pickLevel = level;
    viewport.pickIntent = intent;
    return viewport.pickAt(nearCorner, false, true);
  };
  const distance = (a, b) => viewport.pickWorldPoint(a).distanceTo(viewport.pickWorldPoint(b));
  const component = pick('component', 'point');
  const entity = pick('entity', 'point');
  assert.equal(component.link, undefined);
  assert.equal(entity.link, 1);
  assert.equal(component.reference.anchor.link, 1);
  assert.deepEqual(component.reference, entity.reference);
  assert.equal(component.reference.feature, 'triangle');

  const snap = pick('component', 'snap');
  assert.equal(snap.reference.feature, 'mesh-vertex');
  assert.ok(distance(snap.reference, component.reference) > 0.04);
  const edge = pick('component', 'edge');
  assert.equal(edge.reference.feature, 'mesh-edge');
  assert.ok(distance(edge.reference, component.reference) > 0.02);

  const componentOrigin = pick('component', 'origin').reference;
  const entityOrigin = pick('entity', 'origin').reference;
  assert.deepEqual(viewport.pickWorldPoint(componentOrigin).toArray(), [2, 0.5, 0]);
  assert.deepEqual(viewport.pickWorldPoint(entityOrigin).toArray(), [2, 1.5, 0]);

  const before = viewport.pickWorldPoint(entity.reference);
  const right = viewport.libraryRobots.get('right');
  right.root.position.x += 3;
  right.links[1].position.y += 2;
  assert.deepEqual(viewport.pickWorldPoint(entity.reference).sub(before).toArray().map(n => Math.round(n)), [3, 2, 0]);
  right.root.visible = false;
  assert.equal(viewport.pickWorldPoint(entity.reference, true), undefined);
});

test('Component selects the whole import while Entity selects its hit mesh', () => {
  const viewport = selectionScene();
  const wrapper = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2));
  mesh.userData = { assetId: 'fixture', assetPath: '0/0' };
  wrapper.add(mesh);
  viewport.scene.add(wrapper);
  viewport.assets.set('fixture', { wrapper, nodes: [{ path: '0/0', object: mesh }] });
  viewport.pickIntent = 'snap';
  viewport.pickLevel = 'component';
  const component = viewport.pickAt({ clientX: 400, clientY: 300 }, false, true);
  assert.equal(component.path, '');
  assert.equal(component.reference.feature, 'triangle');
  assert.equal(component.reference.anchor.path, '0/0');
  viewport.pickLevel = 'entity';
  assert.equal(viewport.pickAt({ clientX: 400, clientY: 300 }).path, '0/0');
});

test('A local robot’s moving mesh can anchor a hit even at Component level', () => {
  const viewport = selectionScene();
  viewport.robot.userData.localRobotId = 'mechanism';
  viewport.linkGroups = [];
  const mount = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
  mount.add(mesh);
  viewport.robot.add(mount);
  viewport.pickLevel = 'component';
  viewport.pickIntent = 'point';
  const { reference } = viewport.pickAt({ clientX: 400, clientY: 300 }, false, true);
  assert.equal(reference.anchor.meshPath, '0/0');
  mount.position.set(1, 2, 3);
  assert.deepEqual(viewport.pickWorldPoint(reference).toArray(), [1, 2, 3.5]);
});

test('location markers identify their owning robot and path and honor visibility', () => {
  const viewport = selectionScene();
  const marker = new THREE.Mesh(new THREE.SphereGeometry(0.1));
  const location = { kind: 'location', id: 'approach', robotId: 'right', pathId: 'load' };
  marker.userData.location = location;
  viewport.markers.add(marker);
  const pointer = { clientX: 400, clientY: 300 };
  assert.deepEqual(viewport.pickAt(pointer, true), location);
  assert.equal(viewport.pickAt(pointer), null);
  viewport.markers.visible = false;
  assert.equal(viewport.pickAt(pointer, true), null);
});
