import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {readFileSync} from 'node:fs';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';import {WORLD_DEPS} from '../tools/testEnv.ts';
import {createModules} from '../src/game/modules/index.ts';import {createHero} from '../src/game/services/heroState.ts';
import {duanState,duanSave} from '../src/game/services/duanState.ts';
import {startDuanMatch,settleDuanMatch} from '../src/game/services/duanMatches.ts';
import {encodeFrame} from '../src/net/codec.ts';
const anchor=Date.parse('2026-11-02T00:00:00+08:00')/1000,data=new GameData('data/config'),schemas=JSON.parse(readFileSync('data/protocol/recv.json','utf8'));
function fixture(t:TestContext){
  const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());let now=anchor+9*86400;
  const players=['段位录像发起者','段位真实防守','段位录像观众'].map((name,i)=>{
    const a=repo.findOrCreateAccount({account:name,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name,lev:160,career:0,sex:1,realm:0,gold:0}),()=>now);
    p.set('hero',{heroes:[createHero(105010,1,i===0?100:1,1),createHero(105020,2,i===0?100:1,1)],next_id:3,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});assert.ok(p.flush(true));return p;
  });
  const modules=createModules(),packets:any[]=[],handlers=new Map<number,any>(),world:any={deps:{...WORLD_DEPS(data),repo,config:{zoneId:1,openTime:anchor,worldLevel:160,platform:'video-test'}},modules,
    now:()=>now,getOnline:(rid:number)=>sessions.find(s=>s.player.rid===rid),invalidateRank(){},log:{info(){},warn(){},error(){},debug(){}},broadcast(cmd:number,value:any,predicate:any){for(const s of sessions)if(!predicate||predicate(s))s.send(cmd,value);}};
  const sessions:any[]=players.map(player=>({world,player,send(cmd:number,value:any){if(schemas[cmd]&&cmd>=14040&&cmd<=14046)encodeFrame(cmd,schemas[cmd],value,{fillDefaults:false});packets.push({rid:player.rid,cmd,data:structuredClone(value)});}}));
  const context=(index=0,data:any={sys_type:1})=>({world,session:sessions[index],cmd:14301,data,reply(){}} as any);
  for(const m of modules)m.register({on:(cmd,h)=>handlers.set(cmd,h)});
  const call=(cmd:number,args:any={},index=2)=>{packets.length=0;handlers.get(cmd)({...context(index,args),cmd});return packets.findLast(p=>p.rid===players[index].rid&&p.cmd===cmd)?.data;};
  return {db,repo,world,players,sessions,packets,call,context,clock:(n:number)=>{now=n;},advance:(n:number)=>{now+=n;},state:(i=0)=>duanState(context(i)),
    sql:()=>({modules:db.all('SELECT * FROM role_module ORDER BY rid,module'),records:db.all('SELECT * FROM battle_record ORDER BY id'),global:db.all('SELECT * FROM global_kv ORDER BY k')}),
    battle(){const c=context(0,{type:0,is_skip:0,sys_type:1});startDuanMatch(c);now+=3;const b=settleDuanMatch(c);assert.ok(b);return b;},
    king(){now=anchor+18*86400;for(const index of [0,1]){const c=context(index),s=duanState(c);s.initialLevel=s.progress.level=s.progress.maxLevel=18;s.teams={20:{2:1},21:{5:2}};players[index].commitMutation(()=>duanSave(c,s));}}};
}

test('real ordinary ranked journal projects native kind6/type1 and frozen tiers/power without creating any gallery state',t=>{
  const f=fixture(t),b=f.battle(),id=b.recordIds[0],before=f.sql(),record=f.repo.getBattleRecord(1,id) as any;
  f.players[0].updateRole({name:'段位战后改名'});f.players[2].set('unrelated',{pending:6});
  const row=f.call(14040,{id:20}).record_list.find((r:any)=>r.record_id===id);assert.ok(row);assert.equal(row.type,6);assert.equal(row.combat_type,1);assert.equal(row.fighter_list[0].name_1,'段位录像发起者');
  assert.equal(row.fighter_list[0].dan,record.duanProfiles[0].level);assert.equal(row.fighter_list[0].fc_1,record.duanProfiles[0].fc);assert.equal(row.fighter_list[0].rank_1,0);assert.deepEqual(f.sql(),before);assert.equal(f.players[2].dirtyCount,1);
  assert.equal(f.call(14040,{id:21},0).record_list.length,1);assert.equal(f.call(14040,{id:21},2).record_list.length,0);
});

test('gallery replay of pending real ranked combat uses99 and preserves every owning playback acknowledgement and economic value',t=>{
  const f=fixture(t),b=f.battle(),id=b.recordIds[0],before=f.sql(),state=structuredClone(f.state());f.players[0].set('unrelated',{pending:99});
  f.call(14045,{record_id:BigInt(id)},0);const replay=f.packets.find(p=>p.cmd===14002)?.data;assert.ok(replay);assert.equal(replay.type,99);assert.deepEqual(replay.round_list,(f.repo.getBattleRecord(1,id) as any).round_list);
  assert.deepEqual(f.state(),state);assert.deepEqual(f.sql().modules,before.modules);assert.deepEqual(f.sql().records,before.records);assert.equal(f.players[0].dirtyCount,1);assert.deepEqual(f.state().playback!.seen,[]);
});

test('king wheel exposes each actual encounter as kind6/type2 with its own teams, rounds and winner; it cannot invent a whole-match replay',t=>{
  const f=fixture(t);f.king();const b=f.battle();assert.equal(b.kind,2);assert.equal(b.recordIds.length,2);const before=f.sql(),rows=f.call(14040,{id:20}).record_list;
  assert.deepEqual(rows.map((r:any)=>r.record_id).sort((a:number,b:number)=>a-b),b.recordIds);assert.ok(rows.every((r:any)=>r.combat_type===2&&r.type===6));
  for(const id of b.recordIds){const row=rows.find((r:any)=>r.record_id===id),record=f.repo.getBattleRecord(1,id) as any;assert.deepEqual(row.fighter_list[0].hero_list_1.map((h:any)=>h.pos),record.role_list[0].hero_list.map((h:any)=>h.pos));assert.deepEqual(row.fighter_list[1].hero_list_1.map((h:any)=>h.pos),record.role_list[1].hero_list.map((h:any)=>h.pos));assert.equal(row.round_now,record.round);assert.equal(row.result,record.result===1?1:2);}
  assert.deepEqual(f.sql(),before);assert.deepEqual(f.state().playback!.seen,[]);
});

test('foreign ranked likes/collections/share links obey current-season publication, while historical quota and owner records remain readable',t=>{
  const f=fixture(t),b=f.battle(),id=b.recordIds[0];assert.equal(f.call(14041,{id:20,record_id:id}).res,1);assert.equal(f.call(14042,{id:20,record_id:id,type:1}).res,1);
  const msg=`{video,跨服段位,${id},段位录像发起者,段位真实防守}`;f.call(10400,{channel:1,msg});assert.ok(f.packets.some(p=>p.cmd===10400));assert.equal(f.call(14043,{id:20,record_id:id}).share_num,1);
  f.clock(anchor+21*86400+1);const before=f.sql();assert.equal(f.call(14046).like_num,3);assert.deepEqual(f.call(14040,{id:20}).record_list,[]);assert.equal(f.call(14040,{id:22}).record_list[0].record_id,id);
  f.call(14045,{record_id:id});assert.ok(!f.packets.some(p=>p.cmd===14002));assert.deepEqual(f.call(10413).arr1,[]);assert.equal(f.call(14040,{id:21},0).record_list[0].record_id,id);assert.deepEqual(f.sql(),before);
});

for(const edit of ['record','journal','warm'])test(`ranked${edit} corruption refuses gallery reads/replay/interaction without acknowledging or repairing source`,t=>{
  const f=fixture(t),b=f.battle(),id=b.recordIds[0];
  if(edit==='record')f.db.run("UPDATE battle_record SET data='null' WHERE id=?",id);
  if(edit==='journal')f.db.run("UPDATE role_module SET data='null' WHERE rid=? AND module='kfLol'",f.players[0].rid);
  if(edit==='warm'){f.players[0].read('kfLol');f.db.run("UPDATE role_module SET data='{}' WHERE rid=? AND module='kfLol'",f.players[0].rid);}
  const before=f.sql();f.call(14040,{id:20});assert.ok(!f.packets.some(p=>p.cmd===14040));f.call(14045,{record_id:id});assert.ok(!f.packets.some(p=>p.cmd===14002));assert.equal(f.call(14041,{id:20,record_id:id}).res,0);assert.deepEqual(f.sql(),before);
});

test('a collected ranked battle that loses public qualification retains frozen collection metadata and can release its slot without replay access',t=>{
  const f=fixture(t),b=f.battle(),id=b.recordIds[0];assert.equal(f.call(14042,{id:20,record_id:id,type:1}).res,1);
  f.clock(anchor+21*86400+1);const before=f.sql(),row=f.call(14040,{id:22}).record_list.find((r:any)=>r.record_id===id);
  assert.ok(row,'A no-longer-public collection must remain removable through the original collection row');assert.equal(row.had_stored,1);assert.equal(row.fighter_list[0].name_1,'段位录像发起者');assert.deepEqual(f.sql(),before);
  for(const cmd of [14041,14043,14044])assert.equal(f.call(cmd,{id:22,record_id:id}).res,0);
  f.call(14045,{record_id:id});assert.ok(!f.packets.some(p=>p.cmd===14002));assert.deepEqual(f.sql(),before);
  assert.equal(f.call(14042,{id:22,record_id:id,type:2}).res,1);assert.deepEqual(f.call(14040,{id:22}).record_list,[]);
  assert.deepEqual(f.sql().records,before.records);assert.deepEqual(f.sql().modules,before.modules);assert.equal(f.call(14042,{id:20,record_id:id,type:1}).res,0);
});
