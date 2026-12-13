import { KR60HA_V1 } from './models.js';
import { matrixFromPose } from './robot.js';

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
export const libraryResourceKey = (id, version) => `${id}@${version}`;
export const isPrivateResourceId = id => typeof id === 'string' && /^robot-[a-f0-9-]{36}$/.test(id);
export const isResourceVersion = version => Number.isSafeInteger(version) && version > 0;

export function robotResource(id, version, resources = ROBOT_RESOURCES) {
  const resource = resources.find(entry => entry.id === id && entry.version === version);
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
    toolLength: 160,
    startJoints: [...resource.model.home],
    currentJoints: [...resource.model.home],
    targets: [],
  };
}

export function libraryRobotModel(instance, resource = robotResource(instance.resourceId, instance.resourceVersion)) {
  const { model } = resource;
  const [x, y, z, a, b, c] = instance.pose;
  return { ...model, baseMatrix: matrixFromPose({ x, y, z, a, b, c }).toArray() };
}
