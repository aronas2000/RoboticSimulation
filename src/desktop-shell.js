import {COMMANDS,COMMAND_BY_ID} from './command-catalog.js';
import {SHELL_STORAGE,normalizeShell,MAX_CUSTOM_TABS,MAX_CUSTOM_GROUPS,MAX_GROUP_COMMANDS,canCustomizeShortcut,shortcutOptions,effectiveShortcuts,moveItem,checkName,fitRibbon} from './desktop-shell-model.js';
const $=id=>document.getElementById(id);
const node=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
const option=(value,text)=>new Option(text,value);
function read(){try{return normalizeShell(JSON.parse(localStorage.getItem(SHELL_STORAGE)));}catch{return normalizeShell();}}
export class DesktopShell{
 constructor({onChange,report}){
  this.prefs=read();this.onChange=onChange;this.report=report;this.draft=null;this.tabIndex=0;this.groupIndex=0;this.commandIndex=0;
  $('open-shell-settings').onclick=()=>this.open();
  $('shell-cancel').onclick=()=>$('shell-settings-dialog').close();
  $('shell-reset').onclick=()=>{if(confirm('Reset ribbon and keyboard customization to defaults?')){this.draft=normalizeShell();this.tabIndex=this.groupIndex=this.commandIndex=0;this.render();}};
  $('shell-settings-form').onsubmit=e=>{e.preventDefault();this.apply();};
  $('shell-settings-dialog').addEventListener('close',()=>{this.draft=null;});
  $('shell-adaptive').onchange=e=>{this.draft.adaptive=e.target.checked;};
  $('shell-contextual').onchange=e=>{this.draft.contextual=e.target.checked;};
  $('shell-tab-list').onchange=e=>{this.tabIndex=Number(e.target.value);this.groupIndex=this.commandIndex=0;this.render();};
  $('shell-group-list').onchange=e=>{this.groupIndex=Number(e.target.value);this.commandIndex=0;this.render();};
  $('shell-command-list').onchange=e=>{this.commandIndex=Number(e.target.value);this.renderButtons();};
  for(const type of ['tab','group','command']){
   $('shell-'+type+'-up').onclick=()=>this.move(type,-1);
   $('shell-'+type+'-down').onclick=()=>this.move(type,1);
   $('shell-'+type+'-remove').onclick=()=>this.remove(type);
  }
  $('shell-tab-add').onclick=()=>this.addTab();$('shell-group-add').onclick=()=>this.addGroup();$('shell-command-add').onclick=()=>this.addCommand();
  $('shell-tab-rename').onclick=()=>this.rename('tab');$('shell-group-rename').onclick=()=>this.rename('group');
  $('shell-command-filter').oninput=()=>this.renderAvailable();
  $('shell-command-available').onchange=()=>this.renderButtons();
  $('shell-key-command').onchange=()=>this.renderKeys();
  $('shell-key-apply').onclick=()=>{const id=$('shell-key-command').value,key=$('shell-key-choice').value;if(canCustomizeShortcut(id)&&shortcutOptions(id,this.draft.shortcuts).includes(key)){this.draft.shortcuts[id]=key;this.renderKeys();this.status('Shortcut assigned in draft. Apply to save.');}};
  $('shell-key-reset').onclick=()=>{delete this.draft.shortcuts[$('shell-key-command').value];this.renderKeys();this.status('Default shortcut restored in draft.');};
  $('shell-key-command').replaceChildren(...COMMANDS.filter(d=>canCustomizeShortcut(d.id)).map(d=>option(d.id,d.label)));
 }
 open(){if($('shell-settings-dialog').open)return;this.draft=structuredClone(this.prefs);this.tabIndex=this.groupIndex=this.commandIndex=0;this.status('');this.render();$('shell-settings-dialog').showModal();}
 status(message,error=false){const n=$('shell-settings-status');n.textContent=message;n.classList.toggle('error',error);}
 get tab(){return this.draft?.customTabs[this.tabIndex];}
 get group(){return this.tab?.groups[this.groupIndex];}
 safe(fn){try{fn();this.status('');this.render();}catch(e){this.status(e.message,true);}}
 addTab(){this.safe(()=>{if(this.draft.customTabs.length>=MAX_CUSTOM_TABS)throw Error('Maximum four custom tabs.');const name=checkName($('shell-tab-name').value);this.draft.customTabs.push({key:'custom-'+crypto.randomUUID(),label:name,groups:[{label:'Commands',commands:[]}]});this.tabIndex=this.draft.customTabs.length-1;this.groupIndex=this.commandIndex=0;$('shell-tab-name').value='';});}
 addGroup(){this.safe(()=>{if(!this.tab||this.tab.groups.length>=MAX_CUSTOM_GROUPS)throw Error('Select a tab with room for another group.');this.tab.groups.push({label:checkName($('shell-group-name').value),commands:[]});this.groupIndex=this.tab.groups.length-1;this.commandIndex=0;$('shell-group-name').value='';});}
 addCommand(){this.safe(()=>{const id=$('shell-command-available').value;if(!this.group||!COMMAND_BY_ID.has(id)||this.tab.groups.some(g=>g.commands.includes(id))||this.group.commands.length>=MAX_GROUP_COMMANDS)throw Error('Select an unused command and a group with room.');this.group.commands.push(id);this.commandIndex=this.group.commands.length-1;});}
 rename(type){this.safe(()=>{const target=type==='tab'?this.tab:this.group;if(!target)return;target.label=checkName($('shell-'+type+'-name').value);$('shell-'+type+'-name').value='';});}
 move(type,delta){this.safe(()=>{if(type==='tab'){this.tabIndex=moveItem(this.draft.customTabs,this.tabIndex,delta);}else if(type==='group'&&this.tab){this.groupIndex=moveItem(this.tab.groups,this.groupIndex,delta);}else if(type==='command'&&this.group)this.commandIndex=moveItem(this.group.commands,this.commandIndex,delta);});}
 remove(type){this.safe(()=>{if(type==='tab'&&this.tab){this.draft.customTabs.splice(this.tabIndex,1);this.tabIndex=Math.max(0,this.tabIndex-1);this.groupIndex=this.commandIndex=0;}else if(type==='group'&&this.group){this.tab.groups.splice(this.groupIndex,1);this.groupIndex=Math.max(0,this.groupIndex-1);this.commandIndex=0;}else if(type==='command'&&this.group){this.group.commands.splice(this.commandIndex,1);this.commandIndex=Math.max(0,this.commandIndex-1);}});}
 render(){
  $('shell-adaptive').checked=this.draft.adaptive;$('shell-contextual').checked=this.draft.contextual;
  const tabs=this.draft.customTabs;this.tabIndex=Math.min(this.tabIndex,Math.max(0,tabs.length-1));this.groupIndex=Math.min(this.groupIndex,Math.max(0,(this.tab?.groups.length??0)-1));this.commandIndex=Math.min(this.commandIndex,Math.max(0,(this.group?.commands.length??0)-1));
  $('shell-tab-list').replaceChildren(...tabs.map((t,i)=>option(i,t.label)));$('shell-tab-list').value=String(this.tabIndex);
  $('shell-group-list').replaceChildren(...(this.tab?.groups??[]).map((g,i)=>option(i,g.label)));$('shell-group-list').value=String(this.groupIndex);
  $('shell-command-list').replaceChildren(...(this.group?.commands??[]).map((id,i)=>option(i,COMMAND_BY_ID.get(id).label)));$('shell-command-list').value=String(this.commandIndex);
  this.renderAvailable();this.renderKeys();
 }
 renderAvailable(){
  const q=$('shell-command-filter').value.trim().toLowerCase(),used=new Set(this.tab?.groups.flatMap(g=>g.commands)??[]),select=$('shell-command-available'),previous=select.value;
  select.replaceChildren(...COMMANDS.filter(d=>!used.has(d.id)&&[d.label,d.category,d.id].join(' ').toLowerCase().includes(q)).map(d=>option(d.id,d.label+' · '+d.category)));
  if([...select.options].some(o=>o.value===previous))select.value=previous;
  this.renderButtons();
 }
 renderButtons(){
  const sizes={tab:this.draft.customTabs.length,group:this.tab?.groups.length??0,command:this.group?.commands.length??0};
  for(const type of ['tab','group','command']){const i=this[type+'Index'],n=sizes[type];$('shell-'+type+'-remove').disabled=!n;$('shell-'+type+'-up').disabled=!n||i<=0;$('shell-'+type+'-down').disabled=!n||i>=n-1;if(type!=='command')$('shell-'+type+'-rename').disabled=!n;}
  $('shell-tab-add').disabled=sizes.tab>=MAX_CUSTOM_TABS;$('shell-group-add').disabled=!this.tab||sizes.group>=MAX_CUSTOM_GROUPS;$('shell-command-add').disabled=!this.group||sizes.command>=MAX_GROUP_COMMANDS||!$('shell-command-available').value;
 }
 renderKeys(){
  const id=$('shell-key-command').value,keys=shortcutOptions(id,this.draft.shortcuts),current=effectiveShortcuts(id,this.draft.shortcuts)[0]??'';
  $('shell-key-choice').replaceChildren(...keys.map(k=>option(k,k||'Unassigned')));$('shell-key-choice').value=current;
  $('shell-key-current').textContent='Current: '+(current||'None');$('shell-key-reset').disabled=!Object.hasOwn(this.draft.shortcuts,id);
 }
 apply(){const next=normalizeShell(this.draft);this.prefs=next;try{localStorage.setItem(SHELL_STORAGE,JSON.stringify(next));}catch{this.report?.('Customization applied for this session; browser storage unavailable.');}$('shell-settings-dialog').close();this.onChange?.();}
}
export class AdaptiveRibbon{
 constructor({ribbon,registry,getPrefs}){
  Object.assign(this,{ribbon,registry,getPrefs});this.groups=[];this.key='';this.pending=false;
  new ResizeObserver(()=>this.schedule()).observe(ribbon);
  new MutationObserver(()=>this.schedule()).observe($('workspace'),{attributes:true,attributeFilter:['class']});
 }
 close(){for(const g of this.groups)if(g.menu.matches(':popover-open'))g.menu.hidePopover();}
 setGroups(groups){this.close();this.groups=groups;this.key='';this.schedule();}
 schedule(){if(this.pending)return;this.pending=true;requestAnimationFrame(()=>{this.pending=false;this.fit();});}
 fit(){
  if(!this.ribbon.clientWidth||!this.groups.length)return;
  const prefs=this.getPrefs(),compact=$('workspace').classList.contains('compact-ribbon'),available=Math.max(0,this.ribbon.clientWidth-16);
  const signature=JSON.stringify([available,prefs.adaptive,compact,this.groups.map(g=>g.ids.map(id=>this.registry.state(id)?.label))]);
  if(signature===this.key)return;this.key=signature;
  const focused=document.activeElement,focusGroup=this.groups.find(g=>g.group.contains(focused));
  if(this.groups.some(g=>g.menu.matches(':popover-open')))this.close();
  const widths=this.groups.map(()=>({}));
  for(const mode of ['full','compact','collapsed']){
   for(const g of this.groups)g.group.dataset.density=mode;
   this.groups.forEach((g,i)=>widths[i][mode]=g.group.getBoundingClientRect().width);
  }
  const modes=fitRibbon(widths,available,{adaptive:prefs.adaptive,compact});
  this.groups.forEach((g,i)=>{g.group.dataset.density=modes[i];});
  if(focusGroup){
   if(focusGroup.group.dataset.density==='collapsed'&&focused!==focusGroup.trigger)focusGroup.trigger.focus({preventScroll:true});
   else if(focusGroup.group.dataset.density!=='collapsed'&&focused===focusGroup.trigger)(focusGroup.group.querySelector('.ribbon-buttons button:not(:disabled)')||document.querySelector('#ribbon-tabs [aria-selected=true]'))?.focus({preventScroll:true});
  }
 }
}
// Rich tooltips are non-interactive; browser-native title remains a fallback
// for disabled controls and screen-reader labels.
export function mountCommandTips(registry){
 const tip=$('shell-command-tip');let current=null,timer=null;
 function close(){clearTimeout(timer);timer=null;current=null;tip.hidden=true;}
 function start(target){
  const b=target?.closest?.('[data-command]');if(!b||!b.matches('button')||b.disabled||b===current)return;
  const def=COMMAND_BY_ID.get(b.dataset.command);if(!def)return;close();current=b;
  timer=setTimeout(()=>{if(current!==b||!b.isConnected||b.disabled||document.querySelector('dialog[open]')||b.closest('[popover]')){close();return;}
   const state=registry.state(def.id);if(!state)return close();tip.replaceChildren(node('strong','',state.label),node('span','tip-category',def.category),node('span','',def.description));
   const keys=registry.shortcuts(def.id);if(keys.length)tip.append(node('kbd','',keys.join(' / ')));
   tip.hidden=false;const r=b.getBoundingClientRect(),t=tip.getBoundingClientRect();tip.style.left=Math.max(6,Math.min(r.left,innerWidth-t.width-6))+'px';tip.style.top=Math.max(6,r.bottom+t.height+8<innerHeight?r.bottom+6:r.top-t.height-6)+'px';
  },450);
 }
 document.addEventListener('pointerover',e=>start(e.target));document.addEventListener('pointerout',e=>{if(current&&!current.contains(e.relatedTarget))close();});
 document.addEventListener('focusin',e=>start(e.target));document.addEventListener('focusout',close);document.addEventListener('pointerdown',close);document.addEventListener('keydown',close);document.addEventListener('scroll',close,true);window.addEventListener('resize',close);
 return {close};
}
