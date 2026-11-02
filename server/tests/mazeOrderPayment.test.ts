import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {GameData} from '../src/data/configLoader.ts';
import {Player} from '../src/game/player.ts';
import {MazeModule, getMaze} from '../src/game/modules/activity/secret.ts';
import {RechargeModule} from '../src/game/modules/recharge.ts';
import {WelfareModule} from '../src/game/modules/welfare.ts';
import {RES_ATTR,resourceLabelOfItem,labelToAttr} from '../src/game/services/attrs.ts';
import {getRes} from '../src/game/services/wallet.ts';
import {countItem} from '../src/game/services/item.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {grantRoleExp,expMaxFor} from '../src/game/modules/role.ts';
import {createHero} from '../src/game/modules/hero.ts';

function fixture(t: any, gold=1980, lev=75) {
  const db=new Db(':memory:'); t.after(()=>db.close()); const repo=new Repo(db), data=new GameData('data/config');
  const a=repo.findOrCreateAccount({account:'maze-order',zoneId:1}); let now=1793592000;
  const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'秘境凭证',lev,career:0,sex:1,realm:1,gold:0}),()=>now);
  p.set('wallet',{res:{[RES_ATTR.gold]:gold}});p.set('bag',{items:[],next_id:1});
  p.set('hero',{heroes:[],next_id:1,max_num:100,buy_count:0});
  const packets:any[]=[],handlers=new Map<number,Function>();
  const world:any={deps:{...WORLD_DEPS(data),repo},now:()=>now,log:{info(){},warn(){},error(){}},getOnline(){},invalidateRank(){},broadcast(){}};
  world.deps.config.simulatedChargeMode='disabled';
  const session:any={player:p,world,send:(cmd:number,value:any)=>packets.push({cmd,value:structuredClone(value)})};
  const ctx=(args={},cmd=20230)=>({world,session,cmd,data:args,reply:session.send});
  const maze=new MazeModule(), recharge=new RechargeModule(), welfare=new WelfareModule();
  for(const m of [maze,recharge,welfare])m.register({on:(cmd,fn)=>handlers.set(cmd,fn)});
  welfare.onEnter(ctx());recharge.onEnter(ctx());(maze as any).onEnter?.(ctx());p.flush(true);packets.length=0;
  const call=(cmd:number,args={})=>{packets.length=0;handlers.get(cmd)!(ctx(args,cmd));return packets.find(v=>v.cmd===cmd)?.value;};
  const credit=()=>structuredClone({wallet:Object.fromEntries(Object.entries(p.read<any>('wallet').res).filter(([key])=>key!==String(RES_ATTR.gold))),recharge:p.read('recharge'),vip:p.row.vip_lev,welfare:p.read('welfare')});
  const snap=()=>({sql:db.all('SELECT * FROM role_module ORDER BY module'),row:structuredClone(p.row),dirty:p.dirtyCount,cache:structuredClone(['maze','wallet','bag','recharge','welfare','unrelated'].map(k=>[k,p.peek(k)]))});
  return {db,repo,data,p,world,maze,recharge,packets,ctx,call,credit,snap,setNow:(value:number)=>{now=value;},buy:(q=1)=>call(12302,{type:0,reward_id:1304,num:q}),order:()=>p.read<any>('maze')?.zl};
}

test('1304 uses its exact maze term, pays upfront1980 then returns the single configured1980 and original bubble',t=>{
  const f=fixture(t),credit=f.credit(); f.call(20230);const end=f.order().end_time;
  assert.equal(f.buy().res,1);assert.equal(getRes(f.p,RES_ATTR.gold),1980);assert.equal(countItem(f.p,20000013),1);
  assert.equal(countItem(f.p,1001123),0);assert.equal(f.order().is_adv,1);assert.equal(f.order().end_time,end);assert.deepEqual(f.credit(),credit);
  assert.equal(f.packets.find(v=>v.cmd===20230)?.value.is_adv,1);
  assert.deepEqual(f.packets.find(v=>v.cmd===17021)?.value.list.map((v:any)=>[v.base_id,v.num]).sort((a:any,b:any)=>a[0]-b[0]),[[2,1980],[20000013,1]]);
  const before=f.snap();assert.equal(f.buy().res,0);assert.deepEqual(f.snap(),before);
});
for(const gold of [0,1979])test(`1304 cannot borrow its rebate from initial balance${gold}`,t=>{const f=fixture(t,gold);const before=f.snap();assert.equal(f.buy().res,0);assert.match(f.packets[0].value.msg,/元宝不足/);assert.deepEqual(f.snap(),before);});
test('1304 level74 and bulk requests cannot activate or create cash progress',t=>{
  const f=fixture(t,10000,74);let before=f.snap();assert.equal(f.buy().res,0);assert.deepEqual(f.snap(),before);
  f.p.updateRole({lev:75});f.maze.onEnter(f.ctx());f.call(20230);before=f.snap();assert.throws(()=>f.p.commitMutation(()=>f.recharge.deliverProduct(f.ctx(),1304,2)),/每期/);assert.deepEqual(f.snap(),before);
});
test('1304 partial SQL failure restores fee, rewards, rights and unrelated pending data and can retry',t=>{
  const f=fixture(t);f.p.set('unrelated',{keep:'pending'});const before=f.snap(),save=f.repo.saveModule.bind(f.repo);let writes=0;
  f.repo.saveModule=(...args)=>{save(...args);if(++writes===2)throw Error('injected partial SQL');};
  assert.equal(f.buy().res,0);assert.equal(writes,2);assert.deepEqual(f.snap(),before);assert.deepEqual(f.packets.map(v=>v.cmd),[12302]);
  f.repo.saveModule=save;assert.equal(f.buy().res,1);
});
for(const term of [1,2,3])test(`maze term${term} claims free and advanced lanes separately with exact configuration and no double claims`,t=>{
  const f=fixture(t);const s=f.order();Object.assign(s,{term_id:term,exp:3000,awards:[],adv_awards:[],is_adv:0});f.p.markDirty('maze');f.p.flush(true);
  const row=f.data.records<any>('maze_order_data','order_award').find(r=>r.term_id===term&&r.value===0)!;
  assert.equal(f.call(20232,{exp:0}).res,1);const afterFree=f.snap();assert.equal(f.call(20232,{exp:0}).res,0);assert.deepEqual(f.snap(),afterFree);
  assert.equal(f.buy().res,1);const gold=getRes(f.p,RES_ATTR.gold);assert.equal(f.call(20232,{exp:0}).res,1);
  assert.deepEqual(f.packets.find(v=>v.cmd===17021)?.value.list.map((v:any)=>[v.base_id,v.num]).sort((a:any,b:any)=>a[0]-b[0]),Object.values<any>(row.award2).map(v=>[v.base_id,v.num]).sort((a,b)=>a[0]-b[0]));
  assert.equal(getRes(f.p,RES_ATTR.gold),gold+Object.values<any>(row.award2).filter(v=>v.base_id===2).reduce((s,v)=>s+v.num,0));
  const after=f.snap();assert.equal(f.call(20232,{exp:0}).res,0);assert.deepEqual(f.snap(),after);
});
test('advanced claim failure does not send a popup or claim marker and retries exact reward once',t=>{
  const f=fixture(t);assert.equal(f.buy().res,1);const before=f.snap(),save=f.repo.saveModule.bind(f.repo);
  f.repo.saveModule=(...args)=>{save(...args);throw Error('claim save fail');};assert.equal(f.call(20232,{exp:0}).res,0);assert.deepEqual(f.snap(),before);assert.deepEqual(f.packets.map(v=>v.cmd),[20232]);
  f.repo.saveModule=save;assert.equal(f.call(20232,{exp:0}).res,1);assert.equal(f.call(20232,{exp:0}).res,0);
});
test('maze purchases and claims persist across cold load and two-day exploration reset without renewing45day expiry',t=>{
  const f=fixture(t);assert.equal(f.buy().res,1);assert.equal(f.call(20232,{exp:0}).res,1);const order=structuredClone(f.order());
  f.setNow(f.world.now()+2*86400);const cold=new Player(f.repo,f.repo.getRole(f.p.rid)!,f.world.now);f.ctx().session.player=cold;
  assert.deepEqual(getMaze(f.ctx(),cold).zl,order);f.ctx().session.player=f.p;f.call(20230);assert.deepEqual(f.order(),order);
});
test('45day expiry advances configured terms and clears only new-cycle progression and rights; repeated queries and cold login never extend deadline',t=>{
  const f=fixture(t);assert.equal(f.buy().res,1);const end=f.order().end_time;f.setNow(end);const info=f.call(20230);
  assert.equal(info.id,2);assert.equal(info.end_time,end+45*86400);assert.equal(info.is_adv,0);assert.equal(info.exp,0);
  const before=f.snap();f.call(20230);assert.deepEqual(f.snap(),before);assert.equal(f.buy().res,1);
  assert.equal(f.order().term_id,2);assert.equal(f.order().end_time,end+45*86400);
  f.setNow(end+90*86400);const last=f.call(20230);assert.equal(last.id,3);assert.equal(last.end_time,end+135*86400);assert.equal(last.is_adv,0);
  f.maze.onEnter(f.ctx());assert.equal(f.order().term_id,3);assert.equal(f.order().end_time,last.end_time);assert.equal(f.order().is_adv,0);
});

test('expired order query projects the next term without committing unrelated pending data',t=>{
  const f=fixture(t);assert.equal(f.buy().res,1);const end=f.order().end_time;f.setNow(end);
  f.p.set('unrelated',{keep:'pending'});const before=f.snap();
  const info=f.call(20230);assert.equal(info.id,2);assert.equal(info.end_time,end+45*86400);assert.equal(info.is_adv,0);
  assert.deepEqual(f.snap(),before);f.call(20230);assert.deepEqual(f.snap(),before);
});
for(const target of ['SQL','cache'])for(const bad of [null,[],{reset_time:0,zl:{exp:-1,awards:[]}},{reset_time:0,zl:{exp:0,awards:[],is_adv:2}}])test(`bad maze ${target} ${JSON.stringify(bad)} cannot become a new paid entitlement`,t=>{
  const f=fixture(t);if(target==='SQL')f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(bad),f.p.rid,'maze');else f.p.set('maze',bad);
  const before=f.snap();assert.equal(f.buy().res,0);assert.deepEqual(f.snap(),before);assert.equal(f.call(20232,{exp:0}).res,0);assert.deepEqual(f.snap(),before);assert.equal(f.call(20230).status,0);assert.deepEqual(f.snap(),before);
});
test('warm valid cache cannot overwrite unreadable maze SQL on query, purchase or saveAll',t=>{
  const f=fixture(t);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','{broken',f.p.rid,'maze');const before=f.snap();
  assert.equal(f.buy().res,0);assert.deepEqual(f.snap(),before);assert.equal(f.call(20230).status,0);assert.deepEqual(f.snap(),before);assert.equal(f.p.saveAll(),false);
  assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY module'),before.sql);
});
test('actual level74 to75 activates a durable45day window inside the level-up transaction and retries a failed save',t=>{
  const f=fixture(t,1980,74);f.p.set('role',{exp:0});f.p.flush(true);const before=f.snap(),save=f.repo.saveModule.bind(f.repo);
  f.repo.saveModule=(...args)=>{save(...args);throw Error('level save fail');};
  assert.throws(()=>f.p.commitMutation(()=>grantRoleExp(f.ctx(),expMaxFor(f.data,f.p),false)),/level save/);assert.deepEqual(f.snap(),before);
  f.repo.saveModule=save;f.p.commitMutation(()=>grantRoleExp(f.ctx(),expMaxFor(f.data,f.p),false));assert.equal(f.p.lev,75);assert.equal(f.order().end_time,f.world.now()+45*86400);
  const cold=new Player(f.repo,f.repo.getRole(f.p.rid)!);assert.deepEqual(cold.read<any>('maze').zl,f.order());assert.equal(f.buy().res,1);
});
test('real maze victory adds ten order experience atomically and never credits a repeated settlement',t=>{
  const f=fixture(t);f.p.set('hero',{heroes:[createHero(205040,1,75,10)],next_id:2,max_num:100,buy_count:0});f.p.set('formation',{pos:{1:1}});
  f.call(20202,{index:12,op_type:1});f.call(20206,{index:12});const mz=getMaze(f.ctx(),f.p);mz.events[12].enemy!.scale=.000001;f.p.markDirty('maze');f.p.flush(true);
  const before=f.snap(),save=f.repo.saveModule.bind(f.repo);let writes=0;
  f.repo.saveModule=(...args)=>{save(...args);if(++writes===2)throw Error('real event fail');};assert.equal(f.call(20205,{index:12}).res,0);assert.deepEqual(f.snap(),before);
  f.repo.saveModule=save;assert.equal(f.call(20205,{index:12}).res,1);assert.equal(f.packets.find(v=>v.cmd===14002)?.value.result,1);assert.equal(f.order().exp,10);
  const after=f.snap();assert.equal(f.call(20205,{index:12}).res,0);assert.deepEqual(f.snap(),after);
});
test('an expired-period purchase failure retains the previous rights and deadline, then retry advances once',t=>{
  const f=fixture(t);assert.equal(f.buy().res,1);const end=f.order().end_time;f.setNow(end);const before=f.snap(),save=f.repo.saveModule.bind(f.repo);let writes=0;
  f.repo.saveModule=(...args)=>{save(...args);if(++writes===2)throw Error('expiry save fail');};assert.equal(f.buy().res,0);assert.deepEqual(f.snap(),before);
  f.repo.saveModule=save;assert.equal(f.buy().res,1);assert.equal(f.order().term_id,2);assert.equal(f.order().end_time,end+45*86400);assert.equal(f.order().is_adv,1);
});
for(const term of [1,2,3])test(`all31 exact term${term} milestones deliver both configured lanes once and persist complete claim lists`,t=>{
  const f=fixture(t);Object.assign(f.order(),{term_id:term,exp:1200});f.p.markDirty('maze');f.p.flush(true);assert.equal(f.buy().res,1);
  const rows=f.data.records<any>('maze_order_data','order_award').filter(r=>r.term_id===term).sort((a,b)=>a.value-b.value);assert.equal(rows.length,31);
  const credit=f.credit(),totals=new Map<number,number>();
  const previousWallet=structuredClone(f.p.read<any>('wallet').res);
  for(const row of rows)for(const d of [...Object.values<any>(row.award),...Object.values<any>(row.award2)])totals.set(d.base_id,(totals.get(d.base_id)??0)+d.num);
  const previousItems=new Map([...totals.keys()].map(id=>[id,countItem(f.p,id)]));
  for(const row of rows){assert.equal(f.call(20232,{exp:row.value}).res,1);const actual=f.packets.find(v=>v.cmd===17021)?.value.list;
    const merged=new Map<number,number>();for(const d of [...Object.values<any>(row.award),...Object.values<any>(row.award2)])merged.set(d.base_id,(merged.get(d.base_id)??0)+d.num);
    assert.deepEqual(actual.sort((a:any,b:any)=>a.base_id-b.base_id),[...merged].map(([base_id,num])=>({base_id,num})).sort((a,b)=>a.base_id-b.base_id));
    const before=f.snap();assert.equal(f.call(20232,{exp:row.value}).res,0);assert.deepEqual(f.snap(),before);
  }assert.deepEqual(f.order().awards,rows.map(r=>r.value));assert.deepEqual(f.order().adv_awards,rows.map(r=>r.value));
  const expectedWallet={...previousWallet};
  for(const [id,num]of totals){const label=resourceLabelOfItem(id);if(label){const attr=labelToAttr(label)!;expectedWallet[attr]=(expectedWallet[attr]??0)+num;}else assert.equal(countItem(f.p,id),previousItems.get(id)!+num);}
  assert.deepEqual(f.p.read<any>('wallet').res,expectedWallet);
  assert.deepEqual(f.p.read('recharge'),credit.recharge);assert.deepEqual(f.p.read('welfare'),credit.welfare);assert.equal(f.p.row.vip_lev,credit.vip);
  assert.deepEqual(new Player(f.repo,f.repo.getRole(f.p.rid)!).read<any>('maze').zl,f.order());
});
