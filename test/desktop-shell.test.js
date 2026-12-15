import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {COMMAND_BY_ID,RIBBON_TABS,shortcutCommand,searchCommands} from '../src/command-catalog.js';
import {CONTEXT_TABS,normalizeShell,visibleRibbonTabs,fitRibbon,customizedShortcut,effectiveShortcuts,shortcutOptions,moveItem} from '../src/desktop-shell-model.js';

test('contextual tabs reference canonical commands and follow selection without mutating base tabs',()=>{
 const prefs=normalizeShell();
 for(const t of CONTEXT_TABS)for(const [,ids] of t.groups)for(const id of ids)assert.ok(COMMAND_BY_ID.has(id),id);
 const keys=c=>visibleRibbonTabs(prefs,c).map(t=>t.key);
 assert.deepEqual(keys({workspace:false}),RIBBON_TABS.map(t=>t.key));
 assert.deepEqual(keys({workspace:true,selection:{kind:'objects',objects:[{kind:'robot'}]}}).slice(-2),['context-object','context-robot']);
 assert.equal(keys({workspace:true,selection:{kind:'locations'}}).at(-1),'context-location');
 assert.equal(keys({workspace:true,simulation:{scope:'sequence'}}).at(-1),'context-sequence');
 assert.equal(visibleRibbonTabs(normalizeShell({contextual:false}),{workspace:true,selection:{kind:'locations'}}).length,RIBBON_TABS.length);
});
test('custom tabs and commands are sanitized, unique, ordered and bounded',()=>{
 const prefs=normalizeShell({customTabs:[{key:'custom-valid',label:' Tools ',groups:[{label:'Robot',commands:['fit-all','unknown','fit-all','teach-target']},{label:'Other',commands:['fit-all','view-top']}]},{key:'custom-valid',label:'Duplicate'},{key:'home',label:'Invalid'}]});
 assert.equal(prefs.customTabs.length,1);
 assert.deepEqual(prefs.customTabs[0].groups.map(g=>g.commands),[['fit-all','teach-target'],['view-top']]);
 assert.equal(prefs.customTabs[0].label,'Tools');
 assert.equal(visibleRibbonTabs(prefs,{workspace:true}).at(-1).key,'custom-valid');
 const items=['a','b','c'];assert.equal(moveItem(items,1,-1),0);assert.deepEqual(items,['b','a','c']);assert.equal(moveItem(items,0,-1),0);
 assert.deepEqual(normalizeShell(null),normalizeShell());
});
test('keyboard customization reserves defaults and protected shortcuts and respects input guards',()=>{
 const prefs=normalizeShell({shortcuts:{'fit-all':'Q','teach-target':'Q','path-undo':'U','open-robot-center':'','verify-path':'Ctrl+S'}});
 assert.deepEqual(prefs.shortcuts,{'fit-all':'Q','open-robot-center':''});
 assert.deepEqual(effectiveShortcuts('fit-all',prefs.shortcuts),['Q']);
 assert.deepEqual(effectiveShortcuts('open-robot-center',prefs.shortcuts),[]);
 assert.ok(!shortcutOptions('verify-path',prefs.shortcuts).includes('Q'));
 assert.ok(!shortcutOptions('verify-path',{}).includes('F'));
 const ctx={workspace:true};
 const route=(key,extra={},context=ctx)=>{const event={key,...extra};return customizedShortcut(event,context,prefs.shortcuts,shortcutCommand(event,context));};
 assert.equal(route('q'),'fit-all');assert.equal(route('f'),null);assert.equal(route('r'),null);
 assert.equal(route('s',{ctrlKey:true}),'file-save');
 assert.equal(route('q',{},{workspace:true,editingText:true}),null);
 assert.equal(route('q',{},{workspace:true,buttonFocused:true}),null);
 assert.equal(route('q',{},{workspace:false}),null);
 assert.equal(route('q',{repeat:true}),null);
});
test('adaptive sizing prefers complete groups, collapses when needed, and supports manual density',()=>{
 const widths=[{full:150,compact:100,collapsed:70},{full:140,compact:95,collapsed:70},{full:130,compact:85,collapsed:70}];
 assert.deepEqual(fitRibbon(widths,500),['full','full','full']);
 assert.deepEqual(fitRibbon(widths,390),['full','full','compact']);
 assert.deepEqual(fitRibbon(widths,225),['collapsed','collapsed','collapsed']);
 assert.deepEqual(fitRibbon(widths,1,{adaptive:false}),['full','full','full']);
 assert.deepEqual(fitRibbon(widths,500,{compact:true}),['compact','compact','compact']);
});
test('shell integration includes settings, context subscription, registry and local UI styles',()=>{
 const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
 assert.match(read('src/main.js'),/engineeringContext\.subscribe\(c=>commandWorkspace\.setContext\(c\)\)/);
 assert.match(read('src/main.js'),/import '\.\/desktop-shell\.css'/);
 assert.match(read('src/command-workspace.js'),/new DesktopShell/);
 assert.match(read('src/command-workspace.js'),/new AdaptiveRibbon/);
 assert.match(read('index.html'),/id="shell-settings-dialog"/);
 assert.equal(searchCommands('robot center')[0].id,'open-robot-center');
});
