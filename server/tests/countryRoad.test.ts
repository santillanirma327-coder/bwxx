import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {DungeonModule,getDungeonSave} from '../src/game/modules/dungeon.ts';
import {FormationModule,getFormation} from '../src/game/modules/formation.ts';
import {HelpModule,getHelpSave} from '../src/game/modules/help.ts';
import {createHero,getHeroes} from '../src/game/modules/hero.ts';
import {getDailyTaskSave,DailyTaskModule} from '../src/game/modules/dailyTask.ts';
import {getWallet,getByLabel,addByLabel} from '../src/game/services/wallet.ts';
import {getBag} from '../src/game/services/item.ts';
import {friendStateKey} from '../src/game/services/friendState.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

function fixture(){
 const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config'),handlers=new Map<number,any>(),packets:{cmd:number;data:any}[]=[];
 const account=repo.findOrCreateAccount({account:'country-road',zoneId:1});
 const player=new Player(repo,repo.createRole({accountId:account.id,zoneId:1,name:'country-road',lev:200,career:0,sex:1,realm:0,gold:1000}));
 player.set('hero',{heroes:[105010,205010,305010,405010].map((base,i)=>createHero(base,i+1,600,12)),next_id:5,max_num:100,buy_count:0});
 player.set('formation',{pos:{'1':3},bySign:{'16':{'4':1},'17':{'3':2},'18':{'2':3},'19':{'5':4}}});
 const world:any={deps:{...WORLD_DEPS(data),repo},now:()=>Date.parse('2026-10-25T04:00:00Z')/1000,log:{info(){},warn(){},error(){}},getOnline(){return undefined;},invalidateRank(){}};
 const session:any={player,world,send(cmd:number,value:any){packets.push({cmd,data:structuredClone(value)});}};
 const daily=new DailyTaskModule();for(const m of [new DungeonModule(),new FormationModule(),new HelpModule(),daily])m.register({on:(cmd,h)=>{assert.equal(handlers.has(cmd),false);handlers.set(cmd,h);}});
 daily.onEnter({world,session}as any);getDungeonSave(player,world.now());addByLabel(player,'gold',1000);getBag(player);getHelpSave(player);assert.equal(player.flush(true),true);
 const call=(cmd:number,args={})=>{packets.length=0;handlers.get(cmd)({cmd,data:args,world,session});};
 const last=(cmd:number)=>packets.findLast(p=>p.cmd===cmd)?.data;
 const reload=()=>new Player(repo,repo.getRole(player.rid)!);
 const state=(p=player)=>structuredClone({dungeon:getDungeonSave(p),wallet:getWallet(p),bag:getBag(p),formation:getFormation(p),help:getHelpSave(p),daily:getDailyTaskSave(p)});
 const donor=(base=105060,lev=600,star=12)=>{
  const a=repo.findOrCreateAccount({account:'country-donor'+base,zoneId:1});
  const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'donor',lev:200,career:0,sex:1,realm:0,gold:0}));
  p.set('hero',{heroes:[createHero(base,1,lev,star)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{'1':1}});
  getHelpSave(p).dispatched['3']=[1];p.markDirty('help');p.flush(true);
  const raw=JSON.parse(repo.getGlobal(friendStateKey(1))||'{"day":"2026-10-25","users":{}}');
  raw.users[player.rid]??={friends:[],blocked:[],requests:[],given:[],accepted:[],inbox:[],signature:''};raw.users[player.rid].friends.push(p.rid);
  raw.users[p.rid]={friends:[player.rid],blocked:[],requests:[],given:[],accepted:[],inbox:[],signature:''};repo.setGlobal(friendStateKey(1),JSON.stringify(raw));
  call(14022,{type:3,role_id:p.rid});assert.equal(last(14022).res,1);return p;
 };
 return {db,repo,data,world,player,call,last,state,reload,donor};
}

test('11020 accepts actual country roads, uses all four separate national formations and real configured enemies',()=>{
 const f=fixture();try{
  for(const [id,hero,pos]of [[1080001,1,4],[1090001,2,3],[1100001,3,2],[1110001,4,5]]){
   f.call(11020,{id});assert.equal(f.last(11001).res,1);assert.equal(f.last(11099),undefined);
   const b=f.last(14002);assert.equal(b.result,1);assert.deepEqual(b.role_list[0].hero_list.map((h:any)=>[h.id,h.pos]),[[hero,pos]]);
   assert.equal(b.type,25+Math.floor(id/10000)-108);
   assert.equal(b.role_list[1].hero_list.length,6);assert.equal(getDungeonSave(f.player).his[id].count,1);
   const detail=f.last(11004);assert.equal(detail.today_pass,1);assert.equal(detail.pass_limit,9);assert.equal(detail.enter_count,0);
  }
  assert.equal(getByLabel(f.player,'seal_destiny_exp'),44);assert.equal(getByLabel(f.player,'gold'),1000);
  assert.deepEqual(getDungeonSave(f.player).todayPass,{});assert.deepEqual(getFormation(f.player).pos,{'1':3});
  assert.equal(getDailyTaskSave(f.player).tasks['11'],undefined);assert.deepEqual(f.state(f.reload()),f.state());
  f.call(11020,{id:1071001});assert.equal(f.last(11099).res,0);assert.equal(f.last(14002),undefined);
 }finally{f.db.close();}
});

test('each country permits ten new clears and keeps its two sweep attempts separate; repeats and skips cannot farm',()=>{
 const f=fixture();try{
  f.call(11020,{id:1080002});assert.equal(f.last(11099).res,0);
  for(let i=1;i<=10;i++){f.call(11020,{id:1080000+i});assert.equal(f.last(14002).result,1);}
  f.call(11004,{type:8});assert.equal(f.last(11004).today_pass,10);assert.equal(f.last(11004).pass_limit,0);assert.equal(f.last(11004).enter_count,0);
  const before=f.state();for(const id of [1080010,1080011]){f.call(11020,{id});assert.equal(f.last(11099).res,0);assert.equal(f.last(14002),undefined);assert.deepEqual(f.state(),before);}
  for(let i=1;i<=2;i++){f.call(11005,{dungeon_id:1080010});assert.equal(f.last(11005).res,1);assert.equal(f.last(11004).enter_count,i);assert.equal(f.last(11004).today_pass,10);}
  const after=f.state();f.call(11005,{dungeon_id:1080010});assert.equal(f.last(11005).res,0);assert.deepEqual(f.state(),after);
  f.call(11007,{dungeon_type:8,dungeon_id:1080010,type:2});assert.equal(f.last(11007).res,1);assert.equal(getByLabel(f.player,'gold'),970);
  f.call(11005,{dungeon_id:1080010});assert.equal(f.last(11005).res,1);assert.equal(f.last(11004).enter_count,3);assert.equal(f.last(11004).pass_limit,0);
  f.call(11020,{id:1080011});assert.equal(f.last(11099).res,0);
  f.call(11020,{id:1090001});assert.equal(f.last(14002).result,1);assert.equal(f.last(11004).pass_limit,9);assert.equal(getByLabel(f.player,'gold'),970);
 }finally{f.db.close();}
});

test('wrong national formation, duplicates and empty team are rejected; true defeats remain retryable with no clear quota or rewards',()=>{
 const f=fixture();try{
  for(const pos of [{},{'1':2},{'1':1,'2':1}]){
   getFormation(f.player).bySign!['16']=pos;const before=f.state();f.call(11020,{id:1080001});assert.equal(f.last(11099).res,0);assert.equal(f.last(14002),undefined);assert.deepEqual(f.state(),before);
  }
  getFormation(f.player).bySign!['16']={'4':1};getHeroes(f.player).heroes[0].lev=1;getHeroes(f.player).heroes[0].star=1;
  f.player.markDirty('hero');f.player.markDirty('formation');f.player.flush(true);
  const before=getByLabel(f.player,'seal_destiny_exp');
  for(let i=0;i<2;i++){f.call(11020,{id:1080001});assert.equal(f.last(11001).res,1);const b=f.last(14002);assert.equal(b.result,0);assert.equal(b.role_list[1].hero_list.length,6);assert.equal(f.last(11004).pass_limit,10);assert.equal(f.last(11004).today_pass,0);}
  assert.equal(getDungeonSave(f.player).his['1080001'],undefined);assert.deepEqual(getDungeonSave(f.player).todayPass,{});
  assert.equal(getByLabel(f.player,'seal_destiny_exp'),before);assert.equal(getByLabel(f.player,'gold'),1000);assert.deepEqual(f.state(f.reload()),f.state());
 }finally{f.db.close();}
});

test('Shanghai midnight resets only daily clear/sweep quota, clock rollback cannot give more; weekly closed country rejects all entries',()=>{
 const f=fixture();try{
  f.call(11020,{id:1080001});assert.equal(f.last(14002).result,1);
  f.call(11005,{dungeon_id:1080001});assert.equal(f.last(11005).res,1);
  f.world.now=()=>Date.parse('2026-10-25T16:00:00Z')/1000; // Monday: Shu/Wu open, Wei closed.
  f.call(11004,{type:8});assert.equal(f.last(11004).today_pass,0);assert.equal(f.last(11004).enter_count,0);assert.equal(f.last(11004).pass_limit,10);assert.equal(f.last(11004).his_list.length,1);
  for(const [cmd,p]of [[11020,{id:1080002}],[11005,{dungeon_id:1080001}]]){f.call(cmd as number,p);assert.equal(f.last(cmd===11020?11099:11005).res,0);}
  f.call(11021);assert.equal(f.last(11021).dungeon_list.find((x:any)=>x.type===8).is_open,0);
  f.world.now=()=>Date.parse('2026-10-25T04:00:00Z')/1000;f.call(11004,{type:8});assert.equal(getDungeonSave(f.player).day,'2026-10-26');assert.equal(f.last(11004).today_pass,0);
 }finally{f.db.close();}
});

test('country support uses a distinct snapshot, enforces same country and slot, records daily use and sends one donor mail',()=>{
 const f=fixture();try{
  const donor=f.donor(),original=structuredClone(getHeroes(f.player));
  for(const pos of [4,0,7]){f.call(11020,{id:1080001,assist_role_id:donor.rid,assist_pos:pos});assert.equal(f.last(11099).res,0);assert.equal(getHelpSave(f.player).usage?.used['3'],undefined);}
  f.call(11020,{id:1080001,assist_role_id:donor.rid,assist_pos:6});assert.equal(f.last(11001).res,1);
  const b=f.last(14002);assert.equal(b.result,1);assert.deepEqual(b.role_list[0].hero_list.map((h:any)=>[h.id,h.pos]),[[1,4],[2147483647,6]]);
  assert.equal(getHelpSave(f.player).usage!.used['3'].length,1);assert.deepEqual(getHeroes(f.player),original);
  assert.equal(f.db.get<any>('SELECT COUNT(*) n FROM mail WHERE rid=?',donor.rid)!.n,1);
  const another=f.donor(103010);f.call(11020,{id:1080002,assist_role_id:another.rid,assist_pos:6});assert.equal(f.last(11099).res,0);assert.match(f.last(11099).msg,/次数/);
  f.call(11020,{id:1080002});assert.equal(f.last(14002).result,1);assert.deepEqual(f.state(f.reload()),f.state());
 }finally{f.db.close();}
 const g=fixture();try{const wrong=g.donor(201010);g.call(11020,{id:1080001,assist_role_id:wrong.rid,assist_pos:6});assert.equal(g.last(11099).res,0);assert.match(g.last(11099).msg,/本国/);}finally{g.db.close();}
});

test('country battle settlement rolls back rewards, history, replay, support usage and donor mail on partial SQLite failure',()=>{
 const f=fixture();try{
  const donor=f.donor(),before=f.state(),save=f.repo.saveModule.bind(f.repo);let writes=0;
  f.repo.saveModule=(rid,key,value)=>{save(rid,key,value);if(++writes===2)throw Error('partial country write');};
  f.call(11020,{id:1080001,assist_role_id:donor.rid,assist_pos:6});assert.equal(writes,2);assert.equal(f.last(11099).res,0);assert.equal(f.last(14002),undefined);assert.equal(f.last(17021),undefined);
  assert.deepEqual(f.state(),before);assert.deepEqual(f.state(f.reload()),before);
  assert.equal(f.db.get<any>('SELECT COUNT(*) n FROM battle_record')!.n,0);assert.equal(f.db.get<any>('SELECT COUNT(*) n FROM mail')!.n,0);
  f.repo.saveModule=save;f.call(11020,{id:1080001,assist_role_id:donor.rid,assist_pos:6});assert.equal(f.last(14002).result,1);assert.deepEqual(f.state(f.reload()),f.state());
 }finally{f.db.close();}
});

test('country support enforces the configured 120% power limit and consumes its one daily use even in defeat',()=>{
 const f=fixture();try{
  const donor=f.donor();getHeroes(f.player).heroes.forEach(h=>{h.lev=1;h.star=1;});f.player.markDirty('hero');f.player.flush(true);
  const before=f.state();f.call(11020,{id:1080001,assist_role_id:donor.rid,assist_pos:6});assert.equal(f.last(11099).res,0);assert.match(f.last(11099).msg,/战力/);assert.deepEqual(f.state(),before);
 }finally{f.db.close();}
 const g=fixture();try{
  g.donor(101010,1,1);getHeroes(g.player).heroes.forEach(h=>{h.lev=1;h.star=1;});getHeroes(g.player).heroes[0].base_id=105010;g.player.markDirty('hero');g.player.flush(true);
  const donorId=getHelpSave(g.player).selectedRoles!['3'][0];
  g.call(11020,{id:1080001,assist_role_id:donorId,assist_pos:6});assert.equal(g.last(11001)?.res,1,JSON.stringify(g.last(11099)));assert.equal(g.last(14002).result,0);
  assert.equal(getHelpSave(g.player).usage!.used['3'].length,1);assert.deepEqual(getDungeonSave(g.player).his,{});assert.deepEqual(getDungeonSave(g.player).todayPass,{});
  assert.equal(g.repo.listMails(donorId).length,1);assert.deepEqual(g.state(g.reload()),g.state());
  g.call(11020,{id:1080001,assist_role_id:donorId,assist_pos:6});assert.equal(g.last(11099).res,0);assert.equal(g.last(14002),undefined);
  g.call(11020,{id:1080001});assert.equal(g.last(14002).result,0);assert.equal(g.last(11004).pass_limit,10);
 }finally{g.db.close();}
});
