self.onmessage = async ({data}) => {
 try {
  const response=await fetch(data.decoderURL);
  if(!response.ok)throw new Error('JT decoder could not be downloaded.');
  const {instance}=await WebAssembly.instantiate(await response.arrayBuffer(),{});
  const api=instance.exports;
  const ptr=api.input_resize(data.buffer.byteLength);
  if(!ptr)throw new Error('JT file exceeds the decoder limit.');
  new Uint8Array(api.memory.buffer,ptr,data.buffer.byteLength).set(new Uint8Array(data.buffer));
  const status=api.convert();
  const output=new Uint8Array(api.memory.buffer,api.result_ptr(),api.result_len()).slice();
  if(status)throw new Error(new TextDecoder().decode(output));
  const metadata=JSON.parse(new TextDecoder().decode(new Uint8Array(api.memory.buffer,api.metadata_ptr(),api.metadata_len())));
  self.postMessage({ok:true,buffer:output.buffer,metadata},[output.buffer]);
 } catch(error) {self.postMessage({ok:false,error:error.message||'JT decoding failed.'});}
};
