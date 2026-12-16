import './mcmaster-dialog.css';
import {cadFormat, partNumberFromInput, mcmasterProductUrl, mcmasterSearchUrl, MAX_MCMASTER_CAD_BYTES} from './mcmaster.js';

const byId=id=>document.getElementById(id);
export class McMasterDialog {
 constructor(store){
  this.store=store;this.parts=[];this.current=null;this.file=null;this.busy=false;
  const button=document.createElement('button');
  button.id='import-from-mcmaster';button.type='button';button.className='button';
  button.textContent='McMaster-Carr';button.title='Search McMaster-Carr and organize downloaded CAD in Global Libraries';
  byId('import-library-jt').after(button);
  button.onclick=()=>this.open();
  const dialog=document.createElement('dialog');
  dialog.id='mcmaster-dialog';dialog.className='study-dialog';
  dialog.setAttribute('aria-labelledby','mcmaster-title');
  dialog.innerHTML=`
   <div class="dialog-heading"><h2 id="mcmaster-title">McMaster-Carr CAD Library</h2>
    <button type="button" id="mcmaster-close" aria-label="Close">×</button></div>
   <div class="mcmaster-grid">
    <section class="mcmaster-side" aria-label="Saved supplier parts">
     <form id="mcmaster-search-form"><label>Search McMaster-Carr
      <span class="mcmaster-search-row"><input id="mcmaster-search" type="search" maxlength="120" placeholder="Part number or search terms" required>
       <button class="button" type="submit">Search site ↗</button></span></label></form>
     <p class="mcmaster-note">Search opens McMaster-Carr in a new tab. Download its CAD file there, then return to import. No scraping or account credentials are required.</p>
     <label>Filter saved parts<input id="mcmaster-filter" type="search" placeholder="Part number or name"></label>
     <div id="mcmaster-results" class="mcmaster-results" role="group" aria-label="Saved McMaster-Carr parts"></div>
     <p id="mcmaster-empty" class="mcmaster-note" hidden>No saved McMaster-Carr parts yet.</p>
    </section>
    <section class="mcmaster-fields" aria-label="Import and organize CAD">
     <div class="mcmaster-actions"><button type="button" id="mcmaster-new" class="button">New import</button>
      <button type="button" id="mcmaster-open-part" class="button" hidden>Open product page ↗</button></div>
     <label>McMaster part number or product URL<input id="mcmaster-number" maxlength="180" placeholder="e.g. 91251A537"></label>
     <label>Library name<input id="mcmaster-name" maxlength="120" placeholder="e.g. Socket head cap screw"></label>
     <label>Collection / folder<select id="mcmaster-collection"></select></label>
     <div class="mcmaster-actions"><button id="mcmaster-new-folder" type="button" class="button">New folder in selection</button></div>
     <label>Notes<textarea id="mcmaster-notes" rows="2" maxlength="300" placeholder="Size, material, intended use"></textarea></label>
     <label id="mcmaster-upload-label">Original CAD file (.step, .stp, .x_t, .sldprt, .stl, .jt, .iges)
      <input id="mcmaster-file" type="file" accept=".step,.stp,.x_t,.x_b,.sldprt,.stl,.jt,.iges,.igs"></label>
     <p id="mcmaster-cad-name" class="mcmaster-note">CAD will be stored privately in your Taelox library. STEP is preserved as native CAD; it is not yet converted into display geometry for Study insertion.</p>
     <p id="mcmaster-error" class="mcmaster-error" role="alert" hidden></p>
     <div class="mcmaster-actions">
      <button id="mcmaster-save" type="button" class="primary">Import CAD to library</button>
      <button id="mcmaster-download" type="button" class="button" hidden>Download original CAD</button>
      <button id="mcmaster-delete" type="button" class="button" hidden>Remove from library</button>
     </div>
    </section>
   </div>`;
  document.body.append(dialog);this.dialog=dialog;
  byId('mcmaster-close').onclick=()=>dialog.close();
  byId('mcmaster-search-form').onsubmit=event=>{
   event.preventDefault();
   try{window.open(mcmasterSearchUrl(byId('mcmaster-search').value),'_blank','noopener,noreferrer');}
   catch(error){this.error(error);}
  };
  byId('mcmaster-filter').oninput=()=>this.renderParts();
  byId('mcmaster-new').onclick=()=>this.select(null);
  byId('mcmaster-file').onchange=()=>{
   this.file=byId('mcmaster-file').files[0]??null;
   if(this.file){
    try{
     cadFormat(this.file.name);
     if(!byId('mcmaster-name').value.trim())byId('mcmaster-name').value=this.file.name.replace(/\.[^.]+$/,'').slice(0,120);
     if(!byId('mcmaster-number').value.trim()){
      const candidate=this.file.name.match(/\b\d+[A-Z]+\d+\b/i)?.[0];
      if(candidate)byId('mcmaster-number').value=candidate;
     }
    }catch(error){this.error(error);}
   }
   this.renderFile();
  };
  byId('mcmaster-save').onclick=()=>this.execute(async()=>{
   const fields={
    partNumber:byId('mcmaster-number').value,
    name:byId('mcmaster-name').value.trim(),
    collectionId:byId('mcmaster-collection').value||null,
    notes:byId('mcmaster-notes').value.trim(),
   };
   if(!this.current){
    fields.partNumber=partNumberFromInput(fields.partNumber);
    if(!this.file)throw new Error('Download a CAD model from McMaster-Carr and select the file.');
    const {hash}=await this.store.uploadMcMasterCad(this.file);
    fields.assetHash=hash;fields.filename=this.file.name;
    const part=await this.store.createMcMasterPart(fields);
    await this.refresh(part.id);
   }else{
    await this.store.updateMcMasterPart(this.current.id,fields);
    await this.refresh(this.current.id);
   }
  });
  byId('mcmaster-download').onclick=()=>{if(this.current)window.open('/api/mcmaster/parts/'+this.current.id+'/file','_blank','noopener');};
  byId('mcmaster-open-part').onclick=()=>{if(this.current)window.open(mcmasterProductUrl(this.current.partNumber),'_blank','noopener,noreferrer');};
  byId('mcmaster-delete').onclick=()=>{
   const part=this.current;
   if(part && window.confirm('Remove '+part.partNumber+' from your Global Libraries?'))this.execute(async()=>{
    await this.store.deleteMcMasterPart(part.id);await this.refresh();
   });
  };
  byId('mcmaster-new-folder').onclick=()=>this.execute(async()=>{
   const parentId=byId('mcmaster-collection').value||undefined;
   const name=window.prompt('New folder name', 'McMaster Parts');
   if(!name?.trim())return;
   const folder=await this.store.saveLibraryCollection(name.trim(),{parentId});
   await this.loadCollections(folder.id);
  });
 }
 async open(){
  this.dialog.showModal();this.select(null);
  await this.execute(()=>this.refresh());
 }
 async loadCollections(selected){
  const {collections}=await this.store.libraryCatalog();
  const byIdMap=new Map(collections.map(row=>[row.id,row]));
  const path=row=>{
   const names=[],seen=new Set();
   while(row&&!seen.has(row.id)){names.unshift(row.name);seen.add(row.id);row=byIdMap.get(row.parentId);}
   return names.join(' / ');
  };
  const entries=[...collections].sort((a,b)=>path(a).localeCompare(path(b)));
  const choice=selected??byId('mcmaster-collection').value;
  byId('mcmaster-collection').replaceChildren(new Option('Unsorted', ''),...entries.map(row=>new Option(path(row),row.id)));
  byId('mcmaster-collection').value=entries.some(row=>row.id===choice)?choice:'';
 }
 async refresh(selectId){
  await this.loadCollections();
  const {parts}=await this.store.listMcMasterParts();this.parts=parts;
  this.select(parts.find(item=>item.id===selectId)??null);
  this.renderParts();
 }
 renderParts(){
  const parent=byId('mcmaster-results'),q=byId('mcmaster-filter').value.toLowerCase().trim();
  const filtered=this.parts.filter(part=>(part.partNumber+' '+part.name).toLowerCase().includes(q));
  parent.replaceChildren(...filtered.map(part=>{
   const button=document.createElement('button');button.type='button';
   button.setAttribute('aria-pressed',String(this.current?.id===part.id));
   button.textContent=part.name;
   const detail=document.createElement('small');detail.textContent=part.partNumber+' · '+part.format.toUpperCase();
   button.append(detail);button.onclick=()=>this.select(part);
   return button;
  }));
  byId('mcmaster-empty').hidden=Boolean(filtered.length);
 }
 select(part){
  this.current=part;this.file=null;byId('mcmaster-file').value='';
  byId('mcmaster-number').value=part?.partNumber??'';
  byId('mcmaster-name').value=part?.name??'';
  byId('mcmaster-notes').value=part?.notes??'';
  byId('mcmaster-collection').value=part?.collectionId??'';
  byId('mcmaster-number').readOnly=Boolean(part);
  byId('mcmaster-upload-label').hidden=Boolean(part);
  byId('mcmaster-save').textContent=part?'Save changes':'Import CAD to library';
  byId('mcmaster-download').hidden=!part;
  byId('mcmaster-delete').hidden=!part;
  byId('mcmaster-open-part').hidden=!part;
  byId('mcmaster-error').hidden=true;
  this.renderFile();this.renderParts();
 }
 renderFile(){
  byId('mcmaster-cad-name').textContent=this.current?
   this.current.filename+' · '+(this.current.assetBytes/1024/1024).toFixed(2)+' MB · Original model saved privately. STEP/Parasolid are not yet converted to Taelox display meshes.':
   this.file?this.file.name+' · '+(this.file.size/1024/1024).toFixed(2)+' MB':
   'Download the CAD model on McMaster-Carr, then upload it here. Native CAD is preserved; Study insertion needs a display-mesh conversion.';
 }
 error(error){byId('mcmaster-error').textContent=error?.message??String(error);byId('mcmaster-error').hidden=false;}
 async execute(fn){
  if(this.busy)return;this.busy=true;byId('mcmaster-save').disabled=true;byId('mcmaster-error').hidden=true;
  try{await fn();}catch(error){this.error(error);}
  finally{this.busy=false;byId('mcmaster-save').disabled=false;}
 }
}
