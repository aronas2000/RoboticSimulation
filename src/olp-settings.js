// Research profiles identify the intended review target, not a certified controller.
export const OLP_PROFILES=Object.freeze({
 'kss-8.6':{label:'KSS 8.6 (draft)',toolSlots:16,baseSlots:16,ioSlots:1024},
 'kss-8.7':{label:'KSS 8.7 (draft)',toolSlots:16,baseSlots:16,ioSlots:1024},
});
export const defaultOlpSettings=()=>({profile:'kss-8.6',tools:[],bases:[]});
const integer=(value,min,max)=>Number.isInteger(value)&&value>=min&&value<=max;
export function validateOlpSettings(input,frames,hasMechanism=true){
 if(input===undefined)return undefined;
 if(!input||typeof input!=='object'||!hasMechanism||!Object.hasOwn(OLP_PROFILES,input.profile))throw Error('Choose a supported draft KSS profile for a robot.');
 const profile=OLP_PROFILES[input.profile];
 const list=(values,allowed,max)=>{
  if(!Array.isArray(values)||values.length>max)throw Error('Too many controller frame mappings.');
  const ids=new Set(),slots=new Set();
  return values.map(mapping=>{
   if(!mapping||!allowed.includes(mapping.frameId)||!integer(mapping.slot,1,max)||ids.has(mapping.frameId)||slots.has(mapping.slot))throw Error('Controller frame mappings require distinct valid frame IDs and slots.');
   ids.add(mapping.frameId);slots.add(mapping.slot);
   return {frameId:mapping.frameId,slot:mapping.slot};
  });
 };
 return {profile:input.profile,tools:list(input.tools,['default-tool',...(frames?.tools??[]).map(frame=>frame.id)],profile.toolSlots),
  bases:list(input.bases,['robot-base','world',...(frames?.bases??[]).map(frame=>frame.id)],profile.baseSlots)};
}
export function validateOlpLocation(target){
 const input=target.olp;
 if(input===undefined)return {};
 if(!input||typeof input!=='object')throw Error('Invalid location OLP settings.');
 const result={};
 if(input.status!==undefined||input.turn!==undefined){
  if(!integer(input.status,0,7)||!integer(input.turn,0,63))throw Error('Enter both Status (0–7) and Turn (0–63), or leave both blank.');
  result.status=input.status;result.turn=input.turn;
 }
 if(input.approximation!==undefined){
  if(typeof input.approximation!=='number'||!Number.isFinite(input.approximation)||input.approximation<=0||input.approximation>(target.motion==='PTP'?100:1000))throw Error('Approximation must be positive: PTP up to 100%, LIN up to 1000 mm.');
  result.approximation=input.approximation;
 }
 if(input.actions!==undefined){
  if(!Array.isArray(input.actions)||input.actions.length>16)throw Error('Up to 16 post-location I/O instructions are supported.');
  result.actions=input.actions.map(action=>{
   if(!action||!['out','waitIn'].includes(action.kind)||!integer(action.channel,1,1024)||typeof action.value!=='boolean')throw Error('Invalid I/O instruction. Use a channel 1–1024 and a Boolean value.');
   return {kind:action.kind,channel:action.channel,value:action.value};
  });
 }
 return Object.keys(result).length?{olp:result}:{};
}
export function parseOlpActions(text){
 const lines=text.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
 const actions=lines.map((line,index)=>{
  const match=/^(OUT|WAIT IN)\s+(\d+)\s+(TRUE|FALSE)$/i.exec(line);
  if(!match)throw Error('I/O line '+(index+1)+': expected OUT 1 TRUE or WAIT IN 1 FALSE.');
  return {kind:match[1].toUpperCase()==='OUT'?'out':'waitIn',channel:Number(match[2]),value:match[3].toUpperCase()==='TRUE'};
 });
 return validateOlpLocation({motion:'PTP',olp:{actions}}).olp.actions;
}
export const formatOlpActions=actions=>(actions??[]).map(action=>(action.kind==='out'?'OUT':'WAIT IN')+' '+action.channel+' '+(action.value?'TRUE':'FALSE')).join('\n');
