import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {BagModule} from '../src/game/modules/bag.ts';
import {addItem,countItem} from '../src/game/services/item.ts';
import {resourceLabelOfItem,labelToAttr} from '../src/game/services/attrs.ts';
import {ByteReader,ByteWriter,encode,decode} from '../src/net/codec.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
const data=new GameData('data/config'),INT=0x7fffffff,MAX=0xffffffff,recv=JSON.parse(readFileSync('data/protocol/recv.json','utf8'));
const direct=Object.entries(data.sheet<any>('item_data','get_data')).filter(([,r])=>r.group===10&&r.effect&&typeof r.effect==='object'&&Object.keys(r.effect).every(k=>['coin','gold'].includes(k))).map(([id,r])=>{const [label,gain]=Object.entries(r.effect)[0];return{box:Number(id),selected:label==='coin'?4:2,label,gain:Number(gain)}});
const fixed=Object.entries(data.sheet<any>('item_gift_data','@1')).flatMap(([id,r])=>{const cfg=data.record<any>('item_data','get_data',id),rules=Object.values<any>(r.rule??{});if(!cfg||r.num!==rules.length||rules.length!==1)return[];const o=rules[0],label=resourceLabelOfItem(o.base_id);return label?[{box:Number(id),selected:o.base_id,label,gain:o.num}]:[]});
const options=[...direct,...fixed],large=options.filter(o=>Math.floor(INT/o.gain)+1<=INT);assert.equal(direct.length,13);assert.equal(fixed.length,6);assert.equal(large.length,18);

for(const o of large)test(`original ordinary ${o.box} first legal large batch grants exactly and can retry at the final uint32 limit`,t=>{
 const quantity=Math.floor(INT/o.gain)+1,amount=o.gain*quantity,f=fixture(t,o.box,quantity*3),attr=labelToAttr(o.label)!;
 f.p.set('unrelated',{pending:83});f.call(quantity);f.success();assert.equal(f.balance(attr),amount);assert.equal(countItem(f.p,o.box),quantity*2);assert.equal(countItem(f.p,o.selected),0);assert.deepEqual(f.wire(17021).list,[{base_id:o.selected,num:INT},{base_id:o.selected,num:amount-INT}]);f.sameCold();
 f.setBalance(attr,MAX-amount+1);const before=f.snap();f.call(quantity);f.failed();assert.deepEqual(f.snap(),before);
 f.setBalance(attr,MAX-amount);f.call(quantity);f.success();assert.equal(f.balance(attr),MAX);assert.equal(countItem(f.p,o.box),quantity);f.sameCold();const full=f.snap();f.call(quantity);f.failed();assert.deepEqual(f.snap(),full);
});
for(const o of options)test(`original ordinary ${o.box} largest legal source batch encodes every original unit and cannot replay`,t=>{
 const quantity=Math.min(INT,Math.floor(MAX/o.gain)),amount=quantity*o.gain,attr=labelToAttr(o.label)!,f=fixture(t,o.box,quantity);f.call(quantity);f.success();assert.equal(f.balance(attr),amount);assert.equal(countItem(f.p,o.box),0);assert.equal(f.wire(12011)[o.label],amount);const rows=f.wire(17021).list;assert.ok(rows.every((r:any)=>r.base_id===o.selected&&r.num>0&&r.num<=INT));assert.equal(rows.reduce((n:number,r:any)=>n+r.num,0),amount);f.sameCold();const before=f.snap();f.call(quantity);f.failed();assert.deepEqual(f.snap(),before);
});
for(const [box,quantity]of [[1100030027,1074],[1100030027,2000],[1100040009,214749],[2000062,21475],[2000065,4295]])test(`large ordinary ${box}/${quantity} partial SQL failure keeps every source, pending module and notification for an exact retry`,t=>{
 const f=fixture(t,box,quantity),save=f.repo.saveModule.bind(f.repo);f.p.set('unrelated',{pending:89});let writes=0;f.repo.saveModule=(...args)=>{save(...args);if(++writes===2)throw Error('ordinary-large-partial-sql')};const before=f.snap();f.call(quantity);f.failed();assert.ok(writes>=2);assert.deepEqual(f.snap(),before);f.repo.saveModule=save;f.call(quantity);f.success();assert.equal(countItem(f.p,box),0);f.sameCold();
});
for(const quantity of [0,-1,1.5,2147483648,Infinity,NaN])test(`ordinary large use retains the native count bound for ${quantity}`,t=>{const f=fixture(t,1100030027,INT),before=f.snap();f.call(quantity);f.failed();assert.deepEqual(f.snap(),before)});
test('large ordinary resource use cannot consume more than the exact source instance',t=>{const f=fixture(t,1100030027,1073),before=f.snap();f.call(1074);f.failed();assert.deepEqual(f.snap(),before)});
test('ordinary resource totals above uint32 keep every original pack and unrelated pending state',t=>{const f=fixture(t,1100030027,2148);f.p.set('unrelated',{pending:97});const before=f.snap();f.call(2148);f.failed();assert.deepEqual(f.snap(),before)});
for(const bind of [0,1])test(`separate resource reward rows with bind ${bind} grant all three billion units with safe native rows`,t=>{
 const f=fixture(t,2000065,1);f.overrideGift([{base_id:4,num:1500000000,bind:0},{base_id:4,num:1500000000,bind}]);f.call(1);f.success();assert.equal(f.balance(-2),3000000000);const rows=f.wire(17021).list;assert.equal(rows.reduce((n:number,r:any)=>n+r.num,0),3000000000);assert.ok(rows.every((r:any)=>r.num<=INT));f.sameCold();
});
test('an exact uint32 direct effect is displayed in three complete signed rows',t=>{
 const f=fixture(t,1100030027,3);f.overrideDirect('1431655765');f.call(3);f.success();assert.equal(f.balance(-2),MAX);assert.deepEqual(f.wire(17021).list,[{base_id:4,num:INT},{base_id:4,num:INT},{base_id:4,num:1}]);f.sameCold();
});
test('a mixed fixed gift cannot grant a large resource while overflowing a physical reward',t=>{
 const f=fixture(t,2000065,2);f.overrideGift([{base_id:4,num:1500000000,bind:1},{base_id:1000100,num:1073741824,bind:1}]);const before=f.snap();f.call(2);f.failed();assert.deepEqual(f.snap(),before);
});
test('a mixed fixed gift preserves its complete ordinary physical reward beside a large resource',t=>{
 const f=fixture(t,2000065,2);f.overrideGift([{base_id:4,num:1500000000,bind:1},{base_id:1000100,num:3,bind:1}]);f.call(2);f.success();assert.equal(f.balance(-2),3000000000);assert.equal(countItem(f.p,1000100),6);assert.deepEqual(f.wire(17021).list,[{base_id:4,num:INT},{base_id:4,num:3000000000-INT},{base_id:1000100,num:6}]);f.sameCold();
});
test('a legal random aggregate crosses int32 without changing the existing one-thousand-draw budget or losing its seed on SQL failure',t=>{
 const f=fixture(t,2000065,1000);f.overrideGift([{base_id:4,num:2200000,bind:1},{base_id:4,num:2200000,bind:1}],1);const before=f.snap(),save=f.repo.saveModule.bind(f.repo);let writes=0;f.repo.saveModule=(...args)=>{save(...args);if(++writes===2)throw Error('ordinary-large-random-sql')};f.call(1000);f.failed();assert.deepEqual(f.snap(),before);f.repo.saveModule=save;f.call(1000);f.success();assert.equal(f.balance(-2),2200000000);assert.equal(countItem(f.p,2000065),0);assert.deepEqual(f.wire(17021).list,[{base_id:4,num:INT},{base_id:4,num:2200000000-INT}]);const rng=f.p.read<any>('randomGifts');assert.equal(rng.seed,'12'.repeat(32));assert.equal(rng.draws,1017);assert.deepEqual(f.repo.loadModule(f.p.rid,'randomGifts',undefined),rng);
});
test('large resource support cannot bypass the original one-thousand random draw limit',t=>{
 const f=fixture(t,2000065,1001);f.overrideGift([{base_id:4,num:2200000,bind:1},{base_id:4,num:2200000,bind:1}],1);const before=f.snap();f.call(1001);f.failed();assert.deepEqual(f.snap(),before);
});
for(const kind of ['direct','fixed'])for(const warm of [false,true])test(`a large ${kind} reward behind ${warm?'warm':'cold'} malformed durable wallet preserves the original evidence`,t=>{
 const f=fixture(t,kind==='direct'?1100030027:2000065,kind==='direct'?1074:4295,!warm);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','{broken',f.p.rid,'wallet');const before=f.snap();f.call(kind==='direct'?1074:4295);f.failed();assert.deepEqual(f.snap(),before);
});

function fixture(t:TestContext,base:number,quantity:number,cold=false){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());const a=repo.findOrCreateAccount({account:'ordinary-large',zoneId:1});let p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'原批量大额',lev:200,career:0,sex:1,realm:1,gold:0}));const box=addItem(p,base,quantity);
 p.read<any>('bag').items.push({id:1001,base_id:5008010,num:1,bind:1,lev:10,metadata:{keep:'item'}});p.read<any>('bag').next_id=1002;p.read<any>('bag').metadata={keep:'bag'};p.markDirty('bag');p.set('wallet',{res:{},metadata:{keep:'wallet'}});p.set('recharge',{total_yuan:6,reward_his:[1],metadata:{keep:'paid'}});p.set('randomGifts',{version:1,seed:'12'.repeat(32),draws:17,metadata:{keep:'random'}});assert.ok(p.flush(true));
 if(cold)p=new Player(repo,repo.getRole(p.rid)!);
 const packets:{cmd:number;data:any}[]=[],handlers=new Map<number,Function>(),world:any={deps:{...WORLD_DEPS(data),repo},now:()=>1793675000,log:{info(){},debug(){},warn(){},error(){}}},session:any={player:p,world,send:(cmd:number,value:any)=>packets.push({cmd,data:structuredClone(value)})};new BagModule().register({on:(cmd,fn)=>handlers.set(cmd,fn)});
 return{p,repo,db,box,call(quantity:number){packets.length=0;handlers.get(17008)!({cmd:17008,data:{id:box.id,quantity},world,session})},
  success(){assert.ok(!packets.some(p=>p.cmd===17099));assert.ok(packets.some(p=>p.cmd===17021));assert.ok(!packets.some(p=>p.cmd===17008));assert.deepEqual(p.read<any>('bag').items.find((i:any)=>i.id===1001),{id:1001,base_id:5008010,num:1,bind:1,lev:10,metadata:{keep:'item'}})},failed(){assert.deepEqual(packets.map(p=>p.cmd),[17099])},
  balance(attr:number){return p.read<any>('wallet').res[attr]??0},setBalance(attr:number,value:number){p.read<any>('wallet').res[attr]=value;p.markDirty('wallet');assert.ok(p.flush(true))},
  wire(cmd:number){const packet=packets.find(p=>p.cmd===cmd);assert.ok(packet);const w=new ByteWriter();encode(recv[cmd],packet.data,w);return decode(recv[cmd],new ByteReader(w.toBuffer()))},
  overrideDirect(value:string){const record=data.record.bind(data),row=structuredClone(record<any>('item_data','get_data',base));row.effect.coin=value;world.deps.data={record:(table:string,sheet:string,id:any)=>table==='item_data'&&sheet==='get_data'&&Number(id)===base?row:record(table,sheet,id)}},
  overrideGift(rows:any[],drawCount=rows.length){const record=data.record.bind(data),row={num:drawCount,cond:'',loss:'',rule:Object.fromEntries(rows.map((r,i)=>[i+1,{id:i+1,...r}]))};world.deps.data={record:(table:string,sheet:string,id:any)=>table==='item_gift_data'&&Number(id)===base?row:record(table,sheet,id)}},
  snap(){return{sql:db.all('SELECT * FROM role_module ORDER BY module'),roles:db.all('SELECT * FROM role'),row:structuredClone(p.row),cache:structuredClone(['bag','wallet','randomGifts','recharge','unrelated'].map(k=>[k,p.peek(k)])),dirty:p.dirtyCount}},
  sameCold(){const cold=new Player(repo,repo.getRole(p.rid)!);for(const key of ['bag','wallet','recharge','randomGifts','unrelated'])assert.deepEqual(cold.read(key),p.peek(key));assert.deepEqual(p.read('randomGifts'),{version:1,seed:'12'.repeat(32),draws:17,metadata:{keep:'random'}});assert.deepEqual(p.read('recharge'),{total_yuan:6,reward_his:[1],metadata:{keep:'paid'}})}
 };
}
