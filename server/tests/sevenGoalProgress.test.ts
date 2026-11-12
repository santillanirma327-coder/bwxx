import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {sevenGoalState,saveSevenGoal} from '../src/game/services/sevenGoalState.ts';
import {sevenGoalCatalog} from '../src/game/services/sevenGoalRules.ts';
import {sevenGoalProgress,goalTaskView,captureGoalProgress,recordSevenGoal} from '../src/game/services/sevenGoalProgress.ts';
import {createHero} from '../src/game/services/heroState.ts';
import {addItem} from '../src/game/services/item.ts';

const data=new GameData('data/config'), catalog=sevenGoalCatalog(data), now=Date.parse('2026-11-07T10:00:00+08:00')/1000;
function fixture(t:TestContext) {
  const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());
  const a=repo.findOrCreateAccount({account:'goal-progress',zoneId:1});
  const row=repo.createRole({accountId:a.id,zoneId:1,name:'七日读数',lev:150,career:0,sex:1,realm:1,gold:0});
  db.run('UPDATE role SET created_at=? WHERE rid=?',now-6*86400,row.rid);
  let p=new Player(repo,repo.getRole(row.rid)!,()=>now);
  const world:any={deps:{...WORLD_DEPS(data),repo},now:()=>now,modules:[{name:'sevenGoal'}]},ctx:any={world,session:{get player(){return p;}}};
  const state=()=>sevenGoalState(ctx,catalog),progress=()=>sevenGoalProgress(ctx,state(),catalog);
  return {db,repo,world,ctx,get p(){return p;},state,progress,cold(){p=new Player(new Repo(db),repo.getRole(row.rid)!,()=>world.now());world.deps.repo=new Repo(db);},sql:()=>db.all('SELECT * FROM role_module ORDER BY module')};
}
test('all 98 task projections are cold-readable and never create defaults, logins or SQL',t=>{
  const f=fixture(t),before=f.sql();f.p.set('unrelated',{keep:1});const values=f.progress();
  assert.equal(values.size,98);assert.equal(values.get(14),55);assert.equal(values.get(1),0);assert.equal(values.get(23),0);assert.equal(values.get(73),0);
  assert.deepEqual(f.sql(),before);assert.equal(f.p.dirtyCount,1);assert.equal(f.p.read('hero'),undefined);assert.equal(f.p.read('sevenGoal'),undefined);
});
test('real independent SQL sources supply all 20 task types without tower/trial or summon/fusion confusion',t=>{
  const f=fixture(t);
  f.p.set('hangup',{passCount:65});f.p.set('dungeon',{his:{1010050:{count:1},1020500:{count:1}},trial:{best:20}});
  f.p.set('recharge',{total_yuan:2100,vip_cum:{recruitFamous:17,arenaFight:16,guildDungeon:7}});
  f.p.set('hero',{heroes:[createHero(105020,1,120,6),createHero(105020,2,99,5)],next_id:3,max_num:100,buy_count:0});
  f.p.set('travel',{events:[],seq:13,freeUsed:0,lastRefresh:0,finished:[1,2,3],day:'2026-11-07'});
  f.p.set('treasure',{boards:{},accDraw:33});
  const weapon=Object.entries(data.sheet<any>('item_data','get_data')).find(([,r])=>r.group===11);assert.ok(weapon);
  addItem(f.p,Number(weapon[0]),1);const bag=f.p.read<any>('bag');bag.items[0].lev=12;f.p.markDirty('bag');
  const save=f.state();save.logins=[2,7];save.counters={warRecruit:11,heroFuse5:3,heroFuse6:1,guildFete:4,travelPurple:6,travelRefresh:13,mazeEvents:7,trialDispatch:1};
  f.p.commitMutation(()=>saveSevenGoal(f.ctx,save,catalog));f.cold();const before=f.sql(),v=f.progress();
  for(const [id,n] of [[1,0],[15,1],[85,1],[58,2000],[7,60],[17,10],[22,50],[73,10],[74,20],[75,20],[23,10],[24,11],[25,5],[27,17],[34,16],[39,3],[41,1],[45,3],[49,5],[50,6],[53,13],[63,12],[66,3],[67,4],[70,7],[78,1],[81,30],[82,33],[90,6],[91,7],[93,2],[94,1],[96,2],[97,1],[98,1]])assert.equal(v.get(id),n,'task '+id);
  assert.deepEqual(f.sql(),before);
});
test('ordinary tower, ActBs, old drawCount and existing five-star acquisitions do not invent unrelated task progress',t=>{
  const f=fixture(t);f.p.set('dungeon',{his:{1011200:{count:1}}});f.p.set('actBs',{score:999,challenges:999});f.p.set('treasure',{boards:{},drawCount:999});
  f.p.set('hero',{heroes:[createHero(105020,1,120,5)],next_id:2,max_num:100,buy_count:0});f.p.flush(true);f.cold();const v=f.progress();
  for(const id of [37,41,73,78,79,87])assert.equal(v.get(id),0,'task '+id);assert.equal(v.get(96),1);
});
test('migrated visible trial baseline and verified real trial evidence remain independent',t=>{
  const f=fixture(t);f.p.set('dungeon',{his:{1010050:{count:1}},trial:{best:50,verifiedBest:20}});assert.ok(f.p.flush(true));f.cold();const v=f.progress();
  assert.equal(v.get(22),50);assert.equal(v.get(74),20);assert.equal(v.get(75),20);assert.equal(v.get(77),20);
});
for(const verifiedBest of [-1,0.5,51,NaN])test('damaged migrated trial evidence refuses real-source goal evaluation: '+verifiedBest,t=>{
  const f=fixture(t);f.p.set('dungeon',{his:{},trial:{best:50,verifiedBest}});const before=f.sql();assert.throws(()=>f.progress());assert.deepEqual(f.sql(),before);
});
test('claimed flags, predecessor claims and future page locks remain distinct from met progress',t=>{
  const f=fixture(t),s=f.state(),v=f.progress(),task=(id:number)=>catalog.tasks.find(t=>t.id===id)!;
  assert.equal(goalTaskView(task(10),s,v).status,0);s.tasks[9]={progress:10,claimed:true};assert.equal(goalTaskView(task(10),s,v).status,1);
  s.tasks[10]={progress:20,claimed:true};assert.equal(goalTaskView(task(10),s,v).status,2);
  s.observed=s.created;assert.equal(goalTaskView(task(14),s,v).status,0);s.tasks[13]={progress:45,claimed:true};assert.equal(goalTaskView(task(14),s,v).status,1);
  s.logins=[7];v.set(85,1);assert.equal(goalTaskView(task(85),s,v).status,0);
});
test('captured owned progress survives later roster consumption without making unearned logins',t=>{
  const f=fixture(t);f.p.set('hero',{heroes:[createHero(105020,1,120,6)],next_id:2,max_num:100,buy_count:0});
  const s=f.state();captureGoalProgress(s,f.progress());f.p.commitMutation(()=>saveSevenGoal(f.ctx,s,catalog));
  f.p.set('hero',{heroes:[],next_id:2,max_num:100,buy_count:0});f.p.flush(true);f.cold();assert.equal(f.progress().get(97),1);assert.equal(f.progress().get(94),1);assert.equal(f.progress().get(85),0);
});
for(const [key,value] of [['hangup',{passCount:-1}],['treasure',{accDraw:'99'}],['dungeon',{his:{},trial:{best:NaN}}],['recharge',{vip_cum:{recruitFamous:-1}}],['travel',{events:[],seq:4,finished:[1,1],lastRefresh:0,freeUsed:0}] ] as const) {
  test('damaged actual progress source refuses projection without defaulting: '+key,t=>{
    const f=fixture(t);f.p.set(key,value);const before=f.sql();assert.throws(()=>f.progress());assert.deepEqual(f.sql(),before);
  });
}
test('success counters are disabled with the module, stop at expiry and roll back partial SQL with owning action',t=>{
  const f=fixture(t);f.world.modules=[];f.p.commitMutation(()=>recordSevenGoal(f.ctx,'warRecruit',10));assert.equal(f.p.read('sevenGoal'),undefined);
  f.world.modules=[{name:'sevenGoal'}];const original=f.repo.saveModule.bind(f.repo),before=f.sql();f.repo.saveModule=(...a)=>{original(...a);throw Error('partial SQL');};
  assert.throws(()=>f.p.commitMutation(()=>recordSevenGoal(f.ctx,'warRecruit',10)));assert.deepEqual(f.sql(),before);assert.equal(f.p.read('sevenGoal'),undefined);
  f.repo.saveModule=original;f.p.commitMutation(()=>recordSevenGoal(f.ctx,'warRecruit',10));f.cold();assert.equal(f.state().counters.warRecruit,10);
  f.world.now=()=>now+9*86400;f.p.commitMutation(()=>recordSevenGoal(f.ctx,'warRecruit',10));assert.equal(f.state().counters.warRecruit,10);f.world.now=()=>now;f.cold();assert.ok(f.state().observed>=now+9*86400);assert.equal(f.state().counters.warRecruit,10);
});
