import './style.css';
import { forward as fk, inverse as ik, poseFromMatrix, matrixFromPose } from './robot.js';
import { definition, KR60HA, validateDefinition } from './models.js';
import { saveStudy, loadStudy } from './storage.js';
import { importGeometry, parseGLB, fromBase64 } from './geometry.js';
import { extractJointMetadata } from './jt-kinematics.js';
import { KinematicsEditor } from './kinematics-editor.js';
import { createDemo, createKukaStudy, upgradeProject, validateProject, serializeProject, STORAGE_KEY } from './project.js';
import { compileProgram, sampleProgram, traceProgram } from './motion.js';
import { exportKRL } from './krl.js';
import { Viewport } from './viewport.js';

const $ = id => document.getElementById(id);
const icon = name => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const escape = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fixed = (value, digits = 1) => (Math.abs(value) < 0.5 * 10 ** -digits ? 0 : value).toFixed(digits);
let project = createKukaStudy();
let restoreError = false;
try {
  const saved = await loadStudy() || localStorage.getItem(STORAGE_KEY);
  if (saved) project = upgradeProject(JSON.parse(saved));
} catch { restoreError = true; }
let JOINTS=definition(project).joints, HOME=definition(project).home;
const forward=(q,tool)=>fk(q,tool,definition(project));
const inverse=(pose,q,tool)=>ik(pose,q,tool,definition(project));
let selectedObject=null;
const expandedFiles=new Set(),expandedNodes=new Set();
let selectedId = project.targets[0]?.id ?? null;
let program;
let programError = '';
let traces = [];
let playing = false;
let elapsed = 0;
let activeTarget = null;
let viewport;
let toastTimer;
let autosaveTimer;

function toast(message, error = false) {
  $('toast').textContent = message;
  $('toast').classList.toggle('error', error);
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, error ? 6500 : 3200);
}

function persist() {
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(async () => {
    try {
      await saveStudy(serializeProject(project));
      $('save-state').textContent = 'Autosaved';
    } catch { $('save-state').textContent = 'Save a project file'; }
  }, 650);
}

function solverStatus(message = 'Joint limits OK', error = false) {
  $('solver-status').classList.toggle('error', error);
  $('solver-status').lastElementChild.textContent = message;
}

function renderLive() {
  project.currentJoints.forEach((q, i) => {
    const input = $(`joint-${i}`);
    if (document.activeElement !== input) input.value = fixed(q, 2);
    $(`slider-${i}`).value = q;
  });
  const pose = poseFromMatrix(forward(project.currentJoints, project.toolLength).tcp);
  Object.entries(pose).forEach(([key, value]) => {
    $(`live-${key}`).textContent = fixed(value) + ('abc'.includes(key) ? '°' : '');
    const input = $(`tcp-${key}`);
    if (document.activeElement !== input) input.value = fixed(value, 2);
  });
  viewport?.update(project.currentJoints, project.toolLength);
}

function setJoints(joints, save = true) {
  project.currentJoints = [...joints];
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
  viewport?.setPath(traces, project.targets, project.toolLength, selectedId);
}

function selectedTarget() { return project.targets.find(target => target.id === selectedId); }

function selectTarget(id) {
  selectedId = id;
  renderRows();
  renderOperations();
  redrawPath();
}

function renderRows() {
  $('target-count').textContent = project.targets.length;
  $('empty-targets').hidden = project.targets.length !== 0;
  $('targets-body').innerHTML = project.targets.map((target, i) => {
    const pose = poseFromMatrix(forward(target.joints, project.toolLength).tcp);
    return `<tr data-id="${escape(target.id)}" class="${target.id === selectedId ? 'selected' : ''} ${target.id === activeTarget ? 'current' : ''}">
      <td class="target-index">${String(i + 1).padStart(2, '0')}</td>
      <td><input class="target-name" aria-label="Target ${i + 1} name" maxlength="64" value="${escape(target.name)}"/></td>
      <td><select class="motion-select ${target.motion === 'LIN' ? 'lin' : ''}" aria-label="Target ${i + 1} motion"><option${target.motion === 'PTP' ? ' selected' : ''}>PTP</option><option${target.motion === 'LIN' ? ' selected' : ''}>LIN</option></select></td>
      <td class="speed-cell"><input type="number" class="target-speed" aria-label="Target ${i + 1} speed" min="1" max="${target.motion === 'PTP' ? 100 : 2000}" value="${target.speed}"/><small>${target.motion === 'PTP' ? '%' : 'mm/s'}</small></td>
      <td class="target-position">${fixed(pose.x, 0)} ${fixed(pose.y, 0)} ${fixed(pose.z, 0)}</td>
      <td><button class="target-go" aria-label="Go to ${escape(target.name)}">Go ${icon('arrow')}</button></td></tr>`;
  }).join('');
  const index = project.targets.findIndex(target => target.id === selectedId);
  $('target-up').disabled = index <= 0;
  $('target-down').disabled = index < 0 || index === project.targets.length - 1;
  $('delete-target').disabled = index < 0;
  $('update-target').disabled = index < 0;
}

function compile() {
  stop();
  elapsed = 0;
  activeTarget = null;
  try {
    program = compileProgram(project);
    traces = traceProgram(program, project.toolLength);
    programError = '';
    $('program-status').replaceChildren();
    const dot = document.createElement('span');
    dot.className = 'status-dot';
    $('program-status').append(dot, document.createTextNode(program.segments.length ? 'Motion program ready' : 'Teach a target to begin'));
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
  try{$('krl-preview').textContent=programError?`Export blocked: ${programError}`:exportKRL(project).source;}
  catch(error){exportError=error.message;$('krl-preview').textContent=exportError;}
  $('export-krl').disabled = Boolean(programError||exportError) || !project.targets.length;
  $('teach-target').disabled = project.targets.length >= 500;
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
  const solution = inverse(matrixFromPose(pose), project.currentJoints, project.toolLength);
  if (!solution.ok) {
    solverStatus('TCP unreachable from this configuration', true);
    toast('No joint solution found within the model limits. The robot pose was kept.', true);
    return;
  }
  setJoints(solution.joints);
  solverStatus(`IK solved · ${(solution.positionError * 1000).toFixed(2)} mm residual`);
}

function buildJog() {
 JOINTS=definition(project).joints;HOME=definition(project).home;
 $('active-model').textContent=definition(project).name;
 $('robot-center-model').textContent=definition(project).name;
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
 if(!input.value.trim()||!Number.isFinite(value)||value<joint.min||value>joint.max){toast(`${joint.name}: enter a value within the joint limits.`,true);input.value=project.currentJoints[i];return;}
 const q=[...project.currentJoints];q[i]=value;setJoints(q);
}
$('joint-inputs').addEventListener('input',jointInput);$('joint-inputs').addEventListener('change',jointInput);

$('joints-tab').addEventListener('click', () => switchTab(['joints-tab', 'tcp-tab'], ['joints-control', 'tcp-control'], 0));
$('tcp-tab').addEventListener('click', () => { renderLive(); switchTab(['joints-tab', 'tcp-tab'], ['joints-control', 'tcp-control'], 1); });
$('targets-tab').addEventListener('click', () => switchTab(['targets-tab', 'code-tab'], ['targets-panel', 'code-panel'], 0));
$('code-tab').addEventListener('click', () => switchTab(['targets-tab', 'code-tab'], ['targets-panel', 'code-panel'], 1));
$('home').addEventListener('click', () => { stop(); setJoints(HOME); });
$('set-start').addEventListener('click', () => { project.startJoints = [...project.currentJoints]; changed(); toast('Program start set to the current joint position.'); });
$('teach-target').addEventListener('click', () => {
  if (project.targets.length >= 500) return;
  stop();
  const target = { id: crypto.randomUUID(), name: `Target ${String(project.targets.length + 1).padStart(2, '0')}`, joints: [...project.currentJoints], motion: 'PTP', speed: 30 };
  project.targets.push(target);
  selectedId = target.id;
  changed();
  switchTab(['targets-tab', 'code-tab'], ['targets-panel', 'code-panel'], 0);
  $('targets-body').lastElementChild?.scrollIntoView({ block: 'nearest' });
  toast('Current joint position taught as a new target.');
});
$('update-target').addEventListener('click', () => {
  const target = selectedTarget();
  if (!target) return;
  target.joints = [...project.currentJoints];
  changed();
  toast(`Updated “${target.name}” with the current pose.`);
});
$('delete-target').addEventListener('click', () => {
  const index = project.targets.findIndex(target => target.id === selectedId);
  if (index < 0) return;
  project.targets.splice(index, 1);
  selectedId = project.targets[Math.min(index, project.targets.length - 1)]?.id ?? null;
  changed();
});
for (const [id, direction] of [['target-up', -1], ['target-down', 1]]) {
  $(id).addEventListener('click', () => {
    const i = project.targets.findIndex(target => target.id === selectedId);
    if (i < 0 || i + direction < 0 || i + direction >= project.targets.length) return;
    [project.targets[i], project.targets[i + direction]] = [project.targets[i + direction], project.targets[i]];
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
  const target = project.targets.find(t => t.id === row?.dataset.id);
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
  const pose = poseFromMatrix(forward(project.currentJoints, project.toolLength).tcp);
  pose[button.dataset.axis] += Number(button.dataset.sign) * Number($('jog-step').value);
  moveTCP(pose);
});
$('tool-length').addEventListener('change', event => {
  const value = Number(event.target.value);
  if (!event.target.value.trim() || !Number.isFinite(value) || value < 0 || value > 500) {
    event.target.value = project.toolLength;
    toast('Enter a TCP offset between 0 and 500 mm.', true);
    return;
  }
  project.toolLength = value;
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
  setJoints(project.startJoints);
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
$('save-project').addEventListener('click', () => {
  stop();
  const name = project.name.replace(/[^a-zA-Z0-9_-]+/g, '_') || 'study';
  download(`${name}.json`, serializeProject(project), 'application/json');
  toast('Project downloaded. Open the JSON file here to restore it.');
});
$('export-krl').addEventListener('click', () => {
  if (programError || !project.targets.length) return;
  const file = exportKRL(project);
  download(file.filename, file.source, 'text/plain');
  toast('Draft KRL exported using the generic robot model.');
});
$('open-project').addEventListener('click', () => { stop(); $('project-file').click(); });
$('project-file').addEventListener('change', async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 170 * 1024 * 1024) throw new Error('Project files must be smaller than 170 MB.');
    const candidate = upgradeProject(JSON.parse(await file.text()));
    await replaceStudy(candidate);
    toast('Project opened.');
  } catch (error) { toast(`Could not open project: ${error.message}`, true); }
  event.target.value = '';
});
$('new-demo').addEventListener('click',async()=>{
 if(!window.confirm('Replace this study with the KR 60 HA demo? Save the current study first to keep it.'))return;
 await replaceStudy(createKukaStudy());toast('KR 60 HA demo loaded.');
});
for (const id of ['help']) $(id).addEventListener('click', () => { stop(); $('about-dialog').showModal(); });
for (const name of ['iso', 'top', 'front']) $(`view-${name}`).addEventListener('click', () => {
  viewport?.fit(name);
  for (const button of document.querySelectorAll('[id^=view-]')) button.classList.toggle('selected', button.id === `view-${name}`);
});
for (const [id, object] of [['show-robot', 'robot'], ['show-table', 'station'], ['show-path', 'path'], ['show-grid', 'grid']]) {
  $(id).addEventListener('change', event => {
    if (!viewport) return;
    viewport[object].visible = event.target.checked;
    if (object === 'path') viewport.markers.visible = event.target.checked;
    if (object === 'robot') { viewport.tcpAxes.visible = event.target.checked; viewport.tcpDot.visible = event.target.checked; }
  });
}
document.addEventListener('keydown', event => {
  if (event.target.closest('input,select,textarea,button') || $('about-dialog').open || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
  if (event.code === 'Space') { event.preventDefault(); togglePlayback(); }
  if (event.key.toLowerCase() === 't') $('teach-target').click();
  if (event.key.toLowerCase() === 'f') viewport?.fit();
});
window.addEventListener('pagehide',()=>{try{saveStudy(serializeProject(project)).catch(()=>{});}catch{}});
try {
 viewport=new Viewport($('viewport'),selectTarget);
 viewport.station.visible=false;viewport.grid.visible=false;
 viewport.onObjectSelect=(id,path)=>selectObject(id,path);
 await viewport.setModel(definition(project));
 for(const asset of project.geometry??[])await viewport.addAsset(asset);
} catch(error){$('webgl-error').hidden=false;toast(`3D setup: ${error.message}`,true);}
$('project-name').value=project.name;$('tool-length').value=project.toolLength;
compile();renderLive();renderObjects();viewport?.fit();
if(restoreError)toast('The saved browser study could not be restored. You can open a saved JSON file.',true);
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
  viewport?.render();
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);

function renderOperations() {
 $('object-status').textContent=`${project.geometry?.length??0} imported files · ${project.targets.length} locations`;
 $('operations-tree').innerHTML=`<div class="op-root">${icon('open')} ${escape(project.name)}</div><div class="op-root">${icon('robot')} ${escape(definition(project).name)}</div>`+project.targets.map(target=>`<div class="op-target ${target.id===selectedId?'active':''}" data-target="${escape(target.id)}"><small>${target.motion}</small><span>${escape(target.name)}</span></div>`).join('');
}
function selectObject(id,path='') {
 selectedObject={id,path};viewport?.selectObject(id,path);renderObjects();
 const asset=project.geometry.find(a=>a.id===id);if(!asset)return;
 const entry=viewport?.assets.get(id);const node=entry?.nodes.find(n=>n.path===path);
 $('selection-properties').textContent=`${node?.name??asset.name} · ${Math.round(asset.triangles??0).toLocaleString()} triangles${asset.metadata?` · JT ${asset.metadata.version}`:''}`;
 $('asset-properties').hidden=false;$('asset-name').value=asset.name;$('asset-units').value=asset.units;$('asset-up').value=asset.upAxis;
 ['x','y','z','a','b','c'].forEach((key,i)=>{$(`asset-${key}`).value=i<3?asset.position[i]:asset.rotation[i-3];});
}
function renderObjects() {
 const filter=$('object-filter').value.trim().toLowerCase();
 let html=`<div class="object-row" data-builtin="robot">${icon('robot')} <span class="node-label">${escape(definition(project).name)}</span><small>${definition(project).joints.length} DOF</small></div>`;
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
 if(!project.geometry?.length)html+='<p class="empty-hint">Import a JT, GLB or STL.<br>Assembly components appear here.</p>';
 $('object-tree').innerHTML=html;
 $('object-status').textContent=`${project.geometry?.length??0} imported files · ${project.targets.length} locations`;
}
async function replaceStudy(candidate) {
 candidate=upgradeProject(candidate);
 const scenes=await Promise.all(candidate.geometry.map(asset=>parseGLB(fromBase64(asset.base64))));
 stop();for(const id of viewport?.assets.keys()??[])viewport.removeAsset(id);
 project=candidate;selectedId=project.targets[0]?.id??null;selectedObject=null;
 buildJog();await viewport?.setModel(definition(project));
 for(let i=0;i<project.geometry.length;i++)await viewport?.addAsset(project.geometry[i],scenes[i]);
 $('project-name').value=project.name;$('tool-length').value=project.toolLength;$('asset-properties').hidden=true;
 changed();renderLive();renderObjects();viewport?.fit();
}
async function applyMechanism(model) {
 stop();
 if(project.robot?.assetId)viewport?.resetAssetPose(project.robot.assetId);
 if(model.assetId){
  const asset=project.geometry.find(a=>a.id===model.assetId);
  model.baseMatrix=viewport.placement(asset).toArray();viewport.bindModel(model);
 }
 project.robot=model;project.model=model.id;project.version=2;
 project.currentJoints=[...model.home];project.startJoints=[...model.home];project.targets=[];
 buildJog();await viewport?.setModel(model);changed();renderLive();renderObjects();viewport?.fit();
 toast('Mechanism applied. Jog each joint to verify the link bindings and direction.');
}
const editor=new KinematicsEditor({getProject:()=>project,getViewport:()=>viewport,onApply:applyMechanism,download});
$('open-kinematics').onclick=()=>{stop();editor.open(selectedObject?.id);};
$('load-kuka').onclick=async()=>{
 if(!window.confirm('Load the KR 60 HA model and clear the current motion targets? Imported cell geometry stays in the study.'))return;
 await applyMechanism(structuredClone(KR60HA));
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
  if(last){selectObject(last.id);let devices=[];try{devices=extractJointMetadata(last.metadata,last.name);}catch(error){toast(`Geometry imported. ${error.message}`,true);}
   if(devices.length){toast(`Imported ${last.name}: ${devices[0].joints.length} joint definitions found. Review them before applying.`);editor.open(last.id);}
   else toast('Geometry imported. Use Kinematics Editor to define a moving device.');
  }
 }catch(error){toast(`Import failed: ${error.message}`,true);persist();renderObjects();}
 finally{$('import-progress').hidden=true;event.target.value='';}
};
$('object-filter').oninput=renderObjects;
$('operations-tree').onclick=event=>{const row=event.target.closest('[data-target]');if(row){selectTarget(row.dataset.target);renderOperations();}};
$('object-tree').onclick=event=>{
 const row=event.target.closest('[data-asset]');if(!row)return;
 const asset=project.geometry.find(a=>a.id===row.dataset.asset);if(!asset)return;
 if(event.target.closest('[data-expand-file]')){expandedFiles.has(asset.id)?expandedFiles.delete(asset.id):expandedFiles.add(asset.id);renderObjects();}
 else if(event.target.closest('[data-expand-node]')){const key=asset.id+':'+row.dataset.path;expandedNodes.has(key)?expandedNodes.delete(key):expandedNodes.add(key);renderObjects();}
 else if(event.target.matches('[data-visible]')){asset.visible=event.target.checked;viewport?.placeAsset(asset.id);persist();}
 else if(event.target.matches('[data-node-visible]')){asset.hiddenNodes=asset.hiddenNodes.filter(p=>p!==row.dataset.path);if(!event.target.checked)asset.hiddenNodes.push(row.dataset.path);viewport?.placeAsset(asset.id);persist();}
 else selectObject(asset.id,row.dataset.path??'');
};
$('asset-apply').onclick=()=>{
 const asset=project.geometry.find(a=>a.id===selectedObject?.id);if(!asset)return;
 const pose=['x','y','z','a','b','c'].map(key=>Number($(`asset-${key}`).value));
 if(pose.some(n=>!Number.isFinite(n)||Math.abs(n)>1e8)){toast('Enter finite placement coordinates.',true);return;}
 if(project.robot.assetId===asset.id&&(asset.units!==$('asset-units').value||asset.upAxis!==$('asset-up').value)){toast('Set units and up axis before applying kinematics. Reload or remove the mechanism binding to change them.',true);return;}
 asset.name=$('asset-name').value.trim().slice(0,256)||asset.name;asset.units=$('asset-units').value;asset.upAxis=$('asset-up').value;asset.position=pose.slice(0,3);asset.rotation=pose.slice(3);
 if(project.robot.assetId===asset.id){project.robot.baseMatrix=viewport.placement(asset).toArray();compile();renderLive();}
 viewport?.placeAsset(asset.id);renderObjects();persist();
};
$('asset-remove').onclick=async()=>{
 const id=selectedObject?.id;if(!id)return;
 if(project.robot.assetId===id){toast('Load another robot before removing the active mechanism geometry.',true);return;}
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
