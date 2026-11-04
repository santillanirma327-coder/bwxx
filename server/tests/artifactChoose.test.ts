import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {World} from '../src/game/world.ts';
import {GameData} from '../src/data/configLoader.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {ArtifactChooseModule} from '../src/game/modules/activity/artifactChoose.ts';
import {DrawStatisticsModule} from '../src/game/modules/drawStatistics.ts';
import {ActivityCommonModule,getActivitySave} from '../src/game/modules/activity/common.ts';
import {artifactChooseTerm,artifactChooseSave,artifactChooseState,artifactChooseRoll,artifactChooseChoices,artifactChoosePool} from '../src/game/services/artifactChoose.ts';
import {artifactCountOf} from '../src/game/modules/artifact.ts';
import {addByLabel,getWallet,getByLabel} from '../src/game/services/wallet.ts';
import {addItem,countItem,getBag} from '../src/game/services/item.ts';
import {encode,ByteWriter} from '../src/net/codec.ts';
const schemas=JSON.parse(readFileSync('data/protocol/recv.json','utf8'));
function fixture(){
 const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config'),world=new World({...WORLD_DEPS(data),repo} as any);
 world.deps.config.openTime=0;let now=Date.parse('2026-10-23T12:00:00+08:00')/1000;world.now=()=>now;
 const a=repo.findOrCreateAccount({account:'chosen-artifact-test',zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'Chosen',lev:200,career:0,sex:1,realm:0,gold:0}));
 const packets:any[]=[],handlers=new Map<number,any>(),session:any={player:p,world,send:(cmd:number,value:any)=>packets.push({cmd,data:structuredClone(value)})};world.onlineByRid.set(p.rid,session);
 for(const m of [new ArtifactChooseModule(),new ActivityCommonModule(),new DrawStatisticsModule()])m.register({on:(cmd,h)=>handlers.set(cmd,h)});
 addByLabel(p,'gold',10000);getBag(p);artifactChooseSave(p,data);getActivitySave(p);p.flush(true);
 const call=(cmd:number,args={})=>{packets.length=0;handlers.get(cmd)({cmd,data:args,session,world});for(const r of packets)if(schemas[r.cmd])encode(schemas[r.cmd],r.data,new ByteWriter(),{fillDefaults:false});return packets.findLast(r=>r.cmd===cmd)?.data;};
 const state=(v=p)=>structuredClone({wallet:getWallet(v),bag:getBag(v),save:artifactChooseSave(v,data),activity:getActivitySave(v),artifact:repo.loadModule(v.rid,'artifact',{})});
 return{db,repo,data,world,p,call,packets,state,at:(iso:string)=>now=Date.parse(iso)/1000,reload:()=>state(new Player(repo,repo.getRole(p.rid)!))};
}
function random<T>(values:number[],action:()=>T):T{const old=Math.random;let n=0;Math.random=()=>values[n++%values.length];try{return action();}finally{Math.random=old;}}

test('chosen artifact5101 directory uses matching original template and query activity ID',()=>{
 const f=fixture();try{const t=artifactChooseTerm(f.world)!;assert.equal(t.id,1059004);assert.equal(t.activityId,5101);assert.equal(t.entrance,1);
  const r=f.call(19380,{activity_id:5101});assert.equal(r.status,1);assert.equal(r.artifact_list.length,4);assert.equal(r.stage_list.length,5);assert.equal(r.artifact_list[0].base_id,13040040);
  assert.equal(f.call(19380,{activity_id:5102}).status,2);f.call(19002);assert.equal(f.packets.find(r=>r.cmd===19002).data.activity_list.find((r:any)=>r.activity_id===5101).status,1);
  f.world.deps.config.openTime=1;assert.equal(artifactChooseTerm(f.world),undefined);f.at('2020-05-29T12:00:00+08:00');assert.equal(artifactChooseTerm(f.world)!.local,false);
 }finally{f.db.close();}
});
test('artifact80 gate and jade160 gate are server-enforced and the available list stays valid',()=>{
 const f=fixture();try{for(const lev of [79,80,159,160]){f.p.row.lev=lev;const r=f.call(19380,{activity_id:5101});assert.equal(r.status,lev<80?2:1);assert.equal(r.artifact_list.length,lev<80?0:lev<160?3:4);
   assert.equal(f.call(19381,{base_id:13040080}).res,lev>=160?1:0);if(lev<80)assert.equal(f.call(19382,{times:1}).res,0);
  }f.p.row.lev=159;assert.equal(f.call(19382,{times:1}).res,0);
 }finally{f.db.close();}
});
test('free/token/gold routes persist exact rewards and notify inventory before result without invented extras',()=>{
 const f=fixture();try{addItem(f.p,1000270,10);const stone=getByLabel(f.p,'knife_stone');
  const r=random([0,0],()=>f.call(19382,{times:1}));assert.equal(r.res,1);assert.equal(r.left_free_times,0);assert.deepEqual(r.item_list,[{base_id:63,quantity:20000}]);
  assert.equal(getByLabel(f.p,'knife_stone')-stone,20000);assert.equal(countItem(f.p,1000270),10);assert.equal(getByLabel(f.p,'gold'),10000);
  const ten=f.call(19382,{times:10});assert.equal(ten.item_list.length,10);assert.equal(countItem(f.p,1000270),0);assert.equal(getByLabel(f.p,'gold'),10000);
  assert.equal(f.call(19382,{times:1}).res,1);assert.equal(getByLabel(f.p,'gold'),9780);assert.equal(f.call(19382,{times:10}).res,1);assert.equal(getByLabel(f.p,'gold'),7780);
  assert.equal(artifactChooseSave(f.p,f.data).total,22);assert.equal(getActivitySave(f.p).consume!.total,2220);
  assert.ok(f.packets.findIndex(r=>r.cmd===17000)<f.packets.findIndex(r=>r.cmd===19382));assert.equal(f.packets.find(r=>r.cmd===19384).data.cur_stage,22);
  assert.deepEqual(f.call(12390).stat_list.find((r:any)=>r.type===15),{type:15,today_num:22,max:1000});assert.deepEqual(f.reload(),f.state());
 }finally{f.db.close();}
});
test('every original template/choice keeps small UP fragments in pity and guarantees selected complete artifact at100',()=>{
 const f=fixture();try{for(const row of f.data.records<any>('activity_data','2').filter(r=>r.type===51)){
  f.at(new Date((row.start_time+3600)*1000).toISOString());const t=artifactChooseTerm(f.world)!;
  for(const c of artifactChooseChoices(f.world,t)){const s=artifactChooseState(f.world,f.p,t);s.selected=c.artifact_id;s.sinceAncient=98;const pool=artifactChoosePool(f.world,t,s.selected),index=pool.groups.findIndex(g=>g.type===1),sum=pool.groups.reduce((n,g)=>n+g.weight,0),offset=pool.groups.slice(0,index).reduce((n,g)=>n+g.weight,0);
   const top=pool.rows.filter(r=>r.type===1),fragmentIndex=top.findIndex(r=>r.item_id===s.selected+1000000),prob=(r:any)=>Number(String(r.prob).replace('%',''));
   const within=(top.slice(0,fragmentIndex).reduce((n,r)=>n+prob(r),0)+0.1)/top.reduce((n,r)=>n+prob(r),0);
   const fragment=random([(offset+1)/sum,within],()=>artifactChooseRoll(f.world,t,s));assert.equal(fragment.base_id,s.selected+1000000);assert.equal(s.sinceAncient,99);
   assert.deepEqual(artifactChooseRoll(f.world,t,s),{base_id:c.artifact_id,num:1});assert.equal(s.sinceAncient,0);
  }
 }}finally{f.db.close();}
});
test('native whole-artifact reward creates owned instance and survives relogin with reset pity',()=>{
 const f=fixture();try{const t=artifactChooseTerm(f.world)!,s=artifactChooseState(f.world,f.p,t);s.total=99;s.sinceAncient=99;f.p.set('artifactChoose',s);
  const r=f.call(19382,{times:1});assert.deepEqual(r.item_list,[{base_id:s.selected,quantity:1}]);assert.equal(r.left_artifact_times,100);assert.equal(artifactCountOf(f.p,s.selected),1);assert.deepEqual(f.reload(),f.state());
 }finally{f.db.close();}
});
test('historical1055004 missing jade whole-item reward stays unavailable instead of advertising impossible pity',()=>{
 const f=fixture();try{f.world.deps.config.openTime=1;const row=f.data.records<any>('activity_data','2').find(r=>r.id===1055004);f.at(new Date((row.start_time+3600)*1000).toISOString());
  const t=artifactChooseTerm(f.world)!;assert.equal(t.id,1055004);assert.equal(artifactChooseChoices(f.world,t).length,3);assert.equal(f.call(19381,{base_id:13040080}).res,0);
 }finally{f.db.close();}
});
test('selection changes pending fragments while preserving100-pity,claimed stages,viewed and cooldown',()=>{
 const f=fixture();try{const t=artifactChooseTerm(f.world)!,s=artifactChooseState(f.world,f.p,t);s.total=99;s.sinceAncient=99;s.freeAt=123;s.claimed=[10];f.p.set('artifactChoose',s);f.call(19385);
  assert.equal(f.call(19381,{base_id:13040060}).res,1);const save=artifactChooseSave(f.p,f.data);assert.equal(save.total,99);assert.equal(save.sinceAncient,99);assert.equal(save.freeAt,123);assert.deepEqual(save.claimed,[10]);assert.equal(save.viewed,true);
  assert.equal(f.packets.find(r=>r.cmd===19384).data.stage_list[1].items[0].base_id,14040060);
  assert.equal(f.call(19383,{stage:30}).res,1);assert.equal(countItem(f.p,14040060),5);f.call(19381,{base_id:13040070});const before=f.state();assert.equal(f.call(19383,{stage:30}).res,0);assert.deepEqual(f.state(),before);
  const r=f.call(19382,{times:1});assert.deepEqual(r.item_list,[{base_id:13040070,quantity:1}]);assert.deepEqual(f.reload(),f.state());
 }finally{f.db.close();}
});
for(const cmd of [19381,19382,19383,19385])test('chosen artifact '+cmd+' partial database failure rolls back all writes and emits no success pushes',()=>{
 const f=fixture();try{f.call(19382,{times:10});const before=f.state(),write=f.repo.saveModule.bind(f.repo),args=cmd===19381?{base_id:13040060}:cmd===19382?{times:10}:cmd===19383?{stage:10}:{};
  f.repo.saveModule=(...a)=>{write(...a);throw Error('injected partial artifact failure');};assert.equal(f.call(cmd,args).res,0);assert.deepEqual(f.state(),before);assert.deepEqual(f.reload(),before);assert.ok(!f.packets.some(r=>[17000,17021,19384,12391].includes(r.cmd)));
  f.repo.saveModule=write;assert.equal(f.call(cmd,args).res,1);
 }finally{f.db.close();}
});
test('malformed draw/choice/stage and insufficient currency never debit,advance or claim',()=>{
 const f=fixture();try{for(const times of [0,2,-1,1.5,11,256])assert.equal(f.call(19382,{times}).res,0);
  assert.equal(f.call(19381,{base_id:13040010}).res,0);assert.equal(f.call(19383,{stage:30}).res,0);f.call(19382,{times:1});addByLabel(f.p,'gold',-10000);addItem(f.p,1000270,9);f.p.flush(true);
  const before=f.state();assert.equal(f.call(19382,{times:10}).res,0);assert.deepEqual(f.state(),before);assert.deepEqual(f.reload(),before);
 }finally{f.db.close();}
});
test('daily count24h cooldown/weekly resets only advance and rollback cannot reopen prior event',()=>{
 const f=fixture();try{const t=artifactChooseTerm(f.world)!,s=artifactChooseState(f.world,f.p,t);s.dailyDay='2026-10-23';s.dailyUsed=999;f.p.set('artifactChoose',s);
  f.call(19382,{times:1});const before=f.state();assert.equal(f.call(19382,{times:1}).res,0);assert.deepEqual(f.state(),before);
  f.at('2026-10-24T00:00:00+08:00');assert.equal(f.call(19380,{activity_id:5101}).left_free_times,0);assert.equal(f.call(19382,{times:10}).res,1);
  f.at('2026-10-23T12:00:00+08:00');assert.equal(f.call(12390).stat_list.find((r:any)=>r.type===15).today_num,10);
  f.at('2026-10-24T12:00:00+08:00');assert.equal(f.call(19380,{activity_id:5101}).left_free_times,1);
  f.at('2026-10-26T12:00:00+08:00');assert.equal(f.call(19380,{activity_id:5101}).cur_stage,0);assert.equal(f.call(19382,{times:1}).res,1);
  f.at('2026-10-23T12:00:00+08:00');assert.equal(f.call(19380,{activity_id:5101}).status,2);for(const cmd of [19381,19382,19383,19385])assert.equal(f.call(cmd,{base_id:13040060,times:1,stage:10}).res,0);
 }finally{f.db.close();}
});
test('chosen artifact gold confirmation delivers5000 forge stones per paid draw while tickets/free do not add bonus',()=>{
 const f=fixture();try{const stone=()=>getByLabel(f.p,'knife_stone');addItem(f.p,1000270,1);const initial=stone();
  random([0,0],()=>f.call(19382,{times:1}));assert.equal(stone()-initial,20000);
  random([0,0],()=>f.call(19382,{times:1}));assert.equal(stone()-initial,40000);
  random([0,0],()=>f.call(19382,{times:1}));assert.equal(stone()-initial,65000);
  random([0,0],()=>f.call(19382,{times:10}));assert.equal(stone()-initial,315000);assert.equal(getByLabel(f.p,'gold'),7780);assert.deepEqual(f.reload(),f.state());
 }finally{f.db.close();}
});
