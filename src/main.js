import './style.css';
import './welcome.css';
import { forward as fk, inverse as ik, poseFromMatrix, matrixFromPose } from './robot.js';
import { definition } from './models.js';
import { Studies } from './studies.js';
import { importGeometry, parseGLB, fromBase64 } from './geometry.js';
import { extractJointMetadata } from './jt-kinematics.js';
import { KinematicsEditor } from './kinematics-editor.js';
import { createBlankStudy, upgradeProject } from './project.js';
import { createLibraryRobot, libraryRobotModel, robotResource, ROBOT_RESOURCES } from './library.js';
import { compileProgram, sampleProgram, traceProgram } from './motion.js';
import { exportKRL } from './krl.js';
import { Viewport } from './viewport.js';

const $ = id => document.getElementById(id);
const icon = name => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const escape = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fixed = (value, digits = 1) => (Math.abs(value) < 0.5 * 10 ** -digits ? 0 : value).toFixed(digits);
let project = createBlankStudy();
let motion = project;
let studies;
const placementFields = ['x','y','z','a','b','c'];
const robotName = () => motion === project ? definition(project).name : motion.name;
const instanceResource = instance => robotResource(instance.resourceId, instance.resourceVersion, studies.store.resources);
const activeModel = () => motion === project ? definition(project) : libraryRobotModel(motion, instanceResource(motion));
function motionProject(world = true) {
  if (motion === project) {
    const { libraryRobots, ...document } = project;
    return { ...document, version: 3 };
  }
  const robot = world ? activeModel() : instanceResource(motion).model;
  return { ...motion, version: 3, model: robot.id, robot: robot.joints.length ? robot : null, name: project.name,
    units: 'mm', worldFrameId: project.worldFrameId, mechanismId: motion.id, geometry: [] };
}
let JOINTS=activeModel().joints, HOME=activeModel().home;
const forward=(q,tool)=>fk(q,tool,activeModel());
const inverse=(pose,q,tool)=>ik(pose,q,tool,activeModel());
let selectedObject=null;
const expandedFiles=new Set(),expandedNodes=new Set();
let selectedId = motion.targets[0]?.id ?? null;
let program;
let programError = '';
let traces = [];
let playing = false;
let elapsed = 0;
let activeTarget = null;
let viewport;
let toastTimer;
let viewportAttempted=false;

function toast(message, error = false) {
  $('toast').textContent = message;
  $('toast').classList.toggle('error', error);
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, error ? 6500 : 3200);
}

function persist() {
  studies?.markDirty();
}

function solverStatus(message = 'Joint limits OK', error = false) {
  $('solver-status').classList.toggle('error', error);
  $('solver-status').lastElementChild.textContent = message;
}

function renderLive() {
  if(!JOINTS.length){
    for(const key of ['x','y','z','a','b','c'])$(`live-${key}`).textContent='—';
    if (motion === project) viewport?.update([],0);
    else viewport?.updateLibraryRobot(motion,true);
    return;
  }
  motion.currentJoints.forEach((q, i) => {
    const input = $(`joint-${i}`);
    if (document.activeElement !== input) input.value = fixed(q, 2);
    $(`slider-${i}`).value = q;
  });
  const pose = poseFromMatrix(forward(motion.currentJoints, motion.toolLength).tcp);
  Object.entries(pose).forEach(([key, value]) => {
    $(`live-${key}`).textContent = fixed(value) + ('abc'.includes(key) ? '°' : '');
    const input = $(`tcp-${key}`);
    if (document.activeElement !== input) input.value = fixed(value, 2);
  });
  if (motion === project) viewport?.update(motion.currentJoints, motion.toolLength);
  else viewport?.updateLibraryRobot(motion, true);
}

function setJoints(joints, save = true) {
  motion.currentJoints = [...joints];
  renderLive();
  solverStatus();
  if (save) persist();
}

function renderTransport() {
  $('play').innerHTML = icon(playing ? 'pause' : 'play');
  $('play').setAttribute('aria-label', playing ? 'Pause simulation' : 'Play simulation');
  $('timeline').max = program?.duration || 1;
  $('timeline').value = elapsed;
  $('timeline').disabled = !program?.segments.length;
  $('play').disabled = !program?.segments.length;
  $('playback-time').textContent = `${fixed(elapsed)} / ${fixed(program?.duration || 0)} s`;
}

function stop() {
  if (playing) { playing = false; persist(); }
  renderTransport();
}

function redrawPath() {
  viewport?.setPath(traces, motion.targets, motion.toolLength, selectedId, activeModel());
}

function selectedTarget() { return motion.targets.find(target => target.id === selectedId); }

function selectTarget(id) {
  selectedId = id;
  renderRows();
  renderOperations();
  redrawPath();
}

function renderRows() {
  $('target-count').textContent = motion.targets.length;
  $('empty-targets').hidden = motion.targets.length !== 0;
  $('targets-body').innerHTML = motion.targets.map((target, i) => {
    const pose = poseFromMatrix(forward(target.joints, motion.toolLength).tcp);
    return `<tr data-id="${escape(target.id)}" class="${target.id === selectedId ? 'selected' : ''} ${target.id === activeTarget ? 'current' : ''}">
      <td class="target-index">${String(i + 1).padStart(2, '0')}</td>
      <td><input class="target-name" aria-label="Target ${i + 1} name" maxlength="64" value="${escape(target.name)}"/></td>
      <td><select class="motion-select ${target.motion === 'LIN' ? 'lin' : ''}" aria-label="Target ${i + 1} motion"><option${target.motion === 'PTP' ? ' selected' : ''}>PTP</option><option${target.motion === 'LIN' ? ' selected' : ''}>LIN</option></select></td>
      <td class="speed-cell"><input type="number" class="target-speed" aria-label="Target ${i + 1} speed" min="1" max="${target.motion === 'PTP' ? 100 : 2000}" value="${target.speed}"/><small>${target.motion === 'PTP' ? '%' : 'mm/s'}</small></td>
      <td class="target-position">${fixed(pose.x, 0)} ${fixed(pose.y, 0)} ${fixed(pose.z, 0)}</td>
      <td><button class="target-go" aria-label="Go to ${escape(target.name)}">Go ${icon('arrow')}</button></td></tr>`;
  }).join('');
  const index = motion.targets.findIndex(target => target.id === selectedId);
  $('target-up').disabled = index <= 0;
  $('target-down').disabled = index < 0 || index === motion.targets.length - 1;
  $('delete-target').disabled = index < 0;
  $('update-target').disabled = index < 0;
}

function compile() {
  stop();
  elapsed = 0;
  activeTarget = null;
  try {
    program = compileProgram(motionProject());
    traces = traceProgram(program, motion.toolLength);
    programError = '';
    $('program-status').replaceChildren();
    const dot = document.createElement('span');
    dot.className = 'status-dot';
    $('program-status').append(dot, document.createTextNode(!JOINTS.length ? (motion === project ? 'Import geometry or insert a resource' : 'Static resource') : program.segments.length ? 'Motion program ready' : 'Teach a target to begin'));
    $('program-status').classList.remove('error');
  } catch (error) {
    program = null;
    traces = [];
    programError = error.message;
    $('program-status').textContent = 'LIN path unresolved · Edit target or use PTP';
    $('program-status').classList.add('error');
    toast(programError, true);
  }
  let exportError='';
  try{$('krl-preview').textContent=programError?`Export blocked: ${programError}`:exportKRL(motionProject(false)).source;}
  catch(error){exportError=error.message;$('krl-preview').textContent=exportError;}
  $('export-krl').disabled = Boolean(programError||exportError) || !motion.targets.length;
  $('teach-target').disabled = !JOINTS.length || motion.targets.length >= 500;
  renderTransport();
  renderRows();
  renderOperations();
  redrawPath();
}

function changed() {
  compile();
  persist();
}

function switchTab(buttons, panels, selected) {
  buttons.forEach((id, i) => {
    $(id).classList.toggle('active', i === selected);
    $(id).setAttribute('aria-selected', i === selected ? 'true' : 'false');
    $(panels[i]).hidden = i !== selected;
  });
}

function download(filename, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function moveTCP(pose) {
  stop();
  const solution = inverse(matrixFromPose(pose), motion.currentJoints, motion.toolLength);
  if (!solution.ok) {
    solverStatus('TCP unreachable from this configuration', true);
    toast('No joint solution found within the model limits. The robot pose was kept.', true);
    return;
  }
  setJoints(solution.joints);
  solverStatus(`IK solved · ${(solution.positionError * 1000).toFixed(2)} mm residual`);
}

function buildJog() {
 JOINTS=activeModel().joints;HOME=activeModel().home;
 const empty=!JOINTS.length;
 for(const id of ['home','set-start','apply-tcp','tool-length','tcp-tab','open-robot-center'])$(id).disabled=empty;
 $('cartesian-buttons').querySelectorAll('button').forEach(button=>button.disabled=empty);
 if(empty)$('robot-center').hidden=true;
 $('active-model').textContent=robotName();
 $('robot-center-model').textContent=robotName();
 $('joint-inputs').innerHTML=JOINTS.map((joint,i)=>`<div class="joint-row"><label class="joint-label" for="joint-${i}"><strong>${escape(joint.name)}</strong><span>${joint.type==='prismatic'?'Linear':'Revolute'}</span><div class="joint-value"><input id="joint-${i}" data-joint="${i}" type="number" min="${joint.min}" max="${joint.max}" step=".1" aria-label="${escape(joint.name)} joint angle"><span>${joint.type==='prismatic'?'mm':'°'}</span></div></label><input id="slider-${i}" data-joint="${i}" class="joint-slider" type="range" min="${joint.min}" max="${joint.max}" step=".1" aria-label="${escape(joint.name)} joint slider"><div class="joint-limits"><span>${fixed(joint.min)}</span><span>${fixed(joint.max)}</span></div></div>`).join('');
}
buildJog();
$('tcp-inputs').innerHTML=['x','y','z','a','b','c'].map(key=>`<label>${key.toUpperCase()}<input id="tcp-${key}" aria-label="TCP ${key.toUpperCase()}" type="number" step=".1"></label>`).join('');
$('cartesian-buttons').innerHTML=['x','y','z'].flatMap(key=>[-1,1].map(sign=>`<button data-axis="${key}" data-sign="${sign}" aria-label="Jog ${key.toUpperCase()} ${sign<0?'minus':'plus'}">${key.toUpperCase()} ${sign<0?'−':'+'}</button>`)).join('');
function jointInput(event) {
 const input=event.target;if(!input.hasAttribute('data-joint'))return;
 if(input.type==='number'&&event.type==='input'&&(!input.value.trim()||!Number.isFinite(Number(input.value))))return;
 const i=Number(input.dataset.joint),joint=JOINTS[i],value=Number(input.value);
 stop();
 if(!input.value.trim()||!Number.isFinite(value)||value<joint.min||value>joint.max){toast(`${joint.name}: enter a value within the joint limits.`,true);input.value=motion.currentJoints[i];return;}
 const q=[...motion.currentJoints];q[i]=value;setJoints(q);
}
$('joint-inputs').addEventListener('input',jointInput);$('joint-inputs').addEventListener('change',jointInput);

$('joints-tab').addEventListener('click', () => switchTab(['joints-tab', 'tcp-tab'], ['joints-control', 'tcp-control'], 0));
$('tcp-tab').addEventListener('click', () => { renderLive(); switchTab(['joints-tab', 'tcp-tab'], ['joints-control', 'tcp-control'], 1); });
$('targets-tab').addEventListener('click', () => switchTab(['targets-tab', 'code-tab'], ['targets-panel', 'code-panel'], 0));
$('code-tab').addEventListener('click', () => switchTab(['targets-tab', 'code-tab'], ['targets-panel', 'code-panel'], 1));
$('home').addEventListener('click', () => { stop(); setJoints(HOME); });
$('set-start').addEventListener('click', () => { motion.startJoints = [...motion.currentJoints]; changed(); toast('Program start set to the current joint position.'); });
$('teach-target').addEventListener('click', () => {
  if (!JOINTS.length || motion.targets.length >= 500) return;
  stop();
  const target = { id: crypto.randomUUID(), name: `Target ${String(motion.targets.length + 1).padStart(2, '0')}`, joints: [...motion.currentJoints], motion: 'PTP', speed: 30 };
  motion.targets.push(target);
  selectedId = target.id;
  changed();
  switchTab(['targets-tab', 'code-tab'], ['targets-panel', 'code-panel'], 0);
  $('targets-body').lastElementChild?.scrollIntoView({ block: 'nearest' });
  toast('Current joint position taught as a new target.');
});
$('update-target').addEventListener('click', () => {
  const target = selectedTarget();
  if (!target) return;
  target.joints = [...motion.currentJoints];
  changed();
  toast(`Updated “${target.name}” with the current pose.`);
});
$('delete-target').addEventListener('click', () => {
  const index = motion.targets.findIndex(target => target.id === selectedId);
  if (index < 0) return;
  motion.targets.splice(index, 1);
  selectedId = motion.targets[Math.min(index, motion.targets.length - 1)]?.id ?? null;
  changed();
});
for (const [id, direction] of [['target-up', -1], ['target-down', 1]]) {
  $(id).addEventListener('click', () => {
    const i = motion.targets.findIndex(target => target.id === selectedId);
    if (i < 0 || i + direction < 0 || i + direction >= motion.targets.length) return;
    [motion.targets[i], motion.targets[i + direction]] = [motion.targets[i + direction], motion.targets[i]];
    changed();
  });
}

$('targets-body').addEventListener('click', event => {
  const row = event.target.closest('tr');
  if (!row) return;
  if (event.target.closest('.target-go')) {
    stop();
    selectedId = row.dataset.id;
    setJoints(selectedTarget().joints);
    renderRows();
    redrawPath();
  } else if (!event.target.closest('input,select')) selectTarget(row.dataset.id);
});
$('targets-body').addEventListener('change', event => {
  const row = event.target.closest('tr');
  const target = motion.targets.find(t => t.id === row?.dataset.id);
  if (!target) return;
  const input = event.target;
  if (input.classList.contains('target-name')) {
    if (!input.value.trim()) { input.value = target.name; return; }
    target.name = input.value.trim().slice(0, 64);
  } else if (input.classList.contains('motion-select')) {
    target.motion = input.value;
    target.speed = target.motion === 'PTP' ? 30 : 150;
  } else if (input.classList.contains('target-speed')) {
    const value = Number(input.value);
    if (!input.value.trim() || !Number.isFinite(value) || value < 1 || value > (target.motion === 'PTP' ? 100 : 2000)) {
      input.value = target.speed;
      toast('Enter a speed of 1–100% for PTP, or 1–2000 mm/s for LIN.', true);
      return;
    }
    target.speed = value;
  }
  selectedId = target.id;
  changed();
});

$('apply-tcp').addEventListener('click', () => {
  const entries = ['x', 'y', 'z', 'a', 'b', 'c'].map(key => [key, $(`tcp-${key}`).value]);
  if (entries.some(([, value]) => !value.trim() || !Number.isFinite(Number(value)))) {
    toast('Enter finite numbers for all six TCP coordinates.', true);
    return;
  }
  moveTCP(Object.fromEntries(entries.map(([key, value]) => [key, Number(value)])));
});
$('cartesian-buttons').addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  const pose = poseFromMatrix(forward(motion.currentJoints, motion.toolLength).tcp);
  pose[button.dataset.axis] += Number(button.dataset.sign) * Number($('jog-step').value);
  moveTCP(pose);
});
$('tool-length').addEventListener('change', event => {
  const value = Number(event.target.value);
  if (!event.target.value.trim() || !Number.isFinite(value) || value < 0 || value > 500) {
    event.target.value = motion.toolLength;
    toast('Enter a TCP offset between 0 and 500 mm.', true);
    return;
  }
  motion.toolLength = value;
  changed();
  renderLive();
});

function togglePlayback() {
  if (!program?.segments.length) return;
  if (playing) { stop(); return; }
  if (elapsed >= program.duration) elapsed = 0;
  const state = sampleProgram(program, elapsed);
  setJoints(state.joints, false);
  activeTarget = state.targetId;
  playing = true;
  renderTransport();
}
$('play').addEventListener('click', togglePlayback);
$('reset-playback').addEventListener('click', () => {
  stop();
  elapsed = 0;
  activeTarget = null;
  setJoints(motion.startJoints);
  renderTransport();
  renderRows();
});
$('timeline').addEventListener('input', event => {
  const requestedTime = Number(event.target.value);
  stop();
  elapsed = requestedTime;
  if (program) {
    const state = sampleProgram(program, elapsed);
    activeTarget = state.targetId;
    setJoints(state.joints);
  }
  renderTransport();
  renderRows();
});

$('project-name').addEventListener('change', event => {
  project.name = event.target.value.trim().slice(0, 64) || 'Untitled study';
  event.target.value = project.name;
  changed();
});
$('export-krl').addEventListener('click', () => {
  if (programError || !motion.targets.length) return;
  const file = exportKRL(motionProject(false));
  download(file.filename, file.source, 'text/plain');
  toast('Draft KRL exported.');
});
for (const id of ['help']) $(id).addEventListener('click', () => { stop(); $('about-dialog').showModal(); });
for (const name of ['iso', 'top', 'front']) $(`view-${name}`).addEventListener('click', () => {
  viewport?.fit(name);
  for (const button of document.querySelectorAll('[id^=view-]')) button.classList.toggle('selected', button.id === `view-${name}`);
});
for (const [id, object] of [['show-robot', 'robot'], ['show-table', 'station'], ['show-path', 'path'], ['show-grid', 'grid']]) {
  $(id).addEventListener('change', event => {
    if (!viewport) return;
    if (object === 'robot') {
      viewport.showRobotGraphics(event.target.checked);
      renderLive();
      return;
    }
    viewport[object].visible = event.target.checked;
    if (object === 'path') viewport.markers.visible = event.target.checked;
  });
}
document.addEventListener('keydown', event => {
  if ($('workspace').hidden||event.target.closest('input,select,textarea,button') || document.querySelector('dialog[open]') || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
  if (event.code === 'Space') { event.preventDefault(); togglePlayback(); }
  if (event.key.toLowerCase() === 't') $('teach-target').click();
  if (event.key.toLowerCase() === 'f') viewport?.fit();
});
$('project-name').value=project.name;$('tool-length').value=motion.toolLength;
compile();renderLive();renderObjects();
let lastFrame = performance.now();
function animate(now) {
  if (playing && program) {
    // A hidden browser tab pauses the visual clock instead of skipping the program.
    const delta = Math.min((now - lastFrame) / 1000, 0.1);
    elapsed = Math.min(program.duration, elapsed + delta * Number($('playback-rate').value));
    const state = sampleProgram(program, elapsed);
    setJoints(state.joints, false);
    if (state.targetId !== activeTarget) {
      activeTarget = state.targetId;
      for (const row of $('targets-body').children) row.classList.toggle('current', row.dataset.id === activeTarget);
    }
    if (elapsed >= program.duration) { playing = false; persist(); }
    renderTransport();
  }
  lastFrame = now;
  if(!$('workspace').hidden)viewport?.render();
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);

function renderOperations() {
 $('object-status').textContent=`${project.geometry?.length??0} imported files · ${motion.targets.length} locations`;
 $('operations-tree').innerHTML=`<div class="op-root">${icon('open')} ${escape(project.name)}</div>`+(JOINTS.length?`<div class="op-root">${icon('robot')} ${escape(robotName())}</div>`:'')+motion.targets.map(target=>`<div class="op-target ${target.id===selectedId?'active':''}" data-target="${escape(target.id)}"><small>${target.motion}</small><span>${escape(target.name)}</span></div>`).join('');
}

function selectRobot(robot) {
  if (motion !== robot) {
    stop();
    motion = robot;
    selectedId = motion.targets[0]?.id ?? null;
    buildJog();
    $('tool-length').value = motion.toolLength;
    compile();
    renderLive();
  }
  const libraryRobot = robot !== project;
  selectedObject = null;
  $('asset-properties').hidden = true;
  $('library-robot-properties').hidden = !libraryRobot;
 $('remove-library-robot').textContent = libraryRobot && !JOINTS.length ? 'Remove resource' : 'Remove robot';
  $('selection-properties').textContent = libraryRobot ? `${robot.name} · Resource v${robot.resourceVersion}` : robotName();
  viewport?.selectLibraryRobot(libraryRobot ? robot.id : null);
  if (libraryRobot) {
    $('library-robot-name').value = robot.name;
    placementFields.forEach((key, index) => { $(`library-robot-${key}`).value = robot.pose[index]; });
  }
  renderObjects();
}

function selectObject(id,path='') {
 selectedObject={id,path};viewport?.selectObject(id,path);renderObjects();
 const asset=project.geometry.find(a=>a.id===id);if(!asset)return;
 const entry=viewport?.assets.get(id);const node=entry?.nodes.find(n=>n.path===path);
 $('selection-properties').textContent=`${node?.name??asset.name} · ${Math.round(asset.triangles??0).toLocaleString()} triangles${asset.metadata?` · JT ${asset.metadata.version} tessellation`:''}`;
 $('library-robot-properties').hidden = true;
 $('asset-properties').hidden=false;$('asset-name').value=asset.name;$('asset-units').value=asset.units;$('asset-up').value=asset.upAxis;
 ['x','y','z','a','b','c'].forEach((key,i)=>{$(`asset-${key}`).value=i<3?asset.position[i]:asset.rotation[i-3];});
}
function renderObjects() {
 const filter=$('object-filter').value.trim().toLowerCase();
 const local = definition(project);
 let html = local.joints.length && local.name.toLowerCase().includes(filter)
   ? `<button class="object-row robot-row ${motion === project ? 'active' : ''}" data-local-robot aria-pressed="${motion === project}">${icon('robot')}<span class="node-label">${escape(local.name)}</span><small>${local.joints.length} DOF</small></button>`
   : '';
 for (const robot of project.libraryRobots ?? []) {
   if (!robot.name.toLowerCase().includes(filter)) continue;
   html += `<div class="object-row library-robot-row ${motion === robot ? 'active' : ''}" data-library-robot="${escape(robot.id)}">
     <input type="checkbox" data-robot-visible aria-label="Show ${escape(robot.name)}"${robot.visible ? ' checked' : ''}>
     <button class="robot-row" data-select-robot aria-pressed="${motion === robot}">${icon('robot')}<span class="node-label">${escape(robot.name)}</span><small>v${robot.resourceVersion}</small></button>
   </div>`;
 }
 for(const asset of project.geometry??[]) {
  const entry=viewport?.assets.get(asset.id);const open=expandedFiles.has(asset.id)||filter;
  html+=`<div class="object-file"><div class="object-row ${selectedObject?.id===asset.id&&!selectedObject.path?'active':''}" data-asset="${escape(asset.id)}"><button class="disclosure" data-expand-file>${open?'▾':'▸'}</button><input type="checkbox" data-visible${asset.visible?' checked':''} aria-label="Show ${escape(asset.name)}">${icon('cube')}<span class="node-label">${escape(asset.name)}</span><small>${asset.format.toUpperCase()}</small></div>`;
  if(open&&entry) {
   const descendants=new Set();
   for(const n of entry.nodes)if(n.object.isMesh){let path=n.path;while(path){descendants.add(path);path=path.includes('/')?path.slice(0,path.lastIndexOf('/')):'';}}
   const nodes=entry.nodes.filter(n=>n.path!=='0'&&descendants.has(n.path)&&(n.object.name||n.mesh));
   for(const node of nodes) {
    if(filter&&!node.name.toLowerCase().includes(filter))continue;
    const namedAncestors=nodes.filter(n=>node.path.startsWith(n.path+'/'));
    if(!filter&&namedAncestors.some(n=>!expandedNodes.has(asset.id+':'+n.path)))continue;
    const depth=namedAncestors.length+1;
    html+=`<div class="object-row ${selectedObject?.id===asset.id&&selectedObject.path===node.path?'active':''}" style="padding-left:${Math.min(depth,8)*12+7}px" data-asset="${escape(asset.id)}" data-path="${node.path}"><button class="disclosure" data-expand-node>${node.children?(expandedNodes.has(asset.id+':'+node.path)?'▾':'▸'):'·'}</button><input type="checkbox" data-node-visible${!asset.hiddenNodes.includes(node.path)?' checked':''} aria-label="Show component ${escape(node.name)}">${icon('cube')}<span class="node-label">${escape(node.name)}</span></div>`;
   }
  }
  html+='</div>';
 }
 if(!html)html+=filter?'<p class="empty-hint">No matching objects.</p>':'<p class="empty-hint">Import geometry or insert a resource from Global Libraries.</p>';
 $('object-tree').innerHTML=html;
 $('object-status').textContent=`${project.geometry?.length??0} imported files · ${motion.targets.length} locations`;
}
async function replaceStudy(candidate) {
 candidate=upgradeProject(candidate,studies.store.resources);
 const scenes=await Promise.all(candidate.geometry.map(asset=>parseGLB(fromBase64(asset.base64))));
 if(!viewportAttempted){
  viewportAttempted=true;
  try{viewport=new Viewport($('viewport'),selectTarget);viewport.station.visible=false;viewport.grid.visible=false;viewport.onObjectSelect=selectObject;
   viewport.onRobotSelect=id=>{const robot=project.libraryRobots?.find(entry=>entry.id===id);if(robot)selectRobot(robot);};}
  catch(error){$('webgl-error').hidden=false;toast(`3D setup: ${error.message}`,true);}
 }
 stop();for(const id of viewport?.assets.keys()??[])viewport.removeAsset(id);
 for (const id of viewport?.libraryRobots.keys() ?? []) viewport.removeLibraryRobot(id);
 viewport?.highlight(null);
 project=candidate;motion=project;selectedId=motion.targets[0]?.id??null;selectedObject=null;
 expandedFiles.clear();expandedNodes.clear();$('object-filter').value='';$('selection-properties').textContent='No object selected.';
 buildJog();await viewport?.setModel(definition(project));
 for(let i=0;i<project.geometry.length;i++)await viewport?.addAsset(project.geometry[i],scenes[i]);
 const robots = project.libraryRobots ?? [];
 if (viewport && robots.length) {
   const loaded = await Promise.allSettled(robots.map(robot => viewport.addLibraryRobot(robot,instanceResource(robot),asset=>studies.store.assetData(asset))));
   if (loaded.some(result => result.status === 'rejected')) toast('Some library resource geometry could not be loaded. Reopen the Study to retry.', true);
 }
 $('project-name').value=project.name;$('tool-length').value=motion.toolLength;$('asset-properties').hidden=true;$('library-robot-properties').hidden=true;
 compile();renderLive();renderObjects();
 if (!JOINTS.length && robots.length) selectRobot(robots[0]);
 viewport?.resize();viewport?.fit();
}
async function applyMechanism(model) {
 stop();
 if(project.robot?.assetId)viewport?.resetAssetPose(project.robot.assetId);
 if(model.assetId){
  const asset=project.geometry.find(a=>a.id===model.assetId);
  if(!viewport)throw new Error('A 3D viewport is required to review and bind moving components.');
  model.baseMatrix=viewport.placement(asset).toArray();viewport.bindModel(model);
 }
 project.robot=model;project.model=model.id;project.mechanismId=crypto.randomUUID();
 motion=project;
 motion.currentJoints=[...model.home];motion.startJoints=[...model.home];motion.targets=[];
 selectedId=null;
 $('tool-length').value = motion.toolLength;
 buildJog();await viewport?.setModel(model);changed();renderLive();renderObjects();viewport?.fit();
 selectRobot(project);
 $('robot-center').hidden=false;
 toast('Mechanism applied. Jog each joint to verify the link bindings and direction.');
}
const editor=new KinematicsEditor({getProject:()=>project,getViewport:()=>viewport,onApply:applyMechanism,download});
$('open-kinematics').onclick=()=>{stop();editor.open(selectedObject?.id);};
const libraryDialog = $('global-libraries-dialog');
const resourceList = $('library-resource-list');
const insertResource = $('insert-library-robot');
const openPublish = $('open-publish-resource');
const publishDialog = $('publish-resource-dialog');
const publishSource = $('publish-resource-source');
const publishType = $('publish-resource-type');
const publishName = $('publish-resource-name');
const publishButton = $('publish-resource');
const cancelPublish = $('cancel-publish-resource');
const jtAssets = () => project.geometry.filter(asset => asset.format === 'jt');
let publishId;
let libraryRequest = 0;

function showLibraryError(error) {
  $('library-error').textContent = error.message;
  $('library-error').hidden = false;
}

async function openLibrary(selectResource) {
  const request = ++libraryRequest;
  stop();
  $('library-error').hidden = true;
  openPublish.disabled = !jtAssets().length;
  const builtIn = ROBOT_RESOURCES.map(({ id, version, model }) => ({ id, version, name: model.name }));
  const options = resources => resources.map(({ id, version, name }) => new Option(`${name} · v${version}`, `${id}@${version}`));
  resourceList.replaceChildren(...options(builtIn));
  insertResource.disabled = true;
  libraryDialog.showModal();
  try {
    const resources = await studies.store.listResources();
    if (!libraryDialog.open || request !== libraryRequest) return;
    resourceList.append(...options(resources));
    if (selectResource) resourceList.value = `${selectResource.id}@${selectResource.version}`;
  } catch (error) {
    if (libraryDialog.open && request === libraryRequest) showLibraryError(error);
  } finally {
    if (request === libraryRequest) insertResource.disabled = false;
  }
}

$('open-global-libraries').onclick = () => openLibrary();
insertResource.onclick = async () => {
  const [id, version] = resourceList.value.split('@');
  const robots = project.libraryRobots ?? [];
  try {
    insertResource.disabled = true;
    $('close-library').disabled = openPublish.disabled = true;
    const resource = await studies.store.getResource(id, Number(version));
    const robot = createLibraryRobot(resource, robots, Boolean(project.mechanismId || project.geometry.length));
    await viewport?.addLibraryRobot(robot, resource, asset => studies.store.assetData(asset));
    project.version = 4;
    project.libraryRobots = [...robots, robot];
    libraryDialog.close();
    selectRobot(robot);
    persist();
    viewport?.fit();
  } catch (error) {
    showLibraryError(error);
  } finally {
    insertResource.disabled = $('close-library').disabled = false;
    openPublish.disabled = !jtAssets().length;
  }
};
libraryDialog.addEventListener('cancel', event => { if ($('close-library').disabled) event.preventDefault(); });
$('close-library').onclick = () => libraryDialog.close();

function publicationSource() {
  const asset = jtAssets().find(entry => entry.id === publishSource.value);
  return { asset, model: project.robot?.assetId === asset?.id ? project.robot : null };
}
publishSource.onchange = () => {
  const { model } = publicationSource();
  publishType.options[0].disabled = !model;
  publishType.value = model ? 'mechanism' : 'static';
  publishType.onchange();
};
publishType.onchange = () => {
  const { asset, model } = publicationSource();
  const articulated = publishType.value === 'mechanism';
  publishName.value = (articulated ? model.name : asset.name.replace(/\.jt$/i, '')).slice(0, 64);
  $('publish-resource-details').textContent = articulated
    ? `${model.joints.length} joints and their component bindings will be published at the reference pose. Verify joint direction and travel in Robot Center before publishing.`
    : 'This file will be published as static geometry. Apply a mechanism in Kinematics Editor to publish it with moving joints.';
  $('publish-resource-error').hidden = true;
};
openPublish.onclick = () => {
  const assets = jtAssets();
  if (!assets.length) return;
  publishSource.replaceChildren(...assets.map(asset => new Option(asset.name, asset.id)));
  publishSource.value = assets.find(asset => asset.id === project.robot?.assetId)?.id ?? assets[0].id;
  publishId = `jt-${crypto.randomUUID()}`;
  publishSource.onchange();
  libraryDialog.close();
  publishDialog.showModal();
};
cancelPublish.onclick = () => publishDialog.close();
publishDialog.addEventListener('cancel', event => { if (publishButton.disabled) event.preventDefault(); });
$('publish-resource-form').onsubmit = async event => {
  event.preventDefault();
  const source = publicationSource();
  const model = publishType.value === 'mechanism' ? source.model : null;
  const name = publishName.value.trim();
  if (!name || !source.asset || publishButton.disabled) return;
  publishButton.disabled = cancelPublish.disabled = publishSource.disabled = publishType.disabled = publishName.disabled = true;
  $('publish-resource-error').hidden = true;
  try {
    const resource = await studies.store.publishResource(publishId, { ...model, name, joints: model?.joints ?? [] }, source.asset, project.toolLength);
    publishDialog.close();
    toast(`Published ${resource.model.name} · v${resource.version} to Global Libraries.`);
    await openLibrary(resource);
  } catch (error) {
    $('publish-resource-error').textContent = error.message;
    $('publish-resource-error').hidden = false;
  } finally {
    publishButton.disabled = cancelPublish.disabled = publishSource.disabled = publishType.disabled = publishName.disabled = false;
  }
};
$('import-geometry').onclick=()=>{stop();$('geometry-file').click();};
$('geometry-file').onchange=async event=>{
 const files=[...event.target.files];if(!files.length)return;
 let last=null;
 $('import-progress').hidden=false;
 try {
  for(const file of files) {
   if(project.geometry.length>=50)throw new Error('A study can contain up to 50 imported files.');
   $('import-progress').textContent=`Reading ${file.name}…`;
   const {asset,scene}=await importGeometry(file);
   if(project.geometry.reduce((sum,a)=>sum+a.base64.length,asset.base64.length)>160*1024*1024)throw new Error('The study geometry limit is 120 MB.');
   await viewport?.addAsset(asset,scene);project.geometry.push(asset);expandedFiles.add(asset.id);last=asset;
  }
  persist();renderObjects();viewport?.fit();
  if(last){selectObject(last.id);let devices=[];
   try{devices=extractJointMetadata(last.metadata,last.name);}catch(error){
    toast(`Geometry imported. ${error.message}`,true);
    return;
   }
   if(devices.length){toast(`Imported ${last.name}: ${devices[0].joints.length} joint definitions found. Review them before applying.`);editor.open(last.id);}
   else if(last.format==='jt')toast('JT geometry imported. No supported joint definitions were found. Publish it as static geometry or define joints in Kinematics Editor.');
   else toast('Geometry imported.');
  }
 }catch(error){toast(`Import failed: ${error.message}`,true);persist();renderObjects();}
 finally{$('import-progress').hidden=true;event.target.value='';}
};
$('object-filter').oninput=renderObjects;
$('operations-tree').onclick=event=>{const row=event.target.closest('[data-target]');if(row){selectTarget(row.dataset.target);renderOperations();}};
$('object-tree').onclick=event=>{
 if (event.target.closest('[data-local-robot]')) { selectRobot(project); return; }
 const robotRow = event.target.closest('[data-library-robot]');
 if (robotRow) {
   const robot = project.libraryRobots.find(entry => entry.id === robotRow.dataset.libraryRobot);
   if (event.target.matches('[data-robot-visible]')) {
     robot.visible = event.target.checked;
     viewport?.updateLibraryRobot(robot, motion === robot);
     if (motion === robot && !$('library-robot-properties').hidden) viewport?.selectLibraryRobot(robot.id);
     persist();
   } else selectRobot(robot);
   return;
 }
 const row=event.target.closest('[data-asset]');if(!row)return;
 const asset=project.geometry.find(a=>a.id===row.dataset.asset);if(!asset)return;
 if(event.target.closest('[data-expand-file]')){expandedFiles.has(asset.id)?expandedFiles.delete(asset.id):expandedFiles.add(asset.id);renderObjects();}
 else if(event.target.closest('[data-expand-node]')){const key=asset.id+':'+row.dataset.path;expandedNodes.has(key)?expandedNodes.delete(key):expandedNodes.add(key);renderObjects();}
 else if(event.target.matches('[data-visible]')){asset.visible=event.target.checked;viewport?.placeAsset(asset.id);persist();}
 else if(event.target.matches('[data-node-visible]')){asset.hiddenNodes=asset.hiddenNodes.filter(p=>p!==row.dataset.path);if(!event.target.checked)asset.hiddenNodes.push(row.dataset.path);viewport?.placeAsset(asset.id);persist();}
 else selectObject(asset.id,row.dataset.path??'');
};
$('library-robot-form').onsubmit=event=>{
 event.preventDefault();
 if (motion === project) return;
 const name = $('library-robot-name').value.trim();
 const coordinates = placementFields.map(key => $(`library-robot-${key}`).value);
 const pose = coordinates.map(Number);
 if (!name || coordinates.some(value => !value.trim()) || pose.some(n => !Number.isFinite(n) || Math.abs(n) > 1e8)) {
   toast('Enter a name and finite placement coordinates.', true);
   return;
 }
 motion.name = name;
 motion.pose = pose;
 buildJog();
 selectRobot(motion);
 changed();
 renderLive();
};
$('remove-library-robot').onclick=()=>{
 if (motion === project || !window.confirm(`Remove “${motion.name}” and its motion targets from this Study?`)) return;
 stop();
 viewport?.removeLibraryRobot(motion.id);
 project.libraryRobots = project.libraryRobots.filter(robot => robot !== motion);
 selectRobot(project.mechanismId ? project : project.libraryRobots[0] ?? project);
 persist();
};
$('asset-apply').onclick=()=>{
 const asset=project.geometry.find(a=>a.id===selectedObject?.id);if(!asset)return;
 const pose=['x','y','z','a','b','c'].map(key=>Number($(`asset-${key}`).value));
 if(pose.some(n=>!Number.isFinite(n)||Math.abs(n)>1e8)){toast('Enter finite placement coordinates.',true);return;}
 if(project.robot?.assetId===asset.id&&(asset.units!==$('asset-units').value||asset.upAxis!==$('asset-up').value)){toast('Set units and up axis before applying kinematics. Reload or remove the mechanism binding to change them.',true);return;}
 asset.name=$('asset-name').value.trim().slice(0,256)||asset.name;asset.units=$('asset-units').value;asset.upAxis=$('asset-up').value;asset.position=pose.slice(0,3);asset.rotation=pose.slice(3);
 if(project.robot?.assetId===asset.id){project.robot.baseMatrix=viewport.placement(asset).toArray();viewport.update(project.currentJoints,project.toolLength,motion===project);compile();renderLive();}
 viewport?.placeAsset(asset.id);renderObjects();persist();
};
$('asset-remove').onclick=async()=>{
 const id=selectedObject?.id;if(!id)return;
 if(project.robot?.assetId===id){toast('Load another robot before removing the active mechanism geometry.',true);return;}
 viewport?.removeAsset(id);project.geometry=project.geometry.filter(a=>a.id!==id);selectedObject=null;$('asset-properties').hidden=true;$('selection-properties').textContent='No object selected.';renderObjects();persist();
};
for(const tab of document.querySelectorAll('[data-ribbon]'))tab.onclick=()=>{
 document.querySelectorAll('[data-ribbon]').forEach(b=>b.classList.toggle('active',b===tab));
 document.querySelectorAll('[data-tabs]').forEach(group=>{group.hidden=!group.dataset.tabs.split(' ').includes(tab.dataset.ribbon);});
};
document.querySelector('[data-ribbon=home]').click();
$('open-robot-center').onclick=()=>{$('robot-center').hidden=false;};$('close-robot-center').onclick=()=>{$('robot-center').hidden=true;};
$('fit-all').onclick=()=>viewport?.fit();
for(const [id,klass] of [['objects-toggle','hide-objects'],['operations-toggle','hide-operations'],['path-toggle','hide-path']])$(id).onchange=e=>{$('desktop-grid').classList.toggle(klass,!e.target.checked);};
function drag(handle,apply) {
 handle.addEventListener('pointerdown',event=>{
  if(event.target.closest('button'))return;
  const origin=[event.clientX,event.clientY];handle.setPointerCapture(event.pointerId);
  const move=e=>apply(e.clientX-origin[0],e.clientY-origin[1],false);
  const end=()=>{handle.removeEventListener('pointermove',move);handle.removeEventListener('pointerup',end);apply(0,0,true);};
  handle.addEventListener('pointermove',move);handle.addEventListener('pointerup',end);
 });
}
for(const [id,variable,dimension] of [['resize-operations','--ops-width','width'],['resize-objects','--objects-width','width'],['resize-path','--path-height','height']]) {
 let initial;
 $(id).addEventListener('pointerdown',()=>{initial=parseFloat(getComputedStyle($('desktop-grid')).getPropertyValue(variable));});
 drag($(id),(dx,dy,end)=>{if(!end)$('desktop-grid').style.setProperty(variable,`${Math.max(130,Math.min(dimension==='height'?500:500,initial+(dimension==='height'?-dy:dx)))}px`);});
}
let panelOrigin;
$('robot-center').firstElementChild.addEventListener('pointerdown',()=>{const r=$('robot-center').getBoundingClientRect();panelOrigin=[r.left,r.top];});
drag($('robot-center').firstElementChild,(dx,dy,end)=>{if(!end){$('robot-center').style.left=`${Math.max(0,Math.min(innerWidth-260,panelOrigin[0]+dx))}px`;$('robot-center').style.top=`${Math.max(34,Math.min(innerHeight-100,panelOrigin[1]+dy))}px`;$('robot-center').style.right='auto';}});

studies=new Studies({getDocument:()=>project,loadDocument:replaceStudy,stop,toast,onView:view=>{
 const welcome=view==='welcome';$('welcome-page').hidden=!welcome;$('workspace').hidden=welcome;$('app').classList.toggle('show-welcome',welcome);
 if(welcome)$('robot-center').hidden=true;
 else { renderOperations(); requestAnimationFrame(()=>viewport?.resize()); }
}});
await studies.init();
