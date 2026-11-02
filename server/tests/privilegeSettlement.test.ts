import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';import {RechargeModule,getRechargeSave} from '../src/game/modules/recharge.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';import {encodeFrame} from '../src/net/codec.ts';
import {RES_ATTR,resourceLabelOfItem} from '../src/game/services/attrs.ts';
const schemas=JSON.parse(fs.readFileSync('data/protocol/recv.json','utf8'));
function fixture(fresh=false,level=180) {
  const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config'),a=repo.findOrCreateAccount({account:'privilege-settlement',zoneId:1});
  const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'特权结算',lev:level,career:0,sex:1,realm:0,gold:0}));
  let now=Date.parse('2026-11-02T12:00:00+08:00')/1000;const packets:any[]=[],handlers=new Map<number,any>();
  const world:any={now:()=>now,deps:{...WORLD_DEPS(data),repo},log:{info(){},warn(){},error(){}}};
  const session:any={player:p,world,send(cmd:number,payload:any){encodeFrame(cmd,schemas[cmd],payload,{fillDefaults:false});packets.push({cmd,payload:structuredClone(payload)});}};
  new RechargeModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
  if(!fresh){getRechargeSave(p);p.set('wallet',{res:{[RES_ATTR.gold]:10000}});p.set('bag',{items:[],next_id:1000});p.flush(true);}
  const invoke=(cmd:number,args:any={})=>{packets.length=0;handlers.get(cmd)({cmd,data:args,world,session});return packets.find(p=>p.cmd===cmd)?.payload;};
  const buy=(id:number)=>{const result=id<100?invoke(12302,{reward_id:id}):invoke(31002,{gift_id:id});return {...result,expire_date:packets.find(p=>p.cmd===31002)?.payload.expire_date};};
  const state=()=>({sql:db.all('SELECT * FROM role_module ORDER BY module'),row:structuredClone(p.row),dirty:p.dirtyCount,cache:structuredClone(['recharge','wallet','bag','unrelated'].map(k=>[k,p.peek(k)]))});
  return {db,repo,data,p,world,session,packets,invoke,buy,state,setNow:(n:number)=>now=n};
}
for(const id of [71,72,73,74,75,101,102])test(`privilege ${id} durably grants its exact configured costs rewards and game-clock expiry`,()=>{
  const f=fixture();try{const row=f.data.record<any>('privilege_data','1',id),result=f.buy(id);assert.equal(result.res,1);assert.equal(result.expire_date,row.day===0?2147483647:f.world.now()+row.day*86400);
    const wallet=f.repo.loadModule<any>(f.p.rid,'wallet',null).res,bag=f.repo.loadModule<any>(f.p.rid,'bag',null);const expected:Record<string,number>={[RES_ATTR.gold]:10000};
    for(const d of Object.values(row.loss||{}) as any[])expected[String(RES_ATTR[d.label])]=(expected[String(RES_ATTR[d.label])]??0)-d.num;
    for(const d of Object.values(row.award) as any[]){const label=d.label==='item'?resourceLabelOfItem(d.base_id):d.label;if(label){const key=String(RES_ATTR[label]);expected[key]=(expected[key]??0)+d.num;}else assert.equal(bag.items.filter((v:any)=>v.base_id===d.base_id).reduce((n:number,v:any)=>n+v.num,0),d.num);}
    if(id<100){const price=f.data.record<any>('charge_data','product',id).price;expected[String(RES_ATTR.money)]=price;expected[String(RES_ATTR.every_day_charge)]=price;assert.equal(f.repo.loadModule<any>(f.p.rid,'recharge',null).total_yuan,price);}
    assert.deepEqual(wallet,expected);assert.equal(f.repo.loadModule<any>(f.p.rid,'recharge',null).privilege[String(id)],result.expire_date);
    assert.ok(f.invoke(31001).privilege_list.some((v:any)=>v.gift_id===id&&v.expire_date===result.expire_date));
  }finally{f.db.close();}
});
test('privilege partial SQL failure rolls back cost reward quota and all pending before a complete retry',()=>{
  const f=fixture();try{f.p.set('unrelated',{keep:1});const before=f.state(),save=f.repo.saveModule.bind(f.repo);let writes=0;f.repo.saveModule=(...args)=>{save(...args);if(++writes===2)throw Error('partial privilege save');};
    assert.equal(f.invoke(31002,{gift_id:101}).res,0);assert.deepEqual(f.state(),before);assert.deepEqual(f.packets.map(v=>v.cmd),[31002]);f.repo.saveModule=save;assert.equal(f.invoke(31002,{gift_id:101}).res,1);assert.equal(f.p.read<any>('wallet').res[String(RES_ATTR.gold)],9020);const after=f.state();assert.equal(f.invoke(31002,{gift_id:101}).res,0);assert.deepEqual(f.state(),after);
  }finally{f.db.close();}
});
test('31001 and first invalid purchase cannot create defaults or submit unrelated pending',()=>{
  const f=fixture(true);try{f.p.set('unrelated',{keep:2});const before=f.state();assert.deepEqual(f.invoke(31001),{privilege_list:[]});assert.deepEqual(f.state(),before);assert.equal(f.invoke(31002,{gift_id:999}).res,0);assert.deepEqual(f.state(),before);}finally{f.db.close();}
});
test('configured level gate refuses a hidden high-level privilege before any rewards',()=>{
  const f=fixture(false,74);try{const before=f.state();assert.equal(f.buy(73).res,0);assert.deepEqual(f.state(),before);}finally{f.db.close();}
});
test('period quota and expiry share game time; permanent privileges never reopen and timed list entries expire exactly',()=>{
  const f=fixture();try{const start=f.world.now();assert.equal(f.buy(71).res,1);const before=f.state();assert.equal(f.buy(71).res,0);assert.deepEqual(f.state(),before);f.setNow(start+7*86400);assert.equal(f.invoke(31001).privilege_list.some((v:any)=>v.gift_id===71),false);assert.equal(f.buy(71).res,1);
    assert.equal(f.invoke(31002,{gift_id:101}).res,1);f.setNow(start+90*86400);const keep=f.state();assert.equal(f.invoke(31002,{gift_id:101}).res,0);assert.deepEqual(f.state(),keep);
  }finally{f.db.close();}
});
for(const field of ['day','limit','lev'])test(`invalid privilege ${field} cannot manufacture a free or permanent entitlement`,()=>{const f=fixture();try{f.data.record<any>('privilege_data','1',101)[field]=NaN;const before=f.state();assert.equal(f.invoke(31002,{gift_id:101}).res,0);assert.deepEqual(f.state(),before);}finally{f.db.close();}});
test('privilege renewal beyond signed-int32 expiry is refused before payment or rewards',()=>{const f=fixture();try{f.p.read<any>('recharge').privilege['72']=2147483640;f.p.markDirty('recharge');f.p.flush(true);const before=f.state();assert.equal(f.buy(72).res,0);assert.deepEqual(f.state(),before);}finally{f.db.close();}});
for(const key of ['wallet','bag','recharge'])for(const raw of ['{broken','null','[]'])test(`privilege purchase protects bad durable ${key} ${raw} behind a valid cache`,()=>{const f=fixture();try{f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',raw,f.p.rid,key);const before=f.state();if(key==='recharge'){assert.deepEqual(f.invoke(31001),{privilege_list:[]});assert.deepEqual(f.state(),before);}assert.equal(f.invoke(31002,{gift_id:101}).res,0);assert.deepEqual(f.state(),before);}finally{f.db.close();}});
test('cold privilege query reads SQL and honors pending without persisting either',()=>{const f=fixture();try{assert.equal(f.buy(72).res,1);const save=f.repo.loadModule<any>(f.p.rid,'recharge',null);f.session.player=new Player(f.repo,f.repo.getRole(f.p.rid)!);assert.equal(f.invoke(31001).privilege_list[0].expire_date,save.privilege['72']);f.session.player=f.p;f.p.read<any>('recharge').privilege['72']+=100;f.p.markDirty('recharge');const before=f.state();assert.equal(f.invoke(31001).privilege_list[0].expire_date,save.privilege['72']+100);assert.deepEqual(f.state(),before);}finally{f.db.close();}});
test('forged gold-route requests cannot receive paid privileges for free',()=>{const f=fixture();try{for(const id of [71,72,73,74,75]){const before=f.state();assert.equal(f.invoke(31002,{gift_id:id}).res,0);assert.deepEqual(f.state(),before);}}finally{f.db.close();}});
test('paid privilege failure rolls back actual cash history VIP rewards and quota before retry',()=>{const f=fixture();try{const before=f.state(),save=f.repo.saveModule.bind(f.repo);let writes=0;f.repo.saveModule=(...args)=>{save(...args);if(++writes===2)throw Error('paid privilege after SQL');};assert.equal(f.buy(71).res,0);assert.deepEqual(f.state(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[12302]);f.repo.saveModule=save;assert.equal(f.buy(71).res,1);assert.equal(f.repo.loadModule<any>(f.p.rid,'recharge',null).total_yuan,30);const after=f.state();assert.equal(f.buy(71).res,0);assert.deepEqual(f.state(),after);}finally{f.db.close();}});
