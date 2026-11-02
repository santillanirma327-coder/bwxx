import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {WelfareModule} from '../src/game/modules/welfare.ts';
import {RechargeModule} from '../src/game/modules/recharge.ts';
import {getSave} from '../src/game/services/welfareState.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {encodeFrame} from '../src/net/codec.ts';
const schemas=JSON.parse(fs.readFileSync('data/protocol/recv.json','utf8'));
const requests = [[30102,{}],[30103,{}],[30104,{}],[30107,{card_id:103002}],[30114,{fund_id:1}],[30115,{}],[30117,{gift_id:999986}],[30119,{gift_id:999986}],[12304,{reward_id:1}],[12302,{reward_id:1}]] as const;
function fixture(cmd=30102) {
  const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config'),a=repo.findOrCreateAccount({account:'welfare-dependency',zoneId:1});
  const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'依赖存档',lev:180,career:0,sex:1,realm:0,gold:0}));
  const now=Date.parse('2026-11-02T12:00:00+08:00')/1000, packets:any[]=[],handlers=new Map<number,any>();
  const world:any={now:()=>now,deps:{...WORLD_DEPS(data),repo},log:{info(){},warn(){},error(){}}};
  const session:any={player:p,world,send(cmd:number,payload:any){encodeFrame(cmd,schemas[cmd],payload,{fillDefaults:false});packets.push({cmd,payload:structuredClone(payload)});}};
  const welfare=new WelfareModule();welfare.register({on:(cmd,h)=>handlers.set(cmd,h)});new RechargeModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
  const invoke=(cmd:number,args:any={})=>{packets.length=0;handlers.get(cmd)({cmd,data:args,session,world});return packets.find(p=>p.cmd===cmd)?.payload;};
  p.set('wallet',{res:{'-3':10000}});p.set('bag',{items:[],next_id:1000});welfare.onEnter({cmd:0,data:{},session,world} as any);
  assert.equal(invoke(12302,{reward_id:81}).res,1);assert.equal(invoke(12302,{reward_id:51}).res,1);
  assert.equal(invoke(12302,{reward_id:4}).res,1); // Cash-only claim fixtures require an actual ordinary topup.
  const w=getSave(p);w.contDays=3;w.accDays=3;w.lastSignDay=cmd===30102?'2026-11-01':'2026-11-02';p.markDirty('welfare');p.flush(true);packets.length=0;
  const snapshot=()=>({sql:db.all('SELECT * FROM role_module ORDER BY module'),dirty:p.dirtyCount,row:structuredClone(p.row),cache:structuredClone(['welfare','wallet','bag','recharge','unrelated'].map(k=>[k,p.peek(k)]))});
  return {db,repo,p,packets,invoke,snapshot};
}
for(const [cmd,args] of requests)test(`dependency fixture ${cmd} has a genuinely eligible reward or payment`,()=>{const f=fixture(cmd);try{assert.equal(f.invoke(cmd,args).res,1);}finally{f.db.close();}});
for(const [cmd,args] of requests)for(const key of [...(['wallet','bag'] as const),...([30104,30115,12302].includes(cmd)?['recharge' as const]:[])])for(const raw of ['{broken','null','[]'])test(`eligible welfare ${cmd} preserves bad durable ${key} ${raw} behind valid cache`,()=>{
  const f=fixture(cmd);try {f.p.set('unrelated',{pending:8});f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',raw,f.p.rid,key);const before=f.snapshot();assert.equal(f.invoke(cmd,args).res,0);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[cmd]);}finally{f.db.close();}
});
for(const [cmd,key] of [[30108,'wallet'],[30108,'recharge'],[30116,'wallet'],[30118,'wallet']] as const)test(`query ${cmd} closes on invalid durable ${key} without replacing valid pending`,()=>{
  const f=fixture();try {f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','{broken',f.p.rid,key);const before=f.snapshot();assert.deepEqual(f.invoke(cmd).gift_list,[]);assert.deepEqual(f.snapshot(),before);}finally{f.db.close();}
});
for(const [key,bad] of [['wallet',{res:{'-3':-1}}],['wallet',{res:{'-3':'1'}}],['bag',{next_id:1,items:[{id:1,base_id:1002,num:1}]}],['bag',{next_id:3,items:[{id:1,base_id:1002,num:1},{id:1,base_id:1003,num:1}]}],['recharge',{reward_his:'bad'}],['recharge',{total_yuan:-1}]] as const)test(`malformed ${key} economic state cannot be normalized by eligible welfare settlement`,()=>{
  // Inject damaged durable evidence below Repo: its save guard must reject new
  // malformed recharge records before a request can ever observe them.
  const f=fixture(30115);try {f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(bad),f.p.rid,key);const before=f.snapshot();assert.equal(f.invoke(30115).res,0);assert.deepEqual(f.snapshot(),before);}finally{f.db.close();}
});
test('legitimate pending balances supply the reward transaction and preserve existing bag metadata',()=>{
  const f=fixture();try {const bag=f.p.read<any>('bag');bag.items.push({id:bag.next_id++,base_id:1002,num:2,bind:1,metadata:{keep:'complete'}});f.p.markDirty('bag');f.p.read<any>('wallet').res['-3']=777;f.p.markDirty('wallet');assert.equal(f.invoke(30102).res,1);assert.deepEqual(f.repo.loadModule<any>(f.p.rid,'bag',null).items.find((v:any)=>v.metadata)?.metadata,{keep:'complete'});}finally{f.db.close();}
});
