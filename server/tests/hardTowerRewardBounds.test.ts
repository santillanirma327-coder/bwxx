import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {RgmanModule,getRgmanSave} from '../src/game/modules/rgman.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {getRes} from '../src/game/services/wallet.ts';
import {RES_ATTR} from '../src/game/services/attrs.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {getBag} from '../src/game/services/item.ts';
import {getWallet} from '../src/game/services/wallet.ts';

function fixture(t:any){
 const db=new Db(':memory:');t.after(()=>db.close());const repo=new Repo(db),data=new GameData('data/config');
 const a=repo.findOrCreateAccount({account:'hard-reward-config',zoneId:1});
 let p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'RewardConfig',career:0,sex:1,realm:0,lev:200,gold:1000}));
 p.set('wallet',{res:{'-3':1000}});
 p.set('hero',{heroes:[1,2].map(id=>({...createHero(101010,id,1,600),lev:600,star:15,stage:6})),next_id:3,max_num:100,buy_count:0});
 const save=getRgmanSave(p,1800000000);save.emb={44:{2:1},45:{3:2}};p.markDirty('rgman');getRes(p,RES_ATTR.gold);assert.ok(p.flush(true));
 const packets:any[]=[],handlers=new Map<number,any>();new RgmanModule().register({on:(id,h)=>handlers.set(id,h)});
 const world:any={deps:{...WORLD_DEPS(data),repo},now:()=>1800000000,log:{info(){},error(){}},getOnline(){}};
 const snapshot=()=>({modules:db.all('SELECT module,data,updated_at FROM role_module WHERE rid=? ORDER BY module',p.rid),records:db.all('SELECT * FROM battle_record'),clears:db.all('SELECT * FROM global_kv ORDER BY k')});
 return{get p(){return p;},reload(){p=new Player(repo,repo.getRole(p.rid)!);},repo,db,data,packets,snapshot,world,cold:()=>new Player(repo,repo.getRole(p.rid)!),call:(cmd:number,args:any)=>{packets.length=0;handlers.get(cmd)({cmd,data:args,world,session:{player:p,send:(cmd:number,data:any)=>packets.push({cmd,data:structuredClone(data)})}});return packets.findLast(v=>v.cmd===cmd)?.data;}};
}
const STACK_MAX=0x7fffffff,RESOURCE_MAX=0xffffffff;
function prepare(f:any,action:string){
 const s=getRgmanSave(f.p);if(action==='sweep')s.hard_pass=1;if(action==='draw')s.hard_pass=20;f.p.markDirty('rgman');getBag(f.p);assert.ok(f.p.flush(true));
 return{cmd:action==='draw'?11308:action==='sweep'?11306:11304,args:{id:action==='draw'?20:1,is_hard:1}};
}
for(const action of ['clear','sweep','draw'])test(`hard ${action} refuses stack overflow, signed boundary persists cold`,t=>{
 const f=fixture(t),{cmd,args}=prepare(f,action),gain=action==='clear'?110:action==='sweep'?10:500;
 getBag(f.p).items.push({id:1000,base_id:1000151,num:STACK_MAX-gain+1,bind:1});getBag(f.p).next_id=1001;f.p.markDirty('bag');assert.ok(f.p.flush(true));f.p.set('unrelated',{pending:7});
 const before=f.snapshot();assert.equal(f.call(cmd,args)?.res,0);assert.deepEqual(f.snapshot(),before);assert.ok(!f.packets.some(p=>[14002,17021].includes(p.cmd)));
 getBag(f.p).items[0].num=STACK_MAX-gain;f.p.markDirty('bag');assert.equal(f.call(cmd,args)?.res,1);assert.equal(getBag(f.cold()).items[0].num,STACK_MAX);assert.deepEqual(f.repo.loadModule(f.p.rid,'unrelated',null),{pending:7});
});
for(const action of ['clear','sweep','draw'])test(`hard ${action} aliases share uint32 limit while experience stays int64`,t=>{
 const f=fixture(t),{cmd,args}=prepare(f,action),table=f.data.table<any>('hard_tower_data'),row=action==='draw'?table['3']['20']:table['2']['1'];
 const gain={0:{type:'gain',label:'coin',num:1},1:{type:'gain',label:'item',base_id:4,num:1},2:{type:'gain',label:'exp',num:3}};
 if(action==='draw')row.gain=gain;else row.award=gain;
 getWallet(f.p).res[RES_ATTR.coin]=RESOURCE_MAX-1;getWallet(f.p).res[RES_ATTR.exp]=RESOURCE_MAX;f.p.markDirty('wallet');assert.ok(f.p.flush(true));
 const before=f.snapshot();assert.equal(f.call(cmd,args)?.res,0);assert.deepEqual(f.snapshot(),before);
 getWallet(f.p).res[RES_ATTR.coin]=RESOURCE_MAX-2;f.p.markDirty('wallet');assert.equal(f.call(cmd,args)?.res,1);assert.equal(getRes(f.cold(),RES_ATTR.coin),RESOURCE_MAX);assert.equal(getRes(f.cold(),RES_ATTR.exp),RESOURCE_MAX+3);
});
for(const action of ['clear','sweep','draw','buy'])for(const source of ['warm-sql','cold-sql','pending'])for(const key of (action==='buy'?['wallet']:['wallet','bag']))test(`hard ${action} refuses malformed ${source}/${key} without overwrite`,t=>{
 const f=fixture(t),base=prepare(f,action),cmd=action==='buy'?11307:base.cmd,args=action==='buy'?{is_hard:1}:base.args;
 const bad=key==='wallet'?{res:{'-3':-20}}:{items:[{id:1,base_id:1000151,num:-1}],next_id:2};
 if(source==='pending')f.p.set(key,bad);else{f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(bad),f.p.rid,key);if(source==='cold-sql')f.reload();}
 const before=f.snapshot();assert.equal(f.call(cmd,args)?.res,0);assert.deepEqual(f.snapshot(),before);assert.ok(!f.packets.some(p=>[14002,17021].includes(p.cmd)));
});
for(const action of ['clear','sweep','draw'])test(`hard ${action} allocator cannot create an unrenderable instance`,t=>{
 const f=fixture(t),{cmd,args}=prepare(f,action);getBag(f.p).next_id=STACK_MAX+1;f.p.markDirty('bag');assert.ok(f.p.flush(true));const before=f.snapshot();assert.equal(f.call(cmd,args)?.res,0);assert.deepEqual(f.snapshot(),before);
 getBag(f.p).next_id=STACK_MAX;f.p.markDirty('bag');assert.equal(f.call(cmd,args)?.res,1);assert.equal(getBag(f.cold()).items[0].id,STACK_MAX);
});
for(const action of ['clear','sweep','draw'])for(const at of [1,2,3])test(`hard ${action} partial write ${at} rolls back boundary reward and entitlement, retry persists once`,t=>{
 const f=fixture(t),{cmd,args}=prepare(f,action),gain=action==='clear'?110:action==='sweep'?10:500;
 getBag(f.p).items.push({id:1000,base_id:1000151,num:STACK_MAX-gain,bind:1});getBag(f.p).next_id=1001;f.p.markDirty('bag');assert.ok(f.p.flush(true));f.p.set('unrelated',{pending:9});
 const before=f.snapshot(),memory=structuredClone(f.p.read('rgman')),write=f.repo.saveModule.bind(f.repo);let writes=0;
 f.repo.saveModule=(...args)=>{write(...args);if(++writes===at)throw Error('hard-bound-partial');};
 assert.equal(f.call(cmd,args)?.res,0);assert.equal(writes,at);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.p.read('rgman'),memory);assert.ok(!f.packets.some(p=>[14002,17021].includes(p.cmd)));
 f.repo.saveModule=write;assert.equal(f.call(cmd,args)?.res,1);assert.equal(getBag(f.cold()).items[0].num,STACK_MAX);
});
test('hard rewards retain unchanged legacy high assets but refuse unsafe experience increases',t=>{
 const f=fixture(t),{cmd,args}=prepare(f,'draw');getWallet(f.p).res[RES_ATTR.coin]=RESOURCE_MAX+1;getWallet(f.p).res[RES_ATTR.exp]=Number.MAX_SAFE_INTEGER;f.p.markDirty('wallet');assert.ok(f.p.flush(true));
 const row=f.data.sheet<any>('hard_tower_data','3')['20'],original=row.gain;row.gain={0:{type:'gain',label:'exp',num:1}};
 const before=f.snapshot();assert.equal(f.call(cmd,args)?.res,0);assert.deepEqual(f.snapshot(),before);row.gain=original;assert.equal(f.call(cmd,args)?.res,1);assert.equal(getRes(f.cold(),RES_ATTR.coin),RESOURCE_MAX+1);assert.equal(getRes(f.cold(),RES_ATTR.exp),Number.MAX_SAFE_INTEGER);
});
