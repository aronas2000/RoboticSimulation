import {COMMANDS,COMMAND_BY_ID,RIBBON_TABS} from './command-catalog.js';
export const MAX_CUSTOM_TABS=4,MAX_CUSTOM_GROUPS=4,MAX_GROUP_COMMANDS=12;
export const SHELL_STORAGE='taelox.desktop-shell.v1';
export const CONTEXT_TABS=Object.freeze([
 {key:'context-object',label:'Object Tools',context:'objects',groups:[['Selection',['viewer-display','viewer-blank','viewer-display-only','viewer-toggle-display','viewport-fit-selection']],['Object',['object-rename','object-move-folder','open-placement','open-equipment','open-frame-builder']]]},
 {key:'context-location',label:'Location Tools',context:'locations',groups:[['Location',['go-to-location','teach-target','update-target','location-insert-before','location-insert-after']],['Edit',['location-copy','location-cut','location-paste','location-duplicate','location-offset','location-reverse','delete-target']],['Programming',['location-olp','simulation-selected','simulation-selected-range','verify-path']]]},
 {key:'context-robot',label:'Robot Tools',context:'robot',groups:[['Control',['open-robot-center','center-joint-jog','center-cartesian-jog','center-teach-pendant','home']],['Frames',['open-frame-manager','open-frame-builder']],['Operations',['operation-new-path','teach-target','set-start','open-olp']]]},
 {key:'context-sequence',label:'Sequence Tools',context:'sequence',groups:[['Sequence',['open-sequence-editor','sequence-add-selected','sequence-compile']],['Simulation',['context-play','context-stop','context-prev','context-next']]]}
]);
const validName=s=>typeof s==='string'&&s.trim().length>0&&s.trim().length<=32;
const label=(s,fallback)=>validName(s)?s.trim():fallback;
const reserved=new Map(COMMANDS.flatMap(d=>d.shortcuts.map(key=>[key.toUpperCase(),d.id])));
const protectedIds=new Set(COMMANDS.filter(d=>d.shortcuts.some(k=>!/^(Shift\+)?[A-Z]$/.test(k))).map(d=>d.id));
export const shortcutKeys=Object.freeze(['',...Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ'),...Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ',c=>'Shift+'+c)]);
export const canCustomizeShortcut=id=>COMMAND_BY_ID.get(id)?.scope==='workspace'&&!protectedIds.has(id)&&id!=='open-shell-settings';
export function shortcutOptions(id,overrides={}){
 return shortcutKeys.filter(key=>!key||(!reserved.has(key.toUpperCase())||reserved.get(key.toUpperCase())===id)&&!Object.entries(overrides).some(([other,value])=>other!==id&&value===key));
}
export function normalizeShortcuts(raw){
 const result={};if(!raw||typeof raw!=='object'||Array.isArray(raw))return result;
 for(const {id} of COMMANDS){
  if(!canCustomizeShortcut(id)||!Object.hasOwn(raw,id))continue;
  const key=raw[id];if(typeof key==='string'&&shortcutOptions(id,result).includes(key))result[id]=key;
 }
 return result;
}
export function effectiveShortcuts(id,overrides={}){
 const d=COMMAND_BY_ID.get(id);if(!d)return [];
 return Object.hasOwn(overrides,id)&&canCustomizeShortcut(id)?(overrides[id]?[overrides[id]]:[]):d.shortcuts;
}
export function customizedShortcut(event,context,overrides,defaultId){
 if(event.ctrlKey||event.metaKey||event.altKey||event.repeat||event.isComposing||!context.workspace||context.editingText||context.buttonFocused||context.modal)return defaultId;
 const key=String(event.key??'').toUpperCase(),name=(event.shiftKey?'Shift+':'')+key;
 if(!/^[A-Z]$/.test(key))return defaultId;
 const assigned=Object.entries(overrides??{}).find(([id,k])=>k===name&&canCustomizeShortcut(id));
 if(assigned)return assigned[0];
 return defaultId&&Object.hasOwn(overrides??{},defaultId)&&canCustomizeShortcut(defaultId)?null:defaultId;
}
export function normalizeShell(raw={}){
 raw=raw&&typeof raw==='object'?raw:{};
 const used=new Set(),customTabs=[];
 for(const t of Array.isArray(raw.customTabs)?raw.customTabs.slice(0,MAX_CUSTOM_TABS):[]){
  if(!t||typeof t.key!=='string'||!/^custom-[a-z0-9-]{1,64}$/.test(t.key)||used.has(t.key)||!validName(t.label))continue;
  used.add(t.key);const groups=[],ids=new Set();
  for(const g of Array.isArray(t.groups)?t.groups.slice(0,MAX_CUSTOM_GROUPS):[]){
   if(!g||!validName(g.label))continue;
   const commands=[];for(const id of Array.isArray(g.commands)?g.commands:[]){if(commands.length>=MAX_GROUP_COMMANDS)break;if(COMMAND_BY_ID.has(id)&&!ids.has(id)){ids.add(id);commands.push(id);}}
   groups.push({label:g.label.trim(),commands});
  }
  customTabs.push({key:t.key,label:t.label.trim(),groups});
 }
 return {version:1,adaptive:raw.adaptive!==false,contextual:raw.contextual!==false,customTabs,shortcuts:normalizeShortcuts(raw.shortcuts)};
}
export function visibleRibbonTabs(prefs,context){
 const tabs=[...RIBBON_TABS,...prefs.customTabs.map(t=>({key:t.key,label:t.label,custom:true,groups:t.groups.map(g=>[g.label,g.commands])}))];
 if(!prefs.contextual||!context?.workspace)return tabs;
 const selection=context.selection??{},show=new Set();
 if(selection.kind==='objects'){show.add('objects');if(selection.objects?.some(o=>o.kind==='robot'))show.add('robot');}
 if(selection.kind==='locations')show.add('locations');
 if(context.simulation?.scope==='sequence'||context.selectedSequenceStepId)show.add('sequence');
 return [...tabs,...CONTEXT_TABS.filter(t=>show.has(t.context))];
}
// Widths measured from each group's three real DOM layouts. Preserve earlier
// groups as long as possible; keep overflow horizontally scrollable at tiny sizes.
export function fitRibbon(widths,available,{adaptive=true,compact=false,gap=3}={}){
 const sizes=widths.map(()=>compact?'compact':'full');
 if(!adaptive)return sizes;
 const total=()=>sizes.reduce((sum,size,i)=>sum+Math.max(0,widths[i][size]??0),Math.max(0,sizes.length-1)*gap);
 for(const mode of ['compact','collapsed']){
  for(let i=sizes.length-1;i>=0&&total()>available;i--){
   if(sizes[i]===mode||widths[i][mode]>=widths[i][sizes[i]])continue;
   sizes[i]=mode;
  }
 }
 return sizes;
}
export function moveItem(items,index,delta){const next=index+delta;if(index<0||next<0||index>=items.length||next>=items.length)return index;[items[index],items[next]]=[items[next],items[index]];return next;}
export function checkName(value){if(!validName(value))throw Error('Enter a name containing 1–32 characters.');return label(value,'');}
