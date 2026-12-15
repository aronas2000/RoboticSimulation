import {sampleSegment,sampleProgram} from './motion.js';

export function cycleTimeReport(program,targets=[]){
 const names=new Map(targets.map(target=>[target.id,target.name]));
 const rows=program.segments.map(segment=>({id:segment.targetId,name:names.get(segment.targetId)??segment.targetId,motion:segment.motion,
  start:segment.start,move:segment.motionDuration,dwell:segment.dwellSeconds,arrival:segment.start+segment.motionDuration,end:segment.start+segment.duration,total:segment.duration}));
 const movement=rows.reduce((n,row)=>n+row.move,0),dwell=rows.reduce((n,row)=>n+row.dwell,0);
 return {rows,movement,dwell,total:program.duration,ptp:rows.filter(row=>row.motion==='PTP').reduce((n,row)=>n+row.move,0),lin:rows.filter(row=>row.motion==='LIN').reduce((n,row)=>n+row.move,0)};
}
export function playbackBoundaries(program){
 return [...new Set([0,...program.segments.flatMap(segment=>[segment.start+segment.motionDuration,segment.start+segment.duration])])].sort((a,b)=>a-b);
}
export function stepTime(program,time,direction){
 const bounds=playbackBoundaries(program),epsilon=1e-7;
 return direction>0?bounds.find(value=>value>time+epsilon)??program.duration:bounds.findLast(value=>value<time-epsilon)??0;
}
export function selectedPlaybackRange(program,id){
 const segment=program.segments.find(segment=>segment.targetId===id);
 return segment?{start:segment.start,end:segment.start+segment.duration}:null;
}
// Keep the selected segment's tool, target identity and endpoint at its exact
// end boundary instead of reporting the next segment's start assignment.
export function samplePlayback(program,time,range=null){
 if(!range)return sampleProgram(program,time);
 const segment=program.segments.find(item=>item.start===range.start&&item.start+item.duration===range.end);
 return segment?sampleSegment(segment,Math.max(range.start,Math.min(range.end,time))):sampleProgram(program,time);
}
// Always sample every segment, including exact arrival and dwell boundaries.
// Adaptive per-segment subdivisions keep plots bounded for long programs.
// Velocity is instantaneous model interpolation velocity, excluding the
// playback-speed multiplier. At a LIN knot it is one-sided.
export function jointSeries(program,jointIndex,budget=1600){
 if(!program.model.joints[jointIndex]||!program.segments.length)return [];
 const per=Math.max(2,Math.min(80,Math.floor(budget/Math.max(1,program.segments.length))-2));
 const points=[];
 for(const segment of program.segments){
  for(let i=0;i<=per;i++){
   const time=segment.start+segment.motionDuration*i/per,state=sampleSegment(segment,time);
   points.push({time,position:state.joints[jointIndex],velocity:state.velocities[jointIndex]});
  }
  if(segment.dwellSeconds)points.push({time:segment.start+segment.duration,position:segment.samples.at(-1)[jointIndex],velocity:0});
 }
 return points;
}
const csv=value=>'"'+String(value).replaceAll('"','""')+'"';
export function cycleTimeCSV(report,pathName){
 // Prevent spreadsheet formula interpretation for user-authored labels.
 const safe=value=>/^[=+\-@\t\r\n]/.test(value)?"'"+value:value;
 return [['Path','Location','Motion','Start (s)','Move (s)','Dwell (s)','Arrival (s)','End (s)','Total (s)'],
 ...report.rows.map(row=>[safe(pathName),safe(row.name),row.motion,...[row.start,row.move,row.dwell,row.arrival,row.end,row.total].map(v=>v.toFixed(3))]),
 ['TOTAL','','','',report.movement.toFixed(3),report.dwell.toFixed(3),'','',report.total.toFixed(3)]].map(row=>row.map(csv).join(',')).join('\r\n')+'\r\n';
}
