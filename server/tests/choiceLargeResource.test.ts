import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {GiftSelectionModule} from '../src/game/modules/giftSelection.ts';
import {addItem,countItem} from '../src/game/services/item.ts';
import {resourceLabelOfItem,labelToAttr} from '../src/game/services/attrs.ts';
import {ByteWriter,ByteReader,encode,decode} from '../src/net/codec.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
const data=new GameData('data/config'),MAX=0xffffffff,INT=0x7fffffff;
const recv=JSON.parse(readFileSync('data/protocol/recv.json','utf8'));
const options=Object.entries(data.sheet<any>('item_data','get_data')).flatMap(([id,row])=>row.group===2&&[3,4].includes(row.type)?Object.values<any>(row.select_items??{}).filter(o=>resourceLabelOfItem(o.item_id)).map(o=>({box:Number(id),selected:o.item_id,gain:o.num,label:resourceLabelOfItem(o.item_id)!,attr:labelToAttr(resourceLabelOfItem(o.item_id)!)!,first:Math.floor(INT/o.num)+1})):[]);
const large=options.filter(o=>o.first<=32767);assert.equal(options.length,70);assert.equal(large.length,40);

for(const o of large)test(`original choice ${o.box}/${o.selected} first legal large batch ${o.first} grants every unit, guards overflow and retries at exact uint32`,t=>{
 const f=fixture(t,o.box,o.first*3),amount=o.gain*o.first;assert.ok(amount>INT&&amount<=MAX);f.p.set('unrelated',{pending:71});f.call(o.selected,o.first);f.success();assert.equal(f.wallet(o.attr),amount);assert.equal(countItem(f.p,o.box),o.first*2);assert.equal(countItem(f.p,o.selected),0);assert.deepEqual(f.wire(17021).list,[{base_id:o.selected,num:INT},{base_id:o.selected,num:amount-INT}]);f.sameCold();
 f.setBalance(o.attr,MAX-amount+1);const before=f.snap();f.call(o.selected,o.first);f.failed();assert.deepEqual(f.snap(),before);
 f.setBalance(o.attr,MAX-amount);f.call(o.selected,o.first);f.success();assert.equal(f.wallet(o.attr),MAX);assert.equal(countItem(f.p,o.box),o.first);f.sameCold();const full=f.snap();f.call(o.selected,o.first);f.failed();assert.deepEqual(f.snap(),full);
});

for(const o of options)test(`original choice ${o.box}/${o.selected} largest legal protocol batch and wallet total preserve original configured rewards`,t=>{
 const quantity=Math.min(32767,Math.floor(MAX/o.gain)),amount=quantity*o.gain,f=fixture(t,o.box,quantity);f.call(o.selected,quantity);f.success();assert.equal(f.wallet(o.attr),amount);assert.equal(countItem(f.p,o.box),0);assert.equal(f.wire(17021).list.reduce((sum:number,row:any)=>sum+row.num,0),amount);assert.ok(f.wire(17021).list.every((row:any)=>row.base_id===o.selected&&row.num>0&&row.num<=INT));assert.equal(f.wire(12011)[o.label==='horse_exp'?'horse_exp':o.label],amount);f.sameCold();const after=f.snap();f.call(o.selected,quantity);f.failed();assert.deepEqual(f.snap(),after);
});

for(const [box,selected,quantity]of [[2000139,4,16],[2000138,4,22],[2000139,13,77],[2000139,63,767],[2000139,75,767]])test(`large original ${box}/${selected} partial SQL failure rolls back source, currency and every notification then retries`,t=>{
 const f=fixture(t,box,quantity),attr=labelToAttr(resourceLabelOfItem(selected)!)!,amount=Object.values<any>(data.record<any>('item_data','get_data',box)!.select_items).find(o=>o.item_id===selected).num*quantity;f.p.set('unrelated',{pending:73});const save=f.repo.saveModule.bind(f.repo);let writes=0;f.repo.saveModule=(...args)=>{save(...args);if(++writes===2)throw Error('choice-large-partial-sql');};const before=f.snap();f.call(selected,quantity);f.failed();assert.ok(writes>=2);assert.deepEqual(f.snap(),before);f.repo.saveModule=save;f.call(selected,quantity);f.success();assert.equal(f.wallet(attr),amount);f.sameCold();
});

for(const num of [0,-1,1.5,32768,'16',true])test(`large resource requests retain the original strict count contract for ${JSON.stringify(num)}`,t=>{
 const f=fixture(t,2000139,32768),before=f.snap();f.call(4,num);f.failed();assert.deepEqual(f.snap(),before);
});

test('a valid large total cannot bypass exact source instance inventory',t=>{const f=fixture(t,2000139,15),before=f.snap();f.call(4,16);f.failed();assert.deepEqual(f.snap(),before);});
test('physical rewards remain signed int32 even when their multiplied total is below uint32',t=>{const f=fixture(t,2000005,2);f.overrideOption(100030,1073741824);const before=f.snap();f.call(100030,2);f.failed();assert.deepEqual(f.snap(),before);});
test('a future valid uint32 resource amount uses three exact native rows without a partial physical item grant',t=>{const f=fixture(t,2000139,3);f.overrideOption(4,1431655765);f.call(4,3);f.success();assert.equal(f.wallet(-2),MAX);assert.deepEqual(f.wire(17021).list,[{base_id:4,num:INT},{base_id:4,num:INT},{base_id:4,num:1}]);f.sameCold();});
test('resource totals above uint32 still fail without changing the source or unrelated pending',t=>{const f=fixture(t,2000139,31);f.p.set('unrelated',{pending:79});const before=f.snap();f.call(4,31);f.failed();assert.deepEqual(f.snap(),before);});

function fixture(t:TestContext,boxId:number,quantity:number){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());const a=repo.findOrCreateAccount({account:'choice-large',zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'大额自选验收',lev:200,career:0,sex:1,realm:1,gold:0})),box=addItem(p,boxId,quantity);
 p.read<any>('bag').items.push({id:1001,base_id:5008010,num:1,bind:1,lev:10,metadata:{keep:'item'}});p.read<any>('bag').next_id=1002;p.read<any>('bag').metadata={keep:'bag'};p.markDirty('bag');p.set('wallet',{res:{},metadata:{keep:'wallet'}});p.set('recharge',{total_yuan:6,reward_his:[1],metadata:{keep:'paid'}});assert.ok(p.flush(true));
 const packets:{cmd:number;data:any}[]=[],handlers=new Map<number,Function>(),world:any={deps:{...WORLD_DEPS(data),repo},now:()=>1793663600,log:{error(){}}},session:any={player:p,world,send:(cmd:number,data:any)=>packets.push({cmd,data:structuredClone(data)})};new GiftSelectionModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
 return{db,repo,p,box,packets,
  call(selected:number,num:any){packets.length=0;handlers.get(17037)!({cmd:17037,data:{id:box.id,select_id:selected,num},world,session});},
  success(){assert.equal(packets.find(x=>x.cmd===17037)?.data.res,1);assert.deepEqual(p.read<any>('bag').items.find((i:any)=>i.id===1001),{id:1001,base_id:5008010,num:1,bind:1,lev:10,metadata:{keep:'item'}});},
  failed(){assert.equal(packets.find(x=>x.cmd===17037)?.data.res,0);assert.deepEqual(packets.map(x=>x.cmd),[17037]);},
  wallet(attr:number){return p.read<any>('wallet').res[attr]??0;},
  setBalance(attr:number,value:number){p.read<any>('wallet').res[attr]=value;p.markDirty('wallet');assert.ok(p.flush(true));},
  wire(cmd:number){const packet=packets.find(x=>x.cmd===cmd);assert.ok(packet,'native packet '+cmd);const writer=new ByteWriter();encode(recv[String(cmd)],packet.data,writer);return decode(recv[String(cmd)],new ByteReader(writer.toBuffer()));},
  overrideOption(selected:number,amount:number){const record=data.record.bind(data),row=structuredClone(record<any>('item_data','get_data',boxId));Object.values<any>(row.select_items).find(o=>o.item_id===selected).num=amount;world.deps.data={...data,record:(table:string,sheet:string,id:any)=>table==='item_data'&&String(sheet)==='get_data'&&Number(id)===boxId?row:record(table,sheet,id)};},
  snap(){return{sql:db.all('SELECT * FROM role_module ORDER BY module'),roles:db.all('SELECT * FROM role'),row:structuredClone(p.row),cache:structuredClone(['bag','wallet','recharge','unrelated'].map(k=>[k,p.peek(k)])),dirty:p.dirtyCount};},
  sameCold(){const cold=new Player(repo,repo.getRole(p.rid)!);for(const key of ['bag','wallet','recharge','unrelated'])assert.deepEqual(cold.read(key),p.peek(key));assert.deepEqual(p.read<any>('recharge'),{total_yuan:6,reward_his:[1],metadata:{keep:'paid'}});},
 };
}
