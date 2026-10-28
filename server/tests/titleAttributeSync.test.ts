import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {World} from '../src/game/world.ts';
import {Session,SessionState} from '../src/game/session.ts';
import {GameData} from '../src/data/configLoader.ts';
import {HeroModule,createHero} from '../src/game/modules/hero.ts';
import {TitleModule} from '../src/game/modules/title.ts';
import {FriendModule,friendStateKey} from '../src/game/modules/friend.ts';
import {LookModule,getLookSave} from '../src/game/modules/look.ts';
import {syncTitleAttributes} from '../src/game/services/titleAttributeSync.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
const data=new GameData('data/config');
async function fixture(t:TestContext){
 const db=new Db(':memory:'),repo=new Repo(db),world=new World({...WORLD_DEPS(data),repo} as never);let now=2000000000,fail=false;
 world.now=()=>now;world.modules=[new HeroModule(),new TitleModule(),new LookModule(),new FriendModule()];world.modules.forEach(m=>m.register({on(){}}));
 t.after(()=>{world.stop();db.close();});const packets:{who:number;cmd:number;data:any}[]=[];
 const players=[0,1].map(i=>{const a=repo.findOrCreateAccount({account:'title-sync-'+i,zoneId:1});const p=world.createPlayer(repo.createRole({accountId:a.id,zoneId:1,name:'称号同步'+i,lev:200,career:1,sex:1,realm:1,gold:0}));p.set('hero',{heroes:[createHero(105010,1,40,1)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});getLookSave(p);p.set('title',{owned:{'3000001':{expire:0,permanent:true},'3000002':{expire:0,permanent:true}}});p.flush(true);return p;});
 const sessions=players.map((p,i)=>{const s=new Session({id:'title-sync-'+i,close(){}} as never,{sendFrame(_c:any,cmd:number,value:any){if(fail&&i===0)throw Error('socket failed');packets.push({who:i,cmd,data:structuredClone(value)});}} as never,world);s.player=p;s.state=SessionState.inGame;world.addSession(s);world.addOnline(s);return s;});
 const node=(id:number)=>({friends:[id],blocked:[],requests:[],given:[],accepted:[],inbox:[],signature:'',givenTotal:0});repo.setGlobal(friendStateKey(1),JSON.stringify({day:new Date((now+8*3600)*1000).toISOString().slice(0,10),users:{[players[0].rid]:node(players[1].rid),[players[1].rid]:node(players[0].rid)}}));
 await new Promise(r=>setTimeout(r,15));sessions.forEach(s=>syncTitleAttributes(s));packets.length=0;
 return {db,repo,world,players,sessions,packets,setNow:(n:number)=>now=n,failSend:(b:boolean)=>fail=b,now:()=>now};
}
test('natural expiry refreshes an unworn title list, hero attributes, role and friend power without SQL writes',async t=>{
 const f=await fixture(t),p=f.players[0],s=f.sessions[0];p.read<any>('title').owned['3000006']={expire:f.now()+60,permanent:false};p.markDirty('title');p.flush(true);assert.equal(syncTitleAttributes(s),true);
 const before=f.packets.findLast(x=>x.who===0&&x.cmd===20000)!.data.list[0],beforeFc=f.packets.findLast(x=>x.who===0&&x.cmd===12011)!.data.fc;
 assert.equal(p.read<any>('look').cur.title,0);const sql=f.db.all('SELECT * FROM role_module ORDER BY rid,module'),graph=f.repo.getGlobal(friendStateKey(1));f.packets.length=0;
 f.setNow(f.now()+60);assert.equal(syncTitleAttributes(s),true);const hero=f.packets.find(x=>x.who===0&&x.cmd===20000)!.data.list[0];
 assert.equal(before.attr_list.find((a:any)=>a.key===11).value-hero.attr_list.find((a:any)=>a.key===11).value,2000);assert.equal(beforeFc-f.packets.find(x=>x.who===0&&x.cmd===12011)!.data.fc,300);
 assert.equal(f.packets.find(x=>x.who===1&&x.cmd===11801)!.data.list[0].fc,hero.fc);assert.equal(f.packets.find(x=>x.who===0&&x.cmd===12211)!.data.arr.some((r:any)=>r.id===3000006),false);
 assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY rid,module'),sql);assert.equal(f.repo.getGlobal(friendStateKey(1)),graph);f.packets.length=0;assert.equal(syncTitleAttributes(s),true);assert.deepEqual(f.packets,[]);
});
test('a failed forced push remains pending and retries while healthy friends receive committed power',async t=>{
 const f=await fixture(t),s=f.sessions[0];f.players[0].read<any>('title').owned['3000006']={expire:0,permanent:true};f.players[0].markDirty('title');f.players[0].flush(true);
 f.failSend(true);assert.equal(syncTitleAttributes(s,{force:true}),false);assert.ok(f.packets.some(x=>x.who===1&&x.cmd===11801));f.failSend(false);f.packets.length=0;
 assert.equal(syncTitleAttributes(s),true);assert.ok(f.packets.some(x=>x.who===0&&x.cmd===20000));assert.ok(f.packets.some(x=>x.who===0&&x.cmd===12011));
});
test('world heartbeat detects unworn title expiry without renewing an activity record',async t=>{
 const f=await fixture(t),p=f.players[0];p.read<any>('title').owned['3000006']={expire:f.now()+60,permanent:false};p.markDirty('title');p.flush(true);syncTitleAttributes(f.sessions[0]);f.packets.length=0;f.setNow(f.now()+60);(f.world as any).tick();
 assert.ok(f.packets.some(x=>x.who===0&&x.cmd===20000));assert.equal(f.repo.loadModule<any>(p.rid,'title',null).owned['3000006'].expire,f.now());
});
test('a failed forced renewal push retries even when the effective attribute sum is unchanged',async t=>{
 const f=await fixture(t),s=f.sessions[0];f.failSend(true);assert.equal(syncTitleAttributes(s,{force:true}),false);f.failSend(false);f.packets.length=0;
 assert.equal(syncTitleAttributes(s),true);assert.ok(f.packets.some(x=>x.who===0&&x.cmd===20000));assert.ok(f.packets.some(x=>x.who===0&&x.cmd===12211));
});
test('a replaced session cannot send title snapshots or modify stored state',async t=>{
 const f=await fixture(t),s=f.sessions[0],sql=f.db.all('SELECT * FROM role_module ORDER BY rid,module');const current=f.world.getOnline.bind(f.world);f.world.getOnline=rid=>rid===s.player!.rid?f.sessions[1]:current(rid);
 assert.equal(syncTitleAttributes(s,{force:true}),true);assert.deepEqual(f.packets,[]);assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY rid,module'),sql);
});
