import { definition } from './models.js';
import { forward, poseFromMatrix } from './robot.js';
import { validateProject } from './project.js';
import { timingParameters } from './timing.js';
import { locationAssignment, frameDefinition, toolArgument, baseInRobot, tcpInBase, poseObject, DEFAULT_TOOL, ROBOT_BASE } from './frames.js';

const number = value => (Math.abs(value) < 0.0005 ? 0 : value).toFixed(3);
const axis = joints => `{${joints.map((q, i) => `A${i + 1} ${number(q)}`).join(', ')}}`;
const coordinates=pose=>'{'+Object.entries(pose).map(([key,value])=>key.toUpperCase()+' '+number(value)).join(', ')+'}';
const comment = text => text.replace(/[\r\n\t]/g, ' ').replace(/[^\x20-\x7E]/g, '_');
export function programName(name) {
  const clean = name.normalize('NFKD').replace(/[^a-zA-Z0-9_]+/g, '_').replace(/^_+|_+$/g, '').toUpperCase();
  return (`RS_${clean || 'STUDY'}`).slice(0, 24);
}

export function exportKRL(input, { pathName } = {}) {
  const project = validateProject(input);
  const model=definition(project);
  if(model.joints.length!==6||model.joints.some(j=>j.type!=='revolute'))throw new Error('KRL export requires a six-axis revolute robot.');
  const name = programName(pathName ?? project.name);
  const lines = [
    '&ACCESS RVP', '&REL 1', `DEF ${name}()`,
    model.id==='generic-6r-v1'?'; DRAFT - GENERIC 6R KINEMATICS, NOT A VALIDATED KUKA MODEL':`; DRAFT - ${comment(model.name)} - CONTROLLER VERIFICATION REQUIRED`,
    '; Review axis conventions, robot geometry, tool/base and configuration.',
    '; Cartesian S/T and external axes are not generated.',
    '; Simulation timings do not emulate a KUKA controller.',
    `; Study: ${comment(project.name)}`,
    ...(pathName ? [`; Path: ${comment(pathName)}`] : []),
    'BAS (#INITMOV,0)', '$ADVANCE = 0',
    `$TOOL = {X 0.000, Y 0.000, Z ${number(project.toolLength)}, A 0.000, B 0.000, C 0.000}`,
    '$BASE = {X 0.000, Y 0.000, Z 0.000, A 0.000, B 0.000, C 0.000}',
    'BAS (#VEL_PTP,10)', '; Initial joint position', `PTP ${axis(project.startJoints)}`, '',
  ];
  let lastTool=DEFAULT_TOOL,lastBase=ROBOT_BASE;
  project.targets.forEach((target, i) => {
    lines.push(`; ${String(i + 1).padStart(2, '0')} ${comment(target.name)}`);
    const {accelerationPct,dwellSeconds}=timingParameters(target);
    if(target.accelerationPct!==undefined)lines.push('; Simulation ramp: '+number(accelerationPct)+'% (not mapped to controller acceleration)');
    const {toolId,baseId}=locationAssignment(target);
    if(toolId!==lastTool){
      const tool=frameDefinition(project,'tool',toolId);
      lines.push('; Tool: '+comment(tool.name),'$TOOL = '+coordinates(poseObject(tool.pose)));
      lastTool=toolId;
    }
    if(baseId!==lastBase){
      const base=frameDefinition(project,'base',baseId);
      lines.push('; Base: '+comment(base.name),'$BASE = '+coordinates(poseFromMatrix(baseInRobot(project,model,baseId))));
      lastBase=baseId;
    }
    if (target.motion === 'PTP') {
      lines.push(`BAS (#VEL_PTP,${number(target.speed)})`, `PTP ${axis(target.joints)}`);
    } else {
      const pose=tcpInBase(project,model,baseId,forward(target.joints,toolArgument(project,toolId),model).tcp);
      const fields = Object.entries(pose).map(([key, value]) => `${key.toUpperCase()} ${number(value)}`).join(', ');
      lines.push(`$VEL.CP = ${(target.speed / 1000).toFixed(4)}`, `LIN {${fields}}`);
    }
    if(dwellSeconds>0)lines.push('WAIT SEC '+dwellSeconds.toFixed(6).replace(/0+$/,'').replace(/\.$/,'.0'));
    lines.push('');
  });
  lines.push('END', '');
  return { name, filename: `${name}.src`, source: lines.join('\n') };
}
