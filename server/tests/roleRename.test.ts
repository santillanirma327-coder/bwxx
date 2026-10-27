import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {RoleModule,getRoleSave} from '../src/game/modules/role.ts';
import {GameData} from '../src/data/configLoader.ts';
import {getWallet,getRes} from '../src/game/services/wallet.ts';
import {RES_ATTR} from '../src/game/services/attrs.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
const data=new GameData('data/config');
function fixture(t:TestContext,bare=false){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());const a=repo.findOrCreateAccount({account:'rename-test',zoneId:1}),row=repo.createRole({accountId:a.id,zoneId:1,name:'原始名字',career:1,sex:1,realm:1,lev:1,gold:0}),player=new Player(repo,row);
 if(!bare){getRoleSave(player).rename_cnt=2;getWallet(player).res[String(RES_ATTR.gold)]=600;player.markDirty('role');player.markDirty('wallet');player.flush(true);}
 const packets:{cmd:number;data:any}[]=[],world:any={...WORLD_DEPS(data),deps:{...WORLD_DEPS(data),repo},now:()=>Math.floor(Date.now()/1000),log:{info(){},error(){}},invalidateRank(){},notifyRoleProfileChanged(){}};
 let observe:((cmd:number,value:any)=>void)|undefined;
 const session:any={player,world,send:(cmd:number,value:any)=>{observe?.(cmd,value);packets.push({cmd,data:structuredClone(value)});}},handlers=new Map<number,Function>();new RoleModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
 const call=(cmd:number,args:any)=>{packets.length=0;handlers.get(cmd)!({session,world,cmd,data:args,reply:session.send});return packets.find(p=>p.cmd===cmd)?.data;};
 const state=()=>structuredClone({row:player.row,sql:repo.getRole(player.rid),modules:db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module',player.rid),role:player.read('role'),wallet:player.read('wallet'),dirty:player.dirtyCount});
 return{db,repo,player,packets,call,state,onSend:(fn:(cmd:number,value:any)=>void)=>observe=fn};
}
for(const cmd of [12071,12072]){
 test('rename '+cmd+' atomically persists200 gold, row and count before successful response',t=>{
  const f=fixture(t);f.onSend((c,v)=>{if(c===cmd&&v.res===1){const cold=new Player(f.repo,f.repo.getRole(f.player.rid)!);assert.equal(cold.name,'新的名字');assert.equal(getRoleSave(cold).rename_cnt,3);assert.equal(getRes(cold,RES_ATTR.gold),400);}});assert.equal(f.call(cmd,{name:'  新的名字  ',sex:1}).res,1);const cold=new Player(f.repo,f.repo.getRole(f.player.rid)!);assert.equal(cold.name,'新的名字');assert.equal(getRoleSave(cold).rename_cnt,3);assert.equal(getRes(cold,RES_ATTR.gold),400);assert.equal(f.packets.find(p=>p.cmd===12011)!.data.gold,400);
 });
 test('rename '+cmd+' write-after module failure restores name, currency, count and unrelated pending state',t=>{
  const f=fixture(t);f.player.set('unrelated-pending',{n:7});const before=f.state(),save=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...args)=>{save(...args);throw Error('rename module write-after');};
  assert.equal(f.call(cmd,{name:'新的名字',sex:0}).res,0);assert.deepEqual(f.state(),before);assert.equal(f.packets.some(p=>p.cmd===12011),false);f.repo.saveModule=save;assert.equal(f.call(cmd,{name:'新的名字',sex:0}).res,1);assert.equal(getRoleSave(new Player(f.repo,f.repo.getRole(f.player.rid)!)).rename_cnt,3);assert.equal(getRes(f.player,RES_ATTR.gold),400);
 });
 test('rename '+cmd+' row write-after failure rolls back SQL and memory then allows same request retry',t=>{
  const f=fixture(t),before=f.state(),update=f.repo.updateRoleFields.bind(f.repo);f.repo.updateRoleFields=(...args)=>{update(...args);throw Error('rename row write-after');};
  assert.equal(f.call(cmd,{name:'新的名字',sex:0}).res,0);assert.deepEqual(f.state(),before);f.repo.updateRoleFields=update;assert.equal(f.call(cmd,{name:'新的名字',sex:0}).res,1);assert.equal(getRes(f.player,RES_ATTR.gold),400);
 });
 test('rename '+cmd+' pristine failure leaves role and wallet defaults absent',t=>{
  const f=fixture(t,true),before=f.state();f.repo.saveModule=()=>{throw Error('pristine rename save');};assert.equal(f.call(cmd,{name:'初次命名',sex:0}).res,0);assert.deepEqual(f.state(),before);assert.equal(f.player.read('role'),undefined);assert.equal(f.player.read('wallet'),undefined);
 });
 test('rename '+cmd+' corrupt gold or count rejects without saving pending progress',t=>{
  for(const value of [NaN,Infinity,-1,600.5,'600',4294967296]){const f=fixture(t);getWallet(f.player).res[String(RES_ATTR.gold)]=value as any;f.player.markDirty('wallet');f.player.flush(true);f.player.set('pending-invalid',{n:8});const before=f.state();assert.equal(f.call(cmd,{name:'新的名字',sex:1}).res,0,String(value));assert.deepEqual(f.state(),before);}
  for(const count of [-1,2.5,NaN,'2',65535]){const f=fixture(t);getRoleSave(f.player).rename_cnt=count as any;f.player.markDirty('role');f.player.flush(true);const before=f.state();assert.equal(f.call(cmd,{name:'新的名字',sex:1}).res,0,String(count));assert.deepEqual(f.state(),before);}
 });
 test('rename '+cmd+' unchanged request is idempotent and never spends or increments again',t=>{
  const f=fixture(t);assert.equal(f.call(cmd,{name:'新的名字',sex:1}).res,1);const before=f.state();for(let i=0;i<3;i++)assert.equal(f.call(cmd,{name:'新的名字',sex:1}).res,1);assert.deepEqual(f.state(),before);assert.equal(getRes(f.player,RES_ATTR.gold),400);
 });
}
test('original guide female0 selection survives cold read and first two names stay free',t=>{
 const f=fixture(t,true);assert.equal(f.call(12071,{name:'初次命名',sex:0}).res,1);let cold=new Player(f.repo,f.repo.getRole(f.player.rid)!);assert.equal(cold.row.sex,0);assert.equal(getRoleSave(cold).rename_cnt,1);assert.equal(getRes(cold,RES_ATTR.gold),0);
 assert.equal(f.call(12072,{name:'再次改名'}).res,1);cold=new Player(f.repo,f.repo.getRole(f.player.rid)!);assert.equal(cold.row.sex,0);assert.equal(getRoleSave(cold).rename_cnt,2);assert.equal(getRes(cold,RES_ATTR.gold),0);
});
test('invalid sex, insufficient funds, same-zone duplicates and bad names preserve pending state',t=>{
 const f=fixture(t);f.repo.createRole({accountId:f.player.row.account_id,zoneId:1,name:'同区重名',career:1,sex:1,realm:1,lev:1,gold:0});f.player.set('pending-rejected',{n:9});
 for(const args of [{name:'新名字',sex:-1},{name:'新名字',sex:2},{name:'同区重名',sex:1},{name:'一',sex:1},{name:'八个字符的名字啊',sex:1}]){const before=f.state();assert.equal(f.call(12071,args).res,0);assert.deepEqual(f.state(),before);}
 getWallet(f.player).res[String(RES_ATTR.gold)]=199;f.player.markDirty('wallet');const before=f.state();for(const cmd of [12071,12072]){assert.equal(f.call(cmd,{name:'新名字',sex:1}).res,0);assert.deepEqual(f.state(),before);}
});
