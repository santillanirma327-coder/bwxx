/** Default-chain acceptance contracts, initially red while the original gallery receives are absent. */
import assert from 'node:assert/strict';import {test,type TestContext} from 'node:test';
import {readFileSync} from 'node:fs';import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';import {WORLD_DEPS} from '../tools/testEnv.ts';import {createModules} from '../src/game/modules/index.ts';
import {createHero} from '../src/game/services/heroState.ts';import {encodeFrame} from '../src/net/codec.ts';
import {videoActorKey,videoStatsKey} from '../src/game/services/videoGalleryState.ts';
import {videoPublicationPrefix} from '../src/game/services/videoGalleryRecords.ts';
const data=new GameData('data/config'),schemas=JSON.parse(readFileSync('data/protocol/recv.json','utf8'));
function fixture(t:TestContext) {
  const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());const players=['录像发起者','录像真实对手','录像观众'].map(name=>{
    const a=repo.findOrCreateAccount({account:name,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name,lev:200,career:0,sex:1,realm:1,gold:0}));
    p.set('hero',{heroes:[createHero(105010,1,40,6)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':1000}});assert.ok(p.flush(true));return p;
  });
  let now=players[0].row.created_at+3;
  const modules=createModules(),handlers=new Map<number,any>(),owners=new Map<number,string[]>(),packets:any[]=[],world:any={deps:{...WORLD_DEPS(data),repo},modules,now:()=>now,log:{info(){},warn(){},error(){},debug(){}},invalidateRank(){},getOnline:(id:number)=>sessions.find(s=>s.player.rid===id),broadcast(cmd:number,value:any,predicate:any){for(const s of sessions)if(!predicate||predicate(s))s.send(cmd,value);}};
  world.deps.config.platform='video-test';
  const sessions:any[]=players.map(player=>({player,world,send(cmd:number,value:any){if(cmd>=14040&&cmd<=14046&&schemas[cmd])encodeFrame(cmd,schemas[cmd],value,{fillDefaults:false});packets.push({rid:player.rid,cmd,data:structuredClone(value)});}}));
  for(const module of modules)module.register({on:(cmd,h)=>{owners.set(cmd,[...(owners.get(cmd)??[]),module.name]);handlers.set(cmd,h);}});
  const call=(cmd:number,args:any={},index=0)=>{packets.length=0;handlers.get(cmd)?.({cmd,data:args,session:sessions[index],world,reply(){}});return packets.findLast(p=>p.rid===players[index].rid&&p.cmd===cmd)?.data;};
  return {db,repo,modules,owners,players,sessions,packets,world,call,setTime:(n:number)=>{now=n;},advance:(n:number)=>{now+=n;},all:()=>db.all('SELECT * FROM global_kv ORDER BY k'),sql:()=>db.all('SELECT * FROM role_module ORDER BY rid,module'),duel(){const reply=call(14030,{id:BigInt(players[1].rid)});assert.equal(reply.res,1);return Number(reply.record_id);}};
}
test('default gallery owns original14040..46 once and leaves shared battle-record handlers intact',t=>{
  const f=fixture(t);assert.equal(f.modules.filter(m=>m.name==='videoGallery').length,1);
  for(const cmd of [14040,14041,14042,14043,14044,14045,14046])assert.deepEqual(f.owners.get(cmd),['videoGallery']);
  for(const cmd of [14009,14013,14047])assert.deepEqual(f.owners.get(cmd),['battleRecords']);
});

test('both actual participants see the frozen personal duel; low-level, unknown and cross-zone sources stay closed',t=>{
  const f=fixture(t),id=f.duel();assert.equal(f.call(14040,{id:21},1).record_list[0].record_id,id);
  f.players[0].updateRole({lev:9});f.call(14045,{record_id:id});assert.ok(!f.packets.some(p=>p.cmd===14002));
  f.players[0].updateRole({lev:200});f.call(14040,{id:999});assert.ok(!f.packets.some(p=>p.cmd===14040));
  const raw=f.repo.getBattleRecord(1,id)!;const foreign=f.repo.saveBattleRecord(2,f.players[0].rid,raw);f.call(14045,{record_id:foreign});assert.ok(!f.packets.some(p=>p.cmd===14002));
  const legacy=f.repo.saveBattleRecord(1,f.players[0].rid,raw);f.call(14045,{record_id:legacy});assert.ok(!f.packets.some(p=>p.cmd===14002));
});

test('actual duel publication and its seal roll back with failed combat persistence, with no false live result',t=>{
  const f=fixture(t),write=f.repo.setGlobal.bind(f.repo);let writes=0;f.repo.setGlobal=(k,v)=>{write(k,v);if(++writes===2)throw Error('after seal SQL fault');};
  assert.equal(f.call(14030,{id:f.players[1].rid}).res,0);assert.deepEqual(f.all(),[]);assert.deepEqual(f.db.all('SELECT * FROM battle_record'),[]);assert.ok(!f.packets.some(p=>p.cmd===14002));
  f.repo.setGlobal=write;assert.ok(f.duel()>0);
});

test('likes use three real receipts per Shanghai day, deny duplicates/cooldown, and block a cold-style clock rollback',t=>{
  const f=fixture(t),ids=Array.from({length:5},()=>f.duel());
  assert.equal(f.call(14041,{id:14,record_id:ids[0]},2).new_like_num,1);assert.equal(f.call(14046,{},2).like_num,2);
  const after=f.all();assert.equal(f.call(14041,{id:14,record_id:ids[0]},2).res,0);assert.equal(f.call(14041,{id:14,record_id:ids[1]},2).res,0);assert.deepEqual(f.all(),after);
  f.advance(2);assert.equal(f.call(14041,{id:14,record_id:ids[1]},2).res,1);f.advance(2);assert.equal(f.call(14041,{id:14,record_id:ids[2]},2).res,1);assert.equal(f.call(14046,{},2).like_num,0);
  f.advance(2);assert.equal(f.call(14041,{id:14,record_id:ids[3]},2).res,0);
  const prior=f.world.now();f.advance(86400);assert.equal(f.call(14046,{},2).like_num,3);assert.equal(f.call(14041,{id:14,record_id:ids[3]},2).res,1);
  f.setTime(prior);const before=f.all();assert.equal(f.call(14046,{},2).like_num,0);assert.equal(f.call(14041,{id:14,record_id:ids[4]},2).res,0);assert.deepEqual(f.all(),before);
});

test('thirty real collections persist, duplicate/overflow deny, removal frees one slot without flushing unrelated progress',t=>{
  const f=fixture(t),ids=Array.from({length:31},()=>f.duel()),p=f.players[0];p.set('unrelated',{pending:30});const sql=f.sql();
  for(const id of ids.slice(0,30))assert.equal(f.call(14042,{id:14,record_id:id,type:1}).res,1);
  const before=f.all();assert.equal(f.call(14042,{id:14,record_id:ids[0],type:1}).res,0);assert.equal(f.call(14042,{id:14,record_id:ids[30],type:1}).res,0);assert.deepEqual(f.all(),before);
  assert.equal(f.call(14040,{id:22}).record_list.length,30);assert.equal(f.call(14042,{id:22,record_id:ids[0],type:2}).res,1);assert.equal(f.call(14042,{id:14,record_id:ids[30],type:1}).res,1);
  const stored=f.call(14040,{id:22}).record_list;assert.equal(stored.length,30);assert.ok(!stored.some((r:any)=>r.record_id===ids[0]));assert.ok(stored.some((r:any)=>r.record_id===ids[30]));assert.deepEqual(f.sql(),sql);assert.equal(p.dirtyCount,1);
});

for(const failAt of [1,2,3,4])test(`like partial SQL fault${failAt} leaves no receipt/quota loss and retry succeeds`,t=>{
  const f=fixture(t),id=f.duel(),before=f.all(),write=f.repo.setGlobal.bind(f.repo);let writes=0;
  f.repo.setGlobal=(k,v)=>{write(k,v);if(++writes===failAt)throw Error('partial SQL fault');};
  assert.equal(f.call(14041,{id:14,record_id:id},2).res,0);assert.deepEqual(f.all(),before);f.repo.setGlobal=write;
  assert.equal(f.call(14046,{},2).like_num,3);assert.equal(f.call(14041,{id:14,record_id:id},2).res,1);assert.equal(f.call(14046,{},2).like_num,2);
});

for(const corrupt of ['snapshot','combat','actor','stats','missingActor','missingStats'])test(`corrupt${corrupt} never silently defaults or grants a second like`,t=>{
  const f=fixture(t),id=f.duel();assert.equal(f.call(14041,{id:14,record_id:id},2).res,1);
  const key=corrupt==='snapshot'?videoPublicationPrefix(1)+id:corrupt==='actor'||corrupt==='missingActor'?videoActorKey(1,f.players[2].rid):videoStatsKey(1,id);
  if(corrupt==='combat'){const record=f.repo.getBattleRecord(1,id)!;record.result=record.result===1?0:1;f.db.run('UPDATE battle_record SET data=? WHERE id=?',JSON.stringify(record),id);}
  else if(corrupt.startsWith('missing'))f.db.run('DELETE FROM global_kv WHERE k=?',key);
  else {const value=JSON.parse(f.repo.getGlobal(key)!);if(corrupt==='snapshot')value.fighters[0].fc_1++;else if(corrupt==='actor')value.likes=[];else value.likers=[];f.repo.setGlobal(key,JSON.stringify(value));}
  const before=f.all();assert.equal(f.call(14041,{id:14,record_id:id},2).res,0);assert.deepEqual(f.all(),before);
  f.call(14040,{id:14},2);assert.ok(!f.packets.some(p=>p.cmd===14040));
});

test('gallery14044 and direct14045 share durable six-second playback throttling and keep live combat untouched',t=>{
  const f=fixture(t),id=f.duel(),source=f.repo.getBattleRecord(1,id),sql=f.sql();f.players[0].set('unrelated',{pending:44});
  assert.equal(f.call(14044,{id:14,record_id:id}).share_num,1);assert.equal(f.packets.find(p=>p.cmd===14002).data.type,99);const before=f.all();
  f.call(14045,{record_id:id});assert.ok(!f.packets.some(p=>p.cmd===14002));assert.deepEqual(f.all(),before);
  f.advance(6);f.call(14045,{record_id:id});assert.ok(f.packets.some(p=>p.cmd===14002));assert.equal(f.call(14040,{id:14}).record_list[0].play_num,2);
  assert.deepEqual(f.repo.getBattleRecord(1,id),source);assert.deepEqual(f.sql(),sql);assert.equal(f.players[0].dirtyCount,1);
});

test('original client disables self-like for either participant and gallery victory uses1/2 rather than live0/1',t=>{
  const f=fixture(t),id=f.duel(),before=f.all();
  for(const index of [0,1])assert.equal(f.call(14041,{id:14,record_id:id},index).res,0);
  assert.deepEqual(f.all(),before);const source=f.repo.getBattleRecord(1,id)!;
  assert.equal(f.call(14040,{id:14}).record_list[0].result,source.result===1?1:2);
});

test('real arena settlement publishes the frozen real pair and historical ranks; gallery cannot create unsupported tournaments',t=>{
  const f=fixture(t);f.call(14201,{},1);f.world.rankEntries=()=>[...f.players].filter(p=>p.read('arena')).map(player=>({player,arenaPoint:(player.read<any>('arena')).point}));
  const arena=f.call(14201),foe=arena.enemy_list.find((r:any)=>Number(r.id)===f.players[1].rid);assert.ok(foe);
  assert.equal(f.call(14202,{order:foe.order,id:foe.id}).res,1);const list=f.call(14040,{id:2}).record_list;assert.equal(list.length,1);const row=list[0];
  assert.equal(row.type,2);assert.equal(row.fighter_list[0].rank_1,1);assert.equal(row.fighter_list[1].rank_1,2);assert.equal(f.call(14040,{id:3}).record_list.length,1);assert.equal(f.call(14040,{id:4}).record_list.length,0);
  f.players[0].updateRole({name:'擂台后改名',lev:1});assert.equal(f.call(14040,{id:2},2).record_list[0].fighter_list[0].name_1,'录像发起者');
  for(const id of [7,8,9,10,11,12,13,19])assert.deepEqual(f.call(14040,{id},2).record_list,[]);
});

test('arena robots are actual simulated combat, retain unknown rank0 and never enter ranked filters',t=>{
  const f=fixture(t),arena=f.call(14201),foe=arena.enemy_list.find((r:any)=>r.is_robot===1);assert.ok(foe);
  assert.equal(f.call(14202,{order:foe.order,id:foe.id}).res,1);const row=f.call(14040,{id:2}).record_list[0];assert.equal(row.fighter_list[1].name_1,foe.name);assert.equal(row.fighter_list[1].rank_1,0);assert.equal(row.fighter_list[1].fc_1,foe.fc);
  assert.equal(f.call(14040,{id:3}).record_list.length,0);
});

test('all original level buckets and Shanghai week boundary filter frozen combat, without mutating SQL',t=>{
  const f=fixture(t);f.setTime(Date.parse('2026-11-15T23:59:58+08:00')/1000);const id=f.duel();const before=f.all();
  assert.equal(f.call(14040,{id:1}).record_list[0].record_id,id);assert.equal(f.call(14040,{id:15}).record_list.length,1);
  for(const id of [16,17,18])assert.equal(f.call(14040,{id}).record_list.length,0);
  f.players[0].updateRole({lev:20});assert.equal(f.call(14040,{id:15}).record_list.length,1);assert.equal(f.call(14040,{id:18}).record_list.length,0);
  f.advance(2);assert.deepEqual(f.call(14040,{id:1}).record_list,[]);assert.equal(f.call(14040,{id:21}).record_list.length,1);assert.deepEqual(f.all(),before);
});

for(const failAt of [1,2,3,4])test(`play partial SQL fault${failAt} rolls back counters and sends no playable result`,t=>{
  const f=fixture(t),id=f.duel(),before=f.all(),write=f.repo.setGlobal.bind(f.repo);let writes=0;
  f.repo.setGlobal=(k,v)=>{write(k,v);if(++writes===failAt)throw Error('partial play SQL fault');};
  assert.equal(f.call(14044,{id:14,record_id:id}).res,0);assert.ok(!f.packets.some(p=>p.cmd===14002));assert.deepEqual(f.all(),before);f.repo.setGlobal=write;
  assert.equal(f.call(14044,{id:14,record_id:id}).share_num,1);
});

for(const failAt of [1,2])test(`collection partial SQL fault${failAt} preserves original slots and retry`,t=>{
  const f=fixture(t),id=f.duel(),before=f.all(),write=f.repo.setGlobal.bind(f.repo);let writes=0;
  f.repo.setGlobal=(k,v)=>{write(k,v);if(++writes===failAt)throw Error('partial collect SQL fault');};
  assert.equal(f.call(14042,{id:14,record_id:id,type:1}).res,0);assert.deepEqual(f.all(),before);f.repo.setGlobal=write;
  assert.equal(f.call(14042,{id:14,record_id:id,type:1}).res,1);
});

test('only an actual original10400 publication increments shares,14043 consumes its receipt once, and history is durable',t=>{
  const f=fixture(t),id=f.duel(),msg=`{video,切磋,${id},录像发起者,录像真实对手}`,p=f.players[0];p.set('unrelated',{pending:43});const sql=f.sql();
  assert.equal(f.call(14043,{id:14,record_id:id}).res,0);f.call(10400,{channel:1,msg});assert.ok(f.packets.some(p=>p.cmd===10400));
  const confirmation=f.call(14043,{id:14,record_id:id});assert.equal(confirmation.res,1,JSON.stringify(confirmation));assert.equal(confirmation.share_num,1);const before=f.all();assert.equal(f.call(14043,{id:14,record_id:id}).res,0);assert.deepEqual(f.all(),before);
  assert.equal(f.call(10413).arr1.filter((e:any)=>e.msg===msg).length,1);assert.equal(f.call(14040,{id:14}).record_list[0].share_num,1);assert.deepEqual(f.sql(),sql);assert.equal(p.dirtyCount,1);
});

for(const failAt of [1,2,3,4,5,6])test(`chat publication partial SQL fault${failAt} has no broadcast, share credit or consumed cooldown`,t=>{
  const f=fixture(t),id=f.duel(),msg=`{video,切磋,${id},录像发起者,录像真实对手}`,before=f.all(),write=f.repo.setGlobal.bind(f.repo);let writes=0;
  f.repo.setGlobal=(k,v)=>{write(k,v);if(++writes===failAt)throw Error('partial chat SQL fault');};
  f.call(10400,{channel:1,msg});assert.ok(!f.packets.some(p=>p.cmd===10400));assert.deepEqual(f.all(),before);f.repo.setGlobal=write;
  f.call(10400,{channel:1,msg});assert.ok(f.packets.some(p=>p.cmd===10400));assert.equal(f.call(14043,{id:14,record_id:id}).share_num,1);
});

for(const failAt of [1,2,3,4,5,6])test(`share confirmation partial SQL fault${failAt} preserves its real one-time publication receipt`,t=>{
  const f=fixture(t),id=f.duel(),msg=`{video,切磋,${id},录像发起者,录像真实对手}`;f.call(10400,{channel:1,msg});const before=f.all(),write=f.repo.setGlobal.bind(f.repo);let writes=0;
  f.repo.setGlobal=(k,v)=>{write(k,v);if(++writes===failAt)throw Error('partial confirm SQL fault');};
  assert.equal(f.call(14043,{id:14,record_id:id}).res,0);assert.deepEqual(f.all(),before);f.repo.setGlobal=write;
  assert.equal(f.call(14043,{id:14,record_id:id}).share_num,1);assert.equal(f.call(14040,{id:14}).record_list[0].share_num,1);
});

for(const edit of ['name','category','guild','crossLevel','worldLevel','private'])test(`forged or unauthorized native chat token${edit} cannot publish or earn share count`,t=>{
  const f=fixture(t),id=f.duel();let msg=`{video,切磋,${id},录像发起者,录像真实对手}`,channel=1,cmd=10400;
  if(edit==='name')msg=msg.replace('录像发起者','伪造名');if(edit==='category')msg=msg.replace('切磋','群雄逐鹿');if(edit==='guild')channel=4;
  if(edit==='crossLevel'){channel=8;f.players[0].updateRole({lev:49});}if(edit==='worldLevel')f.players[0].updateRole({lev:19});if(edit==='private')cmd=10402;
  const before=f.all();f.call(cmd,{channel,msg,id:f.players[1].rid,platform:f.world.deps.config.platform,zone_id:1});assert.ok(!f.packets.some(p=>p.cmd===10400||p.cmd===10402));assert.deepEqual(f.all(),before);assert.equal(f.call(14040,{id:14}).record_list[0].share_num,0);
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
