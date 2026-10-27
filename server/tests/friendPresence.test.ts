import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {World} from '../src/game/world.ts';
import {Session,SessionState} from '../src/game/session.ts';
import {FriendModule,friendStateKey} from '../src/game/modules/friend.ts';
import {GameData} from '../src/data/configLoader.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const data=new GameData('data/config'),settle=()=>new Promise<void>(resolve=>setTimeout(resolve,15));
async function fixture(t:TestContext){
 const db=new Db(':memory:'),repo=new Repo(db),world=new World({...WORLD_DEPS(data),repo} as never);world.modules=[new FriendModule()];t.after(()=>{world.stop();db.close();});
 const packets:{id:string;cmd:number;data:any}[]=[],sendErrors=new Set<string>();
 const make=(name:string,zone=1)=>{const a=repo.findOrCreateAccount({account:name,zoneId:zone}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:zone,name,lev:1,career:1,sex:1,realm:1,gold:0}));return p;};
 const session=(p:Player,id:string)=>{const s=new Session({id,close(){}} as never,{sendFrame(_c:any,cmd:number,v:any){if(sendErrors.has(id))throw Error('recipient socket failure');packets.push({id,cmd,data:structuredClone(v)});}} as never,world);s.player=p;s.state=SessionState.inGame;world.addSession(s);world.addOnline(s);return s;};
 const owner=make('观察者'),target=make('上下线好友'),own=session(owner,'owner');
 const node=(friends:number[]=[])=>({friends,blocked:[],requests:[],given:[],accepted:[],inbox:[],signature:'',givenTotal:0});
 const graph:any={day:new Date((world.now()+8*3600)*1000).toISOString().slice(0,10),users:{[owner.rid]:node([target.rid]),[target.rid]:node([owner.rid])}};const saveGraph=()=>repo.setGlobal(friendStateKey(1),JSON.stringify(graph));saveGraph();await settle();packets.length=0;
 const notices=(id='owner')=>packets.filter(p=>p.id===id&&p.cmd===11801);
 const snapshot=()=>({modules:db.all('SELECT * FROM role_module ORDER BY rid,module'),graph:repo.getGlobal(friendStateKey(1)),dirty:[owner.dirtyCount,target.dirtyCount]});
 return{db,repo,world,packets,sendErrors,make,session,owner,target,own,node,graph,saveGraph,notices,snapshot};
}

test('real friend login and disconnect proactively send original11801 without writing recipient or graph',async t=>{
 const f=await fixture(t);f.owner.set('pending-presence',{n:7});const before=f.snapshot(),peer=f.session(f.target,'target');await settle();
 assert.equal(f.notices().length,1);let row=f.notices()[0].data.list[0];assert.equal(row.id,f.target.rid);assert.equal(row.online,1);assert.deepEqual(f.snapshot(),before);
 f.packets.length=0;peer.cleanup();await settle();assert.equal(f.notices().length,1);row=f.notices()[0].data.list[0];assert.equal(row.online,0);assert.equal(row.online_time,f.repo.getRole(f.target.rid)!.last_logout_at);assert.deepEqual(f.snapshot(),before);
});

test('takeover and duplicate registration coalesce to one current-online packet and stale cleanup is inert',async t=>{
 const f=await fixture(t),old=f.session(f.target,'old');await settle();f.packets.length=0;old.cleanup();const next=f.session(new Player(f.repo,f.repo.getRole(f.target.rid)!),'next');f.world.addOnline(next);await settle();
 assert.equal(f.notices().length,1);assert.equal(f.notices()[0].data.list[0].online,1);f.packets.length=0;old.cleanup();await settle();assert.equal(f.notices().length,0);
});

test('presence changes trigger only reciprocal same-zone unblocked real friends',async t=>{
 const f=await fixture(t),extra=f.make('另一个好友'),stranger=f.make('陌生人'),foreign=f.make('外区人',2);f.session(extra,'extra');f.session(stranger,'stranger');f.session(foreign,'foreign');
 f.graph.users[extra.rid]=f.node([f.target.rid]);f.graph.users[f.target.rid].friends.push(extra.rid);f.graph.users[stranger.rid]=f.node();f.graph.users[foreign.rid]=f.node([f.target.rid]);f.graph.users[f.target.rid].friends.push(foreign.rid);f.saveGraph();await settle();f.packets.length=0;
 const peer=f.session(f.target,'target');await settle();assert.equal(f.notices().length,1);assert.equal(f.notices('extra').length,1);assert.equal(f.notices('stranger').length,0);assert.equal(f.notices('foreign').length,0);
 for(const block of ['owner','target','one-way']){f.packets.length=0;f.graph.users[f.owner.rid].blocked=block==='owner'?[f.target.rid]:[];f.graph.users[f.target.rid].blocked=block==='target'?[f.owner.rid]:[];f.graph.users[f.target.rid].friends=block==='one-way'?[extra.rid]:[f.owner.rid,extra.rid];f.saveGraph();f.world.removeOnline(peer);f.world.addOnline(peer);await settle();assert.equal(f.notices().length,0,block);assert.equal(f.notices('extra').length,1,block);}
});

test('recipient send failure never prevents other friends or owning disconnect cleanup',async t=>{
 const f=await fixture(t),extra=f.make('其他好友');f.session(extra,'extra');f.graph.users[extra.rid]=f.node([f.target.rid]);f.graph.users[f.target.rid].friends.push(extra.rid);f.saveGraph();await settle();f.packets.length=0;f.sendErrors.add('owner');
 const peer=f.session(f.target,'target');await settle();assert.equal(f.notices('extra').length,1);f.packets.length=0;peer.cleanup();await settle();assert.equal(peer.player,null);assert.equal(f.world.getOnline(f.target.rid),undefined);assert.equal(f.notices('extra').length,1);assert.equal(f.notices('extra')[0].data.list[0].online,0);
});

test('presence push keeps Shanghai rollover and missing graph read-only',async t=>{
 const f=await fixture(t);f.graph.day='2026-10-27';f.graph.users[f.owner.rid].given=[f.target.rid];f.graph.users[f.owner.rid].accepted=[f.target.rid];f.saveGraph();const before=f.snapshot();f.session(f.target,'target');await settle();assert.equal(f.notices().length,1);assert.equal(f.notices()[0].data.energy_give_count,0);assert.equal(f.notices()[0].data.energy_accept_count,0);assert.deepEqual(f.snapshot(),before);
 f.db.run('DELETE FROM global_kv WHERE k=?',friendStateKey(1));f.packets.length=0;f.world.removeOnline(f.world.getOnline(f.target.rid)!);await settle();assert.equal(f.notices().length,0);assert.equal(f.repo.getGlobal(friendStateKey(1)),undefined);
});

test('closed recipients and shutdown suppress queued presence while normal pending events still deliver',async t=>{
 const f=await fixture(t),closed=f.make('已关闭好友'),s=f.session(closed,'closed');f.graph.users[closed.rid]=f.node([f.target.rid]);f.graph.users[f.target.rid].friends.push(closed.rid);f.saveGraph();s.close();await settle();f.packets.length=0;f.session(f.target,'target');await settle();assert.equal(f.notices().length,1);assert.equal(f.notices('closed').length,0);
 f.packets.length=0;f.world.removeOnline(f.world.getOnline(f.target.rid)!);assert.equal(f.world.stop(),true);await settle();assert.equal(f.notices().length,0);
});
