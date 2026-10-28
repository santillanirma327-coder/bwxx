import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {readFileSync} from 'node:fs';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {TaxModule} from '../src/game/modules/tax.ts';
import {ByteReader,ByteWriter,decode,encode} from '../src/net/codec.ts';

const schemas=JSON.parse(readFileSync('data/protocol/recv.json','utf8'));
function fixture(t:TestContext,vip=0){
 const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config');t.after(()=>db.close());
 const account=repo.findOrCreateAccount({account:'tax-boundary',zoneId:1});
 let player=new Player(repo,repo.createRole({accountId:account.id,zoneId:1,name:'征收上限',lev:200,career:1,sex:1,realm:1,gold:0}));
 player.updateRole({vip_lev:vip});const handlers=new Map<number,Function>(),packets:{cmd:number;data:any}[]=[];
 const world:any={deps:{repo,data},now:()=>Date.parse('2026-10-28T09:30:00+08:00')/1000,log:{error(){}}};
 const session:any={get player(){return player;},send(cmd:number,value:any){packets.push({cmd,data:structuredClone(value)});}};
 new TaxModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
 const call=(type:number)=>{packets.length=0;handlers.get(30702)!({session,world,cmd:30702,data:{type}});return packets.find(p=>p.cmd===30702)!.data;};
 const base=(type:number)=>Number(data.records<any>('tax_data','2').find(r=>r.type===type&&r.level_lower===200)!.award[0].num);
 const state=()=>structuredClone({row:player.row,dirty:player.dirtyCount,modules:Object.fromEntries(['tax','wallet','pending','recharge'].map(key=>[key,player.read(key)])),sql:db.all('SELECT * FROM role_module ORDER BY module'),roles:db.all('SELECT * FROM role')});
 const wallet=(coin:unknown,gold=100)=>{player.set('wallet',{res:{'-2':coin,'-3':gold}});assert.ok(player.flush(true));};
 const award=(num:number)=>{const records=data.records.bind(data);data.records=((table:string,sheet:string)=>{const rows=structuredClone(records(table,sheet));if(table==='tax_data'&&sheet==='2')for(const r of rows as any[])r.award=[{type:'gain',label:'coin',num}];return rows;})as any;};
 return{db,repo,data,packets,call,base,state,wallet,award,get p(){return player;},cold(){player=new Player(repo,repo.getRole(player.rid)!);}};
}
test('free claim above uint32 balance is rejected without a tax default, reward or pending save',t=>{
 const f=fixture(t);f.wallet(0xffffffff-f.base(1)+1);f.p.set('pending',{keep:1});const before=f.state();
 assert.equal(f.call(1).res,0);assert.deepEqual(f.state(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[30702]);
});
test('both original paid tiers reject overflow before any gold cost or quota change',t=>{
 const f=fixture(t);for(const type of [2,3]){f.wallet(0xffffffff-f.base(type)+1);const before=f.state();const reply=f.call(type);assert.equal(reply.res,0);assert.equal(reply.left_times,1);assert.deepEqual(f.state(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[30702]);}
});
test('VIP13 rejects the complete3.2x gain when the base reward alone would fit',t=>{
 const f=fixture(t,13);f.wallet(0xffffffff-f.base(2));const before=f.state();assert.equal(f.call(2).res,0);assert.deepEqual(f.state(),before);
});
test('exact uint32 free and paid balances persist without clamping and retain the full original popup amount',t=>{
 const f=fixture(t,13);for(const type of [1,2,3]){const gain=Math.floor(f.base(type)*3.2);f.wallet(0xffffffff-gain);assert.equal(f.call(type).res,1);
  const value=f.repo.loadModule<any>(f.p.rid,'wallet',null);assert.equal(value.res['-2'],0xffffffff);assert.equal(value.res['-3'],type===1?100:type===2?80:50);
  const popup=f.packets.find(p=>p.cmd===17021)!.data;assert.deepEqual(popup.list,[{base_id:4,num:gain}]);
  const bytes=new ByteWriter();encode(schemas['17021'],popup,bytes,{fillDefaults:false});assert.deepEqual(decode(schemas['17021'],new ByteReader(bytes.toBuffer())),popup);
  const committed=f.state();assert.equal(f.call(type).res,0);assert.deepEqual(f.state(),committed);
 }
});
test('already full or malformed persisted coin cannot be increased, repaired or charged by a rejected request',t=>{
 const f=fixture(t);for(const coin of [0xffffffff,0x100000000,-1,0.5,'100',false]){f.wallet(coin);const before=f.state();assert.equal(f.call(2).res,0);assert.deepEqual(f.state(),before);}
});
test('malformed unsaved balance stays unchanged and is never persisted by rejection',t=>{
 const f=fixture(t);for(const coin of [NaN,Infinity]){f.p.set('wallet',{res:{'-2':coin,'-3':100}});const before=f.state();assert.equal(f.call(2).res,0);assert.deepEqual(f.state(),before);}
});
test('a positive safe reward exceeding notice int32 is rejected before creating any module',t=>{
 const f=fixture(t);f.award(0x80000000);const before=f.state();assert.equal(f.call(1).res,0);assert.deepEqual(f.state(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[30702]);
});
test('exact notice int32 maximum is still a full valid reward',t=>{
 const f=fixture(t);f.award(0x7fffffff);assert.equal(f.call(1).res,1);assert.equal(f.repo.loadModule<any>(f.p.rid,'wallet',null).res['-2'],0x7fffffff);
 const popup=f.packets.find(p=>p.cmd===17021)!.data,bytes=new ByteWriter();encode(schemas['17021'],popup,bytes,{fillDefaults:false});assert.equal(decode(schemas['17021'],new ByteReader(bytes.toBuffer())).list[0].num,0x7fffffff);
});
test('VIP multiplication is also checked against the popup boundary before cost',t=>{
 const f=fixture(t,13);f.wallet(0);f.award(700000000);const before=f.state();assert.equal(f.call(2).res,0);assert.deepEqual(f.state(),before);
});
test('exact-limit paid claim rolls back after real SQL failure and retries durably only once across cold reads',t=>{
 const f=fixture(t,13),gain=Math.floor(f.base(2)*3.2);f.wallet(0xffffffff-gain);f.p.set('pending',{keep:9});const before=f.state(),save=f.repo.saveModule.bind(f.repo);
 f.repo.saveModule=(...args)=>{save(...args);throw Error('after actual boundary SQL');};assert.equal(f.call(2).res,0);assert.deepEqual(f.state(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[30702]);
 f.repo.saveModule=save;assert.equal(f.call(2).res,1);f.cold();const committed=f.state();assert.equal(f.repo.loadModule<any>(f.p.rid,'wallet',null).res['-2'],0xffffffff);assert.equal(f.call(2).res,0);assert.deepEqual(f.state(),committed);
});
