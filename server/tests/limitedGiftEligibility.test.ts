import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {RechargeModule} from '../src/game/modules/recharge.ts';
import {WelfareModule} from '../src/game/modules/welfare.ts';
import {LimitedGiftsModule} from '../src/game/modules/limitedGifts.ts';
import {addHero, createHero, HeroModule} from '../src/game/modules/hero.ts';
import {addItem} from '../src/game/services/item.ts';
import {grantRoleExp, expMaxFor} from '../src/game/modules/role.ts';
import {RES_ATTR} from '../src/game/services/attrs.ts';
import {getRes} from '../src/game/services/wallet.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const data = new GameData('data/config'), offers = data.records<any>('charge_time_limit_gift_data','1');
function fixture(t: TestContext, lev = 220, star = 10, legacy?: Record<string, unknown>) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close()); let now = 1793592000;
  const a = repo.findOrCreateAccount({account:'limited-gifts',zoneId:1});
  let p = new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'限时礼包',lev,career:0,sex:1,realm:1,gold:0}),()=>now);
  p.set('wallet',{res:{[RES_ATTR.gold]:100000},metadata:{keep:1}});p.set('bag',{items:[],next_id:1000,metadata:{keep:2}});
  p.set('hero',{heroes:star?[createHero(105010,1,1,star)]:[],next_id:2,max_num:100,buy_count:0});
  const packets:any[]=[], handlers=new Map<number,Function>();
  const world:any={deps:{...WORLD_DEPS(data),repo},now:()=>now,log:{info(){},warn(){},error(){}},getOnline(){},broadcast(){},invalidateRank(){},modules:[]};
  const session:any={get player(){return p;},world,send:(cmd:number,value:any)=>packets.push({cmd,value:structuredClone(value)})};
  const ctx=(cmd=0,args={})=>({world,session,cmd,data:args,reply:session.send});
  const recharge=new RechargeModule(), welfare=new WelfareModule();
  const limited = new LimitedGiftsModule();
  for(const m of [recharge,welfare,limited,new HeroModule()])m.register({on:(cmd,h)=>handlers.set(cmd,h)});
  welfare.onEnter(ctx());recharge.onEnter(ctx());
  if(legacy){Object.assign(p.read<any>('recharge'),legacy);p.markDirty('recharge');p.flush(true);}
  limited.onEnter(ctx());p.flush(true);packets.length=0;
  const state=()=>({sql:db.all('SELECT * FROM role_module ORDER BY module'),row:structuredClone(p.row),dirty:p.dirtyCount,
    cache:structuredClone(['wallet','bag','recharge','welfare','hero','limitedGifts','unrelated'].map(k=>[k,p.peek(k)]))});
  const invoke=(cmd:number,args={})=>{packets.length=0;assert.ok(handlers.has(cmd),'protocol '+cmd+' must be registered');handlers.get(cmd)!(ctx(cmd,args));return packets.find(v=>v.cmd===cmd)?.value;};
  return {db,repo,world,session,ctx,packets,state,invoke,get p(){return p;},buy:(id:number)=>invoke(12302,{type:0,reward_id:id}),
    now:()=>now,setNow:(value:number)=>{now=value;},cold:()=>new Player(repo,repo.getRole(p.rid)!,()=>now),
    reenter:()=>{p=new Player(repo,repo.getRole(p.rid)!,()=>now);limited.onEnter(ctx());},boot:()=>limited.onEnter(ctx())};
}

for(const row of offers)test(`limited SKU${row.charge_id} grants its exact configured award once for an eligible legacy role`,t=>{
  const f=fixture(t), gold=getRes(f.p,RES_ATTR.gold);assert.equal(f.buy(row.charge_id).res,1);
  const expectedGold=Object.values<any>(row.award).filter(d=>d.label==='gold'||d.label==='item'&&d.base_id===2).reduce((s,d)=>s+d.num,0);
  assert.equal(getRes(f.p,RES_ATTR.gold),gold-row.price*10+expectedGold);assert.equal(getRes(f.p,RES_ATTR.money),0);
  const popup=f.packets.find(p=>p.cmd===17021)?.value;assert.ok(popup);
  assert.deepEqual([...popup.list].sort((a:any,b:any)=>a.base_id-b.base_id),Object.values<any>(row.award).map(d=>({base_id:d.base_id,num:d.num})).sort((a,b)=>a.base_id-b.base_id));
  const before=f.state();assert.equal(f.buy(row.charge_id).res,0);assert.deepEqual(f.state(),before);
  assert.deepEqual(f.cold().read('limitedGifts'),f.p.read('limitedGifts'));
});

test('limited query reads current offers without creating defaults or saving pending',t=>{
  const f=fixture(t,17,4);f.p.set('unrelated',{keep:3});const before=f.state();
  assert.deepEqual(f.invoke(12305),{gift_list:[]});assert.deepEqual(f.state(),before);
  assert.equal(f.buy(1001).res,0);assert.equal(f.buy(1101).res,0);assert.deepEqual(f.state(),before);
});

test('real hero acquisition opens the five-star offer with one persisted deadline',t=>{
  const f=fixture(t,17,4);assert.deepEqual(f.invoke(12305).gift_list,[]);
  f.p.commitMutation(()=>{assert.ok(addHero(f.p,105010,1,5));});
  const offer=f.invoke(12305).gift_list.find((r:any)=>r.gift_id===1);assert.equal(offer.expire_time,f.now()+7200);assert.equal(offer.left_num,1);
  assert.equal(f.buy(1001).res,1);assert.equal(f.buy(1101).res,0);
});

test('expiry and clock rollback cannot refresh or purchase an old offer',t=>{
  const f=fixture(t), opened=f.now();f.setNow(opened+7200);const before=f.state();
  assert.equal(f.buy(1001).res,0);assert.deepEqual(f.state(),before);
  f.setNow(opened-1);assert.equal(f.buy(1002).res,0);assert.deepEqual(f.state(),before);
});

test('limited payment reward and one-time marker roll back together after a partial SQL write',t=>{
  const f=fixture(t);f.p.set('unrelated',{keep:4});const before=f.state(),save=f.repo.saveModule.bind(f.repo);let writes=0;
  f.repo.saveModule=(...args)=>{save(...args);if(++writes===2)throw Error('limited partial SQL');};
  assert.equal(f.buy(1101).res,0);assert.equal(writes,2);assert.deepEqual(f.state(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[12302]);
  f.repo.saveModule=save;assert.equal(f.buy(1101).res,1);const after=f.state();assert.equal(f.buy(1101).res,0);assert.deepEqual(f.state(),after);
});

test('background saves cannot reduce an activated offer or rewrite its deadline',t=>{
  const f=fixture(t);assert.equal(f.buy(1001).res,1);
  const saved=structuredClone(f.p.read<any>('limitedGifts')),offer=structuredClone(saved.offers[1001]);
  saved.offers[1001].bought=0;saved.offers[1001].openedAt-=1;
  f.p.set('limitedGifts',saved);f.p.set('unrelated',{keep:8});
  assert.equal(f.p.flush(true),false);
  assert.equal(f.repo.loadModule<any>(f.p.rid,'limitedGifts',undefined).offers[1001].bought,1);
  const repaired=structuredClone(f.repo.loadModule<any>(f.p.rid,'limitedGifts',undefined));repaired.offers[1001]=offer;
  f.p.set('limitedGifts',repaired);assert.equal(f.p.flush(true),true);
  assert.equal(f.cold().read<any>('limitedGifts').offers[1001].bought,1);
});

test('queries and purchases reject a pending offer that is older than durable rights',t=>{
  const f=fixture(t);assert.equal(f.buy(1001).res,1);
  const durable=structuredClone(f.repo.loadModule<any>(f.p.rid,'limitedGifts',undefined));
  const stale=structuredClone(durable);stale.offers[1001].bought=0;f.p.set('limitedGifts',stale);
  const before=f.state();assert.deepEqual(f.invoke(12305),{gift_list:[]});assert.deepEqual(f.state(),before);
  assert.equal(f.buy(1001).res,0);assert.deepEqual(f.state(),before);
  assert.deepEqual(f.repo.loadModule<any>(f.p.rid,'limitedGifts',undefined),durable);
});

test('real role experience crossing18 opens only its level gift and the deadline survives cold login',t=>{
  const f=fixture(t,17,4);f.p.commitMutation(()=>grantRoleExp(f.ctx(),expMaxFor(data,f.p),false));assert.equal(f.p.lev,18);
  const list=f.invoke(12305).gift_list;assert.deepEqual(list,[{gift_id:7,left_num:1,expire_time:f.now()+7200}]);
  f.setNow(f.now()+3600);f.reenter();assert.deepEqual(f.invoke(12305).gift_list,list);assert.equal(f.buy(1101).res,1);
});

test('partial hero acquisition persistence does not leave an offer, and retry opens it once',t=>{
  const f=fixture(t,17,4),before=f.state(),save=f.repo.saveModule.bind(f.repo);let writes=0;
  f.repo.saveModule=(...args)=>{save(...args);if(++writes===2)throw Error('acquisition partial SQL');};
  assert.throws(()=>f.p.commitMutation(()=>addHero(f.p,105010,1,5)));assert.deepEqual(f.state(),before);
  f.repo.saveModule=save;f.p.commitMutation(()=>addHero(f.p,105010,1,5));assert.equal(f.invoke(12305).gift_list[0].expire_time,f.now()+7200);
});

test('expired windows never renew on repeated warm or cold entry',t=>{
  const f=fixture(t), first=f.invoke(12305).gift_list;f.setNow(f.now()+20000);f.boot();f.reenter();
  const after=f.invoke(12305).gift_list;assert.deepEqual(after.map((r:any)=>r.expire_time),first.map((r:any)=>r.expire_time));
  assert.ok(after.every((r:any)=>r.left_num===0));const before=f.state();assert.equal(f.buy(1001).res,0);assert.deepEqual(f.state(),before);
});

for(const legacy of [{gift_bought:[1]},{gift_bought:[1001]},{limit_gift:[1]},{limit_gift:[1001]}])test(`legacy limited purchase ${JSON.stringify(legacy)} stays claimed through migration`,t=>{
  const f=fixture(t,220,10,legacy);assert.equal(f.invoke(12305).gift_list.find((r:any)=>r.gift_id===1).left_num,0);
  const before=f.state();assert.equal(f.buy(1001).res,0);assert.deepEqual(f.state(),before);
});

for(const raw of ['{broken','null','[]','{}',JSON.stringify({version:1,legacyReconciled:true,offers:{1001:{openedAt:1,expiresAt:2,bought:-1}}})])test(`corrupt limited SQL ${raw} is not concealed by valid cache, query, purchase or saveAll`,t=>{
  const f=fixture(t);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',raw,f.p.rid,'limitedGifts');f.p.set('unrelated',{keep:5});const before=f.state();
  assert.deepEqual(f.invoke(12305),{gift_list:[]});assert.deepEqual(f.state(),before);assert.equal(f.buy(1001).res,0);assert.deepEqual(f.state(),before);
  assert.equal(f.p.saveAll(),false);assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY module'),before.sql);
});

test('actual20006 star upgrade opens six-star offer in the same saved material-consumption transaction',t=>{
  const f=fixture(t,220,5), point=Number(data.record<any>('hero_data','heroBase',105010).point_hero);
  f.p.set('hero',{heroes:[105010,105010,point,105020,105030,105040].map((base,i)=>createHero(base,i+1,1,5)),next_id:7,max_num:100,buy_count:0});
  addItem(f.p,1000050,50000);f.p.flush(true);assert.ok(!f.invoke(12305).gift_list.some((r:any)=>r.gift_id===2));
  const group=(...ids:number[])=>({ids:ids.map(id=>({id})),item_ids:[]});
  assert.equal(f.invoke(20006,{id:1,loss_list:[group(2),group(3),group(4,5,6)]}).res,1);
  assert.equal(f.p.read<any>('hero').heroes.length,1);assert.equal(f.cold().read<any>('hero').heroes[0].star,6);
  assert.equal(f.invoke(12305).gift_list.find((r:any)=>r.gift_id===2).expire_time,f.now()+14400);
  assert.equal(f.buy(1002).res,1);
});

for(const bad of [null,[],{version:1,legacyReconciled:true,offers:{1001:{openedAt:1,expiresAt:2,bought:'0'}}}])test(`invalid pending limited state ${JSON.stringify(bad)} cannot be normalized by a purchase`,t=>{
  const f=fixture(t);f.p.set('limitedGifts',bad);const before=f.state();assert.equal(f.buy(1001).res,0);assert.deepEqual(f.state(),before);
});

test('malformed exact reward and mismatched price reject before debit or claim marker changes',t=>{
  const f=fixture(t),row=data.records<any>('charge_time_limit_gift_data','1')[0],original=structuredClone(row),before=f.state();
  try{row.award={0:{type:'gain',label:'item',base_id:2,num:-1}};assert.equal(f.buy(row.charge_id).res,0);assert.deepEqual(f.state(),before);
    row.award=original.award;row.price++;assert.equal(f.buy(row.charge_id).res,0);assert.deepEqual(f.state(),before);
  }finally{Object.assign(row,original);}
});

test('bulk limited fulfillment rejects the whole quantity before any upfront payment',t=>{
  const f=fixture(t),before=f.state(),recharge=new RechargeModule();
  assert.throws(()=>f.p.commitMutation(()=>recharge.deliverProduct(f.ctx(),1001,2)),/购买上限/);assert.deepEqual(f.state(),before);
});

test('a failed first eligible login leaves no fabricated deadline and retries durably',t=>{
  const f=fixture(t,17,4);f.p.updateRole({lev:18});f.p.set('unrelated',{keep:6});const before=f.state(),save=f.repo.saveModule.bind(f.repo);
  f.repo.saveModule=()=>{throw Error('migration unavailable');};f.boot();assert.deepEqual(f.state(),before);assert.equal(f.p.read('limitedGifts'),undefined);
  f.repo.saveModule=save;f.setNow(f.now()+5);f.boot();assert.equal(f.invoke(12305).gift_list[0].expire_time,f.now()+7200);
  assert.deepEqual(f.cold().read('limitedGifts'),f.p.read('limitedGifts'));
});

test('new activation preserves existing offer timestamps and module metadata',t=>{
  const f=fixture(t,17,5),save=f.p.read<any>('limitedGifts'),first=structuredClone(save.offers[1001]);save.metadata={keep:'limited'};f.p.markDirty('limitedGifts');f.p.flush(true);
  f.setNow(f.now()+60);f.p.commitMutation(()=>addHero(f.p,105010,1,6));
  assert.deepEqual(f.p.read<any>('limitedGifts').offers[1001],first);assert.deepEqual(f.cold().read<any>('limitedGifts').metadata,{keep:'limited'});
  assert.equal(f.p.read<any>('limitedGifts').offers[1002].openedAt,f.now());
});

test('broken historical limited evidence cannot be overwritten or trigger a fresh offer through hero acquisition',t=>{
  const f=fixture(t,17,4,{limit_gift:'bad'});const before=f.state();assert.equal(f.p.read('limitedGifts'),undefined);
  assert.throws(()=>f.p.commitMutation(()=>addHero(f.p,105010,1,5)),/历史购买记录/);assert.deepEqual(f.state(),before);
});
