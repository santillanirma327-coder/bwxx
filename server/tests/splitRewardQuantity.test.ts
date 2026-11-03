import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {splitRewardQuantity} from '../src/game/services/rewards.ts';
import {ByteWriter,ByteReader,encode,decode} from '../src/net/codec.ts';
const schema=JSON.parse(readFileSync('data/protocol/recv.json','utf8'))['17021'];
for(const [quantity,parts]of [[1,[1]],[2147483647,[2147483647]],[2147483648,[2147483647,1]],[4200000000,[2147483647,2052516353]],[4294967295,[2147483647,2147483647,1]]]as const)test(`native reward quantity ${quantity} encodes every exact signed part`,()=>{
 const rows=splitRewardQuantity(4,quantity),writer=new ByteWriter();encode(schema,{notice_type:1,list:rows},writer);const wire=decode(schema,new ByteReader(writer.toBuffer()));assert.deepEqual(wire.list,parts.map(num=>({base_id:4,num})));assert.equal(wire.list.reduce((sum:number,row:any)=>sum+row.num,0),quantity);
});
test('the exact signed-array reward limit is representable and one unit beyond is refused before allocating rows',()=>{
 const quantity=0x7fffffff*0x7fff,rows=splitRewardQuantity(1,quantity),writer=new ByteWriter();assert.equal(rows.length,32767);encode(schema,{notice_type:1,list:rows},writer);const decoded=decode(schema,new ByteReader(writer.toBuffer())).list;assert.equal(decoded.length,32767);assert.equal(decoded.reduce((sum:number,row:any)=>sum+row.num,0),quantity);assert.throws(()=>splitRewardQuantity(1,quantity+1),RangeError);
});
for(const quantity of [0,-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1,Number.MAX_SAFE_INTEGER])test(`unrepresentable reward quantity ${quantity} is refused`,()=>assert.throws(()=>splitRewardQuantity(4,quantity),RangeError));
for(const base of [0,-1,1.5,2147483648,NaN])test(`invalid native reward item ID ${base} is refused`,()=>assert.throws(()=>splitRewardQuantity(base,1),RangeError));
