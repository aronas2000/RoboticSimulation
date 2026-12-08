import { validateDefinition } from './models.js';
const block=(xml,key)=>xml.match(new RegExp(`<${key}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${key}>`))?.[1]??'';
const number=(xml,key,fallback)=>{const value=block(xml,key).trim();if(!value&&fallback!==undefined)return fallback;const n=Number(value);if(!value||!Number.isFinite(n))throw new Error(`Missing or invalid joint field: ${key}.`);return n;};
const point=xml=>['x','y','z'].map(k=>number(xml,k));
export function extractJointMetadata(metadata,name='Imported mechanism') {
 const properties=metadata?.properties??[];
 const buffers=properties.map(p=>p?.properties?.TxKinModelingBuffer).filter(Boolean);
 const devices=[];
 for(const buffer of buffers) {
  if(buffer.length>1_000_000)throw new Error('Kinematics metadata is too large.');
  const xml=buffer.slice(buffer.indexOf('<devices'));
  for(const match of xml.matchAll(/<device(?:\s[^>]*)?>([\s\S]*?)<\/device>/g)) {
   const body=match[1],raw=[...block(body,'joints').matchAll(/<joint\s+key=["']([^"']+)["'][^>]*>([\s\S]*?)<\/joint>/g)];
   if(!raw.length)continue;
   if(raw.length>12)throw new Error('This research build supports at most 12 joints per device.');
   const home=[...block(body,'homePose').matchAll(/<value>([^<]+)<\/value>/g)].map(m=>Number(m[1]));
   const joints=raw.map(([all,key,j],i)=>{
    const type=number(j,'jointType');if(![0,1].includes(type))throw new Error('This JT uses a joint type not supported by this build.');
    if(block(j,'function').trim())throw new Error('This JT has functional joint dependencies. Import its geometry and define an independent mechanism first.');
    const a=point(block(j,'axis1')),b=point(block(j,'axis2'));
    const revolute=type===0,factor=revolute?180/Math.PI:1;
    return {name:`J${i+1}`,label:`Joint ${key}`,key,parentLink:block(j,'parentLink'),childLink:block(j,'childLink'),type:revolute?'revolute':'prismatic',axis:b.map((v,k)=>v-a[k]),offset:a.map(v=>v/1000),min:number(block(j,'jointRange'),'lowLimit',-Math.PI)*factor,max:number(block(j,'jointRange'),'highLimit',Math.PI)*factor,velocity:number(j,'maxSpeed',1)*factor,home:(home[i]??0)*factor,locked:block(j,'locked')==='true',parent:-1};
   });
   const ordered=[],remaining=[...joints];
   while(remaining.length) {
    const available=remaining.findIndex(j=>!joints.some(p=>p.childLink===j.parentLink)||ordered.some(p=>p.childLink===j.parentLink));
    if(available<0)throw new Error('Closed-loop kinematic devices need a constraint solver and cannot be activated yet.');
    const j=remaining.splice(available,1)[0];j.parent=ordered.findIndex(p=>p.childLink===j.parentLink);ordered.push(j);
   }
   const last=ordered.at(-1);
   devices.push(validateDefinition({id:'jt-mechanism',name,source:'JT TxKinModelingBuffer; link binding and reference/tool pose require review',space:true,home:ordered.map(j=>j.home),joints:ordered,flangeOffset:[...last.offset],flangeABC:[0,90,0],flangeParent:ordered.length-1,rootLink:ordered[0].parentLink,needsReview:true}));
  }
 }
 return devices;
}
