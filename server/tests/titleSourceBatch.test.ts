import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {World} from '../src/game/world.ts';
import {GameData} from '../src/data/configLoader.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {getArenaSave} from '../src/game/modules/arena.ts';
import {computeFightCapacity} from '../src/game/modules/role.ts';
import {previewPlayer} from '../src/game/services/previewPlayer.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const data=new GameData('data/config');
function fixture(t:TestContext){
  const db=new Db(':memory:'),repo=new Repo(db),world=new World({...WORLD_DEPS(data),repo} as never);world.now=()=>Date.parse('2026-11-10T12:00:00+08:00')/1000;
  t.after(()=>{world.onlineByRid.clear();world.stop();db.close();});
  const a=repo.findOrCreateAccount({account:'title-source-batch',zoneId:1}),p=world.createPlayer(repo.createRole({accountId:a.id,zoneId:1,name:'称号来源批读',lev:220,career:1,sex:1,realm:1,gold:0}));
  p.set('hero',{heroes:Array.from({length:88},(_,i)=>({...createHero([105010,205010,305010,405010,105020,205020][i%6],i+1,150,10),stage:6})),next_id:89,max_num:100,buy_count:0});
  p.set('formation',{pos:{1:1,2:2,3:3,4:4,5:5,6:6}});p.set('dungeon',{his:{1010012:{count:1}},day:'2000-1-2'});getArenaSave(p).point=200;assert.ok(p.flush(true));
  const fc=computeFightCapacity(previewPlayer(p),data),single:string[]=[],batches:string[][]=[],load=repo.loadModule.bind(repo),loadMany=repo.loadModules.bind(repo);
  repo.loadModule=((rid:number,key:string,fallback:unknown)=>{single.push(key);return load(rid,key,fallback);}) as Repo['loadModule'];
  repo.loadModules=(rid,keys)=>{batches.push([...keys]);return loadMany(rid,keys);};
  const sql=()=>JSON.stringify({roles:db.all('SELECT * FROM role ORDER BY rid'),modules:db.all('SELECT * FROM role_module ORDER BY rid,module'),globals:db.all('SELECT * FROM global_kv ORDER BY k')});
  return{db,repo,world,p,fc,single,batches,sql};
}

test('cold actual title projection batches its required roster with existing sources and preserves exact scores', t=>{
  const f=fixture(t),before=f.sql(),entry=f.world.rankEntries('titles')[0];assert.equal(entry.fc,f.fc);assert.equal(entry.runningMan,12);assert.equal(entry.arenaPoint,200);
  assert.deepEqual(f.single,['dungeon','formation']);assert.equal(f.batches.length,1);assert.ok(f.batches[0].includes('hero'));assert.equal(f.p.dirtyCount,0);assert.equal(f.sql(),before);
});

test('an empty real formation does not read unused malformed durable heroes even when arena triggers the batch', t=>{
  const f=fixture(t);f.p.set('formation',{pos:{}});assert.ok(f.p.flush(true));f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='hero'",'{broken',f.p.rid);
  const before=f.sql(),entry=f.world.rankEntries('titles')[0];assert.equal(entry.fc,0);assert.equal(entry.runningMan,12);assert.equal(entry.arenaPoint,200);
  assert.ok(!f.single.includes('hero'));assert.ok(!f.batches.flat().includes('hero'));assert.equal(f.sql(),before);
});

test('bad formation rejects before roster demand and repaired actual SQL recovers', t=>{
  const f=fixture(t),valid=f.p.read('formation');f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='formation'",JSON.stringify({pos:{1:-1}}),f.p.rid);
  const before=f.sql();assert.deepEqual(f.world.rankEntries('titles'),[]);assert.ok(!f.single.includes('hero'));assert.equal(f.batches.length,0);assert.equal(f.sql(),before);
  f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='formation'",JSON.stringify(valid),f.p.rid);f.world.invalidateRank();assert.equal(f.world.rankEntries('titles')[0].fc,f.fc);
});

test('bad live roster still rejects and repaired pending heroes recover without changing SQL', t=>{
  const f=fixture(t),valid=structuredClone(f.p.read('hero'));f.world.onlineByRid.set(f.p.rid,{player:f.p} as never);f.p.set('hero',{heroes:'damaged'});
  const before=f.sql(),dirty=f.p.dirtyCount;assert.deepEqual(f.world.rankEntries('titles'),[]);assert.equal(f.p.dirtyCount,dirty);assert.equal(f.sql(),before);
  f.p.set('hero',valid);assert.equal(f.world.rankEntries('titles')[0].fc,f.fc);assert.equal(f.sql(),before);
});

test('frozen live roster and returned preview remain detached while unmarked growth is immediately recomputed', t=>{
  const f=fixture(t),original=structuredClone(f.p.read<any>('hero'));f.world.onlineByRid.set(f.p.rid,{player:f.p} as never);
  const frozen=Object.freeze({...original,heroes:Object.freeze(original.heroes.map((h:any)=>Object.freeze(h)))});f.p.set('hero',frozen);const before=f.sql(),dirty=f.p.dirtyCount;
  const entry=f.world.rankEntries('titles')[0];assert.equal(entry.fc,f.fc);entry.player.read<any>('hero').heroes[0].lev=200;
  assert.equal(f.world.rankEntries('titles')[0].fc,f.fc);assert.equal(f.p.read<any>('hero').heroes[0].lev,150);assert.equal(f.p.dirtyCount,dirty);
  f.p.set('hero',structuredClone(frozen));f.p.read<any>('hero').heroes[0].lev=151;assert.ok(f.world.rankEntries('titles')[0].fc>f.fc);assert.equal(f.sql(),before);
});

test('online missing arena created in SQL becomes visible on the next projection without a negative cache', t=>{
  const f=fixture(t);f.db.run("DELETE FROM role_module WHERE rid=? AND module='arena'",f.p.rid);
  const live=f.world.createPlayer(f.repo.getRole(f.p.rid)!);f.world.onlineByRid.set(live.rid,{player:live} as never);
  const first=f.world.rankEntries('titles')[0];assert.equal(live.peek('arena'),undefined);
  const arena={...getArenaSave(previewPlayer(live)),point:500};f.repo.saveModule(live.rid,'arena',arena);const before=f.sql();
  assert.notEqual(first.arenaPoint,500);assert.equal(f.world.rankEntries('titles')[0].arenaPoint,500);assert.equal(live.dirtyCount,0);assert.equal(f.sql(),before);
});

test('the opt-in title roster batch does not change the separate power projection source scope', t=>{
  const f=fixture(t),before=f.sql();assert.equal(f.world.rankEntries('fc')[0].fc,f.fc);assert.ok(f.single.includes('hero'));assert.ok(!f.batches.flat().includes('hero'));assert.equal(f.sql(),before);
});
