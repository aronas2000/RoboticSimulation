import { definition } from './models.js';
import { forward, inverse, interpolatePose, poseDistance } from './robot.js';
import { locationAssignment, toolArgument } from './frames.js';
import { estimateMotionDuration, timingParameters, smoothProgress } from './timing.js';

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
    let poseDelta;
    if (target.motion === 'PTP') {
      samples = [previous, [...target.joints]];
      // Geometry is unchanged; estimate a rest-to-rest duration below.
    } else {
      const { distance, angle } = poseDistance(a, b);
      poseDelta={distance,angle};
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
      // The solved knots remain the same for verification and collision scans.
    }
    const {accelerationPct,dwellSeconds}=timingParameters(target);
    const motionDuration=estimateMotionDuration(target,model,samples,poseDelta);
    const duration=motionDuration+dwellSeconds;
    segments.push({ targetId: target.id, start: time, duration, motionDuration, dwellSeconds, accelerationPct, samples, motion: target.motion, tool });
    previous = [...samples.at(-1)];
    time += duration;
  }
  return { segments, duration: time, model, startJoints: [...project.startJoints], solverSteps };
}

export function sampleSegment(segment, time) {
  const localTime=Math.max(0,Math.min(segment.duration,time-segment.start));
  const move=segment.motionDuration??segment.duration;
  const u=Math.max(0,Math.min(1,localTime/move));
  const t=smoothProgress(u);
  const count=segment.samples.length-1;
  const scaled=t*count;
  const index=Math.min(Math.floor(scaled),count-1);
  const local=scaled-index;
  const rate=6*u*(1-u)/move;
  const joints=segment.samples[index].map((q,j)=>q+(segment.samples[index+1][j]-q)*local);
  const velocities=segment.samples[index].map((q,j)=>(segment.samples[index+1][j]-q)*count*rate);
  return {joints,velocities,targetId:segment.targetId,phase:localTime>=move&&segment.dwellSeconds>0?'dwell':'motion',progress:t};
}
export function sampleProgram(program, time) {
  const segment=program.segments.find(s=>time<s.start+s.duration)??program.segments.at(-1);
  if(!segment)return {joints:[...program.startJoints],velocities:program.startJoints.map(()=>0),targetId:null,phase:'idle',progress:0};
  return sampleSegment(segment,time);
}

export function traceProgram(program, toolLength) {
  return program.segments.map(segment => {
    const count = Math.max(12, Math.min(100, Math.ceil(segment.motionDuration * 12)));
    return Array.from({ length: count + 1 }, (_, i) =>
      forward(sampleProgram({ ...program, segments: [segment] }, segment.start + segment.motionDuration * i / count).joints, segment.tool ?? toolLength, program.model).position);
  });
}
