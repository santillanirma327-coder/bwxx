import assert from 'node:assert/strict';import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';import {GameData} from '../src/data/configLoader.ts';import {WORLD_DEPS} from '../tools/testEnv.ts';
import {DuanModule} from '../src/game/modules/duan.ts';import {DuanMirrorModule} from '../src/game/modules/duanMirror.ts';import {configureMirrorOccurrence} from '../src/game/services/duanMirrorState.ts';
import {createHero} from '../src/game/services/heroState.ts';
import {mirrorClockKey,mirrorClosedKey,mirrorCutoffClosed,observeMirrorCutoff} from '../src/game/services/duanMirrorClock.ts';
import {settleMirrorWorld,settleMirrorPersonalEvents} from '../src/game/services/duanMirrorSeason.ts';import {World} from '../src/game/world.ts';
import {MirrorMatchController} from '../src/game/services/duanMirrorMatches.ts';
const start=Date.parse('2026-11-11T00:00:00+08:00')/1000,end=start+86400,event='global-clock';
function fixture(t:TestContext){
 const db=new Db(':memory:'),data=new GameData('data/config');let repo=new Repo(db),now=start+3600;t.after(()=>db.close());
 const account=repo.findOrCreateAccount({account:'mirror-never-played',zoneId:1}),row=repo.createRole({accountId:account.id,zoneId:1,name:'未参赛角色',lev:160,career:0,sex:1,realm:0,gold:0});let p=new Player(repo,row,()=>now);
 p.set('wallet',{res:{'-3':6000}});p.set('hero',{heroes:[createHero(105010,1,100,6)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});assert.ok(p.flush(true));
 const packets:any[]=[],errors:string[]=[],handlers=new Map<number,any>();
 const makeWorld=():any=>({deps:{...WORLD_DEPS(data),repo,config:{...WORLD_DEPS(data).config,worldLevel:160,openTime:start}},now:()=>now,getOnline(){},log:{error(e:any){errors.push(String(e));}}});let world=makeWorld();configureMirrorOccurrence(world,{id:event,start,end});
 const session:any={get player(){return p;},get world(){return world;},send:(cmd:number,data:any)=>packets.push({cmd,data})},ctx:any={get world(){return world;},session,cmd:14326,data:{},reply:session.send};for(const m of [new DuanModule(()=>()=>{}),new DuanMirrorModule()])m.register({on:(cmd,h)=>handlers.set(cmd,h)});
 function call(cmd:number,data:any){ctx.cmd=cmd;ctx.data=data;packets.length=0;handlers.get(cmd)(ctx);return packets.findLast(p=>p.cmd===cmd)?.data;}
 return{db,data,ctx,errors,get world(){return world;},get repo(){return repo;},get p(){return p;},call,status:()=>call(14326,{}),buy:(sys=2)=>call(14313,{sys_type:sys}),clock(n:number){now=n;},cold(){repo=new Repo(db);world=makeWorld();p=new Player(repo,repo.getRole(row.rid)!,()=>now);configureMirrorOccurrence(world,{id:event,start,end});},sql:()=>({modules:db.all('SELECT * FROM role_module ORDER BY rid,module'),globals:db.all('SELECT * FROM global_kv ORDER BY k')})};
}
test('a never-played role cannot reopen an observed-ended mirror event after rollback or a newRepo/newWorld cold read',t=>{
 const f=fixture(t),initial=f.sql();assert.equal(f.status().status,1);assert.deepEqual(f.sql(),initial);f.clock(end);assert.equal(f.status().status,0);const closed=f.sql();assert.equal(f.p.read('kfLolMirror'),undefined);f.clock(start+3600);assert.equal(f.status().status,0);assert.equal(f.buy().res,0);assert.deepEqual(f.sql(),closed);assert.equal(f.p.read<any>('wallet').res['-3'],6000);f.cold();assert.equal(f.status().status,0);assert.equal(f.buy().res,0);assert.deepEqual(f.sql(),closed);
});
test('the real empty-world sweep records a cutoff even when no role has any mirror save',t=>{
 const f=fixture(t);f.clock(end);const world=new World(f.world.deps);world.now=f.world.now;configureMirrorOccurrence(world,{id:event,start,end});assert.equal(settleMirrorWorld(world),true);assert.equal(f.p.read('kfLolMirror'),undefined);f.clock(start+3600);f.cold();assert.equal(f.status().status,0);assert.equal(f.buy().res,0);assert.equal(f.p.read<any>('wallet').res['-3'],6000);
});

test('closed rollback login for a never-played actor emits no active panel or notification failure',t=>{
 const f=fixture(t);f.clock(end);f.status();f.clock(start+3600);const before=f.sql();new MirrorMatchController(()=>()=>{}).onEnter(f.ctx);assert.deepEqual(f.errors,[]);assert.deepEqual(f.sql(),before);assert.equal(f.p.read('kfLolMirror'),undefined);
});
test('open status and panel queries remain detached, while repeated terminal status writes neither actor data nor another marker',t=>{
 const f=fixture(t),before=f.sql(),dirty=f.p.dirtyCount;for(let i=0;i<3;i++){assert.equal(f.status().status,1);assert.equal(f.call(14301,{sys_type:2}).sys_type,2);}assert.deepEqual(f.sql(),before);assert.equal(f.p.dirtyCount,dirty);f.clock(end);f.status();const closed=f.sql();assert.equal(closed.globals.length,2);for(let i=0;i<3;i++)f.status();assert.deepEqual(f.sql(),closed);assert.deepEqual(closed.modules,before.modules);
});
for(const kind of ['missing','null','empty','wrong-zone','fence','extra'])test('warm actualSQL cutoff '+kind+' is rejected without normalization or charging',t=>{
 const f=fixture(t);f.clock(end);f.status();const key=mirrorClockKey(f.world),fence=mirrorClosedKey(f.world,event),good=f.repo.getGlobal(key)!,paid=f.repo.getGlobal(fence)!;
 if(kind==='missing')f.db.run('DELETE FROM global_kv WHERE k=?',key);else if(kind==='fence')f.repo.setGlobal(fence,'bad-hash');else if(kind==='extra')f.repo.setGlobal(key,JSON.stringify({version:1,zone:1,closed:{[event]:{start,end,unexpected:true}}}));else f.repo.setGlobal(key,kind==='null'?'null':kind==='empty'?'{}':JSON.stringify({version:1,zone:2,closed:{[event]:{start,end}}}));
 f.clock(start+3600);const before=f.sql();assert.throws(()=>mirrorCutoffClosed(f.world,{id:event,start,end}));assert.equal(f.status().status,0);assert.equal(f.buy().res,0);assert.deepEqual(f.sql(),before);assert.equal(f.p.read<any>('wallet').res['-3'],6000);f.repo.setGlobal(key,good);f.repo.setGlobal(fence,paid);assert.equal(f.status().status,0);assert.equal(f.buy().res,0);
});
test('warm deletion of both mutually matching cutoff records cannot turn a remembered ended event into an empty clock',t=>{
 const f=fixture(t);f.clock(end);f.status();f.repo.setGlobal(mirrorClockKey(f.world),JSON.stringify({version:1,zone:1,closed:{}}));f.db.run('DELETE FROM global_kv WHERE k=?',mirrorClosedKey(f.world,event));f.clock(start+3600);const before=f.sql();assert.throws(()=>mirrorCutoffClosed(f.world,{id:event,start,end}));assert.equal(f.buy().res,0);assert.deepEqual(f.sql(),before);
});
for(const kind of ['clock','fence'])test('cold damaged '+kind+' record refuses scheduling before actor binding',t=>{
 const f=fixture(t);f.clock(end);f.status();f.db.run('DELETE FROM global_kv WHERE k=?',kind==='clock'?mirrorClockKey(f.world):mirrorClosedKey(f.world,event));f.clock(start+3600);const before=f.sql();assert.throws(()=>f.cold());assert.deepEqual(f.sql(),before);assert.equal(f.p.read<any>('wallet').res['-3'],6000);
});
test('closed event identity cannot be rebased, renamed over the old window, or block a genuinely later event',t=>{
 const f=fixture(t);f.clock(end);f.status();f.clock(start+3600);assert.throws(()=>configureMirrorOccurrence(f.world,{id:event,start:start+1,end:end+1}));assert.equal(f.status().end_time,end);
 configureMirrorOccurrence(f.world,{id:'alias-past-window',start,end});assert.equal(f.status().status,0);const before=f.sql();assert.equal(f.buy().res,0);assert.deepEqual(f.sql(),before);f.clock(end+3600);configureMirrorOccurrence(f.world,{id:'next-event',start:end,end:end+86400});assert.equal(f.status().status,1);assert.equal(f.buy().res,1);assert.equal(f.p.read<any>('wallet').res['-3'],5950);
});
test('another Repo may append a legitimate later closure without a warm reader overwriting it',t=>{
 const f=fixture(t);f.clock(end);f.status();const second=new Repo(f.db),other:any={...f.world,deps:{...f.world.deps,repo:second}},next={id:'second',start:end,end:end+86400};f.clock(next.end);observeMirrorCutoff(other,next);const before=f.sql();assert.equal(f.status().status,0);assert.deepEqual(f.sql(),before);assert.equal(mirrorCutoffClosed(f.world,next),true);assert.equal(Object.keys(JSON.parse(f.repo.getGlobal(mirrorClockKey(f.world))!).closed).length,2);
});
test('an invalid mirror cutoff does not stop an independent ordinary ranked purchase',t=>{
 const f=fixture(t);f.repo.setGlobal(mirrorClockKey(f.world),'null');assert.equal(f.buy().res,0);assert.equal(f.buy(1).res,1);assert.equal(f.p.read<any>('wallet').res['-3'],5950);assert.equal(f.p.read<any>('kfLol').quota.bought,1);assert.equal(f.repo.getGlobal(mirrorClockKey(f.world)),'null');
});
test('partial cutoff write is atomic, remembers the observed closure while storage fails, and retries before a rolled-back date can reopen it',t=>{
 const f=fixture(t),before=f.sql(),set=f.repo.setGlobal.bind(f.repo);f.clock(end);f.repo.setGlobal=(...args)=>{set(...args);if(args[0]===mirrorClosedKey(f.world,event))throw Error('partial-clock');};assert.equal(f.status().status,0);assert.deepEqual(f.sql(),before);f.clock(start+3600);assert.equal(f.buy().res,0);assert.equal(f.p.read<any>('wallet').res['-3'],6000);f.repo.setGlobal=set;assert.equal(f.status().status,0);assert.equal(f.sql().globals.length,2);f.cold();assert.equal(f.status().status,0);
});
