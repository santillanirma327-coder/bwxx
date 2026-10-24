import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { DragonArenaModule } from '../src/game/modules/dragonArena.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { addByLabel,getByLabel } from '../src/game/services/wallet.ts';
import { addItem,countItem } from '../src/game/services/item.ts';
import { dragonSave,readDragonSeason,dragonKey,dragonRanks,settleDragonSeason } from '../src/game/services/dragonArenaState.ts';
import { makeBattleRecord,ourUnits } from '../src/game/services/battle.ts';
import { encode,decode,ByteReader,ByteWriter } from '../src/net/codec.ts';
import { readFileSync } from 'node:fs';

const data=new GameData('data/config'),schema=JSON.parse(readFileSync('data/protocol/recv.json','utf8'));
function fixture(){
 const db=new Db(':memory:'),repo=new Repo(db),world=new World({...WORLD_DEPS(data),repo} as any);world.deps.config.worldLevel=108;
 let now=Date.parse('2026-10-27T12:00:00+08:00')/1000;world.now=()=>now;
 const players:Player[]=[],packets:any[]=[],sessions=new Map<number,any>();
 for(let i=0;i<4;i++){
  const a=repo.findOrCreateAccount({account:'dragon-'+i,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'Dragon'+i,lev:200,sex:1,career:0,realm:0,gold:0}));
  p.set('hero',{heroes:[105010,105060,105040,301010].map((id,j)=>createHero(id,j+1,i===2?600:1,j===3?1:i===2?12:5)),next_id:5,max_num:100,buy_count:0});
  p.set('formation',{pos:{'4':4}});
  const save=dragonSave(p,now);save.attack=[26,27,28].map((type,j)=>({type,pos_list:[{pos:4,id:j+1}],is_hide:0}));save.defense=[29,30,31].map((type,j)=>({type,pos_list:[{pos:2,id:j+1}],is_hide:j===0?1:0}));p.markDirty('dragonArena');
  addItem(p,1000110,60);addByLabel(p,'gold',1000);p.flush(true);players.push(p);
  const session:any={player:p,world,send:(cmd:number,value:any)=>packets.push({rid:p.rid,cmd,data:structuredClone(value)})};sessions.set(p.rid,session);world.onlineByRid.set(p.rid,session);
 }
 const handlers=new Map<number,any>();new DragonArenaModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
  const call=(cmd:number,args={},i=2)=>{packets.length=0;const session=sessions.get(players[i].rid);handlers.get(cmd)({cmd,data:args,session,world,reply:session.send});for(const packet of packets){if(!schema[packet.cmd])continue;const w=new ByteWriter();encode(schema[packet.cmd],packet.data,w,{fillDefaults:packet.cmd===14002});decode(schema[packet.cmd],new ByteReader(w.toBuffer()));}};
 const last=(cmd:number)=>packets.findLast(p=>p.cmd===cmd)?.data,at=(iso:string)=>{now=Date.parse(iso)/1000;};
 const target=(i=2,rid=players[0].rid)=>{call(31801,{},i);const save=dragonSave(players[i],world.now());const order=save.enemies.indexOf(rid)+1;assert.ok(order>0);return{order,id:rid};};
 return{db,repo,world,players,sessions,packets,call,last,at,target};
}

test('dragon opens only Tuesday Thursday Saturday, requires role115/world108 and rolls seasons forward only',()=>{
 const f=fixture();try{
  f.at('2026-10-26T23:59:59+08:00');f.call(31801);assert.equal(f.last(31801).status,0);
  f.at('2026-10-27T00:00:00+08:00');f.call(31801);assert.equal(f.last(31801).status,1);assert.equal(f.last(31801).point,1000);assert.equal(f.last(31801).my_rank_lev,0);
  f.at('2026-10-28T12:00:00+08:00');f.call(31801);assert.equal(f.last(31801).status,0);
  f.at('2026-10-29T00:00:00+08:00');f.call(31801);assert.equal(f.last(31801).status,1);
  f.world.deps.config.worldLevel=107;f.call(31801);assert.equal(f.last(31801).status,0);assert.deepEqual(f.last(31801).enemy_list,[]);
  f.world.deps.config.worldLevel=108;f.players[2].row.lev=114;f.call(31801);assert.equal(f.last(31801).status,0);f.call(31814,{type:1});assert.deepEqual(f.last(31814).list,[]);
 }finally{f.db.close();}
});
test('dragon independent three-team saves validate ownership duplicates positions hide limit and rollback partial write',()=>{
 const f=fixture();try{
  const p=f.players[2],initial=structuredClone(dragonSave(p,f.world.now())),formation=f.repo.loadModule(p.rid,'formation',{});
  const attack=structuredClone(initial.attack);attack[0].pos_list[0].pos=6;f.call(31815,{type:1,list:attack});assert.equal(f.last(31815).res,1);f.call(31814,{type:1});assert.equal(f.last(31814).list[0].pos_list[0].pos,6);assert.deepEqual(f.repo.loadModule(p.rid,'formation',{}),formation);
  for(const bad of [attack.map(t=>({...t,pos_list:[{pos:1,id:1}]})),attack.map(t=>({...t,pos_list:[{pos:7,id:99}]})),attack.slice(0,2)]){f.call(31815,{type:1,list:bad});assert.equal(f.last(31815).res,0);}
  const defense=structuredClone(initial.defense);defense[1].is_hide=1;f.call(31815,{type:2,list:defense});assert.equal(f.last(31815).res,0);
  const write=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...a)=>{write(...a);throw Error('injected team save');};
  f.call(31815,{type:1,list:initial.attack});assert.equal(f.last(31815).res,0);assert.equal(dragonSave(p,f.world.now()).attack[0].pos_list[0].pos,6);f.repo.saveModule=write;
  f.call(31817,{type1:26,type2:27});assert.equal(f.last(31817).res,1);assert.equal(dragonSave(p,f.world.now()).attack[0].pos_list[0].id,2);
  f.call(31817,{type1:26,type2:29});assert.equal(f.last(31817).res,0);
 }finally{f.db.close();}
});
test('dragon real best-of-three victory costs three tokens once, two recordings, separate positions, score and genuine ranked enrollment',()=>{
 const f=fixture();try{
  const p=f.players[2],args=f.target(),initial=structuredClone(dragonSave(p,f.world.now())),formation=f.repo.loadModule(p.rid,'formation',{});
  f.call(31819,args);const preview=f.last(31819);assert.equal(preview.combat_list[1].embattle_list[0].is_hide,1);assert.deepEqual(preview.combat_list[1].embattle_list[0].s_hero_list,[]);assert.equal(preview.combat_list[1].embattle_list[1].s_hero_list.length,1);
  f.call(31802,args);assert.equal(f.last(31802).res,1);assert.equal(f.last(14002),undefined,'native client requests each recording after result');
  const result=f.last(31803);assert.equal(result.all_result,1);assert.equal(result.combat_list.length,2);assert.equal(result.s_point_change,20);assert.equal(result.t_point_change,-20);
  assert.equal(countItem(p,1000110),57);assert.equal(getByLabel(p,'reputation'),50);assert.equal(getByLabel(p,'gold'),1000);assert.deepEqual(f.repo.loadModule(p.rid,'formation',{}),formation);assert.deepEqual(dragonSave(p,f.world.now()).attack,initial.attack);
  assert.deepEqual(dragonRanks(readDragonSeason(f.world)!),[p.rid]);assert.equal(readDragonSeason(f.world)!.scores[f.players[0].rid],980);
  const first=result.combat_list[0];f.call(14318,{record_id:first.record_id});assert.equal(f.last(14318).res,1);const record=f.last(14002);assert.equal(record.type,23);assert.equal(record.record_type,0);assert.equal(record.result,1);assert.deepEqual(record.role_list[0].hero_list.map((h:any)=>h.pos),[4]);assert.deepEqual(record.role_list[1].hero_list.map((h:any)=>h.pos),[2]);assert.equal(countItem(p,1000110),57);
  f.call(31809);const log=f.last(31809).list[0];f.call(31810,{id:log.id});assert.equal(f.last(31810).his_list.length,2);
  f.call(14318,{record_id:first.record_id},3);assert.equal(f.last(14318).res,0);assert.equal(f.last(14002),undefined);
 }finally{f.db.close();}
});
test('dragon attacker defeat does not lose points; defender unranked until own challenge and gains no fake battle rewards',()=>{
 const f=fixture();try{
  const args=f.target(0,f.players[2].rid);f.call(31802,args,0);assert.equal(f.last(31802).res,1);const result=f.last(31803);assert.equal(result.all_result,-1);assert.equal(result.s_point_change,0);assert.equal(result.t_point_change,0);assert.equal(result.combat_list.length,2);
  assert.equal(readDragonSeason(f.world)!.scores[f.players[0].rid],1000);assert.deepEqual(dragonRanks(readDragonSeason(f.world)!),[f.players[0].rid]);assert.equal(getByLabel(f.players[2],'reputation'),0);
  f.call(31813,{},2);assert.equal(f.last(31813).my_rank,0);assert.equal(f.last(31813).my_point,1000);
 }finally{f.db.close();}
});
test('dragon forged target empty teams and insufficient tokens never spend or produce recordings',()=>{
 const f=fixture();try{
  const args=f.target();for(const bad of [{...args,order:99},{...args,id:1}]){f.call(31802,bad);assert.equal(f.last(31802).res,0);assert.equal(f.last(31803),undefined);}
  dragonSave(f.players[2],f.world.now()).attack[0].pos_list=[];f.call(31802,args);assert.equal(f.last(31802).res,0);assert.equal(countItem(f.players[2],1000110),60);
  assert.equal(f.repo.getGlobal(dragonKey(f.world))!==undefined,true);assert.equal(readDragonSeason(f.world)!.logs.length,0);
  const p=f.players[0],their=f.target(0,f.players[1].rid);p.set('bag',{items:[],next_id:1000});f.call(31802,their,0);assert.equal(f.last(31802).res,0);assert.equal(dragonSave(p,f.world.now()).count,0);
 }finally{f.db.close();}
});
test('dragon battle partial module write rolls back tokens scores recordings logs and enrollment, retry succeeds',()=>{
 const f=fixture();try{
  const p=f.players[2],args=f.target(),before=f.repo.getGlobal(dragonKey(f.world)),insert=f.repo.insertBattleRecord.bind(f.repo),ids:number[]=[];
  f.repo.insertBattleRecord=(...a)=>{const id=insert(...a);ids.push(id);return id;};
  const write=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...a)=>{write(...a);throw Error('injected battle partial write');};
  f.call(31802,args);assert.equal(f.last(31802).res,0);assert.equal(f.last(31803),undefined);assert.equal(f.repo.getGlobal(dragonKey(f.world)),before);assert.equal(countItem(p,1000110),60);assert.equal(getByLabel(p,'reputation'),0);assert.equal(dragonSave(p,f.world.now()).count,0);for(const id of ids)assert.equal(f.repo.getBattleRecord(1,id),undefined);
  f.repo.saveModule=write;f.call(31802,args);assert.equal(f.last(31802).res,1);assert.equal(countItem(p,1000110),57);
 }finally{f.db.close();}
});
test('dragon daily 1/3/5 chests are exact, durable, single claim and forward-day reset resists rollback',()=>{
 const f=fixture();try{
  const p=f.players[2];f.call(31806,{num:1});assert.equal(f.last(31806).res,0);
  for(let i=0;i<5;i++){f.call(31801);const enemy=f.last(31801).enemy_list[0];f.call(31802,{order:enemy.index,id:enemy.id});assert.equal(f.last(31802).res,1);if([1,3,5].includes(i+1)){f.call(31806,{num:i+1});assert.equal(f.last(31806).res,1);}}
  assert.equal(getByLabel(p,'reputation'),850);assert.equal(countItem(p,1000080),1);assert.equal(countItem(p,1000110),45);
  f.call(31806,{num:5});assert.equal(f.last(31806).res,0);assert.equal(getByLabel(p,'reputation'),850);
  f.at('2026-10-28T00:00:00+08:00');f.call(31801);assert.equal(f.last(31801).total_num,0);f.at('2026-10-27T23:59:59+08:00');f.call(31806,{num:5});assert.equal(f.last(31806).res,0);
 }finally{f.db.close();}
});
test('dragon real top three worship does not use gold, validates rank, persists total and rejects duplicates across reload and rollback',()=>{
 const f=fixture();try{
  for(let i=0;i<3;i++){f.call(31802,f.target(i,f.players[(i+1)%3].rid),i);assert.equal(f.last(31802).res,1);}
  f.call(31811);const top=f.last(31811).top_rank_list;assert.equal(top.length,3);const row=top[0],args={id:row.id,rank:1},before=getByLabel(f.players[2],'reputation'),raw=f.repo.getGlobal(dragonKey(f.world));
  f.call(31812,{...args,rank:2});assert.equal(f.last(31812).res,0);
  const write=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...a)=>{write(...a);throw Error('injected like');};f.call(31812,args);assert.equal(f.last(31812).res,0);assert.equal(f.repo.getGlobal(dragonKey(f.world)),raw);assert.equal(getByLabel(f.players[2],'reputation'),before);f.repo.saveModule=write;
  for(const row of top){f.call(31812,{rank:row.rank,id:row.id});assert.equal(f.last(31812).res,1);}
  assert.equal(getByLabel(f.players[2],'reputation')-before,150);assert.equal(getByLabel(f.players[2],'gold'),1000);
  f.call(31811);assert.ok(f.last(31811).top_rank_list.every((r:any)=>r.is_thumb===1&&r.thumb_num===1));f.call(31812,args);assert.equal(f.last(31812).res,0);
  assert.equal(dragonSave(new Player(f.repo,f.repo.getRole(f.players[2].rid)!),f.world.now()).liked.length,3);
  f.at('2026-10-28T00:00:00+08:00');f.call(31812,args);assert.equal(f.last(31812).res,1);f.at('2026-10-27T23:59:59+08:00');f.call(31812,args);assert.equal(f.last(31812).res,0);
 }finally{f.db.close();}
});
test('dragon Saturday23 mail includes offline entrants, failure rolls all mail back, restart and clock rollback never duplicate or reopen',()=>{
 const f=fixture();try{
  f.call(31802,f.target());assert.equal(f.last(31802).res,1);const args=f.target(0,f.players[1].rid);f.call(31802,args,0);
  f.world.onlineByRid.clear();const add=f.repo.addMail.bind(f.repo);let n=0;f.repo.addMail=(...a)=>{if(++n===2)throw Error('injected second mail');return add(...a);};
  f.at('2026-10-31T23:00:00+08:00');assert.throws(()=>settleDragonSeason(f.world));assert.equal(f.players.flatMap(p=>f.repo.listMails(p.rid)).length,0);assert.equal(readDragonSeason(f.world)!.settled,false);
  f.repo.addMail=add;settleDragonSeason(f.world);assert.equal(f.players.flatMap(p=>f.repo.listMails(p.rid)).length,2);assert.equal(readDragonSeason(f.world)!.settled,true);settleDragonSeason(f.world);assert.equal(f.players.flatMap(p=>f.repo.listMails(p.rid)).length,2);
  f.at('2026-10-31T22:00:00+08:00');f.call(31801);assert.equal(f.last(31801).status,0);
  f.at('2026-11-03T00:00:00+08:00');f.call(31801);assert.equal(f.last(31801).status,1);assert.equal(f.last(31801).my_rank_lev,0);assert.equal(f.last(31801).point,1000);assert.equal(f.last(31801).history_top_pos,1);
 }finally{f.db.close();}
});
test('dragon configured robots remain explicit unranked opponents, refresh cooldown and native wire schemas are valid',()=>{
 const f=fixture();try{
  for(let i=0;i<4;i++)dragonSave(f.players[i],f.world.now()).defense[0].pos_list=[];
  f.call(31801);const enemies=f.last(31801).enemy_list;assert.equal(enemies.length,3);assert.ok(enemies.every((r:any)=>r.is_robot===1&&r.zone_id===0));
  f.call(31804);assert.equal(f.last(31804).res,1);f.call(31804);assert.equal(f.last(31804).res,0);
  for(const packet of f.packets){if(!schema[packet.cmd])continue;const w=new ByteWriter();encode(schema[packet.cmd],packet.data,w);decode(schema[packet.cmd],new ByteReader(w.toBuffer()));}
  f.call(31813);assert.deepEqual(f.last(31813).rank_list,[]);
 }finally{f.db.close();}
});
test('dragon timeout uses higher real damage only when both sides survive and does not alter standard battles',()=>{
 const f=fixture();try{
  const p=f.players[2],ctx:any={world:f.world,session:f.sessions.get(p.rid)},ours=ourUnits(ctx,p,undefined,26,{'4':1}),foes=ourUnits(ctx,f.players[1],undefined,29,{'2':1}).map(u=>({...u,id:90001,hp:1e10,hp_max:1e10,atk:1}));
  for(const u of ours){u.hp=u.hp_max=1e10;}
  const opts={type:23,stageId:0,sceneId:101,ourUnits:ours,foeUnits:foes,newbieProtection:false,maxRounds:1};
  const standard:any=makeBattleRecord(ctx,p,opts),dragon:any=makeBattleRecord(ctx,p,{...opts,timeoutHigherDamage:true});
  assert.equal(standard.result,0);assert.equal(dragon.result,1);assert.equal(dragon.round,1);assert.ok(Object.values(dragon.our_hp_left).some((hp:any)=>hp>0));assert.ok(Object.values(dragon.foe_hp_left).some((hp:any)=>hp>0));
 }finally{f.db.close();}
});

test('dragon split first two games plays decisive third, and top20 alone may hide two defenses',()=>{
 const f=fixture();try{
  const weak=f.players[0].get<any>('hero',()=>null),strong=f.players[2].get<any>('hero',()=>null);
  weak.heroes[1]=createHero(105060,2,600,12);strong.heroes[1]=createHero(105060,2,1,5);
  f.players[0].markDirty('hero');f.players[2].markDirty('hero');
  f.call(31802,f.target());assert.equal(f.last(31802).res,1);const result=f.last(31803);assert.equal(result.all_result,1);assert.deepEqual(result.combat_list.map((x:any)=>x.result),[1,2,1]);assert.equal(countItem(f.players[2],1000110),57);
  const defense=structuredClone(dragonSave(f.players[2],f.world.now()).defense);defense[1].is_hide=1;f.call(31815,{type:2,list:defense});assert.equal(f.last(31815).res,1);
  f.call(31801,{},0);assert.ok(f.last(31801).enemy_list.some((r:any)=>r.id===f.players[2].rid),'nearby real opponents remain available after points diverge');
 }finally{f.db.close();}
});
test('dragon daily chest partial save failure preserves claim and wallet and can be retried exactly once',()=>{
 const f=fixture();try{
  f.call(31802,f.target());const p=f.players[2],before=getByLabel(p,'reputation'),write=f.repo.saveModule.bind(f.repo);
  f.repo.saveModule=(...a)=>{write(...a);throw Error('injected chest save');};f.call(31806,{num:1});assert.equal(f.last(31806).res,0);assert.equal(getByLabel(p,'reputation'),before);assert.deepEqual(dragonSave(p,f.world.now()).claimed,[]);
  f.repo.saveModule=write;f.call(31801);assert.equal(f.last(31801).target_awards[0].status,2);f.call(31806,{num:1});assert.equal(f.last(31806).status,1);assert.equal(getByLabel(p,'reputation'),before+100);f.call(31801);assert.equal(f.last(31801).target_awards[0].status,1);f.call(31806,{num:1});assert.equal(f.last(31806).res,0);
 }finally{f.db.close();}
});
