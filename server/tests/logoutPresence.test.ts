import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {World} from '../src/game/world.ts';
import {Session} from '../src/game/session.ts';
import {LoginModule} from '../src/game/modules/login.ts';
import {FriendModule,friendStateKey} from '../src/game/modules/friend.ts';
import {GameData} from '../src/data/configLoader.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const data=new GameData('data/config'),START=Date.parse('2026-10-28T06:00:00+08:00')/1000;
function fixture(t:TestContext){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());let time=START;
 t.mock.method(Date,'now',()=>time*1000);
 const world=new World({...WORLD_DEPS(data),repo} as never);
 const make=(name:string)=>{const a=repo.findOrCreateAccount({account:name,zoneId:1});return new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name,lev:1,career:1,sex:1,realm:1,gold:0}));};
 const owner=make('查询者'),target=make('断线好友');
 const node=(friend:number)=>({friends:[friend],blocked:[],requests:[],given:[],accepted:[],inbox:[],signature:'',givenTotal:0});
 repo.setGlobal(friendStateKey(1),JSON.stringify({day:'2026-10-28',users:{[owner.rid]:node(target.rid),[target.rid]:node(owner.rid)}}));
 const packets:any[]=[],gateway={sendFrame(_conn:any,cmd:number,value:any){packets.push({cmd,data:structuredClone(value)});}};
 const session=(player:Player|null,id:string)=>{const s=new Session({id,close(){}} as never,gateway as never,world);s.player=player;if(player)s.account=repo.getAccountById(player.row.account_id)!;world.addSession(s);if(player)world.addOnline(s);return s;};
 const own=session(owner,'owner'),peer=session(target,'target');
 const handlers=new Map<number,Function>();new FriendModule().register({on:(cmd,h)=>handlers.set(cmd,h)});new LoginModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
 const call=(s:Session,cmd:number,args:any={})=>handlers.get(cmd)!({session:s,world,cmd,data:args,reply:(c:number,d:any)=>s.send(c,d)});
 const friend=()=>{packets.length=0;call(own,11801);return packets.find(p=>p.cmd===11801).data.list[0];};
 return{db,repo,world,owner,target,own,peer,session,packets,call,friend,setTime:(n:number)=>time=n};
}

test('owning disconnect persists real logout seconds independently of GM time, and repeated cleanup is inert',t=>{
 const f=fixture(t);f.world.timeOffset=10*86400;f.setTime(START+600);f.peer.cleanup();
 assert.equal(f.world.isOnline(f.target.rid),false);assert.equal(f.repo.getRole(f.target.rid)!.last_logout_at,START+600);assert.equal(f.target.row.last_logout_at,START+600);assert.equal(f.friend().online_time,START+600);
 f.setTime(START+900);f.peer.cleanup();assert.equal(f.repo.getRole(f.target.rid)!.last_logout_at,START+600);
});

test('stale old-session cleanup cannot record logout for a newer owner',t=>{
 const f=fixture(t),replacement=f.session(new Player(f.repo,f.repo.getRole(f.target.rid)!),'replacement');f.setTime(START+600);f.peer.cleanup();
 assert.equal(f.world.getOnline(f.target.rid),replacement);assert.equal(f.repo.getRole(f.target.rid)!.last_logout_at,0);assert.equal(f.friend().online,1);
 f.setTime(START+700);replacement.cleanup();assert.equal(f.repo.getRole(f.target.rid)!.last_logout_at,START+700);
});

test('logout write-after failure rolls SQL back, exposes pending event read-only and retries the original instant',t=>{
 const f=fixture(t),update=f.repo.updateRoleFields.bind(f.repo);f.repo.updateRoleFields=(rid,fields)=>{update(rid,fields);if(fields.last_logout_at!==undefined)throw Error('logout write-after');};
 f.setTime(START+600);f.peer.cleanup();assert.equal(f.repo.getRole(f.target.rid)!.last_logout_at,0);
 const sql=f.db.all('SELECT * FROM role_module ORDER BY rid,module'),graph=f.repo.getGlobal(friendStateKey(1));
 assert.equal(f.friend().online_time,START+600);assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY rid,module'),sql);assert.equal(f.repo.getGlobal(friendStateKey(1)),graph);assert.equal(f.repo.getRole(f.target.rid)!.last_logout_at,0);
 f.setTime(START+1000);assert.equal(f.world.stop(),false);f.repo.updateRoleFields=update;f.setTime(START+1200);assert.equal(f.world.stop(),true);assert.equal(f.repo.getRole(f.target.rid)!.last_logout_at,START+600);
});

test('failed module save still records owning disconnect and retains actual pending progress',t=>{
 const f=fixture(t),save=f.repo.saveModule.bind(f.repo);f.target.set('disconnect-progress',{value:7});f.repo.saveModule=()=>{throw Error('module unavailable');};
 f.setTime(START+600);f.peer.cleanup();assert.equal(f.repo.getRole(f.target.rid)!.last_logout_at,START+600);assert.equal(f.world.createPlayer(f.repo.getRole(f.target.rid)!),f.target);assert.equal(f.repo.loadModule(f.target.rid,'disconnect-progress',null),null);
 f.repo.saveModule=save;assert.equal(f.world.stop(),true);assert.deepEqual(f.repo.loadModule(f.target.rid,'disconnect-progress',null),{value:7});assert.equal(f.repo.getRole(f.target.rid)!.last_logout_at,START+600);
});

test('new owning disconnect supersedes failed older logout and stop reports timestamp failures',t=>{
 const f=fixture(t),update=f.repo.updateRoleFields.bind(f.repo);f.repo.updateRoleFields=(rid,fields)=>{if(fields.last_logout_at!==undefined)throw Error('logout unavailable');update(rid,fields);};
 f.setTime(START+600);f.peer.cleanup();const next=f.session(f.world.createPlayer(f.repo.getRole(f.target.rid)!),'reconnect');
 f.setTime(START+900);next.cleanup();assert.equal(f.friend().online_time,START+900);assert.equal(f.world.stop(),false);
 f.repo.updateRoleFields=update;f.setTime(START+1200);assert.equal(f.world.stop(),true);assert.equal(f.repo.getRole(f.target.rid)!.last_logout_at,START+900);
});

test('reconnecting while logout save is pending preserves online login time when original logout is retried',async t=>{
 const f=fixture(t),update=f.repo.updateRoleFields.bind(f.repo);f.repo.updateRoleFields=(rid,fields)=>{if(fields.last_logout_at!==undefined)throw Error('logout unavailable');update(rid,fields);};
 f.setTime(START+600);f.peer.cleanup();f.setTime(START+900);const next=f.session(null,'reconnect');next.account=f.peer.account;await f.call(next,10006,{rid:f.target.rid});
 assert.equal(next.player!.row.last_login_at,START+900);assert.equal(f.friend().online,1);assert.equal(f.friend().online_time,START+900);
 f.repo.updateRoleFields=update;(f.world as any).tick();assert.equal(f.repo.getRole(f.target.rid)!.last_logout_at,START+600);assert.equal(next.player!.row.last_logout_at,START+600);assert.equal(f.friend().online_time,START+900);
});

test('same socket role switching records old ownership once and takeover late cleanup cannot replace the event',async t=>{
 const f=fixture(t),row=f.repo.createRole({accountId:f.target.row.account_id,zoneId:1,name:'切换角色',career:1,sex:1,realm:1,lev:1,gold:0});
 f.setTime(START+600);await f.call(f.peer,10006,{rid:row.rid});assert.equal(f.repo.getRole(f.target.rid)!.last_logout_at,START+600);assert.equal(f.world.getOnline(row.rid),f.peer);
 const takeover=f.session(null,'takeover');takeover.account=f.peer.account;f.setTime(START+900);await f.call(takeover,10006,{rid:row.rid});assert.equal(f.repo.getRole(row.rid)!.last_logout_at,START+900);assert.equal(f.world.getOnline(row.rid),takeover);
 f.setTime(START+1000);f.peer.cleanup();assert.equal(f.repo.getRole(row.rid)!.last_logout_at,START+900);assert.equal(f.world.getOnline(row.rid),takeover);
});
