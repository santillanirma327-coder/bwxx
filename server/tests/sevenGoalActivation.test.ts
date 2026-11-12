import assert from 'node:assert/strict';import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';import {WORLD_DEPS} from '../tools/testEnv.ts';import {createModules} from '../src/game/modules/index.ts';
import {addItem} from '../src/game/services/item.ts';

function fixture(t:TestContext) {
  const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config');t.after(()=>db.close());
  const account=repo.findOrCreateAccount({account:'goal-default',zoneId:1}),row=repo.createRole({accountId:account.id,zoneId:1,name:'默认七日',lev:1,career:0,sex:1,realm:1,gold:0});let now=row.created_at+1,p=new Player(repo,row,()=>now);
  p.set('wallet',{res:{'-3':10000}});p.set('hero',{heroes:[],next_id:1,max_num:100,buy_count:0});addItem(p,1000070,10);assert.ok(p.flush(true));
  const modules=createModules(),owners=new Map<number,string[]>(),handlers=new Map<number,any>(),packets:any[]=[],world:any={deps:{...WORLD_DEPS(data),repo},modules,now:()=>now,log:{info(){},warn(){},error(){}},getOnline(){},invalidateRank(){},broadcast(){}};
  const session:any={world,get player(){return p;},send(cmd:number,value:any){packets.push({cmd,data:structuredClone(value)});}},ctx:any={world,session,cmd:0,data:{},reply(){}};
  for(const module of modules)module.register({on:(cmd,h)=>{owners.set(cmd,[...(owners.get(cmd)??[]),module.name]);handlers.set(cmd,h);}});
  return{db,repo,world,modules,owners,ctx,get p(){return p;},enter(){modules.find(m=>m.name==='sevenGoal')?.onEnter?.(ctx);},day(n:number){now=row.created_at+(n-1)*86400+1;},cold(){p=new Player(repo,repo.getRole(row.rid)!,()=>now);},call(cmd:number,args={}){packets.length=0;handlers.get(cmd)?.({...ctx,cmd,data:args});return packets.findLast(p=>p.cmd===cmd)?.data;}};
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
