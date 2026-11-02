import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {RechargeModule} from '../src/game/modules/recharge.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {encodeFrame} from '../src/net/codec.ts';
import {RES_ATTR} from '../src/game/services/attrs.ts';
const schemas=JSON.parse(fs.readFileSync('data/protocol/recv.json','utf8'));
function fixture(initial=true) {
  const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config'),a=repo.findOrCreateAccount({account:'recharge-boundary',zoneId:1});
  const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'充值边界',lev:180,career:0,sex:1,realm:0,gold:0}));
  let now=Date.parse('2026-11-02T23:59:59+08:00')/1000;
  const packets:any[]=[],handlers=new Map<number,any>(),world:any={now:()=>now,deps:{...WORLD_DEPS(data),repo},log:{info(){},warn(){},error(){}}};
  const session:any={player:p,world,send(cmd:number,payload:any){encodeFrame(cmd,schemas[cmd],payload,{fillDefaults:true});packets.push({cmd,payload:structuredClone(payload)});}};
  const module=new RechargeModule();module.register({on:(cmd,h)=>handlers.set(cmd,h)});
  const invoke=(cmd:number,args:any={})=>{packets.length=0;handlers.get(cmd)({cmd,data:args,session,world});return packets.find(p=>p.cmd===cmd)?.payload;};
  const enter=()=>{packets.length=0;module.onEnter({cmd:0,data:{},session,world} as any);};
  if(initial){p.set('wallet',{res:{}});p.set('bag',{items:[],next_id:1000});enter();p.flush(true);}
  const snapshot=()=>({sql:db.all('SELECT * FROM role_module ORDER BY module'),dirty:p.dirtyCount,row:structuredClone(p.row),cache:structuredClone(['recharge','wallet','bag','welfare','unrelated'].map(k=>[k,p.peek(k)]))});
  return {db,repo,p,packets,invoke,enter,snapshot,setNow:(date:string)=>now=Date.parse(date)/1000};
}
test('12301 never creates absent saves or submits unrelated pending and returns only the requested panel',()=>{
  const f=fixture(false);try{f.p.set('unrelated',{keep:1});const before=f.snapshot();assert.equal(f.invoke(12301).is_reward_dfc,0);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[12301]);}finally{f.db.close();}
});
test('12301 projects midnight reset with SQL writes disabled and actual payment commits the same reset once',()=>{
  const f=fixture();try {assert.equal(f.invoke(12302,{reward_id:2}).res,1);assert.equal(f.invoke(12302,{type:3,reward_id:7}).res,1);f.setNow('2026-11-03T00:00:00+08:00');f.p.set('unrelated',{keep:2});const before=f.snapshot(),save=f.repo.saveModule.bind(f.repo);f.repo.saveModule=()=>{throw Error('read-only storage');};
    assert.equal(f.invoke(12301).is_reward_dfc,0);assert.deepEqual(f.snapshot(),before);f.repo.saveModule=save;
    assert.equal(f.invoke(12302,{reward_id:1}).res,1);assert.equal(f.p.read<any>('recharge').daily_date,'2026-11-03');assert.equal(f.p.read<any>('wallet').res[String(RES_ATTR.every_day_charge)],6);
    assert.equal(f.invoke(12302,{type:3,reward_id:7}).res,0);
  }finally{f.db.close();}
});
for(const args of [{reward_id:999999},{reward_id:0},{type:3,reward_id:7},{type:1,reward_id:2}])test(`refused12302 ${JSON.stringify(args)} rolls back daily defaults and pending without any SQL writes`,()=>{
  const f=fixture(false);try{f.p.set('unrelated',{keep:3});const before=f.snapshot();assert.equal(f.invoke(12302,args).res,0);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[12302]);}finally{f.db.close();}
});
test('duplicate first-charge refusal preserves exact claimed ledger and a new-day refusal preserves yesterday state',()=>{
  const f=fixture();try{assert.equal(f.invoke(12302,{reward_id:2}).res,1);assert.equal(f.invoke(12302,{type:1,reward_id:1}).res,1);assert.equal(f.invoke(12302,{type:3,reward_id:7}).res,1);f.p.set('unrelated',{keep:4});const before=f.snapshot();assert.equal(f.invoke(12302,{type:1,reward_id:1}).res,0);assert.deepEqual(f.snapshot(),before);
    f.setNow('2026-11-03T00:00:00+08:00');assert.equal(f.invoke(12302,{type:3,reward_id:7}).res,0);assert.deepEqual(f.snapshot(),before);
  }finally{f.db.close();}
});
for(const key of ['wallet','recharge'])for(const raw of ['{broken','null','[]'])test(`query and login reset preserve malformed durable ${key} ${raw} behind valid pending`,()=>{
  const f=fixture();try{f.p.set('unrelated',{keep:5});f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',raw,f.p.rid,key);const before=f.snapshot();assert.equal(f.invoke(12301).is_reward_dfc,1);assert.deepEqual(f.snapshot(),before);f.enter();assert.deepEqual(f.snapshot(),before);}finally{f.db.close();}
});
for(const key of ['wallet','bag','recharge'])for(const raw of ['{broken','null','[]'])test(`eligible direct first-charge award protects durable ${key} ${raw}`,()=>{
  const f=fixture();try{assert.equal(f.invoke(12302,{reward_id:2}).res,1);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',raw,f.p.rid,key);const before=f.snapshot();assert.equal(f.invoke(12302,{type:3,reward_id:7}).res,0);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[12302]);}finally{f.db.close();}
});
test('first-charge SQL partial-write failure rolls back reward and marker, then retries once',()=>{
  const f=fixture();try{assert.equal(f.invoke(12302,{reward_id:2}).res,1);const before=f.snapshot(),save=f.repo.saveModule.bind(f.repo);let n=0;f.repo.saveModule=(...args)=>{save(...args);if(++n===2)throw Error('after two writes');};assert.equal(f.invoke(12302,{type:3,reward_id:7}).res,0);assert.deepEqual(f.snapshot(),before);f.repo.saveModule=save;assert.equal(f.invoke(12302,{type:3,reward_id:7}).res,1);assert.equal(f.invoke(12302,{type:3,reward_id:7}).res,0);}finally{f.db.close();}
});
