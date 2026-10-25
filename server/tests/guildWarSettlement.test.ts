import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {GuildWarModule,gmGuildWarForce,gmGuildWarResetTimes} from '../src/game/modules/guildWar.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {loadGuilds,findGuild} from '../src/game/modules/guild.ts';
import {getByLabel} from '../src/game/services/wallet.ts';
import {resourceLabelOfItem} from '../src/game/services/attrs.ts';
import {unitHeroes} from '../src/game/services/units.ts';
import {warSchedule} from '../src/game/services/guildWarState.ts';
import {FormationModule} from '../src/game/modules/formation.ts';

const data=new GameData('data/config'),start=Date.parse('2026-10-26T09:00:00+08:00')/1000;
function fixture(t:TestContext){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());const a=repo.findOrCreateAccount({account:'guild-war-audit',zoneId:1});
 const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'军团战审计',lev:220,career:0,sex:1,realm:1,gold:10000}));p.updateRole({guild_id:7001,guild_name:'审计军团'});
 let now=start+3600;const guild:any={id:7001,name:'审计军团',lev:1,exp:0,board:'',banner:'',flagId:0,joinType:0,joinLev:0,leaderId:p.rid,createTime:start-86400,
  members:{[p.rid]:{rid:p.rid,post:2,value:0,dailyValue:0,enterTime:start-86400,lastLogin:now}},applies:[],skills:{},logs:[]};repo.saveGuild(guild);
 const packets:any[]=[],handlers=new Map<number,any>(),deps:any={...WORLD_DEPS(data),repo};deps.config.openTime=start-6*86400;deps.config.newbieProtection={enabled:false};
 const world:any={deps,now:()=>now,log:{info(){},warn(){},error(){}},invalidateRank(){},rankEntries:()=>[{player:p}]};
 const session:any={world,player:p,send:(cmd:number,value:any)=>packets.push({cmd,data:structuredClone(value)})};world.getOnline=(rid:number)=>rid===p.rid?session:undefined;
 const ctx:any={world,session};loadGuilds(ctx);const g=findGuild(7001)!;for(const k of Object.keys(g))delete (g as any)[k];Object.assign(g,guild);
 p.set('hero',{heroes:[createHero(105010,1,150,9),createHero(105060,2,120,9)],next_id:3,max_num:100,buy_count:0});p.set('formation',{pos:{1:1},bySign:{11:{1:2}}});p.flush(true);
 new GuildWarModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
 const call=(cmd:number,args:any={})=>{packets.length=0;handlers.get(cmd)({...ctx,cmd,data:args});return packets.findLast(p=>p.cmd===cmd)?.data};
 const snapshot=(player=p)=>({war:structuredClone(player.read('guildWar')),bag:structuredClone(player.read('bag')),wallet:structuredClone(player.read('wallet')),row:structuredClone(player.row),global:repo.getGlobal('guildWar')});
 const cold=()=>new Player(repo,repo.getRole(p.rid)!);
 const callFor=(actor:Player,cmd:number,args:any={})=>{const prior=session.player;session.player=actor;try{return call(cmd,args)}finally{session.player=prior}};
 return{db,p,repo,g,ctx,world,session,packets,call,callFor,snapshot,cold,time:(n:number)=>now=n};
}
test('guild war reads never create a personal save or reset the earned round during settlement',t=>{
 const f=fixture(t),before=f.snapshot();f.call(18125);f.call(18134);assert.deepEqual(f.snapshot(),before);assert.equal(f.p.dirtyCount,0);
});
for(const kind of ['late-member','late-guild','missing-member','server-day-one','empty-team'])test('challenge rejects '+kind+' without writing personal or global state (language 1104)',t=>{
 const f=fixture(t);
 if(kind==='late-member')f.g.members[f.p.rid].enterTime=start+1;
 if(kind==='late-guild')f.g.createTime=start+1;
 if(kind==='missing-member')delete f.g.members[f.p.rid];
 if(kind==='server-day-one')f.world.deps.config.openTime=start;
 if(kind==='empty-team'){f.p.set('formation',{pos:{},bySign:{11:{}}});f.p.flush(true);}
 const before=f.snapshot();assert.notEqual(f.call(18133,{city_id:1}).code,0);assert.deepEqual(f.snapshot(),before);
});
test('a successful challenge plays a real type-19 ten-round-cap fight using native formation type 22 / sign 11, pays the configured 400 reward and generates no ranking boxes yet',t=>{
 const f=fixture(t),label=resourceLabelOfItem(9)!;const before=getByLabel(f.p,label);f.p.flush(true);
 const result=f.call(18133,{city_id:1});assert.equal(result.code,0,result.msg);
 const battle=f.packets.find(p=>p.cmd===14002)?.data;assert.ok(battle,'must send a real native battle');assert.equal(battle.type,19);assert.deepEqual(battle.role_list[0].hero_list.map((h:any)=>h.id),[2]);assert.ok(battle.round_list.length<=10);assert.equal(battle.max_round,10);
 assert.equal(Number(result.damage),[...battle.hero_stat,...battle.ga_stat].filter((h:any)=>h.group===1).reduce((n,h:any)=>n+h.total_dmg,0));
 assert.equal(getByLabel(f.p,label)-before,400);assert.equal(f.call(18131).all_num,0);
});
test('city count ranks a guild above higher damage with fewer occupied cities (language 1112)',t=>{
 const f=fixture(t);f.repo.setGlobal('guildWar',JSON.stringify({phase:'2026-10-26',round:String(start),owner:{1:{guildId:7001,guildName:'审计军团'},2:{guildId:7001,guildName:'审计军团'},3:{guildId:7002,guildName:'另一军团'}},gDamage:{1:{7001:100,7002:99},2:{7001:100,7002:99},3:{7002:1000}},rDamage:{},feed:[],seq:0}));
 const r=f.call(18129);assert.equal(Number(r.guild_rank[0].guild_id),7001);assert.equal(r.my_rank,1);
});
test('invalid city parameters never become city one or consume a challenge',t=>{
 const f=fixture(t);for(const id of [undefined,0,-1,1.5,999999]){const before=f.snapshot();assert.notEqual(f.call(18133,{city_id:id}).code,0);assert.deepEqual(f.snapshot(),before);}
});
test('challenge global SQL failure rolls back the shared ledger, personal count and immediate reward before acknowledgement',t=>{
 const f=fixture(t),before=f.snapshot(),write=f.repo.setGlobal.bind(f.repo);f.repo.setGlobal=(...a)=>{write(...a);throw Error('partial SQL global write')};
 assert.doesNotThrow(()=>assert.notEqual(f.call(18133,{city_id:1}).code,0));assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.snapshot(f.cold()),before);assert.equal(f.packets.some(p=>p.cmd===14002),false);
 assert.equal(f.db.get<{n:number}>('SELECT COUNT(*) AS n FROM battle_record')!.n,0,'failed ledger writes must not leave an orphan battle');
});
test('challenge success is durable in both ledgers before any success acknowledgement',t=>{
 const f=fixture(t),send=f.session.send;let checked=false;
 f.session.send=(cmd:number,payload:any)=>{if(cmd===18133&&payload.code===0){assert.deepEqual(f.snapshot(f.cold()),f.snapshot());checked=true;}send(cmd,payload)};
 const result=f.call(18133,{city_id:1});assert.equal(result.code,0,result.msg);assert.ok(checked);
});
test('base queries after 21:00 retain the completed round count and damage rather than resetting to the next round',t=>{
 const f=fixture(t);assert.equal(f.call(18133,{city_id:1}).code,0);f.p.flush(true);const before=f.snapshot();f.time(start+12*3600+1);f.call(18125);
 assert.deepEqual(f.snapshot(),before);assert.equal(f.p.read<any>('guildWar').usedTimes,1);
});
test('ranking boxes appear only after 21:00, start unopened, pay once and keep a durable shared claim (language 1114)',t=>{
 const f=fixture(t);assert.equal(f.call(18133,{city_id:1}).code,0);assert.equal(f.call(18131).all_num,0);assert.equal(f.call(18132,{pos:1}).code,1);
 f.time(start+12*3600);const list=f.call(18131);assert.equal(list.all_num,1);assert.equal(list.type,1);assert.deepEqual(list.award_list,[]);assert.equal(f.call(18134).has_box,1);
 const send=f.session.send;let checked=false;f.session.send=(cmd:number,payload:any)=>{if(cmd===18132&&payload.code===0){assert.deepEqual(f.snapshot(f.cold()),f.snapshot());checked=true}send(cmd,payload)};
 const r=f.call(18132,{pos:1});assert.equal(r.code,0,r.msg);assert.ok(checked);assert.ok(r.award_id>0);assert.equal(f.call(18131).award_list[0].role_id,BigInt(f.p.rid));assert.equal(f.call(18134).has_box,0);
 const before=f.snapshot();assert.equal(f.call(18132,{pos:1}).code,1);assert.deepEqual(f.snapshot(),before);
});
for(const failAt of ['global','player'])test('box '+failAt+' partial SQL failure rolls back the reward and both claim markers',t=>{
 const f=fixture(t);assert.equal(f.call(18133,{city_id:1}).code,0);f.time(start+12*3600);const before=f.snapshot();
 const key=failAt==='global'?'setGlobal':'saveModule',write=(f.repo[key] as any).bind(f.repo);(f.repo[key] as any)=(...a:any[])=>{write(...a);throw Error('partial SQL write')};
 assert.doesNotThrow(()=>assert.equal(f.call(18132,{pos:1}).code,1));assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.snapshot(f.cold()),before);assert.equal(f.packets.some(p=>p.cmd===17021),false);
 (f.repo[key] as any)=write;assert.equal(f.call(18132,{pos:1}).code,0);
});
test('two real participants compete for unique positions, each opens one box and nonparticipants cannot claim',t=>{
 const f=fixture(t),a=f.repo.findOrCreateAccount({account:'guild-war-member-two',zoneId:1});
 const p2=new Player(f.repo,f.repo.createRole({accountId:a.id,zoneId:1,name:'第二参战者',lev:220,career:0,sex:1,realm:1,gold:10000}));p2.updateRole({guild_id:7001,guild_name:'审计军团'});
 f.g.members[p2.rid]={rid:p2.rid,post:0,value:0,dailyValue:0,enterTime:start-86400,lastLogin:start};f.repo.saveGuild(f.g);
 p2.set('hero',{heroes:[createHero(105010,1,120,9)],next_id:2,max_num:100,buy_count:0});p2.set('formation',{pos:{1:1},bySign:{11:{1:1}}});p2.flush(true);
 assert.equal(f.call(18133,{city_id:1}).code,0);assert.equal(f.callFor(p2,18133,{city_id:2}).code,0);f.time(start+12*3600);
 assert.equal(f.call(18131).all_num,2);assert.equal(f.call(18132,{pos:1}).code,0);let before=f.snapshot();assert.equal(f.call(18132,{pos:2}).code,1);assert.deepEqual(f.snapshot(),before);
 const a3=f.repo.findOrCreateAccount({account:'guild-war-nonparticipant',zoneId:1}),p3=new Player(f.repo,f.repo.createRole({accountId:a3.id,zoneId:1,name:'未参战成员',lev:220,career:0,sex:1,realm:1,gold:0}));p3.updateRole({guild_id:7001});f.g.members[p3.rid]={rid:p3.rid,post:0,value:0,dailyValue:0,enterTime:start-86400,lastLogin:start};
 before=f.snapshot();assert.equal(f.callFor(p3,18132,{pos:2}).code,1);assert.deepEqual(f.snapshot(),before);
 assert.equal(f.callFor(p2,18132,{pos:1}).code,1);assert.equal(f.callFor(p2,18132,{pos:2}).code,0);assert.equal(f.call(18131).award_list.length,2);
 assert.deepEqual(f.call(18131).award_list.map((r:any)=>Number(r.role_id)).sort(),[f.p.rid,p2.rid].sort());
});
test('all ten city previews use actual complete original formations, including one/four/six-unit defenders, with stable read-only selection',t=>{
 const f=fixture(t),before=f.snapshot(),first=f.call(18126);assert.equal(first.city_occupy.length,10);
 for(const c of first.city_occupy){const config=data.records<any>('guild_war_new_data','guild_newwar_city').find(r=>r.city_id===c.city_id),hs=unitHeroes(data,c.combat_id);assert.ok(hs.length>=config.city_hero);assert.ok([1,4,6].includes(hs.length));}
 assert.deepEqual(f.call(18126),first);assert.deepEqual(f.snapshot(),before);
});
test('Shanghai war boundaries do not shift with the host timezone, and the first future round has a future box deadline',t=>{
 const f=fixture(t),old=process.env.TZ;t.after(()=>{if(old===undefined)delete process.env.TZ;else process.env.TZ=old});
 const expected=warSchedule(f.ctx,start+1);for(const tz of ['UTC','America/Los_Angeles','Asia/Shanghai']){process.env.TZ=tz;assert.deepEqual(warSchedule(f.ctx,start+1),expected);}
 f.world.deps.config.openTime=start;const future=warSchedule(f.ctx,start+1);assert.equal(future.open,false);assert.ok(future.boxEnd>future.finish);
});
test('a new battle day expires the previous boxes at midnight rather than at 09:00 (language 1106)',t=>{
 const f=fixture(t);assert.equal(f.call(18133,{city_id:1}).code,0);f.time(start+2*86400-9*3600-1);assert.equal(f.call(18131).all_num,1);
 f.time(start+2*86400-9*3600);assert.equal(f.call(18131).all_num,0);const before=f.snapshot();assert.equal(f.call(18132,{pos:1}).code,1);assert.deepEqual(f.snapshot(),before);
});
test('five challenges persist exactly five rewards, the sixth changes nothing and the next round resets only its own ledger',t=>{
 const f=fixture(t),label=resourceLabelOfItem(9)!;const before=getByLabel(f.p,label);f.p.flush(true);
 for(let i=0;i<5;i++)assert.equal(f.call(18133,{city_id:1}).code,0);assert.equal(getByLabel(f.p,label)-before,2000);assert.equal(f.call(18125).challenge_times,5);
 const saved=f.snapshot();assert.equal(f.call(18133,{city_id:1}).code,1);assert.deepEqual(f.snapshot(),saved);
 f.time(start+2*86400+1);assert.equal(f.call(18133,{city_id:2}).code,0);const global=JSON.parse(f.repo.getGlobal('guildWar')!);assert.equal(f.call(18125).challenge_times,1);assert.deepEqual(Object.keys(global.gDamage),['2']);
});
test('native formation type 22 saves under sign 11 and never changes the main formation',t=>{
 const f=fixture(t),handlers=new Map<number,any>();new FormationModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
 handlers.get(14010)({...f.ctx,cmd:14010,data:{type:22,sign:11,list:[{pos:2,id:2}]}});
 assert.equal(f.packets.findLast(p=>p.cmd===14010).data.res,1);assert.deepEqual(f.p.read<any>('formation').pos,{1:1});
 assert.equal(f.call(18133,{city_id:1}).code,0);const hero=f.packets.find(p=>p.cmd===14002).data.role_list[0].hero_list[0];assert.equal(hero.id,2);assert.equal(hero.pos,2);
});
test('GM opening and count reset keep the same round occupation; switching back to schedule cannot erase it',t=>{
 const f=fixture(t);assert.equal(f.call(18133,{city_id:1}).code,0);const before=JSON.parse(f.repo.getGlobal('guildWar')!);
 gmGuildWarForce(f.ctx,'open');assert.deepEqual(JSON.parse(f.repo.getGlobal('guildWar')!).gDamage,before.gDamage);
 assert.equal(f.call(18125).challenge_times,1);gmGuildWarResetTimes(f.ctx);assert.equal(f.call(18125).challenge_times,0);assert.equal(f.call(18133,{city_id:1}).code,0);
 const after=JSON.parse(f.repo.getGlobal('guildWar')!);assert.ok(after.gDamage[1][7001]>before.gDamage[1][7001]);gmGuildWarForce(f.ctx,'');assert.deepEqual(JSON.parse(f.repo.getGlobal('guildWar')!).gDamage,after.gDamage);assert.equal(f.call(18126).city_occupy[0].guild_id,7001n);
});
test('clock rollback after a claimed box cannot reopen its completed fight or issue another reward',t=>{
 const f=fixture(t);assert.equal(f.call(18133,{city_id:1}).code,0);f.time(start+12*3600);assert.equal(f.call(18132,{pos:1}).code,0);const before=f.snapshot();
 f.time(start+3601);assert.equal(f.call(18133,{city_id:1}).code,1);assert.deepEqual(f.snapshot(),before);assert.throws(()=>gmGuildWarForce(f.ctx,'open'),/领取/);
});
test('bad immediate rewards cannot commit a record, personal count or city ownership',t=>{
 const f=fixture(t),original=data.record.bind(data);data.record=((name:string,sheet:string,id:any)=>name==='guild_war_new_data'&&sheet==='guild_newwar_basic'&&id==='win_award'?{key:id,value:[{type:'gain',label:'unknown',num:400}]}:original(name,sheet,id)) as any;t.after(()=>{data.record=original});
 const before=f.snapshot();assert.equal(f.call(18133,{city_id:1}).code,1);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.snapshot(f.cold()),before);assert.equal(f.packets.some(p=>p.cmd===14002),false);
});
test('a zero-damage participation ledger still qualifies for a ranked box; only participation is required',t=>{
 const f=fixture(t);f.repo.setGlobal('guildWar',JSON.stringify({version:2,round:String(start),phase:'2026-10-26',owner:{},gDamage:{1:{7001:0}},rDamage:{1:{[f.p.rid]:0}},participants:{[f.p.rid]:{guildId:7001,guildName:'审计军团',name:f.p.name,damage:0,count:1,lastRecordId:1}},boxes:{},feed:[],seq:0,maxSeenAt:start+3600}));
 f.time(start+12*3600);assert.equal(f.call(18129).my_rank,1);assert.equal(f.call(18131).all_num,1);assert.equal(f.call(18132,{pos:1}).code,0);
});
test('the third server day matches the native elapsed-day gate even when the server opened in the evening',t=>{
 const f=fixture(t);f.world.deps.config.openTime=start+11*3600;
 assert.equal(warSchedule(f.ctx,start+2*86400+10*3600).open,false);
 const gate=warSchedule(f.ctx,start+2*86400+11*3600);assert.equal(gate.open,true);assert.equal(gate.round,start+2*86400);
});
