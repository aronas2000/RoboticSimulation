// Engineering estimates, not an OEM controller model. Preserve the cubic
// rest-to-rest progress law used by existing verified geometric trajectories.
export const TIMING_LIMITS=Object.freeze({minMotionSeconds:.2,defaultAccelerationPct:100,maxDwellSeconds:3600,cartesianAcceleration:1,angularAcceleration:Math.PI/2,angularVelocity:Math.PI/4,jointAccelerationTime:.5});
export function validateTiming(target){
 const {accelerationPct,dwellSeconds}=target;
 if(accelerationPct!==undefined&&(typeof accelerationPct!=='number'||!Number.isFinite(accelerationPct)||accelerationPct<1||accelerationPct>100))throw Error('Acceleration must be 1–100%.');
 if(dwellSeconds!==undefined&&(typeof dwellSeconds!=='number'||!Number.isFinite(dwellSeconds)||dwellSeconds<0||dwellSeconds>TIMING_LIMITS.maxDwellSeconds))throw Error('Dwell must be 0–3600 seconds.');
 return {...(accelerationPct!==undefined?{accelerationPct}:{}),...(dwellSeconds!==undefined?{dwellSeconds}:{})};
}
export function timingParameters(target){
 validateTiming(target);
 return {accelerationPct:target.accelerationPct??TIMING_LIMITS.defaultAccelerationPct,dwellSeconds:target.dwellSeconds??0};
}
// s(u)=3u²-2u³; peak |ds/du|=1.5, peak |d²s/du²|=6.
// For a straight axis move, T >= max(1.5*d/v, sqrt(6*d/a)).
export function axisDuration(distance,velocity,acceleration){
 const d=Math.abs(distance);
 if(!Number.isFinite(d)||!Number.isFinite(velocity)||velocity<=0||!Number.isFinite(acceleration)||acceleration<=0)throw Error('Invalid motion timing parameters.');
 return Math.max(1.5*d/velocity,Math.sqrt(6*d/acceleration));
}
export function estimateMotionDuration(target,model,samples,{distance=0,angle=0}={}){
 const {accelerationPct}=timingParameters(target),ramp=accelerationPct/100;
 let duration=TIMING_LIMITS.minMotionSeconds;
 if(target.motion==='LIN'){
  duration=Math.max(duration,axisDuration(distance,target.speed/1000,TIMING_LIMITS.cartesianAcceleration*ramp),axisDuration(angle,TIMING_LIMITS.angularVelocity,TIMING_LIMITS.angularAcceleration*ramp));
 }
 const count=samples.length-1;
 for(let j=0;j<model.joints.length;j++){
  const joint=model.joints[j];
  // Nominal acceleration = velocity / 0.5 s. Model-specific measured
  // acceleration and dynamics are not currently available.
  const velocity=joint.velocity*(target.motion==='PTP'?target.speed/100:1);
  const acceleration=joint.velocity/TIMING_LIMITS.jointAccelerationTime*ramp;
  let maxSlope=0,maxCurvature=0,previousSlope=null;
  for(let i=1;i<samples.length;i++){
   const slope=(samples[i][j]-samples[i-1][j])*count;
   maxSlope=Math.max(maxSlope,Math.abs(slope));
   if(previousSlope!==null)maxCurvature=Math.max(maxCurvature,Math.abs(slope-previousSlope)*count);
   previousSlope=slope;
  }
  duration=Math.max(duration,axisDuration(maxSlope,velocity,acceleration),
   Math.sqrt((6*maxSlope+2.25*maxCurvature)/acceleration));
 }
 return duration;
}
export const smoothProgress=u=>u*u*(3-2*u);
export function progressTime(segment,fraction){
 const wanted=Math.max(0,Math.min(1,fraction));
 let low=0,high=1;
 for(let i=0;i<40;i++){const mid=(low+high)/2;if(smoothProgress(mid)<wanted)low=mid;else high=mid;}
 return segment.start+segment.motionDuration*(wanted===0?0:wanted===1?1:(low+high)/2);
}
