import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { DgnModule } from '../src/game/modules/dgn.ts';
import { HeroModule, createHero } from '../src/game/modules/hero.ts';
import { ourUnits } from '../src/game/services/battle.ts';
import { addRes } from '../src/game/services/wallet.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { addItem } from '../src/game/services/item.ts';
import { computeFightCapacity } from '../src/game/modules/role.ts';
import { WeaponModule } from '../src/game/modules/weapon.ts';
import { SealModule } from '../src/game/modules/seal.ts';
import { GeneralModule } from '../src/game/modules/general.ts';
import { dgnMaxLevel } from '../src/game/services/dgnState.ts';

const data=new GameData('data/config');
function fixture(t:TestContext){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());const a=repo.findOrCreateAccount({account:'dragon-audit',zoneId:1});
 const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'龙脉审计',lev:220,career:0,sex:1,realm:1,gold:0}));
 const heroes=[105010,105020,105030,105040,105050,105060,105070,105080].map((base,i)=>Object.assign(createHero(base,i+1,i<6?330:10,15),{stage:6,wake_lev:1}));
 p.set('hero',{heroes,next_id:9,max_num:100,buy_count:0});p.set('formation',{pos:{1:7,2:1}});
 for(const attr of [RES_ATTR.gold,RES_ATTR.hero_exp,RES_ATTR.coin])addRes(p,attr,1000000000);addItem(p,1000420,10000);p.flush(true);
 let now=1793000000;const packets:any[]=[],handlers=new Map<number,any>();
 const deps:any={...WORLD_DEPS(data),repo};deps.config.newbieProtection={enabled:false};const world:any={deps,now:()=>now,log:{info(){},error(){},warn(){}},invalidateRank(){}};
 const session:any={player:p,world,send:(cmd:number,payload:any)=>packets.push({cmd,data:structuredClone(payload)})};
 const ctx:any={world,session};new DgnModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
 const call=(cmd:number,args:any={})=>{packets.length=0;handlers.get(cmd)({...ctx,cmd,data:args});return packets.findLast(p=>p.cmd===cmd)?.data};
 const cold=()=>new Player(repo,repo.getRole(p.rid)!);
 const snapshot=(player=p)=>({save:structuredClone(player.read('dgn')),hero:structuredClone(player.read('hero')),bag:structuredClone(player.read('bag')),wallet:structuredClone(player.read('wallet')),row:structuredClone(player.row)});
 const seed=(save:any)=>{p.set('dgn',save);p.flush(true)};
 return{p,repo,ctx,world,session,packets,call,cold,snapshot,seed,heroes,handlers,time:(n:number)=>{now=n}};
}
test('dragon query is read only and uses the sixth real envoy level before activation (language 8507)',t=>{
 const f=fixture(t);f.heroes[5].lev=150;f.p.markDirty('hero');f.p.flush(true);const before=f.snapshot(),r=f.call(12601);
 assert.equal(r.dragon_level,150);assert.equal(r.envoy_list.length,6);assert.deepEqual(f.snapshot(),before);assert.equal(f.p.dirtyCount,0);
});
test('activation requires six distinct owned envoys at 330 in addition to role level 100',t=>{
 const f=fixture(t);f.heroes[5].lev=329;f.p.markDirty('hero');f.p.flush(true);const before=f.snapshot();
 assert.equal(f.call(12604).res,0);assert.deepEqual(f.snapshot(),before);
});
test('real activation consumes six envoy levels, preserves their stars and occupies six new shared slots',t=>{
 const f=fixture(t);assert.equal(f.call(12604).res,1);const h=f.p.read<any>('hero').heroes;
 assert.deepEqual(h.slice(0,6).map((h:any)=>h.lev),[1,1,1,1,1,1]);assert.ok(h.every((h:any)=>h.star===15));
 const r=f.call(12601);assert.equal(r.dragon_level,330);assert.equal(r.slot_num,7);assert.equal(r.slot_hero_list.filter((s:any)=>s.index<=6&&s.hero_id).length,6);
 assert.deepEqual(f.snapshot(f.cold()),f.snapshot());
});
test('slot integer, sequential unlock and level gates reject without any resource changes',t=>{
 const f=fixture(t);f.seed({status:2,level:330,unlock:1,slots:{}});
 for(const [cmd,args]of [[12606,{index:7.5,hero_id:7}],[12608,{index:9999}],[12608,{index:10}]] as any[]){const before=f.snapshot();assert.equal(f.call(cmd,args).res,0);assert.deepEqual(f.snapshot(),before);}
 f.p.updateRole({lev:29});f.p.flush(true);const before=f.snapshot();assert.equal(f.call(12608,{index:9}).res,0);assert.deepEqual(f.snapshot(),before);
});
test('put and remove actually change panel and battle levels while retaining and restoring the original level',t=>{
 const f=fixture(t);const baseline=ourUnits(f.ctx,f.p).find(u=>u.id===7)!;assert.equal(f.call(12606,{index:1,hero_id:7}).res,1);
 const proto=new HeroModule().heroToProto(f.p.read<any>('hero').heroes[6],data,f.p),unit=ourUnits(f.ctx,f.p).find(u=>u.id===7)!;
 assert.equal(proto.lev,330);assert.equal(unit.lev,330);assert.ok(unit.hp_max>baseline.hp_max);assert.equal(f.p.read<any>('hero').heroes[6].lev,10);
 assert.equal(f.call(12607,{index:1}).res,1);assert.equal(ourUnits(f.ctx,f.p).find(u=>u.id===7)!.lev,10);
});
test('missing cooldown price refuses payment and clearing rather than silently granting a free clear',t=>{
 const f=fixture(t);f.seed({status:1,level:330,unlock:0,slots:{1:{hero_id:0,cd:f.world.now()+90000,put_lev:10}}});const before=f.snapshot();
 assert.equal(f.call(12609,{index:1}).res,0);assert.deepEqual(f.snapshot(),before);
});
for(const cmd of [12604,12605,12606,12607,12608,12609])test(`S${cmd} partial SQL failure rolls back and success is durable before acknowledgement`,t=>{
 const f=fixture(t);const slots:any={};if(cmd===12607)slots[7]={hero_id:7,cd:0,put_lev:10};if(cmd===12609)slots[7]={hero_id:0,cd:f.world.now()+86400,put_lev:10};
 f.seed({status:cmd===12604?1:2,level:330,unlock:0,slots});const args=cmd===12606?{index:7,hero_id:7}:cmd===12608?{index:8}:{index:7};
 const before=f.snapshot(),write=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...a)=>{write(...a);throw Error('partial SQL write')};
 assert.doesNotThrow(()=>assert.equal(f.call(cmd,args).res,0));assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.snapshot(f.cold()),before);assert.equal(f.packets.some(p=>p.data.res===1),false);
 f.repo.saveModule=write;const send=f.session.send;let ack=false;f.session.send=(code:number,payload:any)=>{if(code===cmd&&payload.res===1){assert.deepEqual(f.snapshot(f.cold()),f.snapshot());ack=true}send(code,payload)};
 assert.equal(f.call(cmd,args).res,1);assert.ok(ack);
});

test('activation shifts existing occupied and cooling slots by six without losing residents or cooldowns',t=>{
 const f=fixture(t);f.seed({status:1,level:330,unlock:1,slots:{1:{hero_id:7,cd:0,put_lev:10},2:{hero_id:0,cd:f.world.now()+123,put_lev:0}}});
 assert.equal(f.call(12604).res,1);const r=f.call(12601);assert.equal(r.slot_num,8);
 assert.deepEqual(r.slot_hero_list[6],{index:7,hero_id:7,cd:0,put_lev:10});assert.equal(r.slot_hero_list[7].cd,f.world.now()+123);
 assert.equal(new HeroModule().heroToProto(f.p.read<any>('hero').heroes[6],data,f.p).lev,330);
});
test('all 39 paid unlocks end at 40 before activation and 46 afterwards; retries never double charge',t=>{
 const f=fixture(t);addItem(f.p,1000420,10000000);f.p.flush(true);
 for(let index=2;index<=40;index++){assert.equal(f.call(12608,{index}).res,1);const before=f.snapshot();assert.equal(f.call(12608,{index}).res,0);assert.deepEqual(f.snapshot(),before);}
 assert.equal(f.call(12601).slot_num,40);assert.equal(f.call(12608,{index:41}).res,0);
 assert.equal(f.call(12604).res,1);assert.equal(f.call(12601).slot_num,46);assert.equal(f.call(12608,{index:47}).res,0);
});
test('quality caps ignore ordinary stage requirements, and role/panel/battle use one effective hero',t=>{
 const f=fixture(t),h=f.heroes[6];h.star=9;h.wake_lev=0;h.stage=0;f.p.markDirty('hero');f.p.flush(true);
 assert.equal(f.call(12606,{index:1,hero_id:7}).res,1);const proto=new HeroModule().heroToProto(h,data,f.p),u=ourUnits(f.ctx,f.p).find(u=>u.id===7)!;
 assert.equal(proto.lev,205);assert.equal(u.lev,205);assert.equal(h.lev,10);
 const protos=[h,f.heroes[0]].map(h=>new HeroModule().heroToProto(h,data,f.p));assert.equal(computeFightCapacity(f.p,data),protos.reduce((n,h)=>n+Number(h.fc),0));
 assert.equal(u.hp_max,(proto.attr_list as any[]).find(a=>a.key===11).value);
});
test('activation envoy slots can be removed and manually filled; slot CD applies only to active removal',t=>{
 const f=fixture(t);assert.equal(f.call(12604).res,1);assert.equal(f.call(12607,{index:1}).res,1);
 assert.equal(f.call(12606,{index:1,hero_id:7}).res,0);assert.equal(f.call(12609,{index:1}).res,1);assert.equal(f.call(12606,{index:1,hero_id:7}).res,1);
 const r=f.call(12601);assert.equal(r.envoy_list.find((e:any)=>e.index===1).hero_id,7);assert.equal(r.slot_hero_list[0].put_lev,10);
 const g=fixture(t);g.seed({status:1,level:330,unlock:0,slots:{1:{hero_id:999,cd:g.world.now()+86400,put_lev:10}}});const before=g.snapshot();
 assert.equal(g.call(12601).slot_hero_list[0].cd,0);assert.deepEqual(g.snapshot(),before);assert.equal(g.call(12606,{index:1,hero_id:8}).res,1);
});
test('awake cap counts each base once and the final configured upgrade is 599 to 600',t=>{
 const f=fixture(t),cap=dgnMaxLevel(data,f.p);f.heroes.push({...structuredClone(f.heroes[0]),id:9});f.p.markDirty('hero');
 assert.equal(dgnMaxLevel(data,f.p),cap);const many=Object.keys(data.sheet('hero_data','heroBase')).filter(k=>Number(data.record<any>('hero_data','heroBase',k)?.wake_lev)>0)
   .map((base,i)=>Object.assign(createHero(Number(base),i+1,1,15),{wake_lev:1}));
 f.p.set('hero',{heroes:many,next_id:many.length+1,max_num:100,buy_count:0});
 // The current 51 awakenable bases reach 585, so extend a valid cap row to
 // exercise the real final update[599] boundary without inventing hero bases.
 const record=data.record.bind(data),records=data.records.bind(data);data.records=((name:string,sheet:string)=>name==='dragon_vein_data'&&sheet==='levelLimit'?[{id:1,wake_lev:1,add_lev:10}]:records(name,sheet)) as any;t.after(()=>{data.records=records;data.record=record});
 f.seed({status:2,level:599,unlock:0,slots:{}});assert.equal(dgnMaxLevel(data,f.p),600);assert.equal(f.call(12605).res,1);assert.equal(f.call(12601).dragon_level,600);assert.equal(f.call(12605).res,0);
});
test('resident training and consumption are blocked while donor equipment strengthening stays available',t=>{
 const f=fixture(t);assert.equal(f.call(12606,{index:1,hero_id:7}).res,1);
 for(const module of [new HeroModule(),new WeaponModule(),new SealModule(),new GeneralModule()])module.register({on:(cmd,h)=>f.handlers.set(cmd,h)});
 for(const [cmd,args]of [[20004,{id:7}],[20005,{id:7}],[20008,{id:7}],[20016,{id:7}],[20010,{hero_id:7,item_id:999}],[20011,{hero_id:7,eqm_id:1}],
   [20022,{hero_id:7,pos:1}],[20042,{hero_id:7,pos:1,up_num:1}],[20065,{hero_id:7,pos:1,up_num:1}],[30303,{id:7}],[30304,{id:7}]] as any[]){
   const before=f.snapshot();const r=f.call(cmd,args);assert.equal(r.res,0,`S${cmd}`);assert.match(r.msg,/龙脉/);assert.deepEqual(f.snapshot(),before);
 }
 // Remove formation protection: dragon membership itself must protect sacrifice.
 f.p.set('formation',{pos:{}});f.p.flush(true);const before=f.snapshot();assert.equal(f.call(20012,{ids:[{id:7}]}).res,0);assert.deepEqual(f.snapshot().hero,before.hero);
 assert.equal(f.call(12604).res,1);assert.equal(f.call(20022,{hero_id:1,pos:1}).res,0);assert.doesNotMatch(f.packets.findLast(p=>p.cmd===20022).data.msg,/龙脉/);
});
test('missing, unknown or mixed cost descriptors cannot upgrade or unlock for free',t=>{
 const f=fixture(t);f.seed({status:2,level:330,unlock:0,slots:{}});const original=data.record.bind(data);let bad:any;
 data.record=((name:string,sheet:string,id:any)=>name==='dragon_vein_data'&&sheet==='update'?{lev:330,upgrade_loss:bad}:original(name,sheet,id)) as any;t.after(()=>{data.record=original});
 for(const loss of ['',{},[{type:'gain',label:'coin',num:1}],[{type:'loss',label:'unknown',num:1}],[{type:'loss',label:'coin',num:1},{num:1}],[{type:'loss',label:'coin',num:0}]]){
  bad=loss;const before=f.snapshot();assert.equal(f.call(12605).res,0);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.snapshot(f.cold()),before);
 }
});
test('duplicate slot heroes and equipment identities refuse mutations without discarding owned data',t=>{
 const f=fixture(t);f.seed({status:2,level:330,unlock:0,slots:{1:{hero_id:1,cd:0,put_lev:1},2:{hero_id:1,cd:0,put_lev:1}}});let before=f.snapshot();
 assert.equal(f.call(12605).res,0);assert.deepEqual(f.snapshot(),before);
 f.seed({status:1,level:330,unlock:0,slots:{}});f.p.read<any>('hero').heroes[6].eqm_list=[{id:77777,base_id:5001010,pos:1},{id:77777,base_id:5001020,pos:2}];f.p.markDirty('hero');f.p.flush(true);before=f.snapshot();
 assert.equal(f.call(12606,{index:1,hero_id:7}).res,0);assert.deepEqual(f.snapshot(),before);
});
test('auto unequip returns the exact instance once and rolls back both bag and hero on SQL failure',t=>{
 const f=fixture(t);f.heroes[6].eqm_list=[{id:77777,base_id:5001010,pos:1,lev:3,bind:0,exattr:[{type:1,target:0,value:7,desc:'test'}]}];f.p.markDirty('hero');f.p.flush(true);
 const before=f.snapshot(),write=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...a)=>{write(...a);throw Error('partial SQL write')};
 assert.equal(f.call(12606,{index:1,hero_id:7}).res,0);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.snapshot(f.cold()),before);
 f.repo.saveModule=write;assert.equal(f.call(12606,{index:1,hero_id:7}).res,1);const after=f.snapshot();assert.equal(after.hero.heroes[6].eqm_list.length,0);
 const got=after.bag.items.filter((e:any)=>e.id===77777);assert.equal(got.length,1);assert.equal(got[0].bind,0);assert.equal(got[0].lev,3);assert.equal(got[0].exattr[0].value,7);
 assert.equal(f.call(12606,{index:1,hero_id:7}).res,0);assert.deepEqual(f.snapshot(),after);
});
test('ordinary envoy level changes immediately refresh off-field borrowers and the native dragon panel',t=>{
 const f=fixture(t);f.heroes[0].lev=100;f.p.markDirty('hero');f.p.set('formation',{pos:{}});f.p.flush(true);
 assert.equal(f.call(12606,{index:1,hero_id:7}).res,1);new HeroModule().register({on:(cmd,h)=>f.handlers.set(cmd,h)});
 assert.equal(f.call(20004,{id:1}).res,1);
 const list=f.packets.findLast(p=>p.cmd===20000)?.data.list,panel=f.packets.findLast(p=>p.cmd===12601)?.data;
 assert.equal(list.find((h:any)=>h.id===7).lev,101);assert.equal(panel.dragon_level,101);assert.equal(panel.max_dragon_level,101);assert.equal(f.p.read<any>('hero').heroes[6].lev,10);
});
test('resident star-up is allowed and its final attribute increment retains shared level instead of overwriting it with raw level 10',t=>{
 const f=fixture(t),h=f.heroes[6];h.star=10;h.wake_lev=1;
 f.heroes.push(createHero(h.base_id,9,1,6),createHero(105010,10,1,6),createHero(205010,11,1,6));f.p.markDirty('hero');addItem(f.p,1000050,20000);f.p.flush(true);
 assert.equal(f.call(12606,{index:1,hero_id:7}).res,1);new HeroModule().register({on:(cmd,h)=>f.handlers.set(cmd,h)});
 assert.equal(f.call(20006,{id:7,loss_list:[9,10,11].map(id=>({ids:[{id}],item_ids:[]}))}).res,1);
 const raw=f.p.read<any>('hero').heroes.find((h:any)=>h.id===7),expected=new HeroModule().heroToProto(raw,data,f.p),increment=f.packets.findLast(p=>p.cmd===20009).data;
 assert.equal(raw.lev,10);assert.equal(raw.star,11);assert.ok(Number(expected.lev)>raw.lev);assert.deepEqual(increment.attr_list,expected.attr_list);
});
