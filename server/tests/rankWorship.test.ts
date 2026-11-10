import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { World } from '../src/game/world.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { RankModule, getWorshipSave } from '../src/game/modules/rank.ts';
import { getByLabel } from '../src/game/services/wallet.ts';
import { getDungeonSave } from '../src/game/services/dungeonState.ts';

const data=new GameData('data/config');
function fixture(real=false){
 const db=new Db(':memory:'),repo=new Repo(db),players:Player[]=[],packets:{cmd:number;data:any}[]=[],handlers=new Map<number,any>();
 for(let i=0;i<4;i++){const zone=i===3?2:1,a=repo.findOrCreateAccount({account:'rank-'+i,zoneId:zone});players.push(new Player(repo,repo.createRole({accountId:a.id,zoneId:zone,name:'Rank'+i,career:0,sex:1,realm:0,lev:100,gold:1000})));}
 const entries=players.map((player,i)=>({player,fc:[100,200,50,9999][i],stage:i+1,arenaPoint:100,runningMan:1,ggzj:1}));
 const world:any=real?new World({...WORLD_DEPS(data),repo} as never):{deps:{...WORLD_DEPS(data),repo},rankEntries:()=>entries,log:{info(){},error(){}},invalidateRank(){}};
 world.now=()=>Date.parse('2026-10-22T15:59:59Z')/1000;
 const session:any={player:players[0],send(cmd:number,value:any){packets.push({cmd,data:structuredClone(value)});}};
 new RankModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
 const call=(cmd:number,args={})=>{packets.length=0;handlers.get(cmd)({cmd,data:args,session,world});};const last=(cmd:number)=>packets.findLast(p=>p.cmd===cmd)?.data;
 const guild=(id:number,members:number[],lev=1)=>{for(const i of members)players[i].updateRole({guild_id:id});repo.saveGuild({id,name:'Guild'+id,lev,exp:0,board:'',banner:'',flagId:1,joinType:0,joinLev:18,leaderId:players[members[0]].rid,createTime:world.now(),members:Object.fromEntries(members.map(i=>[players[i].rid,{rid:players[i].rid}])),applies:[],skills:{},logs:[]});};
 return {db,repo,players,entries,world,session,packets,call,last,guild};
}
test('rank worship needs a populated native worship board and rejects arena, hard tower and forged types',()=>{
 const f=fixture();try{
  const before=getByLabel(f.players[0],'prestige');
  for(const type of [7,25,18,20,-1,2.5,NaN]){f.call(15006,{type});assert.equal(f.last(15006).res,0);}
  f.world.rankEntries=()=>[];for(const type of [2,3,4,5,6]){f.call(15001,{type});assert.equal(f.last(15001).is_worship,1);f.call(15006,{type});assert.equal(f.last(15006).res,0);}
  assert.equal(getByLabel(f.players[0],'prestige'),before);
 }finally{f.db.close();}
});
test('guild rank sums real same-zone members including offline roles and uses guild identity for own rank',()=>{
 const f=fixture();try{
  f.guild(10,[0,1],2);f.guild(11,[2]);f.guild(12,[3]);
  f.call(15001,{type:6,page:1,num:1});const a=f.last(15001);assert.equal(a.total,2);assert.equal(a.list[0].id,10);assert.equal(a.list[0].role_id,f.players[0].rid);assert.equal(a.list[0].val1,300);assert.equal(a.list[0].val2,2);assert.equal(a.list[0].val3,2);assert.equal(a.list[0].val4,21);assert.equal(a.list[0].desc,'Guild10');assert.equal(a.self_rank,1);assert.equal(a.self_val1,300);assert.equal(a.desc,'Guild10');
  f.call(15001,{type:6,page:2,num:1});assert.equal(f.last(15001).list[0].id,11);
  f.call(15006,{type:6});assert.equal(f.last(15006).res,1);assert.equal(getByLabel(f.players[0],'prestige'),50);f.call(15001,{type:6});assert.equal(f.last(15001).is_worship,1);
  // A stale roster cannot keep a departed member's FC or count.
  f.players[1].updateRole({guild_id:0});f.call(15001,{type:6});assert.equal(f.last(15001).list[0].val1,100);assert.equal(f.last(15001).list[0].val3,1);
 }finally{f.db.close();}
});
test('rank worship is independent per board, resets at Shanghai midnight, and cannot reset on backward clock',()=>{
 const f=fixture();try{
  f.call(15006,{type:2});assert.equal(f.last(15006).res,1);assert.ok(f.last(17021));
  f.world.now=()=>Date.parse('2026-10-22T16:00:00Z')/1000;f.call(15006,{type:2});assert.equal(f.last(15006).res,1);
  f.world.now=()=>Date.parse('2026-10-22T15:59:59Z')/1000;f.call(15001,{type:2});assert.equal(f.last(15001).is_worship,1);f.call(15006,{type:2});assert.equal(f.last(15006).res,0);
  f.call(15006,{type:3});assert.equal(f.last(15006).res,1);assert.equal(getByLabel(f.players[0],'prestige'),150);assert.equal(getWorshipSave(f.players[0]).day,'2026-10-23');
  const reloaded=new Player(f.repo,f.repo.getRole(f.players[0].rid)!);assert.deepEqual(getWorshipSave(reloaded),getWorshipSave(f.players[0]));
 }finally{f.db.close();}
});

test('four country rankings read their own persistent clears, include offline roles and exclude zero/other-zone histories',()=>{
 const f=fixture(true);try{
  const cleared=(index:number,id:number,count=1)=>{const p=f.players[index];getDungeonSave(p).his[id]={dungeon_id:id,count,first_time:1,is_pass_award:1};p.markDirty('dungeon');p.flush(true);};
  cleared(0,1080001,5);cleared(0,1090003);cleared(1,1080005);cleared(1,1100002);cleared(2,1011000);cleared(3,1080600);
  for(const e of f.entries)e.player=new Player(f.repo,f.repo.getRole(e.player.rid)!);
  f.call(15001,{type:21});let rank=f.last(15001);assert.equal(rank.total,2);assert.deepEqual(rank.list.map((r:any)=>r.val1),[5,1]);assert.equal(rank.self_rank,2);assert.equal(rank.self_val1,1);assert.equal(rank.is_worship,1);
  f.call(15001,{type:22});rank=f.last(15001);assert.equal(rank.total,1);assert.equal(rank.self_val1,3);
  f.call(15001,{type:23});rank=f.last(15001);assert.equal(rank.total,1);assert.equal(rank.list[0].val1,2);assert.equal(rank.self_rank,0);
  f.call(15001,{type:24});assert.equal(f.last(15001).total,0);
  f.call(15006,{type:21});assert.equal(f.last(15006).res,0);
 }finally{f.world.stop();f.db.close();}
});

test('first worship write-after failure restores absent marker and pending state before a successful retry',()=>{
 const f=fixture();try{
  const p=f.players[0];p.set('pending-proof',{n:7});const dirty=p.dirtyCount;
  const before=f.db.all('SELECT * FROM role_module ORDER BY rid,module'),save=f.repo.saveModule.bind(f.repo);
  f.repo.saveModule=(...args)=>{save(...args);if(args[1]==='wallet')throw Error('write-after worship failure');};
  f.call(15006,{type:2});assert.equal(f.last(15006).res,0);assert.equal(f.last(17021),undefined);
  assert.equal(p.read('rankWorship'),undefined);assert.equal(p.read('wallet'),undefined);assert.equal(p.dirtyCount,dirty);
  assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY rid,module'),before);assert.deepEqual(p.read('pending-proof'),{n:7});
  f.repo.saveModule=save;f.call(15006,{type:2});assert.equal(f.last(15006).res,1);assert.equal(getByLabel(p,'prestige'),50);
  assert.deepEqual(new Player(f.repo,f.repo.getRole(p.rid)!).read('rankWorship'),{day:'2026-10-22',types:[2]});
 }finally{f.db.close();}
});

test('worship rejects uint32 prestige overflow without consuming a board or touching pending modules',()=>{
 const f=fixture();try{
  const p=f.players[0];p.set('wallet',{res:{'-46':0xffffffff-49}});p.flush(true);p.set('pending-proof',{n:8});
  const dirty=p.dirtyCount,before=f.db.all('SELECT * FROM role_module ORDER BY rid,module');
  f.call(15006,{type:2});assert.equal(f.last(15006).res,0);assert.equal(f.last(17021),undefined);assert.equal(p.read('rankWorship'),undefined);
  assert.equal(getByLabel(p,'prestige'),0xffffffff-49);assert.equal(p.dirtyCount,dirty);assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY rid,module'),before);
 }finally{f.db.close();}
});

test('worship accepts the exact uint32 ceiling then rejects another board without losing its eligibility',()=>{
 const f=fixture();try{
  const p=f.players[0];p.set('wallet',{res:{'-46':0xffffffff-50}});p.flush(true);
  f.call(15006,{type:2});assert.equal(f.last(15006).res,1);assert.equal(getByLabel(p,'prestige'),0xffffffff);
  assert.equal(getByLabel(new Player(f.repo,f.repo.getRole(p.rid)!),'prestige'),0xffffffff);
  f.call(15006,{type:3});assert.equal(f.last(15006).res,0);assert.equal(f.last(17021),undefined);assert.deepEqual(getWorshipSave(p).types,[2]);
  f.call(15001,{type:3});assert.equal(f.last(15001).is_worship,0);
 }finally{f.db.close();}
});

test('malformed prestige balances cannot create a successful worship or persistent default marker',()=>{
 for(const value of [-1,1.5,NaN,Infinity,'invalid']){
  const f=fixture();try{
   const p=f.players[0];p.set('wallet',{res:{'-46':value}});const dirty=p.dirtyCount;
   f.call(15006,{type:2});assert.equal(f.last(15006).res,0,String(value));assert.equal(f.last(17021),undefined);assert.equal(p.read('rankWorship'),undefined);assert.equal(p.dirtyCount,dirty);
   assert.equal(f.db.all('SELECT * FROM role_module WHERE rid=?',p.rid).length,0);
  }finally{f.db.close();}
 }
});
