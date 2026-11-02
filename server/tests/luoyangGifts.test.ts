import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {RechargeModule, getRechargeSave} from '../src/game/modules/recharge.ts';
import {WelfareModule} from '../src/game/modules/welfare.ts';
import {LuoyangGiftsModule} from '../src/game/modules/luoyangGifts.ts';
import {grantRoleExp, expMaxFor} from '../src/game/modules/role.ts';
import {DungeonModule, getDungeonSave} from '../src/game/modules/dungeon.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {RES_ATTR} from '../src/game/services/attrs.ts';
import {getRes} from '../src/game/services/wallet.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const data=new GameData('data/config'),rows=data.records<any>('luoyang_data','luoyang_basic');
function fixture(t:TestContext,row=rows[0],overrides:{lev?:number;cash?:number;floor?:number;gold?:number;legacy?:unknown}={}){
  const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());let now=1793592000;
  const lev=overrides.lev??Number(row.condition.lev??(row.condition.lev_greater?Number(row.condition.lev_greater)+1:29));
  const cash=overrides.cash??Number(row.condition.charge_sum[0]),floor=overrides.floor??Number(row.condition.dungon_tower_pass??0);
  const a=repo.findOrCreateAccount({account:'real-luoyang',zoneId:1});let p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'洛阳礼包',lev,career:0,sex:1,realm:1,gold:0}),()=>now);
  p.set('wallet',{res:{[RES_ATTR.gold]:overrides.gold??100000,[RES_ATTR.money]:cash},metadata:{keep:1}});p.set('bag',{items:[],next_id:1000,metadata:{keep:2}});
  p.set('hero',{heroes:[],next_id:1,max_num:100,buy_count:0});getRechargeSave(p).total_yuan=cash;p.markDirty('recharge');
  if('legacy' in overrides)p.set('luoyang',overrides.legacy);
  const tower=data.records<any>('dungeon_data','baseConfig').find(r=>r.type===1&&r.pass===floor);
  if(tower)p.set('dungeon',{his:{[tower.id]:{dungeon_id:tower.id,count:1,first_time:now,is_pass_award:0}}});
  const packets:any[]=[],handlers=new Map<number,Function>(),world:any={deps:{...WORLD_DEPS(data),repo},now:()=>now,log:{info(){},warn(){},error(){}},getOnline(){},broadcast(){},invalidateRank(){},modules:[]};
  const session:any={get player(){return p;},world,send:(cmd:number,value:any)=>packets.push({cmd,value:structuredClone(value)})};
  const ctx=(cmd=0,args={})=>({world,session,cmd,data:args,reply:session.send});
  const recharge=new RechargeModule(),welfare=new WelfareModule(),caravan=new LuoyangGiftsModule();for(const m of [recharge,welfare,caravan,new DungeonModule()])m.register({on:(cmd,h)=>handlers.set(cmd,h)});
  welfare.onEnter(ctx());recharge.onEnter(ctx());caravan.onEnter(ctx());p.flush(true);packets.length=0;
  const invoke=(cmd:number,args={})=>{packets.length=0;assert.ok(handlers.has(cmd),'real protocol '+cmd+' must be registered');handlers.get(cmd)!(ctx(cmd,args));return packets.find(p=>p.cmd===cmd)?.value;};
  const state=()=>({sql:db.all('SELECT * FROM role_module ORDER BY module'),role:repo.getRole(p.rid),row:structuredClone(p.row),dirty:p.dirtyCount,
    cache:structuredClone(['wallet','bag','recharge','welfare','dungeon','luoyang','luoyangGifts','unrelated'].map(k=>[k,p.peek(k)]))});
  const credit=()=>({money:getRes(p,RES_ATTR.money),daily:getRes(p,RES_ATTR.every_day_charge),total:p.read<any>('recharge').total_yuan,days:structuredClone(p.read<any>('welfare').chargeDays),vip:p.row.vip_lev});
  return{db,repo,world,session,ctx,recharge,packets,invoke,state,credit,get p(){return p;},now:()=>now,setNow:(value:number)=>{now=value;},buy:(id:number)=>invoke(12302,{type:0,reward_id:id}),cold:()=>new Player(repo,repo.getRole(p.rid)!,()=>now),boot:()=>caravan.onEnter(ctx()),reenter:()=>{p=new Player(repo,repo.getRole(p.rid)!,()=>now);caravan.onEnter(ctx());}};
}
for(const row of rows)test(`real31601 caravan SKU${row.charge_id} pays gold and grants every exact configured reward once`,t=>{
  const f=fixture(t,row),initial=f.credit(),gold=getRes(f.p,RES_ATTR.gold);assert.equal(f.invoke(31601).gift_list[0].gift_id,row.gift_id);
  assert.equal(f.buy(row.charge_id).res,1);const expected=Object.values<any>(row.award).map(d=>({base_id:d.base_id,num:d.num})).sort((a,b)=>a.base_id-b.base_id);
  assert.deepEqual([...f.packets.find(p=>p.cmd===17021).value.list].sort((a:any,b:any)=>a.base_id-b.base_id),expected);
  assert.equal(getRes(f.p,RES_ATTR.gold),gold-row.price*10+expected.filter(r=>r.base_id===2).reduce((n,r)=>n+r.num,0));assert.deepEqual(f.credit(),initial);
  const before=f.state();assert.equal(f.buy(row.charge_id).res,0);assert.deepEqual(f.state(),before);assert.deepEqual(f.cold().read('luoyangGifts'),f.p.read('luoyangGifts'));
});
test('caravan query is readonly and cannot invent an offer for an ineligible role',t=>{
  const f=fixture(t,rows[0],{lev:29,floor:0});f.p.set('unrelated',{pending:1});const before=f.state();assert.deepEqual(f.invoke(31601),{gift_list:[]});assert.deepEqual(f.state(),before);
  assert.equal(f.buy(1702).res,0);assert.deepEqual(f.state(),before);
});
test('only the exact currently displayed eligible SKU can be bought, even when a hidden SKU has the same price',t=>{
  const f=fixture(t,rows[12]);assert.equal(f.invoke(31601).gift_list[0].gift_id,13);const before=f.state();assert.equal(f.buy(1702).res,0);assert.deepEqual(f.state(),before);
  assert.equal(f.buy(1714).res,1);assert.equal(f.invoke(31601).gift_list[0].gift_id,16);
});
test('caravan purchase cannot use its own gold award to pay the initial price',t=>{
  const f=fixture(t,rows[0],{gold:0}),before=f.state();assert.equal(f.buy(1702).res,0);assert.deepEqual(f.state(),before);
});
test('caravan purchase partially written to SQLite rolls back debit, reward, window and pending before retry',t=>{
  const f=fixture(t);f.p.set('unrelated',{pending:2});const before=f.state(),save=f.repo.saveModule.bind(f.repo);let writes=0;
  f.repo.saveModule=(...args)=>{save(...args);if(++writes===2)throw Error('caravan partial SQL');};assert.equal(f.buy(1702).res,0);assert.equal(writes,2);assert.deepEqual(f.state(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[12302]);
  f.repo.saveModule=save;assert.equal(f.buy(1702).res,1);
});

test('real experience crossing level30 opens the exact gift and its real12-hour deadline atomically',t=>{
  const f=fixture(t,rows[0],{lev:29,floor:0});assert.deepEqual(f.invoke(31601).gift_list,[]);
  f.p.commitMutation(()=>grantRoleExp(f.ctx(),expMaxFor(data,f.p),false));assert.equal(f.p.lev,30);
  assert.deepEqual(f.invoke(31601).gift_list,[{gift_id:1,expire:f.now()+43200,buy_times:0}]);
});
test('only an actual ordinary topup changes cash-band eligibility; the subsequent gold gift never adds more paid credit',t=>{
  const f=fixture(t);assert.equal(f.invoke(31601).gift_list[0].gift_id,1);assert.equal(f.buy(1).res,1);
  assert.equal(f.invoke(31601).gift_list[0].gift_id,2);const before=f.state();assert.equal(f.buy(1702).res,0);assert.deepEqual(f.state(),before);
  const credit=f.credit();assert.equal(credit.total,6);assert.equal(f.buy(1703).res,1);assert.deepEqual(f.credit(),credit);
});
test('real normal-tower stage30 victory activates the tower alternative without borrowing hard or independent trial progress',t=>{
  const f=fixture(t,rows[3],{lev:29,floor:0});f.p.set('hero',{heroes:[createHero(101010,1,600,1)],next_id:2,max_num:100,buy_count:0});f.p.set('formation',{pos:{2:1}});
  const dungeon=getDungeonSave(f.p,f.now());for(const r of data.records<any>('dungeon_data','baseConfig').filter(r=>r.type===1&&r.pass<30))dungeon.his[r.id]={dungeon_id:r.id,count:1,first_time:1,is_pass_award:0};
  f.p.markDirty('dungeon');f.p.flush(true);assert.deepEqual(f.invoke(31601).gift_list,[]);
  const save=f.repo.saveModule.bind(f.repo);let writes=0;f.repo.saveModule=(...args)=>{save(...args);if(++writes===2)throw Error('tower and caravan SQL');};
  assert.equal(f.invoke(11001,{dungeon_id:1010030}).res,0);assert.equal(f.cold().read<any>('dungeon').his[1010030],undefined);assert.equal(f.p.read('luoyangGifts'),undefined);assert.ok(!f.packets.some(p=>p.cmd===31602));
  f.repo.saveModule=save;assert.equal(f.invoke(11001,{dungeon_id:1010030}).res,1);assert.equal(f.p.read<any>('dungeon').his[1010030]?.count,1);
  assert.equal(f.invoke(31601).gift_list[0].gift_id,4);assert.equal(f.cold().read<any>('luoyangGifts').offers[1705].expiresAt,f.now()+43200);
});
for(const row of [rows[0],rows[6]])test(`configured${row.time}-second caravan window does not renew on query, expiry or cold entry`,t=>{
  const f=fixture(t,row),list=f.invoke(31601).gift_list;f.setNow(f.now()+row.time);f.boot();f.reenter();const before=f.state();
  assert.equal(f.buy(row.charge_id).res,0);assert.deepEqual(f.state(),before);assert.equal(f.p.read<any>('luoyangGifts').offers[row.charge_id].expiresAt,list[0].expire);
});
for(const raw of ['{broken','null','[]','{}'])test(`caravan query, payment and saveAll protect malformed SQL ${raw} behind valid cache`,t=>{
  const f=fixture(t);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',raw,f.p.rid,'luoyangGifts');f.p.set('unrelated',{keep:5});const before=f.state();
  assert.deepEqual(f.invoke(31601),{gift_list:[]});assert.deepEqual(f.state(),before);assert.equal(f.buy(1702).res,0);assert.deepEqual(f.state(),before);assert.equal(f.p.saveAll(),false);assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY module'),before.sql);
});
test('legacy durable claims retain their real SKU and cannot be replaced with a new unclaimed window',t=>{
  const f=fixture(t,rows[0],{legacy:{bought:{1702:1},metadata:{keep:1}}});assert.deepEqual(f.invoke(31601).gift_list,[]);
  const before=f.state();assert.equal(f.buy(1702).res,0);assert.deepEqual(f.state(),before);assert.deepEqual(f.p.read<any>('luoyang').metadata,{keep:1});
});
for(const saved of [null,[],{bought:[]},{bought:{1702:-1}}])test(`malformed legacy caravan evidence ${JSON.stringify(saved)} never becomes a fresh entitlement`,t=>{
  const f=fixture(t,rows[0],{legacy:saved}),before=f.state();assert.deepEqual(f.invoke(31601).gift_list,[]);assert.equal(f.buy(1702).res,0);assert.deepEqual(f.state(),before);assert.equal(f.p.read('luoyangGifts'),undefined);
});

test('hard-tower and independent trial floors cannot substitute for the normal dungeon tower30 condition',t=>{
  const f=fixture(t,rows[3],{lev:29,floor:0});f.p.set('rgman',{hard_pass:30});getDungeonSave(f.p,f.now()).trial.best=30;f.p.markDirty('dungeon');f.p.flush(true);f.boot();
  assert.deepEqual(f.invoke(31601).gift_list,[]);const before=f.state();assert.equal(f.buy(1705).res,0);assert.deepEqual(f.state(),before);
});
for(const [cash,gift] of [[5,1],[6,2],[100,2],[101,3]])test(`caravan cash-band boundary${cash} selects exact gift${gift} from durable real-payment credit`,t=>{
  const f=fixture(t,rows[0],{cash});assert.equal(f.invoke(31601).gift_list[0].gift_id,gift);
});
for(const [sku,boundary,gift] of [[1717,100,16],[1714,125,13]])test(`strict level>${boundary} gate refuses SKU${sku} at equality then opens the exact higher row`,t=>{
  const f=fixture(t,rows.find(r=>r.charge_id===sku),{lev:boundary});const before=f.state();assert.equal(f.buy(sku).res,0);assert.deepEqual(f.state(),before);
  f.p.updateRole({lev:boundary+1});f.boot();assert.equal(f.invoke(31601).gift_list[0].gift_id,gift);
});
test('failed ordinary topup does not advance cash band, open a merchant window or send an early popup',t=>{
  const f=fixture(t),before=f.state(),save=f.repo.saveModule.bind(f.repo);let writes=0;
  f.repo.saveModule=(...args)=>{save(...args);if(++writes===2)throw Error('cash-band SQL');};assert.equal(f.buy(1).res,0);assert.deepEqual(f.state(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[12302]);
  f.repo.saveModule=save;assert.equal(f.buy(1).res,1);assert.equal(f.invoke(31601).gift_list[0].gift_id,2);
});
test('caravan bulk quantity is rejected before cost, reward or quota writes',t=>{
  const f=fixture(t),before=f.state();assert.throws(()=>f.p.commitMutation(()=>f.recharge.deliverProduct(f.ctx(),1702,2)),/购买上限/);assert.deepEqual(f.state(),before);
});
