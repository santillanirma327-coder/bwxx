import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {WelfareModule} from '../src/game/modules/welfare.ts';
import {getSave} from '../src/game/services/welfareState.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {encodeFrame} from '../src/net/codec.ts';
const schemas=JSON.parse(fs.readFileSync('data/protocol/recv.json','utf8'));
const queries=[30101,30105,30108,30112,30116,30118,12303];
function fixture(existing=false) {
  const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config'),a=repo.findOrCreateAccount({account:'welfare-read',zoneId:1});
  const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'只读福利',lev:180,career:0,sex:1,realm:0,gold:0}));
  let now=Date.parse('2026-11-02T12:00:00+08:00')/1000;
  const packets:any[]=[],handlers=new Map<number,any>(),world:any={now:()=>now,deps:{...WORLD_DEPS(data),repo},log:{info(){},warn(){},error(){}}};
  const session:any={player:p,world,send(cmd:number,payload:any){encodeFrame(cmd,schemas[cmd],payload,{fillDefaults:false});packets.push({cmd,payload:structuredClone(payload)});}};
  const module=new WelfareModule();module.register({on:(cmd,h)=>handlers.set(cmd,h)});
  if(existing){const w=getSave(p);Object.assign(w,{cycleKey:'2026-10',dailyKey:'2026-11-01',lastSignDay:'2026-10-31',accDays:20,contDays:3,contAwardGot:[3],cards:[{cardId:103002,expire:now+86400,isAward:1,charge:98,buyTimes:1}]});p.markDirty('welfare');p.flush(true);}
  const invoke=(cmd:number,args:any={})=>{packets.length=0;handlers.get(cmd)({cmd,data:args,world,session});return packets.find(p=>p.cmd===cmd)?.payload;};
  const snapshot=()=>({sql:db.all('SELECT * FROM role_module ORDER BY module'),row:structuredClone(p.row),dirty:p.dirtyCount,cache:structuredClone(['welfare','wallet','bag','recharge','unrelated'].map(k=>[k,p.peek(k)]))});
  return {db,repo,p,data,world,session,packets,invoke,snapshot,enter:()=>module.onEnter({cmd:0,data:{},world,session} as any),setNow:(s:string)=>now=Date.parse(s)/1000};
}
for(const existing of [false,true])for(const cmd of queries)test(`welfare query ${cmd} preserves ${existing?'rollover state':'missing saves'} and all unrelated pending`,()=>{
  const f=fixture(existing);try {f.p.set('unrelated',{pending:4});const before=f.snapshot();assert.ok(f.invoke(cmd));assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[cmd]);}finally{f.db.close();}
});
test('welfare queries require no SQL writes even when storage writes fail',()=>{
  const f=fixture(true);try {f.repo.saveModule=()=>{throw Error('read-only database');};const before=f.snapshot();for(const cmd of queries)assert.ok(f.invoke(cmd));assert.deepEqual(f.snapshot(),before);}finally{f.db.close();}
});
test('month and daily query rollover matches subsequent successful settlement without editing the old claim ledger',()=>{
  const f=fixture(true);try {const before=f.snapshot();assert.equal(f.invoke(30101).acc_days,0);assert.equal(f.invoke(30105).card_list.find((v:any)=>v.card_id===103002).is_award,0);assert.deepEqual(f.snapshot(),before);
    assert.equal(f.invoke(30107,{card_id:103002}).res,1);assert.equal(f.repo.loadModule<any>(f.p.rid,'welfare',null).cards[0].isAward,1);
    assert.equal(f.invoke(30107,{card_id:103002}).res,0);
  }finally{f.db.close();}
});
test('purchased growth fund query projects reach flags without adding claim placeholders to SQL or pending',()=>{
  const f=fixture();try {const w=getSave(f.p);w.fundPurchased=[51];f.p.markDirty('welfare');f.p.flush(true);const before=f.snapshot();const info=f.invoke(30112);assert.ok(info.fund_list.length);assert.ok(info.fund_list.every((v:any)=>v.is_reach===1&&v.is_reward===0));assert.deepEqual(f.snapshot(),before);}finally{f.db.close();}
});
test('login anchors undated gift limits once so read-only queries and actual restart cannot erase the first period',()=>{
  const f=fixture();try {const w=getSave(f.p);w.giftBought={'11':2};f.p.markDirty('welfare');f.p.flush(true);const old=f.snapshot();f.invoke(30108);assert.deepEqual(f.snapshot(),old);
    f.enter();const save=f.repo.loadModule<any>(f.p.rid,'welfare',null);assert.equal(save.giftBought['11'],2);assert.equal(save.giftPeriodKeys['100'],'2026-11-02');
    f.session.player=new Player(f.repo,f.repo.getRole(f.p.rid)!);assert.equal(f.invoke(30108).gift_list.find((v:any)=>v.id===11).buy_times,2);
  }finally{f.db.close();}
});
