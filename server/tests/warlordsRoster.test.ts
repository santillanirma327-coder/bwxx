import assert from 'node:assert/strict';import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';import {World} from '../src/game/world.ts';import {GameData} from '../src/data/configLoader.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';import {createHero} from '../src/game/services/heroState.ts';
import {ourUnits} from '../src/game/services/battle.ts';import {previewPlayer} from '../src/game/services/previewPlayer.ts';
import {readFileSync} from 'node:fs';import {createHash} from 'node:crypto';import {encodeFrame} from '../src/net/codec.ts';
import {freezeWarlordsRoster,readWarlordsRoster,warlordsRosterStarts,warlordsFrozenUnits,warlordsRosterKey,warlordsCalendarKey} from '../src/game/services/warlordsRoster.ts';
const data=new GameData('data/config'),start=Date.parse('2026-11-12T21:00:00+08:00')/1000;
const schemas=JSON.parse(readFileSync('data/protocol/recv.json','utf8'));
function fixture(t:TestContext,count=2){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());let now=start;
 const config={zoneId:1,openTime:start-86400*10},world=new World({...WORLD_DEPS(data),repo,config} as any);world.now=()=>now;const errors:string[]=[];world.log.error=(e:any)=>errors.push(String(e));
 const players:Player[]=[];
 function add(lev=200,point=1000,zone=1){const a=repo.findOrCreateAccount({account:'warlords-freeze-'+players.length,zoneId:zone}),row=repo.createRole({accountId:a.id,zoneId:zone,name:'资格角色'+players.length,lev,career:0,sex:1,realm:1,gold:0}),p=new Player(repo,row,()=>now);
 p.set('hero',{heroes:[createHero(105010,1,40+players.length,6)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('arena',{point,total_count:0});assert.ok(p.flush(true));players.push(p);return p;}
 for(let i=0;i<count;i++)add();
 return{db,repo,world,players,config,errors,add,clock:(n:number)=>{now=n;},freeze:()=>freezeWarlordsRoster(world),read:()=>readWarlordsRoster(repo,1,config.openTime,start),
 sql:()=>({roles:db.all('SELECT * FROM role ORDER BY rid'),modules:db.all('SELECT * FROM role_module ORDER BY rid,module'),global:db.all('SELECT * FROM global_kv ORDER BY k')})};
}
test('pristine roster and calendar reads never create events or personal defaults',t=>{const f=fixture(t),before=f.sql();assert.equal(f.read(),undefined);assert.deepEqual(warlordsRosterStarts(f.repo,1,f.config.openTime),[]);assert.deepEqual(f.sql(),before);});
test('original eligible start freezes real arena order, full heroes, Maps and identities atomically without personal writes',t=>{
 const f=fixture(t,3),p=f.players[2];p.read<any>('arena').point=1200;p.markDirty('arena');p.set('unrelated',{pending:true});f.world.onlineByRid.set(p.rid,{player:p} as any);const before=f.sql();const r=f.freeze()!;
 assert.equal(r.status,'ready');assert.deepEqual(r.entrants.map(e=>e.row.rid),[p.rid,f.players[0].rid,f.players[1].rid]);assert.equal(r.entrants[0].point,1200);assert.equal(r.entrants[0].rank,1);
 const units=warlordsFrozenUnits(r.entrants[0]),actual=ourUnits({world:f.world} as any,previewPlayer(p),undefined,1,{'1':1});assert.ok(units[0].combatAttrs instanceof Map);assert.ok(units[0].buffs instanceof Map);assert.deepEqual([...units[0].combatAttrs!],[...actual[0].combatAttrs!]);assert.ok(units[0].combatAttrs!.get(11)!>0);assert.ok(units[0].combatAttrs!.get(13)!>0);assert.ok(r.entrants[0].profile.hero_list[0].attr_list.some((a:any)=>a.key===11&&a.value>0));assert.equal(r.entrants[0].profile.hero_list[0].id,1);assert.ok(r.entrants[0].profile.looks.find((l:any)=>l.key===3).val>0);
 assert.deepEqual(f.sql().modules,before.modules);assert.deepEqual(f.sql().roles,before.roles);assert.equal(p.dirtyCount,2);assert.equal(f.repo.loadModule<any>(p.rid,'arena',null).point,1000);assert.equal(f.repo.loadModule(p.rid,'unrelated',undefined),undefined);assert.deepEqual(warlordsRosterStarts(f.repo,1,f.config.openTime),[start]);
});
test('retained failed-logout pending score and cultivation remain real qualification inputs without being flushed',t=>{
 const f=fixture(t),p=f.players[1];p.read<any>('arena').point=1400;p.markDirty('arena');p.read<any>('hero').heroes[0].lev=90;p.markDirty('hero');f.world.retainUnsavedPlayer(p);const before=f.sql();const r=f.freeze()!;assert.equal(r.entrants[0].row.rid,p.rid);assert.equal(warlordsFrozenUnits(r.entrants[0])[0].lev,90);assert.deepEqual(f.sql().modules,before.modules);assert.equal(p.dirtyCount,2);
});
test('frozen full hero profiles encode on the actual original14242 schema without filling missing fields',t=>{const f=fixture(t);f.freeze();const r=f.read()!,frame=encodeFrame(14242,schemas[14242],{list:r.entrants.map(e=>e.profile),record_id:0n,is_join:1},{fillDefaults:false});assert.ok(frame.length>200);});
test('freeze is immutable across live growth, formation edits, rename, next observations and cold World recovery',t=>{
 const f=fixture(t),r=f.freeze()!,before=f.sql();f.players[0].set('unrelated',{pending:1});r.entrants[0].profile.name='detached';warlordsFrozenUnits(r.entrants[0])[0].hp=1;
 f.db.run("UPDATE role SET name='新的名称' WHERE rid=?",f.players[0].rid);const hero=f.repo.loadModule<any>(f.players[0].rid,'hero',null);hero.heroes[0].lev=100;f.repo.saveModule(f.players[0].rid,'hero',hero);f.clock(start+800);
 const expected=f.read()!;assert.notEqual(expected.entrants[0].profile.name,'新的名称');assert.equal(warlordsFrozenUnits(expected.entrants[0])[0].lev,40);assert.deepEqual(f.freeze(),expected);assert.deepEqual(f.sql().global,before.global);
 const cold=new World({...WORLD_DEPS(data),repo:f.repo,config:f.config} as any);cold.now=()=>start+900;assert.deepEqual(freezeWarlordsRoster(cold),expected);
});
for(const delta of [-1,31,3600,86400])test('unobserved past or future start is never reconstructed from todays roster: '+delta,t=>{const f=fixture(t);f.clock(start+delta);const before=f.sql();assert.equal(f.freeze(),undefined);assert.deepEqual(f.sql().modules,before.modules);assert.deepEqual(f.sql().roles,before.roles);assert.deepEqual(warlordsRosterStarts(f.repo,1,f.config.openTime),[]);assert.equal(f.read(),undefined);assert.equal(f.db.get<any>("SELECT COUNT(*) n FROM global_kv WHERE k LIKE 'warlords:roster:%'")!.n,0);});
test('the final allowed scheduler second freezes once, and early server eligibility cannot create a tournament',t=>{const f=fixture(t);f.clock(start+30);assert.equal(f.freeze()!.observed,start+30);const other=fixture(t);other.config.openTime=start-86400;assert.equal(other.freeze(),undefined);assert.equal(other.sql().global.length,0);});
for(const count of [0,1])test('actual insufficient entrants are permanently recorded without invented opponents: '+count,t=>{const f=fixture(t,count),r=f.freeze()!;assert.equal(r.status,'insufficient');assert.equal(r.entrants.length,count);f.add();f.add();assert.deepEqual(f.freeze(),r);});
test('level gate, foreign zone and missing lineups do not become participants or fake combatants',t=>{
 const f=fixture(t,0),a=f.add(7,1500),b=f.add(200,1400),c=f.add(200,1300,2),d=f.add(200,1200);f.db.run("DELETE FROM role_module WHERE rid=? AND module='formation'",b.rid);const r=f.freeze()!;assert.equal(r.status,'insufficient');assert.deepEqual(r.entrants.map(e=>[e.row.rid,e.rank]),[[d.rid,3]]);assert.ok(f.errors.some(e=>e.includes(String(b.rid))));assert.ok(!r.entrants.some(e=>e.row.rid===a.rid||e.row.rid===c.rid));
});
test('rank129 cannot replace an unplayable original top128 role',t=>{
 const f=fixture(t,0);for(let i=0;i<129;i++)f.add(200,2000-i);f.db.run("DELETE FROM role_module WHERE rid=? AND module='formation'",f.players[0].rid);const r=f.freeze()!;assert.equal(r.entrants.length,127);assert.equal(r.entrants[0].rank,2);assert.equal(r.entrants.at(-1)!.rank,128);assert.ok(!r.entrants.some(e=>e.row.rid===f.players[128].rid));
});
for(const kind of ['roster','calendar','rosterSeal','calendarSeal'])test('actual post-SQL failure rolls back every freeze write and a retry can succeed: '+kind,t=>{
 const f=fixture(t),before=f.sql(),set=f.repo.setGlobal.bind(f.repo),key=kind.startsWith('roster')?warlordsRosterKey(1,start):warlordsCalendarKey(1),target=key+(kind.endsWith('Seal')?':seal':'');f.repo.setGlobal=(k,v)=>{set(k,v);if(k===target)throw Error('after actual '+kind+' SQL');};assert.throws(()=>f.freeze());assert.deepEqual(f.sql(),before);f.repo.setGlobal=set;assert.equal(f.freeze()!.status,'ready');
});
for(const key of ['roster','calendar'])for(const raw of ['null','{broken','{}','[]'])test('warm and cold damaged global evidence is preserved: '+key+' '+raw,t=>{
 const f=fixture(t);f.freeze();const k=key==='roster'?warlordsRosterKey(1,start):warlordsCalendarKey(1);f.repo.setGlobal(k,raw);const before=f.sql();assert.throws(()=>f.read());assert.throws(()=>f.freeze());assert.deepEqual(f.sql(),before);const cold=new World({...WORLD_DEPS(data),repo:f.repo,config:f.config} as any);cold.now=()=>start;assert.throws(()=>freezeWarlordsRoster(cold));assert.deepEqual(f.sql(),before);
});
test('persisted observation high-water rejects clock rollback while read-only evidence stays readable',t=>{const f=fixture(t);f.clock(start+10);const r=f.freeze()!;f.clock(start+9);const before=f.sql();assert.deepEqual(f.read(),r);assert.throws(()=>f.freeze());assert.deepEqual(f.sql(),before);});
test('a durably missed start cannot be backfilled by a cold clock rollback into its original grace window',t=>{const f=fixture(t);f.clock(start+31);assert.equal(f.freeze(),undefined);const before=f.sql();f.clock(start+20);assert.throws(()=>f.freeze());assert.deepEqual(f.sql(),before);const cold=new World({...WORLD_DEPS(data),repo:f.repo,config:f.config} as any);cold.now=()=>start+20;assert.throws(()=>freezeWarlordsRoster(cold));assert.deepEqual(f.sql(),before);f.clock(start+40);assert.equal(f.freeze(),undefined);assert.deepEqual(f.sql(),before);assert.equal(f.read(),undefined);});
for(const key of ['roster','rosterSeal','calendar','calendarSeal'])test('missing half of the committed roster/calendar evidence never authorizes recreation: '+key,t=>{const f=fixture(t);f.freeze();const k=(key.startsWith('roster')?warlordsRosterKey(1,start):warlordsCalendarKey(1))+(key.endsWith('Seal')?':seal':'');f.db.run('DELETE FROM global_kv WHERE k=?',k);const before=f.sql();assert.throws(()=>f.read());assert.throws(()=>f.freeze());assert.deepEqual(f.sql(),before);});
for(const edit of ['zone','anchor','time','status','rank','duplicate','role','profile','position','map'])test('structurally corrupted qualification is rejected even with a matching accidental re-seal: '+edit,t=>{
 const f=fixture(t);const r=f.freeze()! as any;if(edit==='zone')r.zone++;if(edit==='anchor')r.anchor--;if(edit==='time')r.observed=start+31;if(edit==='status')r.status='insufficient';if(edit==='rank')r.entrants[0].rank=0;if(edit==='duplicate')r.entrants.push(structuredClone(r.entrants[0]));if(edit==='role')r.entrants[0].row.zone_id++;if(edit==='profile')r.entrants[0].profile.role_id++;if(edit==='position')r.entrants[0].positions={'7':1};if(edit==='map')r.entrants[0].units[0].combatAttrs={};
 const key=warlordsRosterKey(1,start);f.repo.setGlobal(key,JSON.stringify(r));f.repo.setGlobal(key+':seal',createHash('sha256').update(JSON.stringify(r)).digest('hex'));const before=f.sql();assert.throws(()=>f.read());assert.throws(()=>f.freeze());assert.deepEqual(f.sql(),before);
});
for(const source of ['arena','hero','formation'])test('valid SQL changed behind a warm source cannot authorize stale qualification: '+source,t=>{
 const f=fixture(t),p=f.players[0];p.read(source);f.world.onlineByRid.set(p.rid,{player:p} as any);const changed=f.repo.loadModule<any>(p.rid,source,null);if(source==='arena')changed.point++;if(source==='hero')changed.heroes[0].lev++;if(source==='formation')changed.pos={'2':1};f.repo.saveModule(p.rid,source,changed);const before=f.sql();
 if(source==='arena'){assert.throws(()=>f.freeze());assert.deepEqual(f.sql(),before);}else{const r=f.freeze()!;assert.ok(!r.entrants.some(e=>e.row.rid===p.rid));assert.ok(f.errors.length);assert.deepEqual(f.sql().modules,before.modules);}
});
