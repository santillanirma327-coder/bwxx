import assert from 'node:assert/strict';import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';import {GameData} from '../src/data/configLoader.ts';
import {createHero} from '../src/game/services/heroState.ts';import {WORLD_DEPS} from '../tools/testEnv.ts';
import {assertWarlordsSave,warlordsPersonal,type WarlordsSave} from '../src/game/services/warlordsState.ts';
import {saveWarlordsTeam,warlordsTeam} from '../src/game/services/warlordsTeams.ts';
const data=new GameData('data/config');
function fixture(t:TestContext){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());let now=Math.floor(Date.now()/1000)+3;
 const a=repo.findOrCreateAccount({account:'owned-warlords-state',zoneId:1}),row=repo.createRole({accountId:a.id,zoneId:1,name:'逐鹿阵容来源',lev:200,career:0,sex:1,realm:1,gold:0});let p=new Player(repo,row,()=>now);
 p.set('hero',{heroes:[createHero(105010,1,40,6),createHero(105020,2,40,6)],next_id:3,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':10000}});assert.ok(p.flush(true));
 const world:any={deps:{...WORLD_DEPS(data),repo},now:()=>now},session:any={world,get player(){return p;}},ctx:any={world,session,data:{},cmd:14253,reply(){}};
 return{db,repo,ctx,get p(){return p;},clock:(n:number)=>{now=n;},advance:(n:number)=>{now+=n;},cold(){p=new Player(repo,repo.getRole(row.rid)!,()=>now);},
  sql:()=>({modules:db.all('SELECT * FROM role_module ORDER BY rid,module'),roles:db.all('SELECT * FROM role ORDER BY rid'),global:db.all('SELECT * FROM global_kv ORDER BY k')}),
  read:()=>warlordsPersonal(ctx),team:()=>warlordsTeam(ctx),save:(positions:unknown)=>saveWarlordsTeam(ctx,positions),stored:()=>repo.loadModule<WarlordsSave|undefined>(p.rid,'warlords',undefined)};
}
test('pristine personal/team projections are detached, read actual main lineup and never install a live default or write SQL',t=>{
 const f=fixture(t),before=f.sql(),projected=f.read();assert.deepEqual(projected.positions,{});assert.deepEqual(f.team(),{'1':1});assert.equal(f.p.read('warlords'),undefined);assert.equal(f.p.dirtyCount,0);
 projected.positions['2']=2;assert.deepEqual(f.read().positions,{});assert.deepEqual(f.sql(),before);
});
test('owned save commits only the tournament module before return, keeps metadata detached and survives a cold Player',t=>{
 const f=fixture(t),main=structuredClone(f.p.read('formation')),hero=f.repo.loadModule(f.p.rid,'hero',undefined),wallet=f.repo.loadModule(f.p.rid,'wallet',undefined);f.p.set('unrelated',{pending:53});
 const returned=f.save([{pos:2,id:1}]);assert.deepEqual(returned,{'2':1});returned['3']=2;assert.deepEqual(f.stored()!.positions,{'2':1});assert.deepEqual(f.p.read('formation'),main);assert.deepEqual(f.repo.loadModule(f.p.rid,'hero',undefined),hero);assert.deepEqual(f.repo.loadModule(f.p.rid,'wallet',undefined),wallet);assert.equal(f.repo.loadModule(f.p.rid,'unrelated',undefined),undefined);assert.equal(f.p.dirtyCount,1);
 f.cold();assert.deepEqual(f.team(),{'2':1});assert.equal(f.read().owner,f.p.rid);assert.equal(f.read().zone,1);
});
test('legitimate pending hero growth participates in ownership without saving or clearing the hero module',t=>{
 const f=fixture(t),sql=f.repo.loadModule(f.p.rid,'hero',undefined);f.p.read<any>('hero').heroes[0].lev++;f.p.markDirty('hero');f.p.set('unrelated',{pending:1});f.save([{pos:3,id:1}]);assert.deepEqual(f.repo.loadModule(f.p.rid,'hero',undefined),sql);assert.equal(f.p.read<any>('hero').heroes[0].lev,41);assert.equal(f.p.dirtyCount,2);
});
test('actual SQL failure after a formation insert rolls back persistence and keeps cache/pending unchanged for retry',t=>{
 const f=fixture(t);f.p.set('unrelated',{pending:1});const before=f.sql(),save=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...args)=>{save(...args);if(args[1]==='warlords')throw Error('after actual formation SQL');};
 assert.throws(()=>f.save([{pos:2,id:1}]));assert.deepEqual(f.sql(),before);assert.equal(f.p.read('warlords'),undefined);assert.equal(f.p.dirtyCount,1);f.repo.saveModule=save;assert.deepEqual(f.save([{pos:2,id:1}]),{'2':1});
});
test('ownership is checked again under the same transaction after SQL, so a changed hero source cannot authorize a saved formation',t=>{
 const f=fixture(t),before=f.sql(),save=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...args)=>{save(...args);if(args[1]==='warlords'){const hero=f.repo.loadModule<any>(f.p.rid,'hero',null);hero.heroes[0].lev++;f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='hero'",JSON.stringify(hero),f.p.rid);}};
 assert.throws(()=>f.save([{pos:2,id:1}]));assert.deepEqual(f.sql(),before);assert.equal(f.p.read('warlords'),undefined);f.repo.saveModule=save;assert.deepEqual(f.save([{pos:2,id:1}]),{'2':1});
});
test('changed valid SQL behind an already warm personal cache cannot be overwritten, and a fresh Player can recover after clock catches up',t=>{
 const f=fixture(t);f.save([{pos:1,id:1}]);const newer=structuredClone(f.stored()!);newer.positions={'2':2};newer.observed++;f.repo.saveModule(f.p.rid,'warlords',newer);const before=f.sql();
 assert.throws(()=>f.read());assert.throws(()=>f.save([{pos:3,id:1}]));assert.deepEqual(f.sql(),before);f.cold();assert.deepEqual(f.read().positions,{'2':2});f.advance(2);assert.deepEqual(f.save([{pos:3,id:1}]),{'3':1});
});
for(const raw of ['null','{broken','[]','{}','1','"state"'])test('warm and cold broken personal SQL is preserved: '+raw,t=>{
 const f=fixture(t);f.save([{pos:1,id:1}]);f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='warlords'",raw,f.p.rid);let before=f.sql();assert.throws(()=>f.read());assert.throws(()=>f.save([{pos:2,id:1}]));assert.deepEqual(f.sql(),before);
 f.cold();before=f.sql();assert.throws(()=>f.read());assert.throws(()=>f.save([{pos:2,id:1}]));assert.deepEqual(f.sql(),before);
});
for(const key of ['owner','zone'])test('copied personal ownership or zone binding refuses both read and mutation: '+key,t=>{
 const f=fixture(t);f.save([{pos:1,id:1}]);const copied=structuredClone(f.stored()!);copied[key]++;f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='warlords'",JSON.stringify(copied),f.p.rid);f.cold();const before=f.sql();assert.throws(()=>f.read());assert.throws(()=>f.save([{pos:2,id:1}]));assert.deepEqual(f.sql(),before);
});
test('legacy personal preferences project without writes and preserve all unverified historical evidence only when a real formation is saved',t=>{
 const f=fixture(t),legacy={emb:{1:1},join:4,joinCount:7,win:3,guess:[{unverified:'legacy record'}],worshipDay:'2026-11-01',worshipPos:[1],worshiped:7,metadata:{keep:true}};f.repo.saveModule(f.p.rid,'warlords',legacy);
 const before=f.sql(),view=f.read();assert.deepEqual(view.positions,{'1':1});assert.deepEqual(view.legacy,legacy);assert.equal((view as any).join,undefined);assert.deepEqual(f.sql(),before);assert.equal(f.p.dirtyCount,0);
 f.save([{pos:2,id:2}]);assert.deepEqual(f.stored()!.legacy,legacy);assert.deepEqual(f.stored()!.metadata,{keep:true});assert.deepEqual(f.stored()!.positions,{'2':2});
});
test('a warm background flush cannot erase the migrated legacy audit or rebind its owner',t=>{
 const f=fixture(t);f.repo.saveModule(f.p.rid,'warlords',{emb:{1:1},guess:[],metadata:{keep:1}});f.save([{pos:2,id:1}]);const good=structuredClone(f.stored()!),before=f.sql();
 for(const edit of [(s:WarlordsSave)=>{delete s.legacy;},(s:WarlordsSave)=>{s.owner++;}]){const bad=structuredClone(good);edit(bad);f.p.set('warlords',bad);assert.equal(f.p.flush(true),false);assert.deepEqual(f.sql(),before);f.p.set('warlords',good);}assert.ok(f.p.flush(true));
});
test('a saved high-water time survives cold rollback and never prevents a read-only projection',t=>{
 const f=fixture(t);f.save([{pos:1,id:1}]);const at=f.stored()!.observed;f.clock(at-1);const before=f.sql();assert.equal(f.read().observed,at);assert.throws(()=>f.save([{pos:2,id:1}]));assert.deepEqual(f.sql(),before);
 f.cold();assert.equal(f.read().observed,at);assert.throws(()=>f.save([{pos:2,id:1}]));assert.deepEqual(f.sql(),before);f.clock(at+1);assert.deepEqual(f.save([{pos:2,id:1}]),{'2':1});
});
const args=[undefined,null,{},'[]',[],[null],[1],[{pos:0,id:1}],[{pos:7,id:1}],[{pos:1.5,id:1}],[{pos:'1',id:1}],[{pos:1,id:'1'}],[{pos:1,id:0}],[{pos:1,id:-1}],[{pos:1,id:1.5}],[{pos:1,id:2147483648}],[{pos:1,id:999999}],[{pos:1,id:1},{pos:1,id:2}],[{pos:1,id:1},{pos:2,id:1}]];
for(const raw of args)test('invalid or unowned original14253 list refuses without defaults/writes: '+JSON.stringify(raw),t=>{const f=fixture(t),before=f.sql();assert.throws(()=>f.save(raw));assert.deepEqual(f.sql(),before);assert.equal(f.p.read('warlords'),undefined);assert.equal(f.p.dirtyCount,0);});
for(const edit of ['unknownBase','duplicateInstance','missingSql'])test('actual hero source cannot be replaced by a plausible cached team: '+edit,t=>{
 const f=fixture(t);if(edit==='unknownBase')f.p.read<any>('hero').heroes[0].base_id=999999;
 if(edit==='duplicateInstance')f.p.read<any>('hero').heroes.push(structuredClone(f.p.read<any>('hero').heroes[0]));
 if(edit==='missingSql')f.db.run("DELETE FROM role_module WHERE rid=? AND module='hero'",f.p.rid);
 const before=f.sql();assert.throws(()=>f.save([{pos:1,id:1}]));assert.deepEqual(f.sql(),before);
});
test('missing real main formation stays empty in a pristine read instead of inventing deployed heroes',t=>{const f=fixture(t);f.db.run("DELETE FROM role_module WHERE rid=? AND module='formation'",f.p.rid);f.cold();const before=f.sql();assert.deepEqual(f.team(),{});assert.equal(f.p.dirtyCount,0);assert.deepEqual(f.sql(),before);});
test('original zero-valued empty main slots project as absence without editing the main save or installing tournament defaults',t=>{const f=fixture(t);f.p.set('formation',{pos:{1:1,2:0,6:0},metadata:{keep:'empty slots'}});assert.ok(f.p.flush(true));const before=f.sql();assert.deepEqual(f.team(),{'1':1});assert.deepEqual(f.sql(),before);assert.equal(f.p.read('warlords'),undefined);assert.equal(f.p.dirtyCount,0);});
test('real owned heroes do not bypass original level8 tournament save gate',t=>{const f=fixture(t);f.p.updateRole({lev:7});const before=f.sql();assert.throws(()=>f.save([{pos:1,id:1}]));assert.deepEqual(f.sql(),before);assert.equal(f.p.read('warlords'),undefined);});
for(const bad of [null,[],{},1,{emb:null},{emb:{'01':1}},{emb:{1:1,2:1}},{emb:{1:'1'}},{version:0},{version:1,owner:1,zone:1,observed:1,positions:{1:0}}])test('malformed current or legacy personal shape is rejected: '+JSON.stringify(bad),()=>{assert.throws(()=>assertWarlordsSave(bad));});
