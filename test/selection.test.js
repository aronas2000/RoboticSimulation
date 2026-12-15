import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Viewport } from '../src/viewport.js';
import { normalizeViewerPreferences,selectionRectangle } from '../src/viewer-interactions.js';
import { pointOnMesh,validatePickReference } from '../src/picking.js';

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
  assert.equal(component.reference.feature, 'mesh-edge-center');
  assert.equal(component.reference.anchor.path, '0/0');
  assert.deepEqual(viewport.pickWorldPoint(component.reference).toArray(),[0,0,1]);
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

test('box selection distinguishes window and crossing, filters and hidden shared instances',()=>{
 const v=selectionScene();v.viewerPreferences=normalizeViewerPreferences();v.pickLevel='component';
 const rect=(x0,y0,x1,y1)=>selectionRectangle({x:x0,y:y0},{x:x1,y:y1});
 assert.deepEqual(v.pickRectangle(rect(150,90,250,300)).map(t=>t.id),['left']);
 assert.deepEqual(v.pickRectangle(rect(170,100,230,180)),[]);
 assert.deepEqual(v.pickRectangle(rect(230,180,170,100)).map(t=>t.id),['left']);
 v.pickLevel='entity';assert.deepEqual(v.pickRectangle(rect(150,90,250,200)).map(t=>t.link),[1]);
 v.libraryRobots.get('left').root.visible=false;
 assert.deepEqual(v.pickRectangle(rect(0,0,800,600)).map(t=>t.id),['right','right']);
 v.viewerPreferences=normalizeViewerPreferences({filters:['geometry']});
 assert.deepEqual(v.pickRectangle(rect(0,0,800,600)),[]);
 assert.equal(v.pickAt({clientX:600,clientY:150}),null);
 v.framePickMode=true;assert.equal(v.pickAt({clientX:600,clientY:150}).id,'right');
});
test('multi-selection keeps independent highlights and fit includes both instances',()=>{
 const v=selectionScene();
 const a={kind:'robot',id:'left'},b={kind:'robot',id:'right'};
 v.selectMany([a,b,a]);assert.equal(v.selection.object,v.libraryRobots.get('left').root);
 assert.equal(v.extraHighlights.length,1);
 v.setHighlight('hover',v.libraryRobots.get('right').root);assert.equal(v.hover.visible,false);
 v.controls={target:new THREE.Vector3(),update(){}};v.fitSelection([a,b]);
 assert.deepEqual(v.controls.target.toArray(),[0,1,0]);
 v.clearHighlightsUnder(v.libraryRobots.get('right').root);assert.equal(v.extraHighlights.length,0);assert.equal(v.hover,null);
 v.select(null);assert.equal(v.selection,null);
});
test('temporary display masks isolate components and links without changing visibility or geometry',()=>{
 const v=selectionScene();v.pickLevel='component';
 const a={kind:'robot',id:'left'},b={kind:'robot',id:'right'},right=v.libraryRobots.get('right');
 const mesh=right.links[1].children[0],initialMask=mesh.layers.mask;
 v.displayObjects([a],'only');
 assert.equal(v.pickAt({clientX:600,clientY:150}),null);assert.equal(right.root.visible,true);
 assert.equal(mesh.visible,true);assert.notEqual(mesh.layers.mask,initialMask);
 assert.deepEqual(v.visibleTargets().map(t=>t.id),['left']);
 v.displayObjects([b],'display');assert.equal(v.pickAt({clientX:600,clientY:150}).id,'right');
 v.displayObjects([{...b,link:1}],'blank');
 assert.equal(v.pickAt({clientX:600,clientY:150}),null);
 assert.equal(v.pickAt({clientX:600,clientY:250}).id,'right');
 right.root.visible=false;v.displayObjects([],'all');
 assert.equal(mesh.layers.mask,initialMask);assert.equal(right.root.visible,false);
 assert.equal(v.pickAt({clientX:600,clientY:150}),null);
});
test('Snap picks vertex, triangle edge midpoint and triangle centroid; stored references validate',()=>{
 const geometry=new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0,0,0),new THREE.Vector3(3,0,0),new THREE.Vector3(0,3,0)]);
 const mesh=new THREE.Mesh(geometry);mesh.updateMatrixWorld(true);
 const study={geometry:[{id:'asset'}]};
 for(const [point,feature] of [[[.1,.1,0],'mesh-vertex'],[[1.5,0,0],'mesh-edge-center'],[[1,1,0],'mesh-face-center']]){
  const position=new THREE.Vector3(...point);
  const hit={object:mesh,face:{a:0,b:1,c:2},faceIndex:0,point:position};
  const snapped=pointOnMesh(hit,'snap',v=>v.distanceTo(position));
  assert.equal(snapped.feature,feature);
  const {point:local,...rest}=snapped;
  const reference={anchor:{kind:'asset',id:'asset',path:'0/0'},intent:'snap',local:local.toArray(),...rest};
  assert.deepEqual(validatePickReference(reference,study),reference);
 }
});
test('orthographic camera switching, resizing, and named views remain finite',()=>{
 const v=selectionScene();v.camera=new THREE.PerspectiveCamera(37,4/3,.1,100);v.camera.position.set(2,-5,4);v.camera.up.set(0,0,1);
 v.controls={target:new THREE.Vector3(),object:v.camera,update(){}};
 v.element={getBoundingClientRect:()=>({width:800,height:600})};
 v.renderer.setSize=()=>{};
 v.setProjection('orthographic');assert.ok(v.camera.isOrthographicCamera);assert.equal(v.controls.object,v.camera);
 v.fit('bottom');assert.ok(v.camera.position.z<v.controls.target.z);assert.ok(v.camera.top>0);
 v.fit('left');assert.ok(v.camera.position.x<v.controls.target.x);
 v.setProjection('perspective');assert.ok(v.camera.isPerspectiveCamera);
 assert.ok(v.camera.position.toArray().every(Number.isFinite));
});
