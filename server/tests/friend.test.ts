import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { FriendModule, friendStateKey, FRIEND_ACCEPT_LIMIT, FRIEND_GIFT_POINTS } from '../src/game/modules/friend.ts';
import { DailyTaskModule, getDailyTaskSave } from '../src/game/modules/dailyTask.ts';
import { AchieveModule } from '../src/game/modules/achieve.ts';
import { costRes, getRes, getWallet } from '../src/game/services/wallet.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

function fixture(count = 3) {
  const db = new Db(':memory:'), repo = new Repo(db), data = new GameData('data/config');
  const handlers = new Map<number,any>(), packets: { rid:number; cmd:number; data:any }[] = [];
  const sessions: any[] = [];
  const world: any = { deps: { ...WORLD_DEPS(data),repo }, now: () => Date.parse('2026-10-22T15:59:59Z')/1000,
    log:{info(){},warn(){},error(){}},getOnline:(rid:number)=>sessions.find(s=>s.player.rid===rid) };
  const daily = new DailyTaskModule(); daily.register({on(){}});
  for(let i=0;i<count;i++) {
    const account=repo.findOrCreateAccount({account:'friend-'+i,zoneId:1});
    const player=new Player(repo,repo.createRole({accountId:account.id,zoneId:1,name:'Friend'+i,lev:100,career:0,sex:1,realm:0,gold:0}));
    const session:any={player,world,send(cmd:number,value:any){packets.push({rid:player.rid,cmd,data:structuredClone(value)});}};
    sessions.push(session); getWallet(player); daily.onEnter({world,session} as any); player.flush(true);
  }
  new FriendModule().register({on:(cmd,handler)=>handlers.set(cmd,handler)});
  new AchieveModule().register({on:(cmd,handler)=>handlers.set(cmd,handler)});
  const call=(i:number,cmd:number,args={})=>{packets.length=0;handlers.get(cmd)({world,session:sessions[i],cmd,data:args});};
  const last=(i:number,cmd:number)=>packets.findLast(p=>p.rid===sessions[i].player.rid&&p.cmd===cmd)?.data;
  const id=(i:number)=>sessions[i].player.rid;
  const state=()=>JSON.parse(repo.getGlobal(friendStateKey(1))!);
  const connect=(a:number,b:number)=>{call(a,11804,{id:id(b)});assert.equal(last(a,11804).res,1);call(b,11805,{id:id(a),flag:1});};
  const snapshot=()=>structuredClone({state:state(),players:sessions.map(s=>({wallet:getWallet(s.player),daily:getDailyTaskSave(s.player)}))});
  return {db,repo,world,sessions,call,last,id,state,connect,snapshot,packets};
}

test('friend requests need consent, become symmetric, persist, and cannot target self or another zone',()=>{
  const f=fixture();try{
    f.call(0,11805,{id:f.id(1),flag:1});assert.deepEqual(f.state().users[f.id(0)].friends,[]);
    f.call(0,11804,{id:f.id(0)});assert.equal(f.last(0,11804).res,0);
    f.call(0,11804,{id:f.id(1),zone_id:2});assert.equal(f.last(0,11804).res,0);
    f.call(0,11804,{id:f.id(1)});assert.equal(f.last(0,11804).res,1);assert.equal(f.last(1,11809).id,f.id(0));
    f.call(1,11811);assert.equal(f.last(1,11811).friend_request[0].id,f.id(0));
    f.call(1,11805,{id:f.id(0),flag:1});assert.deepEqual(f.state().users[f.id(0)].friends,[f.id(1)]);
    assert.deepEqual(f.state().users[f.id(1)].friends,[f.id(0)]);
    f.call(0,11801);assert.equal(f.last(0,11801).list[0].name,'Friend1');assert.equal(f.last(0,11801).list[0].type,0);
    f.call(0,11804,{id:f.id(1)});assert.equal(f.last(0,11804).res,0);
    f.call(1,11811);assert.deepEqual(f.last(1,11811).friend_request,[]);
  }finally{f.db.close();}
});

test('friend one-key gift/claim statuses and exact friendship currency survive offline gifting and relog',()=>{
  const f=fixture();try{
    f.connect(0,1);f.connect(0,2);
    f.call(0,11812,{ids:[{id:f.id(1)},{id:f.id(2)}]});assert.equal(f.last(0,11812).res,1);assert.equal(f.last(0,11812).energy_give_count,2);
    assert.equal(f.last(1,11814).id,f.id(0));assert.equal(getDailyTaskSave(f.sessions[0].player).tasks['2'].progress,2);
    f.call(1,11801);assert.equal(f.last(1,11801).list[0].energy_accept_status,2);
    f.call(1,11813,{ids:[{id:f.id(0)}]});assert.equal(f.last(1,11813).res,1);
    assert.equal(getRes(f.sessions[1].player,RES_ATTR.energy),FRIEND_GIFT_POINTS);
    const reloaded=new Player(f.repo,f.repo.getRole(f.id(1))!);assert.equal(getRes(reloaded,RES_ATTR.energy),FRIEND_GIFT_POINTS);
    f.call(1,11801);assert.equal(f.last(1,11801).list[0].energy_accept_status,1);
    const before=f.snapshot();f.call(1,11813,{ids:[{id:f.id(0)}]});assert.equal(f.last(1,11813).res,0);assert.deepEqual(f.snapshot(),before);
    f.call(0,11812,{ids:[{id:f.id(1)}]});assert.equal(f.last(0,11812).res,0);assert.deepEqual(f.snapshot(),before);
    f.world.getOnline=(rid:number)=>rid===f.id(2)?undefined:f.sessions.find(s=>s.player.rid===rid);
    f.connect(1,2);f.call(1,11812,{ids:[{id:f.id(2)}]});assert.equal(f.last(1,11812).res,1);
    f.call(2,11801);assert.equal(f.last(2,11801).list.find((r:any)=>r.id===f.id(1)).energy_accept_status,2);
    f.call(2,11813,{ids:[{id:f.id(1)}]});assert.equal(f.last(2,11813).res,1);
    f.call(1,11812,{ids:[{id:f.id(0)}]});assert.equal(f.last(1,11812).res,1);
    f.call(0,11813,{ids:[{id:f.id(1)}]});assert.equal(f.last(0,11813).res,1);
  }finally{f.db.close();}
});

for(const cmd of [11812,11813])test(`friend ${cmd} rejects forged, nonfriend and duplicate ids atomically`,()=>{
  const f=fixture();try{
    f.connect(0,1);f.call(1,11812,{ids:[{id:f.id(0)}]});const before=f.snapshot();
    for(const ids of [[f.id(1),f.id(1)],[f.id(0)],[f.id(2)],[f.id(1),f.id(2)],[NaN],[]]) {
      f.call(0,cmd,{ids:ids.map(id=>({id}))});assert.equal(f.last(0,cmd).res,0);assert.deepEqual(f.snapshot(),before);
    }
  }finally{f.db.close();}
});

for(const cmd of [11804,11805,11812,11813])test(`friend ${cmd} rolls back graph and currency on SQLite failure without notifying peers`,()=>{
  const f=fixture();try{
    if(cmd===11805)f.call(1,11804,{id:f.id(0)});
    else if(cmd!==11804){f.connect(0,1);if(cmd===11813)f.call(1,11812,{ids:[{id:f.id(0)}]});}
    else f.repo.setGlobal(friendStateKey(1),JSON.stringify({day:'2026-10-22',users:{}}));
    const before=f.snapshot(),original=f.repo.setGlobal.bind(f.repo);
    f.repo.setGlobal=(...args)=>{original(...args);throw Error('injected graph persistence failure');};
    const args=cmd===11812||cmd===11813?{ids:[{id:f.id(1)}]}:{id:f.id(1),flag:1};
    f.call(0,cmd,args);
    assert.equal(f.packets.some(p=>p.rid!==f.id(0)),false);assert.equal(f.packets.some(p=>p.cmd===12011||p.cmd===30502),false);
    assert.deepEqual(f.snapshot(),before);
    assert.equal(getRes(new Player(f.repo,f.repo.getRole(f.id(0))!),RES_ATTR.energy),getRes(f.sessions[0].player,RES_ATTR.energy));
    f.repo.setGlobal=original;f.call(0,cmd,args);
    if(cmd!==11805)assert.equal(f.last(0,cmd).res,1);else assert.deepEqual(f.state().users[f.id(0)].friends,[f.id(1)]);
  }finally{f.db.close();}
});

test('friend claim rolls graph back if wallet save fails after graph write; retry grants once',()=>{
  const f=fixture();try{
    f.connect(0,1);f.call(1,11812,{ids:[{id:f.id(0)}]});const before=f.snapshot();
    const original=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...args)=>{original(...args);throw Error('wallet partial save');};
    f.call(0,11813,{ids:[{id:f.id(1)}]});assert.equal(f.last(0,11813).res,0);assert.deepEqual(f.snapshot(),before);
    f.repo.saveModule=original;f.call(0,11813,{ids:[{id:f.id(1)}]});assert.equal(f.last(0,11813).res,1);
    assert.equal(getRes(f.sessions[0].player,RES_ATTR.energy),FRIEND_GIFT_POINTS);
  }finally{f.db.close();}
});

test('friend daily Shanghai rollover expires old gifts and never grants quota twice on clock rollback',()=>{
  const f=fixture();try{
    f.connect(0,1);f.call(0,11812,{ids:[{id:f.id(1)}]});
    f.world.now=()=>Date.parse('2026-10-22T16:00:00Z')/1000;f.call(1,11801);
    assert.equal(f.last(1,11801).list[0].energy_accept_status,0);assert.equal(f.state().day,'2026-10-23');
    f.call(0,11812,{ids:[{id:f.id(1)}]});assert.equal(f.last(0,11812).res,1);
    f.world.now=()=>Date.parse('2026-10-22T15:59:59Z')/1000;f.call(0,11812,{ids:[{id:f.id(1)}]});assert.equal(f.last(0,11812).res,0);
    assert.equal(f.state().day,'2026-10-23');
  }finally{f.db.close();}
});

test('friend delete/readd cannot farm gifts; blocking severs both sides and prevents new requests',()=>{
  const f=fixture();try{
    f.connect(0,1);f.call(0,11812,{ids:[{id:f.id(1)}]});
    f.call(0,11807,{id:f.id(1)});assert.equal(f.last(0,11807).flag,1);assert.deepEqual(f.state().users[f.id(1)].friends,[]);
    f.connect(0,1);f.call(0,11812,{ids:[{id:f.id(1)}]});assert.equal(f.last(0,11812).res,0);
    f.call(0,11806,{id:f.id(1)});assert.equal(f.last(0,11806).flag,1);
    f.call(1,11804,{id:f.id(0)});assert.equal(f.last(1,11804).res,0);
    f.call(0,11801);assert.equal(f.last(0,11801).list[0].type,1);
    f.call(0,11807,{id:f.id(1)});assert.equal(f.last(0,11807).flag,1);
    f.call(1,11804,{id:f.id(0)});assert.equal(f.last(1,11804).res,1);
  }finally{f.db.close();}
});

test('friend receives at most 50 gifts a day; over-quota batch changes no resources',()=>{
  const f=fixture(FRIEND_ACCEPT_LIMIT+2);try{
    for(let i=1;i<f.sessions.length;i++){f.connect(0,i);f.call(i,11812,{ids:[{id:f.id(0)}]});}
    f.call(0,11813,{ids:Array.from({length:FRIEND_ACCEPT_LIMIT+1},(_,i)=>({id:f.id(i+1)}))});assert.equal(f.last(0,11813).res,0);
    assert.equal(getRes(f.sessions[0].player,RES_ATTR.energy),0);
    f.call(0,11813,{ids:Array.from({length:FRIEND_ACCEPT_LIMIT},(_,i)=>({id:f.id(i+1)}))});assert.equal(f.last(0,11813).res,1);
    assert.equal(f.last(0,11813).energy_accept_count,50);assert.equal(getRes(f.sessions[0].player,RES_ATTR.energy),50*FRIEND_GIFT_POINTS);
    const before=f.snapshot();f.call(0,11813,{ids:[{id:f.id(51)}]});assert.equal(f.last(0,11813).res,0);assert.deepEqual(f.snapshot(),before);
  }finally{f.db.close();}
});

test('friendship count and lifetime gift achievements use real relations; failed/repeated gifts never advance',()=>{
  const f=fixture(11);try{
    for(let i=1;i<11;i++)f.connect(0,i);
    f.call(0,12501);const entry=(id:number)=>f.last(0,12501).achieve_list.find((r:any)=>r.id===id);
    assert.equal(entry(303).progress,10);assert.equal(entry(303).status,1);assert.equal(entry(304).status,0);
    f.call(0,11812,{ids:Array.from({length:10},(_,i)=>({id:f.id(i+1)}))});assert.equal(f.last(0,11812).res,1);
    f.call(0,12501);assert.equal(entry(304).progress,10);assert.equal(entry(304).status,1);assert.equal(entry(305).status,0);
    f.call(0,11812,{ids:[{id:f.id(1)}]});assert.equal(f.last(0,11812).res,0);
    f.world.now=()=>Date.parse('2026-10-22T16:00:00Z')/1000;f.call(0,11801);assert.equal(f.last(0,11801).energy_give_count,0);
    f.call(0,12501);assert.equal(entry(304).progress,10);
    f.call(0,11812,{ids:[{id:f.id(1)}]});assert.equal(f.last(0,11812).res,1);
    f.call(0,12501);assert.equal(entry(304).progress,11);
  }finally{f.db.close();}
});

test('friend signature saves trimmed Unicode, is visible to reciprocal friend, and survives a fresh Player',()=>{
  const f=fixture();try{
    f.connect(0,1);const before=f.snapshot();
    f.call(0,11803,{signature:'  同游三国，携手前行  '});assert.equal(f.last(0,11803).result,1);
    assert.equal(f.state().users[f.id(0)].signature,'同游三国，携手前行');
    f.call(1,11801);assert.equal(f.last(1,11801).list[0].signature,'同游三国，携手前行');
    f.sessions[0].player=new Player(f.repo,f.repo.getRole(f.id(0))!);
    f.call(0,11800);assert.equal(f.last(0,11800).signature,'同游三国，携手前行');
    assert.deepEqual(f.snapshot().players,before.players);assert.deepEqual(f.state().users[f.id(0)].friends,[f.id(1)]);
  }finally{f.db.close();}
});

test('friend claim overflow preserves inbox, existing claim count, dirty modules and durable SQL',()=>{
  const f=fixture();try{
    f.connect(0,1);f.connect(0,2);f.call(1,11812,{ids:[{id:f.id(0)}]});f.call(2,11812,{ids:[{id:f.id(0)}]});
    f.call(0,11813,{ids:[{id:f.id(1)}]});assert.equal(f.last(0,11813).res,1);
    const p=f.sessions[0].player;getWallet(p).res[String(RES_ATTR.energy)]=0xffffffff-FRIEND_GIFT_POINTS+1;p.markDirty('wallet');assert.equal(p.flush(true),true);
    p.set('pending-friend-boundary',{value:7});const before=f.snapshot(),dirty=p.dirtyCount,sql=f.db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module',p.rid);
    f.call(0,11813,{ids:[{id:f.id(2)}]});assert.equal(f.last(0,11813).res,0);assert.equal(f.last(0,11813).code,1001041);assert.equal(f.last(0,11813).energy_accept_count,1);
    assert.deepEqual(f.snapshot(),before);assert.equal(p.dirtyCount,dirty);assert.deepEqual(f.db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module',p.rid),sql);
    assert.equal(f.packets.some(p=>p.cmd===12011||p.cmd===30502||p.rid!==f.id(0)),false);
  }finally{f.db.close();}
});

test('friend one-key batch rejects total uint32 overflow before consuming any gift',()=>{
  const f=fixture();try{
    for(const i of [1,2]){f.connect(0,i);f.call(i,11812,{ids:[{id:f.id(0)}]});}
    const p=f.sessions[0].player;getWallet(p).res[String(RES_ATTR.energy)]=0xffffffff-FRIEND_GIFT_POINTS*2+1;p.markDirty('wallet');p.flush(true);
    const before=f.snapshot();f.call(0,11813,{ids:[1,2].map(i=>({id:f.id(i)}))});assert.equal(f.last(0,11813).res,0);assert.equal(f.last(0,11813).energy_accept_count,0);assert.deepEqual(f.snapshot(),before);
    f.call(0,11813,{ids:[{id:f.id(1)}]});assert.equal(f.last(0,11813).res,1);assert.equal(getRes(p,RES_ATTR.energy),0xffffffff-FRIEND_GIFT_POINTS+1);
    const after=f.snapshot();f.call(0,11813,{ids:[{id:f.id(2)}]});assert.equal(f.last(0,11813).res,0);assert.deepEqual(f.snapshot(),after);
  }finally{f.db.close();}
});

test('friend claim permits exact uint32 ceiling, persists once and retries a rejected gift after spending',()=>{
  const f=fixture();try{
    for(const i of [1,2]){f.connect(0,i);f.call(i,11812,{ids:[{id:f.id(0)}]});}
    const p=f.sessions[0].player;getWallet(p).res[String(RES_ATTR.energy)]=0xffffffff-FRIEND_GIFT_POINTS;p.markDirty('wallet');p.flush(true);
    f.call(0,11813,{ids:[{id:f.id(1)}]});assert.equal(f.last(0,11813).res,1);assert.equal(getRes(p,RES_ATTR.energy),0xffffffff);assert.equal(getRes(new Player(f.repo,f.repo.getRole(p.rid)!),RES_ATTR.energy),0xffffffff);
    const before=f.snapshot();for(const i of [1,2]){f.call(0,11813,{ids:[{id:f.id(i)}]});assert.equal(f.last(0,11813).res,0);assert.deepEqual(f.snapshot(),before);}
    p.commitMutation(()=>assert.equal(costRes(p,RES_ATTR.energy,FRIEND_GIFT_POINTS),true));
    f.call(0,11813,{ids:[{id:f.id(2)}]});assert.equal(f.last(0,11813).res,1);assert.equal(f.last(0,11813).energy_accept_count,2);assert.equal(getRes(p,RES_ATTR.energy),0xffffffff);
  }finally{f.db.close();}
});

test('friend claim rejects malformed raw energy rather than truncating it and preserves pending state',()=>{
  for(const value of [-1,.5,NaN,Infinity,'invalid',null,0x100000000]){
    const f=fixture(2);try{
      f.connect(0,1);f.call(1,11812,{ids:[{id:f.id(0)}]});const p=f.sessions[0].player;
      getWallet(p).res[String(RES_ATTR.energy)]=value as any;p.markDirty('wallet');p.set('pending-friend-boundary',{value:3});
      const before=f.snapshot(),dirty=p.dirtyCount,sql=f.db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module',p.rid);
      f.call(0,11813,{ids:[{id:f.id(1)}]});assert.equal(f.last(0,11813).res,0,String(value));assert.deepEqual(f.snapshot(),before);assert.equal(p.dirtyCount,dirty);assert.deepEqual(f.db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module',p.rid),sql);
      assert.equal(f.packets.some(p=>p.cmd===12011||p.cmd===30502),false);
    }finally{f.db.close();}
  }
});

test('friend signature keeps established80-code-unit boundary and rejection preserves prior text',()=>{
  const f=fixture();try{
    f.connect(0,1);f.call(0,11803,{signature:'签'.repeat(80)});assert.equal(f.last(0,11803).result,1);const before=f.snapshot();
    f.call(0,11803,{signature:'签'.repeat(81)});assert.equal(f.last(0,11803).result,0);assert.deepEqual(f.snapshot(),before);
  }finally{f.db.close();}
});

test('friend signature explicit blank clears saved text without deleting relations or gift counters',()=>{
  const f=fixture();try{
    f.connect(0,1);f.call(0,11812,{ids:[{id:f.id(1)}]});f.call(0,11803,{signature:'原签名'});const before=f.snapshot();
    f.call(0,11803,{signature:'   '});assert.equal(f.last(0,11803).result,1);const after=f.snapshot();
    before.state.users[f.id(0)].signature='';assert.deepEqual(after,before);
  }finally{f.db.close();}
});

test('friend signature graph write failure rolls back and never sends a successful result; retry persists once',()=>{
  const f=fixture();try{
    f.connect(0,1);f.call(0,11803,{signature:'旧签名'});const before=f.snapshot(),save=f.repo.setGlobal.bind(f.repo);
    f.repo.setGlobal=(...args)=>{save(...args);throw Error('signature write failure');};
    f.call(0,11803,{signature:'新签名'});assert.equal(f.last(0,11803).result,0);assert.deepEqual(f.snapshot(),before);
    assert.equal(f.packets.some(p=>p.rid!==f.id(0)),false);assert.equal(f.packets.some(p=>p.cmd===11803&&p.data.result===1),false);
    f.repo.setGlobal=save;f.call(0,11803,{signature:'新签名'});assert.equal(f.last(0,11803).result,1);assert.equal(f.state().users[f.id(0)].signature,'新签名');
  }finally{f.db.close();}
});
