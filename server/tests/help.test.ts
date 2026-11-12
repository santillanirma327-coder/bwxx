import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { HelpModule, getHelpSave, restoreSupport, SUPPORT_MAIL_POINTS } from '../src/game/modules/help.ts';
import { DungeonModule, getDungeonSave } from '../src/game/modules/dungeon.ts';
import { FormationModule, getFormation } from '../src/game/modules/formation.ts';
import { createHero, getHeroes } from '../src/game/modules/hero.ts';
import { FriendModule } from '../src/game/modules/friend.ts';
import { getWallet } from '../src/game/services/wallet.ts';
import { getBag } from '../src/game/services/item.ts';
import { MailModule } from '../src/game/modules/mail.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { getRes } from '../src/game/services/wallet.ts';

const data=new GameData('data/config');
function fixture(){
  const db=new Db(':memory:'),repo=new Repo(db),sessions:any[]=[],packets:{rid:number;cmd:number;data:any}[]=[],handlers=new Map<number,any>();
  const world:any={deps:{...WORLD_DEPS(data),repo},now:()=>1800000000,log:{info(){},warn(){},error(){}},getOnline:(id:number)=>sessions.find(s=>s.player.rid===id),invalidateRank(){}};
  for(let i=0;i<3;i++){
    const a=repo.findOrCreateAccount({account:'support-'+i,zoneId:1});
    const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'support'+i,career:0,sex:1,realm:0,lev:200,gold:1000}));
    p.set('hero',{heroes:[createHero(101010,1,600,1),createHero(201010,2,600,1)],next_id:3,max_num:100,buy_count:0});
    p.set('formation',{pos:{'1':1}});getWallet(p);getBag(p);getDungeonSave(p,world.now());getHelpSave(p);assert.equal(p.flush(true),true);
    const session:any={player:p,world,send(cmd:number,value:any){packets.push({rid:this.player.rid,cmd,data:structuredClone(value)});}};sessions.push(session);
  }
  for(const mod of [new HelpModule(),new DungeonModule(),new FormationModule(),new FriendModule(),new MailModule()])mod.register({on:(cmd,h)=>handlers.set(cmd,h)});
  const call=(i:number,cmd:number,args={})=>{packets.length=0;handlers.get(cmd)({cmd,data:args,world,session:sessions[i],reply:(cmd:number,v:any)=>sessions[i].send(cmd,v)});};
  const last=(i:number,cmd:number)=>packets.findLast(p=>p.rid===sessions[i].player.rid&&p.cmd===cmd)?.data;
  const id=(i:number)=>sessions[i].player.rid,reload=(i:number)=>new Player(repo,repo.getRole(id(i))!);
  const connect=()=>{call(0,11804,{id:id(1)});call(1,11805,{id:id(0),flag:1});};
  const ready=()=>{connect();call(1,14021,{type:1,hero_id:1});assert.equal(last(1,14021).res,1);call(0,14022,{type:1,role_id:id(1)});assert.equal(last(0,14022).res,1);};
  return {db,repo,world,sessions,packets,call,last,id,reload,connect,ready};
}

test('seven-day dispatch counts only real owned type-one dispatch and persists before success',()=>{
  const f=fixture();try {
    const p=f.sessions[0].player;f.world.modules=[{name:'sevenGoal'}];f.world.now=()=>p.row.created_at+1;
    f.call(0,14021,{type:1,hero_id:999});assert.equal(f.last(0,14021).res,0);assert.equal(p.read('sevenGoal'),undefined);
    f.call(0,14021,{type:2,hero_id:1});assert.equal(f.last(0,14021).res,1);assert.equal(p.read('sevenGoal'),undefined);
    const original=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...args)=>{original(...args);if(args[1]==='sevenGoal')throw Error('goal dispatch partial SQL');};
    f.call(0,14021,{type:1,hero_id:1});assert.equal(f.last(0,14021).res,0);assert.equal(p.read('sevenGoal'),undefined);assert.equal(f.reload(0).read('sevenGoal'),undefined);
    f.repo.saveModule=original;f.call(0,14021,{type:1,hero_id:1});assert.equal(f.last(0,14021).res,1);assert.equal(f.reload(0).read<any>('sevenGoal').counters.trialDispatch,1);
  }finally{f.db.close();}
});
test('support dispatch accepts main-team heroes, replaces a dispatch, and separates actual friend lists',()=>{
 const f=fixture();try{
  f.connect();f.call(0,14020,{type:1});assert.deepEqual(f.last(0,14020).public_list,[]);
  f.call(1,14021,{type:1,hero_id:1});assert.equal(f.last(1,14021).res,1);
  f.call(0,14020,{type:1});assert.equal(f.last(0,14020).friend_list[0].role_id,f.id(1));assert.deepEqual(f.last(0,14020).select_list,[]);
  f.call(1,14021,{type:1,hero_id:2});f.call(1,14020,{type:1});assert.deepEqual(f.last(1,14020).public_list.map((h:any)=>h.id),[2]);
  f.call(1,14020,{type:2});assert.deepEqual(f.last(1,14020).public_list,[]);
  f.world.getOnline=()=>undefined;f.call(0,14022,{type:1,role_id:f.id(1)});assert.equal(f.last(0,14022).res,1);
  f.call(0,14020,{type:1});assert.equal(f.last(0,14020).select_list[0].id,2);assert.deepEqual(f.last(0,14020).friend_list,[]);
  assert.deepEqual(getHelpSave(f.reload(0)).selectedRoles?.['1'],[f.id(1)]);
  f.call(0,14023,{type:1,role_id:f.id(1)});assert.equal(f.last(0,14023).res,1);f.call(0,14020,{type:1});assert.equal(f.last(0,14020).friend_list.length,1);
 }finally{f.db.close();}
});
test('support rejects self, nonfriend, cross-zone, blocked, withdrawn and malformed choices',()=>{
 const f=fixture();try{
  f.ready();
  for(const role_id of [f.id(0),f.id(2),NaN,1.5,-1]){f.call(0,14022,{type:1,role_id});assert.equal(f.last(0,14022).res,0);}
  const row=f.repo.getRole(f.id(1))!;f.repo.getRole=(id:number)=>id===f.id(1)?{...row,zone_id:2}:row;
  f.call(0,14022,{type:1,role_id:f.id(1)});assert.equal(f.last(0,14022).res,0);
 }finally{f.db.close();}
 const g=fixture();try{
  g.ready();getHelpSave(g.sessions[1].player).dispatched['1']=[];
  g.call(0,14022,{type:1,role_id:g.id(1)});assert.equal(g.last(0,14022).res,0);
  g.call(0,11806,{id:g.id(1)});g.call(0,14020,{type:1});assert.deepEqual(g.last(0,14020).select_list,[]);
  g.call(0,14021,{type:0,hero_id:1});assert.equal(g.last(0,14021).res,0);
  g.call(0,14021,{type:1,hero_id:999});assert.equal(g.last(0,14021).res,0);
 }finally{g.db.close();}
});
test('support dispatch and selection persistence failures roll back and publish no success',()=>{
 const f=fixture();try{
  f.connect();const original=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...a)=>{original(...a);throw Error('support partial write');};
  f.call(1,14021,{type:1,hero_id:1});assert.equal(f.last(1,14021).res,0);assert.deepEqual(getHelpSave(f.sessions[1].player).dispatched,{});assert.deepEqual(getHelpSave(f.reload(1)).dispatched,{});
  f.repo.saveModule=original;f.call(1,14021,{type:1,hero_id:1});f.repo.saveModule=(...a)=>{original(...a);throw Error('support partial write');};
  f.call(0,14022,{type:1,role_id:f.id(1)});assert.equal(f.last(0,14022).res,0);assert.deepEqual(getHelpSave(f.reload(0)).selectedRoles,{});
 }finally{f.db.close();}
});
test('friend support with duplicate local hero ID fights, inherits HP, and survives relogin/donor changes',()=>{
 const f=fixture();try{
  f.ready();const args={assist_role_id:f.id(1),assist_pos:6,buff_id:10001},ownBefore=structuredClone(getHeroes(f.sessions[0].player));
  f.call(0,11033,args);assert.equal(f.last(0,11033).hero_list.length,2);const foreign=f.last(0,11033).hero_list.find((h:any)=>h.id!==1);assert.equal(foreign.id,2147483647);
  f.call(0,11031,args);assert.equal(f.last(0,11031).res,1);assert.equal(f.last(0,11031).is_win,1);
  const run=structuredClone(getDungeonSave(f.sessions[0].player).endlessRun!);assert.ok(run.support);assert.equal(run.support.unit.pos,6);assert.ok(run.hpMax![String(foreign.id)]>0);
  f.call(0,11034,{id:1});const heroes=f.last(0,14002).role_list[0].hero_list;assert.deepEqual(heroes.map((h:any)=>[h.id,h.pos]),[[1,1],[foreign.id,6]]);
  f.call(0,14012,{type:7,sign:0});const formation=f.last(0,14012);assert.deepEqual(formation.pos_list,[{id:1,pos:1}]);assert.equal(formation.assist_list[0].role_id,f.id(1));assert.equal(formation.assist_list[0].id,1);assert.equal(formation.assist_list[0].pos,6);
  assert.equal(formation.hp_list.find((h:any)=>h.rid===f.id(1)).id,1);
  f.call(0,14010,{type:7,sign:0,list:[{pos:1,id:1}]});assert.equal(f.last(0,14010).res,1);
  f.call(0,14010,{type:7,sign:0,list:[{pos:2,id:1}]});assert.equal(f.last(0,14010).res,0);
  f.call(0,11807,{id:f.id(1)});getHeroes(f.sessions[1].player).heroes[0].lev=1;getHelpSave(f.sessions[1].player).dispatched['1']=[];f.world.getOnline=()=>undefined;
  f.sessions[0].player=f.reload(0);const restored=restoreSupport(getDungeonSave(f.sessions[0].player).endlessRun!.support!);assert.equal(restored.lev,600);assert.ok(restored.combatAttrs instanceof Map);
  f.call(0,11033);assert.equal(f.last(0,11033).hero_list.length,2);assert.equal(f.last(0,11033).hero_list.find((h:any)=>h.id===foreign.id).hp,run.hp[String(foreign.id)]);
  f.call(0,11031,{buff_id:10004});assert.equal(f.last(0,11031).res,1);f.call(0,11034,{id:6});assert.equal(f.last(0,14002).role_list[0].hero_list.find((h:any)=>h.id===foreign.id).lev,600);
  assert.deepEqual(getHeroes(f.sessions[0].player),ownBefore);assert.deepEqual(getFormation(f.sessions[0].player).pos,{'1':1});
 }finally{f.db.close();}
});
test('invalid support position, nonfriend and excess combat power cannot start a run or grant rewards',()=>{
 const f=fixture();try{
  f.ready();const p=f.sessions[0].player,before=structuredClone({bag:getBag(p),wallet:getWallet(p)});
  for(const args of [{assist_role_id:f.id(1),assist_pos:1},{assist_role_id:f.id(1),assist_pos:7},{assist_role_id:f.id(2),assist_pos:6}]){
   f.call(0,11033,args);assert.equal(f.last(0,11033).enter_id,0);
   f.call(0,11031,{...args,buff_id:10001});assert.equal(f.last(0,11031).res,0);assert.equal(getDungeonSave(p).endlessRun?.positions,undefined);
  }
  getHeroes(p).heroes.forEach(h=>h.lev=1);f.call(0,11031,{assist_role_id:f.id(1),assist_pos:6});assert.equal(f.last(0,11031).res,0);
  assert.deepEqual({bag:getBag(p),wallet:getWallet(p)},before);
 }finally{f.db.close();}
});
test('support first-battle snapshot and all wave rewards roll back on partial SQLite failure',()=>{
 const f=fixture();try{
  f.ready();const p=f.sessions[0].player,before=structuredClone(getDungeonSave(p)),save=f.repo.saveModule.bind(f.repo);let writes=0;
  f.repo.saveModule=(...a)=>{save(...a);if(++writes===2)throw Error('support settlement partial write');};
  f.call(0,11031,{assist_role_id:f.id(1),assist_pos:6,buff_id:10001});assert.equal(writes,2);assert.equal(f.last(0,11031).res,0);assert.equal(f.last(0,17021),undefined);assert.equal(f.last(1,16000),undefined);assert.equal(f.repo.listMails(f.id(1)).length,0);assert.deepEqual(getDungeonSave(p),before);assert.deepEqual(getDungeonSave(f.reload(0)),before);
  f.repo.saveModule=save;f.call(0,11031,{assist_role_id:f.id(1),assist_pos:6,buff_id:10001});assert.equal(f.last(0,11031).res,1);assert.ok(getDungeonSave(f.reload(0)).endlessRun?.support);
 }finally{f.db.close();}
});
test('support is used only at first battle, mails the donor once, and attachment claims are idempotent',()=>{
 const f=fixture();try{
  f.ready();const args={assist_role_id:f.id(1),assist_pos:6,buff_id:10001};
  f.call(0,11033,args);assert.equal(f.repo.listMails(f.id(1)).length,0);
  f.call(0,11031,args);assert.equal(f.last(0,11031).res,1);assert.equal(f.last(1,16000).mails.length,1);
  const mails=f.repo.listMails(f.id(1));assert.equal(mails.length,1);assert.equal(JSON.parse(mails[0].items).items[0].quantity,SUPPORT_MAIL_POINTS);
  f.call(0,14020,{type:1});assert.equal(f.last(0,14020).use_list.length,1);assert.deepEqual(f.last(0,14020).select_list,[]);
  f.call(0,11031,{buff_id:10004});assert.equal(f.last(0,11031).res,1);assert.equal(f.repo.listMails(f.id(1)).length,1);
  const before=getRes(f.sessions[1].player,RES_ATTR.energy);f.call(1,16004,{id:mails[0].id});assert.equal(f.last(1,16004).code,1);assert.equal(getRes(f.reload(1),RES_ATTR.energy),before+SUPPORT_MAIL_POINTS);
  f.call(1,16004,{id:mails[0].id});assert.equal(getRes(f.reload(1),RES_ATTR.energy),before+SUPPORT_MAIL_POINTS);
  f.call(0,11035);f.call(0,11031,args);assert.equal(f.last(0,11031).res,0);f.call(0,14022,{type:1,role_id:f.id(1)});assert.equal(f.last(0,14022).res,0);
 }finally{f.db.close();}
});
test('used support resets at Shanghai midnight, survives rollback of clock and cannot farm mails by replacing dispatch',()=>{
 const f=fixture();try{
  f.ready();const args={assist_role_id:f.id(1),assist_pos:6,buff_id:0};
  f.call(0,11031,args);assert.equal(f.last(0,11031).res,1);f.call(0,11035);
  f.call(1,14021,{type:1,hero_id:2});f.call(0,11031,args);assert.equal(f.last(0,11031).res,1);assert.equal(f.repo.listMails(f.id(1)).length,1);f.call(0,11035);
  const now=f.world.now();f.world.now=()=>now-86400;f.call(0,11031,args);assert.equal(f.last(0,11031).res,0);
  f.world.now=()=>now+86400;f.call(0,14020,{type:1});assert.deepEqual(f.last(0,14020).use_list,[]);
  f.call(0,11031,args);assert.equal(f.last(0,11031).res,1);assert.equal(f.repo.listMails(f.id(1)).length,2);
 }finally{f.db.close();}
});
test('donor mail insertion failure rolls back support consumption and battle; retry notifies once',()=>{
 const f=fixture();try{
  f.ready();const original=f.repo.addMail.bind(f.repo);f.repo.addMail=(...a)=>{original(...a);throw Error('mail insert partial write');};
  const args={assist_role_id:f.id(1),assist_pos:6,buff_id:10001};f.call(0,11031,args);assert.equal(f.last(0,11031).res,0);assert.equal(f.last(1,16000),undefined);assert.equal(f.repo.listMails(f.id(1)).length,0);assert.equal(getDungeonSave(f.reload(0)).endlessRun?.support,undefined);
  f.repo.addMail=original;f.call(0,11031,args);assert.equal(f.last(0,11031).res,1);assert.equal(f.last(1,16000).mails.length,1);assert.equal(f.repo.listMails(f.id(1)).length,1);
 }finally{f.db.close();}
});
