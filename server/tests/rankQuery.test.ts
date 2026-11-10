import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {World} from '../src/game/world.ts';
import {RankModule} from '../src/game/modules/rank.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {computeFightCapacity,buildLooks} from '../src/game/modules/role.ts';
import {previewPlayer} from '../src/game/services/previewPlayer.ts';
import {getHangup} from '../src/game/modules/hangup.ts';
import {GameData} from '../src/data/configLoader.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
const data=new GameData('data/config');
function fixture(t:TestContext){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());
 const world=new World({...WORLD_DEPS(data),repo} as any);world.deps.config.worldLevel=108;world.now=()=>Date.parse('2026-10-28T04:00:00+08:00')/1000;
 const add=(name:string,zone=1)=>{const a=repo.findOrCreateAccount({account:name,zoneId:zone}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:zone,name,lev:200,career:1,sex:1,realm:1,gold:0}));
  p.set('hero',{heroes:[createHero(105010,10,40,10)],next_id:11,max_num:100,buy_count:0});p.set('formation',{pos:{1:10}});p.flush(true);return p;};
 const own=add('榜查询者'),target=add('榜真人'),foreign=add('外区真人',2),packets:any[]=[],handlers=new Map<number,Function>();
 const session:any={player:own,world,send:(cmd:number,data:any)=>packets.push({cmd,data:structuredClone(data)})};
 world.addOnline(session);world.addOnline({player:target} as any);new RankModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
 const call=(type=2,page=1,num=20)=>{packets.length=0;handlers.get(15001)!({cmd:15001,data:{type,page,num},session,world});return packets.find(p=>p.cmd===15001)?.data;};
 const state=()=>structuredClone({roles:db.all('SELECT * FROM role ORDER BY rid'),modules:db.all('SELECT * FROM role_module ORDER BY rid,module'),global:db.all('SELECT * FROM global_kv ORDER BY k'),dirty:[own,target,foreign].map(p=>p.dirtyCount),heroes:[own,target,foreign].map(p=>p.read('hero'))});
 return{db,repo,world,own,target,foreign,session,call,state,add};
}
test('real world rank snapshot initializes no real online module and preserves pending cultivation',t=>{
 const f=fixture(t);f.target.read<any>('hero').heroes[0].lev=80;f.target.markDirty('hero');f.own.set('pending-rank-proof',{n:1});const before=f.state();
 const row=f.world.rankEntries().find(e=>e.player.rid===f.target.rid)!;assert.ok(row);assert.equal(row.fc,computeFightCapacity(previewPlayer(f.target),data));assert.deepEqual(f.state(),before);
});
test('all supported15001 boards read without default creation or mutation of players SQL or pending data',t=>{
 const f=fixture(t);f.own.set('pending-rank-proof',{n:1});const before=f.state();
 for(const type of [2,3,4,5,6,7,10,18,20,21,22,23,24,25,26,999]){assert.ok(f.call(type));assert.deepEqual(f.state(),before,'board '+type);}
});
for(const type of [8,9,11,12,13,14,15,16,17,19,27,999])test(`unimplemented rank ${type} returns the exact empty packet without player projections or module SQL`,t=>{
 const f=fixture(t),before=f.state(),entries=f.world.rankEntries.bind(f.world),get=f.db.get.bind(f.db),all=f.db.all.bind(f.db);let projections=0,reads=0;
 f.world.rankEntries=((...args: any[])=>{projections++;return Reflect.apply(entries,f.world,args);}) as typeof f.world.rankEntries;
 f.db.get=((sql:string,...args:unknown[])=>{if(sql.includes('FROM role_module'))reads++;return get(sql,...args);}) as typeof f.db.get;
 f.db.all=((sql:string,...args:unknown[])=>{if(sql.includes('FROM role_module'))reads++;return all(sql,...args);}) as typeof f.db.all;
 assert.deepEqual(f.call(type,3,7),{type,page:3,num:7,total:0,list:[],self_rank:0,self_val1:0,self_val2:0,self_val3:0,self_val4:0,desc:'',is_worship:1});
 assert.equal(projections,0);assert.equal(reads,0);assert.deepEqual(f.state(),before);
});

for(const durable of [false,true])test(`unimplemented rank ignores malformed unrelated ${durable?'SQL':'pending'} worship state`,t=>{
 const f=fixture(t);if(durable)f.db.run('INSERT INTO role_module(rid,module,data,updated_at) VALUES(?,?,?,?)',f.own.rid,'rankWorship',JSON.stringify({day:'9999-12-31',types:null}),0);else f.own.set('rankWorship',null);
 const before=f.state(),reply=f.call(999);assert.equal(reply.type,999);assert.equal(reply.total,0);assert.deepEqual(reply.list,[]);assert.equal(reply.is_worship,1);assert.deepEqual(f.state(),before);
});

for(const type of [7,21,22,23,24,25])test(`non-worship rank ${type} does not depend on the owner's unrelated malformed worship module`,t=>{
 const f=fixture(t);f.own.set('rankWorship',null);const before=f.state(),reply=f.call(type);
 assert.equal(reply.type,type);assert.equal(reply.is_worship,1);if(type===7)assert.equal(reply.total,2);assert.deepEqual(f.state(),before);
});

test('cached local rank immediately reflects online unsaved growth and row identity within30seconds',t=>{
 const f=fixture(t);const first=f.call().list.find((r:any)=>r.id===f.target.rid),beforeSql=f.db.all('SELECT * FROM role_module ORDER BY rid,module');
 f.target.row.name='即时榜名';f.target.row.lev=201;f.target.read<any>('hero').heroes[0].lev=80;f.target.markDirty('hero');
 const current=f.call().list.find((r:any)=>r.id===f.target.rid);assert.equal(current.name,'即时榜名');assert.equal(current.lev,201);assert.ok(current.val1>first.val1);assert.equal(current.val1,computeFightCapacity(previewPlayer(f.target),data));assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY rid,module'),beforeSql);
});
test('a returned cached entry is detached from the real player and later readers',t=>{
 const f=fixture(t),before=f.state(),entry=f.world.rankEntries().find(e=>e.player.rid===f.target.rid)!;
 entry.player.row.name='查询篡改';entry.player.read<any>('hero').heroes[0].lev=1;
 const fresh=f.world.rankEntries().find(e=>e.player.rid===f.target.rid)!;assert.equal(fresh.player.name,'榜真人');assert.equal(fresh.player.read<any>('hero').heroes[0].lev,40);assert.deepEqual(f.state(),before);
});
test('offline cached snapshots also remain detached between callers',t=>{
 const f=fixture(t);f.world.removeOnline({player:f.target} as any);f.world.onlineByRid.delete(f.target.rid);f.world.invalidateRank();
 let scans=0;const all=f.repo.allRoles.bind(f.repo);f.repo.allRoles=(...args)=>{scans++;return all(...args);};
 const row=f.world.rankEntries().find(e=>e.player.rid===f.target.rid)!;row.player.row.name='离线污染';row.player.read<any>('hero').heroes[0].lev=1;
 const next=f.world.rankEntries().find(e=>e.player.rid===f.target.rid)!;assert.equal(next.player.name,'榜真人');assert.equal(next.player.read<any>('hero').heroes[0].lev,40);assert.equal(scans,1,'offline30second cache must avoid scanning all roles per reader');
});
test('cross collection player views preserve pending growth but cannot dirty the actual source',t=>{
 const f=fixture(t),before=f.state(),views=f.world.crossRankPlayers();assert.equal(views.length,3);const p=views.find(p=>p.rid===f.target.rid)!;
 buildLooks(p);p.get('query-proof',()=>({n:1}));p.read<any>('hero').heroes[0].lev=1;assert.deepEqual(f.state(),before);assert.equal(f.world.crossRankPlayers().find(p=>p.rid===f.target.rid)!.read<any>('hero').heroes[0].lev,40);
});
test('stale online player identity and zone cannot replace a persisted rank source',t=>{
 const f=fixture(t);f.world.onlineByRid.set(f.target.rid,{player:f.foreign} as any);const rows=f.world.rankEntries();
 assert.deepEqual(rows.map(e=>e.player.rid).sort(),[f.own.rid,f.target.rid].sort());assert.equal(rows.find(e=>e.player.rid===f.target.rid)!.player.name,'榜真人');
 assert.equal(f.world.crossRankPlayers().filter(p=>p.rid===f.foreign.rid).length,1);
});
test('retained offline failed saves stay visible to ranking without flushing or mutating their pending state',t=>{
 const f=fixture(t);f.world.onlineByRid.delete(f.target.rid);f.world.rankEntries();f.target.read<any>('hero').heroes[0].lev=80;f.target.markDirty('hero');f.world.retainUnsavedPlayer(f.target);const before=f.state();
 const row=f.world.rankEntries().find(e=>e.player.rid===f.target.rid)!;assert.equal(row.fc,computeFightCapacity(previewPlayer(f.target),data));assert.deepEqual(f.state(),before);
});
for(const retained of [false,true])test(`a repaired ${retained?'retained failed-save':'online'} player reappears after an initially rejected power projection without cache expiry`,t=>{
 const f=fixture(t),valid=structuredClone(f.target.read('hero'));
 if(retained){f.world.onlineByRid.delete(f.target.rid);f.world.retainUnsavedPlayer(f.target);}
 f.target.set('hero',{heroes:'damaged',next_id:11,max_num:100,buy_count:0});
 assert.ok(!f.call().list.some((row:any)=>row.id===f.target.rid),'bad source stays excluded while other real players rank');
 f.target.set('hero',valid);const before=f.state(),expected=computeFightCapacity(previewPlayer(f.target),data);
 const repaired=f.call().list.find((row:any)=>row.id===f.target.rid);
 assert.ok(repaired,'a corrected live source must be retried before the offline cache expires');
 assert.equal(repaired.val1,expected);assert.deepEqual(f.state(),before);
 if(retained){
  (f.world as any).tick();assert.deepEqual(f.repo.loadModule(f.target.rid,'hero',undefined),valid);
  const saved=f.state(),afterSave=f.call().list.find((row:any)=>row.id===f.target.rid);
  assert.ok(afterSave,'a recovered role must remain ranked after background persistence releases its retained source');
  assert.equal(afterSave.val1,expected);assert.deepEqual(f.state(),saved);
 }
});

test('failed background rank saves retain current progress and a successful retry refreshes the offline snapshot',t=>{
 const f=fixture(t);f.world.onlineByRid.delete(f.target.rid);getHangup(f.target).cur_id=12;f.target.markDirty('hangup');assert.ok(f.target.flush(true));
 f.world.retainUnsavedPlayer(f.target);const score=()=>f.call(3).list.find((row:any)=>row.id===f.target.rid)?.val1;
 assert.equal(score(),12);getHangup(f.target).cur_id=30;f.target.markDirty('hangup');assert.equal(score(),30);
 const save=f.repo.saveModule.bind(f.repo);let unavailable=true;
 f.repo.saveModule=(rid,module,value)=>{if(unavailable&&rid===f.target.rid&&module==='hangup')throw Error('rank persistence unavailable');save(rid,module,value);};
 (f.world as any).tick();assert.equal(f.repo.loadModule<any>(f.target.rid,'hangup',undefined).cur_id,12);assert.equal(score(),30);
 unavailable=false;(f.world as any).tick();assert.equal(f.repo.loadModule<any>(f.target.rid,'hangup',undefined).cur_id,30);
 const saved=f.state();assert.equal(score(),30,'successful retained saves must not fall back to the older offline score');assert.deepEqual(f.state(),saved);
});

test('login adds a newly created real player to an existing local cache and logout invalidates its saved snapshot',t=>{
 const f=fixture(t);f.world.rankEntries();const newcomer=f.add('新在线者'),s:any={player:newcomer};f.world.addOnline(s);
 assert.ok(f.world.rankEntries().some(e=>e.player.rid===newcomer.rid));newcomer.updateRole({name:'已保存新名'});f.world.removeOnline(s);
 assert.equal(f.world.rankEntries().find(e=>e.player.rid===newcomer.rid)!.player.name,'已保存新名');
});

test('campaign self description uses the real owner score even outside the current page and never the leader',t=>{
 const f=fixture(t);getHangup(f.own).cur_id=12;f.own.markDirty('hangup');getHangup(f.target).cur_id=30;f.target.markDirty('hangup');const before=f.state();
 for(const page of [1,2,99]){const r=f.call(3,page,1);assert.equal(r.self_rank,2);assert.equal(r.self_val1,12);assert.equal(r.desc,'12关');if(page===1)assert.equal(r.list[0].desc,'30关');assert.deepEqual(f.state(),before);}
});

test('campaign self description follows online pending progress immediately and preserves SQL and dirty state',t=>{
 const f=fixture(t);getHangup(f.own).cur_id=12;f.own.markDirty('hangup');f.call(3);getHangup(f.own).cur_id=15;f.own.markDirty('hangup');const before=f.state();
 const r=f.call(3);assert.equal(r.self_val1,15);assert.equal(r.desc,'15关');assert.deepEqual(f.state(),before);
});

test('missing own campaign score stays empty and other ordinary board descriptions keep their established contract',t=>{
 const f=fixture(t),rank=f.world.rankEntries.bind(f.world);f.world.rankEntries=((...args: unknown[])=>Reflect.apply(rank,f.world,args).filter((e:{player:Player})=>e.player.rid!==f.own.rid)) as World['rankEntries'];
 const r=f.call(3);assert.equal(r.self_rank,0);assert.equal(r.self_val1,0);assert.equal(r.desc,'');assert.ok(r.list.length>0);
 for(const type of [2,4,5,7,21,22,23,24,25,999])assert.equal(f.call(type).desc,'');
});

test('a rank rebuild reads each online source once and the next query still refreshes it',t=>{
 const f=fixture(t),read=f.target.read.bind(f.target);let reads=0;
 f.target.read=((key:string)=>{if(key==='hero')reads++;return read(key)}) as typeof f.target.read;
 const first=f.world.rankEntries().find(e=>e.player.rid===f.target.rid)!;
 assert.equal(reads,1,'new cache must not compute the same live source twice');
 // No markDirty/version hint: a caller holding a save reference still gets fresh projections.
 read<any>('hero').heroes[0].lev=80;f.target.row.name='直接改名';
 const next=f.world.rankEntries().find(e=>e.player.rid===f.target.rid)!;
 assert.equal(reads,2);assert.ok(next.fc>first.fc);assert.equal(next.player.name,'直接改名');
 assert.equal(first.player.read<any>('hero').heroes[0].lev,40);assert.equal(first.player.name,'榜真人');
});

test('rank invalidation computes pending and online players once while returned snapshots stay isolated',t=>{
 const f=fixture(t);f.world.onlineByRid.delete(f.target.rid);f.target.read<any>('hero').heroes[0].lev=80;f.world.retainUnsavedPlayer(f.target);
 const read=f.target.read.bind(f.target);let reads=0;f.target.read=((key:string)=>{if(key==='hero')reads++;return read(key)}) as typeof f.target.read;
 const before=f.state();reads=0;
 const first=f.world.rankEntries().find(e=>e.player.rid===f.target.rid)!;assert.equal(reads,1);
 first.player.row.name='返回对象污染';first.player.read<any>('hero').heroes[0].lev=1;
 f.world.invalidateRank();const second=f.world.rankEntries().find(e=>e.player.rid===f.target.rid)!;
 assert.equal(reads,2);assert.equal(second.player.name,'榜真人');assert.equal(second.player.read<any>('hero').heroes[0].lev,80);assert.deepEqual(f.state(),before);
});

test('rank source clock expiry remains immediately visible on a non-rebuilding next query',t=>{
 const f=fixture(t);let now=2_000_000_000;f.world.now=()=>now;
 f.target.set('title',{owned:{3000001:{permanent:false,expire:now+1}}});
 // The rank clock is inherited from the authoritative source player.
 Object.defineProperty(f.target,'now',{value:()=>now});
 const first=f.world.rankEntries().find(e=>e.player.rid===f.target.rid)!;
 now++;const next=f.world.rankEntries().find(e=>e.player.rid===f.target.rid)!;
 assert.ok(next.fc<first.fc);assert.equal(next.fc,computeFightCapacity(previewPlayer(f.target),data));
});

test('rank projections group missing growth modules in one fresh query per online player',t=>{
 const f=fixture(t);f.world.rankEntries();const before=f.state(),get=f.db.get.bind(f.db),all=f.db.all.bind(f.db);let singles=0,batches=0;
 f.db.get=((sql:string,...args:unknown[])=>{if(sql.includes('FROM role_module')&&args[0]===f.target.rid)singles++;return get(sql,...args);}) as typeof f.db.get;
 f.db.all=((sql:string,...args:unknown[])=>{if(sql.includes('FROM role_module')&&args[0]===f.target.rid)batches++;return all(sql,...args);}) as typeof f.db.all;
 const first=f.world.rankEntries().find(e=>e.player.rid===f.target.rid)!;
 assert.equal(singles,0);assert.equal(batches,1);assert.deepEqual(f.state(),before);
 f.repo.saveModule(f.target.rid,'title',{owned:{3000001:{permanent:true,expire:0}}});
 const second=f.world.rankEntries().find(e=>e.player.rid===f.target.rid)!;
 assert.ok(second.fc>first.fc,'module created after the previous request must be visible immediately');
 assert.equal(batches,2);assert.equal(singles,0);
});

test('large cultivated roster and legacy dungeon history stay detached through cached and rebuilt rankings',t=>{
 const f=fixture(t),ids=[105010,205010,305010,405010,105020,205020];
 const heroes=Array.from({length:88},(_,i)=>({...createHero(ids[i%ids.length],i+1,150,10),stage:6}));
 f.target.set('hero',{heroes,next_id:89,max_num:100,buy_count:0});
 f.target.set('formation',{pos:Object.fromEntries(heroes.slice(0,6).map(h=>[h.id,h.id]))});
 f.target.set('dungeon',{his:Object.fromEntries(Array.from({length:1000},(_,i)=>[1010001+i,
   {dungeon_id:1010001+i,count:1,first_time:1700000000,is_pass_award:1}])),todayPass:{},day:'2026-10-28',
   buyCount:{},firstAward:[],endlessAward:[1000]});
 f.target.row.vip_lev=5;f.target.flush(true);f.world.invalidateRank();
 const before=f.state(),expected=computeFightCapacity(previewPlayer(f.target),data);
 const first=f.world.rankEntries().find(e=>e.player.rid===f.target.rid)!;
 assert.equal(first.fc,expected);assert.equal(first.trialBest,1000);assert.deepEqual(f.state(),before);
 first.player.read<any>('hero').heroes[0].lev=1;first.player.read<any>('dungeon').his[1010001].count=0;
 assert.equal(f.target.read<any>('dungeon').trial,undefined,'read-only legacy migration must stay inside preview');
 heroes[0].lev=160;f.target.row.name='大存档即时身份';
 const pending=f.state(),second=f.world.rankEntries().find(e=>e.player.rid===f.target.rid)!;
 assert.ok(second.fc>expected);assert.equal(second.fc,computeFightCapacity(previewPlayer(f.target),data));
 assert.equal(second.player.name,'大存档即时身份');assert.equal(second.player.read<any>('dungeon').his[1010001].count,1);
 assert.deepEqual(f.state(),pending);
 f.world.invalidateRank();assert.equal(f.world.rankEntries().find(e=>e.player.rid===f.target.rid)!.fc,second.fc);
 assert.deepEqual(f.state(),pending);
});
