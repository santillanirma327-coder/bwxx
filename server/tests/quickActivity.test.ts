import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { HangupModule, getHangup } from '../src/game/modules/hangup.ts';
import { QuickActivityModule } from '../src/game/modules/activity/quick.ts';
import { ActivityCommonModule } from '../src/game/modules/activity/common.ts';
import { RankModule } from '../src/game/modules/rank.ts';
import { MailModule } from '../src/game/modules/mail.ts';
import { addByLabel,getByLabel } from '../src/game/services/wallet.ts';
import { countItem } from '../src/game/services/item.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { quickTerm,quickSave,quickSeason,settleQuickActivity,recordQuickBattle } from '../src/game/services/quickActivity.ts';
import { encode,ByteWriter } from '../src/net/codec.ts';
const data=new GameData('data/config'),schema=JSON.parse(readFileSync('data/protocol/recv.json','utf8'));
function fixture(){
 const db=new Db(':memory:'),repo=new Repo(db),world=new World({...WORLD_DEPS(data),repo} as any);
 world.deps.config.openTime=0;let now=Date.parse('2026-10-23T12:00:00+08:00')/1000;world.now=()=>now;
 const players:Player[]=[],packets:any[]=[],handlers=new Map<number,any>();
 for(let i=0;i<2;i++){const a=repo.findOrCreateAccount({account:'quick'+i,zoneId:1});const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'Quick'+i,lev:200,career:0,sex:1,realm:0,gold:0}));addByLabel(p,'gold',10000);p.flush(true);players.push(p);}
 const session:any={player:players[0],world,send:(cmd:number,payload:any)=>packets.push({cmd,data:structuredClone(payload)})};world.onlineByRid.set(players[0].rid,session);
 for(const m of [new HangupModule(),new QuickActivityModule(),new ActivityCommonModule(),new RankModule(),new MailModule()])m.register({on:(cmd,h)=>handlers.set(cmd,h)});
 const call=(cmd:number,args={})=>{packets.length=0;handlers.get(cmd)({cmd,data:args,world,session,reply:session.send});for(const p of packets)if(schema[p.cmd])encode(schema[p.cmd],p.data,new ByteWriter(),{fillDefaults:false});};
 const last=(cmd:number)=>packets.findLast(p=>p.cmd===cmd)?.data;
 const at=(iso:string)=>{now=Date.parse(iso)/1000;};
 const mails=()=>players.flatMap(p=>repo.listMails(p.rid));
 const state=()=>structuredClone({roles:db.all('SELECT * FROM role ORDER BY rid'),modules:db.all('SELECT * FROM role_module ORDER BY rid,module'),
  globals:db.all('SELECT * FROM global_kv ORDER BY k'),dirty:players.map(player=>player.dirtyCount)});
 return{db,repo,world,players,session,call,last,at,mails,state};
}
test('quick activity uses immutable local week and actual configured open-day schedule, never sliding on query',()=>{
 const f=fixture();try{
  const term=quickTerm(f.world)!;assert.equal(new Date(term.start*1000).toISOString(),'2026-10-18T16:00:00.000Z');
  f.at('2026-10-24T12:00:00+08:00');assert.deepEqual(quickTerm(f.world),term);
  f.world.deps.config.openTime=Date.parse('2026-10-17T00:00:00+08:00')/1000;
  f.at('2026-10-23T23:59:59+08:00');assert.equal(quickTerm(f.world),undefined);
  f.at('2026-10-24T00:00:00+08:00');const real=quickTerm(f.world)!;assert.equal(real.id,1001007);assert.equal(real.local,false);
  assert.equal(real.start,Date.parse('2026-10-24T00:00:00+08:00')/1000);assert.equal(real.end,Date.parse('2026-10-30T23:59:59+08:00')/1000);
  f.call(19002);assert.equal(f.last(19002).activity_list.find((a:any)=>a.activity_id===1301).status,1);
 }finally{f.db.close();}
});
test('real free/paid quick battles increment event beyond capped daily task and reward previews match configured fragments',()=>{
 const f=fixture();try{
  for(let n=1;n<=4;n++){f.call(14105);assert.equal(f.last(14105).res,1);assert.equal(quickSave(f.players[0]).times,n);}
  assert.equal(getByLabel(f.players[0],'gold'),9790);f.call(19043,{activity_id:1301});
  const r=f.last(19043);assert.equal(r.times,4);assert.deepEqual(r.list.slice(0,3).map((r:any)=>r.status),[1,1,0]);
  assert.deepEqual(r.list[0].items,[{base_id:105110,quantity:5},{base_id:1000100,quantity:1},{base_id:13,quantity:50000}]);
  const initial=getByLabel(f.players[0],'hero_exp');for(const times of [1,4]){f.call(19045,{activity_id:1301,times});assert.equal(f.last(19045).res,1);}
  assert.equal(countItem(f.players[0],105110),10);assert.equal(countItem(f.players[0],1000100),2);assert.equal(getByLabel(f.players[0],'hero_exp'),initial+100000);
  f.call(19045,{activity_id:1301,times:4});assert.equal(f.last(19045).res,0);assert.equal(countItem(f.players[0],105110),10);
  for(const times of [8,-1,1.5]){f.call(19045,{activity_id:1301,times});assert.equal(f.last(19045).res,0);}
  f.call(19045,{activity_id:999,times:1});assert.equal(f.last(19045).res,0);
  assert.deepEqual(quickSave(new Player(f.repo,f.repo.getRole(f.players[0].rid)!)),quickSave(f.players[0]));
 }finally{f.db.close();}
});
test('quick battle failure rolls back count, gold, resources, season scores and usage; retry increments once',()=>{
 const f=fixture();try{
  f.call(14105);const before=f.repo.getGlobal('quickActivity:season:1'),gold=getByLabel(f.players[0],'gold');
  const write=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...a)=>{write(...a);throw Error('injected quick save');};
  f.call(14105);assert.equal(f.last(14105).res,0);assert.equal(getByLabel(f.players[0],'gold'),gold);assert.equal(quickSave(f.players[0]).times,1);assert.equal(f.repo.getGlobal('quickActivity:season:1'),before);
  f.repo.saveModule=write;f.call(14105);assert.equal(f.last(14105).res,1);assert.equal(quickSave(f.players[0]).times,2);
 }finally{f.db.close();}
});
test('quick activity claim reward and marker roll back on partial persistence and reject insufficient totals',()=>{
 const f=fixture();try{
  f.call(14105);const write=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...a)=>{write(...a);throw Error('injected claim');};
  f.call(19045,{activity_id:1301,times:1});assert.equal(f.last(19045).res,0);assert.equal(countItem(f.players[0],105110),0);assert.deepEqual(quickSave(f.players[0]).claimed,[]);
  f.repo.saveModule=write;f.call(19045,{activity_id:1301,times:1});assert.equal(f.last(19045).res,1);assert.equal(countItem(f.players[0],105110),5);
 }finally{f.db.close();}
});
test('quick real ranking includes offline participants, excludes spectators and resets only for next season',()=>{
 const f=fixture();try{
  f.call(14105);f.session.player=f.players[1];f.call(14105);f.call(14105);f.session.player=f.players[0];
  f.call(15001,{type:10});let r=f.last(15001);assert.equal(r.list.length,2);assert.equal(r.list[0].id,f.players[1].rid);assert.equal(r.list[0].val1,2);assert.equal(r.self_rank,2);
  assert.equal(r.list[0].looks.find((l:any)=>l.key===3).val,10501001);
  f.at('2026-10-26T00:00:00+08:00');settleQuickActivity(f.world);f.call(15001,{type:10});assert.equal(f.last(15001).total,0);
  f.call(14105);assert.equal(quickSave(f.players[0]).times,1);f.call(15001,{type:10});assert.equal(f.last(15001).total,1);
  f.at('2026-10-23T12:00:00+08:00');f.call(14105);assert.equal(quickSave(f.players[0]).times,1);
 }finally{f.db.close();}
});
test('quick rank keeps actual 14105 participation visible when unrelated pending heroes are malformed',()=>{
 const f=fixture();try{
  const player=f.players[0];player.set('hero',{heroes:[createHero(105010,10,40,10)],next_id:11,max_num:100,buy_count:0});player.set('formation',{pos:{1:10}});assert.ok(player.flush(true));
  f.call(14105);assert.equal(f.last(14105).res,1);assert.equal(quickSeason(f.world)!.scores[player.rid],1);
  player.set('hero',{heroes:'damaged',next_id:11,max_num:100,buy_count:0});const before=f.state();
  f.call(15001,{type:10});const rank=f.last(15001);assert.equal(rank.total,1);assert.equal(rank.self_rank,1);assert.equal(rank.self_val1,1);
  assert.equal(rank.list[0].id,player.rid);assert.equal(rank.list[0].val1,1);assert.deepEqual(f.state(),before);assert.equal(player.read<any>('hero').heroes,'damaged');
 }finally{f.db.close();}
});

test('quick rank with no participants returns the exact empty packet without role projections or module SQL',()=>{
 const f=fixture();try{
  const before=f.state(),entries=f.world.rankEntries.bind(f.world),get=f.db.get.bind(f.db),all=f.db.all.bind(f.db);let projections=0,reads=0;
  f.world.rankEntries=((...args:unknown[])=>{projections++;return Reflect.apply(entries,f.world,args);}) as World['rankEntries'];
  f.db.get=((sql:string,...args:unknown[])=>{if(sql.includes('FROM role_module'))reads++;return get(sql,...args);}) as typeof f.db.get;
  f.db.all=((sql:string,...args:unknown[])=>{if(sql.includes('FROM role_module'))reads++;return all(sql,...args);}) as typeof f.db.all;
  f.call(15001,{type:10,page:2,num:3});assert.deepEqual(f.last(15001),{type:10,page:2,num:3,total:0,list:[],self_rank:0,self_val1:0,self_val2:0,self_val3:0,self_val4:0,desc:'',is_worship:1});
  assert.equal(projections,0);assert.equal(reads,0);assert.deepEqual(f.state(),before);
 }finally{f.db.close();}
});

test('quick rank after actual participation reads profile only instead of combat or unrelated progress',()=>{
 const f=fixture();try{
  f.call(14105);assert.equal(f.last(14105).res,1);const player=f.players[0],read=player.read.bind(player),batch=player.readMany.bind(player);
  player.read=((key:string)=>{assert.equal(key,'look');return read(key);}) as Player['read'];
  player.readMany=keys=>{assert.ok(keys.every(key=>key==='look'));return batch(keys);};
  const before=f.state();f.call(15001,{type:10});assert.equal(f.last(15001).total,1);assert.equal(f.last(15001).list[0].id,player.rid);assert.deepEqual(f.state(),before);
 }finally{f.db.close();}
});

test('quick rank preserves the two-hundred entry cap pagination and own score beyond the visible board',()=>{
 const f=fixture();try{
  for(let i=f.players.length;i<205;i++){
   const account=f.repo.findOrCreateAccount({account:'quick-cap-'+i,zoneId:1});
   f.players.push(new Player(f.repo,f.repo.createRole({accountId:account.id,zoneId:1,name:'参与者'+i,lev:200,career:0,sex:1,realm:0,gold:0})));
  }
  for(const player of f.players)player.commitMutation(()=>recordQuickBattle(f.world,player));
  f.world.onlineByRid.delete(f.players[0].rid);f.session.player=f.players.at(-1)!;f.world.onlineByRid.set(f.session.player.rid,f.session);
  const before=f.state();f.call(15001,{type:10,page:2,num:50});const rank=f.last(15001);
  assert.equal(rank.total,200);assert.equal(rank.list.length,50);assert.equal(rank.self_rank,205);assert.equal(rank.self_val1,1);
  assert.deepEqual(rank.list.map((row:any)=>row.id),f.players.slice(50,100).map(player=>player.rid));assert.deepEqual(rank.list.map((row:any)=>row.rank),Array.from({length:50},(_,i)=>i+51));
  f.call(15001,{type:10,page:5,num:50});assert.equal(f.last(15001).total,200);assert.deepEqual(f.last(15001).list,[]);assert.equal(f.last(15001).self_rank,205);assert.deepEqual(f.state(),before);
 }finally{f.db.close();}
});

test('quick Shanghai weekly end mails exact configured tiers including offline and cannot duplicate after clock rollback',()=>{
 const f=fixture();try{
  f.call(14105);f.call(14105);f.session.player=f.players[1];f.call(14105);f.session.player=f.players[0];
  f.at('2026-10-25T23:59:59+08:00');settleQuickActivity(f.world);assert.equal(f.mails().length,0);
  f.at('2026-10-26T00:00:00+08:00');settleQuickActivity(f.world);assert.equal(f.mails().length,2);
  const mail=f.repo.listMails(f.players[0].rid)[0];assert.match(mail.content,/排名第1名/);
  assert.deepEqual(JSON.parse(mail.items).items.map((i:any)=>[i.base_id,i.quantity]),[[1000090,10],[2,1000],[17,4000]]);
  f.call(16004,{id:mail.id});assert.equal(countItem(f.players[0],1000090),10);assert.equal(getByLabel(f.players[0],'strategy'),4000);assert.equal(getByLabel(f.players[0],'gold'),10950);
  settleQuickActivity(f.world);assert.equal(f.mails().length,2);f.at('2026-10-23T12:00:00+08:00');
  f.call(19045,{activity_id:1301,times:1});assert.equal(f.last(19045).res,0);f.call(14105);assert.equal(quickSave(f.players[0]).times,2);settleQuickActivity(f.world);assert.equal(f.mails().length,2);
 }finally{f.db.close();}
});
test('quick season mail batch and settlement marker roll back together, restarting retries only once',()=>{
 const f=fixture();try{
  f.call(14105);f.session.player=f.players[1];f.call(14105);f.session.player=f.players[0];f.at('2026-10-26T00:00:00+08:00');
  const add=f.repo.addMail.bind(f.repo);let n=0;f.repo.addMail=(mail)=>{const id=add(mail);if(++n===2)throw Error('injected mail');return id;};
  assert.throws(()=>settleQuickActivity(f.world),/injected/);assert.equal(f.mails().length,0);assert.equal(quickSeason(f.world)!.settled,false);
  f.repo.addMail=add;const restart=new World({...f.world.deps} as any);restart.now=f.world.now;settleQuickActivity(restart);assert.equal(f.mails().length,2);settleQuickActivity(restart);assert.equal(f.mails().length,2);
 }finally{f.db.close();}
});
test('quick free quota moves forward at midnight and cannot be restored by backward day then returning',()=>{
 const f=fixture();try{
  f.call(14105);assert.equal(f.last(14105).next_cost,50);
  f.at('2026-10-24T00:00:00+08:00');f.call(14105);assert.equal(f.last(14105).next_cost,50);
  f.at('2026-10-23T23:59:59+08:00');f.call(14105);assert.equal(getByLabel(f.players[0],'gold'),9950);assert.equal(getHangup(f.players[0]).fast_day,'2026-10-24');
  f.at('2026-10-24T00:00:00+08:00');f.call(14101);assert.equal(f.last(14101).left_free_count,0);assert.equal(f.last(14101).left_buy_count,19);
 }finally{f.db.close();}
});
