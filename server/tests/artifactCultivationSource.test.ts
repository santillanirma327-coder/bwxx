import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';import {World} from '../src/game/world.ts';import {GameData} from '../src/data/configLoader.ts';
import {ArtifactModule,getArtifactSave} from '../src/game/modules/artifact.ts';import {getBag,addItem,countItem} from '../src/game/services/item.ts';import {addByLabel,getByLabel} from '../src/game/services/wallet.ts';import {WORLD_DEPS} from '../tools/testEnv.ts';

const actions=[31303,31304,31306,31310,17055];
function fixture(t:TestContext){
 const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config'),world=new World({...WORLD_DEPS(data),repo});t.after(()=>{world.stop();db.close();});
 const a=repo.findOrCreateAccount({account:'artifact-cultivation-source',zoneId:1});let p=world.createPlayer(repo.createRole({accountId:a.id,zoneId:1,name:'培养来源',lev:160,career:0,sex:1,realm:0,gold:0}));
 p.set('wallet',{res:{'-3':6000,'-77':100000},metadata:{keep:'wallet'}});p.set('bag',{items:[{id:1000,base_id:1000260,num:1000,bind:1},{id:1001,base_id:13040080,num:10,bind:1},{id:1002,base_id:14030010,num:30,bind:1}],next_id:1003,metadata:{keep:'bag'}});
 const save=getArtifactSave(p);save.owned={'13020010':4,'13040010':4};save.progress={'13020010':{lev:8,star:0},'13040010':{lev:8,star:3}};(save as any).metadata={keep:'artifact'};p.markDirty('artifact');assert.ok(p.flush(true));
 const packets:any[]=[],handlers=new Map<number,any>();new ArtifactModule().register({on:(id,h)=>handlers.set(id,h)});
 const state=()=>structuredClone({rows:db.all('SELECT * FROM role_module ORDER BY module'),role:db.all('SELECT * FROM role'),dirty:p.dirtyCount,artifact:p.peek('artifact'),bag:p.peek('bag'),wallet:p.peek('wallet'),proof:p.peek('proof')});
 const call=(cmd:number,args:any=cmd===17055?{pieces_bid:14030010,num:1}:{id:cmd===31310?13040010:13020010,...cmd===31303?{to_lev:9}:{}})=>{packets.length=0;const session:any={player:p,world,send:(cmd:number,data:any)=>packets.push({cmd,data:structuredClone(data)})};handlers.get(cmd)({cmd,data:args,world,session});return packets.findLast(r=>r.cmd===cmd)?.data;};
 const write=(module:string,raw:unknown)=>db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',typeof raw==='string'?raw:JSON.stringify(raw),p.rid,module);
 return{db,repo,data,world,get p(){return p;},packets,state,call,write,cold:()=>new Player(new Repo(db),repo.getRole(p.rid)!),reload(){p=world.createPlayer(repo.getRole(p.rid)!);}};
}
for(const cmd of actions)for(const key of ['wallet','bag'])for(const source of ['sql','pending'])test(`${cmd} rejects malformed ${source} ${key} before defaults, fees or rewards`,t=>{
 const f=fixture(t);if(source==='sql')f.write(key,'{broken');else f.p.set(key,key==='wallet'?{res:{'-3':-1}}:{items:[],next_id:0});f.p.set('proof',{keep:26});const before=f.state();assert.equal(f.call(cmd).res,0);assert.deepEqual(f.state(),before);assert.equal(f.packets.length,1);
});
for(const cmd of actions)for(const key of ['wallet','bag','artifact'])test(`${cmd} cannot overwrite a valid newer durable ${key} hidden by a warm cache`,t=>{
 const f=fixture(t),old=f.repo.loadModule<any>(f.p.rid,key,null),newer=structuredClone(old);
 if(key==='wallet')newer.res['-77']=0;else if(key==='bag')newer.items=[];else newer.owned={};f.write(key,newer);f.p.set('proof',{keep:27});
 const before=f.state();assert.equal(f.call(cmd).res,0);assert.deepEqual(f.state(),before);assert.equal(f.packets.length,1);assert.equal(f.p.saveAll(),false);assert.deepEqual(f.state().rows,before.rows);
 f.write(key,old);assert.equal(f.call(cmd).res,1);assert.deepEqual(f.repo.loadModule(f.p.rid,'proof',null),{keep:27});
});
for(const cmd of actions)test(`${cmd} accepts legitimate dirty wallet/bag gains and preserves metadata`,t=>{
 const f=fixture(t);addByLabel(f.p,'knife_stone',1000);addItem(f.p,1000260,50);f.p.set('proof',{keep:28});assert.equal(f.call(cmd).res,1);
 const cold=f.cold();assert.deepEqual(cold.read<any>('wallet').metadata,{keep:'wallet'});assert.deepEqual(cold.read<any>('bag').metadata,{keep:'bag'});assert.deepEqual(cold.read<any>('artifact').metadata,{keep:'artifact'});assert.deepEqual(cold.read('proof'),{keep:28});
 if(cmd===31303){assert.equal(getByLabel(cold,'knife_stone'),99400);assert.equal(countItem(cold,1000260),1050);assert.equal(getArtifactSave(cold).progress!['13020010'].lev,9);}
});
for(const cmd of actions)for(const at of [1,2,3])test(`${cmd} partial write ${at} restores all modules/effects and permits exact retry`,t=>{
 const f=fixture(t);f.p.set('proof',{keep:29});const before=f.state(),save=f.repo.saveModule.bind(f.repo);let writes=0;
 f.repo.saveModule=(...args)=>{save(...args);if(++writes===at)throw Error('cultivation-write');};assert.equal(f.call(cmd).res,0);assert.equal(writes,at);assert.deepEqual(f.state(),before);assert.equal(f.packets.length,1);
 f.repo.saveModule=save;assert.equal(f.call(cmd).res,1);assert.deepEqual(f.repo.loadModule(f.p.rid,'proof',null),{keep:29});assert.ok(f.p.saveAll());
});
test('rejected cultivation cannot create absent artifact/bag saves or flush unrelated pending state',t=>{
 const f=fixture(t);f.db.run("DELETE FROM role_module WHERE rid=? AND module IN ('artifact','bag')",f.p.rid);f.reload();f.p.set('proof',{keep:30});const before=f.state();assert.equal(f.call(31303).res,0);assert.deepEqual(f.state(),before);assert.equal(f.packets.length,1);
});
test('sequential real upgrades advance the guarded source after each successful commit',t=>{
 const f=fixture(t);assert.equal(f.call(31303).res,1);assert.equal(f.call(31303,{id:13020010,to_lev:10}).res,1);assert.equal(getByLabel(f.cold(),'knife_stone'),96600);assert.equal(getArtifactSave(f.cold()).progress!['13020010'].lev,10);
});
test('dirty legitimate gains cannot conceal an intervening durable wallet debit',t=>{
 const f=fixture(t);addByLabel(f.p,'knife_stone',1000);f.write('wallet',{res:{'-3':6000,'-77':0},metadata:{keep:'wallet'}});const before=f.state();assert.equal(f.call(31303).res,0);assert.deepEqual(f.state(),before);assert.equal(f.p.flush(true),false);assert.deepEqual(f.state().rows,before.rows);
});
