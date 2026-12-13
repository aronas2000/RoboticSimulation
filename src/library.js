import { EMPTY, KR60HA_V1, validateDefinition } from './models.js';
import { matrixFromPose } from './robot.js';
import { Matrix4 } from 'three';

function freezeDefinition(value) {
  for (const child of Object.values(value)) {
    if (child && typeof child === 'object') freezeDefinition(child);
  }
  return Object.freeze(value);
}

// Keep published entries and their mesh paths stable. Add a new entry for a revision.
export const ROBOT_RESOURCES = freezeDefinition([{
  id: KR60HA_V1.id,
  version: 1,
  model: structuredClone(KR60HA_V1),
  meshDirectory: 'models/kuka-kr60-ha',
}]);
export const MAX_LIBRARY_ROBOTS = 32;
export const JT_RESOURCE_ID = /^jt-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export function robotResource(id, version, resources = []) {
  const matches = entry => entry.id === id && entry.version === version;
  const resource = ROBOT_RESOURCES.find(matches) ?? resources.find(matches);
  if (!resource) throw new Error('This robot resource version is unavailable.');
  return resource;
}

export function createLibraryRobot(resource, existing, hasLocalMechanism = false) {
  if (existing.length >= MAX_LIBRARY_ROBOTS) throw new Error(`A Study supports up to ${MAX_LIBRARY_ROBOTS} library robots.`);
  const names = new Set(existing.map(robot => robot.name));
  const instanceName = number => `${resource.model.name.slice(0, 63 - String(number).length)} ${number}`;
  let number = 1;
  while (names.has(instanceName(number))) number++;
  const occupied = new Set(existing.map(robot => robot.pose[0]));
  let x = hasLocalMechanism ? 2500 : 0;
  while (occupied.has(x)) x += 2500;
  return {
    id: crypto.randomUUID(),
    resourceId: resource.id,
    resourceVersion: resource.version,
    name: instanceName(number),
    pose: [x, 0, 0, 0, 0, 0],
    visible: true,
    toolLength: resource.toolLength ?? 160,
    startJoints: [...resource.model.home],
    currentJoints: [...resource.model.home],
    targets: [],
  };
}

export function libraryRobotModel(instance, resource = robotResource(instance.resourceId, instance.resourceVersion)) {
  const model = resource.model.joints.length ? resource.model : { ...EMPTY, ...resource.model };
  const [x, y, z, a, b, c] = instance.pose;
  const mount = matrixFromPose({ x, y, z, a, b, c });
  if (model.baseMatrix) mount.multiply(new Matrix4().fromArray(model.baseMatrix));
  else if (resource.asset?.upAxis === 'Y') mount.multiply(new Matrix4().makeRotationX(Math.PI / 2));
  return { ...model, baseMatrix: mount.toArray() };
}

export function validateJTResource(input) {
  const { id, version, model, asset, toolLength } = input ?? {};
  if (!JT_RESOURCE_ID.test(id ?? '') || !Number.isSafeInteger(version) || version < 1) throw new Error('Invalid JT resource identity.');
  const name = typeof model?.name === 'string' ? model.name.trim() : '';
  if (!name || name.length > 64) throw new Error('Resource names must contain 1–64 characters.');
  if (asset?.format !== 'jt' || typeof asset.name !== 'string' || !asset.name || asset.name.length > 256 ||
      !/^[a-f0-9]{64}$/.test(asset.assetRef ?? '') || !['m','mm','in'].includes(asset.units) || !['Y','Z'].includes(asset.upAxis)) {
    throw new Error('A JT resource needs stored JT geometry, units and an up axis.');
  }
  const geometry = {
    id, name: asset.name, format: 'jt', assetRef: asset.assetRef, units: asset.units, upAxis: asset.upAxis,
    metadata: asset.metadata, triangles: asset.triangles,
  };
  if (model.joints?.length === 0) return { id, version, asset: geometry, model: { id: 'empty', name, joints: [], home: [] }, toolLength: 0 };
  const mechanism = validateDefinition(model);
  const bindings = mechanism.bindings;
  if (!Array.isArray(bindings) || bindings.length !== mechanism.joints.length ||
      new Set(bindings.map(binding => binding?.joint)).size !== bindings.length ||
      new Set(bindings.map(binding => binding?.path)).size !== bindings.length ||
      bindings.some(binding => !Number.isInteger(binding?.joint) || binding.joint < 0 || binding.joint >= bindings.length ||
        typeof binding.path !== 'string' || !/^0(?:\/\d+)+$/.test(binding.path) ||
        !Array.isArray(binding.reference) || binding.reference.length !== 16 || binding.reference.some(value => !Number.isFinite(value)))) {
    throw new Error('Bind each moving joint to a distinct JT component before publishing.');
  }
  if (!Number.isFinite(toolLength) || toolLength < 0 || toolLength > 500) throw new Error('Tool length must be between 0 and 500 mm.');
  // The authored reference frame follows the source up axis. Placement belongs to the Study instance.
  const baseMatrix = new Matrix4().makeRotationX(asset.upAxis === 'Y' ? Math.PI / 2 : 0).toArray();
  delete mechanism.assetId;
  return { id, version, asset: geometry, model: { ...mechanism, id, name, baseMatrix, visual: null }, toolLength };
}
