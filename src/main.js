import './style.css';
import './welcome.css';
import './theme.css';
import './workspace.css';
import { forward as fk, inverse as ik, poseFromMatrix, matrixFromPose } from './robot.js';
import { definition } from './models.js';
import { Studies } from './studies.js';
import { importGeometry, parseGLB, fromBase64 } from './geometry.js';
import { extractJointMetadata } from './jt-kinematics.js';
import { KinematicsEditor } from './kinematics-editor.js';
import { createBlankStudy, createRobotPath, MAX_ROBOT_PATHS, MAX_ROBOT_TARGETS, upgradeStudyPaths, validateProject, withRobotPaths } from './project.js';
import { createLibraryRobot, isPrivateResourceId, libraryRobotModel } from './library.js';
import { LibraryDialog } from './library-dialog.js';
import { compileProgram, sampleProgram, traceProgram } from './motion.js';
import { exportKRL } from './krl.js';
import { Viewport } from './viewport.js';
import { pickIntentLabels } from './picking.js';
import { bindRibbonTabs, trackDrag, WorkspaceLayout } from './workspace-layout.js';

const $ = id => document.getElementById(id);
const icon = name => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const escape = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fixed = (value, digits = 1) => (Math.abs(value) < 0.5 * 10 ** -digits ? 0 : value).toFixed(digits);
let project = upgradeStudyPaths(createBlankStudy());
let motion = project;
let studies;
const placementFields = ['x','y','z','a','b','c'];
const robotName = () => motion === project ? definition(project).name : motion.name;
const emptyPath = { startJoints: [], targets: [] };
const activePaths = new Map();
let activePath = emptyPath;
const robotId = robot => robot === project ? project.mechanismId : robot.id;
const studyRobots = () => [...(project.mechanismId ? [project] : []), ...project.libraryRobots];
const resourceFor = instance => studies.store.resolveResource(instance.resourceId, instance.resourceVersion);
const activeModel = () => motion === project ? definition(project) : libraryRobotModel(motion, resourceFor(motion));
function motionProject(world = true) {
  const robot = world || motion === project ? activeModel() : resourceFor(motion).model;
  return {
    version: 2, model: robot.id, robot, name: project.name, geometry: motion === project ? project.geometry : [],
    toolLength: motion.toolLength, currentJoints: motion.currentJoints,
    startJoints: activePath.startJoints, targets: activePath.targets,
  };
}
let JOINTS=activeModel().joints, HOME=activeModel().home;
const forward=(q,tool)=>fk(q,tool,activeModel());
const inverse=(pose,q,tool)=>ik(pose,q,tool,activeModel());
let selection = null;
const expandedRobots = new Set();
const expandedFiles=new Set(),expandedNodes=new Set();
let selectedId = activePath.targets[0]?.id ?? null;
let browsedOperation = null;
let program;
let programError = '';
let exportError = '';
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
    viewport?.update([],0);return;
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
  viewport?.setPath(traces, activePath.targets, motion.toolLength, selectedId, activeModel(), locationOwner());
}

function selectedTarget() { return activePath.targets.find(target => target.id === selectedId); }

function locationOwner() { return { robotId: robotId(motion), pathId: activePath.id }; }

function isCurrentLocation(owner) {
  return owner.robotId === robotId(motion) && owner.pathId === activePath.id;
}

function renderLocationProperties() {
  if (selection?.kind !== 'location') return;
  const target = selectedTarget();
  $('location-properties').hidden = !target;
  if (!target) {
    $('selection-properties').textContent = 'No location selected.';
    return;
  }
  $('selection-properties').textContent = target.name;
  $('location-robot').textContent = robotName();
  $('location-operation').textContent = activePath.name;
  $('location-motion').textContent = target.motion;
  $('location-speed').textContent = target.motion === 'PTP' ? `${target.speed}%` : `${target.speed} mm/s`;
}

function setLocationSelection(id) {
  if (!activePath.targets.some(target => target.id === id)) return false;
  selectedId = id;
  browsedOperation = { ...locationOwner(), locationId: id };
  selection = { kind: 'location', id, ...locationOwner() };
  viewport?.select(null);
  for (const panel of ['asset-properties', 'library-robot-properties', 'link-properties']) $(panel).hidden = true;
  renderObjects();
  return true;
}

function selectTarget(id, reveal = true) {
  if (!setLocationSelection(id)) return;
  for (const row of $('targets-body').rows) {
    const selected = row.dataset.id === id;
    row.classList.toggle('selected', selected);
    row.querySelector('[data-select-location]').setAttribute('aria-pressed', String(selected));
  }
  renderLocationProperties();
  updateSelectionCommands();
  renderOperations();
  redrawPath();
  if (reveal) {
    showPaths();
    $('targets-body').querySelector(`[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
  }
}

function goToLocation(id, owner = locationOwner()) {
  if (!isCurrentLocation(owner)) return;
  const target = activePath.targets.find(target => target.id === id);
  if (!target) return;
  stop();
  elapsed = 0;
  activeTarget = null;
  setJoints(target.joints);
  renderTransport();
  for (const row of $('targets-body').rows) row.classList.remove('current');
  selectTarget(id);
  toast(`Moved ${robotName()} to “${target.name}”.`);
}

function renderRows() {
  $('target-count').textContent = `${activePath.targets.length} ${activePath.targets.length === 1 ? 'location' : 'locations'}`;
  $('path-robot').textContent = JOINTS.length ? robotName() : 'Select a robot';
  $('path-select').replaceChildren(...motion.paths.map(path => new Option(path.name, path.id)));
  $('path-select').value = activePath.id ?? '';
  $('path-select').disabled = !activePath.id;
  $('empty-targets').hidden = activePath.targets.length !== 0;
  $('targets-body').innerHTML = activePath.targets.map((target, i) => {
    const pose = poseFromMatrix(forward(target.joints, motion.toolLength).tcp);
    return `<tr data-id="${escape(target.id)}" class="${target.id === selectedId ? 'selected' : ''} ${target.id === activeTarget ? 'current' : ''}">
      <td class="target-index"><button type="button" class="location-index" data-select-location aria-label="Select ${escape(target.name)}" aria-pressed="${target.id === selectedId}">${String(i + 1).padStart(2, '0')}</button></td>
      <td><input class="target-name" aria-label="Target ${i + 1} name" maxlength="64" value="${escape(target.name)}"/></td>
      <td><select class="motion-select ${target.motion === 'LIN' ? 'lin' : ''}" aria-label="Target ${i + 1} motion"><option${target.motion === 'PTP' ? ' selected' : ''}>PTP</option><option${target.motion === 'LIN' ? ' selected' : ''}>LIN</option></select></td>
      <td class="speed-cell"><input type="number" class="target-speed" aria-label="Target ${i + 1} speed" min="1" max="${target.motion === 'PTP' ? 100 : 2000}" value="${target.speed}"/><small>${target.motion === 'PTP' ? '%' : 'mm/s'}</small></td>
      <td class="target-position">${fixed(pose.x, 0)} ${fixed(pose.y, 0)} ${fixed(pose.z, 0)}</td>
      <td><button type="button" class="target-go" aria-label="Go to ${escape(target.name)}" title="Go to Location">Go ${icon('arrow')}</button></td></tr>`;
  }).join('');
  const index = activePath.targets.findIndex(target => target.id === selectedId);
  $('target-up').disabled = index <= 0;
  $('target-down').disabled = index < 0 || index === activePath.targets.length - 1;
  $('delete-target').disabled = index < 0;
  renderLocationProperties();
  updateSelectionCommands();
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
    $('program-status').append(dot, document.createTextNode(!JOINTS.length?'Empty Study · Import geometry or add a robot':program.segments.length ? `${activePath.name} · Ready` : `${activePath.name} · Teach a location`));
    $('program-status').classList.remove('error');
  } catch (error) {
    program = null;
    traces = [];
    programError = error.message;
    $('program-status').textContent = 'LIN path unresolved · Edit target or use PTP';
    $('program-status').classList.add('error');
    toast(programError, true);
  }
  exportError='';
  try{$('krl-preview').textContent=programError?`Export blocked: ${programError}`:exportKRL(motionProject(false), { pathName: activePath.name }).source;}
  catch(error){exportError=error.message;$('krl-preview').textContent=exportError;}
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

function robotFor(id) {
  if (id && id === project.mechanismId) return project;
  return project.libraryRobots?.find(instance => instance.id === id);
}

function renderRobotCenter() {
  const activeId = robotId(motion);
  $('robot-center-list').innerHTML = studyRobots().map(robot => {
    const id = robotId(robot);
    const name = robot === project ? definition(project).name : robot.name;
    return `<button type="button" data-center-robot="${escape(id)}" aria-pressed="${id === activeId}">${icon('robot')}<span>${escape(name)}</span></button>`;
  }).join('');
}

function updateSelectionCommands() {
  const selectedRobot = (selection?.kind === 'robot' && robotFor(selection.id) === motion)
    || (selection?.kind === 'location' && isCurrentLocation(selection));
  $('go-to-location').disabled = !selectedTarget();
  const robotCommandUnavailable = !activePath.id || !selectedRobot;
  $('teach-target').disabled = robotCommandUnavailable || !canTeach();
  $('editor-teach-location').disabled = $('teach-target').disabled;
  $('editor-new-path').disabled = $('operation-new-path').disabled = !JOINTS.length || motion.paths.length >= MAX_ROBOT_PATHS;
  $('rename-path').disabled = !activePath.id;
  $('delete-path').disabled = motion.paths.length < 2;
  $('reset-playback').disabled = !activePath.id;
  $('set-start').disabled = robotCommandUnavailable;
  $('update-target').disabled = robotCommandUnavailable || !selectedTarget();
  $('export-krl').disabled = robotCommandUnavailable || Boolean(programError || exportError) || !activePath.targets.length;
  $('viewport-fit-selection').disabled = !viewport?.canFitSelection(selection);
}

function canTeach() {
  return Boolean(activePath.id) && motion.paths.reduce((total, path) => total + path.targets.length, 0) < MAX_ROBOT_TARGETS;
}

function buildJog() {
 JOINTS=activeModel().joints;HOME=activeModel().home;
 const empty=!JOINTS.length;
 for(const id of ['home','apply-tcp','tool-length','tcp-tab','open-robot-center'])$(id).disabled=empty;
 $('cartesian-buttons').querySelectorAll('button').forEach(button=>button.disabled=empty);
 if(empty)$('robot-center').hidden=true;
 $('active-model').textContent=robotName();
 $('robot-center-model').textContent=empty ? '' : `Active robot · ${robotName()}`;
 renderRobotCenter();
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
$('set-start').addEventListener('click', () => { activePath.startJoints = [...motion.currentJoints]; changed(); toast('Program start set to the current joint position.'); });
$('teach-target').addEventListener('click', () => {
  if (!canTeach()) return;
  stop();
  const target = { id: crypto.randomUUID(), name: `Target ${String(activePath.targets.length + 1).padStart(2, '0')}`, joints: [...motion.currentJoints], motion: 'PTP', speed: 30 };
  activePath.targets.push(target);
  setLocationSelection(target.id);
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
  const index = activePath.targets.findIndex(target => target.id === selectedId);
  if (index < 0) return;
  activePath.targets.splice(index, 1);
  selectedId = activePath.targets[Math.min(index, activePath.targets.length - 1)]?.id ?? null;
  if (selection?.kind === 'location') {
    if (selectedId) setLocationSelection(selectedId);
    else {
      browsedOperation = null;
      clearSelection();
    }
  }
  changed();
});
for (const [id, direction] of [['target-up', -1], ['target-down', 1]]) {
  $(id).addEventListener('click', () => {
    const i = activePath.targets.findIndex(target => target.id === selectedId);
    if (i < 0 || i + direction < 0 || i + direction >= activePath.targets.length) return;
    [activePath.targets[i], activePath.targets[i + direction]] = [activePath.targets[i + direction], activePath.targets[i]];
    changed();
  });
}

$('targets-body').addEventListener('click', event => {
  const row = event.target.closest('tr');
  if (!row) return;
  if (event.target.closest('.target-go')) goToLocation(row.dataset.id);
  else selectTarget(row.dataset.id, !event.target.closest('input,select'));
});
$('go-to-location').onclick = () => goToLocation(selectedId);
$('targets-body').addEventListener('change', event => {
  const row = event.target.closest('tr');
  const target = activePath.targets.find(t => t.id === row?.dataset.id);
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
  setLocationSelection(target.id);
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
  setJoints(activePath.startJoints);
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
  if (programError || !activePath.targets.length) return;
  if (exportError) return;
  const file = exportKRL(motionProject(false), { pathName: activePath.name });
  download(file.filename, file.source, 'text/plain');
  toast('Draft KRL exported.');
});
for (const id of ['help']) $(id).addEventListener('click', () => { stop(); $('about-dialog').showModal(); });
function setView(name) {
  $('viewport-view').value = name;
  for (const view of $('viewport-view').options) {
    const button = $('view-' + view.value);
    button.classList.toggle('selected', view.value === name);
    button.setAttribute('aria-pressed', String(view.value === name));
  }
  viewport?.fit(name);
}

for (const name of ['iso', 'top', 'front']) $('view-' + name).onclick = () => setView(name);
$('viewport-view').onchange = event => setView(event.target.value);
$('viewport-fit').onclick = () => setView($('viewport-view').value);
$('viewport-fit-selection').onclick = () => viewport?.fitSelection(selection);
for (const [id, object] of [['show-robot', 'robot'], ['show-table', 'station'], ['show-path', 'path'], ['show-grid', 'grid']]) {
  $(id).addEventListener('change', event => {
    if (!viewport) return;
    if (object === 'robot') {
      viewport.showRobotGraphics(event.target.checked);
      renderLive();
      updateSelectionCommands();
      return;
    }
    viewport[object].visible = event.target.checked;
    if (object === 'path') viewport.markers.visible = event.target.checked;
  });
}
document.addEventListener('keydown', event => {
  if ($('workspace').hidden || document.querySelector('dialog[open]') || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
  if (event.key === 'Escape') {
    if ($('selection-actions').matches(':popover-open')) return;
    clearSelection();
    return;
  }
  if (event.target.closest('input,select,textarea,button')) return;
  if (event.code === 'Space') {
    event.preventDefault();
    togglePlayback();
    return;
  }
  const command = {
    t: 'teach-target', r: 'open-robot-center', v: 'focus-viewport',
    f: event.shiftKey ? 'viewport-fit-selection' : 'viewport-fit',
  }[event.key.toLowerCase()];
  if (command) {
    event.preventDefault();
    $(command).click();
  }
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
  if (!$('workspace').hidden) {
    viewport?.render();
    if (project.pickReference) renderReferenceCoordinates();
  }
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);

function resolveBrowsedOperation() {
  const robot = robotFor(browsedOperation?.robotId);
  const path = robot?.paths.find(path => path.id === browsedOperation.pathId);
  const location = path?.targets.find(target => target.id === browsedOperation.locationId);
  return { robot, path, location };
}

function renderOperations() {
  $('object-status').textContent = `${project.geometry.length} imported files · ${activePath.targets.length} locations`;
  const { robot: browsingRobot, path: browsingPath, location: browsingLocation } = resolveBrowsedOperation();
  const canActivate = Boolean(browsingPath) && (browsingRobot !== motion || browsingPath !== activePath);
  $('set-current-operation').disabled = !canActivate;
  const status = $('operation-browse-status');
  status.hidden = !canActivate;
  const label = canActivate ? `Browsing ${browsingRobot === project ? definition(project).name : browsingRobot.name} · ${browsingPath.name}` : '';
  if (status.textContent !== label) status.textContent = label;

  const root = `<div class="op-root">${icon('open')}<span>${escape(project.name)}</span></div>`;
  const robots = studyRobots().map(robot => {
    const id = escape(robotId(robot));
    const name = escape(robot === project ? definition(project).name : robot.name);
    const robotButton = `<button type="button" class="op-robot" data-op-robot aria-pressed="${robot === browsingRobot && !browsingPath}">${icon('robot')}<span>${name}</span></button>`;
    const paths = robot.paths.map(path => {
      const current = robot === motion && path === activePath;
      const browsing = robot === browsingRobot && path === browsingPath;
      const currentBadge = current ? '<span class="op-current-badge" aria-hidden="true">Current</span>' : '';
      const pathButton = `<button type="button" class="op-path" data-op-path="${escape(path.id)}" aria-current="${current}" aria-pressed="${browsing && !browsingLocation}">${icon('target')}<span class="op-name" title="${escape(path.name)}">${escape(path.name)}</span>${currentBadge}<small>${path.targets.length}</small></button>`;
      const locations = current || browsing ? path.targets.map(target => {
        const selected = current ? target.id === selectedId : target === browsingLocation;
        return `<li><button type="button" class="op-target" data-target="${escape(target.id)}" aria-pressed="${selected}"><small>${target.motion}</small><span>${escape(target.name)}</span></button></li>`;
      }).join('') : '';
      return `<li data-op-path-id="${escape(path.id)}">${pathButton}${locations ? `<ul>${locations}</ul>` : ''}</li>`;
    }).join('');
    return `<li data-op-owner="${id}">${robotButton}<ul>${paths}</ul></li>`;
  }).join('');
  $('operations-tree').innerHTML = root + (robots ? `<ul>${robots}</ul>` : '<p class="empty-hint">Add a robot to create a path.</p>');
}

const linkName = link => link === 0 ? 'Base link' : `Link ${link}`;

function describePick(reference) {
  const feature = { origin: 'local origin', triangle: 'mesh hit', 'mesh-vertex': 'mesh vertex', 'mesh-edge': 'triangle edge' };
  return `${pickIntentLabels[reference.intent]} · ${feature[reference.feature]}`;
}

function displayPickPreview(reference) {
  const preview = $('pick-preview');
  preview.hidden = !reference;
  if (reference) preview.textContent = describePick(reference);
}

function renderReferenceCoordinates() {
  const world = viewport?.pickWorldPoint(project.pickReference);
  const text = world
    ? `WORLD · ${['x', 'y', 'z'].map(axis => `${axis.toUpperCase()} ${fixed(world[axis] * 1000, 2)}`).join(' · ')} mm`
    : 'WORLD coordinates unavailable';
  const output = $('pick-reference-world');
  if (output.textContent !== text) output.textContent = text;
}

function renderPickReference() {
  const reference = project.pickReference;
  if (viewport) viewport.committedPick = reference;
  $('pick-reference').hidden = !reference;
  if (!reference) return;
  const { anchor } = reference;
  const owner = anchor.kind === 'asset' ? project.geometry.find(asset => asset.id === anchor.id)?.name
    : anchor.id === project.mechanismId ? definition(project).name : robotFor(anchor.id)?.name;
  const sceneName = anchor.kind === 'asset' && anchor.path
    ? viewport?.assets.get(anchor.id)?.nodes.find(node => node.path === anchor.path)?.name
    : anchor.link !== undefined ? linkName(anchor.link) : '';
  $('pick-reference-feature').textContent = [describePick(reference), owner, sceneName].filter(Boolean).join(' · ');
  renderReferenceCoordinates();
}

function clearPickReference() {
  delete project.pickReference;
  renderPickReference();
}

function dropPickReference(kind, id) {
  const anchor = project.pickReference?.anchor;
  if (anchor?.kind === kind && anchor.id === id) clearPickReference();
}

$('clear-pick-reference').onclick = () => { clearPickReference(); persist(); };

function clearSelection() {
  $('selection-actions').hidePopover();
  if (selection?.kind === 'location') {
    selectedId = null;
    if (browsedOperation && isCurrentLocation(browsedOperation)) browsedOperation = null;
    renderRows();
    renderOperations();
    redrawPath();
  }
  selection = null;
  $('location-properties').hidden = true;
  viewport?.select(null);
  $('asset-properties').hidden = true;
  $('library-robot-properties').hidden = true;
  $('link-properties').hidden = true;
  $('selection-properties').textContent = 'No object selected.';
  updateSelectionCommands();
  renderObjects();
}

function selectRobot(robot, link, pathId) {
  $('location-properties').hidden = true;
  if (selection?.kind === 'location') selection = null;
  const oldRobot = motion;
  const oldPath = activePath;
  if (motion !== robot) stop();
  motion = robot;
  const id = robotId(robot);
  activePath = robot.paths.find(path => path.id === (pathId ?? activePaths.get(id))) ?? robot.paths[0] ?? emptyPath;
  if (activePath.id) activePaths.set(id, activePath.id);
  if (oldRobot !== robot) {
    buildJog();
    $('tool-length').value = motion.toolLength;
    renderLive();
  }
  if (oldRobot !== robot || oldPath !== activePath) {
    selectedId = activePath.targets[0]?.id ?? null;
    compile();
  }
  const libraryRobot = robot !== project;
  const isLink = link !== undefined;
  selection = { kind: 'robot', id: libraryRobot ? robot.id : project.mechanismId, link };
  if (isLink) expandedRobots.add(id);
  $('asset-properties').hidden = true;
  $('library-robot-properties').hidden = !libraryRobot || isLink;
  $('link-properties').hidden = !isLink;
  $('selection-properties').textContent = isLink ? linkName(link)
    : libraryRobot ? `${robot.name} · Resource v${robot.resourceVersion}` : robotName();
  viewport?.select(selection);
  if (isLink) {
    $('link-owner').textContent = robotName();
    $('link-joint').textContent = link === 0 ? 'Fixed base' : activeModel().joints[link - 1].name;
    $('link-version').textContent = libraryRobot ? `v${robot.resourceVersion}` : 'Study mechanism';
  } else if (libraryRobot) {
    $('update-library-robot').hidden = !isPrivateResourceId(robot.resourceId);
    $('library-robot-name').value = robot.name;
    placementFields.forEach((key, index) => { $(`library-robot-${key}`).value = robot.pose[index]; });
  }
  updateSelectionCommands();
  renderObjects();
}

function handleViewportPick(target) {
  if (!target) return clearSelection();
  if (target.kind === 'location') {
    if (isCurrentLocation(target)) selectTarget(target.id);
    return;
  }
  if (target.kind === 'asset') selectObject(target.id, target.path);
  else {
    const robot = robotFor(target.id);
    if (robot) selectRobot(robot, target.link);
  }
  if (target.reference) {
    project.pickReference = target.reference;
    renderPickReference();
    persist();
  }
}

function selectObject(id,path='') {
 const asset=project.geometry.find(a=>a.id===id);if(!asset)return;
 if(path && path!=='0'){
  expandedFiles.add(id);
  let parent=path;
  while(parent.includes('/')){
   parent=parent.slice(0,parent.lastIndexOf('/'));
   expandedNodes.add(id+':'+parent);
  }
 }
 $('location-properties').hidden = true;
 selection={kind:'asset',id,path:path==='0'?'':path};
 viewport?.select(selection);
 updateSelectionCommands();
 renderObjects();
 const entry=viewport?.assets.get(id);const node=entry?.nodes.find(n=>n.path===path);
 $('selection-properties').textContent=`${node?.name??asset.name} · ${Math.round(asset.triangles??0).toLocaleString()} triangles${asset.metadata?` · JT ${asset.metadata.version}`:''}`;
 $('library-robot-properties').hidden = true;
 $('link-properties').hidden = true;
 $('asset-properties').hidden=false;$('asset-name').value=asset.name;$('asset-units').value=asset.units;$('asset-up').value=asset.upAxis;
 ['x','y','z','a','b','c'].forEach((key,i)=>{$(`asset-${key}`).value=i<3?asset.position[i]:asset.rotation[i-3];});
}
function renderObjects() {
 const filter=$('object-filter').value.trim().toLowerCase();
 const local = definition(project);
 const selectedRobot = selection?.kind === 'robot' ? selection : null;
 const selectedObject = selection?.kind === 'asset' ? selection : null;
 let html = '';
 for (const robot of studyRobots()) {
   const id = robotId(robot);
   const library = robot !== project;
   const model = library ? resourceFor(robot).model : local;
   const name = escape(library ? robot.name : model.name);
   const indicators = library ? `v${robot.resourceVersion}` : `${model.joints.length} DOF`;
   const hasLinks = library || model.visual === 'kuka-kr60-ha';
   const links = hasLinks ? Array.from({ length: model.joints.length + 1 }, (_, link) => link) : [];
   const matchingLinks = links.filter(link => filter && linkName(link).toLowerCase().includes(filter));
   const matchesRobot = (library ? robot.name : model.name).toLowerCase().includes(filter);
   if (!matchesRobot && !matchingLinks.length) continue;
   const selected = selectedRobot?.id === id;
   const componentSelected = selected && selectedRobot.link === undefined;
   const expanded = expandedRobots.has(id) || matchingLinks.length > 0;
   html += `<div class="object-row library-robot-row ${componentSelected ? 'active' : ''}" data-scene-robot="${escape(id)}">
     ${hasLinks ? `<button type="button" class="disclosure" data-expand-robot aria-expanded="${expanded}" aria-label="Links of ${name}">${expanded ? '▾' : '▸'}</button>` : ''}
     ${library ? `<input type="checkbox" data-robot-visible aria-label="Show ${name}"${robot.visible ? ' checked' : ''}>` : ''}
     <button type="button" class="robot-row" data-select-robot aria-pressed="${componentSelected}">${icon('robot')}<span class="node-label">${name}</span><small>${indicators}</small></button>
   </div>`;
   if (!expanded) continue;
   for (const link of matchesRobot ? links : matchingLinks) {
     const linkSelected = selected && selectedRobot.link === link;
     html += `<div class="object-row robot-link-row ${linkSelected ? 'active' : ''}" data-scene-robot="${escape(id)}" data-robot-link="${link}">
       <button type="button" class="robot-row" aria-label="${linkName(link)} of ${name}" aria-pressed="${linkSelected}">${icon('cube')}<span class="node-label">${linkName(link)}</span></button>
     </div>`;
   }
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
 if(!html)html+=filter?'<p class="empty-hint">No matching objects.</p>':'<p class="empty-hint">Import geometry or insert a robot from Global Libraries.</p>';
 $('object-tree').innerHTML=html;
 $('object-status').textContent=`${project.geometry?.length??0} imported files · ${activePath.targets.length} locations`;
}
async function replaceStudy(candidate) {
 candidate=upgradeStudyPaths(candidate,studies.store.resolveResource);
 const scenes=await Promise.all(candidate.geometry.map(asset=>parseGLB(fromBase64(asset.base64))));
 if(!viewportAttempted){
  viewportAttempted=true;
  try{viewport=new Viewport($('viewport'),handleViewportPick);viewport.station.visible=false;viewport.grid.visible=false;
   viewport.pickLevel=$('pick-level').value;
   viewport.pickIntent=$('pick-intent').value;
   viewport.onPickPreview=displayPickPreview;
   viewport.onContextPick=showSelectionActions;}
  catch(error){$('webgl-error').hidden=false;toast(`3D setup: ${error.message}`,true);}
 }
 stop();for(const id of viewport?.assets.keys()??[])viewport.removeAsset(id);
 for (const id of viewport?.libraryRobots.keys() ?? []) viewport.removeLibraryRobot(id);
 project=candidate;motion=project;activePaths.clear();browsedOperation=null;selection=null;
 activePath=project.paths[0]??emptyPath;selectedId=activePath.targets[0]?.id??null;
 expandedFiles.clear();expandedNodes.clear();expandedRobots.clear();$('object-filter').value='';
 clearSelection();
 buildJog();await viewport?.setModel(definition(project), project.mechanismId);
 for(let i=0;i<project.geometry.length;i++)await viewport?.addAsset(project.geometry[i],scenes[i]);
 const robots = project.libraryRobots ?? [];
 if (viewport && robots.length) {
   const loaded = await Promise.allSettled(robots.map(robot => viewport.addLibraryRobot(robot,resourceFor(robot))));
   if (loaded.some(result => result.status === 'rejected')) toast('Some library robot meshes could not be loaded. Reopen the Study to retry.', true);
 }
 $('project-name').value=project.name;$('tool-length').value=motion.toolLength;$('asset-properties').hidden=true;$('library-robot-properties').hidden=true;
 compile();renderLive();renderObjects();
 if (JOINTS.length) selectRobot(project);
 else if (robots.length) selectRobot(robots[0]);
 renderPickReference();
 viewport?.resize();setView('iso');
}
async function applyMechanism(model) {
 stop();
 if(project.robot?.assetId)viewport?.resetAssetPose(project.robot.assetId);
 if(model.assetId){
  const asset=project.geometry.find(a=>a.id===model.assetId);
  model.baseMatrix=viewport.placement(asset).toArray();viewport.bindModel(model);
 }
 const oldMechanismId=project.mechanismId;
 dropPickReference('robot', oldMechanismId);
 project.robot=model;project.model=model.id;project.mechanismId=crypto.randomUUID();
 motion=project;
 motion.currentJoints = [...model.home];
 activePaths.delete(oldMechanismId);
 activePath = createRobotPath('Path 1', model.home);
 motion.paths = [activePath];
 activePaths.set(project.mechanismId, activePath.id);
 selectedId=null;
 $('tool-length').value = motion.toolLength;
 buildJog();await viewport?.setModel(model, project.mechanismId);changed();renderLive();renderObjects();viewport?.fit();
 selectRobot(project);
 toast('Mechanism applied. Jog each joint to verify the link bindings and direction.');
}
const editor=new KinematicsEditor({getProject:()=>project,getViewport:()=>viewport,onApply:applyMechanism,download});
$('open-kinematics').onclick=()=>{stop();editor.open(selection?.kind === 'asset' ? selection.id : undefined);};
async function insertLibraryRobot(resource) {
  const robots = project.libraryRobots ?? [];
  const robot = withRobotPaths(createLibraryRobot(resource, robots, Boolean(project.mechanismId)));
  await viewport?.addLibraryRobot(robot, resource);
  project.libraryRobots = [...robots, robot];
  selectRobot(robot);
  persist();
  viewport?.fit();
}

async function insertLibraryResource(resource) {
  if (!resource.geometry) return insertLibraryRobot(resource);
  if (project.geometry.length >= 50) throw new Error('A Study can contain up to 50 imported files.');
  const base64 = await studies.store.geometryBytes(resource.geometry.assetRef);
  if (project.geometry.reduce((sum, asset) => sum + asset.base64.length, base64.length) > 160 * 1024 * 1024) {
    throw new Error('The Study geometry limit is 120 MB.');
  }
  const asset = {
    ...resource.geometry,
    id: crypto.randomUUID(),
    name: resource.name,
    libraryResource: { id: resource.id, version: resource.version },
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    visible: true,
    hiddenNodes: [],
    base64,
  };
  const scene = await parseGLB(fromBase64(base64));
  await viewport?.addAsset(asset, scene);
  project.geometry.push(asset);
  expandedFiles.add(asset.id);
  persist();
  renderObjects();
  selectObject(asset.id);
  viewport?.fit();
}

async function updateLibraryRobot(instance, resource) {
  const robot = { ...instance, resourceVersion: resource.version };
  const libraryRobots = project.libraryRobots.map(entry => entry === instance ? robot : entry);
  validateProject({ ...project, libraryRobots }, studies.store.resolveResource);
  await viewport?.addLibraryRobot(robot, resource);
  project.libraryRobots = libraryRobots;
  selectRobot(robot);
  persist();
  toast(`${robot.name} now uses resource v${robot.resourceVersion}.`);
}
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
for (const [id, field] of [['pick-level', 'pickLevel'], ['pick-intent', 'pickIntent']]) {
  $(id).onchange = event => {
    if (!viewport) return;
    viewport[field] = event.target.value;
    viewport.clearPickPreview();
  };
}
function operationRow(button) {
  if (!button) return null;
  const robotId = button.closest('[data-op-owner]')?.dataset.opOwner;
  if (!robotId) return null;
  const pathId = button.closest('[data-op-path-id]')?.dataset.opPathId;
  return { robotId, pathId, locationId: button.dataset.target };
}

function focusOperation({ robotId, pathId, locationId }) {
  const owner = $('operations-tree').querySelector(`[data-op-owner="${CSS.escape(robotId)}"]`);
  const path = pathId === undefined ? null : owner?.querySelector(`[data-op-path-id="${CSS.escape(pathId)}"]`);
  const button = locationId !== undefined ? path?.querySelector(`[data-target="${CSS.escape(locationId)}"]`)
    : path ? path.querySelector('[data-op-path]') : owner?.querySelector('[data-op-robot]');
  button?.focus();
}

function activateBrowsedOperation() {
  const { robot, path, location } = resolveBrowsedOperation();
  if (!robot || !path) return;
  selectRobot(robot, undefined, path.id);
  showPaths();
  if (location) selectTarget(location.id);
  renderOperations();
  focusOperation(browsedOperation);
}

$('set-current-operation').onclick = activateBrowsedOperation;
$('operations-tree').onclick = event => {
  const row = operationRow(event.target.closest('button'));
  if (!row) return;
  browsedOperation = row;
  const { robot, path, location } = resolveBrowsedOperation();
  if (robot === motion && path === activePath && location) {
    selectTarget(location.id);
  } else renderOperations();
  focusOperation(row);
};

$('operations-tree').oncontextmenu = event => {
  const row = operationRow(event.target.closest('button'));
  if (row?.pathId === undefined) return;
  event.preventDefault();
  const anchor = event.target.getBoundingClientRect();
  browsedOperation = row;
  const { robot, path } = resolveBrowsedOperation();
  renderOperations();
  focusOperation(row);
  if (!path) return;
  if (robot === motion && path === activePath) {
    const location = path.targets.find(target => target.id === row.locationId);
    if (!location) return;
    selectTarget(location.id);
    focusOperation(row);
    showCommandMenu(location.name, [['Go to Location', () => goToLocation(location.id, row)]], event, anchor);
  } else showCommandMenu(path.name, [['Set Current Operation', activateBrowsedOperation]], event, anchor);
};

function showPaths() {
  switchTab(['targets-tab', 'code-tab'], ['targets-panel', 'code-panel'], 0);
}

$('path-select').onchange = event => {
  selectRobot(motion, undefined, event.target.value);
  showPaths();
};

function editPath(action) {
  if (!activePath.id) return;
  const labels = { create: 'New Path', rename: 'Rename Path', delete: 'Delete Path' };
  const deleting = action === 'delete';
  const dialog = $('path-dialog');
  const name = $('path-name');
  const confirm = $('confirm-path');
  $('path-dialog-title').textContent = labels[action];
  $('path-name-field').hidden = deleting;
  name.required = !deleting;
  name.value = action === 'create' ? nextPathName() : activePath.name;
  $('path-error').hidden = true;
  $('path-delete-description').hidden = !deleting;
  $('path-delete-description').textContent = deleting ? `Delete “${activePath.name}” and its ${activePath.targets.length} locations from ${robotName()}?` : '';
  confirm.textContent = action === 'create' ? 'Create Path' : labels[action];
  confirm.className = deleting ? 'danger' : 'primary';
  dialog.showModal();
  if (deleting) $('cancel-path').focus();
  else { name.focus(); name.select(); }

  $('path-form').onsubmit = event => {
    event.preventDefault();
    const value = name.value.trim();
    if (!deleting && (!value || motion.paths.some(path => path.name.toLowerCase() === value.toLowerCase() && (action === 'create' || path !== activePath)))) {
      $('path-error').textContent = 'Enter a unique path name for this robot.';
      $('path-error').hidden = false;
      return;
    }
    if (action === 'create') {
      const path = createRobotPath(value, motion.currentJoints);
      motion.paths.push(path);
      selectRobot(motion, undefined, path.id);
      persist();
    } else if (deleting) {
      motion.paths = motion.paths.filter(path => path !== activePath);
      selectRobot(motion);
      persist();
    } else {
      activePath.name = value;
      changed();
    }
    dialog.close();
    showPaths();
    $('path-select').focus();
  };
}

function nextPathName() {
  let number = motion.paths.length + 1;
  while (motion.paths.some(path => path.name.toLowerCase() === `path ${number}`)) number++;
  return `Path ${number}`;
}

$('operation-new-path').onclick = $('editor-new-path').onclick = () => editPath('create');
$('editor-teach-location').onclick = () => $('teach-target').click();
$('rename-path').onclick = () => editPath('rename');
$('delete-path').onclick = () => editPath('delete');
$('cancel-path').onclick = () => $('path-dialog').close();

function setObjectVisibility(target, visible) {
  if (target.kind === 'robot') {
    const robot = robotFor(target.id);
    robot.visible = visible;
    viewport?.updateLibraryRobot(robot, motion === robot);
  } else {
    const asset = project.geometry.find(entry => entry.id === target.id);
    if (target.path) {
      asset.hiddenNodes = asset.hiddenNodes.filter(path => path !== target.path);
      if (!visible) asset.hiddenNodes.push(target.path);
    } else asset.visible = visible;
    viewport?.placeAsset(asset.id);
  }
  updateSelectionCommands();
  persist();
}

function showSelectionActions(target, event) {
  const anchor = event.target.getBoundingClientRect();
  if (target.kind === 'location') {
    if (!isCurrentLocation(target)) return;
    const location = activePath.targets.find(item => item.id === target.id);
    if (!location) return;
    selectTarget(location.id);
    showCommandMenu(location.name, [['Go to Location', () => goToLocation(location.id, target)]], event, anchor);
    return;
  }
  handleViewportPick(target);
  const actions = [];
  if (viewport?.canFitSelection(target)) actions.push(['Fit selection', () => viewport.fitSelection(target)]);
  if (target.kind === 'robot') {
    actions.push(['Open Robot Center', openRobotCenter]);
    if (!$('teach-target').disabled) actions.push(['Teach location', () => $('teach-target').click()]);
    if (target.link !== undefined) actions.push(['Select parent robot', () => selectRobot(robotFor(target.id))]);
  }
  const object = target.kind === 'robot' ? robotFor(target.id) : project.geometry.find(asset => asset.id === target.id);
  const canHide = target.kind === 'asset' || (object !== project && target.link === undefined);
  if (canHide && object) {
    const visible = target.path ? !object.hiddenNodes.includes(target.path) : object.visible;
    actions.push([visible ? 'Hide' : 'Show', () => {
      setObjectVisibility(target, !visible);
      renderObjects();
    }]);
  }
  if (actions.length) showCommandMenu($('selection-properties').textContent, actions, event, anchor);
}

function showCommandMenu(title, actions, event, anchor) {
  const menu = $('selection-actions');
  $('selection-actions-title').textContent = title;
  $('selection-actions-buttons').replaceChildren(...actions.map(([label, run]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.onclick = () => { menu.hidePopover(); run(); };
    return button;
  }));
  const x = event.clientX || anchor.left;
  const y = event.clientY || anchor.bottom;
  menu.showPopover();
  menu.style.left = `${Math.max(0, Math.min(x, innerWidth - menu.offsetWidth))}px`;
  menu.style.top = `${Math.max(0, Math.min(y, innerHeight - menu.offsetHeight))}px`;
  $('selection-actions-buttons').firstElementChild.focus();
}

$('object-tree').oncontextmenu = event => {
  const robot = event.target.closest('[data-scene-robot]');
  const asset = event.target.closest('[data-asset]');
  const target = robot ? { kind: 'robot', id: robot.dataset.sceneRobot, link: robot.hasAttribute('data-robot-link') ? Number(robot.dataset.robotLink) : undefined }
    : asset ? { kind: 'asset', id: asset.dataset.asset, path: asset.dataset.path ?? '' }
    : null;
  if (!target) return;
  event.preventDefault();
  showSelectionActions(target, event);
};

$('object-tree').onclick=event=>{
 const robotRow = event.target.closest('[data-scene-robot]');
 if (robotRow) {
   const id = robotRow.dataset.sceneRobot;
   const robot = robotFor(id);
   if (event.target.closest('[data-expand-robot]')) {
     if (expandedRobots.has(id)) expandedRobots.delete(id);
     else expandedRobots.add(id);
     renderObjects();
     $('object-tree').querySelector(`[data-scene-robot="${CSS.escape(id)}"] [data-expand-robot]`)?.focus();
   } else if (event.target.matches('[data-robot-visible]')) {
     setObjectVisibility({kind:'robot',id:robot.id},event.target.checked);
   } else {
     const link = robotRow.dataset.robotLink;
     selectRobot(robot, link === undefined ? undefined : Number(link));
     const selector = link === undefined ? '[data-select-robot]' : 'button';
     const linkFilter = link === undefined ? '' : `[data-robot-link="${link}"]`;
     $('object-tree').querySelector(`[data-scene-robot="${CSS.escape(id)}"]${linkFilter} ${selector}`)?.focus();
   }
   return;
 }
 const row=event.target.closest('[data-asset]');if(!row)return;
 const asset=project.geometry.find(a=>a.id===row.dataset.asset);if(!asset)return;
 if(event.target.closest('[data-expand-file]')){expandedFiles.has(asset.id)?expandedFiles.delete(asset.id):expandedFiles.add(asset.id);renderObjects();}
 else if(event.target.closest('[data-expand-node]')){const key=asset.id+':'+row.dataset.path;expandedNodes.has(key)?expandedNodes.delete(key):expandedNodes.add(key);renderObjects();}
 else if(event.target.matches('[data-visible], [data-node-visible]')){
  setObjectVisibility({kind:'asset',id:asset.id,path:row.dataset.path??''},event.target.checked);
 }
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
 renderPickReference();
 buildJog();
 selectRobot(motion);
 changed();
 renderLive();
};
$('remove-library-robot').onclick=()=>{
 if (motion === project || !window.confirm(`Remove “${motion.name}” and its motion targets from this Study?`)) return;
 stop();
 dropPickReference('robot', motion.id);
 viewport?.removeLibraryRobot(motion.id);
 activePaths.delete(motion.id);
 project.libraryRobots = project.libraryRobots.filter(robot => robot !== motion);
 const nextRobot = project.mechanismId ? project : project.libraryRobots[0];
 if (nextRobot) selectRobot(nextRobot);
 else {
   motion = project;
   activePath = emptyPath;
   selectedId = null;
   buildJog();
   clearSelection();
   compile();
   renderLive();
 }
 persist();
};
$('asset-apply').onclick=()=>{
 const asset=selection?.kind==='asset'&&project.geometry.find(a=>a.id===selection.id);if(!asset)return;
 const pose=['x','y','z','a','b','c'].map(key=>Number($(`asset-${key}`).value));
 if(pose.some(n=>!Number.isFinite(n)||Math.abs(n)>1e8)){toast('Enter finite placement coordinates.',true);return;}
 if(project.robot?.assetId===asset.id&&(asset.units!==$('asset-units').value||asset.upAxis!==$('asset-up').value)){toast('Set units and up axis before applying kinematics. Reload or remove the mechanism binding to change them.',true);return;}
 asset.name=$('asset-name').value.trim().slice(0,256)||asset.name;asset.units=$('asset-units').value;asset.upAxis=$('asset-up').value;asset.position=pose.slice(0,3);asset.rotation=pose.slice(3);
 if(project.robot?.assetId===asset.id){project.robot.baseMatrix=viewport.placement(asset).toArray();viewport.update(project.currentJoints,project.toolLength,motion===project);compile();renderLive();}
 viewport?.placeAsset(asset.id);renderObjects();renderPickReference();persist();
};
$('asset-remove').onclick=async()=>{
 const id=selection?.kind==='asset'&&selection.id;if(!id)return;
 if(project.robot?.assetId===id){toast('Load another robot before removing the active mechanism geometry.',true);return;}
 dropPickReference('asset', id);
 viewport?.removeAsset(id);project.geometry=project.geometry.filter(a=>a.id!==id);clearSelection();persist();
};
bindRibbonTabs();

function openRobotCenter() {
  if (!JOINTS.length) return;
  if (selection?.kind !== 'robot' && selection?.kind !== 'location') selectRobot(motion);
  $('robot-center').hidden = false;
  fitRobotCenter();
}

function fitRobotCenter() {
  const panel = $('robot-center');
  if (panel.hidden) return;
  const bottom = Math.min(innerHeight, $('viewport').getBoundingClientRect().bottom) - 8;
  const bounds = panel.getBoundingClientRect();
  const top = Math.max(34, Math.min(bounds.top, bottom - 150));
  panel.style.top = `${top}px`;
  panel.style.maxHeight = `${Math.max(150, bottom - top)}px`;
  if (panel.style.left) panel.style.left = `${Math.max(0, Math.min(bounds.left, innerWidth - bounds.width))}px`;
}
new ResizeObserver(fitRobotCenter).observe($('viewport'));

$('open-robot-center').onclick = openRobotCenter;
$('close-robot-center').onclick = () => { $('robot-center').hidden = true; };
$('robot-center-list').onclick = event => {
  const id = event.target.closest('[data-center-robot]')?.dataset.centerRobot;
  const robot = robotFor(id);
  if (!robot) return;
  selectRobot(robot);
  $('robot-center-list').querySelector(`[data-center-robot="${CSS.escape(id)}"]`)?.focus();
};
$('fit-all').onclick = () => setView($('viewport-view').value);
const robotPanel = $('robot-center');
new WorkspaceLayout(() => {
  for (const property of ['left', 'right', 'top', 'max-height']) robotPanel.style.removeProperty(property);
  fitRobotCenter();
});
trackDrag(robotPanel.firstElementChild, () => robotPanel.getBoundingClientRect(), (origin, dx, dy) => {
  robotPanel.style.left = `${Math.max(0, Math.min(innerWidth - origin.width, origin.left + dx))}px`;
  robotPanel.style.top = `${Math.max(34, origin.top + dy)}px`;
  robotPanel.style.right = 'auto';
  fitRobotCenter();
});

studies=new Studies({getDocument:()=>project,loadDocument:replaceStudy,stop,toast,onView:view=>{
 const welcome=view==='welcome';$('welcome-page').hidden=!welcome;$('workspace').hidden=welcome;$('app').classList.toggle('show-welcome',welcome);
 if(welcome){$('robot-center').hidden=true;$('selection-actions').hidePopover();}
 else { renderOperations(); requestAnimationFrame(()=>viewport?.resize()); }
}});
const libraryDialog = new LibraryDialog({store:studies.store,insert:insertLibraryResource,update:updateLibraryRobot});
$('open-global-libraries').onclick=()=>{stop();libraryDialog.open();};
$('welcome-library').onclick=()=>{stop();libraryDialog.open({manageOnly:true});};
$('update-library-robot').onclick=()=>{stop();libraryDialog.open({target:motion});};
await studies.init();
