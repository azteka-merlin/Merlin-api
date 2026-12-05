import {describe,it,expect} from 'vitest';
import {crc32,deflateRawSync,inflateRawSync} from 'node:zlib';
import {normalizeManifestLuaName} from './manifest-lua-name';

function zip(files: Array<[string,string]>, descriptor=false, comment='') {
 const locals:Buffer[]=[],centrals:Buffer[]=[];let offset=0;
 for(const [filename,text] of files) {
  const name=Buffer.from(filename),data=Buffer.from(text),compressed=deflateRawSync(data),crc=crc32(data);
  const header=Buffer.alloc(30);header.writeUInt32LE(0x04034b50);header.writeUInt16LE(20,4);header.writeUInt16LE(descriptor?8:0,6);header.writeUInt16LE(8,8);
  if(!descriptor){header.writeUInt32LE(crc,14);header.writeUInt32LE(compressed.length,18);header.writeUInt32LE(data.length,22);}header.writeUInt16LE(name.length,26);
  const dd=Buffer.alloc(descriptor?16:0);if(descriptor){dd.writeUInt32LE(0x08074b50);dd.writeUInt32LE(crc,4);dd.writeUInt32LE(compressed.length,8);dd.writeUInt32LE(data.length,12);}
  locals.push(header,name,compressed,dd);
  const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50);central.writeUInt16LE(20,6);central.writeUInt16LE(descriptor?8:0,8);central.writeUInt16LE(8,10);
  central.writeUInt32LE(crc,16);central.writeUInt32LE(compressed.length,20);central.writeUInt32LE(data.length,24);central.writeUInt16LE(name.length,28);central.writeUInt32LE(offset,42);centrals.push(central,name);
  offset+=header.length+name.length+compressed.length+dd.length;
 }
 const cd=Buffer.concat(centrals),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);end.writeUInt32LE(cd.length,12);end.writeUInt32LE(offset,16);end.writeUInt16LE(Buffer.byteLength(comment),20);
 return Buffer.concat([...locals,cd,end,Buffer.from(comment)]);
}
function extract(buffer:Buffer){
 let end=buffer.length-22;while(buffer.readUInt32LE(end)!==0x06054b50)end--;
 let p=buffer.readUInt32LE(end+16);const result:Record<string,{data:string;compressed:Buffer}>={};
 for(let i=0;i<buffer.readUInt16LE(end+10);i++){
  const size=buffer.readUInt32LE(p+20),nameSize=buffer.readUInt16LE(p+28),extra=buffer.readUInt16LE(p+30),comment=buffer.readUInt16LE(p+32),local=buffer.readUInt32LE(p+42);
  const name=buffer.subarray(p+46,p+46+nameSize).toString();expect(buffer.readUInt32LE(local)).toBe(0x04034b50);
  const localNameSize=buffer.readUInt16LE(local+26);expect(buffer.subarray(local+30,local+30+localNameSize).toString()).toBe(name);
  const start=local+30+localNameSize+buffer.readUInt16LE(local+28),compressed=buffer.subarray(start,start+size),data=inflateRawSync(compressed);
  expect(crc32(data)).toBe(buffer.readUInt32LE(p+16));result[name]={data:data.toString(),compressed};p+=46+nameSize+extra+comment;
 }return result;
}
async function normalize(bytes:Buffer){return Buffer.from(await new Response(normalizeManifestLuaName(bytes,'3240220')).arrayBuffer());}
describe('manifest Lua filename normalization',()=>{
 it.each([false,true])('renames the suffixed primary Lua and preserves compressed bytes, manifests and other appids (descriptor=%s)',async descriptor=>{
  const input=zip([['folder/3240220_24129078.lua','addappid(3240220)'],['3240221.lua','addappid(3240221)'],['3240220_999.manifest','manifest bytes']],descriptor,'archive comment');
  const before=extract(input),output=extract(await normalize(input));
  expect(Object.keys(output)).toEqual(['folder/3240220.lua','3240221.lua','3240220_999.manifest']);
  expect(output['folder/3240220.lua']).toEqual(before['folder/3240220_24129078.lua']);
  expect(output['3240221.lua']).toEqual(before['3240221.lua']);expect(output['3240220_999.manifest']).toEqual(before['3240220_999.manifest']);
 });
 it('accepts an arbitrary sole Lua and leaves a canonical package byte-identical',async()=>{
  expect(extract(await normalize(zip([['game.lua','addappid(3240220)']])) )['3240220.lua']!.data).toBe('addappid(3240220)');
  const input=zip([['3240220.lua','save']]);expect(await normalize(input)).toEqual(input);
 });
 it('rejects conflicting primary Luas, another numeric appid, ambiguous names and truncated ZIPs',()=>{
  for(const files of [[['3240220.lua','a'],['3240220_1.lua','b']],[['999.lua','x']],[['a.lua','a'],['b.lua','b']]] as Array<Array<[string,string]>>) expect(()=>normalizeManifestLuaName(zip(files),'3240220')).toThrow();
  expect(()=>normalizeManifestLuaName(new Uint8Array([80,75,3,4]),'3240220')).toThrow();
 });
 it('preserves packages without Lua files',async()=>{
  const input=zip([['1_2.manifest','payload']]);expect(await normalize(input)).toEqual(input);
 });
});
