import { StudyStore, loadLegacyStudy, loadPending, savePending, clearPending } from './storage.js';
import { StudySession } from './study-session.js';
import { createBlankStudy, duplicateStudy, upgradeProject, STORAGE_KEY } from './project.js';
const $=id=>document.getElementById(id);
const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const date=value=>value?new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(new Date(value)):'—';
const setting=(key,fallback)=>{try{const value=localStorage.getItem(key);if(value)return value;localStorage.setItem(key,fallback);}catch{}return fallback;};

function choice(dialog){return new Promise(resolve=>{
 const closed=()=>{dialog.removeEventListener('close',closed);resolve(dialog.returnValue||'cancel');};
 dialog.returnValue='';dialog.addEventListener('close',closed);dialog.showModal();
});}

export class Studies {
 get busy(){return this._busy??false;}
 set busy(value){this._busy=value;$('workspace').inert=value;$('welcome-page').inert=value;}
 constructor({getDocument,loadDocument,onView,stop,toast}){
  Object.assign(this,{getDocument,loadDocument,onView,stop,toast});this.store=new StudyStore();this.catalog=[];this.filter='recent';this.busy=false;
  this.session=new StudySession({store:this.store,getDocument,
   onStatus:state=>this.status(state),onError:error=>this.report(error),
   cache:{save:savePending,clear:clearPending},
  });
  for(const id of ['welcome-new','file-new'])$(id).onclick=()=>this.newDialog();
  for(const id of ['open-project','file-open','welcome-button'])$(id).onclick=()=>this.welcome();
  $('welcome-open').onclick=()=>$('study-search').focus();
  for(const id of ['save-project','file-save'])$(id).onclick=()=>this.save();
  $('file-save-as').onclick=()=>this.newDialog(true);
  $('file-close').onclick=()=>this.close();
  $('return-to-study').onclick=()=>this.workspace();
  $('refresh-studies').onclick=()=>this.refresh();
  $('study-search').oninput=()=>this.renderCatalog();
  document.querySelectorAll('[data-study-filter]').forEach(button=>button.onclick=()=>{
   this.filter=button.dataset.studyFilter;
   document.querySelectorAll('[data-study-filter]').forEach(b=>{
    b.classList.toggle('active',b===button);
    b.setAttribute('aria-pressed',String(b===button));
   });
   this.renderCatalog();
  });
  $('study-list').onclick=event=>{
   const row=event.target.closest('[data-study]');if(!row)return;
   if(event.target.closest('[data-favorite]'))this.favorite(row.dataset.study);
   else if(event.target.closest('[data-rename-study]'))this.manageDialog(row.dataset.study,'rename');
   else if(event.target.closest('[data-delete-study]'))this.manageDialog(row.dataset.study,'delete');
   else if(event.target.closest('[data-open-study]'))this.open(row.dataset.study);
  };
  $('study-list').ondblclick=event=>{if(event.target.closest('button'))return;const row=event.target.closest('[data-study]');if(row)this.open(row.dataset.study);};
  $('new-study-form').onsubmit=event=>{event.preventDefault();this.create();};
  $('cancel-new-study').onclick=()=>$('new-study-dialog').close();
  $('new-study-dialog').addEventListener('cancel',event=>{if(this.busy)event.preventDefault();});
  $('manage-study-form').onsubmit=event=>{event.preventDefault();this.manageStudy();};
  $('cancel-manage-study').onclick=()=>$('manage-study-dialog').close();
  $('manage-study-dialog').addEventListener('cancel',event=>{if(this.busy)event.preventDefault();});
  $('recover-legacy').onclick=()=>this.recoverLegacy();
  addEventListener('beforeunload',event=>{if(this.session.dirty){this.session.buffer().catch(()=>{});event.preventDefault();event.returnValue='';}});
  addEventListener('online',()=>{if(this.session.dirty)this.session.writeDraft().catch(error=>this.report(error));if(!$('welcome-page').hidden)this.refresh();});
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'&&this.session.dirty){this.session.buffer().catch(()=>{});this.session.writeDraft().catch(()=>{});}});
  document.addEventListener('keydown',event=>{
   if(!(event.ctrlKey||event.metaKey)||event.altKey||document.querySelector('dialog[open]'))return;
   if(event.key.toLowerCase()==='s'){event.preventDefault();event.shiftKey?this.newDialog(true):this.save();}
   if(event.key.toLowerCase()==='o'){event.preventDefault();this.welcome();}
  });
 }
 markDirty(){this.session.markDirty();}
 status({record,dirty,state,recoverySaved}){
  const labels={welcome:'No Study open',saved:'Saved to database',saving:'Saving…',recovering:'Saving recovery…',dirty:recoverySaved?'Unsaved changes · Recovery saved':'Unsaved changes',offline:'Not saved · Reconnect to save',conflict:'Save conflict · Use Save As'};
  $('save-state').textContent=labels[state]??state;$('save-state').dataset.state=state;
  document.title=record?`${dirty?'* ':''}${this.getDocument().name} · Taelox`:'Taelox';
  $('project-name').disabled=!record;$('project-name').placeholder='No Study open';
  for(const id of ['save-project','file-save','file-save-as','file-close'])$(id).disabled=!record||state==='saving';
  $('return-to-study').hidden=!record;
 }
 report(error){this.toast(error.message,true);}
 async init(){
  this.onView('welcome');this.session.emit();
  await Promise.allSettled([this.refresh(),this.detectLegacy()]);
 }
 workspace(){if(!this.session.record)return;this.onView('workspace');this.session.emit();}
 async welcome(){this.stop();this.onView('welcome');this.session.emit();await this.refresh();$('study-search').focus();}
 async refresh(){
  $('catalog-error').hidden=true;$('catalog-message').hidden=false;$('catalog-message').textContent='Loading Studies…';
  try{this.catalog=await this.store.list();this.renderCatalog();}
  catch(error){$('study-list').innerHTML='';$('catalog-message').hidden=true;$('catalog-error').textContent=error.message;$('catalog-error').hidden=false;}
 }
 renderCatalog(){
  const query=$('study-search').value.trim().toLowerCase();
  let rows=this.catalog.filter(s=>s.name.toLowerCase().includes(query));
  if(this.filter==='favorites')rows=rows.filter(s=>s.favorite);
  if(this.filter==='recent')rows=[...rows].sort((a,b)=>Number(b.favorite)-Number(a.favorite)||new Date(b.last_opened_at??b.updated_at)-new Date(a.last_opened_at??a.updated_at)).slice(0,15);
  $('catalog-message').hidden=rows.length>0;
  $('catalog-message').textContent=query?'No matching Studies.':this.filter==='favorites'?'Star a Study to keep it in Favorites.':'No Studies yet. Create a New Study to begin.';
  $('study-list').innerHTML=rows.map(study=>{
   const name=escape(study.name);
   return `<tr data-study="${escape(study.id)}">
     <td><button class="favorite-button ${study.favorite?'is-favorite':''}" data-favorite aria-label="${study.favorite?'Remove':'Add'} ${name} ${study.favorite?'from':'to'} favorites" aria-pressed="${study.favorite}">${study.favorite?'★':'☆'}</button></td>
     <td><button class="study-name" data-open-study>${name}</button><small class="study-row-details">${study.units} · Revision ${study.revision}${study.has_draft?' · Recovery available':''}</small></td>
     <td>${escape(date(study.updated_at))}</td>
     <td><div class="study-row-actions">
       <button class="open-study-row" data-open-study>Open</button>
       <button class="study-icon-button" data-rename-study title="Rename" aria-label="Rename ${name}"><svg class="icon" aria-hidden="true"><use href="#i-edit"/></svg></button>
       <button class="study-icon-button" data-delete-study title="Delete" aria-label="Delete ${name}"><svg class="icon" aria-hidden="true"><use href="#i-trash"/></svg></button>
     </div></td>
   </tr>`;
  }).join('');
  $('study-total').textContent=`${this.catalog.length} ${this.catalog.length===1?'Study':'Studies'}`;
 }
 manageDialog(id,action){
  if(this.busy)return;
  const study=this.catalog.find(entry=>entry.id===id);
  if(!study)return;
  this.management={study,action};
  const rename=action==='rename', input=$('manage-study-name');
  $('manage-study-title').textContent=rename?'Rename Study':'Delete Study';
  $('manage-study-field').hidden=!rename;
  $('delete-study-description').hidden=rename;
  $('delete-study-name').textContent=study.name;
  $('confirm-manage-study').textContent=rename?'Rename':'Delete Study';
  $('confirm-manage-study').classList.toggle('danger',!rename);
  $('manage-study-error').hidden=true;
  input.required=rename;input.disabled=!rename;input.value=study.name;
  $('manage-study-dialog').showModal();
  if(rename){input.focus();input.select();}
  else $('cancel-manage-study').focus();
 }
 async manageStudy(){
  if(this.busy||!this.management)return;
  const {study,action}=this.management, rename=action==='rename';
  const name=$('manage-study-name').value.trim();
  const confirm=$('confirm-manage-study'), cancel=$('cancel-manage-study');
  const errorBox=$('manage-study-error');
  this.busy=true;confirm.disabled=cancel.disabled=true;errorBox.hidden=true;
  try{
   await this.session.enqueue(async()=>{
    const record=this.session.record;
    if(rename){
     const result=await this.store.rename(study.id,name,study.revision);
     if(record?.id===study.id&&record.revision===study.revision){
      this.session.record=result.study;
      this.getDocument().name=result.study.name;
      $('project-name').value=result.study.name;
      if(this.session.dirty)this.session.markDirty();
      else this.session.emit();
     }
    }else{
     await this.store.deleteStudy(study.id,study.revision);
     if(record?.id===study.id)this.session.cancelTimers();
    }
   });
   if(!rename){
    if(this.session.record?.id===study.id)await this.session.detach();
    await clearPending(study.id).catch(()=>{});
   }
   $('manage-study-dialog').close();
   await this.refresh();
   this.toast(rename?'Study renamed.':'Study deleted.');
   this.busy=false;
   const row=$('study-list').querySelector(`[data-study="${CSS.escape(study.id)}"]`);
   (rename&&row?row.querySelector('[data-rename-study]'):$('study-search')).focus();
  }catch(error){
   if(error.status===409||error.status===404)await this.refresh();
   errorBox.textContent=error.status===409?'The Study changed. Close this dialog and try again with the refreshed list.':error.message;
   errorBox.hidden=false;
  }finally{this.busy=false;confirm.disabled=cancel.disabled=false;}
 }
 async favorite(id){try{const study=this.catalog.find(s=>s.id===id);await this.store.favorite(id,!study.favorite);study.favorite=!study.favorite;this.renderCatalog();}catch(error){this.report(error);}}
 async mayLeave(){
  this.stop();if(!this.session.dirty)return true;
  $('unsaved-study-name').textContent=this.getDocument().name;
  const answer=await choice($('unsaved-dialog'));
  if(answer==='save'){try{await this.session.save();return !this.session.dirty;}catch(error){this.report(error);return false;}}
  if(answer==='discard'){try{await this.session.discard();return true;}catch(error){this.report(error);return false;}}
  return false;
 }
 async save(){
  if(!this.session.record)return;this.stop();
  try{await this.session.save();this.toast('Study saved to the database.');}catch(error){this.report(error);}
 }
 async close(){if(this.busy)return;this.busy=true;try{if(!await this.mayLeave())return;await this.session.detach();await this.welcome();}finally{this.busy=false;}}
 newDialog(copy=false){
  if(this.busy||copy&&!this.session.record)return;
  this.copyMode=copy;this.createKey=crypto.randomUUID();
  $('new-study-title').textContent=copy?'Save Study As':'New Study';
  $('create-study').textContent=copy?'Save As':'Create Study';
  $('new-study-name').value=copy?`${this.getDocument().name.slice(0,59)} copy`:'Untitled Study';
  $('new-study-error').hidden=true;$('new-study-dialog').showModal();$('new-study-name').focus();$('new-study-name').select();
 }
 async create(){
  if(this.busy)return;
  const name=$('new-study-name').value.trim();if(!name){$('new-study-name').focus();return;}
  this.busy=true;$('create-study').disabled=true;$('cancel-new-study').disabled=true;$('new-study-error').hidden=true;
  try{
   // Close the naming dialog while asking about the current unsaved document.
   if(!this.copyMode&&this.session.dirty){$('new-study-dialog').close();if(!await this.mayLeave())return;}
   this.stop();await this.session.queue;
   const document=this.copyMode?duplicateStudy(this.getDocument(),name,this.store.resolveResource):createBlankStudy(name);
   const result=await this.store.create(document,{id:this.createKey});
   if(this.copyMode&&this.session.dirty)await this.session.discard();
   await this.activate(result,result.document);
   $('new-study-dialog').close();this.toast(this.copyMode?'Study saved as a separate database copy.':'New Study created.');
  }catch(error){
   if(!$('new-study-dialog').open)$('new-study-dialog').showModal();
   $('new-study-error').textContent=error.message;$('new-study-error').hidden=false;
  }finally{this.busy=false;$('create-study').disabled=false;$('cancel-new-study').disabled=false;}
 }
 async activate(result,input,{dirty=false,recoveredDraft=null}={}){
  const document=await this.store.hydrate(input);
  this.onView('workspace');
  await this.loadDocument(document);
  this.session.attach(result.study,{dirty,recoveredDraft});
  this.session.emit();
 }
 async open(id){
  if(this.busy)return;
  this.busy=true;$('catalog-error').hidden=true;
  try{
   if(!await this.mayLeave())return;
   await this.session.queue;
   const result=await this.store.get(id),local=await loadPending(id).catch(()=>null);
   let draft=result.draft;
   if(local&&(!draft||new Date(local.updated_at)>new Date(draft.updated_at)))draft=local;
   let input=result.document,dirty=false;
   if(draft){
    const stale=draft.baseRevision!==result.study.revision;
    $('recovery-study-name').textContent=result.study.name;
    $('recovery-details').textContent=`Changes from ${date(draft.updated_at)} are available.${stale?' A newer Study revision exists, so recovery will create a separate Study.':''}`;
    $('recover-draft').textContent=stale?'Recover as New Study':'Recover Changes';
    const answer=await choice($('recovery-dialog'));
    if(answer==='cancel')return;
    if(answer==='recover'){
     if(stale){
      await this.store.loadStudyResources(draft.document);
      const copy=duplicateStudy(draft.document,`${draft.document.name.slice(0,53)} recovered`,this.store.resolveResource);
      const recovered=await this.store.create(copy);await this.activate(recovered,recovered.document);return;
     }
     input=draft.document;dirty=true;
    }
   }
   await this.activate(result,input,{dirty,recoveredDraft:dirty?draft:null});
   this.toast(dirty?'Recovery opened. Save to commit these changes.':'Study opened from the database.');
  }catch(error){this.report(error);}
  finally{this.busy=false;}
 }
 async detectLegacy(){
  if(setting('robotic-simulation.migrated-study',''))return;
  let text;try{text=await loadLegacyStudy()||localStorage.getItem(STORAGE_KEY);}catch{return;}
  if(!text)return;
  try{this.legacy=upgradeProject(typeof text==='string'?JSON.parse(text):text);}
  catch{$('legacy-recovery').hidden=false;$('legacy-description').textContent='A previous browser Study could not be read. Its original data has been retained.';$('recover-legacy').disabled=true;return;}
  $('legacy-description').textContent=`“${this.legacy.name}” is available from the previous version of this app.`;
  $('legacy-recovery').hidden=false;
 }
 async recoverLegacy(){
  if(!this.legacy||this.busy)return;
  this.busy=true;$('recover-legacy').disabled=true;
  try{
   if(!await this.mayLeave())return;
   const id=setting('robotic-simulation.migration-id',crypto.randomUUID());
   const result=await this.store.create(this.legacy,{id,clientKey:`browser-recovery:${id}`});
   await this.activate(result,result.document);
   try{localStorage.setItem('robotic-simulation.migrated-study',result.study.id);}catch{}
   $('legacy-recovery').hidden=true;
   this.toast('Previous Study saved to the database.');
  }catch(error){this.report(error);}finally{this.busy=false;$('recover-legacy').disabled=false;}
 }
}
