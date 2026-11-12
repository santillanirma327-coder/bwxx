import assert from 'node:assert/strict';import {test,type TestContext} from 'node:test';import {readFileSync} from 'node:fs';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';import {World} from '../src/game/world.ts';import {GameData} from '../src/data/configLoader.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';import {createModules} from '../src/game/modules/index.ts';import {createHero} from '../src/game/services/heroState.ts';import {encodeFrame} from '../src/net/codec.ts';
import {readWarlordsEvent,warlordsBattleAt,warlordsPhaseEnd} from '../src/game/services/warlordsEvent.ts';import {warlordsRosterStarts,warlordsCalendarKey} from '../src/game/services/warlordsRoster.ts';
import {warlordsStatus} from '../src/game/services/warlordsProtocol.ts';import {settleWarlordsWorld} from '../src/game/services/warlordsWorld.ts';import {warlordsPurseView,warlordsPurseKey} from '../src/game/services/warlordsPurse.ts';
const data=new GameData('data/config'),schemas=JSON.parse(readFileSync('data/protocol/recv.json','utf8')),start=Date.parse('2026-11-12T21:00:00+08:00')/1000;
function fixture(t:TestContext,count=2){
 const db=new Db(':memory:'),repo=new Repo(db);let now=start,world:World;const packets:any[]=[],errors:string[]=[];
 const config:any={zoneId:1,openTime:start-10*86400,worldLevel:200,platform:'warlords-lifecycle'},players=Array.from({length:count},(_,i)=>{
  const a=repo.findOrCreateAccount({account:'world-war-'+i,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'世界逐鹿'+i,lev:80,career:0,sex:1,realm:1,gold:0}),()=>now);
  p.set('hero',{heroes:[createHero(105010,1,40,6)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('arena',{point:1500-i});p.set('wallet',{res:{}});p.set('bag',{items:[],next_id:1});assert.ok(p.flush(true));return p;
 });
 function boot(){world=new World({...WORLD_DEPS(data),repo,config} as any);world.now=()=>now;world.modules=createModules();world.log.error=(s:string)=>errors.push(s);world.log.info=()=>{};
  for(const p of players)world.onlineByRid.set(p.rid,{world,player:p,send(cmd:number,value:any){if((cmd>=14240&&cmd<=14254||cmd===15001)&&schemas[cmd])encodeFrame(cmd,schemas[cmd],value,{fillDefaults:false});packets.push({owner:p.rid,cmd,data:structuredClone(value)});}} as any);
 }
 boot();t.after(()=>{world.stop();db.close();});
 const handlers=new Map<number,any>();for(const m of world.modules)m.register({on:(cmd,h)=>handlers.set(cmd,h)});
 return{db,repo,players,packets,errors,get world(){return world;},get now(){return now;},clock(n:number){now=n;},sweep(){settleWarlordsWorld(world);},read:()=>readWarlordsEvent(world,start),
  cold(){world.stop();boot();},call(cmd:number,args:any={}){packets.length=0;const session=world.getOnline(players[0].rid)!;handlers.get(cmd)!({world,session,cmd,data:args,reply:session.send.bind(session)});return packets.findLast(p=>p.cmd===cmd)?.data;},
  sql:()=>({globals:db.all('SELECT * FROM global_kv ORDER BY k'),modules:db.all('SELECT * FROM role_module ORDER BY rid,module'),records:db.all('SELECT * FROM battle_record ORDER BY id'),mails:db.all('SELECT * FROM mail ORDER BY id')})};
}
test('default World.start owns freezing and World.tick publishes actual combat without a client request',t=>{
 const f=fixture(t);assert.equal(f.read(),undefined);f.world.start();const e=f.read()!;assert.equal(e.phase!.round,1);assert.deepEqual(warlordsRosterStarts(f.repo,1,f.world.deps.config.openTime),[start]);assert.equal(f.sql().records.length,0);
 assert.equal(f.packets.filter(p=>p.cmd===14240).length,2);f.packets.length=0;f.clock(warlordsBattleAt(e.phase!));(f.world as any).tick();const battle=f.read()!;assert.equal(battle.phase!.published,true);assert.equal(f.sql().records.length,1);
 assert.ok(f.packets.some(p=>p.cmd===14243&&p.data.record_id>0));assert.ok(f.packets.some(p=>p.cmd===14250&&p.data.list.length===2));f.packets.length=0;(f.world as any).tick();assert.equal(f.sql().records.length,1);assert.equal(f.packets.filter(p=>p.cmd>=14240&&p.cmd<=14254).length,0);
});
test('original receives encode strict actual profiles, persist one bet before success and return real history',t=>{
 const f=fixture(t);f.sweep();const own=f.call(14242),guess=f.call(14243);assert.equal(own.list.length,2);assert.equal(own.is_join,1);assert.equal(guess.guess_coin,100);const id=guess.list[0].role_id;
 assert.deepEqual(f.call(14245,{id:BigInt(id),num:60}),{res:1,msg:'',id,guess_coin:40});const saved=f.sql();assert.equal(f.call(14245,{id:BigInt(id),num:1}).res,0);assert.deepEqual(f.sql(),saved);
 let e=f.read()!;f.clock(warlordsBattleAt(e.phase!));f.sweep();assert.equal(f.call(14248,{stage:1,role_id:BigInt(f.players[0].rid)}).his_list.length,1);f.clock(warlordsPhaseEnd(e.phase!));f.sweep();assert.equal(f.call(14254).list.length,1);assert.equal(f.call(14249).join,1);
});
test('one owner completes all actual phases, settles bettors, mails every real rank once and survives cold retries',t=>{
 const f=fixture(t);f.sweep();const guess=f.call(14243);f.call(14245,{id:BigInt(guess.list[0].role_id),num:60});
 for(let step=0;step<60&&f.read()!.phase;step++){const phase=f.read()!.phase!;f.clock(phase.published?warlordsPhaseEnd(phase):warlordsBattleAt(phase));if(step===4)f.cold();f.sweep();}
 const e=f.read()!;assert.ok(e.finishedAt);assert.equal(e.history.length,12);assert.ok(f.sql().records.length>=9);assert.equal(f.sql().mails.length,3);assert.ok(f.packets.some(p=>p.cmd===14251&&p.data.top_list.length===2));
 const p=warlordsPurseView(f.world,start,f.players[0].rid).purse!;assert.equal(p.bets.length,1);assert.ok(p.bets[0].settlement);const after=f.sql();f.cold();f.sweep();assert.deepEqual(f.sql(),after);assert.equal(f.errors.filter(s=>s.startsWith('逐鹿')).length,0,f.errors.join('\n'));
});
test('missed opening cannot be fabricated by a query or later World restart, even after rollback into grace',t=>{
 const f=fixture(t);f.clock(start+31);const before=f.sql();assert.equal(f.call(14241).status,2);assert.deepEqual(f.sql(),before);f.sweep();assert.equal(f.read(),undefined);assert.ok(f.repo.getGlobal(warlordsCalendarKey(1)));
 f.clock(start+1);f.cold();const saved=f.sql();f.sweep();assert.equal(f.read(),undefined);assert.deepEqual(f.sql(),saved);assert.ok(f.errors.some(s=>s.includes('资格冻结')));
});
test('bad actual combat INSERT rolls back, owner retries once and never sends a fabricated result',t=>{
 const f=fixture(t);f.sweep();const e=f.read()!;f.clock(warlordsBattleAt(e.phase!));const saved=f.sql(),insert=f.repo.insertBattleRecord.bind(f.repo);f.repo.insertBattleRecord=(...args)=>{insert(...args);throw Error('world actual SQL fault');};f.packets.length=0;f.sweep();assert.deepEqual(f.sql(),saved);assert.ok(!f.packets.some(p=>p.cmd===14250));
 f.repo.insertBattleRecord=insert;f.sweep();assert.equal(f.sql().records.length,1);assert.equal(f.read()!.phase!.published,true);
});
test('final payout and conversion stay one transaction through a real mail INSERT fault and a cold owner retry',t=>{
 const f=fixture(t);f.sweep();while(f.read()!.phase!.stage<6){const p=f.read()!.phase!;f.clock(p.published?warlordsPhaseEnd(p):warlordsBattleAt(p));f.sweep();}
 const final=f.read()!.phase!;assert.equal(f.call(14245,{id:BigInt(final.matches[0].right),num:60}).res,1);
 while(!(f.read()!.phase!.game===3&&f.read()!.phase!.published)){const p=f.read()!.phase!;f.clock(p.published?warlordsPhaseEnd(p):warlordsBattleAt(p));f.sweep();}
 const key=warlordsPurseKey(1,start,f.players[0].rid),before=f.repo.getGlobal(key),add=f.repo.addMail.bind(f.repo);f.repo.addMail=(...args)=>{add(...args);throw Error('final real mail fault');};f.clock(warlordsPhaseEnd(f.read()!.phase!));f.packets.length=0;f.sweep();
 assert.ok(f.read()!.finishedAt);assert.equal(f.repo.getGlobal(key),before);assert.equal(f.sql().mails.length,0);assert.ok(!f.packets.some(p=>p.cmd===14252));
 f.repo.addMail=add;f.cold();f.packets.length=0;f.sweep();assert.equal(f.sql().mails.length,3);assert.equal(warlordsPurseView(f.world,start,f.players[0].rid).balance,130);assert.deepEqual(f.packets.filter(p=>p.cmd===14252).map(p=>p.data.coin),[90]);
 f.packets.length=0;f.sweep();assert.equal(f.sql().mails.length,3);assert.ok(!f.packets.some(p=>p.cmd===14252));
});
test('truthful insufficient roster stays closed, notice is bounded and all-bye stage has no first-game guess red mark',t=>{
 const single=fixture(t,1);single.sweep();assert.equal(single.read(),undefined);assert.equal(warlordsStatus(single.world).status,2);
 const f=fixture(t);f.clock(start-1800);assert.equal(warlordsStatus(f.world).status,3);f.clock(start-1801);assert.equal(warlordsStatus(f.world).status,2);f.clock(start);f.sweep();
 while(f.read()!.phase!.stage===1){const p=f.read()!.phase!;f.clock(p.published?warlordsPhaseEnd(p):warlordsBattleAt(p));f.sweep();}
 const panel=warlordsStatus(f.world);assert.equal(panel.stage,2);assert.equal(panel.battle_loop,0);assert.equal(f.call(14243).list.length,0);assert.equal(f.call(14245,{id:BigInt(f.players[0].rid),num:1}).res,0);
});
test('original15001/type9 shows actual qualifying points and frozen power, preserves source and paginates offline entrants',t=>{
 const f=fixture(t);const blank=f.sql();assert.equal(f.call(15001,{type:9,page:1,num:20}).total,0);assert.deepEqual(f.sql(),blank);f.sweep();const phase=f.read()!.phase!;f.clock(warlordsPhaseEnd(phase));f.sweep();
 const oldName=f.players[0].name;f.repo.updateRoleFields(f.players[0].rid,{name:'赛后另名'});f.world.onlineByRid.delete(f.players[1].rid);f.players[0].set('unrelated',{pending:9});const before=f.sql();
 const rank=f.call(15001,{type:9,page:1,num:20});assert.equal(rank.total,2);assert.deepEqual(rank.list.map((r:any)=>r.val1),[1,0]);assert.ok(rank.list.every((r:any)=>r.val2>0));assert.equal(rank.list.find((r:any)=>r.id===f.players[0].rid).name,oldName);assert.equal(rank.is_worship,1);
 const second=f.call(15001,{type:9,page:2,num:1});assert.equal(second.list.length,1);assert.equal(second.list[0].rank,2);assert.equal(second.self_val1,rank.self_val1);assert.deepEqual(f.sql(),before);assert.equal(f.players[0].dirtyCount,1);
});
