import { KR60HA, definition, validateDefinition } from './models.js';
import { extractJointMetadata } from './jt-kinematics.js';
const $=id=>document.getElementById(id);
const escape=text=>String(text).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
export class KinematicsEditor {
 constructor({getProject,getViewport,onApply,download}) {
  Object.assign(this,{getProject,getViewport,onApply,download});
  $('close-kinematics').onclick=()=>$('kinematics-dialog').close();
  $('kin-source').onchange=()=>{const source=this.sources[Number($('kin-source').value)];this.model=structuredClone(source.model);if(source.assetId)$('kin-asset').value=source.assetId;this.render();};
  $('kin-asset').onchange=()=>{this.capture();this.render();};
  $('kin-add').onclick=()=>{
   this.capture();if(this.model.joints.length>=12)return;
   const n=this.model.joints.length;this.model.joints.push({name:`J${n+1}`,type:'revolute',parent:n-1,offset:[0,0,0],axis:[0,0,1],min:-180,max:180,velocity:90});this.model.home.push(0);this.model.flangeParent=n;this.model.visual=null;this.render();
  };
  $('kin-remove').onclick=()=>{this.capture();if(this.model.joints.length<=1)return;this.model.joints.pop();this.model.home.pop();this.model.flangeParent=this.model.joints.length-1;this.model.visual=null;this.render();};
  $('kin-apply').onclick=async()=>{
   try{
    this.capture();const model=validateDefinition(this.model);model.name=$('kin-name').value.trim();model.id=model.id==='kuka-kr60-ha'?'kuka-kr60-ha':`device-${crypto.randomUUID()}`;
    const assetId=$('kin-asset').value;
    if(assetId){
     model.assetId=assetId;
     const rows=[...$('kin-joints').rows];
     model.bindings=rows.map((row,joint)=>({joint,path:row.querySelector('[data-field=link]').value,reference:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]}));
     if(model.bindings.some(b=>!b.path))throw new Error('Choose a child component for every moving joint.');
     if(new Set(model.bindings.map(b=>b.path)).size!==model.bindings.length)throw new Error('Each joint needs a distinct child component.');
     model.visual=null;
    }else{delete model.assetId;delete model.bindings;}
    await this.onApply(model);$('kinematics-dialog').close();
   }catch(error){$('kin-error').textContent=error.message;$('kin-error').hidden=false;}
  };
  $('kin-export').onclick=()=>{try{this.capture();this.download('mechanism-definition.json',JSON.stringify(validateDefinition(this.model),null,2),'application/json');}catch(e){$('kin-error').textContent=e.message;$('kin-error').hidden=false;}};
 }
 open(assetId) {
  const project=this.getProject();this.sources=[{name:'Current mechanism',model:definition(project)},{name:'KUKA KR 60 HA — published model',model:KR60HA},{name:'New mechanism — define joints',model:{id:'custom',name:'Custom mechanism',space:true,home:[0],joints:[{name:'J1',type:'revolute',parent:-1,offset:[0,0,0],axis:[0,0,1],min:-180,max:180,velocity:90}],flangeOffset:[0,0,0],flangeABC:[0,0,0],flangeParent:0}}];
  this.sourceNotes=new Map();
  for(const asset of project.geometry){
   if(asset.format!=='jt')continue;
   try{
    const models=extractJointMetadata(asset.metadata,asset.name);
    for(const [i,model] of models.entries())this.sources.push({name:`JT metadata — ${asset.name}${models.length>1?` · Device ${i+1}`:''}`,model,assetId:asset.id});
    if(!models.length)this.sourceNotes.set(asset.id,'This JT contains no supported joint definitions. Define the joints manually or publish static geometry.');
   }catch(error){this.sourceNotes.set(asset.id,error.message);}
  }
  if(project.model==='empty')this.sources=this.sources.filter(source=>source.model.joints.length);
  $('kin-source').innerHTML=this.sources.map((s,i)=>`<option value="${i}">${escape(s.name)}</option>`).join('');
  $('kin-asset').innerHTML='<option value="">Use model graphics / mechanism only</option>'+project.geometry.map(a=>`<option value="${escape(a.id)}">${escape(a.name)}</option>`).join('');
  const selected=assetId
   ? (project.robot?.assetId===assetId?0:this.sources.findIndex(s=>s.assetId===assetId))
   : 0;
  $('kin-source').value=selected>=0?selected:this.sources.findIndex(source=>source.model.id==='custom');
  this.model=structuredClone(this.sources[Number($('kin-source').value)].model);
  $('kin-asset').value=assetId??this.model.assetId??'';
  this.render();$('kinematics-dialog').showModal();
 }
 capture() {
  if(!$('kin-joints').rows.length)return;
  const rows=[...$('kin-joints').rows];
  this.model.name=$('kin-name').value;
  this.model.joints=rows.map((row,i)=>{
   const get=field=>row.querySelector(`[data-field="${field}"]`);
   const num=field=>{const raw=get(field).value;if(!raw.trim())throw new Error(`Enter ${field} for joint ${i+1}.`);return Number(raw);};
   return {...this.model.joints[i],name:get('name').value,type:get('type').value,parent:Number(get('parent').value),offset:['ox','oy','oz'].map(k=>num(k)/1000),axis:['ax','ay','az'].map(num),min:num('min'),max:num('max'),velocity:num('velocity'),locked:get('locked').checked};
  });
  this.model.home=rows.map(row=>Number(row.querySelector('[data-field=home]').value));
  this.model.flangeOffset=['x','y','z'].map(k=>Number($(`flange-${k}`).value)/1000);
  this.model.flangeABC=['a','b','c'].map(k=>Number($(`flange-${k}`).value));
  this.model.flangeParent=this.model.joints.length-1;
  this.model.bindings=rows.map((row,joint)=>({joint,path:row.querySelector('[data-field=link]').value,reference:this.model.bindings?.find(b=>b.joint===joint)?.reference??[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]})).filter(b=>b.path);
 }
 render() {
  $('kin-name').value=this.model.name;$('kin-error').hidden=true;
  $('kin-source-note').textContent=this.sourceNotes.get($('kin-asset').value)??this.model.source??'User-defined mechanism';
  $('kin-axis-note').textContent=this.model.space?'Origins: fixed device reference frame (mm)':'Origins: parent joint frame (mm)';
  const entry=this.getViewport()?.assets.get($('kin-asset').value);
  const nodes=entry?.nodes.filter(n=>n.object.name||n.object.isMesh)??[];
  const nodeOptions=(selected)=>'<option value="">Choose component…</option>'+nodes.map(n=>`<option value="${n.path}"${n.path===selected?' selected':''}>${escape(n.name)} [${n.path}]</option>`).join('');
  const input=(field,value)=>`<input data-field="${field}" aria-label="${field}" ${field==='name'?'':'type="number" step="any"'} value="${escape(Number.isFinite(value)?+value.toFixed(6):value)}">`;
  $('kin-joints').innerHTML=this.model.joints.map((j,i)=>{
   const current=this.model.bindings?.find(b=>b.joint===i)?.path;
   const inferred=nodes.find(n=>new RegExp(`^k${i+2}(?:[._ ]?asm)?$`,'i').test(n.object.name))?.path;
   const cells=[input('name',j.name),`<select data-field="type"><option value="revolute"${j.type==='revolute'?' selected':''}>Revolute</option><option value="prismatic"${j.type==='prismatic'?' selected':''}>Prismatic</option></select>`,`<select data-field="parent"><option value="-1">Base</option>${this.model.joints.slice(0,i).map((p,k)=>`<option value="${k}"${(j.parent??i-1)===k?' selected':''}>${escape(p.name)}</option>`).join('')}</select>`,`<select data-field="link">${nodeOptions(current??inferred)}</select>`,...j.offset.map((v,k)=>input(['ox','oy','oz'][k],v*1000)),...j.axis.map((v,k)=>input(['ax','ay','az'][k],v)),input('min',j.min),input('max',j.max),input('home',this.model.home[i]),input('velocity',j.velocity),`<input type="checkbox" data-field="locked"${j.locked?' checked':''}>`];
   return `<tr>${cells.map(c=>`<td>${c}</td>`).join('')}</tr>`;
  }).join('');
  const pose=[...(this.model.flangeOffset??[0,0,0]).map(v=>v*1000),...(this.model.flangeABC??[0,0,0])];
  $('kin-flange').innerHTML=['x','y','z','a','b','c'].map((key,i)=>`<label>${key.toUpperCase()}<input id="flange-${key}" type="number" step="any" value="${+pose[i].toFixed(6)}"></label>`).join('');
 }
}
