import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {ChatModule} from '../src/game/modules/chat.ts';
import {FriendModule} from '../src/game/modules/friend.ts';
import {friendStateKey} from '../src/game/services/friendState.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
const data=new GameData('data/config');
function fixture(t:TestContext){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());const packets:any[]=[],sessions:any[]=[],handlers=new Map<number,Function>();
 const world:any={deps:{...WORLD_DEPS(data),repo,config:{platform:'release',zoneId:1}},now:()=>1793110000,log:{debug(){},info(){},error(){}},getOnline:(id:number)=>sessions.find(s=>s.player?.rid===id)};
 for(let i=0;i<3;i++){const zone=i===2?2:1,a=repo.findOrCreateAccount({account:'private-'+i,zoneId:zone}),player=new Player(repo,repo.createRole({accountId:a.id,zoneId:zone,name:'私聊'+i,lev:200,career:1,sex:1,realm:1,gold:0}));player.flush(true);sessions.push({player,send:(cmd:number,value:any)=>packets.push({rid:player.rid,cmd,data:structuredClone(value)})});}
 for(const m of [new ChatModule(),new FriendModule()])m.register({on:(id,fn)=>handlers.set(id,fn)});
 const id=(i:number)=>sessions[i].player.rid;
 const call=(i:number,cmd:number,args:any={})=>{packets.length=0;const session=sessions[i];handlers.get(cmd)!({world,session,cmd,data:args,reply:session.send});};
 const chat=(args:any={},i=0)=>call(i,10402,{id:BigInt(id(1)),platform:'release',zone_id:1,msg:'在吗',...args});
 const state=()=>structuredClone({roles:db.all('SELECT * FROM role ORDER BY rid'),modules:db.all('SELECT * FROM role_module ORDER BY rid,module'),global:repo.getGlobal(friendStateKey(1)),dirty:sessions.map(s=>s.player.dirtyCount)});
 return{db,repo,world,packets,sessions,id,call,chat,state};
}
test('same-zone private text reaches only real target and sender with authoritative identities and no writes',t=>{const f=fixture(t),before=f.state();f.chat({msg:'  在吗\n测试\t  '});assert.deepEqual(f.packets.map(p=>p.rid),[f.id(1),f.id(0)]);for(const p of f.packets){assert.equal(p.cmd,10402);assert.equal(p.data.t_id,BigInt(f.id(1)));assert.equal(p.data.t_platform,'release');assert.equal(p.data.t_zone_id,1);assert.equal(p.data.rid,BigInt(f.id(0)));assert.equal(p.data.zone_id,1);assert.equal(p.data.msg,'在吗 测试');}assert.deepEqual(f.state(),before);});
test('private message projects live sender appearance and guild while pending look state stays unsaved',t=>{const f=fixture(t),p=f.sessions[0].player;p.set('look',{cur:{head:100002,frame:10000000,figure:10501001,title:0,bubble:20000001}});p.updateRole({guild_name:'真实军团'});const before=f.state();f.chat();for(const packet of f.packets){assert.equal(packet.data.face,100002);assert.equal(packet.data.guild,'真实军团');assert.equal(packet.data.looks.find((l:any)=>l.key===1).val,100002);assert.equal(packet.data.looks.find((l:any)=>l.key===3).val,10501001);}assert.deepEqual(f.state(),before);assert.equal(f.repo.loadModule(f.id(0),'look',null),null);});
test('forged platform or zone and cross-zone online roles never receive private traffic',t=>{const f=fixture(t),before=f.state();for(const args of [{platform:'fake'},{platform:''},{zone_id:2},{zone_id:0},{id:BigInt(f.id(2))},{id:BigInt(f.id(2)),zone_id:2}]){f.chat(args);assert.deepEqual(f.packets.map(p=>p.cmd),[12199]);assert.equal(f.packets[0].data.code,228);}assert.deepEqual(f.state(),before);});
test('malformed private ids never throw or emit successful message bodies',t=>{const f=fixture(t);for(const id of [0,-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1,9007199254740993n,'2',null,undefined,{},true]){assert.doesNotThrow(()=>f.chat({id}));assert.deepEqual(f.packets.map(p=>p.cmd),[12199]);assert.equal(f.packets[0].data.code,228);}});
test('self and nonexistent targets use original errors without delivered or echoed messages',t=>{const f=fixture(t);for(const [id,code]of [[BigInt(f.id(0)),1008008],[999999999n,1013001]]){f.chat({id});assert.deepEqual(f.packets.map(p=>p.cmd),[12199]);assert.equal(f.packets[0].data.code,code);}});
test('offline role emits original offline error and no fake successful transcript',t=>{const f=fixture(t),before=f.state();f.world.getOnline=()=>undefined;f.chat();assert.deepEqual(f.packets.map(p=>p.cmd),[12199]);assert.equal(f.packets[0].data.code,1008007);assert.deepEqual(f.state(),before);});
test('receiver blacklist rejects bypass without relation mutations and removing it restores delivery',t=>{const f=fixture(t);f.call(1,11806,{id:f.id(0),platform:'release',zone_id:1});const before=f.state();f.chat();assert.equal(f.packets.some(p=>p.cmd===10402),false);assert.deepEqual(f.state(),before);f.call(1,11807,{id:f.id(0),platform:'release',zone_id:1});f.chat();assert.deepEqual(f.packets.map(p=>p.cmd),[10402,10402]);});
test('sender blacklist also prevents sending until explicitly removed',t=>{const f=fixture(t);f.call(0,11806,{id:f.id(1),platform:'release',zone_id:1});const before=f.state();f.chat();assert.equal(f.packets.some(p=>p.cmd===10402),false);assert.deepEqual(f.state(),before);});
test('empty text and equipment cache tokens retain safe existing rejection behavior',t=>{const f=fixture(t);f.chat({msg:' \n\t '});assert.deepEqual(f.packets,[]);f.chat({msg:'{magical_show,1,11105010,release,1,1}'});assert.deepEqual(f.packets.map(p=>p.cmd),[12199]);assert.equal(f.packets[0].data.code,228);});
test('target metadata must have exact protocol types and cannot default to configured zone',t=>{const f=fixture(t);for(const args of [{platform:undefined},{platform:null},{zone_id:undefined},{zone_id:'1'},{zone_id:1.5},{zone_id:NaN}]){f.chat(args);assert.deepEqual(f.packets.map(p=>p.cmd),[12199]);assert.equal(f.packets[0].data.code,228);}});
test('stale or mismatched online session cannot receive a validated target message',t=>{const f=fixture(t);for(const session of [{},{player:f.sessions[0].player},f.sessions[2]]){f.world.getOnline=()=>session;f.chat();assert.deepEqual(f.packets.map(p=>p.cmd),[12199]);assert.equal(f.packets[0].data.code,1008007);}});
test('unreadable or malformed relation state fails closed and never overwrites durable data',t=>{const f=fixture(t);for(const raw of ['{broken','{}',JSON.stringify({users:{[f.id(0)]:{blocked:null}}})]){f.repo.setGlobal(friendStateKey(1),raw);const before=f.state();f.chat();assert.deepEqual(f.packets.map(p=>p.cmd),[12199]);assert.deepEqual(f.state(),before);}f.repo.setGlobal(friendStateKey(1),JSON.stringify({day:'old',users:{}}));const before=f.state();f.chat();assert.deepEqual(f.packets.map(p=>p.cmd),[10402,10402]);assert.deepEqual(f.state(),before);});
test('persisted receiver blacklist is honored after actual SQLite close and fresh world construction',t=>{
 const f=fixture(t),dir=mkdtempSync(path.join(tmpdir(),'bwxx-private-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const file=path.join(dir,'game.db');
 let db=new Db(file),repo=new Repo(db);const ids=[];for(let i=0;i<2;i++){const a=repo.findOrCreateAccount({account:'cold-'+i,zoneId:1}),r=repo.createRole({accountId:a.id,zoneId:1,name:'冷读'+i,lev:200,career:1,sex:1,realm:1,gold:0});ids.push(r.rid);}repo.setGlobal(friendStateKey(1),JSON.stringify({day:'2020-01-01',users:{[ids[1]]:{friends:[],blocked:[ids[0]],requests:[],given:[],accepted:[],inbox:[],signature:''}}}));db.close();
 db=new Db(file);try{repo=new Repo(db);const before=repo.getGlobal(friendStateKey(1)),packets:any[]=[],sessions=ids.map(id=>({player:new Player(repo,repo.getRole(id)!),send:(cmd:number,value:any)=>packets.push({cmd,data:value})})),world={...f.world,deps:{...f.world.deps,repo},getOnline:(id:number)=>sessions.find(s=>s.player.rid===id)},handlers=new Map<number,Function>();new ChatModule().register({on:(id,fn)=>handlers.set(id,fn)});handlers.get(10402)!({world,session:sessions[0],data:{id:BigInt(ids[1]),platform:'release',zone_id:1,msg:'冷启动绕过'},reply:sessions[0].send});assert.deepEqual(packets.map(p=>p.cmd),[12199]);assert.equal(repo.getGlobal(friendStateKey(1)),before);assert.ok(sessions.every(s=>s.player.dirtyCount===0));}finally{db.close();}
});
