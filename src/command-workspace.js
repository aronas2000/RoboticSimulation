import {COMMANDS,RIBBON_TABS,COMMAND_BY_ID,FIXED_PINS,MAX_PINS,normalizePins,searchCommands} from './command-catalog.js';

import {DesktopShell,AdaptiveRibbon,mountCommandTips} from './desktop-shell.js';
import {visibleRibbonTabs,effectiveShortcuts,customizedShortcut,normalizeShell} from './desktop-shell-model.js';

const STORAGE='taelox.quick-access.v1',TAB_STORAGE='taelox.ribbon-tab.v1';
const $=id=>document.getElementById(id);
const ns='http://www.w3.org/2000/svg';
function glyph(name){
 const svg=document.createElementNS(ns,'svg');svg.setAttribute('aria-hidden','true');
 const use=document.createElementNS(ns,'use');use.setAttribute('href','#i-'+name);svg.append(use);return svg;
}
function read(key,fallback){try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}}
function write(key,value){try{localStorage.setItem(key,JSON.stringify(value));}catch{}}
export function commandState(def,control,{workspace=true,study=true,busy=false,modal=false}={}){
 const disabled=!!(!control||control.disabled||busy||modal||(def.scope==='workspace'&&!workspace)||(def.scope==='study'&&!study));
 const checked=def.kind==='toggle'?!!control?.checked:control?.getAttribute('aria-pressed')==='true';
 const dynamic=def.dynamic==='span'?control?.querySelector('span')?.textContent:def.dynamic==='aria'?control?.getAttribute('aria-label'):null;
 const label=dynamic||def.label,shortcut=def.shortcuts[0];
 const title=control?.getAttribute('title')||label+(shortcut?' ('+shortcut+')':'')+' — '+def.description;
 return {disabled,checked,label,title};
}
export class CommandRegistry{
 constructor({context,report}){
  this.context=context;this.report=report;this.targets=new Map();this.mirrors=new Map();this.aliases=new Map();
  for(const def of COMMANDS){
   const control=$(def.id);if(!control)throw Error('Missing command control: '+def.id);
   this.targets.set(def.id,control);this.aliases.set(def.id,[]);
   // Direct clicks on original controls share the same execution gate.
   control.addEventListener('click',event=>{if(this.state(def.id)?.disabled){event.preventDefault();event.stopImmediatePropagation();}},true);
   for(const id of def.aliases){
    const alias=$(id);if(!alias)throw Error('Missing command alias: '+id);
    this.aliases.get(def.id).push(alias);
    // The command's canonical control remains the single execution target.
    // Legacy aliases may have registered listeners: capture prevents a duplicate.
    alias.addEventListener('click',event=>{event.preventDefault();event.stopImmediatePropagation();this.execute(def.id);},true);
   }
  }
 }
 shortcuts(id){return effectiveShortcuts(id,this.getShellPrefs?.().shortcuts??{});}
 stateFor(def,ctx){const control=this.targets.get(def.id),state=commandState(def,control,ctx),keys=this.shortcuts(def.id);
  if(this.getShellPrefs)state.title=state.label+(keys.length?' ('+keys.join(' / ')+')':'')+' — '+def.description;
  return state;
 }
 state(id){const def=COMMAND_BY_ID.get(id);return def?this.stateFor(def,this.context()):null;}
 execute(id){
  const def=COMMAND_BY_ID.get(id),control=this.targets.get(id),state=this.state(id);
  if(!state||state.disabled)return false;
  // Native click preserves existing checkbox change handlers and user activation.
  control.click();
  this.refresh();return true;
 }
 register(id,button,{iconOnly=false,showPressed=true}={}){
  const def=COMMAND_BY_ID.get(id);if(!def)throw Error('Unknown command '+id);
  button.type='button';button.dataset.command=id;
  button.append(glyph(def.icon));
  const label=document.createElement('span');label.className=iconOnly?'command-sr-only':'command-label';button.append(label);
  button.addEventListener('click',()=>this.execute(id));
  let entries=this.mirrors.get(id);if(!entries){entries=new Set();this.mirrors.set(id,entries);}
  const entry={button,label,showPressed};entries.add(entry);this.paint(entry,this.state(id),def);
  return button;
 }
 paint(entry,state,def){
  const {button,label}=entry;
  if(button.disabled!==state.disabled)button.disabled=state.disabled;
  if(label.textContent!==state.label)label.textContent=state.label;
  if(button.title!==state.title)button.title=state.title;
  const keys=this.shortcuts(def.id).map(k=>k==='Space'?'Space':k.replace('Ctrl+','Control+')).join(' ');
  if(keys){if(button.getAttribute('aria-keyshortcuts')!==keys)button.setAttribute('aria-keyshortcuts',keys);}else if(button.hasAttribute('aria-keyshortcuts'))button.removeAttribute('aria-keyshortcuts');
  if(button.getAttribute('aria-label')!==state.label)button.setAttribute('aria-label',state.label);
  if(entry.showPressed&&(def.kind==='toggle'||this.targets.get(def.id)?.hasAttribute('aria-pressed'))&&button.getAttribute('aria-pressed')!==String(state.checked))button.setAttribute('aria-pressed',String(state.checked));
  if(def.dynamic==='aria'&&['play','context-play'].includes(def.id)){const use=button.querySelector('use'),href=state.label.toLowerCase().includes('pause')?'#i-pause':'#i-play';if(use?.getAttribute('href')!==href)use?.setAttribute('href',href);}
 }
 refresh(){
  const ctx=this.context();
  for(const [id,aliases] of this.aliases){
   const state=this.stateFor(COMMAND_BY_ID.get(id),ctx);
   for(const alias of aliases){const disabled=String(state.disabled||!!alias.disabled);if(alias.getAttribute('aria-disabled')!==disabled)alias.setAttribute('aria-disabled',disabled);}
  }
  for(const [id,entries] of this.mirrors){
   const def=COMMAND_BY_ID.get(id),state=this.stateFor(def,ctx);
   for(const entry of entries){if(!entry.button.isConnected){entries.delete(entry);continue;}this.paint(entry,state,def);}
  }
 }
}
export function mountCommandWorkspace(registry){
 const tabs=$('ribbon-tabs'),ribbon=$('ribbon'),quick=$('quick-access-pins'),search=$('command-search'),searchPanel=$('command-search-panel'),results=$('command-search-results');
 const pinMenu=$('quick-access-menu'),pinList=$('quick-access-options');
 let pins=normalizePins(read(STORAGE,null)),activeTab=read(TAB_STORAGE,'home'),selected=0,visibleResults=[];
 const groups=new Map(),tabButtons=[];
 let context=null,tabSignature='',lastPermanent=activeTab;
 const shell=new DesktopShell({report:registry.report,onChange:()=>{rebuildTabs(true);if(!searchPanel.hidden)updateSearch();}});
 registry.getShellPrefs=()=>shell.prefs;
 const adaptive=new AdaptiveRibbon({ribbon,registry,getPrefs:()=>shell.prefs});
 mountCommandTips(registry);
 const makeButton=(id,cls='command',iconOnly=false)=>{const b=document.createElement('button');b.className=cls;return registry.register(id,b,{iconOnly});};
 const showTab=key=>{
  if(!groups.has(key))key=groups.has(lastPermanent)?lastPermanent:'home';
  adaptive.close();
  activeTab=key;if(!key.startsWith('context-')){lastPermanent=key;write(TAB_STORAGE,key);}
  for(const b of tabButtons){const active=b.dataset.ribbon===key;b.classList.toggle('active',active);b.setAttribute('aria-selected',String(active));b.tabIndex=active?0:-1;}
  for(const [id,item] of groups)item.panel.hidden=id!==key;
  ribbon.setAttribute('aria-labelledby','ribbon-tab-'+key);ribbon.scrollLeft=0;registry.refresh();
  adaptive.setGroups(groups.get(key)?.groups??[]);
 };
 function rebuildTabs(force=false){
  const definitions=visibleRibbonTabs(shell.prefs,context),signature=JSON.stringify(definitions);
  if(!force&&signature===tabSignature)return;
  tabSignature=signature;const focused=document.activeElement,restoreFocus=tabs.contains(focused)||ribbon.contains(focused);
  const focusedCommand=focused?.dataset?.command;
  adaptive.close();tabs.replaceChildren();ribbon.replaceChildren();groups.clear();tabButtons.length=0;
  for(const tab of definitions){
   const button=document.createElement('button');button.type='button';button.id='ribbon-tab-'+tab.key;button.dataset.ribbon=tab.key;button.setAttribute('role','tab');button.setAttribute('aria-controls','ribbon');button.textContent=tab.label;
   if(tab.context)button.classList.add('contextual-tab');if(tab.custom)button.classList.add('custom-tab');
   button.onclick=()=>showTab(tab.key);
   button.onkeydown=event=>{const index=tabButtons.indexOf(button),next={ArrowLeft:(index+tabButtons.length-1)%tabButtons.length,ArrowRight:(index+1)%tabButtons.length,Home:0,End:tabButtons.length-1}[event.key];if(next===undefined)return;event.preventDefault();showTab(tabButtons[next].dataset.ribbon);tabButtons[next].focus();};
   tabs.append(button);tabButtons.push(button);
   const panel=document.createElement('div');panel.className='ribbon-tab-content';panel.dataset.tab=tab.key;
   const groupEntries=[];
   for(const [i,[name,ids]] of tab.groups.entries()){
    if(!ids.length)continue;
    const group=document.createElement('div');group.className='ribbon-group';group.dataset.density='full';
    const buttons=document.createElement('div');buttons.className='ribbon-buttons';
    const caption=document.createElement('small');caption.textContent=name;
    const menu=document.createElement('div');menu.className='shell-ribbon-menu';menu.id='ribbon-menu-'+tab.key+'-'+i;menu.setAttribute('popover','auto');menu.setAttribute('role','group');menu.setAttribute('aria-label',name+' commands');
    const trigger=document.createElement('button');trigger.type='button';trigger.className='shell-group-trigger';trigger.setAttribute('popovertarget',menu.id);trigger.setAttribute('aria-label',name+' commands');
    trigger.append(glyph(COMMAND_BY_ID.get(ids[0]).icon),document.createTextNode(name),glyph('chevron'));
    for(const id of ids){buttons.append(makeButton(id));menu.append(makeButton(id,'shell-menu-command'));}
    menu.addEventListener('beforetoggle',e=>{if(e.newState==='open'){
     const rect=trigger.getBoundingClientRect();menu.style.left=Math.max(4,Math.min(rect.left,innerWidth-244))+'px';menu.style.top=rect.bottom+4+'px';
    }});
    menu.addEventListener('toggle',e=>{if(e.newState==='open'){
     const rect=menu.getBoundingClientRect(),anchor=trigger.getBoundingClientRect();menu.style.left=Math.max(4,Math.min(anchor.left,innerWidth-rect.width-4))+'px';menu.style.top=Math.max(4,Math.min(anchor.bottom+4,innerHeight-rect.height-4))+'px';
    }});
    menu.addEventListener('click',e=>{if(e.target.closest('button[data-command]')&&!e.target.closest('button').disabled&&menu.matches(':popover-open'))menu.hidePopover();});
    group.append(buttons,caption,trigger,menu);panel.append(group);groupEntries.push({group,ids,menu,trigger});
   }
   if(!groupEntries.length){const empty=document.createElement('span');empty.className='shell-ribbon-empty';empty.textContent='Add commands in Customize Desktop.';panel.append(empty);}
   ribbon.append(panel);groups.set(tab.key,{panel,groups:groupEntries});
  }
  showTab(activeTab);
  if(restoreFocus){const panel=groups.get(activeTab)?.panel;const command=focusedCommand&&[...(panel?.querySelectorAll('.ribbon-buttons button')??[])].find(b=>b.dataset.command===focusedCommand&&!b.disabled);(command||tabButtons.find(b=>b.dataset.ribbon===activeTab))?.focus({preventScroll:true});}
 }
 rebuildTabs();
 function renderPins(){
  quick.replaceChildren();for(const id of pins)quick.append(makeButton(id,'quick-command',true));registry.refresh();
 }
 function renderPinMenu(){
  pinList.replaceChildren();
  for(const def of COMMANDS.filter(def=>!FIXED_PINS.includes(def.id))){
   const label=document.createElement('label'),input=document.createElement('input');input.type='checkbox';input.checked=pins.includes(def.id);input.disabled=!input.checked&&pins.length>=MAX_PINS;
   input.onchange=()=>{pins=normalizePins(input.checked?[...pins,def.id]:pins.filter(id=>id!==def.id));write(STORAGE,pins);renderPins();renderPinMenu();pinList.querySelector('[data-pin="'+def.id+'"]')?.focus();};
   input.dataset.pin=def.id;label.append(input,document.createTextNode(def.label));pinList.append(label);
  }
 }
 $('quick-access-reset').onclick=()=>{pins=normalizePins(null);write(STORAGE,pins);renderPins();renderPinMenu();};
 pinMenu.addEventListener('beforetoggle',event=>{if(event.newState==='open')renderPinMenu();});
 function closeSearch(){searchPanel.hidden=true;search.setAttribute('aria-expanded','false');search.removeAttribute('aria-activedescendant');}
 function selectResult(index){
  if(!visibleResults.length){search.removeAttribute('aria-activedescendant');return;}
  selected=(index+visibleResults.length)%visibleResults.length;
  for(let i=0;i<visibleResults.length;i++){const b=visibleResults[i];b.classList.toggle('search-current',i===selected);b.setAttribute('aria-selected',String(i===selected));}
  search.setAttribute('aria-activedescendant',visibleResults[selected].id);
  visibleResults[selected].scrollIntoView({block:'nearest'});
 }
 function runSearch(id){if(registry.state(id)?.disabled){registry.report?.('Command is unavailable in the current context.');return;}closeSearch();search.value='';registry.execute(id);if(!document.querySelector('dialog[open]')&&document.activeElement===search)$('viewport')?.focus();}
 function updateSearch(){
  const matches=searchCommands(search.value,COMMANDS.map(def=>({...def,shortcuts:registry.shortcuts(def.id)})));results.replaceChildren();visibleResults=[];
  for(const def of matches.slice(0,30)){
   const state=registry.state(def.id),b=document.createElement('button');b.type='button';b.className='command-search-result';b.id='search-result-'+def.id;b.dataset.command=def.id;
   b.setAttribute('role','option');b.setAttribute('aria-disabled',String(state.disabled));b.tabIndex=-1;b.title=state.title;
   const text=document.createElement('span'),label=document.createElement('strong'),detail=document.createElement('small');label.textContent=state.label;detail.textContent=def.category+' · '+def.description;text.append(label,detail);
   const key=document.createElement('kbd');key.textContent=registry.shortcuts(def.id)[0]??'';b.append(glyph(def.icon),text,key);b.onclick=()=>runSearch(def.id);results.append(b);visibleResults.push(b);
  }
  if(!visibleResults.length){const p=document.createElement('p');p.className='command-search-empty';p.textContent='No matching commands.';results.append(p);}
  searchPanel.hidden=false;search.setAttribute('aria-expanded','true');selected=Math.max(0,visibleResults.findIndex(b=>b.getAttribute('aria-disabled')==='false'));selectResult(selected);
 }
 search.addEventListener('focus',updateSearch);search.addEventListener('input',updateSearch);
 search.addEventListener('keydown',event=>{
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeSearch();$('viewport')?.focus();return;}
  if(event.key==='Tab'){closeSearch();return;}
  if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();if(searchPanel.hidden)updateSearch();else selectResult(selected+(event.key==='ArrowDown'?1:-1));return;}
  if(event.key==='Enter'&&visibleResults.length&&!searchPanel.hidden){event.preventDefault();runSearch(visibleResults[selected].dataset.command);}
 });
 document.addEventListener('pointerdown',event=>{if(!event.target.closest('#command-search-shell'))closeSearch();});
 $('command-search-button').onclick=()=>{search.focus();updateSearch();};
 function refresh(){
  registry.refresh();adaptive.schedule();
  if(!searchPanel.hidden)for(const b of visibleResults){const state=registry.state(b.dataset.command);if(b.getAttribute('aria-disabled')!==String(state.disabled))b.setAttribute('aria-disabled',String(state.disabled));if(b.querySelector('strong').textContent!==state.label)b.querySelector('strong').textContent=state.label;if(b.title!==state.title)b.title=state.title;}
 }
 renderPins();return {refresh,closeSearch,focusSearch:()=>{search.focus();updateSearch();},showTab,
  setContext:value=>{context=value;rebuildTabs();},
  shortcut:(event,ctx,defaultId)=>customizedShortcut(event,ctx,shell.prefs.shortcuts,defaultId)
 };
}
