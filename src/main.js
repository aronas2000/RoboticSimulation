import './style.css';
import { JOINTS, HOME, forward, poseFromMatrix, matrixFromPose, inverse } from './robot.js';
import { createDemo, validateProject, serializeProject, STORAGE_KEY } from './project.js';
import { compileProgram, sampleProgram, traceProgram } from './motion.js';
import { exportKRL } from './krl.js';
import { Viewport } from './viewport.js';

const $ = id => document.getElementById(id);
const icon = name => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const escape = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fixed = (value, digits = 1) => (Math.abs(value) < 0.5 * 10 ** -digits ? 0 : value).toFixed(digits);
let project = createDemo();
let restoreError = false;
try {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) project = validateProject(JSON.parse(saved));
} catch { restoreError = true; }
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
  autosaveTimer = setTimeout(() => {
    try {
      localStorage.setItem(STORAGE_KEY, serializeProject(project));
      $('save-state').textContent = 'Autosaved';
    } catch { $('save-state').textContent = 'Save a project file'; }
  }, 180);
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
  $('krl-preview').textContent = programError ? `Export blocked: ${programError}` : exportKRL(project).source;
  $('export-krl').disabled = Boolean(programError) || !project.targets.length;
  $('teach-target').disabled = project.targets.length >= 500;
  renderTransport();
  renderRows();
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

$('joint-inputs').innerHTML = JOINTS.map((joint, i) => `<div class="joint-row"><label class="joint-label" for="joint-${i}"><strong>${joint.name}</strong><span>${joint.label}</span><div class="joint-value"><input id="joint-${i}" type="number" min="${joint.min}" max="${joint.max}" step="0.1" aria-label="${joint.name} joint angle"/><span>°</span></div></label><input id="slider-${i}" class="joint-slider" type="range" min="${joint.min}" max="${joint.max}" step="0.1" aria-label="${joint.name} joint slider"/><div class="joint-limits"><span>${joint.min}°</span><span>${joint.max}°</span></div></div>`).join('');
$('tcp-inputs').innerHTML = ['x', 'y', 'z', 'a', 'b', 'c'].map(key => `<label>${key.toUpperCase()}<input id="tcp-${key}" aria-label="TCP ${key.toUpperCase()}" type="number" step="0.1"/></label>`).join('');
$('cartesian-buttons').innerHTML = ['x', 'y', 'z'].flatMap(key => [-1, 1].map(sign => `<button data-axis="${key}" data-sign="${sign}" aria-label="Jog ${key.toUpperCase()} ${sign < 0 ? 'minus' : 'plus'}">${key.toUpperCase()} ${sign < 0 ? '−' : '+'}</button>`)).join('');

JOINTS.forEach((joint, i) => {
  const apply = (raw, empty = false) => {
    stop();
    const value = Number(raw);
    if (empty || !Number.isFinite(value) || value < joint.min || value > joint.max) {
      toast(`${joint.name} must be between ${joint.min}° and ${joint.max}°.`, true);
      $(`joint-${i}`).value = fixed(project.currentJoints[i], 2);
      return;
    }
    const joints = [...project.currentJoints];
    joints[i] = value;
    setJoints(joints);
  };
  $(`joint-${i}`).addEventListener('change', event => apply(event.target.value, !event.target.value.trim()));
  $(`slider-${i}`).addEventListener('input', event => apply(event.target.value));
});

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
    if (file.size > 2 * 1024 * 1024) throw new Error('Project files must be smaller than 2 MB.');
    const candidate = validateProject(JSON.parse(await file.text()));
    project = candidate;
    selectedId = project.targets[0]?.id ?? null;
    $('project-name').value = project.name;
    $('tool-length').value = project.toolLength;
    changed();
    renderLive();
    toast('Project opened.');
  } catch (error) { toast(`Could not open project: ${error.message}`, true); }
  event.target.value = '';
});
$('new-demo').addEventListener('click', () => {
  if (!window.confirm('Replace the current study with the demo? Save a project file first if you want to keep it.')) return;
  stop();
  project = createDemo();
  selectedId = project.targets[0].id;
  $('project-name').value = project.name;
  $('tool-length').value = project.toolLength;
  changed();
  renderLive();
  viewport?.fit();
  toast('Demo study loaded.');
});
for (const id of ['help', 'model-info']) $(id).addEventListener('click', () => { stop(); $('about-dialog').showModal(); });
for (const name of ['iso', 'top', 'front']) $(`view-${name}`).addEventListener('click', () => {
  viewport?.fit(name);
  for (const button of document.querySelectorAll('.view-controls button')) button.classList.toggle('selected', button.id === `view-${name}`);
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
window.addEventListener('beforeunload', () => {
  try { localStorage.setItem(STORAGE_KEY, serializeProject(project)); } catch { /* Portable JSON save remains available. */ }
});

try { viewport = new Viewport($('viewport'), selectTarget); }
catch (error) { $('webgl-error').hidden = false; console.warn('WebGL viewport unavailable:', error.message); }
$('project-name').value = project.name;
$('tool-length').value = project.toolLength;
compile();
renderLive();
if (restoreError) toast('The browser autosave could not be restored. The demo is loaded; you can open a saved JSON project.', true);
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
