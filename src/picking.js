import { Line3, Vector3 } from 'three';

export const pickIntentLabels = {
  snap: 'Snap',
  origin: 'Self-Origin',
  edge: 'On Edge',
  point: 'Where Picked',
};

export function pointOnMesh(hit, intent, pixelsFromPointer) {
  const point = hit.point.clone();
  const { face, faceIndex, object } = hit;
  const picked = { point, feature: 'triangle', triangle: faceIndex };
  if (!face || (intent !== 'snap' && intent !== 'edge')) return picked;

  const vertices = [face.a, face.b, face.c].map(index =>
    object.getVertexPosition(index, new Vector3()).applyMatrix4(object.matrixWorld));
  if (intent === 'snap') {
    const candidates=vertices.map((candidate,vertex)=>({...picked,point:candidate,feature:'mesh-vertex',vertex}));
    for(let edge=0;edge<3;edge++)candidates.push({...picked,point:vertices[edge].clone().lerp(vertices[(edge+1)%3],.5),feature:'mesh-edge-center',edge});
    candidates.push({...picked,point:vertices[0].clone().add(vertices[1]).add(vertices[2]).multiplyScalar(1/3),feature:'mesh-face-center'});
    let best=candidates[0],distance=Infinity;
    for(const candidate of candidates){const pixels=pixelsFromPointer(candidate.point);if(pixels<distance){best=candidate;distance=pixels;}}
    return best;
  }

  let best;
  let distance = Infinity;
  for (const [edge, start] of vertices.entries()) {
    const line = new Line3(start, vertices[(edge + 1) % 3]);
    if (!line.distanceSq()) continue;
    const candidate = line.closestPointToPoint(point, true, new Vector3());
    const squared = candidate.distanceToSquared(point);
    if (squared >= distance) continue;
    distance = squared;
    best = { ...picked, point: candidate, feature: 'mesh-edge', edge };
  }
  return best ?? picked;
}

function modelPath(path) {
  return typeof path === 'string' && path.length <= 256 && /^\d+(?:\/\d+)*$/.test(path);
}

export function validatePickReference(reference, study, resolveResource) {
  if (reference == null) return undefined;
  const { anchor, local, intent, feature, triangle, vertex, edge } = reference;
  if (!Object.hasOwn(pickIntentLabels, intent) ||
      !Array.isArray(local) || local.length !== 3 || !local.every(value => Number.isFinite(value) && Math.abs(value) <= 1e12)) {
    throw new Error('Invalid pick reference coordinates or intent.');
  }
  const normalized = { id: anchor?.id, kind: anchor?.kind };
  if (anchor?.kind === 'asset') {
    if (!study.geometry.some(asset => asset.id === anchor.id) || (anchor.path !== '' && !modelPath(anchor.path))) {
      throw new Error('Pick reference geometry is missing.');
    }
    normalized.path = anchor.path;
  } else if (anchor?.kind === 'robot') {
    const instance = study.libraryRobots?.find(robot => robot.id === anchor.id);
    const model = instance ? resolveResource(instance.resourceId, instance.resourceVersion)?.model
      : anchor.id && anchor.id === study.mechanismId ? study.robot : null;
    if (!model) throw new Error('Pick reference robot is missing.');
    if (anchor.link !== undefined) {
      if (!Number.isInteger(anchor.link) || anchor.link < 0 || anchor.link > model.joints.length) {
        throw new Error('Invalid pick reference link.');
      }
      normalized.link = anchor.link;
    }
    if (anchor.meshPath !== undefined) {
      if (!modelPath(anchor.meshPath) || anchor.link !== undefined || instance) throw new Error('Invalid pick reference mesh.');
      normalized.meshPath = anchor.meshPath;
    }
  } else throw new Error('Invalid pick reference owner.');

  const result = { anchor: normalized, local: [...local], intent, feature };
  if (feature === 'origin' && intent === 'origin' && local.every(value => value === 0)) return result;
  if (intent === 'origin' || !Number.isSafeInteger(triangle) || triangle < 0) throw new Error('Invalid pick reference feature.');
  result.triangle = triangle;
  if (feature === 'triangle') return result;
  if (feature === 'mesh-vertex' && intent === 'snap' && [0, 1, 2].includes(vertex)) return { ...result, vertex };
  if (feature === 'mesh-edge' && intent === 'edge' && [0, 1, 2].includes(edge)) return { ...result, edge };
  if (feature === 'mesh-edge-center' && intent === 'snap' && [0,1,2].includes(edge)) return {...result,edge};
  if (feature === 'mesh-face-center' && intent === 'snap') return result;
  throw new Error('Invalid pick reference feature.');
}
