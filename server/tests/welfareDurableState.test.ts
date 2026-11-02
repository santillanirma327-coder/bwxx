import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WelfareModule } from '../src/game/modules/welfare.ts';
import { RechargeModule } from '../src/game/modules/recharge.ts';
import { getSave } from '../src/game/services/welfareState.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { encodeFrame } from '../src/net/codec.ts';
const schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json','utf8'));
const queries = [30101,30105,30108,30112,30116,30118,12303];
function fixture() {
  const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config'),a=repo.findOrCreateAccount({account:'welfare-durable',zoneId:1});
  const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'坏档保护',lev:180,career:0,sex:1,realm:0,gold:0}));
  getSave(p);p.set('wallet',{res:{}});p.set('bag',{items:[],next_id:1});p.flush(true);
  const packets:any[]=[],handlers=new Map<number,any>(),world:any={now:()=>Date.parse('2026-11-02T12:00:00+08:00')/1000,deps:{...WORLD_DEPS(data),repo},log:{info(){},warn(){},error(){}}};
  const session:any={player:p,world,send(cmd:number,payload:any){encodeFrame(cmd,schemas[cmd],payload,{fillDefaults:false});packets.push({cmd,payload:structuredClone(payload)});}};
  new WelfareModule().register({on:(cmd,h)=>handlers.set(cmd,h)});new RechargeModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
  const invoke=(cmd:number,args:any={})=>{packets.length=0;handlers.get(cmd)({cmd,data:args,session,world});return packets.find(p=>p.cmd===cmd)?.payload;};
  const snapshot=()=>({sql:db.all('SELECT * FROM role_module ORDER BY module'),dirty:p.dirtyCount,row:structuredClone(p.row),cache:structuredClone(['welfare','wallet','bag','recharge','unrelated'].map(k=>[k,p.peek(k)]))});
  return {db,repo,p,session,packets,invoke,snapshot};
}
for(const raw of ['{broken','null','[]']) for(const cmd of [...queries,30102,30103,30104,30107,30114,30115,30117,30119,12304,12302]) test(`welfare ${cmd} never replaces bad SQL ${raw} behind valid pending cache`,()=>{
  const f=fixture();try {
    f.p.read<any>('welfare').accDays=3;f.p.markDirty('welfare');f.p.set('unrelated',{keep:7});
    f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',raw,f.p.rid,'welfare');const before=f.snapshot();
    const result=f.invoke(cmd,cmd===12302?{reward_id:1}:{});assert.ok(result);if(!queries.includes(cmd))assert.equal(result.res,0);
    assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[cmd]);
  }finally{f.db.close();}
});
for(const bad of [{cards:'bad'},{cards:[null]},{accDays:-1},{premiumGot:'bad'},{giftBought:{46:-1}},{funds:{1:{isReach:1,isReward:2}}}]) test(`malformed welfare fields preserve durable claim evidence ${JSON.stringify(bad)}`,()=>{
  const f=fixture();try {f.repo.saveModule(f.p.rid,'welfare',bad);const before=f.snapshot();assert.equal(f.invoke(30102).res,0);assert.deepEqual(f.snapshot(),before);}finally{f.db.close();}
});
test('legal pending welfare still supplies queries and new claims after independent SQL checks',()=>{
  const f=fixture();try {const w=f.p.read<any>('welfare');w.cycleKey='2026-11';w.lastSignDay='2026-11-01';w.accDays=3;w.contDays=1;f.p.markDirty('welfare');assert.equal(f.invoke(30101).acc_days,3);assert.equal(f.invoke(30102).res,1);assert.equal(f.repo.loadModule<any>(f.p.rid,'welfare',null).accDays,4);}finally{f.db.close();}
});
test('invalid pending welfare cannot be hidden by valid SQL or normalized by queries',()=>{
  const f=fixture();try {f.p.set('welfare',{cards:'bad'});const before=f.snapshot();assert.deepEqual(f.invoke(30105),{card_list:[]});assert.equal(f.invoke(30102).res,0);assert.deepEqual(f.snapshot(),before);}finally{f.db.close();}
});
test('legacy absent welfare fields and millisecond card expiry retain their existing supported migration',()=>{
  const f=fixture();try {
    f.p.set('welfare',{cards:[{cardId:103002,expire:Date.parse('2026-11-10T12:00:00+08:00'),isAward:1,charge:128,buyTimes:1}]});f.p.flush(true);
    const card=f.invoke(30105).card_list.find((c:any)=>c.card_id===103002);assert.equal(card.expire,Date.parse('2026-11-10T12:00:00+08:00')/1000);assert.equal(card.is_award,1);
    assert.equal(f.invoke(30107,{card_id:103002}).res,0);assert.equal(f.repo.loadModule<any>(f.p.rid,'welfare',null).cards[0].expire,card.expire*1000);
    new WelfareModule().onEnter({cmd:0,data:{},session:f.session,world:f.session.world} as any);
    assert.equal(f.repo.loadModule<any>(f.p.rid,'welfare',null).cards[0].expire,card.expire);
  }finally{f.db.close();}
});
