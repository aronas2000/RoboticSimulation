// Session-only context: identifiers, not mutable Study objects.
const owner=o=>o?.robotId&&o?.pathId?{robotId:o.robotId,pathId:o.pathId,...(o.locationId?{locationId:o.locationId}:{})}:null;
export const sameOwner=(a,b)=>!!a&&!!b&&a.robotId===b.robotId&&a.pathId===b.pathId;
const freeze=o=>{if(o&&typeof o==='object'&&!Object.isFrozen(o)){Object.values(o).forEach(freeze);Object.freeze(o);}return o;};
const finite=(n,fallback=0)=>Number.isFinite(n)?n:fallback;
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
export const normalizeRate=n=>[.25,.5,1,2,4].includes(Number(n))?Number(n):1;
export function normalizeContext(c={}){
 const candidate=owner(c.currentOperation),currentOperation=candidate&&candidate.robotId===c.activeRobotId?candidate:null,locationIds=currentOperation?[...new Set(c.locationIds??[])].filter(id=>typeof id==='string'&&id):[];
 const objects=locationIds.length?[]:[...new Map((c.objects??[]).filter(o=>o&&['asset','robot'].includes(o.kind)&&typeof o.id==='string').map(o=>{const r={kind:o.kind,id:o.id,...(o.path?{path:o.path}:{}),...(o.link!==undefined?{link:o.link}:{})};return [JSON.stringify(r),r];})).values()];
 return freeze({studyId:c.studyId??null,workspace:!!c.workspace,busy:!!c.busy,activeRobotId:c.activeRobotId??null,robotName:c.robotName??'',currentOperation,currentOperationName:currentOperation?c.currentOperationName??'':'',browsedOperation:owner(c.browsedOperation),selection:{kind:locationIds.length?'locations':objects.length?'objects':'none',locationIds,objects,primaryLocation:locationIds.includes(c.primaryLocation)?c.primaryLocation:locationIds.at(-1)??null},toolId:c.toolId??null,baseId:c.baseId??null,toolName:c.toolName??'',baseName:c.baseName??'',workingFrameId:c.workingFrameId??null,selectedSequenceStepId:c.selectedSequenceStepId??null,simulation:c.simulation?{...c.simulation}:null});
}
export class EngineeringContext{
 constructor(capture){this.capture=capture;this.listeners=new Set();this.key=null;this.last=null;}
 read(){return normalizeContext(this.capture());}
 publish(){const c=this.read(),key=JSON.stringify(c);if(key===this.key)return this.last;this.key=key;this.last=c;for(const fn of [...this.listeners])fn(c);return c;}
 subscribe(fn){this.listeners.add(fn);return()=>this.listeners.delete(fn);}
 active(){const c=this.read();return {robotId:c.activeRobotId,pathId:c.currentOperation?.pathId,locationIds:new Set(c.selection.locationIds),activeTarget:c.simulation?.scope==='operation'?c.simulation.targetId:null};}
}
// Shared command facade. Neither engine's motion or collision contract changes.
export class SimulationRouter{
 constructor(engines,{onChange=()=>{},canControl=()=>true}={}){this.engines=engines;this.scope='operation';this.rate=1;this.onChange=onChange;this.canControl=canControl;}
 snapshot(){const r=this.engines[this.scope].read(),duration=Math.max(0,finite(r.duration)),start=clamp(finite(r.start),0,duration),end=clamp(finite(r.end,duration),start,duration);
 return {scope:this.scope,rate:this.rate,available:!!r.available&&end>start,playing:!!r.playing,previewing:!!r.previewing,canBuild:!!r.canBuild,duration,start,end,time:clamp(finite(r.time),start,end),name:r.name??'',targetId:r.targetId??null,phase:r.phase??'idle',guard:r.guard??'',reason:r.reason??''};}
 select(scope){if(!Object.hasOwn(this.engines,scope))throw Error('Unknown simulation scope.');if(scope===this.scope)return;this.engines[this.scope].stop();this.scope=scope;this.onChange();}
 reset(){this.engines[this.scope].stop();this.scope='operation';this.onChange();}
 setRate(value){this.rate=normalizeRate(value);for(const e of Object.values(this.engines))e.setRate?.(this.rate);this.onChange();}
 invoke(action,value){if(!this.canControl())return false;const s=this.snapshot(),e=this.engines[this.scope];if(action==='stop'){e.reset();this.onChange();return true;}if(!s.available||s.reason)return false;
 if(action==='toggle')e.toggle();else if(action==='seek'&&Number.isFinite(value))e.seek(clamp(value,s.start,s.end));else if(action==='step'&&[-1,1].includes(value))e.step(value);else return false;this.onChange();return true;}
}
