import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {DungeonModule,getDungeonSave} from '../src/game/modules/dungeon.ts';
import {FormationModule,getFormation} from '../src/game/modules/formation.ts';
import {DailyTaskModule,getDailyTaskSave,DAILY_TASK} from '../src/game/modules/dailyTask.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {getWallet,getByLabel} from '../src/game/services/wallet.ts';
import {getBag} from '../src/game/services/item.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

function fixture(){
  const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config');
  const account=repo.findOrCreateAccount({account:'Jiuzhou',zoneId:1});
  const player=new Player(repo,repo.createRole({accountId:account.id,zoneId:1,name:'Jiuzhou',career:0,sex:1,realm:0,lev:200,gold:1000}));
  const heroes=[101010,201010,301010,401010,302010,303010,303020,304010].map((base,id)=>createHero(base,id+1,600,1));
  player.set('hero',{heroes,next_id:9,max_num:100,buy_count:0});
  player.set('formation',{pos:{'1':1},bySign:{'7':{'4':2},'8':{'6':3},'9':{'3':4},'10':{'2':1}}});
  const packets:{cmd:number;data:any}[]=[],handlers=new Map<number,any>();
  const world:any={deps:{...WORLD_DEPS(data),repo},now:()=>Date.parse('2026-10-25T04:00:00Z')/1000,
    log:{info(){},warn(){},error(){}},getOnline(){return null;},invalidateRank(){}};
  const session:any={player,world,send(cmd:number,value:any){packets.push({cmd,data:structuredClone(value)});}};
  const daily=new DailyTaskModule();
  for(const module of [new DungeonModule(),new FormationModule(),daily])module.register({on:(cmd,h)=>handlers.set(cmd,h)});
  daily.onEnter({world,session} as any);getDungeonSave(player,world.now());getWallet(player);getBag(player);player.flush(true);
  const call=(cmd:number,args={})=>{packets.length=0;handlers.get(cmd)({cmd,data:args,session,world});};
  const last=(cmd:number)=>packets.findLast(p=>p.cmd===cmd)?.data;
  const reload=()=>new Player(repo,repo.getRole(player.rid)!);
  const state=(p=player)=>structuredClone({dungeon:getDungeonSave(p),wallet:getWallet(p),bag:getBag(p),daily:getDailyTaskSave(p)});
  const passed=(id:number)=>{getDungeonSave(player).his[id]={dungeon_id:id,count:1,first_time:1,is_pass_award:1};player.markDirty('dungeon');};
  return {db,repo,data,player,heroes,world,session,call,last,reload,state,passed};
}

test('all four Jiuzhou countries use their configured separate formation and actual enemies; wins alone consume the shared quota',()=>{
  const f=fixture();try{
    for(const [id,hero,pos] of [[1071001,2,4],[1072001,3,6],[1073001,4,3],[1074001,1,2]]){
      f.call(11001,{dungeon_id:id});assert.equal(f.last(11001).res,1);
      const battle=f.last(14002);assert.ok(battle);assert.equal(battle.result,1);
      assert.equal(battle.type,12+Math.floor(id/1000)%10);
      assert.deepEqual(battle.role_list[0].hero_list.map((h:any)=>[h.id,h.pos]),[[hero,pos]]);
      assert.equal(battle.role_list[1].hero_list.length,6);
      assert.equal(getDungeonSave(f.player).his[id].count,1);
    }
    assert.equal(getByLabel(f.player,'ware_soul'),2400,'each first clear grants the 100 ordinary reward plus the 500 bonus shown by FaSelectItem');
    assert.equal(getBag(f.player).items.filter(i=>i.base_id===1000230).reduce((n,i)=>n+i.num,0),8);
    assert.equal(getDungeonSave(f.player).todayPass['7'],4);
    assert.equal(getDailyTaskSave(f.player).tasks[String(DAILY_TASK.jiuzhou)].progress,4);
    assert.deepEqual(getFormation(f.player).pos,{'1':1});
    assert.deepEqual(f.state(f.reload()),f.state());
    f.call(11004,{type:7});assert.equal(f.last(11004).enter_count,4);assert.equal(f.last(11004).today_pass,4);
  }finally{f.db.close();}
});

test('Jiuzhou rejects wrong country, empty team and duplicate hero identities before rewards, attempts or battle writes',()=>{
  for(const positions of [{'1':1},{},{'1':3,'2':5}]){
    const f=fixture();try{
      if('2' in positions)f.heroes[4].base_id=f.heroes[2].base_id;
      getFormation(f.player).bySign!['7']=positions;f.player.markDirty('formation');f.player.markDirty('hero');f.player.flush(true);
      const before=f.state();f.call(11001,{dungeon_id:1071001});assert.equal(f.last(11001).res,0);
      assert.equal(f.last(14002),undefined);assert.equal(f.last(17021),undefined);assert.deepEqual(f.state(),before);
      assert.equal(f.db.get<any>('SELECT COUNT(*) n FROM battle_record')!.n,0);
    }finally{f.db.close();}
  }
});

test('Jiuzhou reads the required country and five distinct heroes from the condition rather than the dungeon name',()=>{
  const f=fixture();try{
    for(let i=1;i<10;i++)f.passed(1072000+i);
    getFormation(f.player).bySign!['8']={'1':1,'2':3,'3':5,'4':6,'5':7};
    f.call(11001,{dungeon_id:1072010});assert.equal(f.last(11001).res,0);assert.match(f.last(11001).msg,/吴国武将5名/);
    getFormation(f.player).bySign!['8']['6']=8;
    f.call(11001,{dungeon_id:1072010});assert.equal(f.last(11001).res,1);
    assert.equal(f.last(14002).role_list[0].hero_list.length,6);
    assert.deepEqual(f.last(14002).role_list[0].hero_list.map((h:any)=>h.id),[1,3,5,6,7,8]);
  }finally{f.db.close();}
});

test('Jiuzhou real defeat has no reward, no clear, no used attempt and no daily success, and survives relogin',()=>{
  const f=fixture();try{
    f.heroes[1].lev=1;f.player.markDirty('hero');f.player.flush(true);
    const before=f.state();f.call(11001,{dungeon_id:1071001});assert.equal(f.last(11001).res,1);
    assert.equal(f.last(14002).result,0);assert.equal(f.last(17021),undefined);
    assert.equal(f.last(14002).role_list[0].hero_list[0].lev,1);
    assert.equal(f.last(14002).role_list[1].hero_list.length,6);
    assert.deepEqual(f.last(14002).role_list[1].hero_list.map((h:any)=>[h.pos,h.lev,h.star]),
      [[1,110,6],[2,110,6],[3,110,6],[4,120,6],[5,130,6],[6,120,6]]);
    assert.deepEqual(f.state(),before);assert.deepEqual(f.state(f.reload()),before);
    assert.equal(f.db.get<any>('SELECT COUNT(*) n FROM battle_record')!.n,1,'failed battle remains replayable');
  }finally{f.db.close();}
});

test('Jiuzhou all countries share exactly ten free victories/sweeps and paid quota is untouched',()=>{
  const f=fixture();try{
    f.call(11001,{dungeon_id:1071001});assert.equal(f.last(14002).result,1);
    getFormation(f.player).bySign!['7']={};
    for(let i=1;i<10;i++){f.call(11005,{dungeon_id:1071001});assert.equal(f.last(11005).res,1);}
    const before=f.state();f.call(11005,{dungeon_id:1071001});assert.equal(f.last(11005).res,0);
    assert.deepEqual(f.state(),before);assert.equal(before.dungeon.todayPass['7'],10);
    assert.deepEqual(before.dungeon.buyCount,{});
    assert.equal(getWallet(f.player).res['-1'],undefined,'no gem cost');
  }finally{f.db.close();}
});

test('Jiuzhou available countries change at Shanghai midnight; closed countries cannot challenge or sweep',()=>{
  const f=fixture();try{
    f.world.now=()=>Date.parse('2026-10-22T15:59:59Z')/1000;
    f.call(11004,{type:7});const thursday=f.last(11004).dungeon_list.map((x:any)=>x.dungeon_id);
    assert.equal(thursday.length,10);assert.ok(thursday.every((id:number)=>Math.floor(id/1000)===1074));
    f.call(11021);assert.deepEqual(f.last(11021).dungeon_list.map((x:any)=>x.type),[1,8,9,10,11]);
    f.world.now=()=>Date.parse('2026-10-22T16:00:00Z')/1000;
    f.call(11004,{type:7});const friday=f.last(11004).dungeon_list.map((x:any)=>x.dungeon_id);
    assert.equal(friday.length,20);assert.ok(friday.every((id:number)=>[1071,1073].includes(Math.floor(id/1000))));
    f.passed(1074001);f.call(11005,{dungeon_id:1074001});assert.equal(f.last(11005).res,0);
    f.call(11001,{dungeon_id:1072001});assert.equal(f.last(11001).res,0);
    assert.deepEqual(getDungeonSave(f.player).todayPass,{});
  }finally{f.db.close();}
});

test('Jiuzhou reward, clear, daily task, used attempt and replay all roll back together after a partial SQLite write',()=>{
  const f=fixture();try{
    const before=f.state(),save=f.repo.saveModule.bind(f.repo);let writes=0;
    f.repo.saveModule=(rid,module,value)=>{save(rid,module,value);if(++writes===2)throw Error('partial Jiuzhou write');};
    f.call(11001,{dungeon_id:1071001});assert.equal(writes,2);assert.equal(f.last(11001).res,0);
    assert.equal(f.last(14002),undefined);assert.equal(f.last(17021),undefined);
    assert.deepEqual(f.state(),before);assert.deepEqual(f.state(f.reload()),before);
    assert.equal(f.db.get<any>('SELECT COUNT(*) n FROM battle_record')!.n,0);
    f.repo.saveModule=save;f.call(11001,{dungeon_id:1071001});assert.equal(f.last(14002).result,1);
    assert.equal(getDungeonSave(f.player).todayPass['7'],1);assert.deepEqual(f.state(f.reload()),f.state());
  }finally{f.db.close();}
});
