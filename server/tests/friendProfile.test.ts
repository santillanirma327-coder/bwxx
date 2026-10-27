import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {FriendModule,friendStateKey} from '../src/game/modules/friend.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {buildLooks,computeFightCapacity,getRoleSave} from '../src/game/modules/role.ts';
import {previewPlayer} from '../src/game/services/previewPlayer.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
const data=new GameData('data/config');
function fixture(t:TestContext){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());let now=Date.parse('2026-10-28T03:00:00+08:00')/1000;
 const create=(name:string,zone=1)=>{const a=repo.findOrCreateAccount({account:name,zoneId:zone}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:zone,name,lev:200,career:1,sex:1,realm:1,gold:0}));return p;};
 const own=create('查询者'),target=create('真实好友'),candidate=create('候选人');
 for(const p of [own,target,candidate]){p.set('hero',{heroes:[createHero(105010,10,40,6)],next_id:11,max_num:100,buy_count:0});p.set('formation',{pos:{1:10}});p.flush(true);}
 const role=getRoleSave(target);role.city='杭州';target.markDirty('role');target.set('look',{cur:{head:100002,frame:10000000,title:0,figure:0,bubble:20000001}});target.flush(true);
 const node=()=>({friends:[],blocked:[],requests:[],given:[],accepted:[],inbox:[],signature:'',givenTotal:0});
 const graph:any={day:'2026-10-28',users:{[own.rid]:{...node(),friends:[target.rid],requests:[candidate.rid]},[target.rid]:{...node(),friends:[own.rid]},[candidate.rid]:node()}};repo.setGlobal(friendStateKey(1),JSON.stringify(graph));
 const packets:any[]=[],online=new Map<number,any>(),world:any={now:()=>now,getOnline:(id:number)=>online.get(id),deps:{...WORLD_DEPS(data),repo},log:{info(){},error(){}}};
 const session:any={player:own,send:(cmd:number,data:any)=>packets.push({cmd,data:structuredClone(data)})},handlers=new Map<number,Function>();new FriendModule().register({on:(cmd,fn)=>handlers.set(cmd,fn)});
 const call=(cmd=11801,args:any={})=>{packets.length=0;handlers.get(cmd)!({cmd,data:args,world,session});return packets.find(p=>p.cmd===cmd)?.data;};
 const state=()=>structuredClone({roles:db.all('SELECT * FROM role ORDER BY rid'),modules:db.all('SELECT * FROM role_module ORDER BY rid,module'),global:repo.getGlobal(friendStateKey(1)),dirty:[own,target,candidate].map(p=>p.dirtyCount),hero:[own,target,candidate].map(p=>p.read('hero'))});
 return{db,repo,own,target,candidate,create,graph,world,session,online,packets,call,state,setNow:(n:number)=>now=n};
}
test('all six same-day friend query protocols preserve pending player saves and durable relation graph',t=>{const f=fixture(t);f.own.set('pending-query-proof',{n:1});f.target.read<any>('hero').heroes[0].lev=80;f.target.markDirty('hero');f.online.set(f.target.rid,{player:f.target});const before=f.state();for(const cmd of [11800,11801,11802,11808,11810,11811]){assert.ok(f.call(cmd,cmd===11808?{name:f.target.name}:{type:0}));assert.deepEqual(f.state(),before,'query '+cmd);}});
test('friend rows carry real current avatar, face and city with detached same-team power',t=>{const f=fixture(t),before=f.state(),r=f.call().list[0];assert.equal(r.face,100002);assert.equal(r.city,'杭州');assert.deepEqual(r.looks,buildLooks(previewPlayer(f.target)));assert.equal(r.fc,computeFightCapacity(previewPlayer(f.target),data));assert.deepEqual(f.state(),before);});
test('online friend projection uses current unsaved row and module state instead of old database row',t=>{const f=fixture(t);f.online.set(f.target.rid,{player:f.target});f.target.row.name='即时昵称';f.target.row.lev=201;f.target.row.guild_name='即时军团';f.target.read<any>('hero').heroes[0].lev=80;f.target.markDirty('hero');const before=f.state(),r=f.call().list[0];assert.equal(r.name,'即时昵称');assert.equal(r.lev,201);assert.equal(r.guild,'即时军团');assert.equal(r.fc,computeFightCapacity(previewPlayer(f.target),data));assert.deepEqual(f.state(),before);});
test('online queries never initialize missing default modules or dirty the inspected player',t=>{const f=fixture(t);f.online.set(f.target.rid,{player:f.target});const before=f.state();for(let i=0;i<3;i++)assert.equal(f.call().list.length,1);assert.deepEqual(f.state(),before);});
test('new player search and recommendation queries create no durable friend nodes or player modules',t=>{const f=fixture(t),fresh=f.create('新查询者');f.session.player=fresh;f.repo.setGlobal(friendStateKey(1),JSON.stringify({day:'2026-10-28',users:{}}));const before=f.state();for(const cmd of [11800,11801,11802,11808,11810,11811])f.call(cmd,cmd===11808?{name:f.target.name}:{type:0});assert.deepEqual(f.state(),before);assert.equal(fresh.dirtyCount,0);});
test('all six queries leave an absent relation graph absent',t=>{const f=fixture(t);f.db.run('DELETE FROM global_kv WHERE k=?',friendStateKey(1));const before=f.state();for(const cmd of [11800,11801,11802,11808,11810,11811])f.call(cmd,cmd===11808?{name:f.target.name}:{type:0});assert.deepEqual(f.state(),before);assert.equal(f.repo.getGlobal(friendStateKey(1)),undefined);});
test('saved online and offline friend projections agree on actual avatar city and combat power',t=>{const f=fixture(t),offline=f.call().list[0];f.online.set(f.target.rid,{player:f.target});const online=f.call().list[0];assert.equal(online.online,1);assert.equal(offline.online,0);assert.deepEqual({...online,online:0},offline);});
test('stale session identity cannot leak a different player into a real friend row',t=>{const f=fixture(t);f.online.set(f.target.rid,{player:f.candidate});const r=f.call().list[0];assert.equal(r.name,f.target.name);assert.equal(r.face,100002);assert.equal(r.online,0);});
test('cross-zone corrupt request references do not expose foreign profiles',t=>{const f=fixture(t),foreign=f.create('外区者',2);f.graph.users[f.own.rid].requests=[foreign.rid];f.repo.setGlobal(friendStateKey(1),JSON.stringify(f.graph));assert.deepEqual(f.call(11811).friend_request,[]);});
test('Shanghai day rollover stays durable without flushing pending modules or creating query-only graph nodes',t=>{const f=fixture(t);f.graph.day='2026-10-27';f.graph.users[f.own.rid].given=[f.target.rid];f.graph.users[f.target.rid].inbox=[f.own.rid];f.repo.setGlobal(friendStateKey(1),JSON.stringify(f.graph));f.own.set('pending-query-proof',{n:1});const before=f.state();f.call();const after=f.state(),graph=JSON.parse(after.global!);assert.equal(graph.day,'2026-10-28');assert.deepEqual(graph.users[f.own.rid].given,[]);assert.deepEqual(graph.users[f.target.rid].inbox,[]);assert.deepEqual(after.modules,before.modules);assert.deepEqual(after.dirty,before.dirty);assert.equal(f.own.read<any>('pending-query-proof').n,1);});
test('rollover persistence failure returns no successful list and preserves player pending state and prior graph',t=>{const f=fixture(t);f.graph.day='2026-10-27';f.repo.setGlobal(friendStateKey(1),JSON.stringify(f.graph));f.own.set('pending-query-proof',{n:1});const before=f.state(),save=f.repo.setGlobal.bind(f.repo);f.repo.setGlobal=(...args)=>{save(...args);throw Error('after rollover write');};assert.equal(f.call().res,0);assert.deepEqual(f.state(),before);});
