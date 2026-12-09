import {execFileSync} from 'node:child_process';
import {copyFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {decoderHashes} from './decoder-integrity.mjs';
const root=resolve(import.meta.dirname,'..');
execFileSync('cargo',['build','--release','--locked','--target','wasm32-unknown-unknown','--lib','--manifest-path','tools/jt-decoder/Cargo.toml'],{cwd:root,stdio:'inherit',env:{...process.env,RUSTFLAGS:'-C link-arg=-zstack-size=4194304 -C link-arg=--max-memory=1073741824'}});
copyFileSync(resolve(root,'tools/jt-decoder/target/wasm32-unknown-unknown/release/robotic_jt_decoder.wasm'),resolve(root,'public/decoders/jt-decoder.wasm'));
writeFileSync(resolve(root,'public/decoders/build.json'),JSON.stringify({upstream:'filestar/ferrojt',revision:'3cf13e72d2199fbf5877b0efcd120e22661c92d3',...decoderHashes(root)},null,2)+'\n');
