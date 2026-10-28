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
import {syncVipAttributes} from '../src/game/services/vipAttributeSync.ts';
import {RechargeModule,getRechargeSave} from '../src/game/modules/recharge.ts';
import {bootstrapSystemSync} from '../src/game/services/systemSync.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
const data=new GameData('data/config');
async function fixture(t:TestContext){
 const db=new Db(':memory:'),repo=new Repo(db),world=new World({...WORLD_DEPS(data),repo} as never);let now=2000000000,fail=false;
 world.now=()=>now;world.modules=[new HeroModule(),new RechargeModule(),new FriendModule()];bootstrapSystemSync(world);const handlers=new Map<number,Function>();world.modules.forEach(m=>m.register({on:(n,h)=>handlers.set(n,h)}));
 t.after(()=>{world.stop();db.close();});const packets:{who:number;cmd:number;data:any}[]=[];
 const players=[0,1].map(i=>{const a=repo.findOrCreateAccount({account:'title-sync-'+i,zoneId:1});const p=world.createPlayer(repo.createRole({accountId:a.id,zoneId:1,name:'称号同步'+i,lev:200,career:1,sex:1,realm:1,gold:0}));p.set('hero',{heroes:[createHero(105010,1,40,1)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});getLookSave(p);const recharge=getRechargeSave(p);recharge.task_taken=[1,14,27];recharge.vip_cum!.recruitFamous=2;p.markDirty('recharge');p.set('title',{owned:{'3000001':{expire:0,permanent:true},'3000002':{expire:0,permanent:true}}});p.flush(true);return p;});
 const sessions=players.map((p,i)=>{const s=new Session({id:'title-sync-'+i,close(){}} as never,{sendFrame(_c:any,cmd:number,value:any){if(fail&&i===0)throw Error('socket failed');packets.push({who:i,cmd,data:structuredClone(value)});}} as never,world);s.player=p;s.state=SessionState.inGame;world.addSession(s);world.addOnline(s);return s;});
 const node=(id:number)=>({friends:[id],blocked:[],requests:[],given:[],accepted:[],inbox:[],signature:'',givenTotal:0});repo.setGlobal(friendStateKey(1),JSON.stringify({day:new Date((now+8*3600)*1000).toISOString().slice(0,10),users:{[players[0].rid]:node(players[1].rid),[players[1].rid]:node(players[0].rid)}}));
 await new Promise(r=>setTimeout(r,15));sessions.forEach(s=>syncVipAttributes(s));packets.length=0;
 return {db,repo,world,players,sessions,packets,handlers,setNow:(n:number)=>now=n,failSend:(b:boolean)=>fail=b,now:()=>now};
}
test('a committed final VIP task automatically refreshes native heroes, power, badge and friend data without receiver SQL writes',async t=>{
 const f=await fixture(t),p=f.players[0],before=f.db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module',f.players[1].rid),graph=f.repo.getGlobal(friendStateKey(1));
 f.handlers.get(12403)!({world:f.world,session:f.sessions[0],cmd:12403,data:{task_id:40},reply(){}});await new Promise(r=>setTimeout(r,30));
 assert.equal(f.repo.getRole(p.rid)!.vip_lev,1);const hero=f.packets.find(x=>x.who===0&&x.cmd===20000)!.data.list[0],role=f.packets.findLast(x=>x.who===0&&x.cmd===12011)!.data;
 assert.equal(hero.attr_list.find((a:any)=>a.key===11).value,13860);assert.equal(hero.fc,role.fc);assert.equal(role.vip_lev,1);assert.equal(f.packets.find(x=>x.who===0&&x.cmd===12201)!.data.list.find((l:any)=>l.key===5).val,1);
 assert.equal(f.packets.find(x=>x.who===1&&x.cmd===11801)!.data.list[0].fc,hero.fc);assert.deepEqual(f.db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module',f.players[1].rid),before);assert.equal(f.repo.getGlobal(friendStateKey(1)),graph);
 f.packets.length=0;assert.equal(syncVipAttributes(f.sessions[0]),true);assert.deepEqual(f.packets,[]);
});
test('a failed upgrade cannot enqueue successful hero or friend refreshes, and a retry sends only committed authority',async t=>{
 const f=await fixture(t),sql=f.db.all('SELECT * FROM role_module ORDER BY rid,module'),write=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(rid,m,v)=>{write(rid,m,v);if(m==='recharge')throw Error('write-after');};
 f.handlers.get(12403)!({world:f.world,session:f.sessions[0],cmd:12403,data:{task_id:40},reply(){}});await new Promise(r=>setTimeout(r,25));assert.equal(f.players[0].row.vip_lev,0);assert.equal(f.packets.some(x=>[20000,11801,12201,12011].includes(x.cmd)),false);assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY rid,module'),sql);
 f.repo.saveModule=write;f.packets.length=0;f.handlers.get(12403)!({world:f.world,session:f.sessions[0],cmd:12403,data:{task_id:40},reply(){}});await new Promise(r=>setTimeout(r,25));assert.equal(f.players[0].row.vip_lev,1);assert.ok(f.packets.some(x=>x.cmd===20000));
});
test('socket failure leaves a VIP refresh pending while friends update, then retries once without saving derived modules',async t=>{
 const f=await fixture(t),s=f.sessions[0];f.players[0].updateRole({vip_lev:6});const sql=f.db.all('SELECT * FROM role_module ORDER BY rid,module');f.failSend(true);assert.equal(syncVipAttributes(s,{force:true}),false);assert.ok(f.packets.some(x=>x.who===1&&x.cmd===11801));f.failSend(false);f.packets.length=0;assert.equal(syncVipAttributes(s),true);assert.ok(f.packets.some(x=>x.cmd===20000));assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY rid,module'),sql);f.packets.length=0;syncVipAttributes(s);assert.deepEqual(f.packets,[]);
});
test('the world heartbeat retries committed VIP changes and ignores a replaced session',async t=>{
 const f=await fixture(t);f.players[0].updateRole({vip_lev:2});(f.world as any).tick();assert.ok(f.packets.some(x=>x.who===0&&x.cmd===20000));f.packets.length=0;const current=f.world.getOnline.bind(f.world);f.world.getOnline=rid=>rid===f.players[0].rid?f.sessions[1]:current(rid);assert.equal(syncVipAttributes(f.sessions[0],{force:true}),true);assert.deepEqual(f.packets,[]);
});
