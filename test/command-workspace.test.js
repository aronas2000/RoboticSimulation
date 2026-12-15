import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {COMMANDS,COMMAND_BY_ID,RIBBON_TABS,DEFAULT_PINS,FIXED_PINS,MAX_PINS,normalizePins,searchCommands,shortcutCommand} from '../src/command-catalog.js';
import {commandState,CommandRegistry} from '../src/command-workspace.js';

test('ribbon has eight task-focused tabs and all command targets, aliases and icon symbols exist uniquely',()=>{
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
 const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(match=>match[1]);
 assert.equal(new Set(ids).size,ids.length);
 assert.deepEqual(RIBBON_TABS.map(t=>t.key),['file','home','view','modeling','robot','operation','simulation','olp']);
 const canonicalIds=COMMANDS.map(c=>c.id),aliases=COMMANDS.flatMap(c=>c.aliases);
 assert.equal(new Set([...canonicalIds,...aliases]).size,canonicalIds.length+aliases.length);
 for(const c of COMMANDS){
  for(const id of [c.id,...c.aliases,'i-'+c.icon])assert.ok(ids.includes(id),'Missing control/icon '+id);
 }
 for(const tab of RIBBON_TABS){
  const used=tab.groups.flatMap(([,commands])=>commands);
  assert.equal(new Set(used).size,used.length);
  for(const id of used)assert.ok(COMMAND_BY_ID.has(id));
 }
 assert.ok(RIBBON_TABS.find(t=>t.key==='simulation').groups.flatMap(g=>g[1]).includes('run-collision-path'));
 assert.ok(RIBBON_TABS.find(t=>t.key==='olp').groups.flatMap(g=>g[1]).includes('export-krl'));
});
test('quick access normalizes old preferences, ignores duplicates and keeps fixed commands separate',()=>{
 assert.deepEqual(normalizePins(null),DEFAULT_PINS);
 assert.deepEqual(normalizePins([]),[]);
 assert.deepEqual(normalizePins(['unknown','path-undo','path-undo',...FIXED_PINS,'verify-path']),['path-undo','verify-path']);
 assert.equal(normalizePins(COMMANDS.map(c=>c.id)).length,MAX_PINS);
});
test('command search matches label, context, metadata and keyboard shortcuts',()=>{
 assert.equal(searchCommands('robot center')[0].id,'open-robot-center');
 assert.equal(searchCommands('continuous path')[0].id,'run-collision-path');
 assert.ok(searchCommands('KUKA controller').some(c=>c.id==='olp-settings'));
 assert.ok(searchCommands('ctrl+z').some(c=>c.id==='path-undo'));
 assert.equal(searchCommands('nonexistent nonsense').length,0);
});
const event=(key,extra={})=>({key,...extra});
test('keyboard accelerators preserve native text editing, workspace scope and location context',()=>{
 assert.equal(shortcutCommand(event('s',{ctrlKey:true}),{editingText:true}),'file-save');
 assert.equal(shortcutCommand(event('s',{metaKey:true,shiftKey:true})), 'file-save-as');
 assert.equal(shortcutCommand(event('o',{ctrlKey:true}),{workspace:false}),'file-open');
 assert.equal(shortcutCommand(event('z',{ctrlKey:true,shiftKey:true})),'path-redo');
 assert.equal(shortcutCommand(event('z',{ctrlKey:true}),{editingText:true}),null);
 assert.equal(shortcutCommand(event('v',{metaKey:true}),{locationContext:true}),'location-paste');
 assert.equal(shortcutCommand(event('v',{metaKey:true}),{locationContext:false}),null);
 assert.equal(shortcutCommand(event('Delete'),{locationSelected:true}),'delete-target');
 assert.equal(shortcutCommand(event('Delete'),{locationSelected:true,editingText:true}),null);
 assert.equal(shortcutCommand(event('f',{shiftKey:true})), 'viewport-fit-selection');
 assert.equal(shortcutCommand(event(' ',{code:'Space'}),{buttonFocused:true}),null);
 assert.equal(shortcutCommand(event('t'),{workspace:false}),null);
 assert.equal(shortcutCommand(event('r',{repeat:true})),null);
});
class FakeControl extends EventTarget{
 constructor(){super();this.disabled=false;this.checked=false;this.attrs=new Map();this.clicks=0;this.label='';}
 getAttribute(name){return this.attrs.get(name)??null;}
 setAttribute(name,value){this.attrs.set(name,String(value));}
 hasAttribute(name){return this.attrs.has(name);}
 querySelector(){return {textContent:this.label};}
 click(){if(this.disabled)return;const e=new Event('click',{cancelable:true});if(this.dispatchEvent(e))this.clicks++;}
}
test('command state shares canonical disabled, toggle, label and context',()=>{
 const c=new FakeControl(),def=COMMAND_BY_ID.get('run-collision-path');
 assert.equal(commandState(def,c).disabled,false);
 c.disabled=true;assert.equal(commandState(def,c).disabled,true);c.disabled=false;
 assert.equal(commandState(def,c,{workspace:false}).disabled,true);
 assert.equal(commandState(def,c,{busy:true}).disabled,true);
 assert.equal(commandState(def,c,{modal:true}).disabled,true);
 assert.equal(commandState(COMMAND_BY_ID.get('file-save'),c,{study:false}).disabled,true);
 assert.equal(commandState(COMMAND_BY_ID.get('file-open'),c,{workspace:false,study:false}).disabled,false);
 c.checked=true;assert.equal(commandState(COMMAND_BY_ID.get('objects-toggle'),c).checked,true);
 c.label='Restore panels';c.setAttribute('aria-pressed','true');
 assert.equal(commandState(COMMAND_BY_ID.get('ribbon-focus-viewport'),c).label,'Restore panels');
 assert.equal(commandState(COMMAND_BY_ID.get('ribbon-focus-viewport'),c).checked,true);
});
test('registry dispatches aliases to one canonical target and blocks unavailable commands',()=>{
 const previous=globalThis.document,controls=new Map(COMMANDS.flatMap(c=>[c.id,...c.aliases]).map(id=>[id,new FakeControl()]));
 globalThis.document={getElementById:id=>controls.get(id)};
 try{
  let context={workspace:true,study:true,busy:false,modal:false};
  const registry=new CommandRegistry({context:()=>context});
  const target=controls.get('file-save'),alias=controls.get('save-project');
  let calls=0,duplicate=0;target.addEventListener('click',()=>calls++);alias.addEventListener('click',()=>duplicate++);
  assert.equal(registry.execute('file-save'),true);assert.equal(calls,1);
  alias.click();assert.equal(calls,2);assert.equal(duplicate,0);
  target.disabled=true;assert.equal(registry.execute('file-save'),false);alias.click();assert.equal(calls,2);
  target.disabled=false;context={...context,busy:true};assert.equal(registry.execute('file-save'),false);alias.click();assert.equal(calls,2);
  context={...context,busy:false,modal:true};assert.equal(registry.execute('file-save'),false);
  context={...context,modal:false,workspace:false,study:false};
  assert.equal(registry.execute('verify-path'),false);assert.equal(registry.execute('file-open'),true);
  assert.equal(registry.execute('invalid-id'),false);
 }finally{if(previous===undefined)delete globalThis.document;else globalThis.document=previous;}
});
