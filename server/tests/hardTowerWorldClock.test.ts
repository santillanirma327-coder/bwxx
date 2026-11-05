import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { RgmanModule, getRgmanSave } from '../src/game/modules/rgman.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data=new GameData('data/config'),ts=(day:string)=>Date.parse(day+'+08:00')/1000;
function fixture(t:any){
  const db=new Db(':memory:');t.after(()=>db.close());const repo=new Repo(db),a=repo.findOrCreateAccount({account:'hard-clock',zoneId:1});
  const row=repo.createRole({accountId:a.id,zoneId:1,name:'困难时钟',lev:330,career:0,sex:1,realm:0,gold:0});let p=new Player(repo,row),now=ts('2030-06-10T23:59:59');
  p.set('wallet',{res:{'-3':600}});p.set('rgman',{hard_pass:20,day:'2030-06-10',free_used:2,buy:3,buy_used:3,draws:[20],emb:{44:{1:1},45:{1:2}},metadata:{keep:7}});assert.ok(p.flush(true));
  const handlers=new Map<number,any>(),packets:any[]=[],world:any={deps:{...WORLD_DEPS(data),repo},now:()=>now,log:{info(){},error(){}},getOnline(){}};
  const session:any={get player(){return p;},send:(cmd:number,value:any)=>packets.push({cmd,data:structuredClone(value)})};new RgmanModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
  const call=(cmd=11301,args:any={is_hard:1})=>{packets.length=0;handlers.get(cmd)({cmd,data:args,world,session});return packets.findLast(v=>v.cmd===cmd)?.data;};
  return{db,repo,world,call,get p(){return p;},now:(value:number)=>{now=value;},cold(){p=new Player(repo,repo.getRole(row.rid)!);},sql:()=>db.all('SELECT module,data,updated_at FROM role_module WHERE rid=? ORDER BY module',row.rid)};
}
test('pure hard tower reads retain stored daily counters, dates and dirty state independent of the host date',t=>{
  const f=fixture(t),before=f.sql(),s=structuredClone(f.p.read('rgman'));assert.deepEqual(getRgmanSave(f.p),s);assert.ok(f.p.flush(true));assert.deepEqual(f.sql(),before);
});
test('explicit Shanghai midnight resets hard sweep quotas exactly once and keeps permanent progress, claims and formation',t=>{
  const f=fixture(t);assert.equal(f.call().free_complete_times,0);assert.equal(f.call().day_buy_complete_times,3);
  f.now(ts('2030-06-11T00:00:00'));const next=f.call();assert.equal(next.free_complete_times,2);assert.equal(next.day_buy_complete_times,0);assert.equal(next.buy_complete_times,0);
  const s=f.p.read<any>('rgman');assert.equal(s.day,'2030-06-11');assert.equal(s.hard_pass,20);assert.deepEqual(s.draws,[20]);assert.deepEqual(s.emb,{44:{1:1},45:{1:2}});assert.deepEqual(s.metadata,{keep:7});
  assert.equal(f.call(11307,{is_hard:1,buy_type:0}).res,1);assert.equal(f.p.read<any>('wallet').res['-3'],580);f.cold();assert.equal(f.call().day_buy_complete_times,1);
});
test('backwards world clock cannot refill hard sweep counters or reopen capped purchases through warm or cold reads',t=>{
  const f=fixture(t),before=f.sql();f.now(ts('2030-06-09T12:00:00'));assert.equal(f.call().free_complete_times,0);assert.equal(f.call(11307,{is_hard:1,buy_type:0}).res,0);assert.deepEqual(f.sql(),before);
  f.cold();assert.equal(f.call().day_buy_complete_times,3);assert.equal(f.p.read<any>('rgman').day,'2030-06-10');assert.ok(f.p.flush(true));assert.deepEqual(f.sql(),before);
});
for(const legacy of ['2030-6-10','2030-06-10'])test(`legacy date ${legacy} retains same-day use and normalizes only on an explicit world-clock entry`,t=>{
  const f=fixture(t);f.p.set('rgman',{...f.p.read<any>('rgman'),day:legacy});assert.ok(f.p.flush(true));const before=f.sql();assert.equal(getRgmanSave(f.p).day,legacy);assert.deepEqual(f.sql(),before);
  assert.equal(f.call().day_buy_complete_times,3);assert.equal(f.p.read<any>('rgman').day,'2030-06-10');assert.equal(f.call(11307,{is_hard:1,buy_type:0}).res,0);
});
for(const zone of ['UTC','America/Los_Angeles','Asia/Shanghai'])test(`hard tower day follows Shanghai midnight under host TZ=${zone}`,t=>{
  const previous=process.env.TZ;process.env.TZ=zone;try{const f=fixture(t);assert.equal(f.call().free_complete_times,0);f.now(ts('2030-06-11T00:00:00'));assert.equal(f.call().free_complete_times,2);assert.equal(f.p.read<any>('rgman').day,'2030-06-11');}finally{if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;}
});
