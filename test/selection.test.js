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
