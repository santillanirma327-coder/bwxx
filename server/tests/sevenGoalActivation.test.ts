import assert from 'node:assert/strict';import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';import {WORLD_DEPS} from '../tools/testEnv.ts';import {createModules} from '../src/game/modules/index.ts';
import {addItem} from '../src/game/services/item.ts';
import {getDungeonSave} from '../src/game/services/dungeonState.ts';
import {createHero} from '../src/game/services/heroState.ts';

function fixture(t:TestContext) {
  const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config');t.after(()=>db.close());
  const account=repo.findOrCreateAccount({account:'goal-default',zoneId:1}),row=repo.createRole({accountId:account.id,zoneId:1,name:'默认七日',lev:1,career:0,sex:1,realm:1,gold:0});let now=row.created_at+1,p=new Player(repo,row,()=>now);
  p.set('wallet',{res:{'-3':10000}});p.set('hero',{heroes:[],next_id:1,max_num:100,buy_count:0});addItem(p,1000070,10);assert.ok(p.flush(true));
  const errors:string[]=[],modules=createModules(),owners=new Map<number,string[]>(),handlers=new Map<number,any>(),packets:any[]=[],world:any={deps:{...WORLD_DEPS(data),repo},modules,now:()=>now,log:{info(){},warn(){},error(e:string){errors.push(e);}},getOnline(){},invalidateRank(){},broadcast(){}};
  const session:any={world,get player(){return p;},send(cmd:number,value:any){packets.push({cmd,data:structuredClone(value)});}},ctx:any={world,session,cmd:0,data:{},reply(){}};
  for(const module of modules)module.register({on:(cmd,h)=>{owners.set(cmd,[...(owners.get(cmd)??[]),module.name]);handlers.set(cmd,h);}});
  return{db,repo,world,modules,owners,ctx,errors,get p(){return p;},enter(){modules.find(m=>m.name==='sevenGoal')?.onEnter?.(ctx);},day(n:number){now=row.created_at+(n-1)*86400+1;},cold(){p=new Player(repo,repo.getRole(row.rid)!,()=>now);},call(cmd:number,args={}){packets.length=0;handlers.get(cmd)?.({...ctx,cmd,data:args});return packets.findLast(p=>p.cmd===cmd)?.data;}};
}
test('default registry owns all original goal receives once, leaves 30902/03 push-only and retains other module ownership',t=>{
  const f=fixture(t);assert.equal(f.modules.filter(m=>m.name==='sevenGoal').length,1);
  for(const cmd of [30901,30904,30905,30906])assert.deepEqual(f.owners.get(cmd),['sevenGoal']);
  for(const cmd of [30902,30903])assert.equal(f.owners.has(cmd),false);
  assert.deepEqual(f.owners.get(14318),['dragonArena']);for(const [cmd,names]of f.owners)assert.equal(names.length,1,'duplicate '+cmd);
});
test('default level-one login exposes actual day one and claims the original free gift once across cold reload',t=>{
  const f=fixture(t);f.enter();assert.equal(f.call(30901)?.day,1);assert.deepEqual(f.p.read<any>('sevenGoal')?.logins,[1]);
  assert.equal(f.call(30906,{gift_id:1})?.res,1);f.cold();const before=f.db.all('SELECT * FROM role_module ORDER BY module');assert.equal(f.call(30906,{gift_id:1})?.res,0);assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY module'),before);
});
test('default genuine ten-draw credits the day-two war goal and cold receipt cannot replay',t=>{
  const f=fixture(t);f.enter();f.p.set('recruit',{warFreeAt:f.world.now(),famousFreeAt:f.world.now(),pityCount:0,warFirst:1});f.p.flush(true);
  assert.equal(f.call(30402,{type:1,times:10})?.res,1);assert.equal(f.p.read<any>('sevenGoal')?.counters.warRecruit,10);
  f.day(2);f.enter();const panel=f.call(30901);assert.equal(panel?.day_list[1].task_list.find((t:any)=>t.task_id===23).status,1);
  assert.equal(f.call(30904,{task_id:23})?.res,1);f.cold();const before=f.db.all('SELECT * FROM role_module ORDER BY module');assert.equal(f.call(30904,{task_id:23})?.res,0);assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY module'),before);
});
test('default legacy ordinary-tower migration cannot invent real Jingzhou goal evidence',t=>{
  const f=fixture(t);f.day(6);f.p.set('dungeon',{his:{1010050:{dungeon_id:1010050,count:1,first_time:1,is_pass_award:0}},day:'',todayPass:{},buyCount:{},firstAward:[],endlessAward:[]});f.p.flush(true);
  const dungeon=getDungeonSave(f.p,f.world.now());assert.equal(dungeon.trial.best,50,'Preserve the already visible legacy trial baseline');
  assert.equal(f.call(30901)?.day_list[5].task_list.find((t:any)=>t.task_id===73).progress,0,'Copied ordinary history is not a real trial clear');
  assert.equal(dungeon.trial.verifiedBest,0);f.p.markDirty('dungeon');assert.ok(f.p.flush(true));f.day(7);f.cold();assert.equal(getDungeonSave(f.p,f.world.now()).trial.verifiedBest,0);assert.equal(f.call(30901)?.day_list[5].task_list.find((t:any)=>t.task_id===73).progress,0);
});
test('a real default Jingzhou victory advances migrated evidence atomically and preserves it over daily/cold reset',t=>{
  const f=fixture(t);f.day(6);f.p.updateRole({lev:200});f.p.set('hero',{heroes:[createHero(101010,1,600,1)],next_id:2,max_num:100,buy_count:0});f.p.set('formation',{pos:{1:1}});
  f.p.set('dungeon',{his:{1010050:{dungeon_id:1010050,count:1,first_time:1,is_pass_award:0}},day:'',todayPass:{},buyCount:{},firstAward:[],endlessAward:[]});getDungeonSave(f.p,f.world.now());assert.ok(f.p.flush(true));
  const before=f.db.all('SELECT * FROM role_module ORDER BY module'),original=f.repo.saveModule.bind(f.repo);
  f.repo.saveModule=(...args)=>{original(...args);if(args[1]==='sevenGoal')throw Error('verified trial partial SQL');};
  const request={assist_role_id:0,assist_pos:0,buff_id:0};assert.equal(f.call(11031,request)?.res,0);assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY module'),before);assert.equal(getDungeonSave(f.p).trial.verifiedBest,0);
  f.repo.saveModule=original;const reply=f.call(11031,request);assert.equal(reply?.res,1,JSON.stringify({reply,errors:f.errors}));const proven=getDungeonSave(f.p).trial.verifiedBest!;assert.ok(proven>=40);assert.equal(getDungeonSave(f.p).trial.best,50);
  assert.equal(f.call(30901)?.day_list[5].task_list.find((t:any)=>t.task_id===77).progress,proven);
  f.day(7);f.cold();assert.equal(getDungeonSave(f.p,f.world.now()).trial.verifiedBest,proven);assert.equal(f.call(30901)?.day_list[5].task_list.find((t:any)=>t.task_id===77).progress,proven);
});
