import {createHash} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {resolve,relative} from 'node:path';
export function decoderHashes(root) {
 const directory=resolve(root,'tools/jt-decoder');
 const files=[];
 const walk=path=>{for(const entry of readdirSync(path,{withFileTypes:true})){if(entry.name==='target')continue;const full=resolve(path,entry.name);entry.isDirectory()?walk(full):files.push(full);}};walk(directory);
 const source=createHash('sha256');for(const path of files.sort()){source.update(relative(directory,path).replaceAll('\\','/'));source.update(readFileSync(path));}
 return {source_sha256:source.digest('hex'),wasm_sha256:createHash('sha256').update(readFileSync(resolve(root,'public/decoders/jt-decoder.wasm'))).digest('hex')};
}
