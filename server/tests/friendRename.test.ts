import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {World} from '../src/game/world.ts';
import {Session,SessionState} from '../src/game/session.ts';
import {FriendModule,friendStateKey} from '../src/game/modules/friend.ts';
import {RoleModule,getRoleSave} from '../src/game/modules/role.ts';
import {GameData} from '../src/data/configLoader.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
const data=new GameData('data/config'),settle=()=>new Promise<void>(r=>setTimeout(r,15));
async function fixture(t:TestContext){
 const db=new Db(':memory:'),repo=new Repo(db),world=new World({...WORLD_DEPS(data),repo} as never),handlers=new Map<number,Function>();world.modules=[new RoleModule(),new FriendModule()];world.modules.forEach(m=>m.register({on:(c,h)=>handlers.set(c,h)}));t.after(()=>{world.stop();db.close();});
 const packets:{id:string;cmd:number;data:any}[]=[],errors=new Set<string>();
 const make=(name:string,zone=1)=>{const a=repo.findOrCreateAccount({account:name,zoneId:zone}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:zone,name,lev:1,career:1,sex:1,realm:1,gold:0}));getRoleSave(p).rename_cnt=0;p.flush(true);return p;};
 const session=(p:Player,id:string)=>{const s=new Session({id,close(){}} as never,{sendFrame(_c:any,cmd:number,v:any){if(errors.has(id))throw Error('friend socket');packets.push({id,cmd,data:structuredClone(v)});}} as never,world);s.player=p;s.state=SessionState.inGame;world.addSession(s);world.addOnline(s);return s;};
 const owner=make('观察好友'),target=make('改名前名'),own=session(owner,'owner'),peer=session(target,'target'),node=(friends:number[]=[])=>({friends,blocked:[],requests:[],given:[],accepted:[],inbox:[],signature:'',givenTotal:0}),graph:any={day:new Date((world.now()+8*3600)*1000).toISOString().slice(0,10),users:{[owner.rid]:node([target.rid]),[target.rid]:node([owner.rid])}},save=()=>repo.setGlobal(friendStateKey(1),JSON.stringify(graph));save();await settle();packets.length=0;owner.set('pending-friend-rename',{n:7});
 const snapshot=()=>({modules:db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module',owner.rid),graph:repo.getGlobal(friendStateKey(1)),dirty:owner.dirtyCount}),notice=(id='owner')=>packets.filter(p=>p.id===id&&p.cmd===11801),call=(cmd:number,name='改后新名',sex=0)=>{handlers.get(cmd)!({world,session:peer,cmd,data:{name,sex},reply:peer.send.bind(peer)});return packets.findLast(p=>p.id==='target'&&p.cmd===cmd)?.data;};
 return{db,repo,world,owner,target,own,peer,make,session,node,graph,save,packets,errors,snapshot,notice,call};
}
for(const cmd of [12071,12072])test('committed rename '+cmd+' immediately refreshes original friend name with durable identity and read-only recipient',async t=>{
 const f=await fixture(t),before=f.snapshot();assert.equal(f.call(cmd).res,1);await settle();assert.equal(f.notice().length,1);const row=f.notice()[0].data.list[0];assert.equal(row.id,f.target.rid);assert.equal(row.name,'改后新名');assert.equal(row.sex,cmd===12071?0:1);assert.equal(row.online,1);assert.equal(f.repo.getRole(f.target.rid)!.name,row.name);assert.deepEqual(f.snapshot(),before);assert.equal(f.world.getOnline(f.target.rid),f.peer);
});
test('rename rollback, invalid request and inert retry emit no identity change; successful retry emits once',async t=>{
 const f=await fixture(t),before=f.snapshot(),save=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...a)=>{save(...a);throw Error('write-after rename');};assert.equal(f.call(12072).res,0);await settle();assert.equal(f.notice().length,0);assert.equal(f.repo.getRole(f.target.rid)!.name,'改名前名');assert.deepEqual(f.snapshot(),before);f.repo.saveModule=save;assert.equal(f.call(12072).res,1);await settle();assert.equal(f.notice().length,1);f.packets.length=0;assert.equal(f.call(12072).res,1);assert.equal(f.call(12071,'一').res,0);await settle();assert.equal(f.notice().length,0);
});
test('identity refresh honors reciprocal zone and both blacklist boundaries',async t=>{
 const f=await fixture(t),extra=f.make('真好友二'),stranger=f.make('陌生角色'),foreign=f.make('外区好友',2);f.session(extra,'extra');f.session(stranger,'stranger');f.session(foreign,'foreign');f.graph.users[extra.rid]=f.node([f.target.rid]);f.graph.users[stranger.rid]=f.node();f.graph.users[foreign.rid]=f.node([f.target.rid]);f.graph.users[f.target.rid].friends.push(extra.rid,foreign.rid);f.save();await settle();f.packets.length=0;
 for(const [i,block] of ['owner','target','one-way'].entries()){f.graph.users[f.owner.rid].blocked=block==='owner'?[f.target.rid]:[];f.graph.users[f.target.rid].blocked=block==='target'?[f.owner.rid]:[];f.graph.users[f.target.rid].friends=block==='one-way'?[extra.rid,foreign.rid]:[f.owner.rid,extra.rid,foreign.rid];f.save();getRoleSave(f.target).rename_cnt=0;f.target.markDirty('role');f.target.flush(true);f.packets.length=0;assert.equal(f.call(12072,'新姓名'+i).res,1);await settle();assert.equal(f.notice().length,0,block);assert.equal(f.notice('extra').length,1,block);assert.equal(f.notice('stranger').length,0);assert.equal(f.notice('foreign').length,0);}
});
test('recipient send and other module hook failures never change committed rename or stop another friend',async t=>{
 const f=await fixture(t),extra=f.make('第二好友');f.session(extra,'extra');f.graph.users[extra.rid]=f.node([f.target.rid]);f.graph.users[f.target.rid].friends.push(extra.rid);f.save();await settle();f.packets.length=0;f.errors.add('owner');f.world.modules.unshift({name:'throwing-profile',register(){},onRoleProfileChanged(){throw Error('isolated hook');}} as any);assert.equal(f.call(12071).res,1);await settle();assert.equal(f.notice('extra').length,1);assert.equal(f.repo.getRole(f.target.rid)!.name,'改后新名');assert.equal(f.repo.getRole(f.target.rid)!.sex,0);
});
test('profile notifications preserve rollover state and suppress closed or stopped receivers',async t=>{
 const f=await fixture(t);f.graph.day='2026-10-27';f.graph.users[f.owner.rid].given=[f.target.rid];f.save();const before=f.snapshot();assert.equal(f.call(12072).res,1);await settle();assert.equal(f.notice().length,1);assert.equal(f.notice()[0].data.energy_give_count,0);assert.deepEqual(f.snapshot(),before);f.packets.length=0;f.own.close();getRoleSave(f.target).rename_cnt=0;f.target.markDirty('role');assert.equal(f.call(12072,'再新名字').res,1);await settle();assert.equal(f.notice().length,0);f.world.stop();(f.world as any).notifyRoleProfileChanged?.(f.target.rid);assert.equal(f.notice().length,0);
});
