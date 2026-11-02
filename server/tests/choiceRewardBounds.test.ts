import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import fs from 'node:fs';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {GiftSelectionModule} from '../src/game/modules/giftSelection.ts';
import {addItem,countItem} from '../src/game/services/item.ts';
import {getWallet} from '../src/game/services/wallet.ts';
import {resourceLabelOfItem,labelToAttr,RES_ATTR} from '../src/game/services/attrs.ts';
import {encodeFrame} from '../src/net/codec.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const data=new GameData('data/config'),MAX=0xffffffff;
const schemas=JSON.parse(fs.readFileSync('data/protocol/recv.json','utf8'));
const options=Object.entries(data.sheet<any>('item_data','get_data')).flatMap(([id,row])=>
 row.group===2&&[3,4].includes(row.type)?Object.values<any>(row.select_items||{}).flatMap(option=>{
  const label=resourceLabelOfItem(option.item_id);return label?[{box:Number(id),selected:option.item_id,gain:option.num,attr:labelToAttr(label)!}]:[];
 }):[]);
for(const option of options)for(const quantity of [1,2])test('original choice '+option.box+' resource '+option.selected+' batch '+quantity+' refuses overflow then grants exact uint32 once',t=>{
 const f=fixture(t,option.box,quantity*2),gain=option.gain*quantity;
 getWallet(f.p).res[option.attr]=MAX-gain+1;f.p.markDirty('wallet');assert.ok(f.p.flush(true));f.p.set('unrelated',{pending:13});
 failClean(f,option.selected,quantity);assert.equal(f.repo.loadModule(f.p.rid,'unrelated',undefined),undefined);
 getWallet(f.p).res[option.attr]=MAX-gain;f.p.markDirty('wallet');
 assert.equal(f.call(option.selected,quantity).res,1);assert.equal(getWallet(f.p).res[option.attr],MAX);
 assert.equal(countItem(f.p,option.box),quantity);assert.equal(countItem(f.p,option.selected),0);
 assert.deepEqual(f.repo.loadModule(f.p.rid,'unrelated',undefined),{pending:13});
 f.sameCold();failClean(f,option.selected,quantity);
});

test('choice preserves unchanged old high balances and int64 experience while granting original resource',t=>{
 const f=fixture(t,2000123,1);getWallet(f.p).res[RES_ATTR.gold]=MAX+19;getWallet(f.p).res[RES_ATTR.exp]=Number.MAX_SAFE_INTEGER;f.p.markDirty('wallet');
 assert.equal(f.call(4,1).res,1);assert.equal(getWallet(f.p).res[RES_ATTR.coin],2500000);assert.equal(getWallet(f.p).res[RES_ATTR.gold],MAX+19);
 assert.equal(getWallet(f.p).res[RES_ATTR.exp],Number.MAX_SAFE_INTEGER);f.sameCold();
});

test('choice changed legacy resource still above uint32 cannot consume its box',t=>{
 const f=fixture(t,2000123,1);getWallet(f.p).res[RES_ATTR.coin]=MAX+1;f.p.markDirty('wallet');assert.ok(f.p.flush(true));failClean(f,4,1);
});

for(const box of [2000123,2000139])test('choice '+box+' exact boundary rolls back partial SQL then retries all original state',t=>{
 const f=fixture(t,box,2),gain=data.record<any>('item_data','get_data',box).select_items;
 const amount=Object.values<any>(gain).find(o=>o.item_id===4).num*2;getWallet(f.p).res[RES_ATTR.coin]=MAX-amount;f.p.markDirty('wallet');
 assert.ok(f.p.flush(true));f.p.set('unrelated',{pending:29});const save=f.repo.saveModule.bind(f.repo);let n=0;
 f.repo.saveModule=(...args)=>{save(...args);if(++n===2)throw Error('choice-partial-sql');};
 failClean(f,4,2);assert.ok(n>=2);f.repo.saveModule=save;assert.equal(f.call(4,2).res,1);
 assert.equal(getWallet(f.p).res[RES_ATTR.coin],MAX);assert.equal(countItem(f.p,box),0);f.sameCold();
});

function snap(f:ReturnType<typeof fixture>){return{sql:f.db.all('SELECT * FROM role_module ORDER BY module'),roles:f.db.all('SELECT * FROM role'),
 row:structuredClone(f.p.row),dirty:f.p.dirtyCount,cache:structuredClone(['bag','wallet','recharge','unrelated'].map(k=>[k,f.p.peek(k)]))};}
function failClean(f:ReturnType<typeof fixture>,selected:number,quantity:number){const before=snap(f);assert.equal(f.call(selected,quantity).res,0);assert.deepEqual(snap(f),before);assert.deepEqual(f.packets.map(p=>p.cmd),[17037]);}
function fixture(t:TestContext,boxId:number,quantity:number){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());const a=repo.findOrCreateAccount({account:'choice-bounds',zoneId:1});
 const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'自选奖励边界',lev:150,career:0,sex:1,realm:1,gold:0})),box=addItem(p,boxId,quantity);
 p.read<any>('bag').metadata={keep:'choice-bounds'};p.set('wallet',{res:{},metadata:{keep:'choice-bounds'}});
 p.set('recharge',{total_yuan:6,reward_his:[1],metadata:{keep:'paid'}});assert.ok(p.flush(true));
 const handlers=new Map<number,Function>(),packets:{cmd:number;payload:any}[]=[],world:any={deps:{...WORLD_DEPS(data),repo},now:()=>1793658600,log:{error(){}}};
 const session:any={player:p,world,send:(cmd:number,payload:any)=>{encodeFrame(cmd,schemas[cmd],payload,{fillDefaults:false});packets.push({cmd,payload:structuredClone(payload)});}};
 new GiftSelectionModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
 return{db,repo,p,packets,call(selected:number,num:number){packets.length=0;handlers.get(17037)!({cmd:17037,data:{id:box.id,select_id:selected,num},world,session});return packets.find(p=>p.cmd===17037)!.payload;},
  sameCold(){const cold=new Player(repo,repo.getRole(p.rid)!);for(const key of ['bag','wallet','recharge','unrelated'])assert.deepEqual(cold.read(key),p.peek(key));assert.deepEqual(p.read<any>('recharge'),{total_yuan:6,reward_his:[1],metadata:{keep:'paid'}});}
 };
}
