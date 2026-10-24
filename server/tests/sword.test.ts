import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { SwordModule } from '../src/game/modules/sword.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { addByLabel,getByLabel } from '../src/game/services/wallet.ts';
import { settleSwordSeason,readSwordSeason,getSwordSave,swordKey } from '../src/game/services/swordState.ts';
import { pushWorldInfo } from '../src/game/modules/role.ts';

const data=new GameData('data/config');
function fixture(){
 const db=new Db(':memory:'),repo=new Repo(db),world=new World({...WORLD_DEPS(data),repo} as any);world.deps.config.worldLevel=108;
 let time=Date.parse('2026-10-24T00:00:00+08:00')/1000;world.now=()=>time;
 const players:Player[]=[],packets:{rid:number;cmd:number;data:any}[]=[],sessions=new Map<number,any>();
 for(let i=0;i<4;i++){
  const a=repo.findOrCreateAccount({account:'sword-'+i,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'Sword'+i,lev:200,career:0,sex:1,realm:0,gold:0}));
  p.set('hero',{heroes:[createHero(i===2?105010:101010,1,i===2?600:1,i===2?12:1),createHero(201010,2,1,1)],next_id:3,max_num:100,buy_count:0});
  p.set('formation',{pos:{'4':1},bySign:{'12':{'2':1}}});if(i<3)p.set('arena',{point:2000-i*100});addByLabel(p,'gold',1000);p.flush(true);players.push(p);
  const s:any={player:p,world,send:(cmd:number,value:any)=>packets.push({rid:p.rid,cmd,data:structuredClone(value)})};sessions.set(p.rid,s);world.onlineByRid.set(p.rid,s);
 }
 const handlers=new Map<number,any>();new SwordModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
 const call=(cmd:number,args={},i=2)=>{packets.length=0;const session=sessions.get(players[i].rid);handlers.get(cmd)({cmd,data:args,session,world,reply:session.send});};
 const last=(cmd:number)=>packets.findLast(p=>p.cmd===cmd)?.data;const at=(iso:string)=>{time=Date.parse(iso)/1000;};
 return{db,repo,world,players,sessions,packets,call,last,at};
}

test('sword enrolls real arena top 100 at Shanghai Saturday, closes Sunday 23 and obeys configured world level',()=>{
 const f=fixture();try{
  f.at('2026-10-23T23:59:59+08:00');f.call(14211);assert.equal(f.last(14211).can_challenge,0);assert.equal(readSwordSeason(f.world),undefined);
  f.at('2026-10-24T00:00:00+08:00');f.call(14211);assert.equal(f.last(14211).can_challenge,1);assert.equal(f.last(14211).remain_count,10);assert.deepEqual(readSwordSeason(f.world)!.ranks,f.players.slice(0,3).map(p=>p.rid));
  f.call(14211,{},3);assert.equal(f.last(14211).can_challenge,0);f.call(14212,{id:f.players[0].rid,index:f.players[0].rid},3);assert.equal(f.last(14212).res,0);
  f.world.deps.config.worldLevel=107;f.call(14216);assert.deepEqual(f.last(14216).top_rank_list,[]);pushWorldInfo(f.sessions.get(f.players[2].rid));assert.equal(f.last(12067).kfarena_status,0);
  f.world.deps.config.worldLevel=108;pushWorldInfo(f.sessions.get(f.players[2].rid));assert.equal(f.last(12067).kfarena_status,1);assert.equal(f.last(12067).world_lv,108);
  f.at('2026-10-25T22:59:59+08:00');f.call(14211);assert.equal(f.last(14211).can_challenge,1);f.at('2026-10-25T23:00:00+08:00');f.call(14211);assert.equal(f.last(14211).can_challenge,0);assert.equal(f.players.flatMap(p=>f.repo.listMails(p.rid)).length,3);
 }finally{f.db.close();}
});

test('sword real victory swaps higher rank, uses independent defender sign12, rewards and persists replay and both logs',()=>{
 const f=fixture();try{
  f.world.onlineByRid.delete(f.players[0].rid);f.call(14211);const opponent=f.last(14214).enemy_list.find((r:any)=>r.id===f.players[0].rid);assert.ok(opponent);
  f.call(14220,{id:opponent.id});assert.deepEqual(f.last(14220).pos_list,[{pos:2,id:1}]);
  f.call(14212,{id:opponent.id,index:opponent.index});assert.equal(f.last(14212).res,1);const record=f.last(14002);assert.equal(record.type,20);assert.equal(record.result,1);assert.equal(record.max_round,20);
  assert.deepEqual(record.role_list[0].hero_list.map((h:any)=>h.pos),[4]);assert.deepEqual(record.role_list[1].hero_list.map((h:any)=>h.pos),[2]);assert.equal(record.role_list[1].id,f.players[0].rid);
  assert.equal(f.last(14219).s_rank,1);assert.equal(f.last(14219).s_rank_change,2);assert.equal(f.last(14219).t_rank,3);assert.equal(getByLabel(f.players[2],'sword_door_score'),50);
  const s=readSwordSeason(f.world)!;assert.equal(s.ranks[0],f.players[2].rid);assert.equal(s.best[f.players[2].rid],1);const id=Number(s.logs[0].record_id);assert.ok(f.repo.getBattleRecord(1,id));
  f.call(14217,{type:1},0);assert.equal(f.last(14217).my_list[0].record_id,id);assert.equal(getSwordSave(new Player(f.repo,f.repo.getRole(f.players[2].rid)!),f.world.now()).used,1);
  assert.deepEqual(f.repo.loadModule<any>(f.players[0].rid,'formation',{}).pos,{'4':1});
 }finally{f.db.close();}
});

test('sword true defeat consumes one attempt, leaves ranks unchanged, and grants configured defeat award',()=>{
 const f=fixture();try{
  f.call(14211,{},0);const before=readSwordSeason(f.world)!.ranks;f.call(14212,{id:f.players[2].rid,index:f.players[2].rid},0);assert.equal(f.last(14212).res,1);assert.equal(f.last(14002).result,0);assert.deepEqual(readSwordSeason(f.world)!.ranks,before);assert.equal(getSwordSave(f.players[0],f.world.now()).used,1);assert.equal(getByLabel(f.players[0],'sword_door_score'),30);
 }finally{f.db.close();}
});

test('sword rejects forged/stale opponent, empty team and wrong index before spending quota or rewards',()=>{
 const f=fixture();try{
  f.call(14211);for(const args of [{id:1,index:1},{id:f.players[0].rid,index:2},{id:f.players[2].rid,index:f.players[2].rid}]){f.call(14212,args);assert.equal(f.last(14212).res,0);assert.equal(f.last(14002),undefined);}
  f.players[2].set('formation',{pos:{}});f.call(14212,{id:f.players[0].rid,index:f.players[0].rid});assert.equal(f.last(14212).res,0);assert.equal(getSwordSave(f.players[2],f.world.now()).used,0);assert.equal(getByLabel(f.players[2],'sword_door_score'),0);
 }finally{f.db.close();}
});

test('sword native top likes validate exact rank and identity, persist once per day, rollback partial writes and do not cost gold',()=>{
 const f=fixture();try{
  f.call(14216);let top=f.last(14216).top_rank_list;assert.equal(top.length,3);const winner=top[0],args={id:winner.id,index:winner.index,rank:1};
  f.call(14218,{...args,rank:2});assert.equal(f.last(14218).res,0);f.call(14218,{...args,index:1});assert.equal(f.last(14218).res,0);
  const before=f.repo.getGlobal(swordKey(f.world)),write=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...a)=>{write(...a);throw Error('injected like save');};
  f.call(14218,args);assert.equal(f.last(14218).res,0);assert.equal(f.repo.getGlobal(swordKey(f.world)),before);assert.equal(getByLabel(f.players[2],'sword_door_score'),0);assert.deepEqual(getSwordSave(f.players[2],f.world.now()).liked,[]);
  f.repo.saveModule=write;f.call(14218,args);assert.equal(f.last(14218).res,1);assert.equal(getByLabel(f.players[2],'sword_door_score'),50);assert.equal(getByLabel(f.players[2],'gold'),1000);
  f.call(14216);top=f.last(14216).top_rank_list;assert.equal(top[0].is_thumb,1);assert.equal(top[0].thumb_num,1);f.call(14218,args);assert.equal(f.last(14218).res,0);
  f.at('2026-10-25T00:00:00+08:00');f.call(14218,args);assert.equal(f.last(14218).res,1);assert.equal(getByLabel(f.players[2],'sword_door_score'),100);
  f.at('2026-10-24T23:59:59+08:00');f.call(14218,args);assert.equal(f.last(14218).res,0);assert.equal(getByLabel(f.players[2],'sword_door_score'),100);
 }finally{f.db.close();}
});

test('sword quota, paid buy tiers and sweep are atomic and reset only on forward Shanghai days',()=>{
 const f=fixture();try{
  for(let i=0;i<10;i++){f.call(14222);assert.equal(f.last(14222).res,1);}f.call(14222);assert.equal(f.last(14222).res,0);assert.equal(getByLabel(f.players[2],'sword_door_score'),300);
  f.call(14221);assert.equal(f.last(14221).res,1);assert.equal(getByLabel(f.players[2],'gold'),980);f.call(14222);assert.equal(f.last(14222).res,1);assert.deepEqual(readSwordSeason(f.world)!.ranks,f.players.slice(0,3).map(p=>p.rid));
  f.at('2026-10-25T00:00:00+08:00');f.call(14211);assert.equal(f.last(14211).remain_count,10);assert.equal(f.last(14211).remain_buy_count,15);
  f.call(14222);f.at('2026-10-24T23:59:59+08:00');f.call(14211);assert.equal(f.last(14211).remain_count,9);
  const gold=getByLabel(f.players[2],'gold'),save=structuredClone(getSwordSave(f.players[2],f.world.now())),write=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...a)=>{write(...a);throw Error('injected buy');};f.call(14221);assert.equal(f.last(14221).res,0);assert.equal(getByLabel(f.players[2],'gold'),gold);assert.deepEqual(getSwordSave(f.players[2],f.world.now()),save);f.repo.saveModule=write;
 }finally{f.db.close();}
});

test('sword battle partial write rolls back rank swap, replay, logs, reward and quota then retries durably',()=>{
 const f=fixture();try{
  f.call(14211);const before=f.repo.getGlobal(swordKey(f.world)),write=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...a)=>{write(...a);throw Error('injected battle save');};
  const args={id:f.players[0].rid,index:f.players[0].rid};f.call(14212,args);assert.equal(f.last(14212).res,0);assert.equal(f.last(14002),undefined);assert.equal(f.repo.getGlobal(swordKey(f.world)),before);assert.equal(getSwordSave(f.players[2],f.world.now()).used,0);assert.equal(getByLabel(f.players[2],'sword_door_score'),0);assert.equal(f.repo.getBattleRecord(1,1),undefined);
  f.repo.saveModule=write;f.call(14212,args);assert.equal(f.last(14212).res,1);assert.equal(readSwordSeason(f.world)!.ranks[0],f.players[2].rid);
 }finally{f.db.close();}
});

test('sword Sunday awards and season marker commit together including offline roles; restart and rewind do not resend',()=>{
 const f=fixture();try{
  f.call(14211);f.world.onlineByRid.clear();f.at('2026-10-25T23:00:00+08:00');const add=f.repo.addMail.bind(f.repo);let writes=0;f.repo.addMail=mail=>{const id=add(mail);if(++writes===2)throw Error('injected season mail');return id;};
  assert.throws(()=>settleSwordSeason(f.world),/injected/);assert.equal(f.players.flatMap(p=>f.repo.listMails(p.rid)).length,0);assert.equal(readSwordSeason(f.world)!.settled,false);f.repo.addMail=add;settleSwordSeason(f.world);assert.equal(f.players.flatMap(p=>f.repo.listMails(p.rid)).length,3);
  const restart=new World({...f.world.deps} as any);restart.now=f.world.now;settleSwordSeason(restart);assert.equal(f.players.flatMap(p=>f.repo.listMails(p.rid)).length,3);
  f.at('2026-10-24T12:00:00+08:00');settleSwordSeason(restart);assert.equal(f.players.flatMap(p=>f.repo.listMails(p.rid)).length,3);f.call(14211);assert.equal(f.last(14211).can_challenge,0);f.call(14222);assert.equal(f.last(14222).res,0);
  f.at('2026-10-31T00:00:00+08:00');settleSwordSeason(restart);assert.equal(readSwordSeason(restart)!.settled,false);assert.equal(readSwordSeason(restart)!.start,Date.parse('2026-10-31T00:00:00+08:00')/1000);
 }finally{f.db.close();}
});

test('sword sparse top slots remain explicit vacancies; no generated players and vacancies cannot receive worship',()=>{
 const f=fixture();try{
  for(const p of f.players.slice(1,3)){p.set('arena',{point:0});p.flush(true);}f.call(14216);const rows=f.last(14216).top_rank_list;
  assert.equal(rows.length,3);assert.equal(rows[0].id,f.players[0].rid);assert.deepEqual(rows.slice(1).map((r:any)=>[r.id,r.name,r.is_thumb]),[[0,'',1],[0,'',1]]);
  f.call(14218,{rank:2,id:0,index:0});assert.equal(f.last(14218).res,0);assert.equal(getByLabel(f.players[2],'sword_door_score'),0);
 }finally{f.db.close();}
});
