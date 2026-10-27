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
 const call=(type=2)=>{packets.length=0;handlers.get(15001)!({cmd:15001,data:{type,page:1,num:20},session,world});return packets.find(p=>p.cmd===15001)?.data;};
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
test('login adds a newly created real player to an existing local cache and logout invalidates its saved snapshot',t=>{
 const f=fixture(t);f.world.rankEntries();const newcomer=f.add('新在线者'),s:any={player:newcomer};f.world.addOnline(s);
 assert.ok(f.world.rankEntries().some(e=>e.player.rid===newcomer.rid));newcomer.updateRole({name:'已保存新名'});f.world.removeOnline(s);
 assert.equal(f.world.rankEntries().find(e=>e.player.rid===newcomer.rid)!.player.name,'已保存新名');
});
