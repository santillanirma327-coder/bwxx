import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {sevenGoalState, saveSevenGoal, type SevenGoalSave} from '../src/game/services/sevenGoalState.ts';
import {World} from '../src/game/world.ts';
import {Session} from '../src/game/session.ts';
import {LoginModule} from '../src/game/modules/login.ts';

const at = (s:string) => Date.parse(s)/1000, created = at('2026-11-01T23:50:00+08:00');
function fixture(t:TestContext) {
  const db = new Db(':memory:'), data = new GameData('data/config'); let repo = new Repo(db), now = at('2026-11-03T10:00:00+08:00');
  t.after(() => db.close());
  const account = repo.findOrCreateAccount({account:'goal-state',zoneId:1}), row = repo.createRole({accountId:account.id,zoneId:1,name:'七日来源',lev:150,career:0,sex:1,realm:1,gold:0});
  db.run('UPDATE role SET created_at=? WHERE rid=?',created,row.rid);
  let player = new Player(repo,repo.getRole(row.rid)!,()=>now);
  player.set('wallet',{res:{'-3':1000}}); assert.ok(player.flush(true));
  const world:any = {deps:{...WORLD_DEPS(data),repo},now:()=>now}, ctx:any = {world,session:{world,get player(){return player;}}};
  return {db,data,ctx,world,get p(){return player;},get repo(){return repo;},
    state:()=>sevenGoalState(ctx),
    seed(){const s=sevenGoalState(ctx);player.commitMutation(()=>saveSevenGoal(ctx,s));return s;},
    save(s:SevenGoalSave){player.commitMutation(()=>saveSevenGoal(ctx,s));},
    cold(){repo=new Repo(db);world.deps.repo=repo;player=new Player(repo,repo.getRole(row.rid)!,()=>now);},
    clock(value:number){now=value;},
    raw(value:string){db.run("UPDATE role_module SET data=? WHERE rid=? AND module='sevenGoal'",value,row.rid);},
    sql:()=>db.all('SELECT * FROM role_module ORDER BY rid,module')};
}
test('default and repeated goal queries neither create SQL nor persist unrelated pending changes or fake logins', t => {
  const f=fixture(t),before=f.sql();f.p.set('unrelated',{keep:19});
  for(let i=0;i<3;i++){const s=f.state();assert.equal(s.owner,f.p.rid);assert.equal(s.created,created);assert.deepEqual(s.logins,[]);assert.deepEqual(s.tasks,{});s.counters.warRecruit=999;}
  assert.equal(f.p.read('sevenGoal'),undefined);assert.equal(f.p.dirtyCount,1);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.read('unrelated'),{keep:19});
});
test('owning save persists owner/period/history before success and cold projections are detached', t => {
  const f=fixture(t),s=f.state();s.tasks[1]={progress:1,claimed:true};s.logins=[1];s.metadata={keep:7};f.save(s);f.cold();
  const before=f.sql(),view=f.state();assert.equal(view.tasks[1].claimed,true);assert.deepEqual(view.metadata,{keep:7});view.tasks[1].claimed=false;assert.equal(f.state().tasks[1].claimed,true);assert.deepEqual(f.sql(),before);
});
test('valid legacy claims/purchases survive migration while unclaimed tower-derived trial progress is re-evaluated', t => {
  const f=fixture(t),old={tasks:{1:{progress:1,status:2},73:{progress:50,status:1}},treasure:[1],gifts:{2:1},extension:{keep:true}};
  f.p.set('sevenGoal',old);assert.ok(f.p.flush(true));const before=f.sql(),s=f.state();
  assert.deepEqual(s.tasks[1],{progress:1,claimed:true});assert.deepEqual(s.tasks[73],{progress:0,claimed:false});assert.deepEqual(s.chests,[1]);assert.deepEqual(s.gifts,{2:1});assert.deepEqual(s.legacy,old);assert.deepEqual(f.sql(),before);
  f.save(s);f.cold();assert.deepEqual(f.state().legacy,old);assert.equal(f.state().tasks[1].claimed,true);
});
test('legitimate pending legacy gains are preserved in one atomic migration', t => {
  const f=fixture(t),old={tasks:{1:{progress:0,status:0}},treasure:[],gifts:{}};
  f.p.set('sevenGoal',old);assert.ok(f.p.flush(true));const pending=structuredClone(old);pending.tasks[1]={progress:1,status:2};f.p.set('sevenGoal',pending);
  const s=f.state();f.save(s);f.cold();assert.equal(f.state().tasks[1].claimed,true);assert.deepEqual(f.state().legacy,pending);
});
test('legal pending progress and counters are retained instead of being refreshed from stale SQL', t => {
  const f=fixture(t),s=f.seed();s.tasks[1]={progress:1,claimed:false};s.counters.warRecruit=10;f.p.set('sevenGoal',s);
  assert.equal(f.state().counters.warRecruit,10);f.save(f.state());f.cold();assert.equal(f.state().tasks[1].progress,1);assert.equal(f.state().counters.warRecruit,10);
});
for(const raw of ['{broken','null','[]','{"tasks":null,"gifts":{},"treasure":[]}','{"version":1}']) {
  test('warm and freshRepo saves cannot overwrite unreadable or malformed SQL: '+raw, t => {
    const f=fixture(t),good=f.seed();f.raw(raw);const before=f.sql();
    assert.throws(()=>f.state());f.p.set('sevenGoal',structuredClone(good));assert.equal(f.p.saveAll(),false);assert.deepEqual(f.sql(),before);
    f.cold();f.p.set('sevenGoal',structuredClone(good));assert.equal(f.p.saveAll(),false);assert.deepEqual(f.sql(),before);
  });
}
test('valid newer SQL metadata is protected independently of monotonic counters', t => {
  const f=fixture(t),s=f.seed();s.metadata={external:1};f.raw(JSON.stringify(s));const before=f.sql();
  assert.throws(()=>f.state(),/来源/);assert.equal(f.p.saveAll(),false);assert.deepEqual(f.sql(),before);
});
for(const part of ['claimed','progress','gift','chest','counter','login','observed','owner','created']) {
  test('persisted goal evidence cannot regress in an owning transaction: '+part,t=>{
    const f=fixture(t),s=f.seed();s.tasks[1]={progress:1,claimed:true};s.gifts[2]=1;s.chests=[1];s.counters.warRecruit=10;s.logins=[1];f.save(s);const before=f.sql(),bad=f.state();
    if(part==='claimed')bad.tasks[1].claimed=false;
    if(part==='progress')bad.tasks[1].progress=0;
    if(part==='gift')bad.gifts[2]=0;
    if(part==='chest')bad.chests=[];
    if(part==='counter')bad.counters.warRecruit=9;
    if(part==='login')bad.logins=[];
    if(part==='observed')bad.observed=created;
    if(part==='owner')bad.owner++;
    if(part==='created')bad.created++;
    if(part==='observed') {
      f.p.set('sevenGoal',bad);assert.equal(f.p.saveAll(),false);
    }else assert.throws(()=>f.save(bad));
    assert.deepEqual(f.sql(),before);
  });
}
test('a persisted eighth-day close remains observed after the world clock rolls back', t => {
  const f=fixture(t),s=f.seed();f.clock(s.end+10);f.save(f.state());f.cold();f.clock(created+86400);
  const closed=f.state();assert.equal(closed.end,s.end);assert.equal(closed.observed,s.end+10);assert.deepEqual(closed.tasks,{});
});
test('role creation changes cannot rebind a cached or cold goal to another period', t => {
  const f=fixture(t);f.seed();f.db.run('UPDATE role SET created_at=? WHERE rid=?',created+86400,f.p.rid);const before=f.sql();assert.throws(()=>f.state());f.cold();assert.throws(()=>f.state());assert.deepEqual(f.sql(),before);
});
test('foreign owner and unknown claimed IDs are rejected without default replacement', t => {
  const f=fixture(t),s=f.seed();s.owner++;f.raw(JSON.stringify(s));f.cold();const foreign=f.sql();assert.throws(()=>f.state());assert.deepEqual(f.sql(),foreign);
  s.owner--;s.tasks[999999]={progress:1,claimed:true};f.raw(JSON.stringify(s));f.cold();const unknown=f.sql();assert.throws(()=>f.state());assert.deepEqual(f.sql(),unknown);
});
test('a partialSQL failure restores the whole mutation and preserves pre-existing unrelated pending data',t=>{
  const f=fixture(t);f.seed();f.p.set('wallet',{res:{'-3':500}});const before=f.sql(),save=f.repo.saveModule.bind(f.repo);
  f.repo.saveModule=(...args)=>{save(...args);if(args[1]==='sevenGoal')throw Error('goal-after-first-sql');};
  const action=()=>f.p.commitMutation(()=>{f.p.set('wallet',{res:{'-3':400}});const s=f.state();s.counters.warRecruit=1;saveSevenGoal(f.ctx,s);});
  assert.throws(action);assert.deepEqual(f.sql(),before);assert.equal(f.p.read<any>('wallet').res['-3'],500);assert.equal(f.state().counters.warRecruit,undefined);
  f.repo.saveModule=save;action();f.cold();assert.equal(f.p.read<any>('wallet').res['-3'],400);assert.equal(f.state().counters.warRecruit,1);
});
for(const mode of ['warm','cold','pending'])for(const cmd of [10006,10007]) {
  test('login/takeover rejects '+mode+' goal corruption before binding or closing the existing owner/'+cmd,async t=>{
    const f=fixture(t),good=f.seed(),world=new World(f.world.deps),packets:any[]=[],handlers=new Map<number,any>();
    const session=new Session({id:'goal-new',close(){}} as any,{sendFrame(){}} as any,world);
    session.account=f.repo.getAccountById(f.p.row.account_id)!;session.state=1;world.addSession(session);
    const old=new Session({id:'goal-old',close(){}} as any,{sendFrame(){}} as any,world);
    if(mode!=='cold'){old.player=f.p;old.account=session.account;world.addSession(old);world.addOnline(old);}
    if(mode==='pending')f.p.set('sevenGoal',null);else f.raw('null');
    const before=f.sql();new LoginModule().register({on:(id,handler)=>handlers.set(id,handler)});
    const ctx:any={world,session,cmd,data:{rid:f.p.rid},reply:(_id:number,value:any)=>packets.push(value)};
    await handlers.get(cmd)(ctx);
    assert.equal(packets.at(-1).code,0);assert.match(packets.at(-1).msg,/七日目标/);assert.equal(session.player,null);
    assert.equal(world.getOnline(f.p.rid),mode==='cold'?undefined:old);assert.deepEqual(f.sql(),before);
    if(mode==='pending')f.p.set('sevenGoal',good);else f.raw(JSON.stringify(good));
    await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,1);assert.equal(world.getOnline(f.p.rid),session);
  });
}
