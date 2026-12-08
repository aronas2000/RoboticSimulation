import { Group, Mesh, MeshStandardMaterial, DoubleSide, Box3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
export const MAX_ASSET_BYTES=100*1024*1024;
export function toBase64(buffer) {
 const bytes=new Uint8Array(buffer);let s='';
 for(let i=0;i<bytes.length;i+=32768)s+=String.fromCharCode(...bytes.subarray(i,i+32768));
 return btoa(s);
}
export function fromBase64(value) {const text=atob(value);return Uint8Array.from(text,c=>c.charCodeAt(0)).buffer;}
export async function parseGLB(buffer) {
 const gltf=await new GLTFLoader().parseAsync(buffer,'');
 gltf.scene.traverse(object=>{if(object.isMesh){object.castShadow=true;object.receiveShadow=true;if(!object.geometry.getAttribute('normal'))object.geometry.computeVertexNormals();}});
 return gltf.scene;
}
export async function decodeJT(buffer) {
 if(buffer.byteLength>MAX_ASSET_BYTES)throw new Error('JT files are limited to 100 MB in this build.');
 const banner=new TextDecoder().decode(buffer.slice(0,80));
 if(!/^Version\s+\d+\.\d+/.test(banner))throw new Error('The selected file does not contain a JT header.');
 return new Promise((resolve,reject)=>{
  const worker=new Worker(new URL('./jt-worker.js',import.meta.url),{type:'module'});
  const finish=()=>{clearTimeout(timer);worker.terminate();};
  const timer=setTimeout(()=>{finish();reject(new Error('JT import exceeded 60 seconds. Try a smaller tessellated export.'));},60000);
  worker.onmessage=({data})=>{finish();data.ok?resolve(data):reject(new Error(data.error));};
  worker.onerror=event=>{finish();reject(new Error(event.message||'The JT decoder stopped. This file may exceed browser memory or use an unsupported codec.'));};
  worker.postMessage({buffer,decoderURL:new URL('decoders/jt-decoder.wasm',document.baseURI).href},[buffer]);
 });
}
export async function importGeometry(file) {
 if(file.size>MAX_ASSET_BYTES)throw new Error('Geometry files must be smaller than 100 MB.');
 const extension=file.name.split('.').at(-1).toLowerCase();let buffer=await file.arrayBuffer(),metadata=null;
 if(extension==='jt') {const decoded=await decodeJT(buffer);buffer=decoded.buffer;metadata=decoded.metadata;}
 else if(extension==='stl') {
  const geometry=new STLLoader().parse(buffer);geometry.computeVertexNormals();
  const mesh=new Mesh(geometry,new MeshStandardMaterial({color:'#bbc7d0',roughness:.65,side:DoubleSide}));
  const scene=new Group();scene.add(mesh);
  buffer=await new GLTFExporter().parseAsync(scene,{binary:true,onlyVisible:false});
  geometry.dispose();mesh.material.dispose();
 } else if(extension!=='glb')throw new Error('Supported geometry formats are JT, GLB and STL.');
 const scene=await parseGLB(buffer);const box=new Box3().setFromObject(scene);
 if(box.isEmpty())throw new Error('No renderable geometry was found.');
 let triangles=0;scene.traverse(o=>{if(o.isMesh)triangles+=(o.geometry.index?.count??o.geometry.attributes.position.count)/3;});
 if(triangles>5_000_000)throw new Error('The model exceeds the 5 million triangle limit.');
 const asset={id:crypto.randomUUID(),name:file.name,format:extension,units:extension==='glb'?'m':'mm',upAxis:extension==='glb'?'Y':'Z',position:[0,0,0],rotation:[0,0,0],visible:true,hiddenNodes:[],base64:toBase64(buffer),metadata,triangles};
 return {asset,scene};
}
export function listNodes(root) {
 const result=[];
 const visit=(node,path,parent)=>{
  result.push({path,parent,name:node.name||node.userData?.properties?.['Name::']||node.userData?.jtClass|| (node.isMesh?'Geometry':'Group'),object:node,mesh:node.isMesh,children:node.children.length});
  node.children.forEach((child,i)=>visit(child,`${path}/${i}`,path));
 };
 visit(root,'0',null);return result;
}
