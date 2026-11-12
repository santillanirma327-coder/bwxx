import assert from 'node:assert/strict';import {test,type TestContext} from 'node:test';import {readFileSync} from 'node:fs';import {createHash} from 'node:crypto';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';import {World} from '../src/game/world.ts';import {GameData} from '../src/data/configLoader.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';import {createHero} from '../src/game/services/heroState.ts';import {freezeWarlordsRoster,warlordsFrozenUnits} from '../src/game/services/warlordsRoster.ts';
import {prepareWarlordsCombat,assertWarlordsPrepared,type WarlordsCombatSpec} from '../src/game/services/warlordsCombat.ts';import {encodeFrame} from '../src/net/codec.ts';
const data=new GameData('data/config'),start=Date.parse('2026-11-12T21:00:00+08:00')/1000,schemas=JSON.parse(readFileSync('data/protocol/recv.json','utf8'));
function fixture(t:TestContext,options:{artifact?:boolean;timeout?:boolean;heroId?:number}={}){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());let now=start;
 const config:any={zoneId:1,openTime:start-86400*10,...(options.timeout?{battle:{damageScale:0.000001,minDamage:1}}:{})};const world=new World({...WORLD_DEPS(data),repo,config} as any);world.now=()=>now;
 const players=[0,1].map(i=>{const a=repo.findOrCreateAccount({account:'warlords-combat-'+i,zoneId:1}),row=repo.createRole({accountId:a.id,zoneId:1,name:'逐鹿实战'+i,lev:200,career:0,sex:i+1,realm:1,gold:0}),p=new Player(repo,row,()=>now),id=options.heroId??1;
 p.set('hero',{heroes:[createHero(i?105020:105010,id,i?30:80,6)],next_id:id+1,max_num:100,buy_count:0});p.set('formation',{pos:{[i?4:2]:id}});p.set('arena',{point:1000+i});
 if(options.artifact)p.set('artifact',{free_used:0,buy_used:0,next_free_time:0,active:0,day:'2026-11-12',owned:{'13020010':1},total_draws:0,equips:{1:{id:13020010,help_id:0,lev:8,star:2}},progress:{'13020010':{lev:8,star:2}},handbook:{}});
 assert.ok(p.flush(true));world.onlineByRid.set(p.rid,{player:p} as any);return p;});
 const roster=freezeWarlordsRoster(world)!;assert.equal(roster.status,'ready');now+=60;
 const spec:WarlordsCombatSpec={start,stage:1,round:1,game:1,match:1,left:players[0].rid,right:players[1].rid,time:now};
 return{db,repo,world,config,players,roster,spec,clock:(n:number)=>{now=n;},prepare:(s:WarlordsCombatSpec=spec)=>prepareWarlordsCombat(world,s),sql:()=>({modules:db.all('SELECT * FROM role_module ORDER BY rid,module'),roles:db.all('SELECT * FROM role ORDER BY rid'),records:db.all('SELECT * FROM battle_record ORDER BY id'),global:db.all('SELECT * FROM global_kv ORDER BY k'),mails:db.all('SELECT * FROM mail ORDER BY id')})};
}
test('actual frozen type11 battle has real actions, true winner, full roles, natural result and original wire shape without SQL writes',t=>{
 const f=fixture(t);f.players[0].set('unrelated',{pending:1});const before=f.sql(),p=f.prepare(),r=p.record;assert.equal(r.type,11);assert.ok(r.round_list.length);assert.equal(r.max_round,20);assert.ok(r.round<=20);assert.equal(r.start_time,f.spec.time);assert.equal(p.winner,r.result===1?f.players[0].rid:f.players[1].rid);
 assert.deepEqual(r.role_list.map(r=>Number(r.id)),f.players.map(p=>p.rid));assert.deepEqual(r.role_list.map(r=>r.name),f.players.map(p=>p.name));assert.ok(r.hero_stat!.filter(h=>Number(h.id)>0).every(h=>Number(h.total_dmg)>0));assert.ok(encodeFrame(14002,schemas[14002],r,{fillDefaults:false}).length>200);assertWarlordsPrepared(f.world,p);assert.deepEqual(f.sql(),before);assert.equal(f.players[0].dirtyCount,1);
});
test('cold preparations reproduce the same immutable actions and outcome after live SQL heroes, equipment, identity and battle tuning change',t=>{
 const f=fixture(t,{artifact:true}),first=f.prepare();f.players[0].read<any>('hero').heroes[0].lev=1;f.players[0].markDirty('hero');f.players[1].read<any>('artifact').equips={};f.players[1].markDirty('artifact');f.players[0].updateRole({name:'冻结后改名'});f.config.battle={damageScale:100,minDamage:99999,critRateBase:100};assert.deepEqual(f.prepare(),first);
 const cold=new World({...WORLD_DEPS(data),repo:f.repo,config:f.config} as any);cold.now=()=>f.spec.time+500;const before=f.sql();assert.deepEqual(prepareWarlordsCombat(cold,f.spec),first);assert.deepEqual(f.sql(),before);assert.ok(first.record.ga_stat!.some(a=>Number(a.group)===2&&Number(a.base_id)===13020010));assert.ok(first.record.ga_stat!.some(a=>Number(a.group)===1&&Number(a.base_id)===13020010));
});
test('identical real local hero IDs get distinct combat aliases and frozen units remain full-health between games',t=>{
 const f=fixture(t,{heroId:900001}),a=f.prepare(),b=f.prepare({...f.spec,stage:2,round:1,game:2});const ids=a.record.role_list.flatMap((r:any)=>r.hero_list.map((h:any)=>h.id));assert.equal(new Set(ids).size,ids.length);assert.ok(ids.includes(900001));assert.ok(!ids.includes(1));assert.deepEqual(a.record.round_list,b.record.round_list);for(const e of f.roster.entrants){const u=warlordsFrozenUnits(e)[0];assert.equal(u.hp,u.hp_max);assert.equal(u.buffs.size,0);assert.equal(u.dealt,0);}
});
test('original twenty-round timeout chooses actual higher output; equal output retains shared defender precedence as explicit local tie policy',t=>{
 const f=fixture(t,{timeout:true}),r=f.prepare().record;assert.equal(r.round,20);const damage=[1,2].map(group=>r.hero_stat!.filter(h=>h.group===group).reduce((n,h)=>n+Number(h.total_dmg),0));assert.ok(r.hero_stat!.some(h=>h.group===1&&h.is_live===1));assert.ok(r.hero_stat!.some(h=>h.group===2&&h.is_live===1));assert.equal(r.result,damage[0]>damage[1]?1:0);
});
for(const [key,value]of [['left',0],['right',0],['right',999999],['stage',0],['stage',7],['round',0],['round',8],['game',2],['game',0],['match',0],['match',65],['time',start-1],['time',start+61],['start',start-1]] as const)test('invalid phase or nonqualified role cannot produce a battle: '+key+'='+value,t=>{const f=fixture(t),before=f.sql();assert.throws(()=>f.prepare({...f.spec,[key]:value}));assert.deepEqual(f.sql(),before);});
test('same-role exhibition and a future original period cannot be substituted for a real tournament match',t=>{const f=fixture(t),before=f.sql();assert.throws(()=>f.prepare({...f.spec,right:f.spec.left}));assert.throws(()=>f.prepare({...f.spec,time:start+7*86400}));assert.deepEqual(f.sql(),before);});
for(const [stage,round,game,match]of [[2,2,1,1],[2,1,4,1],[2,1,1,17],[6,1,4,1]])test('invalid knockout series coordinate refuses: '+[stage,round,game,match],t=>{const f=fixture(t),before=f.sql();assert.throws(()=>f.prepare({...f.spec,stage,round,game,match}));assert.deepEqual(f.sql(),before);});
for(const edit of ['digest','winner','record','profiles','role','phase','rounds'])test('saved preparation alteration is rejected: '+edit,t=>{
 const f=fixture(t),p=f.prepare() as any;if(edit==='digest')p.digest='0'.repeat(64);if(edit==='winner')p.winner=999999;if(edit==='record')p.record.result=1-p.record.result;if(edit==='profiles')p.record.warlords.profiles[0].name='虚构对手';if(edit==='role')p.record.role_list[0].id=999999;if(edit==='phase')p.spec.stage=6;if(edit==='rounds')p.record.max_round=21;
 if(edit!=='digest'){const {digest,...payload}=p;p.digest=createHash('sha256').update(JSON.stringify(payload)).digest('hex');}const before=f.sql();assert.throws(()=>assertWarlordsPrepared(f.world,p));assert.deepEqual(f.sql(),before);
});
