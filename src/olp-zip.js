// Small, deterministic uncompressed ZIP writer (UTF-8 filenames, CRC32).
const encoder=new TextEncoder();
function crc32(bytes){
 let crc=0xffffffff;
 for(const byte of bytes){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
 return (crc^0xffffffff)>>>0;
}
export function zipFiles(files){
 const chunks=[],directory=[];let offset=0,centralSize=0;
 const record=(size,write)=>{const bytes=new Uint8Array(size);write(new DataView(bytes.buffer));return bytes;};
 for(const [name,text] of Object.entries(files)){
  if(!/^[A-Za-z0-9_.-]+$/.test(name))throw Error('Invalid package filename.');
  const filename=encoder.encode(name),data=encoder.encode(text),crc=crc32(data);
  const local=record(30,v=>{v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0x800,true);v.setUint16(12,33,true);v.setUint32(14,crc,true);v.setUint32(18,data.length,true);v.setUint32(22,data.length,true);v.setUint16(26,filename.length,true);});
  const central=record(46,v=>{v.setUint32(0,0x02014b50,true);v.setUint16(4,20,true);v.setUint16(6,20,true);v.setUint16(8,0x800,true);v.setUint16(14,33,true);v.setUint32(16,crc,true);v.setUint32(20,data.length,true);v.setUint32(24,data.length,true);v.setUint16(28,filename.length,true);v.setUint32(42,offset,true);});
  chunks.push(local,filename,data);directory.push(central,filename);
  offset+=local.length+filename.length+data.length;centralSize+=central.length+filename.length;
 }
 const end=record(22,v=>{v.setUint32(0,0x06054b50,true);const count=directory.length/2;v.setUint16(8,count,true);v.setUint16(10,count,true);v.setUint32(12,centralSize,true);v.setUint32(16,offset,true);});
 const out=new Uint8Array(offset+centralSize+end.length);let cursor=0;
 for(const chunk of [...chunks,...directory,end]){out.set(chunk,cursor);cursor+=chunk.length;}
 return out;
}
