import assert from 'node:assert/strict';import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';import {GameData} from '../src/data/configLoader.ts';import {WORLD_DEPS} from '../tools/testEnv.ts';
import {createHero} from '../src/game/services/heroState.ts';import {DuanMirrorModule} from '../src/game/modules/duanMirror.ts';import {FormationModule} from '../src/game/modules/formation.ts';
import {configureMirrorOccurrence,mirrorSource,assertMirrorSave,MIRROR_SLOT} from '../src/game/services/duanMirrorState.ts';
import {mirrorUnits,mirrorTeam} from '../src/game/services/duanMirrorTeams.ts';import {makeBattleRecord,ourUnits} from '../src/game/services/battle.ts';
import {readFileSync} from 'node:fs';import {ByteWriter,ByteReader,encode,decode} from '../src/net/codec.ts';
import {fightCapacity} from '../src/game/services/fighting.ts';
import {HeroModule} from '../src/game/modules/hero.ts';
const start=Date.parse('2026-11-11T00:00:00+08:00')/1000,end=start+86400;
function fixture(t:TestContext,active=true){
 const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config');t.after(()=>db.close());let now=start+3600;
 const account=repo.findOrCreateAccount({account:'镜像真实测试',zoneId:1}),row=repo.createRole({accountId:account.id,zoneId:1,name:'镜像真实测试',lev:160,career:0,sex:1,realm:0,gold:0});let p=new Player(repo,row,()=>now);
 p.set('hero',{heroes:[createHero(105010,1,100,1),createHero(105020,2,100,1)],next_id:3,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});assert.ok(p.flush(true));
 const packets:any[]=[],handlers=new Map<number,any>(),world:any={deps:{...WORLD_DEPS(data),repo,config:{...WORLD_DEPS(data).config,worldLevel:160}},now:()=>now,log:{error(){}}};
 if(active)configureMirrorOccurrence(world,{id:'isolated-test',start,end});
 const session:any={world,get player(){return p;},send:(cmd:number,data:any)=>packets.push({cmd,data})},ctx:any={world,session,cmd:14327,data:{type:39},reply:session.send},module=new DuanMirrorModule();module.register({on:(id,h)=>handlers.set(id,h)});new FormationModule().register({on:(id,h)=>handlers.set(id,h)});new HeroModule().register({on:(id,h)=>handlers.set(id,h)});
 function call(cmd:number,args:any={type:39}){ctx.cmd=cmd;ctx.data=args;packets.length=0;handlers.get(cmd)(ctx);return packets.findLast(p=>p.cmd===cmd)?.data;}
 return{db,repo,data,ctx,module,packets,get p(){return p;},call,clock(n:number){now=n;},cold(){p=new Player(repo,repo.getRole(row.rid)!,()=>now);},sql:()=>db.all('SELECT * FROM role_module ORDER BY rid,module'),copy(){assert.equal(call(14328,{id:MIRROR_SLOT,copy_id:1}).res,1);},team(){assert.equal(call(14331,{type:39,sign:0,list:[{pos:1,id:1},{pos:2,id:MIRROR_SLOT}]}).res,1);}};
}
test('historical occurrence remains closed and type39 never leaks the ordinary team or saves it',t=>{
 const f=fixture(t,false),before=f.sql();assert.equal(f.call(14326).status,0);assert.deepEqual(f.call(14327),{list:[]});assert.equal(f.call(14328,{id:-1,copy_id:1}).res,0);assert.deepEqual(f.call(14012,{type:39,sign:0}).pos_list,[]);assert.equal(f.call(14010,{type:39,sign:0,list:[{pos:2,id:2}]}).res,0);assert.deepEqual(f.sql(),before);
});
test('active empty mirror queries remain detached; one negative slot cannot collide with real hero1',t=>{
 const f=fixture(t),before=f.sql(),dirty=f.p.dirtyCount;assert.deepEqual(f.call(14327),{list:[{id:-1,hero_id:0,pos:0}]});assert.equal(f.call(14326).status,1);assert.equal(f.p.read('kfLolMirror'),undefined);assert.equal(f.p.dirtyCount,dirty);assert.deepEqual(f.sql(),before);
 f.copy();f.team();assert.deepEqual(f.p.read<any>('formation').pos,{1:1});assert.equal(f.p.read<any>('hero').next_id,3);assert.equal(f.p.read<any>('hero').heroes.length,2);assert.equal(f.p.read('kfLol'),undefined);assert.deepEqual(f.call(14327),{list:[{id:-1,hero_id:1,pos:2}]});
 f.cold();const packet=f.call(14012,{type:39,sign:0});assert.deepEqual(packet.pos_list,[]);assert.equal(packet.assist_list[0].card_id,0);assert.equal(packet.assist_list[1].card_id,-1);assert.equal(packet.assist_list[1].id,1);assert.ok(packet.assist_list[1].fc>0);
});
test('source and mirror have identical current attributes but independent mutable combat state and real damage',t=>{
 const f=fixture(t);f.copy();f.team();const before=f.sql(),units=mirrorUnits(f.ctx),[original,mirror]=units;
 assert.notEqual(original.id,mirror.id);assert.equal(original.id,1);assert.ok(mirror.id>0);assert.equal(original.atk,mirror.atk);assert.equal(original.hp_max,mirror.hp_max);assert.deepEqual(original.combatAttrs,mirror.combatAttrs);assert.notEqual(original.buffs,mirror.buffs);assert.notEqual(original.talents,mirror.talents);assert.notEqual(original.silk,mirror.silk);
 original.hp=1;original.anger=0;original.buffs.set(999,{test:1} as any);assert.equal(mirror.hp,mirror.hp_max);assert.ok(mirror.anger>0);assert.equal(mirror.buffs.has(999),false);
 const enemies=mirrorUnits(f.ctx).map((u,i)=>({...u,id:900001+i})),record=makeBattleRecord(f.ctx,f.p,{type:18,pvp:true,stageId:0,sceneId:101,newbieProtection:false,ourUnits:mirrorUnits(f.ctx),foeUnits:enemies});
 assert.equal(record.role_list[0].hero_list.length,2);assert.equal(new Set(record.role_list[0].hero_list.map(h=>h.id)).size,2);assert.ok(record.hero_stat!.some(h=>h.group===1&&h.id===mirror.id&&Number(h.total_dmg)>0));assert.deepEqual(f.sql(),before);
 const saved=structuredClone(f.p.read<any>('hero'));saved.heroes[0].lev=120;f.p.commitMutation(()=>f.p.set('hero',saved));const grown=mirrorUnits(f.ctx);assert.ok(grown[0].atk>mirror.atk);assert.equal(grown[0].atk,grown[1].atk);f.cold();assert.equal(mirrorUnits(f.ctx)[1].atk,grown[1].atk);
});
test('cancel and removed sources actually remove the alias; login persists cleanup without inventory creation',t=>{
 const f=fixture(t);f.copy();f.team();assert.equal(f.call(14329,{id:-1}).res,1);assert.deepEqual(mirrorTeam(f.ctx).team.positions,{1:1});assert.equal(mirrorTeam(f.ctx).team.source,0);
 f.copy();f.team();const hero=structuredClone(f.p.read<any>('hero'));hero.heroes=hero.heroes.filter(h=>h.id!==1);f.p.commitMutation(()=>f.p.set('hero',hero));assert.deepEqual(f.call(14327).list,[{id:-1,hero_id:0,pos:0}]);assert.equal(mirrorUnits(f.ctx).length,0);f.module.onEnter(f.ctx);f.cold();assert.equal(mirrorSource(f.ctx)!.events['isolated-test'].source,0);assert.deepEqual(mirrorSource(f.ctx)!.events['isolated-test'].positions,{});assert.equal(f.p.read<any>('hero').next_id,3);
});
test('invalid ownership, duplicate heroes, positions, seventh slot and wrong save protocol leave every real save untouched',t=>{
 const f=fixture(t);f.copy();f.team();for(const [cmd,args]of [[14328,{id:1,copy_id:1}],[14328,{id:-1,copy_id:999}],[14329,{id:1}],[14331,{type:1,sign:0,list:[]}],[14331,{type:39,sign:0,list:[{pos:1,id:1},{pos:1,id:-1}]}],[14331,{type:39,sign:0,list:[{pos:1,id:1},{pos:2,id:1}]}],[14331,{type:39,sign:0,list:[{pos:7,id:-1}]}],[14331,{type:39,sign:0,list:[{pos:1,id:999}]}],[14010,{type:39,sign:0,list:[{pos:1,id:2}]}]] as const){const before=f.sql();assert.equal(f.call(cmd,args).res,0,JSON.stringify(args));assert.deepEqual(f.sql(),before);}
});
test('real transaction failure has no success, no mirror progress and cold retry commits once',t=>{
 const f=fixture(t),before=f.sql();f.db.raw.exec("CREATE TRIGGER reject_mirror BEFORE INSERT ON role_module WHEN NEW.module='kfLolMirror' BEGIN SELECT RAISE(ABORT,'injected mirror failure'); END");assert.equal(f.call(14328,{id:-1,copy_id:1}).res,0);assert.deepEqual(f.sql(),before);assert.equal(f.p.read('kfLolMirror'),undefined);f.db.raw.exec('DROP TRIGGER reject_mirror');f.cold();f.copy();assert.equal(mirrorSource(f.ctx)!.events['isolated-test'].source,1);
});
test('pending, warm SQL replacement and cold corruption are rejected without overwriting source evidence',t=>{
 const f=fixture(t);f.copy();const good=f.p.read('kfLolMirror');f.p.set('kfLolMirror',null);assert.equal(f.call(14328,{id:-1,copy_id:2}).res,0);f.p.set('kfLolMirror',good);
 const replacement=structuredClone(good) as any;replacement.events['isolated-test'].source=2;f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='kfLolMirror'",JSON.stringify(replacement),f.p.rid);assert.equal(f.call(14328,{id:-1,copy_id:1}).res,0);f.cold();assert.equal(mirrorSource(f.ctx)!.events['isolated-test'].source,2);
 f.db.run("UPDATE role_module SET data='null' WHERE rid=? AND module='kfLolMirror'",f.p.rid);f.cold();assert.throws(()=>mirrorSource(f.ctx));assert.equal(f.call(14328,{id:-1,copy_id:1}).res,0);
});
test('daily rollback, exact end boundary, level gate and archived activity changes are rejected',t=>{
 const f=fixture(t);f.copy();f.clock(start+3599);assert.equal(f.call(14328,{id:-1,copy_id:1}).res,0);f.clock(end);assert.equal(f.call(14326).status,0);assert.equal(f.call(14328,{id:-1,copy_id:1}).res,0);f.clock(start+3600);f.ctx.world.deps.config.worldLevel=99;assert.equal(f.call(14328,{id:-1,copy_id:1}).res,0);
 const before=mirrorSource(f.ctx)!,after=structuredClone(before);after.events.next={start:end,end:end+100,source:0,observedAt:end};assertMirrorSave(after,before);const broken=structuredClone(after);broken.events['isolated-test'].source=2;assert.throws(()=>assertMirrorSave(broken,after));
});
test('all editor packets strictly encode and decode original signed slot and full assist schemas',t=>{
 const f=fixture(t);f.copy();f.team();const schemas=JSON.parse(readFileSync('data/protocol/recv.json','utf8'));for(const cmd of [14326,14327,14012,14328,14329,14331]){let packet:any;if(cmd===14328)packet=f.call(cmd,{id:-1,copy_id:1});else if(cmd===14329)packet=f.call(cmd,{id:-1});else if(cmd===14331)packet=f.call(cmd,{type:39,sign:0,list:[]});else packet=f.call(cmd,{type:39,sign:0});const writer=new ByteWriter();encode(schemas[cmd],packet,writer,{fillDefaults:false});const decoded=decode(schemas[cmd],new ByteReader(writer.toBuffer()));if(cmd===14327)assert.equal((decoded.list as any)[0].id,-1);if(cmd===14012)assert.equal((decoded.assist_list as any)[1].card_id,-1);}
});
test('a source plus its mirror count as separate physical country members for real team aura',t=>{
 const f=fixture(t);f.copy();const baseline=ourUnits(f.ctx,f.p,undefined,1,{1:1,2:2});assert.equal(f.call(14331,{type:39,sign:0,list:[{pos:1,id:1},{pos:2,id:2},{pos:3,id:-1}]}).res,1);
 const units=mirrorUnits(f.ctx);assert.equal(units.length,3);assert.ok(units[0].hp_max>baseline[0].hp_max);assert.equal(units[0].hp_max,units[2].hp_max);assert.equal(units[0].dmgCut,units[2].dmgCut);
});
test('exact-source duplication exception never admits another same-base hero or a reciprocal linked peer',t=>{
 const f=fixture(t),hero=structuredClone(f.p.read<any>('hero'));hero.heroes.push(createHero(105010,3,100,1));hero.next_id=4;f.p.commitMutation(()=>f.p.set('hero',hero));f.copy();
 for(const ids of [[1,3],[-1,3],[1,-1,3]]){const before=f.sql();assert.equal(f.call(14331,{type:39,sign:0,list:ids.map((id,i)=>({pos:i+1,id}))}).res,0);assert.deepEqual(f.sql(),before);}
 f.team();const linked=structuredClone(hero);linked.heroes[0].star=10;linked.heroes[0].link_id=4;const avatar=createHero(506010,4,1,5);avatar.link_id=1;linked.heroes.push(avatar);linked.next_id=5;f.p.commitMutation(()=>f.p.set('hero',linked));
 const before=f.sql();assert.equal(f.call(14331,{type:39,sign:0,list:[{pos:1,id:-1},{pos:2,id:4}]}).res,0);assert.deepEqual(f.sql(),before);
});
test('source equipment and source-indexed skills stay live and identical without inventory aliasing',t=>{
 const f=fixture(t);f.copy();f.team();const baseline=mirrorUnits(f.ctx)[1],saved=structuredClone(f.p.read<any>('hero'));
 saved.heroes[0].eqm_list=[{id:1000,base_id:5008010,pos:1,lev:7,exattr:[]}];saved.heroes[0].weapon_list=[{id:1001,base_id:11105010,pos:1,lev:100,exattr:[]}];f.p.commitMutation(()=>f.p.set('hero',saved));
 const [source,mirror]=mirrorUnits(f.ctx);assert.deepEqual(source.combatAttrs,mirror.combatAttrs);assert.ok(mirror.atk>baseline.atk||mirror.hp_max>baseline.hp_max);assert.equal(source.openingShieldPct,20);assert.equal(mirror.openingShieldPct,20);assert.deepEqual(source.talents,mirror.talents);assert.notEqual(source.talents,mirror.talents);assert.deepEqual(f.p.read<any>('hero'),saved);assert.equal(f.p.read('bag'),undefined);f.cold();assert.deepEqual(mirrorUnits(f.ctx)[1].combatAttrs,mirror.combatAttrs);
});
test('mirror combat identity avoids a real signed-int32 maximum hero and preserves six-slot capacity',t=>{
 const f=fixture(t),hero=structuredClone(f.p.read<any>('hero'));hero.heroes.push(createHero(105030,0x7fffffff,100,1));hero.next_id=0x80000000;f.p.commitMutation(()=>f.p.set('hero',hero));f.copy();f.team();assert.equal(mirrorUnits(f.ctx)[1].id,0x7ffffffe);const before=f.sql();assert.equal(f.call(14331,{type:39,sign:0,list:Array.from({length:7},(_,i)=>({pos:i+1,id:i===6?-1:1}))}).res,0);assert.deepEqual(f.sql(),before);
});
test('committed copy/cancel refresh original editor state after acknowledgment and failed writes emit no refresh',t=>{
 const f=fixture(t);f.copy();assert.deepEqual(f.packets.map(p=>p.cmd),[14328,14012,14327]);f.team();f.cold();assert.equal(f.call(14329,{id:-1}).res,1);assert.deepEqual(f.packets.map(p=>p.cmd),[14329,14012,14327]);assert.ok(f.packets[1].data.assist_list.every(h=>h.card_id===0));assert.equal(f.packets[2].data.list[0].hero_id,0);assert.equal(f.call(14328,{id:-1,copy_id:999}).res,0);assert.deepEqual(f.packets.map(p=>p.cmd),[14328]);
});
test('all original event editor heroes use event-team power without rewriting cached main-team hero fields',t=>{
 const f=fixture(t);f.copy();assert.equal(f.call(14331,{type:39,sign:0,list:[{pos:1,id:1},{pos:2,id:2},{pos:3,id:-1}]}).res,1);const before=f.sql(),units=mirrorUnits(f.ctx),packet=f.call(14012,{type:39,sign:0});
 const expected=units.reduce((n,u)=>n+fightCapacity(Object.fromEntries(u.combatAttrs??[])),0),actual=packet.assist_list.reduce((n,h)=>n+h.fc,0);assert.equal(actual,expected);assert.equal(packet.pos_list.length,0);assert.equal(packet.assist_list.length,3);assert.deepEqual(packet.assist_list.map(h=>h.card_id),[0,0,-1]);assert.deepEqual(f.sql(),before);
});
test('real paid hero upgrade changes both event members immediately and survives cold read with one exact fee',t=>{
 const f=fixture(t),hero=structuredClone(f.p.read<any>('hero'));hero.heroes[0].lev=29;hero.heroes[0].star=6;f.p.commitMutation(()=>{f.p.set('hero',hero);f.p.set('wallet',{res:{'-2':1000000,'-50':1000000}});});f.copy();f.team();const old=mirrorUnits(f.ctx),career=f.data.record<any>('hero_data','heroBase',105010)!.career,cost=f.data.record<any>('hero_data','lev',career*10000+29)!.loss;
 const result=f.call(20004,{id:1});assert.equal(result.res,1);assert.equal(result.lev,30);const now=mirrorUnits(f.ctx);assert.equal(now[0].lev,30);assert.equal(now[1].lev,30);assert.ok(now[1].atk>old[1].atk);assert.deepEqual(now[0].combatAttrs,now[1].combatAttrs);
 for(const entry of Object.values(cost) as any[])assert.equal(f.p.read<any>('wallet').res[entry.label==='coin'?'-2':'-50'],1000000-entry.num);assert.equal(f.p.read<any>('hero').heroes.length,2);assert.equal(f.p.read<any>('hero').next_id,3);f.cold();assert.equal(mirrorUnits(f.ctx)[1].lev,30);assert.deepEqual(mirrorUnits(f.ctx)[1].combatAttrs,now[1].combatAttrs);
});
