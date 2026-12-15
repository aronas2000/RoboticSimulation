import './style.css';
import './welcome.css';
import './theme.css';
import './workspace.css';
import './command-workspace.css';
import './graphic-viewer.css';
import './tree-viewers.css';
import './path-editor.css';
import './robot-center.css';
import './placement.css';
import './docking.css';
import './sequence.css';
import './engineering-context.css';
import './desktop-shell.css';
import {EngineeringContext,SimulationRouter,sameOwner} from './engineering-context.js';
import {EngineeringWorkspace} from './engineering-workspace.js';
import {Matrix4} from 'three';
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
import { timingParameters, validateTiming, progressTime } from './timing.js';
import { cycleTimeReport, stepTime, selectedPlaybackRange, contiguousPlaybackRange, jointSeries, cycleTimeCSV, samplePlayback } from './cycle-time.js';
import { verificationFingerprint } from './path-verification.js';
import { captureCollisionScene } from './collision-scene.js';
import { EQUIPMENT_CATEGORIES, MAX_EQUIPMENT_JOINTS, validateEquipment, validateEquipmentAssets, attachedEquipment, reparentEquipment } from './equipment.js';
import { collisionSetReference, selectorKey, validateCollisionSets } from './collision-sets.js';
import { prepareCollisionScene, evaluateCollisionPose } from './collision.js';
import { generateOlp, packageOlp, importOlpPair } from './kuka-olp.js';
import { OLP_PROFILES, defaultOlpSettings, validateOlpSettings, validateOlpLocation, parseOlpActions, formatOlpActions } from './olp-settings.js';
import { Viewport } from './viewport.js';
import { pickIntentLabels } from './picking.js';
import { frameSettings, frameOptions, frameDefinition, activeAssignment, locationAssignment, toolArgument, baseWorldMatrix, tcpInBase, validateFrameConfig, validateFrameAssignment, upsertFrame, deleteFrame, rootMatrix } from './frames.js';
import { FRAME_METHODS, requiredFramePoints, buildWorldFrame, ownedFramePose } from './frame-construction.js';
import { selectLocations, selectedLocations, moveLocations, reverseLocations, insertionIndex, copyLocations, batchLocations, transformLocations, CommandHistory } from './path-editing.js';
import { trackDrag, WorkspaceLayout } from './workspace-layout.js';
import { CommandRegistry, mountCommandWorkspace } from './command-workspace.js';
import { shortcutCommand } from './command-catalog.js';
import { selectionKey,updateSceneSelection } from './viewer-interactions.js';
import { ViewerWorkspace } from './viewer-workspace.js';
import { TreeViewers } from './tree-viewers.js';
import { PathEditorWorkspace } from './path-editor-workspace.js';
import { RobotCenterWorkspace } from './robot-center-workspace.js';
import { retaughtLocation } from './robot-jog.js';
import { PlacementWorkspace } from './placement-workspace.js';
import {SequenceWorkspace} from './sequence-workspace.js';
import {sequenceReference} from './sequence-model.js';
import { PlacementHistory, MAX_PLACEMENT_TARGETS, poseMatrix, poseValues, finitePose, worldPlacement, placementKey, samePlacementState, planObjectPlacement, planLocationPlacement, rigidMatrix } from './placement-model.js';
import { editPathCells, closestTracePoint, pickedPathLocation } from './path-editor-model.js';
import { emptyTreeLayout,pruneTreeLayout,folderOf,treeRefKey,reorderTreeLocations } from './tree-layout.js';

const $ = id => document.getElementById(id);
const icon = name => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const escape = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fixed = (value, digits = 1) => (Math.abs(value) < 0.5 * 10 ** -digits ? 0 : value).toFixed(digits);
let project = upgradeStudyPaths(createBlankStudy());
let motion = project;
let studies,commandRegistry,commandWorkspace,workspaceLayout,sequenceWorkspace,engineeringContext,simulationRouter,engineeringWorkspace;
const placementFields = ['x','y','z','a','b','c'];
const robotName = () => motion === project ? definition(project).name : motion.name;
const emptyPath = { startJoints: [], targets: [] };
const activePaths = new Map();
let activePath = emptyPath;
const robotId = robot => robot === project ? project.mechanismId : robot.id;
const studyRobots = () => [...(project.mechanismId ? [project] : []), ...project.libraryRobots];
const resourceFor = instance => studies.store.resolveResource(instance.resourceId, instance.resourceVersion);
const modelFor = robot => robot === project ? definition(project) : libraryRobotModel(robot, resourceFor(robot));
const activeModel = () => modelFor(motion);
function motionProject() {
  // Export needs the actual robot-root transform to express WORLD bases in robot coordinates.
  const robot = activeModel();
  return {
    version: 2, model: robot.id, robot, name: project.name, geometry: motion === project && robot.assetId ? project.geometry.filter(asset=>asset.id===robot.assetId) : [],
    toolLength: motion.toolLength, currentJoints: motion.currentJoints, ...(motion.frames ? {frames:motion.frames} : {}), ...(motion.olp?{olp:motion.olp}:{}),
    startJoints: activePath.startJoints, targets: activePath.targets,
  };
}
let JOINTS=activeModel().joints, HOME=activeModel().home;
const forward=(q,tool)=>fk(q,tool,activeModel());
const inverse=(pose,q,tool)=>ik(pose,q,tool,activeModel());
let selection = null,sceneSelections=[],viewerWorkspace,treeViewers,pathEditor,robotCenter,placement;
let pathPickDraft=null;
let frameDraft=null;
let lastJogGate='';
const expandedRobots = new Set();
const expandedFiles=new Set(),expandedNodes=new Set();
let selectedId = null;
let selectedIds = new Set();
let selectionAnchor = null;
let locationClipboard = null;
const history = new CommandHistory();
const placementHistory=new PlacementHistory();
let browsedOperation = null;
let program;
let programError = '';
let exportError = '';
let olpGenerated=null, olpPreviewMode='src';
let pendingOlpImport=null, olpImportGeneration=0;
let traces = [];
let playing = false;
let playbackRange=null,simulationPhase='idle';
let timingReport=null;
let elapsed = 0;
let activeTarget = null;
let playbackFrameTarget = null;
let viewport;
let toastTimer;
let viewportAttempted=false;
const verificationCache=new Map();
let verificationJob=null,verificationFailure=null;
let collisionJob=null,collisionResult=null,collisionMessage='',collisionLive=null,collisionLastCheck=0,collisionWitness=null;

function toast(message, error = false) {
  $('toast').textContent = message;
  $('toast').classList.toggle('error', error);
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, error ? 6500 : 3200);
}

function persist() {
  sequenceWorkspace?.stopPreview();
  if(placement?.session)placement.cancel();
  if(project.treeLayout)project.treeLayout=pruneTreeLayout(project.treeLayout,project);
  invalidateCollisionContext();
  studies?.markDirty();
  sequenceWorkspace?.refresh();
}

function solverStatus(message = 'Joint limits OK', error = false) {
  $('solver-status').classList.toggle('error', error);
  $('solver-status').lastElementChild.textContent = message;
}

function liveAssignment() {
  return playbackFrameTarget ? locationAssignment(playbackFrameTarget) : activeAssignment(motion);
}

function frameNames(assignment) {
  return {tool:frameDefinition(motion,'tool',assignment.toolId).name,base:frameDefinition(motion,'base',assignment.baseId).name};
}

function targetPose(target) {
  const {toolId,baseId}=locationAssignment(target);
  return tcpInBase(motion,activeModel(),baseId,forward(target.joints,toolArgument(motion,toolId)).tcp);
}

function renderFrameControls() {
  const active=activeAssignment(motion);
  for (const [kind,id] of [['tool',active.toolId],['base',active.baseId]]) {
    const select=$('active-'+kind);
    select.replaceChildren(...frameOptions(motion,kind).map(frame=>new Option(frame.name,frame.id)));
    select.value=id;
    select.disabled=!JOINTS.length;
  }
  $('open-frame-manager').disabled=$('center-frame-manager').disabled=!JOINTS.length;
  $('open-frame-builder').disabled=!JOINTS.length||!viewport;
  $('tool-length').disabled=!JOINTS.length;
  $('tool-length').value=motion.toolLength;
  const names=frameNames(active);
  $('jog-frame-label').textContent=names.tool+' · '+names.base+' · mm / degrees';
}

function renderLive() {
  if(!JOINTS.length){
    for(const key of ['x','y','z','a','b','c'])$('live-'+key).textContent='—';
    $('live-frame-label').textContent='Tool center point · No robot';
    viewport?.update([],0);
    viewport?.setBaseFrames(null);
    syncAttachedEquipment();
    return;
  }
  motion.currentJoints.forEach((q, i) => {
    const input = $('joint-'+i);
    if (document.activeElement !== input) input.value = fixed(q, 2);
    $('slider-'+i).value = q;
  });
  const model=activeModel(), active=activeAssignment(motion), live=liveAssignment();
  const tool=toolArgument(motion,live.toolId);
  const livePose=tcpInBase(motion,model,live.baseId,forward(motion.currentJoints,tool).tcp);
  const jogPose=playbackFrameTarget?tcpInBase(motion,model,active.baseId,forward(motion.currentJoints,toolArgument(motion,active.toolId)).tcp):livePose;
  const names=frameNames(live);
  $('live-frame-label').textContent=names.tool+' · '+names.base+(playbackFrameTarget?' · Simulation':'');
  Object.entries(livePose).forEach(([key,value]) => {
    $('live-'+key).textContent = fixed(value) + ('abc'.includes(key) ? '°' : '');
    const input = $('tcp-'+key);
    if (document.activeElement !== input) input.value = fixed(jogPose[key], 2);
  });
  if (motion === project) viewport?.update(motion.currentJoints,tool);
  else viewport?.updateLibraryRobot(motion,true,tool);
  viewport?.setBaseFrames(motion,model,live.baseId,$('show-frames').checked && motion.visible!==false);
  syncAttachedEquipment();robotCenter?.sync();
}

function setJoints(joints, save = true) {
  // Inspection highlights describe the exact sampled pose, not later jog positions.
  if(collisionWitness&&!$('collision-live').checked&&joints.some((q,i)=>q!==motion.currentJoints[i])){
    collisionWitness=null;
    viewport?.showCollisionWitness(null,null);
    $('collision-pose-status').textContent='Pose changed. Check current pose again.';
    $('collision-pose-status').dataset.collision='unchecked';
  }
  motion.currentJoints = [...joints];
  renderLive();
  solverStatus();
  if (save) persist();
}

function renderTransport() {
  const available=Boolean(program?.segments.length),duration=program?.duration??0;
  const playLabel=playing?'Pause simulation':'Play simulation';
  if($('play').getAttribute('aria-label')!==playLabel){$('play').innerHTML=icon(playing?'pause':'play');$('play').setAttribute('aria-label',playLabel);}
  const simulationLabel=playing?'Pause':'Play';
  if($('simulation-play').textContent!==simulationLabel)$('simulation-play').textContent=simulationLabel;
  $('simulation-play').disabled=$('simulation-stop').disabled=$('simulation-prev').disabled=$('simulation-next').disabled=!available;
  $('timeline').min=$('simulation-timeline').min=playbackRange?.start??0;
  $('timeline').max = $('simulation-timeline').max=playbackRange?.end??(duration||1);
  $('timeline').value = $('simulation-timeline').value=elapsed;
  $('timeline').disabled = $('simulation-timeline').disabled = !available;
  $('play').disabled = !available;
  const label=fixed(elapsed,2)+' / '+fixed(duration,2)+' s';
  $('playback-time').textContent=label;
  $('simulation-time').textContent=label;
  const target=activePath.targets.find(target=>target.id===activeTarget);
  $('simulation-phase').textContent=(playing?'Playing':simulationPhase==='idle'?'Ready':elapsed>=(playbackRange?.end??duration)-1e-7?'Complete':'Paused')+
    (target?' · '+target.name+' · '+(simulationPhase==='dwell'?'Dwell':'Motion'):'')+
    (playbackRange?' · Selected range':' · Current operation');
  $('simulation-scope').textContent=playbackRange?'Selected range: '+fixed(playbackRange.end-playbackRange.start,2)+' s':'Current operation';
  $('simulation-rate').value=$('playback-rate').value;
  const x=48+(duration?Math.max(0,Math.min(1,elapsed/duration)):0)*692;
  for(const marker of document.querySelectorAll('[data-time-cursor]')){marker.setAttribute('x1',x);marker.setAttribute('x2',x);}
  engineeringWorkspace?.refresh();
}

function pauseSimulation(){
  playing=false;
  persist();
  renderTransport();
}
function stop() {
  sequenceWorkspace?.stopPreview();
  placement?.cancel();
  robotCenter?.stop();
  if (playing) { playing = false; persist(); }
  playbackRange=null;simulationPhase='idle';
  if (playbackFrameTarget) { playbackFrameTarget=null; renderLive(); }
  renderTransport();
}

function applySimulationTime(time,save=false){
  if(!program?.segments.length)return;
  elapsed=Math.max(playbackRange?.start??0,Math.min(playbackRange?.end??program.duration,time));
  const state=samplePlayback(program,elapsed,playbackRange);
  activeTarget=state.targetId;
  simulationPhase=state.phase;
  playbackFrameTarget=activePath.targets.find(target=>target.id===state.targetId)??null;
  setJoints(state.joints,save);
  pathEditor?.syncPlayback(activeTarget);
  renderTransport();
}

function canMonitorCollision(){
  return Boolean(viewport&&JOINTS.length&&enabledCollisionSets().length);
}
function checkSimulationCollision({scanOnly=false}={}){
  if(!$('simulation-pause-collision').checked)return false;
  const scan=collisionResult&&collisionResult.fingerprint===collisionFingerprint()?collisionResult.result:null;
  // Guard the entire active modeled path before moving. A collision at
  // any point or unresolved coverage must not be skipped by playback.
  if(!scan||scan.mode!=='continuous'||!scan.complete||scan.status==='overlap'){
    playing=false;persist();renderTransport();
    toast(scan?.status==='overlap'?'Playback guarded: continuous scan found mesh contact. Inspect the collision or disable the guard.':'Playback guarded: run Check continuous path and resolve incomplete coverage first.',true);
    return true;
  }
  if(scanOnly)return false;
  const result=canMonitorCollision()?currentCollisionCheck():null;
  if(result?.status==='overlap'||!result?.complete){
    playing=false;
    persist();renderTransport();
    toast(result?.status==='overlap'?'Simulation paused: mesh surface contact at sampled pose.':'Simulation paused: collision check unavailable or incomplete.',true);
    return true;
  }
  return false;
}

function showSimulation(){
  workspaceLayout?.reveal('path');
  switchTab(['targets-tab','code-tab','verification-tab','collision-tab','simulation-tab'],['targets-panel','code-panel','verification-panel','collision-panel','simulation-panel'],4);
  renderSimulationPanel();
}

function renderSimulationPanel(){
  timingReport=program?.segments.length?cycleTimeReport(program,activePath.targets):null;
  $('simulation-owner').textContent=activePath.id?robotName()+' · '+activePath.name:'No active robot path';
  $('simulation-estimate').textContent=timingReport?fixed(timingReport.total,3)+' s estimated cycle':programError?'Timing unavailable: '+programError:'Teach a location to estimate cycle time.';
  for(const [id,value] of [['cycle-total',timingReport?.total],['cycle-motion',timingReport?.movement],['cycle-dwell',timingReport?.dwell],['cycle-ptp',timingReport?.ptp],['cycle-lin',timingReport?.lin]])$(id).textContent=value===undefined?'—':fixed(value,3)+' s';
  $('cycle-export').disabled=!timingReport;
  $('simulation-pause-collision').disabled=!canMonitorCollision();
  if(!canMonitorCollision())$('simulation-pause-collision').checked=false;
  const report=timingReport;
  $('cycle-rows').innerHTML=report?report.rows.map((row,i)=>'<tr data-cycle-location="'+escape(row.id)+'"><td>'+String(i+1).padStart(2,'0')+'</td><td><button type="button" class="verification-locate" data-cycle-select="'+escape(row.id)+'">'+escape(row.name)+'</button></td><td>'+escape(row.motion)+'</td>'+
    [row.start,row.move,row.dwell,row.arrival,row.end,row.total].map(value=>'<td>'+fixed(value,3)+'</td>').join('')+
    '<td><button type="button" class="button" data-cycle-play="'+escape(row.id)+'">Play</button></td></tr>').join(''):'<tr><td colspan="10" class="empty-hint">No compiled motion.</td></tr>';
  $('cycle-breakdown').innerHTML=report?report.rows.map(row=>'<span class="cycle-motion-block" style="width:'+(100*row.move/report.total)+'%" title="'+escape(row.name)+' · '+fixed(row.move,3)+' s motion"></span>'+(row.dwell?'<span class="cycle-dwell-block" style="width:'+(100*row.dwell/report.total)+'%" title="'+escape(row.name)+' · '+fixed(row.dwell,3)+' s dwell"></span>':'')).join(''):'';
  const joint=$('simulation-joint'),previous=joint.value;
  joint.replaceChildren(...JOINTS.map((item,index)=>new Option(item.name,String(index))));
  if([...joint.options].some(option=>option.value===previous))joint.value=previous;
  renderJointGraphs();
  updateSimulationCommands();
  renderTransport();
}

function renderJointGraphs(){
  const index=Number($('simulation-joint').value),joint=program?.model.joints[index];
  const points=joint&&timingReport?jointSeries(program,index):[];
  const unit=joint?.type==='prismatic'?'mm':'°';
  for(const [id,field,label,units] of [['joint-position-graph','position','Joint position',unit],['joint-velocity-graph','velocity','Joint velocity',unit+'/s']]){
    if(!points.length){$(id).innerHTML='<text x="48" y="64" fill="currentColor" font-size="13">No compiled motion</text>';continue;}
    let min=Math.min(...points.map(point=>point[field])),max=Math.max(...points.map(point=>point[field]));
    if(field==='velocity'){min=Math.min(min,0);max=Math.max(max,0);}
    if(max-min<1e-9){min-=1;max+=1;}
    const range=max-min;min-=range*.06;max+=range*.06;
    const duration=program.duration||1,x=t=>48+t/duration*692,y=v=>110-(v-min)/(max-min)*84;
    const grid=Array.from({length:5},(_,i)=>{
      const fraction=i/4,v=min+(max-min)*fraction,t=duration*fraction;
      return '<line x1="48" x2="740" y1="'+y(v)+'" y2="'+y(v)+'" stroke="currentColor" opacity=".12"/>'+
        '<text x="43" y="'+(y(v)+3)+'" text-anchor="end" fill="currentColor" opacity=".8" font-size="10">'+fixed(v,1)+'</text>'+
        '<line x1="'+x(t)+'" x2="'+x(t)+'" y1="26" y2="110" stroke="currentColor" opacity=".12"/>'+
        '<text x="'+x(t)+'" y="126" text-anchor="middle" fill="currentColor" opacity=".8" font-size="10">'+fixed(t,1)+'</text>';
    }).join('');
    const polyline=points.map(point=>x(point.time).toFixed(2)+','+y(point[field]).toFixed(2)).join(' ');
    $(id).innerHTML='<text x="48" y="15" fill="currentColor" font-size="11">'+escape(joint.name+' · '+label+' ('+units+')')+'</text>'+grid+
      '<polyline points="'+polyline+'" fill="none" stroke="'+(field==='position'?'#00b8d4':'#e5a64e')+'" stroke-width="1.7" vector-effect="non-scaling-stroke"/>'+
      '<line data-time-cursor x1="'+x(elapsed)+'" x2="'+x(elapsed)+'" y1="26" y2="110" stroke="#ff5500" stroke-width="1.6"/>'+
      '<text x="744" y="126" fill="currentColor" font-size="10">s</text>';
  }
}
function updateSimulationCommands(){
  $('simulation-selected').disabled=!program?.segments.length||selectedIds.size!==1;
  $('simulation-selected-range').disabled=!program||selectedIds.size<1||!contiguousPlaybackRange(program,selectedIds)||!!frameDraft||!!pathPickDraft;
  $('simulation-full').disabled=!program?.segments.length;
  $('simulation-joint').disabled=!program?.segments.length;
  $('open-simulation').disabled=!activePath.id;
  const available=canMonitorCollision();
  $('simulation-pause-collision').disabled=!available;
  if(!available)$('simulation-pause-collision').checked=false;
}
function playRange(range){
 if(frameDraft||pathPickDraft){toast('Finish or cancel the active pick mode before playback.',true);return;}
 if(!range)return;
 simulationRouter?.select('operation');
 stop();
 // The continuous scan must be valid before moving to the selected start.
 if(checkSimulationCollision({scanOnly:true}))return;
 playbackRange=range;
 applySimulationTime(range.start);
 if(checkSimulationCollision())return;
 playing=true;renderTransport();
}
function playSelectedLocation(id=selectedId){playRange(program&&selectedPlaybackRange(program,id));}
function playSelectedRange(){
 const range=program&&contiguousPlaybackRange(program,selectedIds);
 if(!range){toast('Select contiguous locations in the current operation.',true);return;}
 playRange(range);
}

function redrawPath() {
  const result=activeVerification();
  const states=result&&$('verification-colors').checked?new Map(result.locations.map(row=>[row.id,row.status])):new Map();
  if(collisionResult&&$('collision-colors').checked&&collisionResult.fingerprint===collisionFingerprint()){
    const map={overlap:'error',clearance:'warning',incomplete:'incomplete',clear:'pass'};
    const rank={pass:0,incomplete:1,warning:2,error:3};
    for(const row of collisionResult.result.rows){const status=map[row.status];if(row.id&&status&&(!states.has(row.id)||rank[status]>rank[states.get(row.id)]))states.set(row.id,status);}
  }
  viewport?.setPath(traces, activePath.targets, motion.toolLength, selectedIds, activeModel(), locationOwner(), motion,states);
}

function selectedTarget() { return activePath.targets.find(target => target.id === selectedId); }

function locationOwner() { return { robotId: robotId(motion), pathId: activePath.id }; }

function isCurrentLocation(owner) {
  return owner.robotId === robotId(motion) && owner.pathId === activePath.id;
}

function chosenLocations() { return selectedLocations(activePath.targets, selectedIds); }

const verificationLabels={pass:'Pass',warning:'Warning',error:'Error',incomplete:'Incomplete'};
const verificationSymbols={pass:'✓',warning:'!',error:'×',incomplete:'?'};
function verificationKey(robot=motion,path=activePath){
  return path?.id&&robotId(robot)?JSON.stringify([robotId(robot),path.id]):null;
}
function verificationInput(robot=motion,path=activePath){
  const model=modelFor(robot);
  return {model:model.id,robot:model,toolLength:robot.toolLength,frames:robot.frames,startJoints:path.startJoints,targets:path.targets};
}
function verificationContext(){
  const key=verificationKey();
  if(!key)return null;
  const input=verificationInput();
  return {key,input,fingerprint:verificationFingerprint(input)};
}
function verifiedPath(robot=motion,path=activePath){
  const key=verificationKey(robot,path),entry=key&&verificationCache.get(key);
  if(!entry)return null;
  return entry.fingerprint===verificationFingerprint(verificationInput(robot,path))?entry.result:null;
}
function activeVerification(){return verifiedPath();}
function verificationBlocksExport(){
  const result=activeVerification();
  return result?.status==='error'||result?.status==='incomplete';
}
function verificationBadge(state,compact=false){
  const label=verificationLabels[state]??'Not verified';
  const symbol=verificationSymbols[state]??'—';
  return '<span class="verification-tag" data-state="'+(verificationLabels[state]?state:'unchecked')+'" title="'+label+'" aria-label="'+label+'">'+symbol+(compact?'':' '+label)+'</span>';
}
function issueMarkup(issues){
  if(!issues.length)return '<span class="verification-ok">No sampled issues.</span>';
  return '<ul class="verification-issues">'+issues.map(item=>'<li data-state="'+escape(item.severity)+'">'+
    '<strong>'+escape(verificationLabels[item.severity]??item.severity)+'</strong> '+escape(item.message)+
    (item.fraction!==undefined?' <small>('+Math.round(item.fraction*100)+'% of inbound move)</small>':'')+'</li>').join('')+'</ul>';
}
function cancelVerification(){
  const job=verificationJob;verificationJob=null;
  job?.worker?.terminate();
}
function checkVerificationContext(){
  if(!verificationJob&&!verificationFailure)return;
  const context=verificationContext();
  if(verificationJob&&(verificationJob.key!==context?.key||verificationJob.fingerprint!==context?.fingerprint))cancelVerification();
  if(verificationFailure&&(verificationFailure.key!==context?.key||verificationFailure.fingerprint!==context?.fingerprint))verificationFailure=null;
}
function renderVerificationPanel(){
  const key=verificationKey(),result=activeVerification(),busy=Boolean(verificationJob);
  const stale=key&&verificationCache.has(key)&&!result;
  const label=key?robotName()+' · '+activePath.name:'Select a robot and path';
  $('verification-owner').textContent=label;
  $('verification-status').textContent=busy?'Verification running…':result?'Verification: '+verificationLabels[result.status]:stale?'Verification: stale':key?'Verification: not run':'Verification: —';
  $('verification-status').dataset.state=result?.status??'unchecked';
  $('verification-summary').textContent=busy?'Checking taught poses and inbound segments…':verificationFailure?verificationFailure.message:
    !key?'Activate a robot-owned path first.':!activePath.targets.length?'Teach at least one location to verify the path.':
    stale?'Path inputs changed. Run verification again.':!result?'Run verification to check this path.':[
      result.counts.pass+' passed',result.counts.warning+' warnings',result.counts.error+' errors',result.counts.incomplete+' incomplete',
      result.analysisSamples.toLocaleString()+' segment samples'
    ].join(' · ');
  $('verification-summary').dataset.state=verificationFailure?'error':result?.status??'unchecked';
  $('verification-collision-summary').textContent=collisionSummary();
  $('verification-results').hidden=busy||!result;
  $('verification-filter').disabled=busy||!result;
  $('clear-verification').disabled=!busy&&!key||(!busy&&!verificationCache.has(key)&&!verificationFailure);
  if(busy||!result){$('verification-start').replaceChildren();$('verification-rows').replaceChildren();return;}
  $('verification-start').innerHTML='<strong>Program start</strong> '+verificationBadge(result.start.status)+' '+issueMarkup(result.start.issues);
  $('verification-coverage').textContent=result.verifiedSegments+' connected segments sampled without errors · '+result.independentSegments+' independently sampled after earlier failures · '+result.totalSegments+' total';
  renderVerificationRows(result);
}
function renderVerificationRows(result=activeVerification()){
  if(!result)return;
  const filter=$('verification-filter').value;
  const rows=result.locations.filter(row=>filter==='all'||(filter==='issues'?row.status!=='pass':row.status===filter));
  $('verification-rows').innerHTML=rows.map(row=>'<tr data-verification-row="'+escape(row.id)+'">'+
    '<td><button type="button" class="verification-locate" data-verify-location="'+escape(row.id)+'" title="Select location in the Path Editor and Graphic Viewer">'+escape(row.name)+'</button><small>'+escape(row.motion)+'</small></td>'+
    '<td>'+verificationBadge(row.status)+'</td>'+
    '<td><small>Taught pose: '+(row.locationReachable?'valid':'invalid')+' · Inbound motion: '+(row.segmentChecked?'sampled':'not fully checked')+'</small>'+issueMarkup(row.issues)+'</td></tr>').join('')||
    '<tr><td colspan="3" class="empty-hint">No locations match this filter.</td></tr>';
}
function refreshVerificationUI(){
  renderKrlPreview();
  renderRows();renderOperations();redrawPath();renderVerificationPanel();
}
function showVerification(){
  workspaceLayout?.reveal('path');
  switchTab(['targets-tab','code-tab','verification-tab','collision-tab','simulation-tab'],['targets-panel','code-panel','verification-panel','collision-panel','simulation-panel'],2);
  renderVerificationPanel();
}
function runVerification(){
  const context=verificationContext();
  if(!context||!context.input.targets.length||verificationJob)return;
  stop();verificationFailure=null;verificationCache.delete(context.key);
  showVerification();
  if(enabledCollisionSets().length&&!collisionJob)runCollisionPath(false);
  const job={key:context.key,fingerprint:context.fingerprint,worker:null};
  verificationJob=job;
  const complete=(result,error)=>{
    if(verificationJob!==job)return;
    cancelVerification();
    const current=verificationContext();
    if(current?.key!==job.key||current.fingerprint!==job.fingerprint){refreshVerificationUI();return;}
    if(error)verificationFailure={key:job.key,fingerprint:job.fingerprint,message:'Verification failed: '+error};
    else{
      if(verificationCache.size>=64)verificationCache.delete(verificationCache.keys().next().value);
      verificationCache.set(job.key,{fingerprint:job.fingerprint,result});
    }
    refreshVerificationUI();
  };
  try{
    job.worker=new Worker(new URL('./verification-worker.js',import.meta.url),{type:'module'});
    job.worker.onmessage=event=>complete(event.data.result,event.data.error);
    job.worker.onerror=event=>{event.preventDefault();complete(null,event.message||'Verification worker unavailable.');};
    job.worker.onmessageerror=()=>complete(null,'Could not read verification result.');
    job.worker.postMessage(context.input);
    refreshVerificationUI();
  }catch(error){complete(null,error.message);}
}
function clearVerification(){
  cancelVerification();verificationFailure=null;
  const key=verificationKey();if(key)verificationCache.delete(key);
  refreshVerificationUI();
}
$('verify-path').onclick=$('run-verification').onclick=runVerification;
$('verification-tab').onclick=showVerification;
$('clear-verification').onclick=clearVerification;
$('verification-filter').onchange=()=>renderVerificationRows();
$('verification-colors').onchange=redrawPath;
$('verification-rows').onclick=event=>{
  const id=event.target.closest('[data-verify-location]')?.dataset.verifyLocation;
  if(id&&activeVerification())selectTarget(id,true);
};


function renderLocationProperties() {
  const targets = selection?.kind === 'location' ? chosenLocations() : [];
  $('location-properties').hidden = $('location-batch-form').hidden = !targets.length;
  if (!targets.length) return;
  const common = field => targets.every(target => target[field] === targets[0][field]);
  $('selection-properties').textContent = targets.length === 1 ? targets[0].name : targets.length + ' locations selected';
  $('location-robot').textContent = robotName();
  $('location-operation').textContent = activePath.name;
  $('location-motion').textContent = common('motion') ? targets[0].motion : 'Mixed';
  $('location-speed').textContent = common('motion') && common('speed')
    ? targets[0].speed + (targets[0].motion === 'PTP' ? '%' : ' mm/s') : 'Mixed';
  const assignments=targets.map(locationAssignment);
  for(const [kind,field] of [['tool','toolId'],['base','baseId']]) {
    const commonId=assignments.every(item=>item[field]===assignments[0][field])?assignments[0][field]:null;
    $('location-'+kind).textContent=commonId?frameDefinition(motion,kind,commonId).name:'Mixed';
    $('batch-'+kind).replaceChildren(new Option('Leave unchanged',''),...frameOptions(motion,kind).map(frame=>new Option(frame.name,frame.id)));
    $('batch-'+kind).value='';
  }
  const result=activeVerification();
  const rows=result?targets.map(target=>result.locations.find(row=>row.id===target.id)).filter(Boolean):[];
  $('location-verification').textContent=!rows.length?'Not verified':rows.length===1?verificationLabels[rows[0].status]+(rows[0].issues.length?' · '+rows[0].issues[0].message:''):rows.map(row=>verificationLabels[row.status]).filter((value,index,array)=>array.indexOf(value)===index).join(' / ');
  $('location-olp-summary').textContent=targets.length===1?(targets[0].olp?[(targets[0].olp.status!==undefined?'S/T '+targets[0].olp.status+'/'+targets[0].olp.turn:''),(targets[0].olp.approximation!==undefined?'Approximation '+targets[0].olp.approximation+(targets[0].motion==='PTP'?'%':' mm'):''),(targets[0].olp.actions?.length?targets[0].olp.actions.length+' I/O instruction(s)':'')].filter(Boolean).join(' · ')||'Exact stop':'Exact stop / no I/O'):'Select one location to edit KRL instructions';
  const timing=targets.map(timingParameters);
  $('location-acceleration').textContent=timing.every(t=>t.accelerationPct===timing[0].accelerationPct)?timing[0].accelerationPct+'%':'Mixed';
  $('location-dwell').textContent=timing.every(t=>t.dwellSeconds===timing[0].dwellSeconds)?fixed(timing[0].dwellSeconds,3)+' s':'Mixed';
  $('batch-acceleration').value='';$('batch-dwell').value='';
  $('batch-motion').value = '';
  $('batch-speed').value = '';
}

function resetLocationSelection() {
  selectedId = null;
  selectedIds = new Set();
  selectionAnchor = null;
}

function applyLocationSelection(ids, primary, anchor = primary) {
  sequenceWorkspace?.stopPreview();
  placement?.cancel();
  robotCenter?.stop('Location selection changed');
  selectedIds = new Set(activePath.targets.filter(target => ids.includes(target.id)).map(target => target.id));
  selectedId = selectedIds.has(primary) ? primary : [...selectedIds].at(-1) ?? null;
  selectionAnchor = anchor;
  if (!selectedId) {
    if (selection?.kind === 'location') clearSelection();
    return;
  }
  browsedOperation = { ...locationOwner(), locationId: selectedId };
  treeViewers?.revealOperation(browsedOperation);
  selection = { kind: 'location', id: selectedId, ...locationOwner() };sceneSelections=[];treeViewers?.clearObjectSelection();
  viewport?.select(null);
  for (const panel of ['asset-properties', 'library-robot-properties', 'link-properties']) $(panel).hidden = true;
  renderObjects();
}

function setLocationSelection(id, modifiers = {}) {
  if (!activePath.targets.some(target => target.id === id)) return false;
  const result = selectLocations(activePath.targets, [...selectedIds], selectionAnchor, id, {
    toggle: Boolean(modifiers.ctrlKey || modifiers.metaKey),
    range: Boolean(modifiers.shiftKey),
  });
  applyLocationSelection(result.ids, result.primary, result.anchor);
  return true;
}

function selectTarget(id, reveal = true, modifiers = {}) {
  if (!setLocationSelection(id, modifiers)) return;
  pathEditor?.syncSelection();
  $('target-count').textContent = `${activePath.targets.length} ${activePath.targets.length === 1 ? 'location' : 'locations'}${selectedIds.size ? ` · ${selectedIds.size} selected` : ''}`;
  renderLocationProperties();
  updateSelectionCommands();
  renderOperations();
  redrawPath();
  if (reveal) {
    showPaths();
    pathEditor?.revealLocation(id);
  }
}

function selectOwnedLocation(owner,id,reveal=false,modifiers={}){
 const robot=robotFor(owner?.robotId),path=robot?.paths.find(p=>p.id===owner.pathId);
 if(!path?.targets.some(t=>t.id===id)||studies?.busy||frameDraft||pathPickDraft||document.querySelector('dialog[open]'))return false;
 sequenceWorkspace?.stopPreview();
 if(!sameOwner(owner,locationOwner()))selectRobot(robot,undefined,path.id);
 selectTarget(id,reveal,modifiers);return true;
}
function goToLocation(id, owner = locationOwner()) {
  if (!isCurrentLocation(owner)&&!selectOwnedLocation(owner,id,false)) return;
  const target = activePath.targets.find(target => target.id === id);
  if (!target) return;
  stop();
  elapsed = 0;
  activeTarget = null;
  setActiveFrames(locationAssignment(target));
  setJoints(target.joints);
  renderTransport();
  pathEditor?.syncPlayback(null);
  selectTarget(id);
  toast(`Moved ${robotName()} to “${target.name}”.`);
}

function renderRows() {
  $('target-count').textContent = activePath.targets.length+' locations'+(selectedIds.size?' · '+selectedIds.size+' selected':'');
  $('path-robot').textContent = JOINTS.length ? robotName() : 'Select a robot';
  $('path-select').replaceChildren(...motion.paths.map(path => new Option(path.name, path.id)));
  $('path-select').value = activePath.id ?? '';
  $('path-select').disabled = !activePath.id;
  pathEditor?.render();
  renderLocationProperties();
  updateSelectionCommands();
}

function compile() {
  cancelPathPick();
  stop();
  checkVerificationContext();
  invalidateCollisionContext();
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
    $('program-status').textContent = 'Motion compilation incomplete · See Path Verification';
    $('program-status').classList.add('error');
    toast(programError, true);
  }
  renderKrlPreview();
  renderTransport();
  renderRows();
  renderOperations();
  redrawPath();
  renderVerificationPanel();
  renderCollisionPanel();
  renderSimulationPanel();
}

function olpAvailable(){
  return Boolean(activePath.id&&JOINTS.length===6&&JOINTS.every(joint=>joint.type==='revolute'));
}
function showOlp(){
  workspaceLayout?.reveal('path');
  switchTab(['targets-tab','code-tab','verification-tab','collision-tab','simulation-tab'],['targets-panel','code-panel','verification-panel','collision-panel','simulation-panel'],1);
  renderKrlPreview();
  updateSelectionCommands();
}
function olpContextNotes(){
  const verification=activeVerification();
  const currentCollision=collisionResult&&collisionResult.fingerprint===collisionFingerprint()?collisionResult.result:null;
  return [
    {severity:'warning',code:'kinematic-review',message:verification?'Sampled path verification: '+verificationLabels[verification.status]+'. Review every warning.':'Sampled Path Verification has not been run for these inputs.'},
    {severity:'warning',code:'collision-review',message:currentCollision?'Continuous modeled-path collision: '+collisionLabels[currentCollision.status]+(currentCollision.complete?'':' (partial coverage)')+'. Surface contact and conservative interval bounds on the Taelox modeled interpolation; not solid containment, OEM controller trajectory or safety validation.':'No current collision scan. Verify clearance for the actual controller trajectory.'}
  ];
}
function renderOlpSource(){
  const generated=olpGenerated;
  for(const mode of ['src','dat','review']){
    const button=$('olp-preview-'+mode);
    button.classList.toggle('active',olpPreviewMode===mode);
    button.setAttribute('aria-pressed',String(olpPreviewMode===mode));
  }
  $('krl-preview').textContent=generated?.files?
    (olpPreviewMode==='src'?generated.source:olpPreviewMode==='dat'?generated.data:generated.files['REVIEW.txt']):
    (exportError||'No structured KRL program. Select a supported robot and teach locations.');
}
function renderKrlPreview(){
  exportError='';olpGenerated=null;
  $('olp-owner').textContent=activePath.id?robotName()+' · '+activePath.name:'No active robot operation';
  const settings=motion.olp??defaultOlpSettings();
  $('olp-profile-label').textContent=OLP_PROFILES[settings.profile]?.label??'Draft profile';
  let issues=[];
  if(!olpAvailable())exportError='Select a six-axis revolute robot and an operation.';
  else if(!activePath.targets.length)exportError='Teach at least one location.';
  else if(programError)exportError='Export blocked: '+programError;
  else if(verificationBlocksExport())exportError='Export blocked: Path Verification contains errors or incomplete checks.';
  else {
    try{
      olpGenerated=generateOlp(motionProject(),{pathName:activePath.name,compiled:program});
      issues=olpGenerated.report.issues;
      if(!olpGenerated.report.ready)exportError='Resolve offline OLP errors before exporting.';
      else{
        const notes=olpContextNotes();
        issues=[...issues,...notes];
        olpGenerated.report.issues=issues;
        olpGenerated.files['REVIEW.txt']+='\r\nTAELOX ANALYSIS STATUS\r\n'+notes.map(item=>item.message).join('\r\n')+'\r\n';
      }
    }catch(error){exportError=error.message;}
  }
  if(exportError&&!issues.some(item=>item.severity==='error'))issues.push({severity:'error',message:exportError});
  const errors=issues.filter(item=>item.severity==='error').length,warnings=issues.filter(item=>item.severity==='warning').length;
  $('olp-summary').textContent=errors?errors+' blocking finding(s) · '+warnings+' review warning(s)':warnings+' review warning(s) · Draft subset checks passed';
  $('olp-summary').dataset.state=errors?'error':warnings?'warning':'unchecked';
  $('olp-issues').innerHTML=issues.map(item=>{
    const target=activePath.targets.find(target=>target.id===item.targetId);
    return '<li data-state="'+escape(item.severity)+'"><strong>'+escape(item.severity.toUpperCase())+'</strong> '+
      (target?'<button type="button" class="verification-locate" data-olp-target="'+escape(target.id)+'">'+escape(target.name)+'</button> · ':'')+escape(item.message)+'</li>';
  }).join('');
  renderOlpSource();
  updateOlpCommands();
}
function updateOlpCommands(){
  const available=olpAvailable(),ready=Boolean(olpGenerated?.files&&olpGenerated.report.ready&&!exportError&&!verificationJob);
  $('open-olp').disabled=!available;
  $('olp-settings').disabled=!available;
  $('olp-import').disabled=!available||motion.paths.length>=MAX_ROBOT_PATHS||remainingCapacity()<1;
  $('location-olp').disabled=!available||selectedIds.size!==1;
  $('olp-download-src').disabled=$('olp-download-dat').disabled=$('olp-download-zip').disabled=!ready;
  $('export-krl').disabled=!ready;
}
function downloadOlp(kind){
  if(!olpGenerated?.files||!olpGenerated.report.ready||exportError||verificationJob)return;
  const name=olpGenerated.name;
  if(kind==='zip'){
    download(name+'_DRAFT.zip',packageOlp(olpGenerated),'application/zip');
    toast('Draft SRC/DAT package exported with review checklist.');
  }else{
    const filename=name+'.'+kind;
    download(filename,olpGenerated.files[filename],'text/plain');
    toast('Draft '+kind.toUpperCase()+' exported. Keep the paired file with it.');
  }
}
for(const mode of ['src','dat','review'])$('olp-preview-'+mode).onclick=()=>{olpPreviewMode=mode;renderOlpSource();};
for(const mode of ['src','dat','zip'])$('olp-download-'+mode).onclick=()=>downloadOlp(mode);
$('open-olp').onclick=showOlp;
$('olp-verify').onclick=()=>{renderKrlPreview();updateSelectionCommands();};
$('olp-issues').onclick=event=>{
  const id=event.target.closest('[data-olp-target]')?.dataset.olpTarget;
  if(id)selectTarget(id,true);
};

function openOlpSettings(){
  if(!olpAvailable())return;
  stop();
  const settings=motion.olp??defaultOlpSettings();
  $('olp-settings-owner').textContent=robotName();
  $('olp-profile').replaceChildren(...Object.entries(OLP_PROFILES).map(([id,profile])=>new Option(profile.label,id)));
  $('olp-profile').value=settings.profile;
  for(const kind of ['tool','base']){
    const mappings=settings[kind==='tool'?'tools':'bases'];
    const table=$('olp-map-'+kind);
    table.replaceChildren(...frameOptions(motion,kind).map(frame=>{
      const tr=document.createElement('tr'),name=document.createElement('td'),slot=document.createElement('td'),select=document.createElement('select');
      name.textContent=frame.name;
      select.dataset.frameId=frame.id;select.setAttribute('aria-label',frame.name+' controller slot');
      select.replaceChildren(new Option('Inline frame',''),...Array.from({length:16},(_,i)=>new Option(String(i+1),String(i+1))));
      select.value=String(mappings.find(mapping=>mapping.frameId===frame.id)?.slot??'');
      slot.append(select);tr.append(name,slot);return tr;
    }));
  }
  $('olp-settings-error').hidden=true;
  $('olp-settings-dialog').showModal();
}
$('olp-settings').onclick=openOlpSettings;
$('olp-settings-close').onclick=()=>$('olp-settings-dialog').close();
$('olp-settings-form').onsubmit=event=>{
  event.preventDefault();
  const mappings=kind=>[...$('olp-map-'+kind).querySelectorAll('select')].filter(select=>select.value!=='').map(select=>({frameId:select.dataset.frameId,slot:Number(select.value)}));
  try{
    const next=validateOlpSettings({profile:$('olp-profile').value,tools:mappings('tool'),bases:mappings('base')},motion.frames);
    pathEdit('Set KUKA controller profile and mappings',()=>{motion.olp=next;});
    $('olp-settings-dialog').close();
  }catch(error){$('olp-settings-error').textContent=error.message;$('olp-settings-error').hidden=false;}
};

function openLocationOlp(){
  const target=selectedIds.size===1&&selectedTarget();
  if(!target||!olpAvailable())return;
  stop();
  const params=target.olp??{};
  $('location-olp-owner').textContent=target.name+' · '+target.motion;
  $('olp-status-value').value=params.status??'';
  $('olp-turn-value').value=params.turn??'';
  $('olp-approximation-value').value=params.approximation??'';
  $('olp-approximation-value').max=target.motion==='PTP'?100:1000;
  $('olp-approximation-label').textContent=target.motion==='PTP'?'Approximation % (C_PTP)':'Approximation mm (C_DIS)';
  $('olp-actions').value=formatOlpActions(params.actions);
  $('location-olp-error').hidden=true;
  $('location-olp-dialog').showModal();
}
$('location-olp').onclick=openLocationOlp;
$('location-olp-close').onclick=()=>$('location-olp-dialog').close();
$('location-olp-form').onsubmit=event=>{
  event.preventDefault();
  const target=selectedIds.size===1&&selectedTarget();
  if(!target)return;
  const value=id=>$(id).value.trim()===''?undefined:Number($(id).value);
  try{
    const params={status:value('olp-status-value'),turn:value('olp-turn-value'),approximation:value('olp-approximation-value')};
    const actions=parseOlpActions($('olp-actions').value);
    if(actions.length)params.actions=actions;
    const validated=validateOlpLocation({...target,olp:params});
    pathEdit('Edit location KRL instructions',()=>{if(validated.olp)target.olp=validated.olp;else delete target.olp;});
    $('location-olp-dialog').close();
  }catch(error){$('location-olp-error').textContent=error.message;$('location-olp-error').hidden=false;}
};

function olpImportContext(){
  return JSON.stringify([robotId(motion),activeModel(),motion.toolLength,motion.frames??null,motion.olp??null]);
}
function clearOlpImport(){
  olpImportGeneration++;pendingOlpImport=null;
  $('olp-import-commit').disabled=true;
  $('olp-import-review').textContent='Select a supported .src and .dat pair, then validate.';
}
$('olp-import').onclick=()=>{
  if($('olp-import').disabled)return;
  stop();clearOlpImport();
  $('olp-import-src').value=$('olp-import-dat').value='';
  $('olp-import-name').value='';
  $('olp-import-dialog').showModal();
};
$('olp-import-close').onclick=()=>$('olp-import-dialog').close();
$('olp-import-dialog').addEventListener('close',clearOlpImport);
for(const id of ['olp-import-src','olp-import-dat'])$(id).onchange=clearOlpImport;
$('olp-import-validate').onclick=async()=>{
  clearOlpImport();
  const ticket=olpImportGeneration,context=olpImportContext();
  const src=$('olp-import-src').files[0],dat=$('olp-import-dat').files[0];
  try{
    if(!src||!dat||src.size>2_000_000||dat.size>2_000_000)throw Error('Choose a SRC and DAT file (up to 2 MB each).');
    const [source,data]=await Promise.all([src.text(),dat.text()]);
    if(ticket!==olpImportGeneration||!$('olp-import-dialog').open||context!==olpImportContext())return;
    const imported=importOlpPair(source,data,motionProject());
    if(imported.targets.length>remainingCapacity())throw Error('Not enough remaining robot location capacity.');
    pendingOlpImport={context,imported};
    $('olp-import-name').value=imported.name.slice(0,64);
    $('olp-import-review').textContent=imported.targets.length+' location(s) parsed. A new operation will be created; existing operations will not be overwritten.\n'+
      'Cartesian joints were resolved from preceding poses; Status/Turn values are retained but not applied to the IK solver.\n'+
      imported.report.issues.map(item=>item.severity.toUpperCase()+': '+item.message).join('\n');
    $('olp-import-commit').disabled=false;
  }catch(error){
    if(ticket===olpImportGeneration)$('olp-import-review').textContent='Import rejected: '+error.message;
  }
};
$('olp-import-commit').onclick=()=>{
  if(!pendingOlpImport||pendingOlpImport.context!==olpImportContext()||motion.paths.length>=MAX_ROBOT_PATHS)return clearOlpImport();
  const {imported}=pendingOlpImport,name=$('olp-import-name').value.trim();
  if(!name||name.length>64||motion.paths.some(path=>path.name.toLowerCase()===name.toLowerCase())){
    $('olp-import-review').textContent='Enter a unique operation name (1–64 characters).';return;
  }
  if(imported.targets.length>remainingCapacity())return clearOlpImport();
  pathEdit('Import KRL operation',()=>{
    const path=createRobotPath(name,imported.startJoints);path.targets=imported.targets;
    motion.paths.push(path);selectRobot(motion,undefined,path.id);
  });
  $('olp-import-dialog').close();
  showOlp();toast('KRL imported as a new draft operation. Review and verify the reconstructed path.');
};

function changed() {
  compile();
  renderFrameControls();
  renderLive();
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
  if(robotCenter){robotCenter.absolute(pose);return;}
  stop();
  const {toolId,baseId}=activeAssignment(motion);
  const solution = inverse(baseWorldMatrix(motion,activeModel(),baseId).multiply(matrixFromPose(pose)), motion.currentJoints, toolArgument(motion,toolId));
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
  $('robot-center-model').textContent=JOINTS.length?'Active robot · '+robotName():'';
  $('robot-center-list').innerHTML = studyRobots().map(robot => {
    const id = robotId(robot);
    const name = robot === project ? definition(project).name : robot.name;
    return `<button type="button" data-center-robot="${escape(id)}" aria-pressed="${id === activeId}">${icon('robot')}<span>${escape(name)}</span></button>`;
  }).join('');
}

function updateSelectionCommands() {
  const selectedRobot = (selection?.kind === 'robot' && robotFor(selection.id) === motion)
    || (selection?.kind === 'location' && isCurrentLocation(selection));
  $('go-to-location').disabled = selectedIds.size !== 1 || !!frameDraft || !!pathPickDraft || !!robotCenter?.hold.session;
  updatePathCommands();
  const robotCommandUnavailable = !activePath.id || !selectedRobot || playing || !!frameDraft || !!pathPickDraft || !!robotCenter?.hold.session;
  $('home').disabled=!JOINTS.length||!!frameDraft||!!pathPickDraft||!!robotCenter?.hold.session;
  $('teach-target').disabled = robotCommandUnavailable || !canTeach();
  $('editor-teach-location').disabled = $('teach-target').disabled;
  $('editor-new-path').disabled = $('operation-new-path').disabled = !JOINTS.length || motion.paths.length >= MAX_ROBOT_PATHS;
  $('rename-path').disabled = !activePath.id;
  $('delete-path').disabled = motion.paths.length < 2||!!sequenceReference(project,robotId(motion),activePath.id);
  $('delete-path').title=sequenceReference(project,robotId(motion),activePath.id)?'Remove the operation from the Sequence Editor first.':'Delete Path';
  $('reset-playback').disabled = !activePath.id;
  $('set-start').disabled = robotCommandUnavailable;
  $('update-target').disabled = robotCommandUnavailable || selectedIds.size !== 1;
  updateOlpCommands();
  $('export-krl').title=verificationBlocksExport()?'Resolve verification errors and incomplete checks before exporting.':'Export draft SRC/DAT ZIP (controller verification required)';
  $('verify-path').disabled=$('run-verification').disabled=!activePath.id||!activePath.targets.length||Boolean(verificationJob);
  updateCollisionCommands();
  updateSimulationCommands();
  $('viewport-fit-selection').disabled = !viewport?.canFitSelection(selectedViewerTargets());
  viewerWorkspace?.refresh();treeViewers?.refresh();pathEditor?.refresh();refreshPathPickCommands();
  $('open-frame-manager').disabled=$('center-frame-manager').disabled=!JOINTS.length;
  $('open-frame-builder').disabled=!JOINTS.length||!viewport;
  robotCenter?.refresh();placement?.refresh();sequenceWorkspace?.refresh();engineeringWorkspace?.refresh();
}

function canTeach() {
  return Boolean(activePath.id) && motion.paths.reduce((total, path) => total + path.targets.length, 0) < MAX_ROBOT_TARGETS;
}

function buildJog() {
 robotCenter?.stop('Mechanism changed');
 JOINTS=activeModel().joints;HOME=activeModel().home;
 const empty=!JOINTS.length;
 for(const id of ['home','apply-tcp','tool-length','tcp-tab','open-robot-center'])$(id).disabled=empty;
 $('cartesian-buttons').querySelectorAll('button').forEach(button=>button.disabled=empty);
 if(empty)$('robot-center').hidden=true;
 $('active-model').textContent=robotName();
 $('robot-center-model').textContent=empty ? '' : `Active robot · ${robotName()}`;
 renderRobotCenter();
 renderFrameControls();
 $('joint-inputs').innerHTML=JOINTS.map((joint,i)=>'<div class="center-joint-row" data-center-axis="'+i+'"><div class="center-joint-heading"><label for="joint-'+i+'"><strong>'+escape(joint.name)+'</strong><small>'+(joint.type==='prismatic'?'mm':'deg')+(joint.locked?' · IK lock':'')+'</small></label><span class="center-limit-state">OK</span></div><div class="center-axis-controls"><button type="button" data-jog-joint="'+i+'" data-jog-sign="-1" aria-label="Jog '+escape(joint.name)+' minus">−</button><input id="joint-'+i+'" data-joint="'+i+'" type="number" min="'+joint.min+'" max="'+joint.max+'" step="any" aria-label="'+escape(joint.name)+' joint value"><button type="button" data-jog-joint="'+i+'" data-jog-sign="1" aria-label="Jog '+escape(joint.name)+' plus">+</button></div><div class="center-joint-scale"><span>'+fixed(joint.min)+'</span><div class="center-limit-track"><div class="center-limit-fill"></div><input id="slider-'+i+'" data-joint="'+i+'" class="joint-slider" type="range" min="'+joint.min+'" max="'+joint.max+'" step="any" aria-label="'+escape(joint.name)+' joint slider"></div><span>'+fixed(joint.max)+'</span></div></div>').join('');
 robotCenter?.refresh();
}
buildJog();
$('tcp-inputs').innerHTML=['x','y','z','a','b','c'].map(key=>`<label>${key.toUpperCase()}<input id="tcp-${key}" aria-label="TCP ${key.toUpperCase()}" type="number" step=".1"></label>`).join('');
$('cartesian-buttons').innerHTML=['x','y','z','rx','ry','rz'].map(key=>'<div class="center-cartesian-row"><button type="button" data-jog-axis="'+key+'" data-jog-sign="-1" aria-label="Jog '+key.toUpperCase()+' minus">−</button><span>'+key.toUpperCase()+'</span><button type="button" data-jog-axis="'+key+'" data-jog-sign="1" aria-label="Jog '+key.toUpperCase()+' plus">+</button></div>').join('');
function jointInput(event) {
 const input=event.target;if(!input.hasAttribute('data-joint'))return;
 if(input.type==='number'&&event.type==='input')return;
 if(!robotJogAllowed()){input.value=motion.currentJoints[Number(input.dataset.joint)];return;}
 const i=Number(input.dataset.joint),joint=JOINTS[i],value=Number(input.value);
 prepareManualJog();
 if(!input.value.trim()||!Number.isFinite(value)||value<joint.min||value>joint.max){toast(`${joint.name}: enter a value within the joint limits.`,true);input.value=motion.currentJoints[i];return;}
 const q=[...motion.currentJoints];q[i]=value;setJoints(q);
}
$('joint-inputs').addEventListener('input',jointInput);$('joint-inputs').addEventListener('change',jointInput);

$('joints-tab').addEventListener('click', () => {robotCenter?.stop('Jog tab changed');switchTab(['joints-tab','tcp-tab'],['joints-control','tcp-control'],0);robotCenter?.sync(true);});
$('tcp-tab').addEventListener('click', () => { robotCenter?.stop('Jog tab changed');renderLive(); switchTab(['joints-tab', 'tcp-tab'], ['joints-control', 'tcp-control'], 1); });
$('targets-tab').addEventListener('click', () => switchTab(['targets-tab', 'code-tab', 'verification-tab','collision-tab','simulation-tab'], ['targets-panel', 'code-panel', 'verification-panel','collision-panel','simulation-panel'], 0));
$('code-tab').addEventListener('click',showOlp);
$('home').addEventListener('click', () => { stop(); setJoints(HOME); });
$('set-start').addEventListener('click', () => { pathEdit('Set program start', () => { activePath.startJoints = [...motion.currentJoints]; }); toast('Program start set to the current joint position.'); });
function pathSnapshot() {
  return { robotId: robotId(motion), pathId: activePath.id, paths: structuredClone(motion.paths), frames: structuredClone(motion.frames), olp: structuredClone(motion.olp), toolLength: motion.toolLength,
    operationMembership:structuredClone(project.treeLayout?.operations.members.filter(m=>m.ref.robotId===robotId(motion))??[]),
    selectedIds: [...selectedIds], primary: selectedId, anchor: selectionAnchor };
}

function pathEdit(label, mutate) {
  if (!activePath.id) return;
  stop();
  const before = pathSnapshot();
  try { mutate();if(project.treeLayout)project.treeLayout=pruneTreeLayout(project.treeLayout,project); }
  catch (error) { toast(error.message, true); return; }
  if (history.record(label, before, pathSnapshot())) changed();
  else { renderRows(); renderOperations(); redrawPath(); }
}

function restorePathSnapshot(state) {
  const robot = robotFor(state.robotId);
  if (!robot) throw Error('The original robot is no longer in this Study.');
  stop();
  // Preserve current folder edits; only restore membership for resurrected paths.
  const currentIds=new Set(robot.paths.map(p=>p.id));
  const retainedPaths=new Set(state.paths.map(p=>p.id));
  const referenced=project.sequence?.steps.find(s=>s.kind==='operation'&&s.robotId===state.robotId&&!retainedPaths.has(s.pathId));
  if(referenced)throw Error('Remove sequence step “'+referenced.name+'” before undoing or redoing this path edit.');
  robot.paths = state.paths;
  if(project.treeLayout){
    project.treeLayout=pruneTreeLayout(project.treeLayout,project);
    const data=project.treeLayout.operations,folders=new Set(data.folders.map(f=>f.id));
    for(const member of state.operationMembership??[]){if(!currentIds.has(member.ref.id)&&folders.has(member.folderId)&&robot.paths.some(p=>p.id===member.ref.id)&&!data.members.some(m=>treeRefKey(m.ref)===treeRefKey(member.ref)))data.members.push(member);}
  }
  robot.toolLength=state.toolLength;
  if(state.frames)robot.frames=state.frames;else delete robot.frames;
  if(state.olp)robot.olp=state.olp;else delete robot.olp;
  selectRobot(robot, undefined, state.pathId);
  applyLocationSelection(state.selectedIds, state.primary, state.anchor);
  changed();
}

function historyCommand(direction) {
  const label = direction === 'undo' ? history.undoLabel : history.redoLabel;
  try {
    if (history[direction](restorePathSnapshot)) {
      updatePathCommands();
      toast((direction === 'undo' ? 'Undid: ' : 'Redid: ') + label);
    }
  } catch (error) { toast(error.message, true); }
}

function resetPathHistory() {
  placementHistory.clear();placement?.refresh();
  history.clear();
  locationClipboard = null;
  updatePathCommands();
}

function remainingCapacity() {
  return MAX_ROBOT_TARGETS - motion.paths.reduce((total, path) => total + path.targets.length, 0);
}

function updatePathCommands() {
  const count = selectedIds.size;
  const targets = activePath.targets;
  const ids = [...selectedIds];
  const capacity = remainingCapacity();
  const canMove = direction => moveLocations(targets, ids, direction).some((target, i) => target !== targets[i]);
  $('target-up').disabled = !canMove(-1);
  $('target-down').disabled = !canMove(1);
  $('delete-target').disabled = !count;
  $('location-copy').disabled = $('location-cut').disabled = !count;
  $('location-duplicate').disabled = !count || count > capacity;
  let clipboardValid=false;
  if(locationClipboard?.robotId===robotId(motion)){
    try{locationClipboard.targets.forEach(target=>validateFrameAssignment(target,motion.frames));clipboardValid=true;}catch{}
  }
  $('location-paste').disabled = !activePath.id || !clipboardValid || locationClipboard.targets.length > capacity;
  $('location-reverse').disabled = count < 2;
  $('location-insert-before').disabled = $('location-insert-after').disabled = !count || capacity < 1;
  $('location-offset').disabled = !count;
  $('location-olp').disabled = !olpAvailable()||count!==1;
  $('path-undo').disabled = !history.undoLabel;
  $('path-redo').disabled = !history.redoLabel;
  $('path-undo').title = history.undoLabel ? 'Undo ' + history.undoLabel + ' (Ctrl+Z)' : 'Undo (Ctrl+Z)';
  $('path-redo').title = history.redoLabel ? 'Redo ' + history.redoLabel + ' (Ctrl+Y)' : 'Redo (Ctrl+Y)';
}

function teachLocation(index = activePath.targets.length) {
  if (!canTeach()) return;
  pathEdit('Teach location', () => {
    const target = { id: crypto.randomUUID(), name: 'Target ' + String(activePath.targets.length + 1).padStart(2, '0'),
      joints: [...motion.currentJoints], motion: 'PTP', speed: 30, ...activeAssignment(motion) };
    activePath.targets.splice(index, 0, target);
    setLocationSelection(target.id);
  });
  showPaths();
  pathEditor?.revealLocation(selectedId);
}

function deleteLocations(label = 'Delete locations') {
  if (!selectedIds.size) return;
  pathEdit(label, () => {
    const index = activePath.targets.findIndex(target => selectedIds.has(target.id));
    activePath.targets = activePath.targets.filter(target => !selectedIds.has(target.id));
    const next = activePath.targets[Math.min(index, activePath.targets.length - 1)];
    if (next) setLocationSelection(next.id);
    else selectRobot(motion);
  });
}

function copySelection(cut = false) {
  const targets = chosenLocations();
  if (!targets.length) return;
  locationClipboard = { robotId: robotId(motion), targets: structuredClone(targets) };
  if (cut) deleteLocations('Cut locations');
  else { updatePathCommands(); toast('Copied ' + targets.length + ' location(s).'); }
}

function insertCopies(duplicate = false) {
  const source = duplicate ? chosenLocations() : locationClipboard?.robotId === robotId(motion) ? locationClipboard.targets : [];
  if (!source?.length || source.length > remainingCapacity() || !activePath.id) return;
  try{source.forEach(target=>validateFrameAssignment(target,motion.frames));}catch(error){toast(error.message,true);return;}
  pathEdit(duplicate ? 'Duplicate locations' : 'Paste locations', () => {
    const copies = copyLocations(source);
    activePath.targets.splice(insertionIndex(activePath.targets, [...selectedIds]), 0, ...copies);
    applyLocationSelection(copies.map(target => target.id), copies.at(-1).id, copies[0].id);
  });
  showPaths();
}

$('teach-target').addEventListener('click', () => teachLocation());
$('update-target').addEventListener('click', () => {
  const target = selectedIds.size === 1 && selectedTarget();
  if (target) pathEdit('Update location', () => { const next=retaughtLocation(target,motion.currentJoints,activeModel());activePath.targets=activePath.targets.map(t=>t.id===target.id?next:t); });
});
$('delete-target').addEventListener('click', () => deleteLocations());
for (const [id, direction] of [['target-up', -1], ['target-down', 1]]) {
  $(id).addEventListener('click', () => pathEdit('Move locations', () => {
    activePath.targets = moveLocations(activePath.targets, selectedIds, direction);
  }));
}
$('path-undo').onclick = () => historyCommand('undo');
$('path-redo').onclick = () => historyCommand('redo');
$('location-copy').onclick = () => copySelection();
$('location-cut').onclick = () => copySelection(true);
$('location-paste').onclick = () => insertCopies();
$('location-duplicate').onclick = () => insertCopies(true);
$('location-reverse').onclick = () => pathEdit('Reverse selected locations', () => {
  activePath.targets = reverseLocations(activePath.targets, selectedIds);
});
$('location-insert-before').onclick = () => teachLocation(insertionIndex(activePath.targets, [...selectedIds], true));
$('location-insert-after').onclick = () => teachLocation(insertionIndex(activePath.targets, [...selectedIds]));
$('location-batch-form').onsubmit = event => {
  event.preventDefault();
  const type = $('batch-motion').value;
  const text = $('batch-speed').value.trim();
  const speed = text === '' ? null : Number(text);
  const toolId=$('batch-tool').value, baseId=$('batch-base').value;
  const acceleration=$('batch-acceleration').value.trim(),dwell=$('batch-dwell').value.trim();
  const timing={...(acceleration!==''?{accelerationPct:Number(acceleration)}:{}),...(dwell!==''?{dwellSeconds:Number(dwell)}:{})};
  try{validateTiming(timing);}catch(error){toast(error.message,true);return;}
  if (!type && speed === null && !toolId && !baseId && !Object.keys(timing).length) return;
  pathEdit('Edit location properties', () => {
    const targets=batchLocations(activePath.targets, [...selectedIds], { motion:type, speed });
    const next=targets.map(target=>{
      if(!selectedIds.has(target.id))return target;
      const updated={...target,...timing,...(toolId?{toolId}:{}),...(baseId?{baseId}:{})};
      validateFrameAssignment(updated,motion.frames);
      return updated;
    });
    activePath.targets=next;
  });
};
$('location-offset').onclick = () => {
  if (!selectedIds.size) return;
  $('location-offset-form').reset();
  $('location-offset-count').textContent = chosenLocations().length + ' selected location(s)';
  $('location-offset-dialog').showModal();
};
$('cancel-location-offset').onclick = () => $('location-offset-dialog').close();
$('location-offset-form').onsubmit = event => {
  event.preventDefault();
  const delta = Object.fromEntries(placementFields.map(key => [key, Number($('offset-' + key).value)]));
  if (Object.values(delta).some(value => !Number.isFinite(value))) return toast('Enter finite offsets.', true);
  try {
    const targets = transformLocations(activePath.targets, selectedIds, target => {
      const {toolId,baseId}=locationAssignment(target), model=activeModel();
      const tool=toolArgument(motion,toolId);
      const pose=tcpInBase(motion,model,baseId,forward(target.joints,tool).tcp);
      for (const key of placementFields) pose[key] += delta[key];
      const solution = inverse(baseWorldMatrix(motion,model,baseId).multiply(matrixFromPose(pose)), target.joints,tool);
      return solution.ok ? solution.joints : null;
    });
    $('location-offset-dialog').close();
    pathEdit('Offset locations', () => { activePath.targets = targets; });
  } catch (error) { toast(error.message, true); }
};

$('go-to-location').onclick = () => { if (selectedIds.size === 1) goToLocation(selectedId); };
// Professional Path Editor owns all grid interaction and atomic cell edits.
function editGridCells(owner,patches,label){
 if(!owner||!isCurrentLocation(owner)||!activePath.id||frameDraft||pathPickDraft||studies?.busy)throw Error('The current operation is not editable.');
 const next=editPathCells(motion,activeModel(),activePath.targets,patches);
 pathEdit(label,()=>{activePath.targets=next;});
}
function refreshPathPickCommands(){
 $('path-add-by-pick').disabled=!viewport||!activePath.id||!program?.segments.length||!traces.length||!canTeach()||!!frameDraft||!!pathPickDraft;
 $('path-cancel-pick').disabled=!pathPickDraft;
 $('path-add-by-pick').setAttribute('aria-pressed',String(!!pathPickDraft));
}
function cancelPathPick(){
 if(!pathPickDraft)return;
 pathPickDraft=null;
 $('path-pick-instruction').hidden=true;
 if(viewport){viewport.pathPickMode=false;viewport.element.classList.remove('path-picking');viewport.cancelPointerGesture?.();}
 refreshPathPickCommands();updateSimulationCommands();pathEditor?.refresh();
}
function startPathPick(){
 if(!viewport||!program?.segments.length||!canTeach()||frameDraft)return;
 stop();
 if(!$('show-path').checked){$('show-path').checked=true;$('show-path').dispatchEvent(new Event('change'));}
 viewerWorkspace?.setMode('select');
 pathPickDraft={owner:locationOwner(),program,world:project.worldFrameId};
 viewport.pathPickMode=true;viewport.element.classList.add('path-picking');
 $('path-pick-instruction').hidden=false;
 $('path-pick-instruction').textContent='Add Location by Pick: click a displayed path segment. Esc cancels.';
 refreshPathPickCommands();updateSimulationCommands();pathEditor?.refresh();viewport.element.focus({preventScroll:true});
}
function capturePathPick(event){
 const draft=pathPickDraft;
 if(!draft)return;
 if(studies?.busy||draft.world!==project.worldFrameId||draft.program!==program||!isCurrentLocation(draft.owner)||!canTeach()){cancelPathPick();toast('Operation changed. Start Add Location by Pick again.',true);return;}
 try{
  if(!viewport.path.visible)throw Error('Display the current path before picking.');
  const hit=closestTracePoint(traces,point=>viewport.projectTracePoint(point),{x:event.clientX,y:event.clientY});
  if(!hit)throw Error('Pick within 10 pixels of a displayed path segment.');
  const {index,location}=pickedPathLocation(program,activePath.targets,hit);
  const next=[...activePath.targets];next.splice(index,0,location);
  // Inserting a sampled via point changes stop-to-stop timing and can
  // change LIN solving. Reject an uncompilable split before mutating.
  compileProgram({...motionProject(),targets:next});
  cancelPathPick();
  pathEdit('Add location by pick',()=>{activePath.targets=next;setLocationSelection(location.id);});
  showPaths();pathEditor?.revealLocation(location.id);
  toast('Added '+location.name+' on the current path. Recheck verification and collisions.');
 }catch(error){toast(error.message,true);}
}
$('path-add-by-pick').onclick=startPathPick;
$('path-cancel-pick').onclick=cancelPathPick;

$('apply-tcp').addEventListener('click', () => {
  const entries = ['x', 'y', 'z', 'a', 'b', 'c'].map(key => [key, $(`tcp-${key}`).value]);
  if (entries.some(([, value]) => !value.trim() || !Number.isFinite(Number(value)))) {
    toast('Enter finite numbers for all six TCP coordinates.', true);
    return;
  }
  moveTCP(Object.fromEntries(entries.map(([key, value]) => [key, Number(value)])));
});
$('tool-length').addEventListener('change', event => {
  const value = Number(event.target.value);
  if (!event.target.value.trim() || !Number.isFinite(value) || value < 0 || value > 500) {
    event.target.value = motion.toolLength;
    toast('Enter a TCP offset between 0 and 500 mm.', true);
    return;
  }
  pathEdit('Edit default TCP',()=>{motion.toolLength=value;});
});

function togglePlayback() {
  simulationRouter?.select('operation');
  sequenceWorkspace?.stopPreview();
  placement?.cancel();
  robotCenter?.stop('Simulation started');
  if(frameDraft||pathPickDraft){toast('Finish or cancel the active pick mode before playback.',true);return;}
  if (!program?.segments.length) return;
  if (playing) { pauseSimulation(); return; }
  const end=playbackRange?.end??program.duration;
  if(elapsed>=end-1e-7)elapsed=playbackRange?.start??0;
  if(checkSimulationCollision({scanOnly:true}))return;
  applySimulationTime(elapsed);
  if(checkSimulationCollision())return;
  playing = true;
  renderTransport();
}
function resetPlayback(){
  simulationRouter?.select('operation');
  stop();elapsed=0;activeTarget=null;
  if(program?.segments.length)setJoints(activePath.startJoints);
  renderTransport();renderRows();
}
function seekSimulation(time){
  simulationRouter?.select('operation');
  sequenceWorkspace?.stopPreview();
  placement?.cancel();
  robotCenter?.stop('Simulation seek');
  if(frameDraft||pathPickDraft)return;
  if(checkSimulationCollision({scanOnly:true}))return;
  if(playing)pauseSimulation();
  applySimulationTime(time,true);
  if($('simulation-pause-collision').checked)checkSimulationCollision();
}
$('play').addEventListener('click',togglePlayback);
$('simulation-play').onclick=togglePlayback;
$('reset-playback').addEventListener('click',resetPlayback);
$('simulation-stop').onclick=resetPlayback;
$('timeline').addEventListener('input',event=>seekSimulation(Number(event.target.value)));
$('simulation-timeline').oninput=event=>seekSimulation(Number(event.target.value));
$('simulation-rate').onchange=event=>{if(simulationRouter)simulationRouter.setRate(event.target.value);else $('playback-rate').value=event.target.value;renderTransport();};
$('playback-rate').onchange=event=>{simulationRouter?.setRate(event.target.value);renderTransport();};
$('simulation-prev').onclick=()=>{if(program)seekSimulation(stepTime(program,elapsed,-1,playbackRange));};
$('simulation-next').onclick=()=>{if(program)seekSimulation(stepTime(program,elapsed,1,playbackRange));};
$('simulation-selected').onclick=()=>{if(selectedIds.size===1)playSelectedLocation();};
$('simulation-selected-range').onclick=playSelectedRange;
$('simulation-full').onclick=()=>{stop();elapsed=0;togglePlayback();};
$('simulation-tab').onclick=$('open-simulation').onclick=showSimulation;
$('simulation-joint').onchange=renderJointGraphs;
$('simulation-pause-collision').onchange=()=>{
  if($('simulation-pause-collision').checked){
    $('collision-live').checked=true;
    if(playing)checkSimulationCollision();
  }
};
$('cycle-export').onclick=()=>{
  if(timingReport)download('taelox-cycle-time.csv',cycleTimeCSV(timingReport,activePath.name),'text/csv;charset=utf-8');
};
$('cycle-rows').onclick=event=>{
  const id=event.target.closest('[data-cycle-select]')?.dataset.cycleSelect;
  const play=event.target.closest('[data-cycle-play]')?.dataset.cyclePlay;
  if(id){selectTarget(id,false);renderSimulationPanel();}
  if(play){selectTarget(play,false);playSelectedLocation(play);}
};
for(const id of ['joint-position-graph','joint-velocity-graph'])$(id).onclick=event=>{
  if(!program?.segments.length)return;
  const svg=$(id),point=svg.createSVGPoint();point.x=event.clientX;point.y=event.clientY;
  const local=point.matrixTransform(svg.getScreenCTM().inverse());
  seekSimulation((local.x-48)/692*program.duration);
};

$('project-name').addEventListener('change', event => {
  project.name = event.target.value.trim().slice(0, 64) || 'Untitled study';
  event.target.value = project.name;
  changed();
});
$('export-krl').addEventListener('click',()=>downloadOlp('zip'));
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

for (const name of ['iso','top','bottom','front','rear','left','right']) $('view-' + name).onclick = () => setView(name);
$('viewport-view').onchange = event => setView(event.target.value);
$('viewport-fit').onclick = () => viewport?.fit();
$('viewport-fit-selection').onclick = () => viewport?.fitSelection(selectedViewerTargets());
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
    viewport.clearPickPreview();viewport.refreshHighlights();updateSelectionCommands();
  });
}
document.addEventListener('keydown', event => {
  if(event.defaultPrevented||document.querySelector('dialog[open]')||event.altKey||event.repeat||event.isComposing)return;
  const workspace=!$('workspace').hidden;
  if(sequenceWorkspace?.previewing&&event.key==='Escape'){event.preventDefault();sequenceWorkspace.stopPreview();return;}
  if(event.target.closest?.('#sequence-editor')&&!event.target.closest('input,select,textarea')&&(event.ctrlKey||event.metaKey)&&['z','y'].includes(event.key.toLowerCase())){event.preventDefault();sequenceWorkspace?.restoreHistory(event.key.toLowerCase()==='y'||event.shiftKey?1:-1);return;}
  const editingText=Boolean(event.target.closest?.('input,select,textarea,[contenteditable=true]'));
  const buttonFocused=Boolean(event.target.closest?.('button'));
  const mod=event.ctrlKey||event.metaKey,key=event.key.toLowerCase();
  if(workspace&&mod&&event.shiftKey&&key==='f'){
    event.preventDefault();commandWorkspace?.focusSearch();return;
  }
  if(workspace&&!mod&&event.key==='Escape'){
    if(placement?.session){event.preventDefault();placement.cancel();return;}
    if(pathPickDraft){event.preventDefault();cancelPathPick();return;}
    if(frameDraft){event.preventDefault();closeFrameBuilder();return;}
    if(document.querySelector(':popover-open'))return;
    if(!editingText){const cancelled=viewport?.cancelPointerGesture?.();if(cancelled)return;if(viewerWorkspace?.mode!=='select'){viewerWorkspace?.setMode('select');return;}clearSelection();}
    return;
  }
  if(workspace&&mod&&!editingText&&key==='a'&&!event.shiftKey&&selection?.kind==='location'&&activePath.targets.length){
    event.preventDefault();
    const ids=activePath.targets.map(target=>target.id);
    applyLocationSelection(ids,ids.at(-1),ids[0]);
    renderRows();renderOperations();redrawPath();return;
  }
  const keyContext={workspace,editingText,buttonFocused,modal:Boolean(document.querySelector('dialog[open],:popover-open')),locationSelected:selection?.kind==='location',
    locationContext:selection?.kind==='location'||Boolean(event.target.closest?.('#path-editor,#operations-tree'))};
  if(keyContext.modal)return;
  const defaultId=shortcutCommand(event,keyContext);
  const id=commandWorkspace?commandWorkspace.shortcut(event,keyContext,defaultId):defaultId;
  if(!id||!commandRegistry)return;
  // File accelerators retain the application's existing browser override.
  // Other unavailable commands do not swallow normal browser editing.
  if(commandRegistry.state(id)?.disabled){
    if(id.startsWith('file-'))event.preventDefault();
    return;
  }
  event.preventDefault();commandRegistry.execute(id);
});
$('project-name').value=project.name;$('tool-length').value=motion.toolLength;
compile();renderLive();renderObjects();
let lastFrame = performance.now();
function animate(now) {
  sequenceWorkspace?.tick(now);
  placement?.tick(now);
  // Refresh enablement once per context transition, not on every animation frame.
  // This also catches external dialog/busy-state changes while the panel is open.
  if(robotCenter){
    const gate=[robotJogAllowed(),playing,!!frameDraft,!!pathPickDraft,!!studies?.busy,$('robot-center').hidden,!!document.querySelector('dialog[open]')].join(':');
    if(gate!==lastJogGate){lastJogGate=gate;updateSelectionCommands();}
    robotCenter.tick(now);
  }
  if (playing && program && !document.hidden) {
    // A hidden browser tab pauses the visual clock instead of skipping the program.
    const delta = Math.min((now - lastFrame) / 1000, 0.1);
    const end=playbackRange?.end??program.duration;
    applySimulationTime(Math.min(end,elapsed+delta*Number($('playback-rate').value)));
    if(elapsed>=end-1e-7){
      if($('simulation-pause-collision').checked)checkSimulationCollision();
      playing=false;persist();
    }
    renderTransport();
  }
  lastFrame = now;
  if (!$('workspace').hidden) {
    if(!sequenceWorkspace?.previewing&&($('collision-live').checked||(playing&&$('simulation-pause-collision').checked))&&now-collisionLastCheck>=200){
      collisionLastCheck=now;
      if(playing&&$('simulation-pause-collision').checked)checkSimulationCollision();else checkLiveCollision();
    }
    checkFrameConstructionContext();
    viewport?.render();
    if (project.pickReference&&!sequenceWorkspace?.previewing) renderReferenceCoordinates();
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

function renderOperations(){
 const {robot,path}=resolveBrowsedOperation();
 const canActivate=Boolean(path)&&(robot!==motion||path!==activePath);
 $('set-current-operation').disabled=!canActivate;
 const status=$('operation-browse-status');
 status.hidden=!canActivate;
 status.textContent=canActivate?'Browsing '+robotDisplayName(robot)+' · '+path.name:'';
 treeViewers?.renderOperations();engineeringWorkspace?.refresh();
}

const linkName = link => link === 0 ? 'Base link' : `Link ${link}`;

function describePick(reference) {
  const feature = { origin: 'local origin', triangle: 'mesh hit', 'mesh-vertex': 'mesh vertex', 'mesh-edge': 'triangle edge','mesh-edge-center':'triangle edge midpoint','mesh-face-center':'triangle face center' };
  return `${pickIntentLabels[reference.intent]} · ${feature[reference.feature]}`;
}

function displayPickPreview(reference) {
  const preview = $('pick-preview');
  preview.hidden = !reference;
  if(reference){const world=viewport?.pickWorldPoint(reference);preview.textContent=describePick(reference)+(world?' · '+world.toArray().map(v=>fixed(v*1000,1)).join(', ')+' mm':'');}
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
  sequenceWorkspace?.stopPreview();
  placement?.cancel();
  robotCenter?.stop('Selection changed');
  $('selection-actions').hidePopover();
  if (browsedOperation && isCurrentLocation(browsedOperation) && browsedOperation.locationId) browsedOperation = null;
  resetLocationSelection();
  selection = null;sceneSelections=[];treeViewers?.clearObjectSelection();pathEditor?.clearCellSelection();
  $('location-properties').hidden = $('location-batch-form').hidden = true;
  viewport?.select(null);
  $('asset-properties').hidden = true;
  $('library-robot-properties').hidden = true;
  $('link-properties').hidden = true;
  $('selection-properties').textContent = 'No object selected.';
  renderRows();
  renderOperations();
  redrawPath();
  renderObjects();
}

function selectRobot(robot, link, pathId) {
  cancelPathPick();
  if(frameDraft&&frameDraft.owner!==robot)closeFrameBuilder();
  $('location-properties').hidden = $('location-batch-form').hidden = true;
  if (selection?.kind === 'location') selection = null;
  resetLocationSelection();
  const oldRobot = motion;
  const oldPath = activePath;
  stop();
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
    compile();
  }
  const libraryRobot = robot !== project;
  const isLink = link !== undefined;
  selection = { kind: 'robot', id: libraryRobot ? robot.id : project.mechanismId, link };sceneSelections=[selection];
  browsedOperation=activePath.id?{robotId:id,pathId:activePath.id}:null;
  treeViewers?.revealOperation(browsedOperation);treeViewers?.revealObject(selection);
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
  renderRows();
  renderOperations();
  redrawPath();
  updateSelectionCommands();
  renderObjects();
}

function isSceneSelected(target){
 return sceneSelections.some(item=>selectionKey(item)===selectionKey(target));
}
function expandSceneTarget(target){
 if(target.kind==='robot'&&target.link!==undefined)expandedRobots.add(target.id);
 if(target.kind==='asset'){
  const asset=project.geometry.find(a=>a.id===target.id);
  if(asset?.attachment)expandedRobots.add(asset.attachment.robotId);
  if(target.path&&target.path!=='0'){
   expandedFiles.add(target.id);
   let parent=target.path;while(parent.includes('/')){parent=parent.slice(0,parent.lastIndexOf('/'));expandedNodes.add(target.id+':'+parent);}
  }
 }
}
function selectSceneTargets(targets,modifiers={}){
  sequenceWorkspace?.stopPreview();
 placement?.cancel();
 robotCenter?.stop('Selection changed');
 const next=updateSceneSelection(sceneSelections,targets,{toggle:!!(modifiers.ctrlKey||modifiers.metaKey),add:!!modifiers.shiftKey});
 if(!next.length){clearSelection();return;}
 if(next.length===1){
  const target=next[0];
  if(target.kind==='asset')selectObject(target.id,target.path);
  else {const robot=robotFor(target.id);if(robot)selectRobot(robot,target.link);}
  return;
 }
 // A mixed/multiple object selection is not a robot activation. Keep the
 // current robot/path, and hide single-object mutation forms.
 stop();
 resetLocationSelection();sceneSelections=next;selection={kind:'multi'};
 for(const target of next){expandSceneTarget(target);treeViewers?.revealObject(target);}
 for(const id of ['asset-properties','library-robot-properties','link-properties','location-properties','location-batch-form'])$(id).hidden=true;
 $('selection-properties').textContent=next.length+' objects selected';
 viewport?.selectMany(next);
 renderRows();renderOperations();redrawPath();renderObjects();updateSelectionCommands();
}
function selectedViewerTargets(){
 if(engineeringContext){const c=engineeringContext.read();return c.selection.kind==='locations'?c.selection.locationIds.map(id=>({kind:'location',id,...c.currentOperation})):c.selection.objects;}
 if(selection?.kind==='location')return [...selectedIds].map(id=>({kind:'location',id,...locationOwner()}));
 return sceneSelections;
}
function handleViewerBox(targets,modifiers={}){
  if(sequenceWorkspace?.previewing)return;
 if(frameDraft||pathPickDraft)return;
 const objects=targets.filter(t=>t.kind==='asset'||t.kind==='robot');
 const locations=targets.filter(t=>t.kind==='location'&&isCurrentLocation(t));
 // Object and location editing have separate ownership contracts.
 // With a mixed rectangle, prioritize scene objects; use location-only
 // filter to select locations without picking intervening meshes.
 if(objects.length){selectSceneTargets(objects,modifiers);return;}
 if(locations.length){
  const previous=selectedViewerTargets().filter(t=>t.kind==='location');
  const next=updateSceneSelection(previous,locations,{toggle:!!(modifiers.ctrlKey||modifiers.metaKey),add:!!modifiers.shiftKey});
  const ids=next.map(t=>t.id);applyLocationSelection(ids,ids.at(-1),ids[0]);renderRows();renderOperations();redrawPath();return;
 }
 if(!modifiers.ctrlKey&&!modifiers.metaKey&&!modifiers.shiftKey)clearSelection();
}
function handleViewportPick(target, modifiers = {}) {
  if(sequenceWorkspace?.previewing)return;
  if(pathPickDraft)return;
  if(frameDraft){captureFrameReference(target?.reference);return;}
  if(!target){if(!modifiers.ctrlKey&&!modifiers.metaKey&&!modifiers.shiftKey)clearSelection();return;}
  if(target.kind==='location'){
    if(isCurrentLocation(target))selectTarget(target.id,true,modifiers);
    return;
  }
  selectSceneTargets([target],modifiers);
  if(target.reference&&isSceneSelected(target)){
    project.pickReference=target.reference;renderPickReference();persist();
  }
}

function selectObject(id,path='') {
  sequenceWorkspace?.stopPreview();
 placement?.cancel();
 robotCenter?.stop('Selection changed');
 const asset=project.geometry.find(a=>a.id===id);if(!asset)return;
 if(asset.attachment)expandedRobots.add(asset.attachment.robotId);
 if(path && path!=='0'){
  expandedFiles.add(id);
  let parent=path;
  while(parent.includes('/')){
   parent=parent.slice(0,parent.lastIndexOf('/'));
   expandedNodes.add(id+':'+parent);
  }
 }
 $('location-properties').hidden = $('location-batch-form').hidden = true;
 resetLocationSelection();
 if (browsedOperation && isCurrentLocation(browsedOperation) && browsedOperation.locationId) browsedOperation = null;
 selection={kind:'asset',id,path:path==='0'?'':path};sceneSelections=[selection];
 treeViewers?.revealObject(selection);
 viewport?.select(selection);
 renderRows(); renderOperations(); redrawPath();
 updateSelectionCommands();
 renderObjects();
 const entry=viewport?.assets.get(id);const node=entry?.nodes.find(n=>n.path===path);
 $('selection-properties').textContent=`${node?.name??asset.name} · ${Math.round(asset.triangles??0).toLocaleString()} triangles${asset.metadata?` · JT ${asset.metadata.version}`:''}`;
 $('library-robot-properties').hidden = true;
 $('link-properties').hidden = true;
 $('asset-properties').hidden=false;$('asset-name').value=asset.name;$('asset-units').value=asset.units;$('asset-up').value=asset.upAxis;
 ['x','y','z','a','b','c'].forEach((key,i)=>{$(`asset-${key}`).value=i<3?asset.position[i]:asset.rotation[i-3];});
 renderEquipmentProperties(asset);
}
function renderObjects(){
 treeViewers?.renderObjects();
 $('object-status').textContent=project.geometry.length+' imported files · '+project.geometry.filter(a=>a.attachment).length+' attached · '+activePath.targets.length+' locations';
 $('open-equipment').disabled=!eligibleEquipment().length;
}
async function replaceStudy(candidate) {
 sequenceWorkspace?.stopPreview();sequenceWorkspace?.cancelJob();
 placement?.cancel();
 cancelPathPick();closeFrameBuilder();
 candidate=upgradeStudyPaths(candidate,studies.store.resolveResource);
 const scenes=await Promise.all(candidate.geometry.map(asset=>parseGLB(fromBase64(asset.base64))));
 if(!viewportAttempted){
  viewportAttempted=true;
  try{viewport=new Viewport($('viewport'),handleViewportPick);viewport.station.visible=false;viewport.grid.visible=false;
   viewport.pickLevel=$('pick-level').value;
   viewport.pickIntent=$('pick-intent').value;
   viewport.onPickPreview=displayPickPreview;
   viewport.onContextPick=showSelectionActions;
   viewport.onBoxPick=handleViewerBox;
   viewport.onPathPick=capturePathPick;
   viewerWorkspace?.applyToViewport();}
  catch(error){$('webgl-error').hidden=false;toast(`3D setup: ${error.message}`,true);}
 }
 stop();viewport?.displayObjects([],'all');for(const id of viewport?.assets.keys()??[])viewport.removeAsset(id);
 viewport?.syncEquipment(new Map());
 for (const id of viewport?.libraryRobots.keys() ?? []) viewport.removeLibraryRobot(id);
 cancelVerification();verificationCache.clear();verificationFailure=null;
 resetCollisionState();
 simulationRouter?.reset();
 project=candidate;motion=project;activePaths.clear();browsedOperation=null;selection=null;sceneSelections=[];
 activePath=project.paths[0]??emptyPath;resetLocationSelection();
 treeViewers?.reset();pathEditor?.reset();sequenceWorkspace?.reset();resetPathHistory();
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
 syncAttachedEquipment();
 compile();renderLive();renderObjects();
 if (JOINTS.length) selectRobot(project);
 else if (robots.length) selectRobot(robots[0]);
 renderPickReference();
 viewport?.resize();setView('iso');
}
async function applyMechanism(model) {
 if(project.mechanismId&&sequenceReference(project,project.mechanismId))throw Error('Remove this mechanism’s sequence steps before replacing it.');
 if(attachedEquipment(project,project.mechanismId).length)throw Error('Detach the equipment from the current mechanism before replacing it.');
 const source=project.geometry.find(asset=>asset.id===model.assetId);
 if(source?.attachment||source?.equipment)throw Error('Remove equipment modeling before using this geometry as the Study mechanism.');
 const reference=collisionSetReference(project,'robot',project.mechanismId)||collisionSetReference(project,'asset',model.assetId);
 if(reference)throw Error('Remove the reference in collision set “'+reference.name+'” before replacing or binding the mechanism.');
 stop();
 if(project.robot?.assetId)viewport?.resetAssetPose(project.robot.assetId);
 if(model.assetId){
  const asset=project.geometry.find(a=>a.id===model.assetId);
  model.baseMatrix=viewport.placement(asset).toArray();viewport.bindModel(model);
 }
 const oldMechanismId=project.mechanismId;
 dropPickReference('robot', oldMechanismId);
 project.robot=model;project.model=model.id;project.mechanismId=crypto.randomUUID();delete project.frames;delete project.olp;
 motion=project;
 motion.currentJoints = [...model.home];
 activePaths.delete(oldMechanismId);
 activePath = createRobotPath('Path 1', model.home);
 motion.paths = [activePath];
 activePaths.set(project.mechanismId, activePath.id);
 resetLocationSelection();resetPathHistory();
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
  resetPathHistory();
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
// Tree filters and keyboard navigation are bound by TreeViewers.
for (const [id, field] of [['pick-level', 'pickLevel'], ['pick-intent', 'pickIntent']]) {
  $(id).onchange = event => {
    if (!viewport) return;
    viewport[field] = event.target.value;
    viewport.clearPickPreview();viewerWorkspace?.refresh();
  };
}
function focusOperation(owner){treeViewers?.focusOperation(owner);}
function activateBrowsedOperation(){
 const {robot,path,location}=resolveBrowsedOperation();
 if(!robot||!path)return;
 selectRobot(robot,undefined,path.id);showPaths();
 if(location)selectTarget(location.id);
 renderOperations();focusOperation(browsedOperation);
}
$('set-current-operation').onclick=activateBrowsedOperation;
function browseTreeOperation(row,event={}){
 browsedOperation=row;
 const {robot,path,location}=resolveBrowsedOperation();
 if(location)selectOwnedLocation(row,location.id,true,event);
 else {treeViewers?.reveal('operations',JSON.stringify(['path',row.robotId,row.pathId]));renderOperations();}
 focusOperation(row);
}
function activateTreeOperation(row){browsedOperation=row;activateBrowsedOperation();}
function renameTreeOperation(row,name){
 const robot=robotFor(row.robotId),path=robot?.paths.find(p=>p.id===row.pathId);
 if(!path)throw Error('Operation no longer exists.');
 const location=row.locationId?path.targets.find(t=>t.id===row.locationId):null;
 if(row.locationId&&!location)throw Error('Location no longer exists.');
 if(!name.trim()||name.length>64)throw Error('Enter a name containing 1–64 characters.');
 if(!location&&robot.paths.some(p=>p!==path&&p.name.toLowerCase()===name.toLowerCase()))throw Error('Enter a unique path name for this robot.');
 if(location){if(location.name===name)return;const wasActive=robot===motion&&path===activePath;if(!wasActive)throw Error('Set this operation current before editing its locations.');pathEdit('Rename location',()=>{location.name=name;});}
 else if(robot===motion&&path===activePath)pathEdit('Rename path',()=>{path.name=name;});
 else {stop();path.name=name;persist();renderOperations();renderRows();}
}
function reorderOperationLocations(source,destination,before){
 if(!isCurrentLocation(source)||!isCurrentLocation(destination))throw Error('Set the same operation current before reordering its locations.');
 const ids=selectedIds.has(source.locationId)?[...selectedIds]:[source.locationId];
 pathEdit('Reorder locations',()=>{activePath.targets=reorderTreeLocations(activePath.targets,ids,destination.locationId,before);});
}

function showPaths() {
  workspaceLayout?.reveal('path');
  switchTab(['targets-tab', 'code-tab', 'verification-tab','collision-tab','simulation-tab'], ['targets-panel', 'code-panel', 'verification-panel','collision-panel','simulation-panel'], 0);
}

$('path-select').onchange = event => {
  selectRobot(motion, undefined, event.target.value);
  showPaths();
};

function editPath(action) {
  if (!activePath.id) return;
  const labels = { create: 'New Path', rename: 'Rename Path', delete: 'Delete Path' };
  const deleting = action === 'delete';
  if(deleting&&sequenceReference(project,robotId(motion),activePath.id)){toast('Remove this operation from the Sequence Editor before deleting it.',true);return;}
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
    if(deleting&&sequenceReference(project,robotId(motion),activePath.id)){$('path-error').textContent='Remove this operation from the Sequence Editor first.';$('path-error').hidden=false;return;}
    if (!deleting && (!value || motion.paths.some(path => path.name.toLowerCase() === value.toLowerCase() && (action === 'create' || path !== activePath)))) {
      $('path-error').textContent = 'Enter a unique path name for this robot.';
      $('path-error').hidden = false;
      return;
    }
    pathEdit(labels[action], () => {
      if (action === 'create') {
        const path = createRobotPath(value, motion.currentJoints);
        motion.paths.push(path);
        treeViewers?.assignNewPath({kind:'path',robotId:robotId(motion),id:path.id});
        selectRobot(motion, undefined, path.id);
      } else if (deleting) {
        motion.paths = motion.paths.filter(path => path !== activePath);
        selectRobot(motion);
      } else activePath.name = value;
    });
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
  placement?.cancel();
  if (target.kind === 'robot') {
    const robot = robotFor(target.id);
    if(!robot||robot===project||target.link!==undefined)return;
    robot.visible = visible;
    viewport?.updateLibraryRobot(robot, motion === robot);
    syncAttachedEquipment();
  } else {
    const asset = project.geometry.find(entry => entry.id === target.id);
    if(!asset)return;
    if (target.path) {
      asset.hiddenNodes = asset.hiddenNodes.filter(path => path !== target.path);
      if (!visible) asset.hiddenNodes.push(target.path);
    } else asset.visible = visible;
    viewport?.placeAsset(asset.id);
  }
  updateSelectionCommands();
  persist();renderObjects();
}

function showLocationActions(id, event, anchor) {
  if (!selectedIds.has(id)) selectTarget(id);
  const count = selectedIds.size;
  const actions = [
    ['Go to Location', 'go-to-location'], ['Rename', 'operation-rename-tree'], ['Copy', 'location-copy'], ['Cut', 'location-cut'],
    ['Paste', 'location-paste'], ['Duplicate', 'location-duplicate'], ['Delete', 'delete-target'],
    ['Move up', 'target-up'], ['Move down', 'target-down'], ['Reverse selected order', 'location-reverse'],
    ['Insert before (current pose)', 'location-insert-before'], ['Insert after (current pose)', 'location-insert-after'],
    ['Placement Manipulator','open-placement'], ['Offset selected locations', 'location-offset'], ['Add Location by Pick','path-add-by-pick'], ['Play Selected Range','simulation-selected-range'], ['KRL location instructions','location-olp'], ['Verify current path', 'verify-path'],
  ].filter(([, command]) => !commandRegistry?.state(command)?.disabled).map(([label, command]) => [label, () => commandRegistry?.execute(command)]);
  if (actions.length) showCommandMenu(count === 1 ? selectedTarget()?.name : count + ' locations', actions, event, anchor);
}

function showSelectionActions(target, event) {
  if(sequenceWorkspace?.previewing)return;
  if(frameDraft||pathPickDraft)return;
  const anchor = event.target.getBoundingClientRect();
  if (target.kind === 'location') {
    if (!isCurrentLocation(target)) return;
    const location = activePath.targets.find(item => item.id === target.id);
    if (!location) return;
    showLocationActions(location.id, event, anchor);
    return;
  }
  if(!isSceneSelected(target))handleViewportPick(target);
  else if(target.reference){project.pickReference=target.reference;renderPickReference();persist();}
  const actions = [];
  if(!commandRegistry?.state('open-placement')?.disabled)actions.push(['Placement Manipulator',()=>commandRegistry.execute('open-placement')]);
  if(sceneSelections.length>1){
    if(!commandRegistry?.state('object-move-folder')?.disabled)actions.push(['Move to Object Group',()=>commandRegistry?.execute('object-move-folder')]);
    for(const [label,id] of [['Fit Selection','viewport-fit-selection'],['Blank Selected','viewer-blank'],['Display Selected','viewer-display'],['Display Only','viewer-display-only'],['Toggle Display','viewer-toggle-display'],['Clear Selection','viewer-clear-selection']])if(!commandRegistry?.state(id)?.disabled)actions.push([label,()=>commandRegistry?.execute(id)]);
    if(actions.length)showCommandMenu(sceneSelections.length+' objects selected',actions,event,anchor);return;
  }
  if (viewport?.canFitSelection(target)) actions.push(['Fit selection', () => commandRegistry?.execute('viewport-fit-selection')]);
  if(JOINTS.length&&viewport)actions.push(['Construct TCP / base frame',()=>openFrameBuilder({kind:target.kind==='asset'?'base':'tool',reference:target.reference})]);
  if (target.kind === 'robot') {
    actions.push(['Open Robot Center', () => commandRegistry?.execute('open-robot-center')]);
    if(eligibleEquipment().length)actions.push(['Equipment manager',()=>commandRegistry?.execute('open-equipment')]);
    if (!commandRegistry?.state('teach-target')?.disabled) actions.push(['Teach location', () => commandRegistry?.execute('teach-target')]);
    if (target.link !== undefined) actions.push(['Select parent robot', () => selectRobot(robotFor(target.id))]);
  }
  const object = target.kind === 'robot' ? robotFor(target.id) : project.geometry.find(asset => asset.id === target.id);
  if(target.kind==='asset'&&object?.id!==project.robot?.assetId)actions.push(['Model / attach equipment',()=>openEquipmentManager(object.id)]);
  const canHide = target.kind === 'asset' || (object !== project && target.link === undefined);
  if (canHide && object) {
    const visible = target.path ? !object.hiddenNodes.includes(target.path) : object.visible;
    actions.push([visible ? 'Hide' : 'Show', () => {
      setObjectVisibility(target, !visible);
      renderObjects();
    }]);
  }
  for(const [label,id] of [['Rename','object-rename'],['Move to Object Group','object-move-folder'],['Blank (view only)','viewer-blank'],['Display (view only)','viewer-display'],['Display Only','viewer-display-only']])if(!commandRegistry?.state(id)?.disabled)actions.push([label,()=>commandRegistry?.execute(id)]);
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
 if(sequenceReference(project,robotId(motion))){toast('Remove this robot’s sequence steps before deleting it.',true);return;}
 if(attachedEquipment(project,robotId(motion)).length){toast('Detach this robot’s equipment before removing it.',true);return;}
 const reference=collisionSetReference(project,'robot',robotId(motion));
 if(reference){toast('Robot is referenced by collision set “'+reference.name+'”. Remove the reference first.',true);return;}
 if (motion === project || !window.confirm(`Remove “${motion.name}” and its motion targets from this Study?`)) return;
 stop();
 dropPickReference('robot', motion.id);
 viewport?.removeLibraryRobot(motion.id);
 activePaths.delete(motion.id);
 project.libraryRobots = project.libraryRobots.filter(robot => robot !== motion);
 resetPathHistory();
 const nextRobot = project.mechanismId ? project : project.libraryRobots[0];
 if (nextRobot) selectRobot(nextRobot);
 else {
   motion = project;
   activePath = emptyPath;
   resetLocationSelection();
   buildJog();
   clearSelection();
   compile();
   renderLive();
 }
 persist();
};
$('asset-apply').onclick=()=>{
 const asset=selection?.kind==='asset'&&project.geometry.find(a=>a.id===selection.id);if(!asset)return;
 const raw=['x','y','z','a','b','c'].map(key=>$(`asset-${key}`).value),pose=raw.map(Number);
 if(raw.some(value=>!value.trim())||pose.some(n=>!Number.isFinite(n)||Math.abs(n)>1e8)){toast('Enter finite placement coordinates.',true);return;}
 if(project.robot?.assetId===asset.id&&(asset.units!==$('asset-units').value||asset.upAxis!==$('asset-up').value)){toast('Set units and up axis before applying kinematics. Reload or remove the mechanism binding to change them.',true);return;}
 if(asset.equipment?.joints.length&&(asset.units!==$('asset-units').value||asset.upAxis!==$('asset-up').value)){toast('Remove equipment joints before changing source units or up axis.',true);return;}
 stop();
 asset.name=$('asset-name').value.trim().slice(0,256)||asset.name;asset.units=$('asset-units').value;asset.upAxis=$('asset-up').value;asset.position=pose.slice(0,3);asset.rotation=pose.slice(3);
 if(project.robot?.assetId===asset.id){project.robot.baseMatrix=viewport.placement(asset).toArray();viewport.update(project.currentJoints,toolArgument(project,activeAssignment(project).toolId),motion===project);compile();renderLive();}
 viewport?.placeAsset(asset.id);syncAttachedEquipment();renderObjects();renderPickReference();persist();
};
$('asset-remove').onclick=async()=>{
 const id=selection?.kind==='asset'&&selection.id;if(!id)return;
 if(project.robot?.assetId===id){toast('Load another robot before removing the active mechanism geometry.',true);return;}
 if(project.geometry.find(asset=>asset.id===id)?.attachment){toast('Detach this equipment before removing its geometry.',true);return;}
 const reference=collisionSetReference(project,'asset',id);if(reference){toast('Equipment is referenced by collision set “'+reference.name+'”. Remove the reference first.',true);return;}
 dropPickReference('asset', id);
 viewport?.removeAsset(id);project.geometry=project.geometry.filter(a=>a.id!==id);clearSelection();persist();
};
// The command catalog mounts the ribbon after all legacy handlers are bound.

// Physical equipment instances retain their original asset IDs and mesh paths.
function robotDisplayName(robot){return robot===project?definition(project).name:robot.name;}
function equipmentFlange(id){
 const robot=robotFor(id);
 return robot?fk(robot.currentJoints,0,modelFor(robot)).flange:null;
}
function syncAttachedEquipment(){
 if(!viewport)return;
 const parents=new Map();
 for(const asset of project.geometry??[]){
  const id=asset.attachment?.robotId;
  if(!id||parents.has(id))continue;
  const robot=robotFor(id);
  if(robot)parents.set(id,{flange:equipmentFlange(id),visible:robot.visible!==false});
 }
 viewport.syncEquipment(parents);
}
function eligibleEquipment(){
 return (project.geometry??[]).filter(asset=>asset.id!==project.robot?.assetId);
}
function equipmentAsset(){
 return eligibleEquipment().find(asset=>asset.id===$('equipment-asset').value);
}
function equipmentDefaults(asset){return asset.equipment??{category:'equipment',joints:[]};}
function equipmentError(message){
 $('equipment-error').textContent=message;$('equipment-error').hidden=false;
}
function commitEquipment(asset,next){
 const validated=validateEquipmentAssets([next],project)[0];
 stop();
 Object.assign(asset,validated);
 if(!validated.attachment)delete asset.attachment;
 if(!validated.equipment)delete asset.equipment;
 if(asset.attachment)expandedRobots.add(asset.attachment.robotId);
 syncAttachedEquipment();
 viewport?.placeAsset(asset.id);
 persist();
 renderObjects();
 if(selection?.kind==='asset'&&selection.id===asset.id)selectObject(asset.id,selection.path);
 renderKrlPreview();
}
function renderEquipmentProperties(asset){
 const eligible=asset.id!==project.robot?.assetId;
 $('asset-equipment').hidden=!eligible;
 const owner=asset.attachment&&robotFor(asset.attachment.robotId);
 $('asset-placement-note').textContent=owner?'Placement: mm / degrees, relative to '+robotDisplayName(owner)+' flange':'Placement: mm / degrees, relative to WORLD';
 $('asset-equipment-kind').textContent=asset.equipment?EQUIPMENT_CATEGORIES[asset.equipment.category]:'Unclassified geometry';
 $('asset-equipment-owner').textContent=owner?robotDisplayName(owner)+' · flange':'WORLD / unattached';
 $('asset-equipment-detach').disabled=!owner;
 const joints=asset.equipment?.joints??[];
 $('asset-equipment-jogs').replaceChildren(...joints.map(joint=>{
  const label=document.createElement('label'),input=document.createElement('input');
  label.textContent=joint.name+' ('+(joint.type==='prismatic'?'mm':'°')+')';
  input.type='number';input.step='any';input.min=joint.min;input.max=joint.max;input.value=joint.value;
  input.dataset.equipmentJog=joint.id;input.setAttribute('aria-label',joint.name+' position');
  label.append(input);return label;
 }));
 $('asset-equipment-reset').hidden=!joints.length;
 $('asset-equipment-warning').textContent=viewport?.assets.get(asset.id)?.equipmentMissing?.length?'Missing component or flange binding: '+viewport.assets.get(asset.id).equipmentMissing.join(', '):'';
}
$('asset-equipment-edit').onclick=()=>openEquipmentManager(selection?.kind==='asset'?selection.id:undefined);
$('asset-equipment-detach').onclick=()=>{
 const asset=selection?.kind==='asset'&&eligibleEquipment().find(asset=>asset.id===selection.id);
 if(!asset?.attachment)return;
 try{commitEquipment(asset,reparentEquipment(asset,null,equipmentFlange));toast('Equipment detached; current world placement preserved.');}
 catch(error){toast(error.message,true);}
};
$('asset-equipment-jogs').onchange=event=>{
 const asset=selection?.kind==='asset'&&eligibleEquipment().find(asset=>asset.id===selection.id);
 const jointId=event.target.dataset.equipmentJog;
 if(!asset?.equipment||!jointId)return;
 const raw=event.target.value;
 try{
  if(!raw.trim())throw Error('Enter an equipment joint value.');
  const equipment=structuredClone(asset.equipment);
  equipment.joints.find(joint=>joint.id===jointId).value=Number(raw);
  commitEquipment(asset,{...asset,equipment:validateEquipment(equipment)});
 }catch(error){toast(error.message,true);renderEquipmentProperties(asset);}
};
$('asset-equipment-reset').onclick=()=>{
 const asset=selection?.kind==='asset'&&eligibleEquipment().find(asset=>asset.id===selection.id);
 if(asset?.equipment)commitEquipment(asset,{...asset,equipment:{...asset.equipment,joints:asset.equipment.joints.map(joint=>({...joint,value:0}))}});
};

function renderEquipmentJoint(id=''){
 const asset=equipmentAsset(),joints=asset?.equipment?.joints??[];
 const joint=joints.find(item=>item.id===id);
 const select=$('equipment-joint');
 select.replaceChildren(new Option('New moving component',''),...joints.map(item=>new Option(item.name,item.id)));
 select.value=joint?.id??'';
 const nodes=viewport?.assets.get(asset?.id)?.nodes??[];
 const usable=nodes.filter(node=>node.path!=='0'&&nodes.some(candidate=>candidate.object.isMesh&&(candidate.path===node.path||candidate.path.startsWith(node.path+'/'))));
 const component=$('equipment-component');
 component.replaceChildren(new Option('Select a component',''),...usable.map(node=>new Option(node.name+' ['+node.path+']',node.path)));
 if(joint&&!usable.some(node=>node.path===joint.path))component.add(new Option('Unavailable component ['+joint.path+']',joint.path));
 component.value=joint?.path??'';
 $('equipment-joint-name').value=joint?.name??'';
 $('equipment-joint-type').value=joint?.type??'prismatic';
 ['x','y','z'].forEach((key,index)=>{
  $('equipment-axis-'+key).value=joint?.axis[index]??(index===0?1:0);
  $('equipment-pivot-'+key).value=joint?.pivot[index]??0;
 });
 $('equipment-min').value=joint?.min??0;$('equipment-max').value=joint?.max??50;$('equipment-value').value=joint?.value??0;
 $('equipment-joint-delete').disabled=!joint;
 $('equipment-joint-save').disabled=!asset||!viewport||(!joint&&joints.length>=MAX_EQUIPMENT_JOINTS);
 $('equipment-joint-note').textContent=joints.length+' / '+MAX_EQUIPMENT_JOINTS+' component joints · '+($('equipment-joint-type').value==='prismatic'?'limits / position in mm':'limits / position in degrees');
 $('equipment-error').hidden=true;
}
function renderEquipmentManager(id='',jointId=''){
 const assets=eligibleEquipment(),asset=assets.find(item=>item.id===id)??assets[0];
 $('equipment-asset').replaceChildren(...assets.map(item=>new Option(item.name+(item.attachment?' (attached)':''),item.id)));
 $('equipment-asset').value=asset?.id??'';
 $('equipment-category').replaceChildren(...Object.entries(EQUIPMENT_CATEGORIES).map(([key,label])=>new Option(label,key)));
 $('equipment-category').value=asset?equipmentDefaults(asset).category:'equipment';
 $('equipment-owner').replaceChildren(new Option('WORLD / unattached',''),...studyRobots().map(robot=>new Option(robotDisplayName(robot)+' · flange',robotId(robot))));
 $('equipment-owner').value=asset?.attachment?.robotId??'';
 $('equipment-attach-mode').value='preserve';
 const owner=asset?.attachment&&robotFor(asset.attachment.robotId);
 $('equipment-current').textContent=asset?'Current parent: '+(owner?robotDisplayName(owner)+' flange':'WORLD')+' · XYZ '+asset.position.map(value=>fixed(value,2)).join(', ')+' mm':'No eligible geometry';
 $('equipment-save').disabled=!asset;
 $('equipment-detach').disabled=!owner;
 $('equipment-clear-model').disabled=!asset?.equipment;
 renderEquipmentJoint(jointId);
}
function openEquipmentManager(id){
 if(!eligibleEquipment().length){toast('Import JT, GLB or STL equipment, or insert equipment from Global Libraries first.',true);return;}
 stop();
 const initial=id??(selection?.kind==='asset'?selection.id:attachedEquipment(project,robotId(motion))[0]?.id);
 renderEquipmentManager(initial);
 $('equipment-dialog').showModal();
}
$('open-equipment').onclick=()=>openEquipmentManager();
$('equipment-close').onclick=()=>$('equipment-dialog').close();
$('equipment-asset').onchange=event=>renderEquipmentManager(event.target.value);
$('equipment-joint').onchange=event=>renderEquipmentJoint(event.target.value);
$('equipment-joint-type').onchange=()=>{
 const count=equipmentAsset()?.equipment?.joints.length??0;
 $('equipment-joint-note').textContent=count+' / '+MAX_EQUIPMENT_JOINTS+' component joints · '+($('equipment-joint-type').value==='prismatic'?'limits / position in mm':'limits / position in degrees');
};
$('equipment-form').onsubmit=event=>{
 event.preventDefault();
 const asset=equipmentAsset();if(!asset)return;
 try{
  const parent=$('equipment-owner').value||null,snap=Boolean(parent&&$('equipment-attach-mode').value==='snap');
  const next=parent!==(asset.attachment?.robotId??null)||snap?reparentEquipment(asset,parent,equipmentFlange,{snap}):{...asset};
  next.equipment=validateEquipment({...equipmentDefaults(asset),category:$('equipment-category').value});
  commitEquipment(asset,next);
  renderEquipmentManager(asset.id);
  toast(parent?'Equipment attached to robot flange.':'Equipment saved in world coordinates.');
 }catch(error){equipmentError(error.message);}
};
$('equipment-detach').onclick=()=>{
 const asset=equipmentAsset();if(!asset?.attachment)return;
 try{commitEquipment(asset,reparentEquipment(asset,null,equipmentFlange));renderEquipmentManager(asset.id);toast('Equipment detached; world placement preserved.');}
 catch(error){equipmentError(error.message);}
};
$('equipment-clear-model').onclick=()=>{
 const asset=equipmentAsset();if(!asset?.equipment)return;
 if(!window.confirm('Remove equipment classification and all component joints? Geometry and flange attachment are preserved.'))return;
 const next={...asset};delete next.equipment;
 commitEquipment(asset,next);renderEquipmentManager(asset.id);
};
$('equipment-joint-form').onsubmit=event=>{
 event.preventDefault();const asset=equipmentAsset();if(!asset)return;
 try{
  const path=$('equipment-component').value;
  const nodes=viewport?.assets.get(asset.id)?.nodes??[];
  if(!path||!nodes.some(node=>node.object.isMesh&&(node.path===path||node.path.startsWith(path+'/')))||!nodes.some(node=>node.path===path))throw Error('Choose a loaded component with mesh geometry.');
  const number=id=>{const raw=$(id).value;if(!raw.trim())throw Error('Enter all joint coordinates and limits.');return Number(raw);};
  const id=$('equipment-joint').value||crypto.randomUUID();
  const joint={id,name:$('equipment-joint-name').value,path,type:$('equipment-joint-type').value,
   axis:['x','y','z'].map(key=>number('equipment-axis-'+key)),pivot:['x','y','z'].map(key=>number('equipment-pivot-'+key)),
   min:number('equipment-min'),max:number('equipment-max'),value:number('equipment-value')};
  const equipment=structuredClone(equipmentDefaults(asset));
  equipment.joints=[...equipment.joints.filter(item=>item.id!==id),joint];
  commitEquipment(asset,{...asset,equipment:validateEquipment(equipment)});
  renderEquipmentManager(asset.id,id);toast('Equipment joint saved.');
 }catch(error){equipmentError(error.message);}
};
$('equipment-joint-delete').onclick=()=>{
 const asset=equipmentAsset(),id=$('equipment-joint').value;if(!asset?.equipment||!id)return;
 try{commitEquipment(asset,{...asset,equipment:{...asset.equipment,joints:asset.equipment.joints.filter(joint=>joint.id!==id)}});renderEquipmentManager(asset.id);}
 catch(error){equipmentError(error.message);}
};

function enabledCollisionSets(){return (project.collisionSets??[]).filter(set=>set.enabled);}
const collisionLabels={clear:'Mesh surfaces clear',clearance:'Clearance warning',overlap:'Mesh contact',incomplete:'Incomplete',unchecked:'Not checked'};
function collisionBadge(status){return '<span class="collision-tag" data-collision="'+(collisionLabels[status]?status:'unchecked')+'">'+(collisionLabels[status]??'Not checked')+'</span>';}
function collisionFingerprint(){
  return JSON.stringify([
    verificationKey(),verificationFingerprint(verificationInput()),
    project.collisionSets??[],
    studyRobots().map(robot=>[robotId(robot),robot.name,modelFor(robot),robot===motion?null:robot.currentJoints]),
    project.geometry.map(asset=>[asset.id,asset.name,asset.assetRef,asset.units,asset.upAxis,asset.position,asset.rotation,asset.attachment,asset.equipment])
  ]);
}
function captureCollision(){
  syncAttachedEquipment();
  return captureCollisionScene(viewport,project,robotId(motion),new Map(studyRobots().map(robot=>[robotId(robot),modelFor(robot)])));
}
function cancelCollisionJob(){const job=collisionJob;collisionJob=null;job?.worker?.terminate();}
function resetCollisionState(){
  cancelCollisionJob();collisionResult=null;collisionLive=null;collisionWitness=null;collisionMessage='';
  $('collision-live').checked=false;
  $('simulation-pause-collision').checked=false;
  $('collision-pose-status').textContent='Live sampled checks off.';
  $('collision-pose-status').dataset.collision='unchecked';
  viewport?.showCollisionWitness(null,null);
}
function invalidateCollisionContext(){
  if(!collisionJob&&!collisionResult&&!collisionLive&&!collisionWitness)return;
  const fingerprint=collisionFingerprint();
  let changed=false;
  if(collisionJob&&collisionJob.fingerprint!==fingerprint){cancelCollisionJob();changed=true;}
  if(collisionResult&&collisionResult.fingerprint!==fingerprint){collisionResult=null;changed=true;}
  if(collisionLive&&collisionLive.fingerprint!==fingerprint){collisionLive=null;changed=true;}
  if(collisionWitness&&collisionWitness.fingerprint!==fingerprint){collisionWitness=null;changed=true;}
  if(changed){
    collisionMessage='Cell or path inputs changed. Recheck collisions.';
    $('collision-pose-status').textContent='Cell or path changed. Check current pose again.';
    $('collision-pose-status').dataset.collision='unchecked';
    viewport?.showCollisionWitness(null,null);
    renderCollisionPanel();
    $('verification-collision-summary').textContent=collisionSummary();
    renderRows();redrawPath();
  }
}
function collisionSummary(){
  if(collisionJob)return 'Continuous collision and swept-volume analysis running…';
  if(!enabledCollisionSets().length)return 'Collision checks not configured or enabled.';
  if(!collisionResult)return collisionMessage||'Collision sets enabled · Path not checked.';
  const r=collisionResult.result;
  return 'Continuous collision: '+collisionLabels[r.status]+' · '+r.intervals+' adaptive intervals · '+r.samples+' evaluated poses'+(r.complete?'':' · coverage incomplete');
}
function updateCollisionCommands(){
  const hasSets=enabledCollisionSets().length>0;
  $('run-collision-path').disabled=$('check-collision-path').disabled=!hasSets||!activePath.targets.length||!program?.segments.length||Boolean(collisionJob)||!viewport;
  $('check-collision-pose').disabled=!hasSets||!viewport;
  $('collision-live').disabled=!hasSets||!viewport||!JOINTS.length;
  $('simulation-pause-collision').disabled=!hasSets||!viewport||!JOINTS.length;
  if($('simulation-pause-collision').disabled)$('simulation-pause-collision').checked=false;
  $('clear-collision-results').disabled=!collisionJob&&!collisionResult&&!collisionWitness&&!collisionMessage;
}
function renderCollisionPanel(){
  $('collision-owner').textContent=activePath.id?robotName()+' · '+activePath.name:'No active robot path';
  $('collision-summary').textContent=collisionSummary();
  $('collision-summary').dataset.collision=collisionResult?.result.status??'unchecked';
  $('collision-status').textContent=collisionJob?'Collision: checking':collisionResult?'Collision: '+collisionLabels[collisionResult.result.status]:enabledCollisionSets().length?'Collision: not checked':'Collision: no sets';
  $('collision-status').dataset.collision=collisionResult?.result.status??'unchecked';
  $('collision-set-count').textContent=enabledCollisionSets().length+' enabled / '+(project.collisionSets??[]).length+' sets';
  $('collision-results').hidden=!collisionResult;
  $('collision-details').replaceChildren();
  updateCollisionCommands();
  if(!collisionResult)return;
  const {result,scene}=collisionResult;
  const show=$('collision-filter').value;
  const rows=result.rows.flatMap((row,index)=>row.sets.map(set=>({row,index,set}))).filter(({set})=>show==='all'||(show==='issues'?set.status!=='clear'||!set.complete:set.status===show));
  $('collision-details').innerHTML=rows.map(({row,index,set})=>{
    const target=activePath.targets.find(t=>t.id===row.id);
    const label=row.id?(target?.name??row.label):'Program start';
    const witness=set.witness,closest=witness?.closest;
    const interval=witness?.interval?'<small>Interval '+(witness.interval[0]*100).toFixed(3)+'–'+(witness.interval[1]*100).toFixed(3)+'%</small>':'';
    const sweep=row.sweep?.boxes?.length?'<button type="button" class="button" data-collision-sweep="'+index+'">Show envelope</button><small>'+row.sweep.boxes.length+' moving mesh bounds'+(row.sweep.complete?'':' · partial preview')+'</small>':'';
    const pair=closest?scene.bodies[closest.a]?.label+' ↔ '+scene.bodies[closest.b]?.label:'No eligible geometry';
    return '<tr><td>'+escape(label)+'</td><td>'+escape(set.name)+'</td><td>'+collisionBadge(set.status)+(!set.complete?' <small>Partial coverage</small>':'')+'</td>'+
      '<td>'+(set.minClearanceMm===null?'—':(!set.complete?'Partial: ':set.minClearanceExact?'':'≥ ')+set.minClearanceMm.toFixed(2)+' mm')+'<small>'+escape(pair)+'</small>'+
      (set.issues.length?'<small>'+escape(set.issues.join(' '))+'</small>':'')+'</td><td>'+
      (witness&&closest?'<button type="button" class="button" data-collision-row="'+index+'" data-collision-set="'+escape(set.id)+'">Inspect '+(witness.fraction*100).toFixed(3)+'%</button>':'')+interval+sweep+'</td></tr>';
  }).join('')||'<tr><td colspan="5" class="empty-hint">No matching collision findings.</td></tr>';
}
function showCollisionPanel(){
  workspaceLayout?.reveal('path');
  switchTab(['targets-tab','code-tab','verification-tab','collision-tab','simulation-tab'],['targets-panel','code-panel','verification-panel','collision-panel','simulation-panel'],3);
  renderCollisionPanel();
}
function refreshCollisionUI(){
  renderCollisionPanel();renderRows();redrawPath();
  $('verification-collision-summary').textContent=collisionSummary();
  renderKrlPreview();
}
function runCollisionPath(reveal=true){
  sequenceWorkspace?.stopPreview();
  if(reveal)showCollisionPanel();
  if(collisionJob||!enabledCollisionSets().length)return;
  if(!program?.segments.length){collisionMessage='Cannot check path: compile a valid nonempty motion first.';refreshCollisionUI();return;}
  stop();
  try{
    const scene=captureCollision(),fingerprint=collisionFingerprint(),sets=structuredClone(enabledCollisionSets());
    collisionResult=null;collisionWitness=null;collisionMessage='';
    viewport?.showCollisionWitness(null,null);
    const job={fingerprint,worker:null};
    collisionJob=job;
    const complete=(result,error)=>{
      if(collisionJob!==job)return;
      cancelCollisionJob();
      if(fingerprint!==collisionFingerprint()){collisionMessage='Cell or path inputs changed. Recheck collisions.';refreshCollisionUI();return;}
      if(error)collisionMessage='Collision check failed: '+error;
      else collisionResult={result,scene,fingerprint};
      refreshCollisionUI();
    };
    job.worker=new Worker(new URL('./collision-worker.js',import.meta.url),{type:'module'});
    job.worker.onmessage=event=>complete(event.data.result,event.data.error);
    job.worker.onerror=event=>{event.preventDefault();complete(null,event.message||'Collision worker unavailable.');};
    job.worker.onmessageerror=()=>complete(null,'Could not read collision results.');
    job.worker.postMessage({scene,sets,program});
    // The worker owns its cloned geometry; the UI retains only body metadata and witness triangles.
    scene.meshes=[];
    refreshCollisionUI();
  }catch(error){cancelCollisionJob();collisionMessage='Collision check failed: '+error.message;refreshCollisionUI();}
}
function currentCollisionCheck(show=true){
  if(sequenceWorkspace?.previewing)return;
  if(!enabledCollisionSets().length)return;
  try{
    const fingerprint=collisionFingerprint();
    if(!collisionLive||collisionLive.fingerprint!==fingerprint){
      const scene=captureCollision();
      collisionLive={fingerprint,scene,prepared:prepareCollisionScene(scene,enabledCollisionSets(),{maxPairs:2000})};
    }
    const q=motion.currentJoints;
    const result=evaluateCollisionPose(collisionLive.prepared,q);
    const witnesses=result.sets.flatMap(set=>set.witnesses);
    $('collision-pose-status').textContent='Current pose: '+collisionLabels[result.status]+(result.complete?'':' · incomplete coverage')+
      ' · '+result.sets.map(set=>set.name+': '+collisionLabels[set.status]+(set.minClearanceMm===null?'':' ('+(!set.complete?'partial: ':set.minClearanceExact?'':'≥ ')+set.minClearanceMm.toFixed(2)+' mm)')).join(' · ');
    $('collision-pose-status').dataset.collision=result.status;
    if($('collision-live').checked){
      $('collision-status').textContent='Live collision: '+collisionLabels[result.status]+(result.complete?'':' · incomplete');
      $('collision-status').dataset.collision=result.status;
    }
    if(show){
      collisionWitness={fingerprint};
      viewport?.showCollisionWitness(collisionLive.scene,q,witnesses);
    }
    return result;
  }catch(error){$('collision-pose-status').textContent='Current pose check unavailable: '+error.message;$('collision-pose-status').dataset.collision='incomplete';$('collision-status').textContent='Collision: incomplete';$('collision-status').dataset.collision='incomplete';viewport?.showCollisionWitness(null,null);}
}
function checkLiveCollision(){if(!enabledCollisionSets().length){$('collision-live').checked=false;return;}currentCollisionCheck();}
$('collision-tab').onclick=showCollisionPanel;
$('run-collision-path').onclick=$('check-collision-path').onclick=()=>runCollisionPath();
$('check-collision-pose').onclick=()=>{stop();showCollisionPanel();currentCollisionCheck();};
$('collision-live').onchange=()=>{
  if($('collision-live').checked)currentCollisionCheck();
  else{collisionLive=null;collisionWitness=null;viewport?.showCollisionWitness(null,null);$('collision-pose-status').textContent='Live sampled checks off.';$('collision-pose-status').dataset.collision='unchecked';renderCollisionPanel();}
};
$('collision-colors').onchange=redrawPath;
$('collision-filter').onchange=renderCollisionPanel;
$('clear-collision-results').onclick=()=>{
  cancelCollisionJob();collisionResult=null;collisionWitness=null;collisionMessage='';viewport?.showCollisionWitness(null,null);$('collision-pose-status').textContent='Current pose not checked.';$('collision-pose-status').dataset.collision='unchecked';refreshCollisionUI();
};
$('open-collision-results').onclick=showCollisionPanel;
$('collision-details').onclick=event=>{
  if(!collisionResult||collisionResult.fingerprint!==collisionFingerprint())return;
  const sweepButton=event.target.closest('[data-collision-sweep]');
  if(sweepButton){
    const row=collisionResult.result.rows[Number(sweepButton.dataset.collisionSweep)];
    if(!row?.sweep?.boxes?.length)return;
    stop();$('collision-live').checked=false;
    if(row.id)selectTarget(row.id,false);
    collisionWitness={fingerprint:collisionResult.fingerprint};
    viewport?.showCollisionWitness(null,null);
    viewport?.showSweptEnvelope(row.sweep);
    $('collision-pose-status').textContent='Swept envelope · '+row.sweep.boxes.length+' moving mesh bounds'+(row.sweep.complete?'':' · partial preview')+' · conservative WORLD AABBs for the entire inbound move, not an exact swept solid.';
    $('collision-pose-status').dataset.collision=row.status;
    return;
  }
  const button=event.target.closest('[data-collision-row]');
  if(!button)return;
  const row=collisionResult.result.rows[Number(button.dataset.collisionRow)];
  const set=row?.sets.find(set=>set.id===button.dataset.collisionSet),witness=set?.witness;
  if(!witness?.closest)return;
  stop();$('collision-live').checked=false;
  if(row.id)selectTarget(row.id,false);
  const segment=program?.segments.find(segment=>segment.targetId===row.id);
  if(segment)applySimulationTime(progressTime(segment,witness.fraction));
  else if(program?.segments.length)applySimulationTime(0);
  setJoints(witness.joints);
  collisionWitness={fingerprint:collisionResult.fingerprint};
  viewport?.showCollisionWitness(collisionResult.scene,witness.joints,[witness.closest]);
  if($('collision-show-envelope').checked)viewport?.showSweptEnvelope(row.sweep);
  const interval=witness.interval?' · interval '+(witness.interval[0]*100).toFixed(3)+'–'+(witness.interval[1]*100).toFixed(3)+'%':'';
  $('collision-pose-status').textContent='Inspection pose · '+set.name+' · '+(witness.fraction*100).toFixed(3)+'% of inbound move'+interval+'. '+(witness.status==='incomplete'?'Unresolved interval; no contact is claimed. ':'')+'Witness triangles (when available) and bounds highlighted; no physical motion commanded.';
  $('collision-pose-status').dataset.collision=set.status;
};

function collisionMemberOptions(){
  const options=[];
  for(const robot of studyRobots()){
    const id=robotId(robot),model=modelFor(robot),name=robot===project?model.name:robot.name;
    options.push({selector:{kind:'robot',id},label:name+' (all links)'});
    for(let link=0;link<=model.joints.length;link++)options.push({selector:{kind:'robot',id,link},label:'  '+name+' / '+(link===0?'Base':model.joints[link-1].name)});
  }
  let count=0;
  for(const asset of project.geometry){
    if(project.robot?.assetId===asset.id)continue;
    options.push({selector:{kind:'asset',id:asset.id},label:asset.name+(asset.attachment?' (attached equipment)':' (entire object)')});
    for(const node of viewport?.assets.get(asset.id)?.nodes??[]){
      if(count>=1200)break;
      if(node.path==='0'||(!node.mesh&&!node.children))continue;
      options.push({selector:{kind:'asset',id:asset.id,path:node.path},label:'  '+asset.name+' / '+node.name+' ['+node.path+']'});
      count++;
    }
  }
  return options;
}
const optionValue=selector=>JSON.stringify(selector);
function collisionEditorError(message){$('collision-editor-error').textContent=message;$('collision-editor-error').hidden=false;}
function renderCollisionEditor(id=''){
  const set=project.collisionSets?.find(item=>item.id===id);
  $('collision-record').replaceChildren(new Option('New collision set',''),...(project.collisionSets??[]).map(item=>new Option(item.name,item.id)));
  $('collision-record').value=set?.id??'';
  $('collision-name').value=set?.name??'';
  $('collision-clearance').value=set?.clearanceMm??25;
  $('collision-enabled').checked=set?.enabled??true;
  $('collision-adjacent').checked=set?.ignoreAdjacent??true;
  const options=collisionMemberOptions();
  for(const [key,group] of [['a',set?.groupA??[]],['b',set?.groupB??[]]]){
    const values=new Set(group.map(selectorKey));
    const select=$('collision-group-'+key);
    const available=new Set(options.map(option=>selectorKey(option.selector)));
    select.replaceChildren(...options.map(option=>new Option(option.label,optionValue(option.selector),false,values.has(selectorKey(option.selector)))),
      ...group.filter(selector=>!available.has(selectorKey(selector))).map(selector=>new Option('Unavailable component: '+selector.id,optionValue(selector),false,true)));
  }
  $('collision-delete').disabled=!set;
  $('collision-editor-error').hidden=true;
}
function openCollisionManager(){stop();renderCollisionEditor();$('collision-manager').showModal();}
$('open-collision-manager').onclick=$('edit-collision-sets').onclick=openCollisionManager;
$('collision-record').onchange=event=>renderCollisionEditor(event.target.value);
$('collision-close').onclick=()=>$('collision-manager').close();
function presetCollision(mode){
  if(!robotId(motion))return collisionEditorError('Activate a robot first.');
  const id=robotId(motion);
  const a=[{kind:'robot',id}],b=mode==='self'?a:[...studyRobots().filter(robot=>robotId(robot)!==id).map(robot=>({kind:'robot',id:robotId(robot)})),...project.geometry.filter(asset=>asset.id!==project.robot?.assetId&&!asset.attachment).map(asset=>({kind:'asset',id:asset.id}))];
  if(!b.length)return collisionEditorError('No other equipment or robot is available.');
  if(b.length>64)return collisionEditorError('Select at most 64 members per group.');
  for(const [key,group] of [['a',a],['b',b]]){
    const values=new Set(group.map(selectorKey));
    for(const option of $('collision-group-'+key).options)option.selected=values.has(selectorKey(JSON.parse(option.value)));
  }
  $('collision-name').value=mode==='self'?robotName()+' self-check':robotName()+' vs cell';
  $('collision-adjacent').checked=true;
}
$('collision-preset-self').onclick=()=>presetCollision('self');
$('collision-preset-cell').onclick=()=>presetCollision('cell');
$('collision-form').onsubmit=event=>{
  event.preventDefault();
  const id=$('collision-record').value||crypto.randomUUID();
  const group=key=>[...$('collision-group-'+key).selectedOptions].map(option=>JSON.parse(option.value));
  const set={id,name:$('collision-name').value,enabled:$('collision-enabled').checked,ignoreAdjacent:$('collision-adjacent').checked,clearanceMm:Number($('collision-clearance').value),groupA:group('a'),groupB:group('b')};
  try{
    const values=(project.collisionSets??[]).filter(item=>item.id!==id);
    values.push(set);
    project.collisionSets=validateCollisionSets(values,project,modelFor);
    persist();renderCollisionEditor(id);refreshCollisionUI();toast('Collision set saved. Save the Study to commit it.');
  }catch(error){collisionEditorError(error.message);}
};
$('collision-delete').onclick=()=>{
  const id=$('collision-record').value;
  if(!id||!window.confirm('Delete this collision set?'))return;
  project.collisionSets=project.collisionSets.filter(set=>set.id!==id);
  persist();renderCollisionEditor();refreshCollisionUI();
};

function openRobotCenter() {
  placement?.cancel();
  if (!JOINTS.length || frameDraft || pathPickDraft || studies?.busy) return;
  if (selection?.kind !== 'robot' && selection?.kind !== 'location') selectRobot(motion);
  $('robot-center').hidden = false;
  renderRobotCenter();renderLive();updateSelectionCommands();robotCenter?.sync(true);fitRobotCenter();
}
function robotJogAllowed(){return Boolean(!sequenceWorkspace?.previewing&&!placement?.session&&JOINTS.length&&activePath.id&&!$('workspace').hidden&&!$('robot-center').hidden&&!studies?.busy&&!document.querySelector('dialog[open]')&&!frameDraft&&!pathPickDraft&&!playing);}
function prepareManualJog(){stop();elapsed=0;activeTarget=null;pathEditor?.syncPlayback(null);renderTransport();}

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

function setActiveFrames(assignment) {
  robotCenter?.stop('Frame changed');
  if(!activePath.id)return;
  const current=activeAssignment(motion);
  const {toolId=current.toolId,baseId=current.baseId}=assignment;
  if(toolId===current.toolId&&baseId===current.baseId)return;
  pathEdit('Change active tool/base',()=>{
    motion.frames=validateFrameConfig({...frameSettings(motion),activeToolId:toolId,activeBaseId:baseId});
  });
}

$('active-tool').onchange=event=>setActiveFrames({toolId:event.target.value});
$('active-base').onchange=event=>setActiveFrames({baseId:event.target.value});
$('show-frames').onchange=renderLive;

function renderFrameEditor(id='') {
  const kind=$('frame-kind').value;
  const records=frameSettings(motion)[kind==='tool'?'tools':'bases'];
  const select=$('frame-record');
  select.replaceChildren(new Option('New '+kind+' frame',''),...records.map(frame=>new Option(frame.name,frame.id)));
  const record=records.find(frame=>frame.id===id);
  select.value=record?.id??'';
  $('frame-name').value=record?.name??'';
  placementFields.forEach((key,index)=>{$('frame-'+key).value=record?.pose[index]??0;});
  $('frame-owner-note').textContent=kind==='tool'?'XYZ/ABC relative to the robot flange.':'XYZ/ABC relative to this robot’s root frame (moves with robot placement).';
  $('frame-delete').disabled=!record;
  $('frame-error').hidden=true;
}
function frameError(error) {
  $('frame-error').textContent=error.message;
  $('frame-error').hidden=false;
}
function openFrameManager() {
  if(!JOINTS.length)return;
  closeFrameBuilder();
  stop();
  $('frame-manager-robot').textContent=robotName();
  renderFrameEditor();
  $('frame-manager').showModal();
}
$('open-frame-manager').onclick=$('center-frame-manager').onclick=openFrameManager;
$('frame-kind').onchange=()=>renderFrameEditor();
$('frame-construct').onclick=()=>{
 const kind=$('frame-kind').value,id=$('frame-record').value,name=$('frame-name').value;
 $('frame-manager').close();openFrameBuilder({kind,id,name});
};
$('open-frame-builder').onclick=()=>openFrameBuilder();

// Captures are explicit WORLD snapshots; do not activate picked robots or
// persist intermediate point selections. Saved frames use existing ownership.
function constructionContext(){
 return JSON.stringify([
   project.worldFrameId,robotId(motion),activeModel(),motion.currentJoints,motion.toolLength,motion.frames??null,
   studyRobots().map(robot=>[robotId(robot),robot.currentJoints,robot.pose??null,robot.resourceVersion??null]),
   project.geometry.map(asset=>[asset.id,asset.assetRef,asset.position,asset.rotation,asset.units,asset.upAxis,asset.attachment,asset.equipment])
 ]);
}
function frameParent(kind){
 return kind==='tool'?forward(motion.currentJoints,0).flange:rootMatrix(activeModel());
}
function closeFrameBuilder(){
 if(!frameDraft)return;
 frameDraft=null;$('frame-builder').hidden=true;
 if(viewport){viewport.framePickMode=false;viewport.showFrameConstruction();viewerWorkspace?.refresh();}
}
function frameBuilderError(message){
 $('frame-builder-error').textContent=message;$('frame-builder-error').hidden=false;
 $('frame-builder-save').disabled=true;
}
function refreshFrameConstructionContext(next){
 const current=$('frame-builder-method').value==='current';
 frameDraft.points=[];frameDraft.captureIndex=current?null:0;frameDraft.context=next;
 renderFrameBuilder();
 if(current){
  $('frame-builder-instruction').textContent='Current TCP updated. Review the refreshed preview before saving.';
 }else frameBuilderError('Robot or equipment placement changed. Capture points again.');
}
function checkFrameConstructionContext(){
 if(!frameDraft)return;
 if(frameDraft.owner!==motion||!activePath.id){closeFrameBuilder();return;}
 // Check at most 5 Hz while modeless; save/capture always checks immediately.
 const now=performance.now();
 if(now-frameDraft.lastContextCheck<200)return;
 frameDraft.lastContextCheck=now;
 const next=constructionContext();
 if(frameDraft.context!==next)refreshFrameConstructionContext(next);
}
function ensureFrameContext(){
 if(!frameDraft)return false;
 if(frameDraft.owner!==motion||!activePath.id){closeFrameBuilder();return false;}
 const next=constructionContext();
 if(next!==frameDraft.context){
  refreshFrameConstructionContext(next);
  // Do not commit a pose the user has not yet reviewed.
  return false;
 }
 return true;
}
function openFrameBuilder({kind='tool',id='',name='',reference}={}){
 cancelPathPick();
 if(!viewport||!JOINTS.length||!activePath.id){toast('Activate a robot with an available Graphic Viewer first.',true);return;}
 closeFrameBuilder();stop();$('robot-center').hidden=true;
 frameDraft={owner:motion,context:constructionContext(),kind,id,name,points:[],captureIndex:0,lastContextCheck:0};
 $('frame-builder-kind').value=kind;
 $('frame-builder-method').replaceChildren(...Object.entries(FRAME_METHODS).map(([key,label])=>new Option(label,key)));
 $('frame-builder-method').value='three';
 $('frame-builder-name').value=name;
 $('frame-builder-active').checked=true;
 $('frame-builder-size').value='180';
 $('frame-builder').hidden=false;
 viewport.framePickMode=true;viewerWorkspace?.setMode('select');viewerWorkspace?.refresh();
 renderFrameBuilder();
 if(reference)captureFrameReference(reference);
 $('frame-builder-name').focus();
}
function renderFrameBuilder(){
 if(!frameDraft)return;
 const draft=frameDraft,kind=$('frame-builder-kind').value,method=$('frame-builder-method').value,count=requiredFramePoints(method);
 const records=frameSettings(motion)[kind==='tool'?'tools':'bases'];
 $('frame-builder-record').replaceChildren(new Option('Create new frame',''),...records.map(frame=>new Option(frame.name,frame.id)));
 $('frame-builder-record').value=draft.id;
 $('frame-builder-owner').textContent=robotName()+' · '+(kind==='tool'?'flange-relative TCP':'robot-root-relative base');
 $('frame-builder-points').replaceChildren(...Array.from({length:count},(_,index)=>{
  const button=document.createElement('button'),pick=draft.points[index];
  button.type='button';button.dataset.framePoint=String(index);
  button.className='frame-point'+(draft.captureIndex===index?' active':'');
  button.setAttribute('aria-pressed',String(draft.captureIndex===index));
  const title=document.createElement('strong'),details=document.createElement('small');
  title.textContent=['1 · Origin','2 · Positive X','3 · XY-plane point'][index];
  details.textContent=pick?pick.point.map(value=>fixed(value*1000,2)).join(', ')+' mm':'Pick in viewer';
  button.append(title,details);return button;
 }));
 $('frame-builder-instruction').textContent=method==='current'?'Use the current active TCP world pose. No geometry points required.':
  draft.captureIndex===null?'All required points captured. Select a point to replace it.':'Click visible geometry to capture '+['the origin','the positive X direction','a point in the XY plane'][draft.captureIndex]+'. Pick Intent and Pick Level apply.';
 $('frame-builder-use-pick').disabled=method==='current'||draft.captureIndex===null||!project.pickReference;
 $('frame-builder-undo-point').disabled=!draft.points.some(Boolean);
 $('frame-builder-reset').disabled=!draft.points.some(Boolean);
 updateFrameConstructionPreview();
}
function updateFrameConstructionPreview(){
 if(!frameDraft)return;
 const draft=frameDraft,kind=$('frame-builder-kind').value,method=$('frame-builder-method').value;
 const rawSize=$('frame-builder-size').value,size=Number(rawSize),count=requiredFramePoints(method),picks=draft.points.slice(0,count);
 const points=Array.from({length:count},(_,i)=>picks[i]?.point??null);
 $('frame-builder-error').hidden=true;
 draft.pose=null;
 $('frame-builder-coordinates').textContent='—';
 $('frame-builder-world').textContent='—';
 $('frame-builder-save').disabled=true;
 if(!rawSize.trim()||!Number.isFinite(size)||size<10||size>2000){
  viewport.showFrameConstruction(points,null,.18);frameBuilderError('Preview axis size must be 10–2000 mm.');return;
 }
 if(points.some(point=>!point)){viewport.showFrameConstruction(points,null,size/1000);return;}
 try{
  const current=forward(motion.currentJoints,toolArgument(motion,activeAssignment(motion).toolId)).tcp,parent=frameParent(kind);
  const world=buildWorldFrame(method,picks,parent,current),pose=ownedFramePose(world,parent);
  draft.pose=pose;
  const formatted=pose.map(value=>fixed(value,3));
  $('frame-builder-coordinates').textContent='XYZ '+formatted.slice(0,3).join(', ')+' mm · ABC '+formatted.slice(3).join(', ')+'°';
  const w=poseFromMatrix(world);
  $('frame-builder-world').textContent='XYZ '+[w.x,w.y,w.z].map(value=>fixed(value,2)).join(', ')+' mm · ABC '+[w.a,w.b,w.c].map(value=>fixed(value,2)).join(', ')+'°';
  viewport.showFrameConstruction(points,world,size/1000);
  $('frame-builder-save').disabled=false;
 }catch(error){viewport.showFrameConstruction(points,null,size/1000);frameBuilderError(error.message);}
}
function captureFrameReference(reference){
 if(!ensureFrameContext())return;
 if(frameDraft.captureIndex===null||requiredFramePoints($('frame-builder-method').value)===0)return;
 if(!reference){frameBuilderError('Pick a visible mesh or component origin.');return;}
 try{
  const index=frameDraft.captureIndex,count=requiredFramePoints($('frame-builder-method').value);
  frameDraft.points[index]=viewport.captureFramePoint(reference);
  const next=Array.from({length:count},(_,i)=>i).find(i=>!frameDraft.points[i]);
  frameDraft.captureIndex=next===undefined?null:next;
  renderFrameBuilder();
 }catch(error){frameBuilderError(error.message);}
}
$('frame-builder-kind').onchange=()=>{
 if(!frameDraft)return;
 frameDraft.kind=$('frame-builder-kind').value;frameDraft.id='';$('frame-builder-name').value='';renderFrameBuilder();
};
$('frame-builder-record').onchange=()=>{
 if(!frameDraft)return;
 frameDraft.id=$('frame-builder-record').value;
 const record=frameSettings(motion)[$('frame-builder-kind').value==='tool'?'tools':'bases'].find(item=>item.id===frameDraft.id);
 $('frame-builder-name').value=record?.name??'';
};
$('frame-builder-method').onchange=()=>{
 if(!frameDraft)return;
 frameDraft.points=[];frameDraft.captureIndex=requiredFramePoints($('frame-builder-method').value)?0:null;
 renderFrameBuilder();
};
$('frame-builder-points').onclick=event=>{
 const button=event.target.closest('[data-frame-point]');
 if(button&&frameDraft){frameDraft.captureIndex=Number(button.dataset.framePoint);renderFrameBuilder();}
};
$('frame-builder-use-pick').onclick=()=>captureFrameReference(project.pickReference);
$('frame-builder-undo-point').onclick=()=>{
 if(!frameDraft)return;
 const index=frameDraft.points.findLastIndex(Boolean);
 if(index>=0){frameDraft.points[index]=null;frameDraft.captureIndex=index;renderFrameBuilder();}
};
$('frame-builder-reset').onclick=()=>{
 if(!frameDraft)return;
 frameDraft.points=[];frameDraft.captureIndex=requiredFramePoints($('frame-builder-method').value)?0:null;
 frameDraft.context=constructionContext();renderFrameBuilder();
};
$('frame-builder-size').oninput=updateFrameConstructionPreview;
$('frame-builder-cancel').onclick=closeFrameBuilder;
$('frame-builder-form').onsubmit=event=>{
 event.preventDefault();
 if(!ensureFrameContext())return;
 updateFrameConstructionPreview();
 if(!frameDraft?.pose)return;
 try{
  const kind=$('frame-builder-kind').value,id=frameDraft.id||crypto.randomUUID(),name=$('frame-builder-name').value;
  const existing=frameDraft.id;
  if(existing&&!window.confirm('Replace this frame definition? Existing locations keep their taught joints but will use the updated frame.'))return;
  let next=upsertFrame(motion,kind,{id,name,pose:frameDraft.pose});
  if($('frame-builder-active').checked)next=validateFrameConfig({...next,[kind==='tool'?'activeToolId':'activeBaseId']:id});
  closeFrameBuilder();
  pathEdit(existing?'Reconstruct '+kind+' frame':'Construct '+kind+' frame',()=>{motion.frames=next;});
  toast('Frame constructed from geometry. Save the Study to persist it.');
 }catch(error){frameBuilderError(error.message);}
};
$('frame-record').onchange=event=>renderFrameEditor(event.target.value);
$('frame-close').onclick=()=>$('frame-manager').close();
$('frame-form').onsubmit=event=>{
  event.preventDefault();
  const kind=$('frame-kind').value,id=$('frame-record').value||crypto.randomUUID();
  const values=placementFields.map(key=>$('frame-'+key).value);
  if(values.some(value=>!value.trim()))return frameError(Error('Enter all six frame coordinates.'));
  try{
    const next=upsertFrame(motion,kind,{id,name:$('frame-name').value,pose:values.map(Number)});
    pathEdit('Save '+kind+' frame',()=>{motion.frames=next;});
    renderFrameEditor(id);
    toast('Frame saved to the robot. Save the Study to commit it.');
  }catch(error){frameError(error);}
};
$('frame-delete').onclick=()=>{
  const kind=$('frame-kind').value,id=$('frame-record').value;
  if(!id)return;
  try{
    const next=deleteFrame(motion,kind,id);
    if(!window.confirm('Delete this unused '+kind+' frame?'))return;
    pathEdit('Delete '+kind+' frame',()=>{motion.frames=next;});
    renderFrameEditor();
  }catch(error){frameError(error);}
};

$('open-robot-center').onclick = openRobotCenter;
$('close-robot-center').onclick = () => { robotCenter?.stop('Robot Center closed');$('robot-center').hidden = true;robotCenter?.refresh(); };
$('robot-center-list').onclick = event => {
  const id = event.target.closest('[data-center-robot]')?.dataset.centerRobot;
  const robot = robotFor(id);
  if (!robot) return;
  selectRobot(robot);
  $('robot-center-list').querySelector(`[data-center-robot="${CSS.escape(id)}"]`)?.focus();
};
$('fit-all').onclick = () => viewport?.fit();
const robotPanel = $('robot-center');
workspaceLayout=new WorkspaceLayout(() => {
  for (const property of ['left', 'right', 'top', 'max-height']) {robotPanel.style.removeProperty(property);$('placement-panel').style.removeProperty(property);}
  placement?.fit();
  fitRobotCenter();viewerWorkspace?.resetToolbar();
},()=>{commandRegistry?.refresh();viewerWorkspace?.positionToolbar();engineeringWorkspace?.refresh();});
trackDrag(robotPanel.firstElementChild, () => robotPanel.getBoundingClientRect(), (origin, dx, dy) => {
  robotPanel.style.left = `${Math.max(0, Math.min(innerWidth - origin.width, origin.left + dx))}px`;
  robotPanel.style.top = `${Math.max(34, origin.top + dy)}px`;
  robotPanel.style.right = 'auto';
  fitRobotCenter();
});

studies=new Studies({getDocument:()=>project,loadDocument:replaceStudy,stop,toast,onView:view=>{
 const welcome=view==='welcome';$('welcome-page').hidden=!welcome;$('workspace').hidden=welcome;$('app').classList.toggle('show-welcome',welcome);
 if(welcome){simulationRouter?.reset();sequenceWorkspace?.stopPreview();sequenceWorkspace?.cancelJob();workspaceLayout?.suspend();cancelPathPick();closeFrameBuilder();$('robot-center').hidden=true;$('selection-actions').hidePopover();resetPathHistory();cancelVerification();verificationCache.clear();verificationFailure=null;resetCollisionState();}
 else { renderOperations(); requestAnimationFrame(()=>{workspaceLayout?.measure();viewport?.resize();viewport?.fit('iso');viewerWorkspace?.refresh();}); }
 commandWorkspace?.closeSearch();commandWorkspace?.refresh();engineeringWorkspace?.refresh();
}});
const libraryDialog = new LibraryDialog({store:studies.store,insert:insertLibraryResource,update:updateLibraryRobot});
$('open-global-libraries').onclick=()=>{stop();libraryDialog.open();};
$('welcome-library').onclick=()=>{stop();libraryDialog.open({manageOnly:true});};
$('update-library-robot').onclick=()=>{stop();libraryDialog.open({target:motion});};
commandRegistry=new CommandRegistry({
 context:()=>({workspace:!$('workspace').hidden,study:Boolean(studies.session.record),busy:studies.busy,modal:Boolean(document.querySelector('dialog[open]'))}),
 report:message=>toast(message,true)
});
commandWorkspace=mountCommandWorkspace(commandRegistry);
viewerWorkspace=new ViewerWorkspace({registry:commandRegistry,getViewport:()=>viewport,getSelection:selectedViewerTargets,onSelect:handleViewerBox,onClear:clearSelection,onChange:()=>{updateSelectionCommands();redrawPath();renderObjects();}});
treeViewers=new TreeViewers({registry:commandRegistry,getStudy:()=>project,getViewport:()=>viewport,getRobots:studyRobots,robotId,modelFor,robotName:robotDisplayName,getActive:()=>engineeringContext?.active()??({robotId:robotId(motion),pathId:activePath.id,locationIds:selectedIds}),getBrowsed:()=>engineeringContext?engineeringContext.read().browsedOperation:browsedOperation,onSelectionChanged:()=>{pathEditor?.refresh();sequenceWorkspace?.controls();},getObjectSelection:()=>sceneSelections,selectedObject:isSceneSelected,selectObjects:selectSceneTargets,clearScene:clearSelection,clearBrowse:()=>{browsedOperation=null;renderOperations();},browseOperation:browseTreeOperation,activateOperation:activateTreeOperation,renameOperation:renameTreeOperation,reorderLocations:reorderOperationLocations,visibility:setObjectVisibility,objectMenu:showSelectionActions,locationMenu:showLocationActions,showMenu:showCommandMenu,verification:verifiedPath,verificationBadge,categoryName:key=>EQUIPMENT_CATEGORIES[key]??'Equipment',persist,toast,onRenameObject:(target,name)=>{
 if(target.kind==='robot'){const robot=robotFor(target.id);if(!robot||robot===project||target.link!==undefined)throw Error('Only library robot instances can be renamed.');robot.name=name;}
 else {const asset=project.geometry.find(a=>a.id===target.id);if(!asset||target.path)throw Error('Only imported object roots can be renamed.');asset.name=name;}
 if(sceneSelections.length===1&&isSceneSelected(target)){
   if(target.kind==='asset')selectObject(target.id);else selectRobot(robotFor(target.id));
 }
 renderPickReference();renderRobotCenter();persist();renderOperations();renderObjects();
}});
pathEditor=new PathEditorWorkspace({registry:commandRegistry,getOperations:()=>studyRobots().flatMap(robot=>robot.paths.map(path=>({owner:{robotId:robotId(robot),pathId:path.id},robot,path,model:modelFor(robot),robotName:robotDisplayName(robot)}))),getActive:()=>engineeringContext?.active()??({...locationOwner(),locationIds:selectedIds,activeTarget}),getSelectedOperations:()=>treeViewers?.selectedOperationOwners()??[],clearActiveSelection:()=>{if(selectedIds.size)clearSelection();},getCanEdit:owner=>!!owner&&isCurrentLocation(owner)&&!!activePath.id&&!frameDraft&&!pathPickDraft&&!studies?.busy,showPanel:()=>{workspaceLayout?.reveal('path');},showPaths,selectLocation:selectTarget,selectOwnedLocation,activateOperation:activateTreeOperation,goTo:goToLocation,editCells:editGridCells,locationMenu:showLocationActions,showMenu:showCommandMenu,verificationBadge,collisionBadge,toast,operationData:(op,current)=>({verification:new Map(verifiedPath(op.robot,op.path)?.locations.map(row=>[row.id,row.status])??[]),collision:new Map(current&&collisionResult&&collisionResult.fingerprint===collisionFingerprint()?collisionResult.result.rows.map(row=>[row.id,row.status]):[]),durations:new Map(current?program?.segments.map(segment=>[segment.targetId,segment.duration])??[]:[])})});
const loadFromTree=document.createElement('button');loadFromTree.className='tree-tool-button';$('operation-tree-tools').append(commandRegistry.register('path-load-selected',loadFromTree,{iconOnly:true}));
robotCenter=new RobotCenterWorkspace({registry:commandRegistry,getContext:()=>({owner:engineeringContext?.read().currentOperation??locationOwner(),robot:motion,model:activeModel(),path:activePath,selected:selectedIds.size===1?selectedTarget():null,allowed:robotJogAllowed()}),open:openRobotCenter,fit:fitRobotCenter,activatePath:id=>selectRobot(motion,undefined,id),selectLocation:id=>selectTarget(id),beforeJog:prepareManualJog,applyJoints:setJoints,persist,status:solverStatus,toast,onHoldChange:updateSelectionCommands});
// Root-level placement is separate from articulation. Asset placements are
// normalized, without the source up-axis or unit conversion.
function placementObject(ref){
 if(ref.kind==='asset'){
  const asset=project.geometry.find(a=>a.id===ref.id);
  if(!asset)throw Error('Geometry is no longer in this Study.');
  const bound=project.robot?.assetId===asset.id;
  const parent=asset.attachment?equipmentFlange(asset.attachment.robotId):new Matrix4();
  if(!parent)throw Error('Attached robot flange is unavailable.');
  const pose=[...asset.position,...asset.rotation],parentRobotId=asset.attachment?.robotId;
  const signature=JSON.stringify([asset.assetRef,asset.units,asset.upAxis,parentRobotId??null,bound?project.mechanismId:null]);
  return {ref:{kind:'asset',id:asset.id},name:asset.name,object:asset,pose,parent,parentName:parentRobotId?'Owning flange':'WORLD',parentRobotId,mechanismId:bound?project.mechanismId:undefined,signature};
 }
 const robot=robotFor(ref.id);
 if(!robot)throw Error('Robot is no longer in this Study.');
 // A JT-bound mechanism is moved through the bound geometry root. Its
 // normalized asset placement and FK base are updated together.
 if(robot===project&&project.robot?.assetId)return placementObject({kind:'asset',id:project.robot.assetId});
 const pose=robot===project?poseValues(rootMatrix(definition(project))):[...robot.pose];
 return {ref:{kind:'robot',id:ref.id},name:robotDisplayName(robot),object:robot,pose,parent:new Matrix4(),parentName:'WORLD',signature:JSON.stringify(robot===project?['local',project.robot?.id]:[robot.resourceId,robot.resourceVersion])};
}
function placementRefs(){
 const refs=selectedViewerTargets();
 if(!refs.length||refs.length>MAX_PLACEMENT_TARGETS)return [];
 if(refs.every(t=>t.kind==='location'&&isCurrentLocation(t)))return refs.map(t=>({kind:'location',id:t.id,...locationOwner()}));
 if(refs.some(t=>t.kind==='location'||t.kind==='asset'&&t.path&&t.path!=='0'||t.kind==='robot'&&t.link!==undefined))return [];
 try{
  const resolved=refs.map(placementObject),keys=new Set(resolved.map(e=>placementKey(e.ref)));
  if(keys.size!==resolved.length)return [];
  const robots=new Set(resolved.filter(e=>e.ref.kind==='robot'||e.mechanismId).map(e=>e.mechanismId??e.ref.id));
  if(resolved.some(e=>e.parentRobotId&&robots.has(e.parentRobotId)))return [];
  return resolved.map(e=>e.ref);
 }catch{return [];}
}
function placementAvailable(){
 return !sequenceWorkspace?.previewing&&!!viewport&&!$('workspace').hidden&&!studies?.busy&&!frameDraft&&!pathPickDraft&&!playing&&!document.querySelector('dialog[open]')&&placementRefs().length>0;
}
function placementToken(refs){
 const data=refs.map(ref=>{
  if(ref.kind==='location'){
   if(!isCurrentLocation(ref))throw Error('Operation changed.');
   const target=activePath.targets.find(t=>t.id===ref.id);if(!target)throw Error('Location removed.');
   return [ref,target,modelFor(motion),motion.toolLength,motion.frames];
  }
  const e=placementObject(ref);
  return [e.ref,e.pose,e.signature,e.parent.toArray(),e.ref.kind==='robot'?e.object.currentJoints:e.mechanismId?project.currentJoints:null];
 });
 return JSON.stringify([project.worldFrameId,refs.map(placementKey),data]);
}
function capturePlacement(){
 const refs=placementRefs(),locations=refs[0]?.kind==='location',entries=[];
 for(const ref of refs){
  if(locations){
   const target=activePath.targets.find(t=>t.id===ref.id),assignment=locationAssignment(target),model=activeModel();
   entries.push({ref,name:target.name,world:fk(target.joints,toolArgument(motion,assignment.toolId),model).tcp,parent:baseWorldMatrix(motion,model,assignment.baseId),parentName:frameDefinition(motion,'base',assignment.baseId).name,location:true});
   continue;
  }
  const e=placementObject(ref),ownerId=e.mechanismId??(e.ref.kind==='robot'?e.ref.id:null);
  const object=viewport.objectForPick(e.ref),objects=object?[object]:[];
  if(ownerId)for(const asset of attachedEquipment(project,ownerId)){
   const obj=viewport.objectForPick({kind:'asset',id:asset.id});if(obj)objects.push(obj);
  }
  const bounds=viewport.visibleBounds(objects);
  entries.push({...e,world:worldPlacement(e.pose,e.parent),objects,bounds});
 }
 const frames=[];
 if(JOINTS.length){
  const model=activeModel();
  frames.push({id:'robot-base',name:'Active robot root',matrix:rootMatrix(model)});
  for(const f of frameOptions(motion,'base'))frames.push({id:'base:'+f.id,name:'Base: '+f.name,matrix:baseWorldMatrix(motion,model,f.id)});
  const toolId=activeAssignment(motion).toolId;frames.push({id:'active-tcp',name:'Active TCP',matrix:fk(motion.currentJoints,toolArgument(motion,toolId),model).tcp});
 }
 return {refs,locations,entries,frames,token:placementToken(refs)};
}
function placementValid(session){
 if(!placementAvailable())return false;
 try{return placementToken(session.refs)===session.token&&JSON.stringify(placementRefs().map(placementKey))===JSON.stringify(session.refs.map(placementKey));}catch{return false;}
}
function preparePlacement(session,delta){
 if(!placementValid(session))throw Error('Placement context changed.');
 if(session.locations){
  const targets=planLocationPlacement(motion,activeModel(),activePath.targets,session.refs.map(r=>r.id),delta);
  compileProgram({...motionProject(),targets});
  return {targets};
 }
 const before=session.entries.map(e=>({ref:e.ref,signature:e.signature,pose:[...e.pose]}));
 return {before,after:planObjectPlacement(session.entries,delta)};
}
function applyPlacementStates(next,expected){
 // Check all targets and ownership before mutating any. An external change to
 // placement, geometry normalization or attachment cannot be overwritten.
 const entries=next.map(state=>({state,entry:placementObject(state.ref)}));
 const current=entries.map(({entry})=>({ref:entry.ref,signature:entry.signature,pose:entry.pose}));
 if(!samePlacementState(current,expected))throw Error('Placement changed outside this history entry. No objects were changed.');
 for(const {state,entry} of entries){
  finitePose(state.pose);if(state.signature!==entry.signature)throw Error('Placement ownership changed.');
 }
 stop();
 for(const {state,entry} of entries){
  const {object,ref}=entry;
  if(ref.kind==='asset'){
   object.position=state.pose.slice(0,3);object.rotation=state.pose.slice(3);
   if(entry.mechanismId)project.robot.baseMatrix=viewport.placement(object).toArray();
  }else if(object===project){project.robot={...definition(project),baseMatrix:poseMatrix(state.pose).toArray()};}
  else object.pose=[...state.pose];
 }
 // Rebuild transforms from authoritative stored values, not preview meshes.
 if(project.mechanismId){viewport.model=definition(project);viewport.update(project.currentJoints,toolArgument(project,activeAssignment(project).toolId),motion===project);}
 for(const robot of project.libraryRobots)viewport.updateLibraryRobot(robot,robot===motion,toolArgument(robot,activeAssignment(robot).toolId));
 syncAttachedEquipment();
 for(const {entry} of entries)if(entry.ref.kind==='asset')viewport.placeAsset(entry.ref.id);
 if(selection?.kind==='asset'){
  const asset=project.geometry.find(a=>a.id===selection.id);
  if(asset)placementFields.forEach((key,i)=>{$('asset-'+key).value=i<3?asset.position[i]:asset.rotation[i-3];});
 }else if(selection?.kind==='robot'&&motion!==project)placementFields.forEach((key,i)=>{$('library-robot-'+key).value=motion.pose[i];});
 changed();renderObjects();renderPickReference();
}
function commitPlacement(session,plan){
 if(session.locations){pathEdit('Manipulate locations',()=>{activePath.targets=plan.targets;});return;}
 applyPlacementStates(plan.after,plan.before);placementHistory.record('Object placement',plan.before,plan.after);placement?.refresh();
}
function restorePlacementHistory(direction){
 const label=direction==='undo'?placementHistory.undoLabel:placementHistory.redoLabel;
 if(placementHistory[direction](applyPlacementStates))toast((direction==='undo'?'Undid: ':'Redid: ')+label);
}
function capturePlacementSnap(event,session){
 const target=viewport.pickAt(event,false,true);
 const ref=target?.reference;
 if(!ref)return null;
 const anchor=ref.anchor,entry=anchor.kind==='robot'?robotFor(anchor.id):project.geometry.find(a=>a.id===anchor.id);
 const moving=session.entries.some(e=>e.ref.id===anchor.id&&e.ref.kind===anchor.kind||e.mechanismId===anchor.id||anchor.kind==='asset'&&entry?.attachment&&(e.ref.id===entry.attachment.robotId||e.mechanismId===entry.attachment.robotId));
 if(moving)return null;
 return viewport.pickWorldPoint(ref,true);
}
placement=new PlacementWorkspace({registry:commandRegistry,history:placementHistory,getViewport:()=>viewport,available:placementAvailable,capture:capturePlacement,valid:placementValid,prepare:preparePlacement,commit:commitPlacement,restoreHistory:restorePlacementHistory,captureSnap:capturePlacementSnap,beforeOpen:()=>{stop();$('robot-center').hidden=true;viewport.cancelPointerGesture?.();},onChange:updateSelectionCommands,toast});
const placementPanel=$('placement-panel');
trackDrag(placementPanel.firstElementChild,()=>placementPanel.getBoundingClientRect(),(origin,dx,dy)=>{placementPanel.style.left=Math.max(0,Math.min(innerWidth-origin.width,origin.left+dx))+'px';placementPanel.style.top=Math.max(34,origin.top+dy)+'px';placementPanel.style.right='auto';placement.fit();});
new ResizeObserver(()=>placement.fit()).observe($('viewport'));
// Sequence playback updates viewport geometry only, never authored joint values.
function sequenceOperations(){
 return studyRobots().flatMap(robot=>robot.paths.map(path=>({robotId:robotId(robot),pathId:path.id,robotName:robotDisplayName(robot),path,model:modelFor(robot),toolLength:robot.toolLength,frames:robot.frames})));
}
function sequencePreviewReason(continuing=false){
 if(!viewport||$('workspace').hidden||studies?.busy||document.querySelector('dialog[open]'))return 'Open a ready Study to preview the sequence.';
 if(frameDraft||pathPickDraft||placement?.session||robotCenter?.hold.session)return 'Finish the active engineering edit before previewing.';
 if($('simulation-pause-collision').checked||$('collision-live').checked)return 'Single-path collision checks cannot protect a coordinated cell sequence. Disable those modes only for visual preview.';
 if(collisionJob||verificationJob)return 'Wait for current path verification or collision analysis to finish.';
 if(playing&&continuing)return 'Single-operation simulation started.';
 return '';
}
function applySequencePreview(state){
 if(!viewport)return;
 const parents=new Map();
 for(const robot of studyRobots()){
  const id=robotId(robot),sample=state.robots.get(id);
  if(sample){
   if(robot===project)viewport.update(sample.joints,sample.tool,motion===robot);
   else viewport.updateLibraryRobot({...robot,currentJoints:sample.joints},motion===robot,sample.tool);
  }
  parents.set(id,{flange:fk(sample?.joints??robot.currentJoints,0,modelFor(robot)).flange,visible:robot.visible!==false});
 }
 viewport.syncEquipment(parents);
 $('viewport').dataset.sequencePreview='true';
}
function restoreSequencePreview(){
 delete $('viewport').dataset.sequencePreview;
 if(!viewport)return;
 for(const robot of studyRobots()){
  const tool=toolArgument(robot,activeAssignment(robot).toolId);
  if(robot===project)viewport.update(robot.currentJoints,tool,robot===motion);
  else viewport.updateLibraryRobot(robot,robot===motion,tool);
 }
 renderLive();redrawPath();renderPickReference();
}
sequenceWorkspace=new SequenceWorkspace({
 registry:commandRegistry,getStudy:()=>project,getOperations:sequenceOperations,
 getRobots:()=>studyRobots().map(robot=>({id:robotId(robot),name:robotDisplayName(robot)})),
 getPreferred:()=>activePath.id?locationOwner():null,
 getSelectedOperations:()=>treeViewers?.selectedOperationOwners()??[],
 open:()=>workspaceLayout.reveal('sequence'),
 onScope:()=>simulationRouter?.select('sequence'),onRate:value=>simulationRouter?.setRate(value),onTransport:()=>engineeringWorkspace?.refresh(),
 onSelectStep:step=>{if(step?.kind==='operation'&&!sequenceWorkspace?.previewing){browsedOperation={robotId:step.robotId,pathId:step.pathId};treeViewers?.revealOperation(browsedOperation);renderOperations();}engineeringWorkspace?.refresh();},
 canPreview:sequencePreviewReason,
 beforePreview:()=>{stop();$('robot-center').hidden=true;viewport.cancelPointerGesture?.();viewport.showCollisionWitness(null,null);viewport.setBaseFrames(null);$('viewport').dataset.sequencePreview='true';},
 applyPreview:applySequencePreview,restorePreview:restoreSequencePreview,
 commit:next=>{project.sequence=next;persist();updateSelectionCommands();},toast
});
// Shared transport routes global controls without replacing the validated
// single-operation engine or the scene-only sequence preview.
simulationRouter=new SimulationRouter({
 operation:{
  read:()=>({available:!!program?.segments.length,duration:program?.duration??0,start:playbackRange?.start,end:playbackRange?.end,time:elapsed,playing,name:activePath.name??'',targetId:activeTarget,phase:playing?'Playing':simulationPhase==='idle'?'Ready':elapsed>=(playbackRange?.end??program?.duration??0)-1e-7?'Complete':'Paused',guard:$('simulation-pause-collision').checked?'Continuous scan guard enabled':'Model-based motion'}),
  toggle:togglePlayback,seek:seekSimulation,step:direction=>{if(program)seekSimulation(stepTime(program,elapsed,direction,playbackRange));},stop,reset:resetPlayback,
  setRate:rate=>{$('playback-rate').value=String(rate);$('simulation-rate').value=String(rate);}
 },
 sequence:{
  read:()=>({available:!!sequenceWorkspace.plan,canBuild:!!sequenceWorkspace.sequence.steps.length&&!sequenceWorkspace.job,duration:sequenceWorkspace.plan?.duration??0,time:sequenceWorkspace.time,playing:sequenceWorkspace.playing,previewing:sequenceWorkspace.previewing,name:'Cell sequence',phase:sequenceWorkspace.job?'Compiling':sequenceWorkspace.playing?'Playing':sequenceWorkspace.previewing?'Paused':sequenceWorkspace.plan?'Ready':'Unscheduled',guard:'Visual preview · not coordinated collision verified',reason:sequenceWorkspace.previewing?'':sequencePreviewReason()}),
  toggle:()=>sequenceWorkspace.toggle(),seek:time=>{sequenceWorkspace.playing=false;sequenceWorkspace.seek(time);},step:direction=>sequenceWorkspace.seekBoundary(direction),
  stop:()=>sequenceWorkspace.stopPreview(),reset:()=>sequenceWorkspace.stopPreview(),setRate:rate=>{$('sequence-rate').value=String(rate);}
 }
},{canControl:()=>!$('workspace').hidden&&!studies?.busy&&!document.querySelector('dialog[open]')&&!frameDraft&&!pathPickDraft,onChange:()=>engineeringWorkspace?.refresh()});
engineeringContext=new EngineeringContext(()=>{
 const active=activePath.id?locationOwner():null,assignment=active?activeAssignment(motion):null,names=assignment?frameNames(assignment):{};
 const browsed=resolveBrowsedOperation().path?browsedOperation:null;
 return {studyId:studies?.session.record?.id??null,workspace:!$('workspace').hidden,busy:!!studies?.busy||!!document.querySelector('dialog[open]')||!!frameDraft||!!pathPickDraft,activeRobotId:JOINTS.length?robotId(motion):null,robotName:JOINTS.length?robotName():'',currentOperation:active,currentOperationName:activePath.name,browsedOperation:browsed,locationIds:[...selectedIds],primaryLocation:selectedId,objects:sceneSelections,toolId:assignment?.toolId,baseId:assignment?.baseId,toolName:names.tool,baseName:names.base,workingFrameId:project.worldFrameId,selectedSequenceStepId:sequenceWorkspace.selected,simulation:simulationRouter.snapshot()};
});
engineeringWorkspace=new EngineeringWorkspace({context:engineeringContext,router:simulationRouter,
 build:()=>{workspaceLayout.reveal('sequence');sequenceWorkspace.compile();},
 revealCurrent:()=>{const owner=engineeringContext.read().currentOperation;if(owner){workspaceLayout.reveal('operations');treeViewers.revealOperation(owner);renderOperations();focusOperation(owner);}},
 revealSelection:()=>{const c=engineeringContext.read();if(c.selection.kind==='locations'){workspaceLayout.reveal('path');pathEditor.revealLocation(c.selection.primaryLocation);}else if(c.selection.objects.length){workspaceLayout.reveal('objects');treeViewers.revealObject(c.selection.objects[0]);renderObjects();}}
});
engineeringContext.subscribe(c=>commandWorkspace.setContext(c));
commandWorkspace.setContext(engineeringContext.read());
simulationRouter.setRate(1);
renderRows();renderOperations();renderObjects();
// Canonical controls retain the original engineering enablement rules. Observe
// their state changes, including async worker results and save lifecycle.
let commandRefreshQueued=false;
const queueCommandRefresh=()=>{
 if(commandRefreshQueued)return;commandRefreshQueued=true;
 requestAnimationFrame(()=>{commandRefreshQueued=false;engineeringWorkspace?.refresh();commandWorkspace.refresh();});
};
const commandObserver=new MutationObserver(queueCommandRefresh);
for(const control of commandRegistry.targets.values())commandObserver.observe(control,{attributes:true,attributeFilter:['disabled','aria-pressed','aria-label','title','checked'],childList:true,subtree:true,characterData:true});
for(const aliases of commandRegistry.aliases.values())for(const alias of aliases)commandObserver.observe(alias,{attributes:true,attributeFilter:['disabled']});
for(const node of [$('workspace'),...document.querySelectorAll('dialog')])commandObserver.observe(node,{attributes:true,attributeFilter:['hidden','inert','open']});
document.addEventListener('change',queueCommandRefresh);
await studies.init();commandWorkspace.refresh();viewerWorkspace.refresh();treeViewers.refresh();pathEditor.refresh();robotCenter.refresh();placement.refresh();sequenceWorkspace.refresh();
