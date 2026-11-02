import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import fs from 'node:fs';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {SiegeModule,getSiegeSave} from '../src/game/modules/siege.ts';
import {ShopModule} from '../src/game/modules/shop.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {addRes,costRes} from '../src/game/services/wallet.ts';
import {encodeFrame} from '../src/net/codec.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const data=new GameData('data/config'),schemas=JSON.parse(fs.readFileSync('data/protocol/recv.json','utf8'));
function fixture(t:TestContext){
  const db=new Db(':memory:');t.after(()=>db.close());const repo=new Repo(db);
  const a=repo.findOrCreateAccount({account:'siege-task-sources',zoneId:1});let now=Date.parse('2026-11-03T12:00:00+08:00')/1000;
  const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'真实任务回归',lev:160,career:0,sex:1,realm:1,gold:0}),()=>now);
  p.set('wallet',{res:{'-3':6000,'-89':100000},metadata:{keep:'wallet'}});p.set('bag',{items:[],next_id:1000});
  p.set('hero',{heroes:[createHero(105010,1,160,10)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});getSiegeSave(p,now);p.flush(true);
  const packets:any[]=[],handlers=new Map<number,Function>(),world:any={deps:{...WORLD_DEPS(data),repo},now:()=>now,
    log:{info(){},warn(){},error(){}},getOnline(){},broadcast(){},invalidateRank(){}};
  const session:any={player:p,world,send(cmd:number,value:any){encodeFrame(cmd,schemas[cmd],value,{fillDefaults:false});packets.push({cmd,value:structuredClone(value)});}};
  const siege=new SiegeModule();siege.register({on:(cmd,fn)=>handlers.set(cmd,fn)});new ShopModule().register({on:(cmd,fn)=>handlers.set(cmd,fn)});
  const enter=()=>siege.onEnter({world,session,cmd:0,data:{}});enter();
  const call=(cmd:number,args:any={})=>{packets.length=0;handlers.get(cmd)!({world,session,cmd,data:args});return packets.find(x=>x.cmd===cmd)?.value;};
  const order=()=>structuredClone(p.read<any>('siege').order),sql=()=>db.all('SELECT * FROM role_module ORDER BY module');
  const cold=()=>new Player(repo,repo.getRole(p.rid)!,()=>now),gold=()=>p.read<any>('wallet').res['-89'];
  const realm=call(31901,{type:0}).my_realm;
  const formation=(pos=1)=>({list:[{type:41,city_id:0,pos_list:pos?[{pos,id:1}]:[]}]});
  const buy=()=>call(12101,{type:1601,id:1601001,num:1,use_type:0});
  return{db,repo,p,world,session,packets,call,order,sql,cold,gold,realm,formation,buy,enter,setNow:(v:number)=>now=v};
}

test('empty formations remain clearable but cannot earn daily, five-day or season formation experience',t=>{
  const f=fixture(t);for(let i=0;i<20;i++)assert.equal(f.call(31911,f.formation(0)).res,1);
  const o=f.order();for(const group of ['daily','week','month'])assert.equal(o[group].embattle??0,0);
  assert.equal(f.call(31890,{id:2}).res,0);assert.equal(f.call(31891,{id:1001}).res,0);assert.equal(f.call(31892,{id:1301}).res,0);
  assert.deepEqual(f.cold().read<any>('siege').emb['41'].pos,{});
});

test('identical formation retries count once while a real nonempty positional change counts again',t=>{
  const f=fixture(t);for(let i=0;i<5;i++)assert.equal(f.call(31911,f.formation()).res,1);
  for(const group of ['daily','week','month'])assert.equal(f.order()[group].embattle,1);
  assert.equal(f.call(31891,{id:1001}).res,0);
  assert.equal(f.call(31911,f.formation(2)).res,1);assert.equal(f.order().week.embattle,2);
  assert.equal(f.call(31911,f.formation(0)).res,1);assert.equal(f.order().week.embattle,2);
});

test('formation map order and zero placeholders do not create a new formation event',t=>{
  const f=fixture(t);assert.equal(f.call(31911,f.formation(2)).res,1);
  assert.equal(f.call(31911,{list:[{type:41,city_id:0,pos_list:[{pos:6,id:0},{pos:2,id:1}]}]}).res,1);
  assert.equal(f.order().month.embattle,1);
});

test('dispatch and repeated same-city garrison never add formation counts or fake combat',t=>{
  const f=fixture(t);assert.equal(f.call(31911,f.formation()).res,1);
  for(let i=0;i<5;i++)assert.equal(f.call(31914,{type:41,city_id:f.realm}).res,1);
  assert.equal(f.order().week.embattle,1);assert.equal(f.order().week.combat_week??0,0);assert.equal(f.call(31891,{id:1001}).res,0);
});

test('real military shop cost advances five-day and season spend in the same durable purchase',t=>{
  const f=fixture(t);assert.equal(f.buy().total_buy_count,1);assert.equal(f.gold(),95000);
  assert.equal(f.order().week.loss_military_exploit,5000);assert.equal(f.order().month.loss_military_exploit,5000);
  const task=f.call(31882).week_tasks.find((x:any)=>x.id===1004);assert.equal(task.value,3000);assert.equal(task.status,1);
  assert.equal(f.call(31891,{id:1004}).res,1);assert.equal(f.call(31891,{id:1004}).res,0);
  assert.equal(f.cold().read<any>('siege').order.month.loss_military_exploit,5000);
});

test('real activity and free pass rewards advance gain tasks without counting their initial fixture wallet',t=>{
  const f=fixture(t);assert.equal(f.call(19412,{id:540101}).res,1);assert.equal(f.call(31889,{lev:1}).res,1);
  assert.equal(f.gold(),100150);for(const group of ['daily','week','month'])assert.equal(f.order()[group].gain_military_exploit,150);
  assert.equal(f.call(31889,{lev:1}).res,0);assert.equal(f.order().daily.gain_military_exploit,150);
  assert.deepEqual(f.cold().read<any>('wallet').metadata,{keep:'wallet'});
});

test('actual battle military gain is counted once after replacing the old battle-only source',t=>{
  const f=fixture(t);assert.equal(f.call(31911,f.formation()).res,1);const before=f.gold();
  assert.equal(f.call(31914,{type:41,city_id:5}).res,1);const earned=f.gold()-before;assert.ok(earned>0);
  assert.equal(f.order().daily.gain_military_exploit,earned);assert.equal(f.order().week.combat_week,1);assert.equal(f.order().week.embattle,1);
});

test('repeated entry binds one resource observer and generic merit awards/costs each track their real delta',t=>{
  const f=fixture(t);f.enter();f.enter();
  f.p.commitMutation(()=>{addRes(f.p,-89,400);assert.equal(costRes(f.p,-89,300),true);});
  assert.equal(f.order().daily.gain_military_exploit,400);assert.equal(f.order().week.loss_military_exploit,300);
  assert.equal(f.call(31882).daily_tasks.find((x:any)=>x.id===4).status,1);
  assert.equal(f.call(31890,{id:4}).res,1);assert.equal(f.call(31890,{id:4}).res,0);
});

for(const direction of ['gain','spend'])test(`cross-day ${direction} partial save restores old progress, wallet and all pending before retry`,t=>{
  const f=fixture(t);const o=f.p.read<any>('siege').order;o.daily.gain_military_exploit=20;o.week.loss_military_exploit=100;f.p.markDirty('siege');f.p.flush(true);
  f.setNow(Date.parse('2026-11-06T00:00:00+08:00')/1000);f.p.set('unrelated',{keep:'pending'});
  const before=f.sql(),order=f.order(),balance=f.gold(),dirty=f.p.dirtyCount,save=f.repo.saveModule.bind(f.repo);let writes=0;
  f.repo.saveModule=(...args)=>{save(...args);if(++writes===2)throw Error('partial source save');};
  const action=()=>direction==='gain'?addRes(f.p,-89,400):costRes(f.p,-89,300);
  assert.throws(()=>f.p.commitMutation(action),/partial source save/);assert.deepEqual(f.sql(),before);assert.deepEqual(f.order(),order);assert.equal(f.gold(),balance);assert.equal(f.p.dirtyCount,dirty);
  f.repo.saveModule=save;f.p.commitMutation(action);assert.equal(f.gold(),balance+(direction==='gain'?400:-300));
  assert.equal(f.order().day,'2026-11-06');assert.equal(f.order().daily.gain_military_exploit??0,direction==='gain'?400:0);
  assert.equal(f.order().week.loss_military_exploit??0,direction==='spend'?300:0);assert.deepEqual(f.cold().read('unrelated'),{keep:'pending'});
});

for(const raw of ['{broken','null','[]','{"order":{"week":{"loss_military_exploit":-1}}}'])test(`shop merit spend protects corrupt durable siege${raw} behind a good warm cache`,t=>{
  const f=fixture(t);f.call(12100,{type:1601});f.p.flush(true);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',raw,f.p.rid,'siege');
  const before=f.sql(),balance=f.gold(),order=f.order();assert.equal(f.buy().total_buy_count,0);assert.deepEqual(f.sql(),before);assert.equal(f.gold(),balance);assert.deepEqual(f.order(),order);
  assert.equal(f.packets.some(x=>x.cmd===17021),false);
});

test('shop partial save restores debit, reward and new merit task progress; retry consumes once',t=>{
  const f=fixture(t);f.call(12100,{type:1601});f.p.flush(true);const before=f.sql(),order=f.order(),save=f.repo.saveModule.bind(f.repo);let writes=0;
  f.repo.saveModule=(...args)=>{save(...args);if(++writes===2)throw Error('partial shop progress save');};
  assert.equal(f.buy().total_buy_count,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.order(),order);assert.equal(f.gold(),100000);assert.equal(f.packets.some(x=>x.cmd===17021),false);
  f.repo.saveModule=save;assert.equal(f.buy().total_buy_count,1);assert.equal(f.gold(),95000);assert.equal(f.order().week.loss_military_exploit,5000);
});

test('failed formation save can retry once without losing original pending or duplicating progress',t=>{
  const f=fixture(t);f.p.set('unrelated',{keep:'pending'});const before=f.sql(),order=f.order(),save=f.repo.saveModule.bind(f.repo);let writes=0;
  f.repo.saveModule=(...args)=>{save(...args);if(++writes===2)throw Error('partial formation save');};
  assert.equal(f.call(31911,f.formation()).res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.order(),order);assert.deepEqual(f.p.read('unrelated'),{keep:'pending'});
  f.repo.saveModule=save;assert.equal(f.call(31911,f.formation()).res,1);assert.equal(f.order().week.embattle,1);assert.equal(f.call(31911,f.formation()).res,1);assert.equal(f.order().week.embattle,1);
});

for(const closed of ['level','season'])test(`merit balances may change during ${closed} closure without earning or resetting pass progress`,t=>{
  const f=fixture(t);if(closed==='level')f.p.row.lev=79;else f.setNow(Date.parse('2026-11-26T12:00:00+08:00')/1000);
  const order=f.order();f.p.commitMutation(()=>{addRes(f.p,-89,100);costRes(f.p,-89,500);});assert.equal(f.gold(),99600);assert.deepEqual(f.order(),order);
});

test('zero/failed merit changes and other currencies leave all siege progress unchanged',t=>{
  const f=fixture(t),order=f.order();f.p.commitMutation(()=>{addRes(f.p,-3,100);addRes(f.p,-89,0);assert.equal(costRes(f.p,-89,200000),false);costRes(f.p,-89,0);});assert.deepEqual(f.order(),order);
});

for(const bad of [null,[],{order:{week:{loss_military_exploit:-1}}}])test(`merit source rejects malformed pending${JSON.stringify(bad)} without debit or SQL repair`,t=>{
  const f=fixture(t);f.call(12100,{type:1601});f.p.flush(true);f.p.set('siege',bad);
  const before=f.sql(),balance=f.gold(),dirty=f.p.dirtyCount;
  assert.equal(f.buy().total_buy_count,0);assert.deepEqual(f.sql(),before);assert.equal(f.gold(),balance);assert.deepEqual(f.p.read('siege'),bad);assert.equal(f.p.dirtyCount,dirty);
});

test('new month resource source resets old rights inside the transaction and preserves legitimate pending metadata',t=>{
  const f=fixture(t),o=f.p.read<any>('siege').order;Object.assign(o,{lev:8,is_adv:1,claimed_lev:[1],claimed_adv:[1]});f.p.markDirty('siege');f.p.flush(true);
  f.setNow(Date.parse('2026-12-01T00:00:00+08:00')/1000);f.p.set('unrelated',{keep:'month'});
  f.p.commitMutation(()=>{addRes(f.p,-89,450);costRes(f.p,-89,3000);});
  const order=f.cold().read<any>('siege').order;assert.equal(order.lev,1);assert.equal(order.is_adv,0);assert.deepEqual(order.claimed_lev,[]);
  assert.equal(order.daily.gain_military_exploit,450);assert.equal(order.month.loss_military_exploit,3000);assert.deepEqual(f.cold().read('unrelated'),{keep:'month'});
});

test('a bad merit counter overflow rolls back both resource and progress instead of saving imprecise evidence',t=>{
  const f=fixture(t),o=f.p.read<any>('siege').order;o.month.gain_military_exploit=Number.MAX_SAFE_INTEGER;f.p.markDirty('siege');f.p.flush(true);
  const sql=f.sql(),order=f.order();assert.throws(()=>f.p.commitMutation(()=>addRes(f.p,-89,1)));assert.deepEqual(f.sql(),sql);assert.deepEqual(f.order(),order);assert.equal(f.gold(),100000);
});
