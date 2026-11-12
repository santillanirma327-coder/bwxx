import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {readFileSync} from 'node:fs';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {SevenGoalModule} from '../src/game/modules/sevenGoal.ts';
import {sevenGoalState,saveSevenGoal} from '../src/game/services/sevenGoalState.ts';
import {sevenGoalCatalog} from '../src/game/services/sevenGoalRules.ts';
import {encodeFrame} from '../src/net/codec.ts';
import {countItem} from '../src/game/services/item.ts';

const schemas=JSON.parse(readFileSync('data/protocol/recv.json','utf8')),data=new GameData('data/config');
const created=Date.parse('2026-11-01T10:00:00+08:00')/1000;
function fixture(t:TestContext) {
  const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());let now=created;
  const a=repo.findOrCreateAccount({account:'goal-protocol',zoneId:1}),row=repo.createRole({accountId:a.id,zoneId:1,name:'七日原子',lev:150,career:0,sex:1,realm:1,gold:0});
  db.run('UPDATE role SET created_at=? WHERE rid=?',created,row.rid);let p=new Player(repo,repo.getRole(row.rid)!,()=>now);
  p.set('wallet',{res:{'-3':10000}});p.set('bag',{next_id:1,items:[]});assert.ok(p.flush(true));
  const packets:{cmd:number;data:any}[]=[],errors:string[]=[],module=new SevenGoalModule(),handlers=new Map<number,any>();
  const world:any={deps:{...WORLD_DEPS(data),repo},modules:[module],now:()=>now,log:{info(){},warn(e:string){errors.push(e);},error(e:string){errors.push(e);}},getOnline(){},invalidateRank(){}};
  const session:any={world,get player(){return p;},send(cmd:number,value:any){
    if(cmd>=30901&&cmd<=30906)assert.ok(encodeFrame(cmd,schemas[cmd],value,{fillDefaults:false}).length>6);
    packets.push({cmd,data:structuredClone(value)});
  }},ctx:any={world,session,cmd:0,data:{},reply(){}};
  module.register({on:(cmd,h)=>handlers.set(cmd,h)});
  const call=(cmd=30901,args={})=>{packets.length=0;handlers.get(cmd)({...ctx,cmd,data:args});return packets.findLast(p=>p.cmd===cmd)?.data;};
  return {db,repo,world,ctx,module,handlers,packets,errors,get p(){return p;},call,
    enter(){packets.length=0;module.onEnter(ctx);},clock(value:number){now=value;},day(n:number){now=created+(n-1)*86400;},
    cold(){p=new Player(repo,repo.getRole(row.rid)!,()=>now);},state:()=>sevenGoalState(ctx),
    seedClaims(n:number){const s=sevenGoalState(ctx),catalog=sevenGoalCatalog(data);for(const task of catalog.tasks.slice(0,n))s.tasks[task.id]={progress:task.value,claimed:true};p.commitMutation(()=>saveSevenGoal(ctx,s));},
    sql:()=>db.all('SELECT * FROM role_module ORDER BY module'),last:(cmd:number)=>packets.findLast(p=>p.cmd===cmd)?.data};
}
test('only four original receives are registered and repeated query is strict-wire/read-only with no invented login',t=>{
  const f=fixture(t);assert.deepEqual([...f.handlers.keys()],[30901,30904,30905,30906]);f.p.set('unrelated',{keep:3});const before=f.sql();
  for(let i=0;i<3;i++){const panel=f.call();assert.equal(panel.day,1);assert.equal(panel.day_list.length,7);assert.equal(panel.finish_num,0);assert.equal(panel.day_list[0].task_list[0].status,0);assert.equal(panel.day_list[6].task_list[0].status,0);}
  assert.deepEqual(f.sql(),before);assert.equal(f.p.dirtyCount,1);assert.equal(f.p.read('sevenGoal'),undefined);
});
test('real enter records only the actual day, task receipt precedes success and claimed task never receives a resetting 30903',t=>{
  const f=fixture(t);f.enter();assert.deepEqual(f.p.read<any>('sevenGoal').logins,[1]);assert.equal(f.last(30901).day_list[0].task_list[0].status,1);
  const send=f.ctx.session.send;f.ctx.session.send=(cmd:number,value:any)=>{if(cmd===30904&&value.res===1)assert.equal(new Player(f.repo,f.repo.getRole(f.p.rid)!).read<any>('sevenGoal').tasks[1].claimed,true);send(cmd,value);};
  assert.equal(f.call(30904,{task_id:1}).res,1);assert.equal(f.last(30902).finish_num,1);assert.equal(f.last(30901).day_list[0].task_list[0].status,2);assert.ok(f.last(17021));assert.equal(f.packets.some(p=>p.cmd===30903&&p.data.task_id===1),false);
  f.cold();const before=f.sql();assert.equal(f.call(30904,{task_id:1}).res,0);assert.deepEqual(f.sql(),before);
  f.day(4);f.enter();assert.deepEqual(f.p.read<any>('sevenGoal').logins,[1,4]);assert.equal(f.last(30901).day_list[1].task_list[0].status,0);assert.equal(f.last(30901).day_list[3].task_list[0].status,1);
});
test('level task chains enforce previous claims while finish_num counts only actual receipts',t=>{
  const f=fixture(t);f.enter();const before=f.sql();assert.equal(f.call(30904,{task_id:10}).res,0);assert.deepEqual(f.sql(),before);
  for(const id of [9,10,11,12,13,14]){assert.equal(f.call(30904,{task_id:id}).res,1);assert.equal(f.last(30902).finish_num,id-8);
    const updates=f.packets.filter(p=>p.cmd===30903).map(p=>p.data.task_id);assert.equal(updates.includes(id),false);if(id<14)assert.ok(updates.includes(id+1));for(const locked of [15,16,17,85])assert.equal(updates.includes(locked),false);}
  assert.equal(f.call().finish_num,6);assert.equal(f.call(30904,{task_id:14}).res,0);
  f.cold();assert.equal(f.call().finish_num,6);assert.equal(f.last(30901).day_list[0].task_list.at(-1).status,2);
});
test('future tasks/gifts and unmet tasks reject without saving migration/defaults or unrelated pending',t=>{
  const f=fixture(t);f.p.set('unrelated',{pending:7});const before=f.sql();
  for(const [cmd,args] of [[30904,{task_id:15}],[30904,{task_id:3}],[30905,{treasure_id:1}],[30906,{gift_id:4}],[30906,{gift_id:999}],[30904,{task_id:'9'}]])assert.equal(f.call(cmd as number,args as any).res,0);
  assert.deepEqual(f.sql(),before);assert.equal(f.p.read('sevenGoal'),undefined);assert.equal(f.p.dirtyCount,1);
});
test('free and priced original gifts persist exact items/150 gold and quota across cold relogin',t=>{
  const f=fixture(t);assert.equal(f.call(30906,{gift_id:1}).res,1);assert.equal(f.last(30906).remain_num,0);assert.equal(countItem(f.p,1000050),20);assert.equal(f.p.read<any>('wallet').res['-3'],10000);
  assert.equal(f.call(30906,{gift_id:2}).res,1);assert.equal(countItem(f.p,1000050),320);assert.equal(f.p.read<any>('wallet').res['-3'],9850);
  f.cold();const before=f.sql();for(const id of [1,2])assert.equal(f.call(30906,{gift_id:id}).res,0);assert.deepEqual(f.sql(),before);assert.equal(f.call().day_list[0].gift_list[1].remain_num,0);
});
test('insufficient money and changed wallet SQL refuse paid gift with no quota spent and no success effects',t=>{
  const f=fixture(t);f.p.set('wallet',{res:{'-3':149}});f.p.flush(true);const before=f.sql();assert.equal(f.call(30906,{gift_id:2}).res,0);assert.deepEqual(f.sql(),before);assert.equal(f.last(17021),undefined);
  f.p.read('wallet');f.repo.saveModule(f.p.rid,'wallet',{res:{'-3':1000},external:7});const changed=f.sql();assert.equal(f.call(30906,{gift_id:2}).res,0);assert.deepEqual(f.sql(),changed);
});
for(const key of ['hero','dungeon','hangup','treasure','travel','recharge']) {
  test('valid newer SQL evidence also refuses stale pending reward evaluation: '+key,t=>{
    const f=fixture(t),sources:any={hero:{heroes:[],next_id:1,max_num:100,buy_count:0},dungeon:{his:{}},hangup:{passCount:0},treasure:{boards:{},accDraw:0},travel:{events:[],seq:1,finished:[],freeUsed:0,lastRefresh:0},recharge:{total_yuan:0,vip_cum:{}}};
    f.p.set(key,sources[key]);assert.ok(f.p.flush(true));f.call();
    f.repo.saveModule(f.p.rid,key,{...sources[key],newEvidence:{keep:7}});const before=f.sql();
    assert.equal(f.call(30906,{gift_id:2}).res,0);assert.deepEqual(f.sql(),before);assert.equal(f.last(17021),undefined);
  });
}
for(const boundary of ['wallet','stack','instance']) {
  test('economic native limit refuses the complete goal settlement without consuming eligibility: '+boundary,t=>{
    const f=fixture(t);let cmd=30906,args:any={gift_id:1};
    if(boundary==='wallet'){f.p.set('wallet',{res:{'-3':10000,'-2':0xffffffff-19999}});cmd=30904;args={task_id:9};}
    if(boundary==='stack')f.p.set('bag',{next_id:2,items:[{id:1,base_id:1000050,num:0x7fffffff-19,bind:1}]});
    if(boundary==='instance')f.p.set('bag',{next_id:0x80000000,items:[]});
    assert.ok(f.p.flush(true));const before=f.sql();assert.equal(f.call(cmd,args).res,0);assert.deepEqual(f.sql(),before);assert.equal(f.last(17021),undefined);assert.equal(f.last(12011),undefined);assert.equal(f.p.read('sevenGoal'),undefined);
  });
}
test('exact native resource and stack limits remain claimable and survive cold reload',t=>{
  const f=fixture(t);f.p.set('wallet',{res:{'-3':10000,'-2':0xffffffff-20000}});f.p.set('bag',{next_id:2,items:[{id:1,base_id:1000050,num:0x7fffffff-20,bind:1}]});f.p.flush(true);
  assert.equal(f.call(30904,{task_id:9}).res,1);assert.equal(f.p.read<any>('wallet').res['-2'],0xffffffff);assert.equal(f.call(30906,{gift_id:1}).res,1);f.cold();assert.equal(countItem(f.p,1000050),0x7fffffff);
});
test('candidate legacy receipts are retained while old unclaimed trial progress is ignored through the real handlers',t=>{
  const f=fixture(t);f.day(7);f.p.set('sevenGoal',{tasks:{1:{progress:1,status:2},73:{progress:999,status:1}},gifts:{1:1},treasure:[1]});assert.ok(f.p.flush(true));f.cold();const before=f.sql(),panel=f.call();
  assert.equal(panel.finish_num,1);assert.equal(panel.day_list[5].task_list.find((t:any)=>t.task_id===73).progress,0);assert.equal(panel.day_list[0].gift_list[0].remain_num,0);
  for(const [cmd,args] of [[30904,{task_id:1}],[30904,{task_id:73}],[30905,{treasure_id:1}],[30906,{gift_id:1}]])assert.equal(f.call(cmd as number,args as any).res,0);assert.deepEqual(f.sql(),before);
  assert.equal(f.call(30906,{gift_id:2}).res,1);f.cold();const save=f.p.read<any>('sevenGoal');assert.equal(save.tasks[1].claimed,true);assert.deepEqual(save.chests,[1]);assert.equal(save.gifts[1],1);assert.equal(save.gifts[2],1);assert.equal(save.legacy.tasks[73].progress,999);
});
test('chest receipts follow the original prefix and count claimed tasks, preserving unreachable original threshold100',t=>{
  const f=fixture(t);f.day(7);f.seedClaims(19);const before=f.sql();assert.equal(f.call(30905,{treasure_id:1}).res,0);assert.deepEqual(f.sql(),before);
  f.seedClaims(20);assert.equal(f.call(30905,{treasure_id:2}).res,0);assert.equal(f.call(30905,{treasure_id:1}).res,1);assert.deepEqual(f.last(30901).treasure_list,[{treasure_id:1}]);
  f.seedClaims(98);for(const id of [2,3])assert.equal(f.call(30905,{treasure_id:id}).res,1);
  const earned=f.sql();assert.equal(f.call(30905,{treasure_id:4}).res,0);assert.equal(f.call().finish_num,98);assert.deepEqual(f.sql(),earned);f.cold();assert.deepEqual(f.call().treasure_list.map((x:any)=>x.treasure_id),[1,2,3]);
});
for(const [cmd,args] of [[30904,{task_id:9}],[30905,{treasure_id:1}],[30906,{gift_id:2}]] as const) {
  test('partial SQL restores awards, wallet, receipt and pending work for '+cmd,t=>{
    const f=fixture(t);if(cmd===30905){f.day(7);f.seedClaims(20);}f.p.set('unrelated',{pending:8});const before=f.sql(),original=f.repo.saveModule.bind(f.repo);
    f.repo.saveModule=(...args)=>{original(...args);if(args[1]==='sevenGoal')throw Error('injected partial SQL');};
    assert.equal(f.call(cmd,args).res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.read('unrelated'),{pending:8});assert.equal(f.p.dirtyCount,1);assert.equal(f.last(17021),undefined);assert.equal(f.last(30902),undefined);assert.equal(f.last(12011),undefined);
    f.repo.saveModule=original;assert.equal(f.call(cmd,args).res,1);f.cold();const after=f.sql();assert.equal(f.call(cmd,args).res,0);assert.deepEqual(f.sql(),after);
  });
}
test('day eight is claim-only; expiry observed on query is read-only and cannot reopen during same-process rollback',t=>{
  const f=fixture(t);f.enter();f.day(8);f.enter();assert.deepEqual(f.p.read<any>('sevenGoal').logins,[1]);assert.equal(f.call(30906,{gift_id:19}).res,1);
  f.day(9);const before=f.sql();assert.equal(f.call().end_time,0);assert.deepEqual(f.sql(),before);f.day(7);assert.equal(f.call().end_time,0);assert.equal(f.call(30904,{task_id:9}).res,0);assert.deepEqual(f.sql(),before);
});
test('closed login persists its observation across real Player reload and rollback without renewing gifts or missed logins',t=>{
  const f=fixture(t);f.enter();f.day(9);f.enter();const before=f.sql();f.day(2);f.cold();assert.equal(f.call(30906,{gift_id:4}).res,0);assert.equal(f.call().end_time,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.read<any>('sevenGoal').logins,[1]);
});
test('claim-only day eight followed by a cold rollback cannot invent the missed seventh login',t=>{
  const f=fixture(t);f.enter();f.day(8);f.enter();assert.deepEqual(f.p.read<any>('sevenGoal').logins,[1]);
  f.day(7);f.cold();f.enter();assert.deepEqual(f.p.read<any>('sevenGoal').logins,[1]);assert.equal(f.call().day_list[6].task_list[0].status,0);assert.equal(f.call(30904,{task_id:85}).res,0);
});
for(const observed of [2,3,4,5,6,7,8,9])test('all earlier calendar-day rollbacks preserve only actually observed logins after day '+observed,t=>{
  const f=fixture(t);f.enter();f.day(observed);f.enter();const expected=observed<=7?[1,observed]:[1];assert.deepEqual(f.p.read<any>('sevenGoal').logins,expected);
  for(let day=1;day<observed;day++){f.day(day);f.cold();f.enter();assert.deepEqual(f.p.read<any>('sevenGoal').logins,expected,'rolled day '+day);}
  if(observed<7){f.day(observed+1);f.enter();assert.deepEqual(f.p.read<any>('sevenGoal').logins,[...expected,observed+1]);}
});
for(const key of ['wallet','bag','recharge','hero','dungeon','hangup','treasure','travel','sevenGoal']) {
  test('bad actual SQL is not masked by a healthy warm pending source: '+key,t=>{
    const f=fixture(t),sources:any={hero:{heroes:[],next_id:1,max_num:100,buy_count:0},dungeon:{his:{}},hangup:{passCount:0},treasure:{boards:{},accDraw:0},travel:{events:[],seq:1,finished:[],freeUsed:0,lastRefresh:0},recharge:{total_yuan:0,vip_cum:{}}};
    if(sources[key]){f.p.set(key,sources[key]);assert.ok(f.p.flush(true));}f.enter();f.call();const pending=f.p.read(key);
    f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','{broken',f.p.rid,key);
    if(pending!==undefined)f.p.set(key,structuredClone(pending));const before=f.sql();assert.equal(f.call(30906,{gift_id:2}).res,0);assert.deepEqual(f.sql(),before);assert.equal(f.last(17021),undefined);
  });
}
