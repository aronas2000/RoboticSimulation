import {definition} from './models.js';
import {validateProject,validateJoints} from './project.js';
import {forward,inverse,matrixFromPose,poseFromMatrix,poseDistance} from './robot.js';
import {frameOptions,frameDefinition,toolArgument,baseInRobot,baseWorldMatrix,tcpInBase,poseObject,locationAssignment,DEFAULT_TOOL,ROBOT_BASE} from './frames.js';
import {defaultOlpSettings,OLP_PROFILES,validateOlpLocation} from './olp-settings.js';
import {timingParameters} from './timing.js';
import {compileProgram} from './motion.js';
import {programName} from './krl.js';
import {zipFiles} from './olp-zip.js';

const numeric=value=>(Math.abs(value)<.0000005?0:value).toFixed(6).replace(/0+$/,'').replace(/\.$/,'.0');
const literal=fields=>'{'+Object.entries(fields).map(([key,value])=>key.toUpperCase()+' '+(['S','T'].includes(key.toUpperCase())?String(value):numeric(value))).join(', ')+'}';
const axis=q=>literal(Object.fromEntries(q.map((value,i)=>['A'+(i+1),value])));
const boolean=value=>value?'TRUE':'FALSE';
const safeComment=text=>String(text).replace(/[\r\n\t]/g,' ').replace(/[^\x20-\x7e]/g,'_');
const pointName=index=>'P_'+String(index+1).padStart(3,'0');
const issue=(severity,code,message,targetId)=>({severity,code,message,...(targetId?{targetId}:{})});
function requireRobot(model){
 if(model.joints.length!==6||model.joints.some(joint=>joint.type!=='revolute'))throw Error('KUKA OLP requires six revolute axes without external axes.');
}
function frameLiteral(robot,model,kind,id){
 const pose=kind==='tool'?poseObject(frameDefinition(robot,kind,id).pose):poseFromMatrix(baseInRobot(robot,model,id));
 return literal(pose);
}
function frameExpression(robot,model,kind,id,settings){
 const mapping=settings[kind==='tool'?'tools':'bases'].find(item=>item.frameId===id);
 return mapping?(kind==='tool'?'TOOL_DATA':'BASE_DATA')+'['+mapping.slot+']':frameLiteral(robot,model,kind,id);
}
function canApproximate(target,next){
 return next&&next.motion===target.motion&&
  locationAssignment(target).toolId===locationAssignment(next).toolId&&
  locationAssignment(target).baseId===locationAssignment(next).baseId&&
  !timingParameters(target).dwellSeconds&&!target.olp?.actions?.length;
}

// This verifier checks the project and the generated subset, not the controller's
// parser, machine data, safety configuration or unmodeled physical behavior.
export function inspectOlp(input,{compiled}={}){
 const issues=[];
 let project,model,settings;
 try{project=validateProject(input);model=definition(project);requireRobot(model);settings=project.olp??defaultOlpSettings();}
 catch(error){return {issues:[issue('error','invalid-project',error.message)],ready:false};}
 if(model.id!=='kuka-kr60-ha')issues.push(issue('warning','robot-model','Robot model is not the bundled KR 60 HA; confirm KUKA axis conventions.'));
 issues.push(issue('warning','controller-review','Draft only. Verify controller version, axis conventions, mastering, load, tool/base calibration, and safety configuration offline.'));
 if(!project.targets.length)issues.push(issue('error','empty-path','Teach at least one location.'));
 const usedTools=new Set([DEFAULT_TOOL]),usedBases=new Set([ROBOT_BASE]);
 project.targets.forEach((target,index)=>{
  const {toolId,baseId}=locationAssignment(target),params=target.olp??{};
  usedTools.add(toolId);usedBases.add(baseId);
  if(target.motion==='LIN'){
   if(params.status===undefined)issues.push(issue('warning','missing-st','LIN uses FRAME without S/T; controller configuration must be reviewed.',target.id));
   else issues.push(issue('warning','manual-st','Entered Status/Turn is not inferred or controller-validated.',target.id));
  }else if(params.status!==undefined)issues.push(issue('warning','unused-st','PTP uses AXIS; entered S/T is not emitted.',target.id));
  if(params.approximation!==undefined){
   if(!canApproximate(target,project.targets[index+1]))issues.push(issue('error','approximation-boundary','Approximation requires a following move of the same type and frames, with no dwell or I/O after this location.',target.id));
   else issues.push(issue('warning','unverified-blend','Controller approximation changes the trajectory; Taelox verifies only the unblended geometry.',target.id));
  }
  if(params.actions?.length)issues.push(issue('warning','unmodeled-io','I/O and conditional waits are exported, not simulated. Verify signals and interlocks.',target.id));
  if(target.accelerationPct!==undefined)issues.push(issue('warning','simulation-acceleration','Simulation acceleration is not mapped to controller acceleration.',target.id));
 });
 for(const [kind,used] of [['tool',usedTools],['base',usedBases]]){
  for(const mapping of settings[kind==='tool'?'tools':'bases'])if(used.has(mapping.frameId))
   issues.push(issue('warning','controller-frame',kind.toUpperCase()+'_DATA['+mapping.slot+'] must already match '+frameDefinition(project,kind,mapping.frameId).name+' on the controller.'));
 }
 try{
  const program=compiled??compileProgram(project);
  for(const [index,segment] of program.segments.entries()){
   const target=project.targets[index];
   if(target.motion==='LIN'&&segment.samples.at(-1).some((q,i)=>Math.abs(q-target.joints[i])>1))
    issues.push(issue('error','endpoint-configuration','LIN solve ends in a different joint configuration than the taught location.',target.id));
  }
 }catch(error){issues.push(issue('error','motion-compile',error.message,error.targetId));}
 return {profile:settings.profile,issues,ready:!issues.some(item=>item.severity==='error')};
}

export function generateOlp(input,{pathName,compiled}={}){
 const report=inspectOlp(input,{compiled});
 if(!report.ready)return {report};
 const robot=validateProject(input),model=definition(robot),settings=robot.olp??defaultOlpSettings();
 const name=programName(pathName??robot.name),approx=robot.targets.some(target=>target.olp?.approximation!==undefined);
 const src=['&ACCESS RVP','&REL 1','DEF '+name+'()','; DRAFT - '+OLP_PROFILES[settings.profile].label+' - CONTROLLER REVIEW REQUIRED','; '+safeComment(model.name),'BAS (#INITMOV,0)','$ADVANCE = '+(approx?3:0),
  '$TOOL = '+frameExpression(robot,model,'tool',DEFAULT_TOOL,settings),'$BASE = '+frameExpression(robot,model,'base',ROBOT_BASE,settings),'BAS (#VEL_PTP,10)','PTP P_START',''];
 const dat=['&ACCESS RVP','&REL 1','DEFDAT '+name,'DECL AXIS P_START = '+axis(robot.startJoints)];
 let lastTool=DEFAULT_TOOL,lastBase=ROBOT_BASE,lastMotion='',lastSpeed=null;
 robot.targets.forEach((target,index)=>{
  const point=pointName(index),{toolId,baseId}=locationAssignment(target),params=target.olp??{},timing=timingParameters(target);
  src.push('; '+safeComment(target.name));
  if(toolId!==lastTool){src.push('$TOOL = '+frameExpression(robot,model,'tool',toolId,settings));lastTool=toolId;}
  if(baseId!==lastBase){src.push('$BASE = '+frameExpression(robot,model,'base',baseId,settings));lastBase=baseId;}
  if(target.motion==='PTP'){
   dat.push('DECL AXIS '+point+' = '+axis(target.joints));
   if(lastMotion!=='PTP'||lastSpeed!==target.speed)src.push('BAS (#VEL_PTP,'+numeric(target.speed)+')');
  }else{
   const pose=tcpInBase(robot,model,baseId,forward(target.joints,toolArgument(robot,toolId),model).tcp);
   if(params.status!==undefined){pose.s=params.status;pose.t=params.turn;dat.push('DECL POS '+point+' = '+literal(pose));}
   else dat.push('DECL FRAME '+point+' = '+literal(pose));
   if(lastMotion!=='LIN'||lastSpeed!==target.speed)src.push('$VEL.CP = '+numeric(target.speed/1000));
  }
  let suffix='';
  if(params.approximation!==undefined){
   const ptp=target.motion==='PTP';
   src.push((ptp?'$APO.CPTP = ':'$APO.CDIS = ')+numeric(params.approximation));
   suffix=ptp?' C_PTP':' C_DIS';
  }
  src.push(target.motion+' '+point+suffix);
  if(timing.dwellSeconds>0)src.push('WAIT SEC '+numeric(timing.dwellSeconds));
  for(const action of params.actions??[])src.push(action.kind==='out'?'$OUT['+action.channel+'] = '+boolean(action.value):'WAIT FOR $IN['+action.channel+'] == '+boolean(action.value));
  src.push('');
  lastMotion=target.motion;lastSpeed=target.speed;
 });
 src.push('END','');dat.push('ENDDAT','');
 const source=src.join('\r\n'),data=dat.join('\r\n');
 try{parseOlpPair(source,data);}
 catch(error){report.issues.push(issue('error','generated-syntax',error.message));report.ready=false;return {report};}
 const frameReport=['Controller frame calibration checklist','Profile: '+settings.profile,'Verify each slot against the controller before importing.'];
 for(const kind of ['tool','base'])for(const mapping of settings[kind==='tool'?'tools':'bases'])
  frameReport.push((kind==='tool'?'TOOL_DATA':'BASE_DATA')+'['+mapping.slot+'] '+safeComment(frameDefinition(robot,kind,mapping.frameId).name)+' = '+frameLiteral(robot,model,kind,mapping.frameId));
 const review=['TAELOX DRAFT OLP PACKAGE','Not controller-certified. Do not run on hardware without independent controller and safety verification.','',...report.issues.map(item=>item.severity.toUpperCase()+' '+(item.targetId?'['+item.targetId+'] ':'')+item.message),'',...frameReport].join('\r\n')+'\r\n';
 const files={[name+'.src']:source,[name+'.dat']:data,'REVIEW.txt':review};
 return {name,source,data,files,report};
}
export function packageOlp(generated){
 if(!generated?.report?.ready||!generated.files)throw Error('Resolve OLP errors before packaging.');
 return zipFiles(generated.files);
}

// Restricted, line-oriented grammar. No evaluation, expressions, loops, calls,
// external axes, automatic I/O execution or arbitrary KRL interpretation.
const NUM='[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)';
const ID='[A-Z][A-Z0-9_]{0,23}';
const re=pattern=>new RegExp('^'+pattern+'$','i');
function readLines(text,label){
 if(typeof text!=='string'||text.length>2_000_000)throw Error(label+' is missing or too large (2 MB limit).');
 return text.replace(/^\uFEFF/,'').split(/\r?\n/).map((raw,index)=>({line:raw.split(';')[0].trim(),number:index+1})).filter(item=>item.line&&!/^&(ACCESS RVP|REL \d+)$/i.test(item.line));
}
function fail(file,row,message){throw Error(file+' line '+(row?.number??'?')+': '+message);}
function fields(text,expected,row,file){
 const values={};
 const match=/^\{(.+)\}$/.exec(text.trim());
 if(!match)fail(file,row,'Expected a literal structure.');
 for(const part of match[1].split(',')){
  const value=re('([A-Z][A-Z0-9]*)\\s+('+NUM+')').exec(part.trim());
  if(!value)fail(file,row,'Invalid numeric field.');
  const key=value[1].toUpperCase(),n=Number(value[2]);
  if(!expected.includes(key)||Object.hasOwn(values,key)||!Number.isFinite(n)||Math.abs(n)>1e8)fail(file,row,'Unexpected or invalid '+key+' field.');
  values[key]=n;
 }
 if(expected.some(key=>!Object.hasOwn(values,key)))fail(file,row,'Missing required structure fields.');
 return values;
}
const xyz=['X','Y','Z','A','B','C'],axes=['A1','A2','A3','A4','A5','A6'];
const poseFromFields=values=>Object.fromEntries(xyz.map(key=>[key.toLowerCase(),values[key]]));
function parseDat(text){
 const lines=readLines(text,'DAT'),head=lines.shift(),tail=lines.pop();
 const name=re('DEFDAT\\s+('+ID+')').exec(head?.line??'')?.[1]?.toUpperCase();
 if(!name||tail?.line.toUpperCase()!=='ENDDAT')fail('DAT',head,'Expected DEFDAT name and ENDDAT.');
 const points=new Map();
 for(const row of lines){
  const match=re('DECL\\s+(AXIS|FRAME|POS)\\s+('+ID+')\\s*=\\s*(\\{.+\\})').exec(row.line);
  if(!match)fail('DAT',row,'Unsupported declaration; only literal AXIS, FRAME and POS are accepted.');
  const type=match[1].toUpperCase(),id=match[2].toUpperCase();
  if(points.has(id)||points.size>=501)fail('DAT',row,'Duplicate or too many declarations.');
  const values=fields(match[3],type==='AXIS'?axes:type==='POS'?[...xyz,'S','T']:xyz,row,'DAT');
  if(type==='POS'&&(!Number.isInteger(values.S)||values.S<0||values.S>7||!Number.isInteger(values.T)||values.T<0||values.T>63))fail('DAT',row,'Status/Turn outside supported range.');
  points.set(id,{type,values});
 }
 return {name,points};
}
export function parseOlpPair(source,data){
 const {name,points}=parseDat(data),lines=readLines(source,'SRC'),head=lines.shift(),tail=lines.pop();
 if(re('DEF\\s+('+ID+')\\(\\)').exec(head?.line??'')?.[1]?.toUpperCase()!==name||tail?.line.toUpperCase()!=='END')fail('SRC',head,'DEF/DEFDAT names must match, with terminating END.');
 const commands=[],used=new Set();
 let tool=null,base=null,ptpSpeed=null,linSpeed=null,ptpApprox=null,linApprox=null,advance=null,initialized=false;
 for(const row of lines){
  const line=row.line;
  let match;
  if(re('BAS\\s*\\(#INITMOV\\s*,\\s*0\\)').test(line)){if(initialized||commands.length)fail('SRC',row,'Unexpected initialization.');initialized=true;continue;}
  if((match=re('\\$ADVANCE\\s*=\\s*(0|3)').exec(line))){if(commands.length||advance!==null)fail('SRC',row,'Advance must be declared once before movement.');advance=Number(match[1]);continue;}
  if((match=re('\\$(TOOL|BASE)\\s*=\\s*(.+)').exec(line))){
   const kind=match[1].toUpperCase(),value=match[2],table=re((kind==='TOOL'?'TOOL_DATA':'BASE_DATA')+'\\[(\\d+)\\]').exec(value);
   const parsed=table?{slot:Number(table[1])}:{pose:poseFromFields(fields(value,xyz,row,'SRC'))};
   if(table&&(!Number.isInteger(parsed.slot)||parsed.slot<1||parsed.slot>16))fail('SRC',row,'Controller frame slot outside supported range.');
   if(kind==='TOOL')tool=parsed;else base=parsed;continue;
  }
  if((match=re('BAS\\s*\\(#VEL_PTP\\s*,\\s*('+NUM+')\\)').exec(line))){ptpSpeed=Number(match[1]);if(!(ptpSpeed>=1&&ptpSpeed<=100))fail('SRC',row,'PTP speed outside 1–100%.');continue;}
  if((match=re('\\$VEL\\.CP\\s*=\\s*('+NUM+')').exec(line))){linSpeed=Number(match[1])*1000;if(!(linSpeed>=1&&linSpeed<=2000))fail('SRC',row,'LIN speed outside supported range.');continue;}
  if((match=re('\\$APO\\.(CPTP|CDIS)\\s*=\\s*('+NUM+')').exec(line))){
   const value=Number(match[2]),ptp=match[1].toUpperCase()==='CPTP';if(!(value>0&&value<=(ptp?100:1000)))fail('SRC',row,'Approximation outside supported range.');
   if(ptp)ptpApprox=value;else linApprox=value;continue;
  }
  if((match=re('(PTP|LIN)\\s+('+ID+')(?:\\s+(C_PTP|C_DIS))?').exec(line))){
   const motion=match[1].toUpperCase(),id=match[2].toUpperCase(),suffix=match[3]?.toUpperCase(),point=points.get(id);
   const speed=motion==='PTP'?ptpSpeed:linSpeed;
   if(!initialized||advance===null||!tool||!base||speed===null||!point||used.has(id)||commands.length>=501)fail('SRC',row,'Motion lacks initialization, speed, frames or a unique declared point.');
   if((motion==='PTP')!==(point.type==='AXIS'))fail('SRC',row,'Motion and declaration types do not match.');
   const approximation=suffix?(motion==='PTP'&&suffix==='C_PTP'?ptpApprox:motion==='LIN'&&suffix==='C_DIS'?linApprox:null):undefined;
   if(suffix&&(advance!==3||approximation===null))fail('SRC',row,'Approximation lacks matching parameter or advance run.');
   used.add(id);commands.push({id,motion,point,speed,tool,base,approximation,dwellSeconds:0,actions:[]});continue;
  }
  const last=commands.at(-1);
  if((match=re('WAIT SEC\\s+('+NUM+')').exec(line))){
   const value=Number(match[1]);
   if(!last||last.id==='P_START'||last.actions.length||last.dwellSeconds||!(value>0&&value<=3600))fail('SRC',row,'Unsupported dwell position or duration.');
   last.dwellSeconds=value;continue;
  }
  if((match=re('\\$OUT\\[(\\d+)\\]\\s*=\\s*(TRUE|FALSE)').exec(line))||(match=re('WAIT FOR\\s+\\$IN\\[(\\d+)\\]\\s*==\\s*(TRUE|FALSE)').exec(line))){
   const channel=Number(match[1]);if(!last||last.id==='P_START'||last.actions.length>=16||channel<1||channel>1024)fail('SRC',row,'Unsupported I/O position or channel.');
   last.actions.push({kind:/^\$OUT/i.test(line)?'out':'waitIn',channel,value:match[2].toUpperCase()==='TRUE'});continue;
  }
  fail('SRC',row,'Unsupported instruction: '+line.slice(0,100));
 }
 if(!commands.length||commands[0].id!=='P_START'||commands[0].motion!=='PTP'||commands[0].approximation!==undefined||commands[0].dwellSeconds||commands[0].actions.length)fail('SRC',head,'First motion must be exact PTP P_START.');
 if(commands.length<2||used.size!==points.size)fail('SRC',head,'Expected one or more locations and no unused declarations.');
 for(let i=1;i<commands.length;i++)if(commands[i].approximation!==undefined){
  const a=commands[i],b=commands[i+1];
  if(!b||a.motion!==b.motion||a.dwellSeconds||a.actions.length||JSON.stringify(a.tool)!==JSON.stringify(b.tool)||JSON.stringify(a.base)!==JSON.stringify(b.base))fail('SRC',head,'Approximation crosses an unsupported boundary.');
 }
 return {name,commands};
}

function resolveFrame(robot,model,settings,kind,reference){
 if(reference.slot!==undefined){
  const mapping=settings[kind==='tool'?'tools':'bases'].find(item=>item.slot===reference.slot);
  if(!mapping)throw Error('Unmapped controller '+kind+' slot '+reference.slot+'. Configure it first.');
  return mapping.frameId;
 }
 const desired=matrixFromPose(reference.pose);
 const matches=frameOptions(robot,kind).filter(frame=>{
  const actual=kind==='tool'?matrixFromPose(poseObject(frame.pose)):baseInRobot(robot,model,frame.id);
  const delta=poseDistance(desired,actual);return delta.distance<1e-6&&delta.angle<1e-6;
 });
 if(!matches.length)throw Error('Inline '+kind+' does not match an existing Taelox frame. Create the matching frame first.');
 // Robot base and WORLD may be geometrically identical; prefer built-in order.
 return matches[0].id;
}
export function importOlpPair(source,data,input){
 const robot=validateProject(input),model=definition(robot);requireRobot(model);
 const settings=robot.olp??defaultOlpSettings(),parsed=parseOlpPair(source,data);
 const [start,...commands]=parsed.commands;
 const startJoints=validateJoints(axes.map(key=>start.point.values[key]),model);
 resolveFrame(robot,model,settings,'tool',start.tool);resolveFrame(robot,model,settings,'base',start.base);
 let previous=startJoints;
 const targets=commands.map(command=>{
  const toolId=resolveFrame(robot,model,settings,'tool',command.tool),baseId=resolveFrame(robot,model,settings,'base',command.base);
  let joints;
  if(command.motion==='PTP')joints=validateJoints(axes.map(key=>command.point.values[key]),model);
  else{
   const wanted=baseWorldMatrix(robot,model,baseId).multiply(matrixFromPose(poseFromFields(command.point.values)));
   const result=inverse(wanted,previous,toolArgument(robot,toolId),model);
   if(!result.ok)throw Error(command.id+': Cartesian target could not be resolved from the preceding pose.');
   joints=validateJoints(result.joints,model);
  }
  const olp={...(command.point.type==='POS'?{status:command.point.values.S,turn:command.point.values.T}:{}),
   ...(command.approximation!==undefined?{approximation:command.approximation}:{}),...(command.actions.length?{actions:command.actions}:{})};
  const target={id:crypto.randomUUID(),name:command.id,motion:command.motion,speed:command.speed,joints,toolId,baseId,
   ...(command.dwellSeconds?{dwellSeconds:command.dwellSeconds}:{}),...(Object.keys(olp).length?{olp}:{})};
  validateOlpLocation(target);previous=joints;return target;
 });
 const candidate={...robot,startJoints,targets};
 const report=inspectOlp(candidate);
 if(!report.ready)throw Error('Imported path did not pass offline checks: '+report.issues.filter(item=>item.severity==='error').map(item=>item.message).join(' '));
 return {name:parsed.name,startJoints,targets,report};
}
