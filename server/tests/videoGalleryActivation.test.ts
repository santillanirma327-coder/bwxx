/** Default-chain acceptance contracts, initially red while the original gallery receives are absent. */
import assert from 'node:assert/strict';import {test,type TestContext} from 'node:test';
import {readFileSync} from 'node:fs';import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';import {WORLD_DEPS} from '../tools/testEnv.ts';import {createModules} from '../src/game/modules/index.ts';
import {createHero} from '../src/game/services/heroState.ts';import {encodeFrame} from '../src/net/codec.ts';
const data=new GameData('data/config'),schemas=JSON.parse(readFileSync('data/protocol/recv.json','utf8'));
function fixture(t:TestContext) {
  const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());const players=['录像发起者','录像真实对手'].map(name=>{
    const a=repo.findOrCreateAccount({account:name,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name,lev:200,career:0,sex:1,realm:1,gold:0}));
    p.set('hero',{heroes:[createHero(105010,1,40,6)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':1000}});assert.ok(p.flush(true));return p;
  });
  const modules=createModules(),handlers=new Map<number,any>(),owners=new Map<number,string[]>(),packets:any[]=[],world:any={deps:{...WORLD_DEPS(data),repo},modules,now:()=>players[0].row.created_at+3,log:{info(){},warn(){},error(){},debug(){}},invalidateRank(){},getOnline:(id:number)=>sessions.find(s=>s.player.rid===id)};
  const sessions:any[]=players.map(player=>({player,world,send(cmd:number,value:any){if(cmd>=14040&&cmd<=14046&&schemas[cmd])encodeFrame(cmd,schemas[cmd],value,{fillDefaults:false});packets.push({rid:player.rid,cmd,data:structuredClone(value)});}}));
  for(const module of modules)module.register({on:(cmd,h)=>{owners.set(cmd,[...(owners.get(cmd)??[]),module.name]);handlers.set(cmd,h);}});
  const call=(cmd:number,args:any={},index=0)=>{packets.length=0;handlers.get(cmd)?.({cmd,data:args,session:sessions[index],world,reply(){}});return packets.findLast(p=>p.rid===players[index].rid&&p.cmd===cmd)?.data;};
  return {db,repo,modules,owners,players,sessions,packets,world,call,sql:()=>db.all('SELECT * FROM role_module ORDER BY rid,module'),duel(){const reply=call(14030,{id:BigInt(players[1].rid)});assert.equal(reply.res,1);return Number(reply.record_id);}};
}
test('default gallery owns original14040..46 once and leaves shared battle-record handlers intact',t=>{
  const f=fixture(t);assert.equal(f.modules.filter(m=>m.name==='videoGallery').length,1);
  for(const cmd of [14040,14041,14042,14043,14044,14045,14046])assert.deepEqual(f.owners.get(cmd),['videoGallery']);
  for(const cmd of [14009,14013,14047])assert.deepEqual(f.owners.get(cmd),['battleRecords']);
});
test('default original three-like quota is read-only, low-level closed and preserves unrelated pending work',t=>{
  const f=fixture(t),p=f.players[0];p.updateRole({lev:1});assert.equal(f.call(14046)?.like_num,0);p.updateRole({lev:10});p.set('unrelated',{pending:7});const before=f.sql();
  assert.equal(f.call(14046)?.like_num,3);assert.deepEqual(f.sql(),before);assert.equal(p.dirtyCount,1);assert.deepEqual(p.read('unrelated'),{pending:7});
});
test('default personal records list a real owned duel using its frozen combat profiles after rename',t=>{
  const f=fixture(t),id=f.duel(),record=structuredClone(f.repo.getBattleRecord(1,id));f.players[0].updateRole({name:'战后新名字'});f.players[0].set('unrelated',{pending:8});const before=f.sql();
  const panel=f.call(14040,{id:21});assert.ok(panel?.record_list.length,'Actual personal list must reply');const row=panel.record_list.find((r:any)=>Number(r.record_id)===id);assert.ok(row);assert.equal(row.type,4);assert.equal(row.fighter_list[0].name_1,'录像发起者');assert.equal(row.fighter_list[1].name_1,'录像真实对手');
  assert.deepEqual(f.repo.getBattleRecord(1,id),record);assert.deepEqual(f.sql(),before);assert.equal(f.players[0].dirtyCount,1);
});
test('default direct gallery replay uses original99 result routing and cannot change the original battle or player state',t=>{
  const f=fixture(t),id=f.duel(),beforeRecord=structuredClone(f.repo.getBattleRecord(1,id));f.players[0].set('unrelated',{pending:9});const before=f.sql();
  f.call(14045,{record_id:BigInt(id)});const replay=f.packets.find(p=>p.cmd===14002)?.data;assert.ok(replay,'Actual gallery play must deliver a wire battle');assert.equal(replay.type,99);assert.equal(replay.result,beforeRecord!.result);assert.deepEqual(replay.round_list,beforeRecord!.round_list);
  assert.deepEqual(f.repo.getBattleRecord(1,id),beforeRecord);assert.deepEqual(f.sql(),before);assert.equal(f.players[0].dirtyCount,1);
});
