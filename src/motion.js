import { definition } from './models.js';
import { forward, inverse, interpolatePose, poseDistance } from './robot.js';
import { locationAssignment, toolArgument } from './frames.js';

export const MAX_LIN_SEGMENT_STEPS = 3000;
export const MAX_LIN_PROGRAM_STEPS = 30000;
export class MotionCompileError extends Error {
  constructor(message, details) { super(message); this.name='MotionCompileError'; Object.assign(this,details); }
}
export function compileProgram(project, {maxSolverSteps=MAX_LIN_PROGRAM_STEPS} = {}) {
  const model=definition(project);
  let previous = [...project.startJoints];
  let time = 0;
  const segments = [];
  let solverSteps=0;
  for (const target of project.targets) {
    const tool=toolArgument(project,locationAssignment(target).toolId);
    const a = forward(previous, tool, model).tcp;
    const b = forward(target.joints, tool, model).tcp;
    let samples;
    let duration;
    if (target.motion === 'PTP') {
      samples = [previous, [...target.joints]];
      // Smoothstep reaches 1.5 times the average rate. Nominal joint limit: 100 deg/s.
      duration = Math.max(0.2, ...previous.map((q, i) => 1.5 * Math.abs(target.joints[i] - q) / (model.joints[i].velocity * target.speed / 100)));
    } else {
      const { distance, angle } = poseDistance(a, b);
      const count = Math.max(2, Math.ceil(distance / 0.008), Math.ceil(angle / 0.025));
      if(!Number.isFinite(count)||count>MAX_LIN_SEGMENT_STEPS||solverSteps+count>maxSolverSteps){
        throw new MotionCompileError('“'+target.name+'”: LIN sampling budget exceeded. Shorten the path or split the move.',{code:'sampling-limit',targetId:target.id,solverSteps});
      }
      samples = [[...previous]];
      let seed = [...previous];
      for (let i = 1; i <= count; i++) {
        solverSteps++;
        const solution = inverse(interpolatePose(a, b, i / count), seed, tool, model);
        if (!solution.ok || solution.joints.some((q, j) => Math.abs(q - seed[j]) > 25)) {
          throw new MotionCompileError('“'+target.name+'”: LIN path cannot be solved continuously. Use PTP or add an intermediate target.',{
            code:solution.ok?'joint-discontinuity':'lin-unresolved',targetId:target.id,fraction:i/count,solverSteps,
            positionErrorMm:solution.positionError*1000,angleErrorDeg:solution.angleError*180/Math.PI,
          });
        }
        seed = solution.joints;
        samples.push(seed);
      }
      duration = Math.max(0.2, 1.5 * distance / (target.speed / 1000), 1.5 * angle / (Math.PI / 4));
      for (let i = 1; i < samples.length; i++) {
        const jointDelta = Math.max(...samples[i].map((q, j) => Math.abs(q - samples[i - 1][j])));
        duration = Math.max(duration, 1.5 * jointDelta * count / Math.min(...model.joints.map(j=>j.velocity)));
      }
    }
    segments.push({ targetId: target.id, start: time, duration, samples, motion: target.motion, tool });
    previous = [...samples.at(-1)];
    time += duration;
  }
  return { segments, duration: time, model, startJoints: [...project.startJoints], solverSteps };
}

export function sampleProgram(program, time) {
  const segment = program.segments.find(s => time < s.start + s.duration) ?? program.segments.at(-1);
  if (!segment) return { joints: [...program.startJoints], targetId: null };
  let t = Math.max(0, Math.min(1, (time - segment.start) / segment.duration));
  t = t * t * (3 - 2 * t);
  const scaled = t * (segment.samples.length - 1);
  const index = Math.min(Math.floor(scaled), segment.samples.length - 2);
  const local = scaled - index;
  return { joints: segment.samples[index].map((q, j) => q + (segment.samples[index + 1][j] - q) * local), targetId: segment.targetId };
}

export function traceProgram(program, toolLength) {
  return program.segments.map(segment => {
    const count = Math.max(12, Math.min(100, Math.ceil(segment.duration * 12)));
    return Array.from({ length: count + 1 }, (_, i) =>
      forward(sampleProgram({ ...program, segments: [segment] }, segment.start + segment.duration * i / count).joints, segment.tool ?? toolLength, program.model).position);
  });
}
