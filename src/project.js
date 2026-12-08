import { HOME, JOINTS, MODEL_ID } from './robot.js';

export const STORAGE_KEY = 'robotic-simulation.project.v1';
export function createDemo() {
  const definitions = [
    ['Home', 'PTP', HOME],
    ['Pick approach', 'PTP', [-28, -66, 75, 0, 81, 0]],
    ['Pick', 'LIN', [-28, -53, 64, 0, 79, 0]],
    ['Pick retract', 'LIN', [-28, -66, 75, 0, 81, 0]],
    ['Place approach', 'PTP', [28, -66, 75, 0, 81, 0]],
    ['Place', 'LIN', [28, -53, 64, 0, 79, 0]],
    ['Place retract', 'LIN', [28, -66, 75, 0, 81, 0]],
    ['Return home', 'PTP', HOME],
  ];
  return {
    version: 1,
    model: MODEL_ID,
    name: 'Pick & place study',
    toolLength: 160,
    startJoints: [...HOME],
    currentJoints: [...HOME],
    targets: definitions.map(([name, motion, joints], i) => ({ id: `target-${i + 1}`, name, motion, speed: motion === 'PTP' ? 30 : 150, joints: [...joints] })),
  };
}

export function validateJoints(joints) {
  if (!Array.isArray(joints) || joints.length !== 6 || joints.some((q, i) => typeof q !== 'number' || !Number.isFinite(q) || q < JOINTS[i].min || q > JOINTS[i].max)) {
    throw new Error('Every target needs six finite joint angles within the model limits.');
  }
  return [...joints];
}

export function validateProject(input) {
  if (!input || input.version !== 1 || input.model !== MODEL_ID) throw new Error('This file is not a supported Generic 6R v1 project.');
  if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 64) throw new Error('The study name must contain 1–64 characters.');
  if (typeof input.toolLength !== 'number' || !Number.isFinite(input.toolLength) || input.toolLength < 0 || input.toolLength > 500) throw new Error('Tool length must be between 0 and 500 mm.');
  if (!Array.isArray(input.targets) || input.targets.length > 500) throw new Error('A study can contain up to 500 targets.');
  const ids = new Set();
  const targets = input.targets.map(target => {
    if (!target || typeof target.id !== 'string' || !target.id || target.id.length > 80 || ids.has(target.id)) throw new Error('Target IDs must be unique and nonempty.');
    ids.add(target.id);
    if (typeof target.name !== 'string' || !target.name.trim() || target.name.length > 64) throw new Error('Target names must contain 1–64 characters.');
    if (!['PTP', 'LIN'].includes(target.motion)) throw new Error('Supported motions are PTP and LIN.');
    const max = target.motion === 'PTP' ? 100 : 2000;
    if (typeof target.speed !== 'number' || !Number.isFinite(target.speed) || target.speed < 1 || target.speed > max) throw new Error(`Invalid speed for ${target.name}.`);
    return { id: target.id, name: target.name, motion: target.motion, speed: target.speed, joints: validateJoints(target.joints) };
  });
  return { version: 1, model: MODEL_ID, name: input.name, toolLength: input.toolLength, startJoints: validateJoints(input.startJoints), currentJoints: validateJoints(input.currentJoints), targets };
}

export function serializeProject(project) {
  return JSON.stringify(validateProject(project), null, 2);
}
